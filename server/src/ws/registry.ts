/**
 * Учёт открытых WebSocket по пользователям.
 *
 * Токен проверяется только при подключении, а сокет живёт дольше 15 минут.
 * Здесь мы закрываем сокеты, когда сессия отозвана (смена пароля), аккаунт
 * заблокирован или удалён, и не даём одному пользователю открыть сотни сокетов.
 *
 * Владельца сокета определяет хук /ws/ в ticket.ts (rememberSocketOwner),
 * а событие "connection" у websocketServer привязывает его к живому сокету.
 * Всё хранится в памяти процесса, как и комнаты чата.
 */
import type { IncomingMessage } from "node:http";
import type { FastifyInstance } from "fastify";
import type { WebSocket, WebSocketServer } from "ws";

import { query, queryOne } from "../db.ts";

export const MAX_SOCKETS_PER_USER = 20;
const SWEEP_INTERVAL_MS = 60_000;

const sockets = new Map<string, Set<WebSocket>>();
const owners = new WeakMap<IncomingMessage, string>();

/** Запомнить, чей это запрос на подключение (вызывает хук до рукопожатия). */
export function rememberSocketOwner(request: IncomingMessage, userId: string): void {
  owners.set(request, userId);
}

/** Взять сокет на учёт; сверх лимита самый старый закрывается кодом 4429. */
export function trackSocket(userId: string, socket: WebSocket): void {
  let set = sockets.get(userId);
  if (!set) {
    set = new Set();
    sockets.set(userId, set);
  }
  set.add(socket);
  while (set.size > MAX_SOCKETS_PER_USER) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
    try { oldest.close(4429, "too many connections"); } catch { /* уже закрыт */ }
  }
  socket.on("close", () => {
    const current = sockets.get(userId);
    if (!current) return;
    current.delete(socket);
    if (current.size === 0) sockets.delete(userId);
  });
}

/** Закрыть все сокеты пользователя; возвращает, сколько было закрыто. */
export function closeUserSockets(userId: string, code = 4401, reason = "session revoked"): number {
  const set = sockets.get(userId);
  if (!set) return 0;
  const victims = [...set];
  sockets.delete(userId);
  for (const socket of victims) {
    try { socket.close(code, reason); } catch { /* уже закрыт */ }
  }
  return victims.length;
}

export function connectedUserIds(): string[] {
  return [...sockets.keys()];
}

/** Аккаунт существует, не удалён и не заблокирован. */
export async function isAccountActive(userId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    "SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL AND blocked_at IS NULL",
    [userId],
  );
  return row !== null && row !== undefined;
}

async function lookupActive(ids: string[]): Promise<string[]> {
  const rows = await query<{ id: string }>(
    "SELECT id::text AS id FROM users WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL AND blocked_at IS NULL",
    [ids],
  );
  return rows.map((row) => row.id);
}

/**
 * Закрыть сокеты тех, кто больше не активен. При ошибке запроса к БД
 * исключение уходит наверх и ничего не закрывается.
 */
export async function sweepInactive(lookup: (ids: string[]) => Promise<string[]> = lookupActive): Promise<number> {
  const ids = connectedUserIds();
  if (ids.length === 0) return 0;
  const active = new Set(await lookup(ids));
  let closed = 0;
  for (const id of ids) {
    if (!active.has(id)) closed += closeUserSockets(id, 4403, "account unavailable");
  }
  return closed;
}

/** Подключить учёт сокетов и периодическую проверку к приложению. */
export function registerSocketGuard(app: FastifyInstance): void {
  const wss = (app as unknown as { websocketServer?: WebSocketServer }).websocketServer;
  if (wss) {
    wss.on("connection", (socket: WebSocket, request: IncomingMessage) => {
      const userId = owners.get(request);
      if (userId && socket.readyState === 1) trackSocket(userId, socket);
    });
  }
  const timer = setInterval(() => { void sweepInactive().catch(() => undefined); }, SWEEP_INTERVAL_MS);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); });
}
