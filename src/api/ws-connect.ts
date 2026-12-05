import { request } from "./client";
import { createTicketSocketFactory } from "./ticket-socket.mjs";

/** Одноразовый билет для WebSocket (POST /api/ws-ticket); null, если получить не удалось. */
export async function fetchWsTicket(): Promise<string | null> {
  try {
    const data = await request<{ ticket?: unknown }>("/ws-ticket", { method: "POST" });
    return typeof data?.ticket === "string" && data.ticket !== "" ? data.ticket : null;
  } catch {
    return null;
  }
}

/**
 * Замена new WebSocket(url) для адресов вида ...?token=...: токен уходит из адреса, вместо него идёт одноразовый
 * билет. Объект реализует только то, что использует приложение (readyState, обработчики on*, send, close).
 */
export const createTicketSocket = createTicketSocketFactory({
  fetchTicket: fetchWsTicket,
  createWebSocket: (url) => new WebSocket(url),
}) as unknown as (url: string) => WebSocket;
