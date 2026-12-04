/**
 * Миниатюры фото профиля: GET /api/media-file/<userId>/<file>?w=128|256|384.
 *
 * Список чатов показывает аватар в круге 28–96 px, а в хранилище лежит оригинал
 * (в среднем 430 КБ, до 4 МБ). Миниатюра — квадратный JPEG: ffmpeg делает её один
 * раз и кладёт в MEDIA_DIR/.thumbs (раздача dotfiles запрещена). Любая неудача
 * (нет ffmpeg, очередь занята, битый файл) — отдаётся оригинал, как раньше.
 */
import { createReadStream } from "node:fs";
import { mkdir, open, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";

import { env } from "../env.ts";
import { runVideoTool } from "./chat-video.ts";

const WIDTHS = new Set([128, 256, 384]);
const PHOTO_PATH = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.(jpe?g|png|webp)$/i;
const MAX_PARALLEL = 2;
const MAX_WAITING = 64;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const FFMPEG_TIMEOUT_MS = 12_000;
// Имя файла содержит UUID и не перезаписывается, поэтому кэш бессрочный.
const CACHE_CONTROL = "public, max-age=2592000, immutable";

// Поворот по EXIF делаем сами (ffmpeg запускается с -noautorotate): результат не зависит от версии ffmpeg.
const ORIENTATION_FILTER: Record<number, string> = {
  1: "",
  2: "hflip,",
  3: "hflip,vflip,",
  4: "vflip,",
  5: "transpose=0,",
  6: "transpose=1,",
  7: "transpose=3,",
  8: "transpose=2,",
};

const inFlight = new Map<string, Promise<boolean>>();
const waiting: Array<() => void> = [];
let running = 0;

async function acquire(): Promise<boolean> {
  if (running < MAX_PARALLEL) {
    running += 1;
    return true;
  }
  if (waiting.length >= MAX_WAITING) return false;
  await new Promise<void>((resolve) => waiting.push(resolve));
  return true;
}

function release() {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

/** Ориентация из EXIF у JPEG (1–8); для остальных форматов и при любой ошибке — 1. */
async function exifOrientation(file: string): Promise<number> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead < 12 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return 1;
    let offset = 2;
    while (offset + 4 <= bytesRead) {
      if (buffer[offset] !== 0xff) return 1;
      const marker = buffer[offset + 1];
      if (marker === 0xda) return 1;
      const length = buffer.readUInt16BE(offset + 2);
      if (marker === 0xe1 && buffer.toString("latin1", offset + 4, offset + 8) === "Exif") {
        const tiff = offset + 10;
        if (tiff + 8 > bytesRead) return 1;
        const little = buffer.toString("latin1", tiff, tiff + 2) === "II";
        const u16 = (at: number) => (little ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at));
        const u32 = (at: number) => (little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at));
        const ifd = tiff + u32(tiff + 4);
        if (ifd + 2 > bytesRead) return 1;
        const count = u16(ifd);
        for (let index = 0; index < count; index += 1) {
          const entry = ifd + 2 + index * 12;
          if (entry + 12 > bytesRead) return 1;
          if (u16(entry) === 0x0112) {
            const value = u16(entry + 8);
            return value >= 1 && value <= 8 ? value : 1;
          }
        }
        return 1;
      }
      offset += 2 + length;
    }
    return 1;
  } finally {
    await handle.close();
  }
}

async function generate(source: string, target: string, width: number): Promise<boolean> {
  if (!(await acquire())) return false;
  const temp = `${target}.${process.pid}-${Date.now()}.tmp.jpg`;
  try {
    const orientation = await exifOrientation(source).catch(() => 1);
    const rotate = ORIENTATION_FILTER[orientation] ?? "";
    await mkdir(path.dirname(target), { recursive: true, mode: 0o755 });
    await runVideoTool(env.FFMPEG_PATH, [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-noautorotate", "-threads", "1", "-max_pixels", "33554432",
      "-protocol_whitelist", "file",
      "-i", source,
      "-frames:v", "1",
      "-vf", `${rotate}scale=${width}:${width}:force_original_aspect_ratio=increase,crop=${width}:${width},format=yuvj420p`,
      "-q:v", "4", "-f", "image2", "-update", "1", temp,
    ], FFMPEG_TIMEOUT_MS);
    const info = await stat(temp);
    if (info.size < 100) throw new Error("empty thumbnail");
    await rename(temp, target);
    return true;
  } catch {
    await unlink(temp).catch(() => undefined);
    return false;
  } finally {
    release();
  }
}

export function registerAvatarThumbnails(app: FastifyInstance): void {
  const prefixes = [...new Set([
    "/api/media-file/",
    "/media/",
    new URL(env.MEDIA_BASE_URL, "http://local").pathname.replace(/\/?$/, "/"),
  ])];

  /** Фото профиля лежат в MEDIA_DIR/<userId>/<uuid>.<ext>; чаты, голосовые и объявления сюда не попадают. */
  const profilePhoto = (raw: string): RegExpExecArray | null => {
    const prefix = prefixes.find((item) => raw.startsWith(item));
    if (!prefix) return null;
    const end = raw.indexOf("?");
    return PHOTO_PATH.exec(raw.slice(prefix.length, end < 0 ? undefined : end));
  };

  app.addHook("onRequest", async (request, reply) => {
    if (request.method !== "GET") return;
    const raw = request.raw.url ?? request.url;
    const query = raw.indexOf("?");
    if (query < 0) return;
    const match = profilePhoto(raw);
    if (!match) return;
    const width = Number(new URLSearchParams(raw.slice(query + 1)).get("w"));
    if (!WIDTHS.has(width)) return;
    const userId = match[1]!;
    const name = match[2]!;
    const source = path.join(env.MEDIA_DIR, userId, `${name}.${match[3]!}`);
    const target = path.join(env.MEDIA_DIR, ".thumbs", String(width), userId, `${name}.jpg`);
    try {
      const sourceInfo = await stat(source);
      if (!sourceInfo.isFile() || sourceInfo.size > MAX_SOURCE_BYTES) return;
      let ready = await stat(target).then((info) => info.size > 0, () => false);
      if (!ready) {
        let job = inFlight.get(target);
        if (!job) {
          job = generate(source, target, width).finally(() => {
            inFlight.delete(target);
          });
          inFlight.set(target, job);
        }
        ready = await job;
      }
      if (!ready) return;
      const info = await stat(target);
      return reply
        .header("Content-Type", "image/jpeg")
        .header("Content-Length", String(info.size))
        .header("Cache-Control", CACHE_CONTROL)
        .header("X-Content-Type-Options", "nosniff")
        .send(createReadStream(target));
    } catch (error) {
      // Нет файла или сбой: обычная раздача отдаст оригинал или 404.
      request.log.warn(`avatar thumbnail: ${String(error)}`);
    }
  });

  // Оригиналы фото профиля: имя файла — UUID, перезаписи не бывает, кэш бессрочный.
  app.addHook("onSend", async (request, reply, payload) => {
    if (request.method === "GET" && reply.statusCode === 200 && profilePhoto(request.raw.url ?? request.url)) {
      reply.header("Cache-Control", CACHE_CONTROL);
    }
    return payload;
  });
}
