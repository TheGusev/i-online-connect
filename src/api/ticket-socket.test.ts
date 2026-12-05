import assert from "node:assert/strict";
import { test } from "node:test";

import { createTicketSocketFactory } from "./ticket-socket.mjs";

class FakeWebSocket {
  static created: FakeWebSocket[] = [];
  url: string;
  readyState = 0;
  sent: string[] = [];
  closedWith: [number | undefined, string | undefined] | null = null;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.created.push(this);
  }
  send(data: string) { this.sent.push(data); }
  close(code?: number, reason?: string) { this.closedWith = [code, reason]; this.readyState = 3; }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function build(fetchTicket: () => Promise<string | null>) {
  FakeWebSocket.created = [];
  return createTicketSocketFactory({
    fetchTicket,
    createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
  });
}

async function assertTokenFallback(fetchTicket: () => Promise<string | null>) {
  const create = build(fetchTicket);
  create("wss://example.test/ws/notifications?token=legacy.jwt");
  await flush();
  assert.equal(FakeWebSocket.created.length, 1);
  const url = new URL(FakeWebSocket.created[0]!.url);
  assert.equal(url.searchParams.get("token"), "legacy.jwt");
  assert.equal(url.searchParams.get("ticket"), null);
}

test("ticket socket: opens with a one-time ticket and never puts the token in the address", async () => {
  const create = build(async () => "tkt-1");
  const socket = create("wss://example.test/ws/chat/abc?token=secret.jwt.value&x=1");
  assert.equal(socket.readyState, 0);
  assert.equal(FakeWebSocket.created.length, 0);
  await flush();
  assert.equal(FakeWebSocket.created.length, 1);
  const url = new URL(FakeWebSocket.created[0]!.url);
  assert.equal(url.searchParams.get("ticket"), "tkt-1");
  assert.equal(url.searchParams.get("token"), null);
  assert.equal(url.searchParams.get("x"), "1");
  assert.equal(url.pathname, "/ws/chat/abc");
  assert.ok(!FakeWebSocket.created[0]!.url.includes("secret"));
});

test("ticket socket: falls back to the token when no ticket is issued", async () => {
  await assertTokenFallback(async () => null);
});

test("ticket socket: falls back to the token when the ticket request fails", async () => {
  await assertTokenFallback(async () => { throw new Error("offline"); });
});

test("ticket socket: closing before the ticket arrives never opens a socket", async () => {
  const create = build(async () => "tkt-2");
  const socket = create("wss://example.test/ws/live/space?token=a.b.c");
  socket.close();
  await flush();
  assert.equal(FakeWebSocket.created.length, 0);
  assert.equal(socket.readyState, 3);
});

test("ticket socket: forwards events, state, send and close to the real socket", async () => {
  const create = build(async () => "tkt-3");
  const socket = create("wss://example.test/ws/chat/abc?token=a.b.c");
  const seen: string[] = [];
  await flush();
  const inner = FakeWebSocket.created[0]!;
  socket.onmessage = (event) => { seen.push(String(event.data)); };
  inner.onmessage?.({ data: "hello" });
  assert.deepEqual(seen, ["hello"]);
  inner.readyState = 1;
  assert.equal(socket.readyState, 1);
  socket.send("ping");
  assert.deepEqual(inner.sent, ["ping"]);
  socket.close(1000, "bye");
  assert.deepEqual(inner.closedWith, [1000, "bye"]);
  assert.equal(socket.readyState, 3);
});

test("ticket socket: sending before the socket opens throws like a connecting WebSocket", () => {
  const create = build(async () => "tkt-4");
  const socket = create("wss://example.test/ws/chat/abc?token=a.b.c");
  assert.throws(() => socket.send("too early"));
});

test("ticket socket: reports a failed open as a close event and rejects bad addresses synchronously", async () => {
  const create = createTicketSocketFactory({
    fetchTicket: async () => "tkt-5",
    createWebSocket: () => { throw new Error("blocked"); },
  });
  const socket = create("wss://example.test/ws/notifications?token=a.b.c");
  const closes: number[] = [];
  socket.onclose = (event) => { closes.push(event.code); };
  await flush();
  assert.deepEqual(closes, [1006]);
  assert.equal(socket.readyState, 3);
  assert.throws(() => create("not a url"));
});
