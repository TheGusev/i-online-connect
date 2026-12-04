import { useSessionStore } from "@/store/useSessionStore";

/**
 * Кэш аватарок на устройстве.
 *
 * На iPhone (WebKit) браузерный HTTP-кэш не удерживал эти файлы: один и тот же
 * аватар скачивался при каждом возврате к списку. Здесь файл один раз
 * сохраняется в Cache Storage (на пользователя) и показывается через blob-URL
 * из памяти. Кэш стирается при выходе и смене пользователя.
 */
const PREFIX = "ya-avatar-";
const VERSION = "v1";
const MAX_ENTRIES = 300;
const MAX_MEMORY = 200;
const PARALLEL = 4;
const RETRY_DELAYS_MS = [800, 2400];
const FETCH_TIMEOUT_MS = 15_000;

class PermanentError extends Error {}

const objectUrls = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();
const waiting: Array<() => void> = [];
let running = 0;
let watching = false;
let cleanedFor = "";

export function isAvatarCacheAvailable(): boolean {
  return typeof window !== "undefined" && "caches" in window && typeof URL.createObjectURL === "function";
}

/** Уже загруженный аватар из памяти: можно показывать синхронно. */
export function peekAvatar(url: string): string | undefined {
  return objectUrls.get(url);
}

function cacheName(): string | null {
  const id = useSessionStore.getState().user?.id;
  return id ? `${PREFIX}${VERSION}-${id}` : null;
}

function remember(url: string, objectUrl: string) {
  if (objectUrls.size >= MAX_MEMORY) {
    // Старый blob-URL не отзываем: его может показывать <img> на экране.
    const oldest = objectUrls.keys().next().value;
    if (oldest !== undefined) objectUrls.delete(oldest);
  }
  objectUrls.set(url, objectUrl);
}

function acquire(): Promise<void> {
  if (running < PARALLEL) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(() => {
      running += 1;
      resolve();
    });
  });
}

function release() {
  running -= 1;
  waiting.shift()?.();
}

export async function clearAvatarCache(): Promise<void> {
  for (const objectUrl of objectUrls.values()) URL.revokeObjectURL(objectUrl);
  objectUrls.clear();
  cleanedFor = "";
  if (!isAvatarCacheAvailable()) return;
  const names = await caches.keys().catch(() => [] as string[]);
  await Promise.all(names.filter((name) => name.startsWith(PREFIX)).map((name) => caches.delete(name)));
}

function watchSession() {
  if (watching) return;
  watching = true;
  useSessionStore.subscribe((state, previous) => {
    const loggedOut = state.status === "guest" && previous.status !== "guest";
    const switched = Boolean(previous.user && state.user && previous.user.id !== state.user.id);
    if (loggedOut || switched) void clearAvatarCache();
  });
}

async function openCache(): Promise<Cache | null> {
  const name = cacheName();
  if (!isAvatarCacheAvailable() || !name) return null;
  watchSession();
  const cache = await caches.open(name);
  if (cleanedFor !== name) {
    cleanedFor = name;
    const names = await caches.keys();
    await Promise.all(names.filter((item) => item.startsWith(PREFIX) && item !== name).map((item) => caches.delete(item)));
  }
  return cache;
}

async function fetchBlob(url: string): Promise<Blob> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      const permanent = response.status >= 400 && response.status < 500 && response.status !== 429;
      throw permanent ? new PermanentError(`HTTP ${response.status}`) : new Error(`HTTP ${response.status}`);
    }
    if (!(response.headers.get("Content-Type") ?? "").startsWith("image/")) throw new PermanentError("not an image");
    return await response.blob();
  } finally {
    clearTimeout(timer);
  }
}

async function trim(cache: Cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
    await cache.delete(key);
  }
}

async function load(url: string): Promise<string | null> {
  let cache: Cache | null = null;
  try {
    cache = await openCache();
  } catch {
    cache = null;
  }
  if (!cache) return null;
  try {
    const hit = await cache.match(url);
    if (hit) {
      const objectUrl = URL.createObjectURL(await hit.blob());
      remember(url, objectUrl);
      return objectUrl;
    }
  } catch {
    // не вышло прочитать из кэша — идём в сеть
  }
  await acquire();
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const blob = await fetchBlob(url);
        try {
          await cache.put(url, new Response(blob, { headers: { "Content-Type": blob.type } }));
          await trim(cache);
        } catch {
          // кэш необязателен: показываем и без него
        }
        const objectUrl = URL.createObjectURL(blob);
        remember(url, objectUrl);
        return objectUrl;
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        if (error instanceof PermanentError || delay === undefined) return null;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  } finally {
    release();
  }
}

/** Blob-URL аватара: из памяти, из Cache Storage или из сети (один запрос на файл). */
export function loadAvatar(url: string): Promise<string | null> {
  const known = objectUrls.get(url);
  if (known) return Promise.resolve(known);
  let promise = inFlight.get(url);
  if (!promise) {
    promise = load(url).finally(() => {
      inFlight.delete(url);
    });
    inFlight.set(url, promise);
  }
  return promise;
}
