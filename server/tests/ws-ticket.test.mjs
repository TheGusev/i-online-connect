import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgres://nobody@127.0.0.1:5546/space_test';
process.env.JWT_ACCESS_SECRET ||= randomUUID() + randomUUID();
process.env.JWT_REFRESH_SECRET ||= randomUUID() + randomUUID();
const { pool } = await import('../src/db.ts');
const { verifyAccessToken, signAccessToken } = await import('../src/auth/tokens.ts');
const { WS_TICKET_TTL_MS, consumeWsTicket, issueWsTicket, registerWsTicketBridge } = await import('../src/ws/ticket.ts');
const Fastify = (await import('fastify')).default;

const app = Fastify();
registerWsTicketBridge(app, { isActive: async () => true });
app.get('/ws/probe', async (request) => ({ token: request.query.token ?? null, ticket: request.query.ticket ?? null }));
app.get('/api/other', async (request) => ({ ticket: request.query.ticket ?? null, token: request.query.token ?? null }));

try {
  await test('ticket works exactly once', () => {
    const userId = randomUUID();
    const ticket = issueWsTicket(userId);
    assert.equal(consumeWsTicket(ticket), userId);
    assert.equal(consumeWsTicket(ticket), null);
  });

  await test('ticket expires after its lifetime and unknown tickets are rejected', () => {
    const ticket = issueWsTicket(randomUUID(), 1_000);
    assert.equal(consumeWsTicket(ticket, 1_000 + WS_TICKET_TTL_MS + 1), null);
    assert.equal(consumeWsTicket('not-a-ticket'), null);
  });

  await test('websocket request with a valid ticket receives a token of the ticket owner', async () => {
    const userId = randomUUID();
    const ticket = issueWsTicket(userId);
    const first = await app.inject({ method: 'GET', url: `/ws/probe?ticket=${ticket}` });
    const body = first.json();
    assert.equal(body.ticket, null);
    assert.equal((await verifyAccessToken(body.token)).sub, userId);
    const replay = await app.inject({ method: 'GET', url: `/ws/probe?ticket=${ticket}` });
    assert.equal(replay.json().token, '');
  });

  await test('ticket cannot override or smuggle a token, and legacy token still passes', async () => {
    const forged = await signAccessToken(randomUUID());
    const bad = await app.inject({ method: 'GET', url: `/ws/probe?ticket=wrong&token=${forged}` });
    assert.equal(bad.json().token, '');
    const legacy = await app.inject({ method: 'GET', url: `/ws/probe?token=${forged}` });
    assert.equal(legacy.json().token, forged);
  });

  await test('non-websocket paths are left alone', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/other?ticket=abc' });
    assert.equal(response.json().ticket, 'abc');
    assert.equal(response.json().token, null);
  });
} finally {
  await app.close();
  await pool.end();
}
