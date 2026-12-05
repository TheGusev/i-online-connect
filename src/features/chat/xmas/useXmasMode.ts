import { useCallback, useSyncExternalStore } from "react";

const KEY = "ya-xmas-chat";
const EVENT = "ya-xmas-change";

function read(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}

/** Новогоднее настроение чатов: настройка хранится на устройстве. */
export function useXmasMode(): [boolean, (value?: boolean) => void] {
  const on = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((value?: boolean) => {
    const next = value ?? !read();
    try { localStorage.setItem(KEY, next ? "1" : "0"); } catch { /* приватный режим */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
