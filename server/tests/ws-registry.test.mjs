import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgres://nobody@127.0.0.1:5546/space_test';
process.env.JWT_ACCESS_SECRET ||= randomUUID() + randomUUID();
process.env.JWT_REFRESH_SECRET ||= randomUUID() + randomUUID();
const { pool } = await import('../src/db.ts');
const registry = await import('../src/ws/registry.ts');
const { issueWsTicket, registerWsTicketBridge } = await import('../src/ws/ticket.ts');
const Fastify = (await import('fastify')).default;
const websocket = (await import('@fastify/websocket')).default;
const { WebSocket } = await import('ws');

function fakeSocket() {
  const socket = new EventEmitter();
  socket.closed = null;
  socket.close = (code, reason) => { socket.closed = { code, reason }; socket.emit('close'); };
  return socket;
}

async function waitFor(check, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

const clients = [];
function connect(url) {
  const state = { code: null, reason: '', messages: [] };
  const ws = new WebSocket(url);
  ws.on('message', (data) => { state.messages.push(String(data)); });
  ws.on('close', (code, reason) => { state.code = code; state.reason = String(reason); });
  ws.on('error', () => {});
  state.ws = ws;
  clients.push(ws);
  return state;
}

const blocked = randomUUID();
const app = Fastify();
await app.register(websocket);
registerWsTicketBridge(app, { isActive: async (id) => id !== blocked });
app.get('/ws/probe', { websocket: true }, (socket, request) => {
  if (!request.query.token) { socket.close(4401, 'no token'); return; }
  socket.send('ok');
});
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address();
const url = (ticket) => `ws://127.0.0.1:${port}/ws/probe?ticket=${ticket}`;

try {
  await test('real upgrade: ticket connects once, socket is tracked and closed on revoke', async () => {
    const userId = randomUUID();
    const ticket = issueWsTicket(userId);
    const first = connect(url(ticket));
    assert.ok(await waitFor(() => first.messages.includes('ok')), 'first connection should receive ok');
    assert.ok(await waitFor(() => registry.connectedUserIds().includes(userId)), 'socket should be tracked');
    const replay = connect(url(ticket));
    assert.ok(await waitFor(() => replay.code === 4401), 'reused ticket must be rejected');
    assert.equal(replay.messages.length, 0);
    assert.equal(registry.closeUserSockets(userId), 1);
    assert.ok(await waitFor(() => first.code === 4401), 'revoked socket must close');
    assert.equal(first.reason, 'session revoked');
    assert.equal(registry.connectedUserIds().includes(userId), false);
  });

  await test('real upgrade: blocked account cannot connect even with a valid ticket', async () => {
    const client = connect(url(issueWsTicket(blocked)));
    assert.ok(await waitFor(() => client.code === 4401));
    assert.equal(client.messages.length, 0);
  });

  await test('limit per user closes the oldest sockets with 4429', () => {
    const userId = randomUUID();
    const sockets = [];
    for (let i = 0; i < registry.MAX_SOCKETS_PER_USER + 1; i++) {
      const socket = fakeSocket();
      sockets.push(socket);
      registry.trackSocket(userId, socket);
    }
    assert.equal(sockets[0].closed.code, 4429);
    assert.ok(sockets.slice(1).every((socket) => socket.closed === null));
    assert.equal(registry.closeUserSockets(userId), registry.MAX_SOCKETS_PER_USER);
  });

  await test('closing a socket removes it from the registry', () => {
    const userId = randomUUID();
    const socket = fakeSocket();
    registry.trackSocket(userId, socket);
    assert.ok(registry.connectedUserIds().includes(userId));
    socket.emit('close');
    assert.equal(registry.connectedUserIds().includes(userId), false);
  });

  await test('sweep closes inactive accounts and keeps a failed lookup harmless', async () => {
    const active = randomUUID();
    const gone = randomUUID();
    const activeSocket = fakeSocket();
    const goneSocket = fakeSocket();
    registry.trackSocket(active, activeSocket);
    registry.trackSocket(gone, goneSocket);
    await assert.rejects(registry.sweepInactive(async () => { throw new Error('db down'); }));
    assert.equal(activeSocket.closed, null);
    assert.equal(goneSocket.closed, null);
    const closed = await registry.sweepInactive(async (ids) => ids.filter((id) => id === active));
    assert.equal(closed, 1);
    assert.equal(goneSocket.closed.code, 4403);
    assert.equal(activeSocket.closed, null);
    registry.closeUserSockets(active);
  });
} finally {
  for (const ws of clients) ws.terminate();
  await app.close();
  await pool.end();
}
