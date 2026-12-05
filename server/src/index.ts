import { registerPrivateMediaGuard } from "./media/private-guard.ts";
import { registerAvatarThumbnails } from "./media/thumbnails.ts";
/**
 * Точка входа API «Я Онлайн».
 *
 * Слушает 127.0.0.1:PORT — наружу ничего не публикует.
 * Всё внешнее движение идёт через Nginx (TLS, заголовки, rate limit).
 *
 * Пути смонтированы с префиксом /api, чтобы Nginx мог проксировать
 * location /api/ без переписывания путей.
 */
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import cron from "node-cron";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { runSeedRefresh } from "./seed/refresh.ts";
import { runRegionalDemo } from "./seed/regional-job.ts";
import { geoRoutes } from "./routes/geo.ts";
import { runUrgentJobs } from "./listings/urgent-jobs.ts";
import { runAccountPurge } from "./jobs/purge-deleted-accounts.ts";


import { rateLimitSubject } from "./auth/tokens.ts";
import { registerAbuseLog } from "./security/abuse-log.ts";
import { closeRedis, getRedis } from "./security/redis.ts";
import { healthcheck, pool, query } from "./db.ts";
import { env } from "./env.ts";
import { registerErrorHandler } from "./http.ts";

import { adminRoutes } from "./routes/admin.ts";
import { adminSessionRoutes } from "./routes/admin-session.ts";
import { authRoutes } from "./routes/auth.ts";
import { chatRoutes } from "./routes/chat.ts";
import { storyRoutes } from "./routes/stories.ts";
import { contactsRoutes } from "./routes/contacts.ts";
import { confirmRoutes } from "./routes/confirm.ts";
import { listingRoutes } from "./routes/listings.ts";
import { matchingRoutes } from "./routes/matching.ts";
import { mediaRoutes } from "./routes/media.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { onboardingRoutes } from "./routes/onboarding.ts";
import { profileRoutes } from "./routes/profile.ts";
import { linkPreviewRoutes } from "./routes/link-preview.ts";
import { presenceRoutes } from "./routes/presence.ts";
import { pushRoutes } from "./routes/push.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { spaceRoutes } from "./routes/spaces.ts";
import { liveCardRoutes } from "./routes/live-cards.ts";
import { spaceBoardRoutes } from "./routes/space-board.ts";
import { supportRoutes } from "./routes/support.ts";
import { trustRoutes } from "./routes/trust.ts";
import { chatSocketRoutes } from "./ws/chat.ts";
import { liveSocketRoutes } from "./ws/live.ts";
import { notificationSocketRoutes } from "./ws/notifications.ts";
import { registerWsTicketBridge, wsTicketRoutes } from "./ws/ticket.ts";

const app = Fastify({
  logger: {
    level: env.isProd ? "info" : "debug",
    // В логи не должны попадать тела запросов: там пароли и селфи.
    redact: ["req.headers.authorization", "req.headers.cookie", "res.headers.set-cookie"],
    serializers: {
      req(request) {
        const url = String(request.url ?? "");
        return { method: request.method, url: /\/api\/auth\/(yandex|telegram)\/callback|^\/ws\//.test(url) ? url.split("?")[0] : url,
          remoteAddress: request.ip };
      },
    },
  },
  // Nginx стоит впереди: доверяем X-Forwarded-For, иначе rate limit
  // увидит один IP (сам Nginx) на всех пользователей.
  trustProxy: "127.0.0.1",
  // JSON-тело ограничено 1 МБ: обычные запросы намного меньше, а раздутое
  // тело — дешёвый способ загрузить сервер. Файлы идут через multipart и
  // имеют свой лимит (см. регистрацию multipart ниже), 6 МБ нужны только
  // для data URL селфи верификации.
  bodyLimit: 1024 * 1024,
});

registerErrorHandler(app);
// Журнал подозрительной активности: каждый 429 и 403 (см. ABUSE_LOG_FILE).
registerAbuseLog(app);

await app.register(helmet, {
  // API отдаёт только JSON; CSP для статики настраивается в Nginx.
  contentSecurityPolicy: false,
});

await app.register(cors, {
  origin: env.corsOrigins.length > 0 ? env.corsOrigins : false,
  credentials: true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
});

await app.register(cookie, {});
registerPrivateMediaGuard(app);
// Миниатюры фото профиля (?w=128|256|384) и бессрочный кэш их оригиналов.
registerAvatarThumbnails(app);

// Загрузка фото/видео профиля и видео-селфи верификации.
await app.register(multipart, {
  attachFieldsToBody: false,
  limits: { fileSize: 40 * 1024 * 1024, files: 1, fields: 5 },
});

const redis = getRedis(app.log);

await app.register(rateLimit, {
  // Счётчики в Redis: общие для всех процессов PM2 и не сбрасываются при
  // перезапуске, иначе лимит обходится через reload.
  ...(redis ? { redis } : {}),
  // Файлы вложений и постеры — статика: права проверяет private-guard, частоту
  // ограничивает Nginx (media_zone). В общий счётчик 300/мин они не входят: лента с
  // десятками голосовых иначе исчерпывает лимит, и тогда отваливаются сокеты и обновление чата.
  allowList: (request) =>
    request.method === "GET" && /^\/(?:api\/media-file|media|api\/chat-video-poster)\//.test(request.url),
  max: 300,
  timeWindow: "1 minute",
  // Считаем по аккаунту, а не по IP: иначе лимит обходится сменой сети,
  // а офис или мобильный оператор упирается в общий счётчик.
  // Отдельные лимиты для входа, верификации и объявлений заданы в роутах.
  keyGenerator: (request) => rateLimitSubject(request.headers.authorization, request.ip),
  errorResponseBuilder: () => ({
    statusCode: 429,
    error: "Too Many Requests",
    message: "Слишком много запросов подряд. Немного подождите и попробуйте снова.",
  }),
});

await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

app.get("/api/health", async (_request, reply) => {
  const dbOk = await healthcheck();
  return reply.status(dbOk ? 200 : 503).send({ ok: dbOk, uptime: process.uptime() });
});

// Раздача пользовательских фото и видео.
// В проде тот же путь может отдавать Nginx напрямую (это быстрее), но и без
// него ссылки рабочие: иначе картинки запрашиваются с домена сайта и не
// находятся. Приватный каталог верификации (VERIFICATION_DIR) здесь не
// участвует — он не раздаётся никогда.
{
  const configured = new URL(env.MEDIA_BASE_URL, "http://localhost").pathname.replace(/\/?$/, "/");
  // Раздаём и настроенный префикс, и оба исторических: ссылки, сохранённые в
  // базе раньше, продолжают открываться после смены MEDIA_BASE_URL.
  const prefixes = [...new Set([configured, "/media/", "/api/media-file/"])];
  await mkdir(env.MEDIA_DIR, { recursive: true });
  for (const [index, prefix] of prefixes.entries()) {
    await app.register(fastifyStatic, {
      root: path.resolve(env.MEDIA_DIR),
      prefix,
      index: false,
      dotfiles: "deny",
      decorateReply: index === 0,
      // Файлы иммутабельны: имя содержит UUID, перезаписи не бывает.
      cacheControl: true,
      maxAge: "30d",
    });
  }
}


await app.register(authRoutes, { prefix: "/api/auth" });
await app.register(profileRoutes, { prefix: "/api/profiles" });
await app.register(geoRoutes, { prefix: "/api/geo" });
await app.register(matchingRoutes, { prefix: "/api/matching" });
await app.register(chatRoutes, { prefix: "/api/chat" });
await app.register(contactsRoutes, { prefix: "/api/contacts" });
await app.register(storyRoutes, { prefix: "/api/stories" });
await app.register(spaceRoutes, { prefix: "/api/spaces" });
await app.register(liveCardRoutes, { prefix: "/api/spaces" });
await app.register(spaceBoardRoutes, { prefix: "/api/spaces" });
await app.register(onboardingRoutes, { prefix: "/api/onboarding" });
await app.register(trustRoutes, { prefix: "/api/trust" });
await app.register(mediaRoutes, { prefix: "/api/media" });
await app.register(settingsRoutes, { prefix: "/api/settings" });
await app.register(confirmRoutes, { prefix: "/api/confirm" });
await app.register(supportRoutes, { prefix: "/api/support" });
await app.register(listingRoutes, { prefix: "/api/listings" });
await app.register(notificationRoutes, { prefix: "/api/notifications" });
await app.register(pushRoutes, { prefix: "/api/push" });
await app.register(presenceRoutes, { prefix: "/api/presence" });
await app.register(linkPreviewRoutes, { prefix: "/api/link-preview" });
// Админка: отдельный, более строгий лимит поверх общего (300/мин).
await app.register(
  async (scope) => {
    await scope.register(rateLimit, {
      max: 60,
      timeWindow: "1 minute",
      keyGenerator: (request) => rateLimitSubject(request.headers.authorization, request.ip),
      errorResponseBuilder: () => ({
        statusCode: 429,
        error: "Too Many Requests",
        message: "Слишком много запросов к админке. Подождите минуту.",
      }),
    });
    // Вход отдельно и БЕЗ requireAdmin: свой лимит 5 попыток / 10 минут.
    await scope.register(adminSessionRoutes);
    await scope.register(adminRoutes);
  },
  { prefix: "/api/admin" },
);
// Билеты WebSocket: хук должен быть подключён до регистрации сокетов.
registerWsTicketBridge(app);
await app.register(wsTicketRoutes, { prefix: "/api/ws-ticket" });
await app.register(chatSocketRoutes, { prefix: "/ws" });
await app.register(notificationSocketRoutes, { prefix: "/ws" });
await app.register(liveSocketRoutes, { prefix: "/ws" });

// Демо-контент освежается сам, без ручного захода по SSH: каждый день в 04:00
// по времени сервера. Логика живёт в репозитории, а не в системном crontab.
// Реальные данные (is_seed = false) задача не трогает.
cron.schedule("0 4 * * *", () => {
  void runSeedRefresh(app.log);
});


if (env.REGIONAL_DEMO_ENABLED === "true") {
  const regionalTask = cron.schedule("*/5 * * * *", () => {
    void runRegionalDemo(app.log);
  });
  void runRegionalDemo(app.log);
  app.addHook("onClose", async () => { regionalTask.stop(); });
}

// Дополнительно: одно обновление при старте, если демо-контент не освежался
// больше суток. Так после деплоя лента сразу выглядит живой, не дожидаясь 04:00.
// Отметка времени хранится в БД, поэтому частые рестарты PM2 задачу не разгоняют.
void (async () => {
  try {
    const stale = await query<{ stale: boolean }>(
      `SELECT COALESCE(max(created_at) < now() - interval '1 day', true) AS stale
         FROM listings WHERE is_seed = true AND state = 'active'`,
    );
    if (stale[0]?.stale) await runSeedRefresh(app.log);
  } catch (error) {
    app.log.error(`[seed-refresh] проверка при старте не удалась: ${String(error)}`);
  }
})();



// Окончательное удаление аккаунтов после окна восстановления: каждую ночь в 03:30
// и один раз через 90 секунд после старта (чтобы результат было видно в логе).
cron.schedule("30 3 * * *", () => {
  void runAccountPurge(app.log);
});
setTimeout(() => { void runAccountPurge(app.log); }, 90_000).unref();

// Корректное завершение: PM2 присылает SIGINT/SIGTERM при reload.
const urgentTimer = setInterval(() => { void runUrgentJobs(); }, 15000);
urgentTimer.unref();
app.addHook("onClose", async () => { clearInterval(urgentTimer); });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    app.log.info(`Получен ${signal}, закрываю соединения`);
    await app.close();
    await closeRedis();
    await pool.end();
    process.exit(0);
  });
}

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(`API слушает http://${env.HOST}:${env.PORT}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
