/**
 * Одноразовые билеты для WebSocket.
 *
 * Браузерный WebSocket не умеет ставить заголовок Authorization, поэтому раньше
 * access-токен передавался в адресе (?token=...) и попадал в журнал Nginx.
 * Теперь клиент сначала просит билет (POST /api/ws-ticket), а в адресе передаёт
 * ?ticket=...: он живёт 30 секунд и срабатывает один раз, в журнале от него
 * не остаётся пользы.
 *
 * Чтобы не трогать три сокета (чат, уведомления, эфир), хук onRequest превращает
 * действительный билет в обычный короткий токен и подставляет его в query.token:
 * дальше обработчики работают как раньше. Старый ?token= по-прежнему принимается.
 *
 * Тот же хук проверяет, что аккаунт не заблокирован и не удалён (иначе токен
 * пустой и сокет закрывается кодом 4401), и запоминает владельца сокета для
 * ws/registry.ts, который закрывает сокеты при отзыве сессии.
 *
 * Билеты лежат в памяти процесса, как и комнаты сокетов (см. комментарий в
 * ws/chat.ts): при нескольких процессах PM2 нужно общее хранилище.
 */
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";

import { currentUserId, requireAuth } from "../auth/middleware.ts";
import { signAccessToken, verifyAccessToken } from "../auth/tokens.ts";
import { isAccountActive, registerSocketGuard, rememberSocketOwner } from "./registry.ts";

export const WS_TICKET_TTL_MS = 30_000;
const MAX_TICKETS = 20_000;

const tickets = new Map<string, { userId: string; expiresAt: number }>();

/** Убирает просроченные билеты: у всех один срок жизни, поэтому порядок вставки совпадает с порядком истечения. */
function sweep(now: number): void {
  for (const [key, entry] of tickets) {
    if (entry.expiresAt > now) break;
    tickets.delete(key);
  }
}

export function issueWsTicket(userId: string, now = Date.now()): string {
  sweep(now);
  if (tickets.size >= MAX_TICKETS) {
    const oldest = tickets.keys().next().value;
    if (oldest !== undefined) tickets.delete(oldest);
  }
  const ticket = randomBytes(32).toString("base64url");
  tickets.set(ticket, { userId, expiresAt: now + WS_TICKET_TTL_MS });
  return ticket;
}

/** Возвращает владельца билета и сразу удаляет его; повторно тот же билет не сработает. */
export function consumeWsTicket(ticket: string, now = Date.now()): string | null {
  const entry = tickets.get(ticket);
  if (!entry) return null;
  tickets.delete(ticket);
  return entry.expiresAt > now ? entry.userId : null;
}

export interface WsBridgeOptions {
  /** Проверка, что аккаунт активен; в тестах подменяется. */
  isActive?: (userId: string) => Promise<boolean>;
}

/**
 * Подключать до регистрации сокетов и после плагина websocket: хук действует
 * на маршруты, зарегистрированные после него. Неверный, просроченный или уже
 * использованный билет, а также заблокированный аккаунт дают пустой токен,
 * и сокет закрывается кодом 4401.
 */
export function registerWsTicketBridge(app: FastifyInstance, options: WsBridgeOptions = {}): void {
  const isActive = options.isActive ?? isAccountActive;
  registerSocketGuard(app);
  app.addHook("onRequest", async (request) => {
    if (!request.url.startsWith("/ws/")) return;
    const query = request.query as Record<string, unknown>;
    let token = typeof query["token"] === "string" ? query["token"] : "";
    let userId: string | null = null;
    if (query["ticket"] !== undefined) {
      const ticket = query["ticket"];
      userId = typeof ticket === "string" ? consumeWsTicket(ticket) : null;
      delete query["ticket"];
      token = userId ? await signAccessToken(userId) : "";
    } else if (token) {
      try { userId = (await verifyAccessToken(token)).sub; } catch { userId = null; }
    }
    if (userId && !(await isActive(userId))) {
      userId = null;
      token = "";
    }
    query["token"] = token;
    if (userId) rememberSocketOwner(request.raw, userId);
  });
}

/** POST /api/ws-ticket — выдать билет вошедшему пользователю. */
export async function wsTicketRoutes(app: FastifyInstance) {
  app.post(
    "/",
    { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      return { ticket: issueWsTicket(currentUserId(request)), expiresIn: WS_TICKET_TTL_MS / 1000 };
    },
  );
}
