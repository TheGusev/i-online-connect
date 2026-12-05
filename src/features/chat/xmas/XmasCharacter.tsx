import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

const CHARACTERS = ["\u26C4", "\uD83E\uDDD1\u200D\uD83C\uDF84", "\uD83C\uDF85"] as const; // снеговик, Снегурочка (запасной значок), Дед Мороз
const SIZE = 22;
const STEP_MS = 1700;
const SCROLL_QUIET_MS = 350;

const css = `
.xmas-char{position:absolute;left:0;top:0;z-index:5;width:${SIZE}px;height:${SIZE}px;font-size:${SIZE - 4}px;line-height:${SIZE}px;text-align:center;pointer-events:none;user-select:none;will-change:transform;transition:transform 1.3s linear}
.xmas-char[data-jump="1"]{transition:transform .5s cubic-bezier(.3,1.5,.5,1)}
@media(prefers-reduced-motion:reduce){.xmas-char{transition:none}}
`;

/**
 * Персонаж ходит по пузырям сообщений. Позиция считается в координатах контента,
 * поэтому прокрутка его не ломает; решения принимаются только когда скролл затих.
 * Родитель (contentRef) должен быть relative. Компонент не меняет раскладку и scrollTop.
 */
export function XmasCharacter({ scrollerRef, contentRef }: {
  scrollerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
}) {
  const [glyph] = useState(() => CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)]!);
  const node = useRef<HTMLSpanElement | null>(null);
  const state = useRef({ el: null as HTMLElement | null, x: 0, dir: 1, lastScroll: 0 });

  useEffect(() => {
    const scroller = scrollerRef.current, content = contentRef.current, me = node.current;
    if (!scroller || !content || !me) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const s = state.current;
    const onScroll = () => { s.lastScroll = performance.now(); };
    scroller.addEventListener("scroll", onScroll, { passive: true });

    const bubbles = () => [...content.querySelectorAll<HTMLElement>("[data-bubble]")];
    const visible = () => {
      const box = scroller.getBoundingClientRect();
      const cs = getComputedStyle(scroller);
      const top = box.top + (parseFloat(cs.paddingTop) || 0), bottom = box.bottom - (parseFloat(cs.paddingBottom) || 0);
      return bubbles().filter(b => { const r = b.getBoundingClientRect(); return r.height > 0 && r.top >= top && r.bottom <= bottom; });
    };
    const place = (b: HTMLElement, x: number, jump: boolean) => {
      const c = content.getBoundingClientRect(), r = b.getBoundingClientRect();
      const left = r.left - c.left, width = Math.max(0, r.width - SIZE);
      s.x = Math.min(Math.max(0, x), width);
      me.dataset["jump"] = jump ? "1" : "0";
      me.style.transform = `translate3d(${left + s.x}px,${r.top - c.top - SIZE + 2}px,0)`;
      s.el = b;
    };
    const step = () => {
      if (document.hidden || performance.now() - s.lastScroll < SCROLL_QUIET_MS) return;
      const list = visible();
      if (!list.length) return;
      const cur = s.el && s.el.isConnected && list.includes(s.el) ? s.el : null;
      if (!cur) { place(list[Math.floor(Math.random() * list.length)]!, 0, true); return; }
      if (reduce) { place(cur, s.x, false); return; }
      const idx = list.indexOf(cur), width = Math.max(0, cur.getBoundingClientRect().width - SIZE);
      const wantJump = Math.random() < 0.3 && idx < list.length - 1;
      if (wantJump) { place(list[idx + 1]!, Math.random() * Math.max(0, list[idx + 1]!.getBoundingClientRect().width - SIZE), true); return; }
      if (Math.random() < 0.08 && idx > 0) { place(list[0]!, 0, true); return; }
      let nx = s.x + s.dir * (24 + Math.random() * 50);
      if (nx > width || nx < 0) { s.dir = -s.dir; nx = Math.min(Math.max(0, nx), width); }
      place(cur, nx, false);
    };
    step();
    const timer = window.setInterval(step, STEP_MS);
    return () => { window.clearInterval(timer); scroller.removeEventListener("scroll", onScroll); };
  }, [scrollerRef, contentRef]);

  return (
    <span ref={node} aria-hidden="true" className="xmas-char" data-xmas-character="">
      <style>{css}</style>{glyph}
    </span>
  );
}
