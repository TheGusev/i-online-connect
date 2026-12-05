import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

import { highlightMessageBubble } from "./message-highlight";

const PARAM = "m";
const WAIT_MS = 8000;
const POLL_MS = 150;

/**
 * Баннер или центр уведомлений открывает чат с параметром ?m=<id>. Ждём, пока сообщение
 * появится в списке, прокручиваем к нему и подсвечиваем. Если его нет в загруженной
 * части истории, чат остаётся как есть (откроется на новых сообщениях).
 * Эффект зависит от адреса: переход между чатами внутри раздела тоже срабатывает.
 */
export function NotificationJump() {
  const locationHref = useRouterState({ select: (state) => state.location.href });

  useEffect(() => {
    const url = new URL(window.location.href);
    const messageId = url.searchParams.get(PARAM);
    if (!messageId || !/^[\w-]{8,64}$/.test(messageId)) return;
    if (!/^\/chat\/[^/]+\/?$/.test(url.pathname)) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers: number[] = [];
    const later = (run: () => void, ms: number) => {
      timers.push(window.setTimeout(run, ms));
    };
    const find = () => document.getElementById(`message-${messageId}`);
    const show = (node: HTMLElement) => {
      node.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: reduce ? "auto" : "smooth",
      });
      const bubble = node.querySelector<HTMLElement>("[data-bubble]") ?? node;
      highlightMessageBubble(bubble);
    };
    const forget = () => {
      const clean = new URL(window.location.href);
      if (!clean.searchParams.has(PARAM)) return;
      clean.searchParams.delete(PARAM);
      window.history.replaceState(
        window.history.state,
        "",
        `${clean.pathname}${clean.search}${clean.hash}`,
      );
    };

    const started = Date.now();
    const poll = window.setInterval(() => {
      const node = find();
      if (!node) {
        if (Date.now() - started > WAIT_MS) window.clearInterval(poll);
        return;
      }
      window.clearInterval(poll);
      later(() => {
        const current = find();
        if (!current) return;
        show(current);
        forget();
      }, 350);
      // Чат мог сам прокрутиться вниз после первой загрузки: повторяем, если сообщение вне экрана.
      later(() => {
        const current = find();
        if (!current) return;
        const rect = current.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) show(current);
      }, 1300);
    }, POLL_MS);

    return () => {
      window.clearInterval(poll);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [locationHref]);

  return null;
}
