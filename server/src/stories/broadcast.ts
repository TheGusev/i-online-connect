import type { FastifyBaseLogger } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { query, queryOne } from "../db.ts";
import { mediaPathFromUrl } from "../media/store.ts";
import { prepareStoryMedia, removeStoryFile } from "./media.ts";

/**
 * Истории от официального сообщества: новые фотокарточки организатора доски
 * дублируются в общие истории, видные всем. Список сообществ — OFFICIAL_SPACE_IDS (UUID через
 * запятую); пусто — функция выключена. Задание не влияет на публикацию
 * самой карточки: ошибка здесь только пишется в журнал.
 */
const WINDOW_MINUTES = 30;
const MAX_PER_RUN = 5;
const failed = new Set<string>();
let running = false;

export function officialSpaceIds(): string[] {
  return (process.env["OFFICIAL_SPACE_IDS"] ?? "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(value => /^[0-9a-f-]{36}$/.test(value));
}

interface PostRow { id: string; author_id: string; text: string; media_url: string }

async function duplicate(row: PostRow): Promise<void> {
  const path = mediaPathFromUrl(row.media_url);
  if (!path) throw new Error("файл карточки недоступен");
  const buffer = await readFile(path);
  const saved = await prepareStoryMedia(buffer);
  const caption = row.text.trim().slice(0, 280);
  const hash = createHash("sha256").update(buffer).update("\0").update(caption).digest("hex");
  try {
    const created = await queryOne<{ id: string }>(
      `INSERT INTO story_posts
        (author_id,client_temp_id,source_hash,kind,file_key,mime,file_size,duration_ms,caption,is_broadcast,source_post_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10)
       ON CONFLICT (source_post_id) WHERE source_post_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [row.author_id, randomUUID(), hash, saved.kind, saved.key, saved.mime,
        saved.size, saved.durationMs, caption, row.id],
    );
    if (!created) await removeStoryFile(saved.key);
  } catch (error) {
    await removeStoryFile(saved.key).catch(() => undefined);
    throw error;
  }
}

export async function syncOfficialStories(log: FastifyBaseLogger): Promise<void> {
  const spaces = officialSpaceIds();
  if (!spaces.length || running) return;
  running = true;
  try {
    const rows = await query<PostRow>(
      `SELECT sp.id, sp.author_id, sp.text, sp.media_url
       FROM space_posts sp
       JOIN spaces s ON s.id=sp.space_id AND s.host_id=sp.author_id
       JOIN users u ON u.id=sp.author_id AND u.deleted_at IS NULL
         AND u.blocked_at IS NULL AND u.paused_at IS NULL
       JOIN profiles p ON p.user_id=sp.author_id AND p.is_seed=false
       WHERE sp.space_id = ANY($1::uuid[]) AND sp.kind='photo' AND sp.media_url IS NOT NULL
         AND sp.created_at > now() - interval '${WINDOW_MINUTES} minutes'
         AND NOT EXISTS (SELECT 1 FROM story_posts st WHERE st.source_post_id=sp.id)
       ORDER BY sp.created_at
       LIMIT ${MAX_PER_RUN}`,
      [spaces],
    );
    for (const row of rows) {
      if (failed.has(row.id)) continue;
      try {
        await duplicate(row);
        log.info(`[stories] карточка ${row.id} продублирована в общие истории`);
      } catch (error) {
        failed.add(row.id);
        log.warn(`[stories] не удалось продублировать карточку ${row.id}: ${String(error)}`);
      }
    }
    // Карточку удалили: source_post_id стал NULL — скрываем дубль-историю.
    await query(
      `UPDATE story_posts SET deleted_at=now()
       WHERE is_broadcast AND source_post_id IS NULL AND deleted_at IS NULL`,
    );
  } catch (error) {
    log.warn(`[stories] синхронизация официальных историй не удалась: ${String(error)}`);
  } finally {
    running = false;
  }
}
