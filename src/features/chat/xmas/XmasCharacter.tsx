import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

const CHARACTERS = ["\u26C4", "\uD83E\uDDD1\u200D\uD83C\uDF84", "\uD83C\uDF85"] as const; // снеговик, Снегурочка (запасной значок), Дед Мороз
const SIZE = 22;
const STEP_MS = 1700;
const SCROLL_QUIET_MS = 350;
const SLIP_MS = 380;
const FALL_MS = 480;
const DUST_MS = 1000;

const css = `
.xmas-char{position:absolute;left:0;top:0;z-index:5;width:${SIZE}px;height:${SIZE}px;font-size:${SIZE - 4}px;line-height:${SIZE}px;text-align:center;pointer-events:none;user-select:none;will-change:transform;transition:transform 1.3s linear}
.xmas-char[data-jump="1"]{transition:transform .5s cubic-bezier(.3,1.5,.5,1)}
.xmas-char[data-jump="fall"]{transition:transform ${FALL_MS}ms cubic-bezier(.55,0,.85,.4)}
.xmas-char[data-jump="2"]{transition:none}
.xmas-char .xi{display:block;transform-origin:50% 100%}
.xmas-char[data-fx="slip"] .xi{animation:xmas-slip ${SLIP_MS}ms ease-in forwards}
.xmas-char[data-fx="dust"] .xi{animation:xmas-dust ${DUST_MS}ms ease-out}
.xmas-char[data-fx="dust"]::after{content:"";position:absolute;left:50%;bottom:0;width:3px;height:3px;border-radius:50%;background:rgba(255,255,255,.85);box-shadow:-9px 1px 0 rgba(255,255,255,.6),9px 1px 0 rgba(255,255,255,.6),-5px -4px 0 rgba(255,255,255,.5),5px -4px 0 rgba(255,255,255,.5);animation:xmas-puff ${DUST_MS}ms ease-out forwards}
@keyframes xmas-slip{0%{transform:rotate(0)}30%{transform:rotate(-35deg) translateX(-3px)}60%{transform:rotate(30deg) translateX(3px)}100%{transform:rotate(-70deg) translateY(2px)}}
@keyframes xmas-dust{0%{transform:scale(1.2,.7)}25%{transform:rotate(-14deg)}50%{transform:rotate(14deg)}75%{transform:rotate(-8deg)}100%{transform:rotate(0)}}
@keyframes xmas-puff{from{opacity:1;transform:translateY(0) scale(1)}to{opacity:0;transform:translateY(-6px) scale(1.6)}}
@media(prefers-reduced-motion:reduce){.xmas-char,.xmas-char .xi,.xmas-char::after{transition:none!important;animation:none!important}}
`;

/**
 * Персонаж ходит только по текстовым и голосовым пузырям (data-xmas-walk).
 * - Свайп по пузырю, на котором он стоит, — подскальзывается и падает на следующий нижний.
 * - grounded (клавиатура/режим ответа) — падает в правый нижний угол видимой области, встаёт и отряхивается.
 *   Левый угол не занимает: там индикатор записи голосового и набора текста.
 * Позиция считается в координатах контента (contentRef — relative); раскладку и scrollTop не меняет.
 */
export function XmasCharacter({ scrollerRef, contentRef, grounded = false }: {
  scrollerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  grounded?: boolean;
}) {
  const [glyph] = useState(() => CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)]!);
  const node = useRef<HTMLSpanElement | null>(null);
  const api = useRef<{ ground: (on: boolean) => void } | null>(null);

  useEffect(() => {
    const scroller = scrollerRef.current, content = contentRef.current, me = node.current;
    if (!scroller || !content || !me) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const s = { el: null as HTMLElement | null, x: 0, dir: 1, lastScroll: 0, busy: false, grounded: false };
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)); };
    const fx = (v: string) => { me.dataset["fx"] = reduce ? "" : v; };

    const walkables = () => [...content.querySelectorAll<HTMLElement>("[data-bubble][data-xmas-walk]")];
    const visible = () => {
      const box = scroller.getBoundingClientRect();
      const cs = getComputedStyle(scroller);
      const top = box.top + (parseFloat(cs.paddingTop) || 0), bottom = box.bottom - (parseFloat(cs.paddingBottom) || 0);
      return walkables().filter(b => { const r = b.getBoundingClientRect(); return r.height > 0 && r.top >= top && r.bottom <= bottom; });
    };
    const place = (b: HTMLElement, x: number, mode: string) => {
      const c = content.getBoundingClientRect(), r = b.getBoundingClientRect();
      const left = r.left - c.left, width = Math.max(0, r.width - SIZE);
      s.x = Math.min(Math.max(0, x), width);
      me.dataset["jump"] = mode;
      me.style.transform = `translate3d(${left + s.x}px,${r.top - c.top - SIZE + 2}px,0)`;
      s.el = b;
    };
    const placeGround = (mode: string) => {
      const sb = scroller.getBoundingClientRect(), c = content.getBoundingClientRect();
      const padB = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      me.dataset["jump"] = mode;
      me.style.transform = `translate3d(${Math.max(0, c.width - SIZE - 2)}px,${sb.bottom - padB - SIZE - c.top}px,0)`;
      s.el = null;
    };
    const recover = () => {
      fx("dust");
      later(() => { me.dataset["fx"] = ""; s.busy = false; if (s.grounded) placeGround("2"); }, reduce ? 0 : DUST_MS);
    };
    const fall = (target: HTMLElement | null, slip: boolean) => {
      s.busy = true;
      if (slip) fx("slip");
      later(() => {
        if (target && target.isConnected && !s.grounded) place(target, Math.random() * Math.max(0, target.getBoundingClientRect().width - SIZE), "fall");
        else placeGround("fall");
        later(recover, reduce ? 0 : FALL_MS);
      }, slip && !reduce ? SLIP_MS : 0);
    };
    const slipOff = () => {
      const list = visible(), idx = s.el ? list.indexOf(s.el) : -1;
      fall(idx >= 0 ? list[idx + 1] ?? null : null, true);
    };
    api.current = {
      ground: (on) => {
        s.grounded = on;
        if (on && !s.busy) fall(null, false);
        if (!on && !s.busy) s.el = null;
      },
    };

    let down: { x: number; y: number; b: Element | null } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, b: (e.target as Element | null)?.closest?.("[data-bubble]") ?? null }; };
    const onMove = (e: PointerEvent) => {
      if (!down || !s.el || s.busy || s.grounded || down.b !== s.el) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) { down = null; slipOff(); }
    };
    const onEnd = () => { down = null; };
    const onScroll = () => {
      s.lastScroll = performance.now();
      if (s.grounded && !s.busy) requestAnimationFrame(() => { if (s.grounded && !s.busy) placeGround("2"); });
    };
    scroller.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    scroller.addEventListener("pointermove", onMove, { capture: true, passive: true });
    scroller.addEventListener("pointerup", onEnd, { capture: true, passive: true });
    scroller.addEventListener("pointercancel", onEnd, { capture: true, passive: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => { if (s.grounded && !s.busy) placeGround("walk"); })
      : null;
    ro?.observe(scroller);

    const step = () => {
      if (s.busy || s.grounded || document.hidden || performance.now() - s.lastScroll < SCROLL_QUIET_MS) return;
      const list = visible();
      if (!list.length) return;
      const cur = s.el && s.el.isConnected && list.includes(s.el) ? s.el : null;
      if (!cur) { place(list[Math.floor(Math.random() * list.length)]!, 0, "1"); return; }
      if (reduce) { place(cur, s.x, "2"); return; }
      const idx = list.indexOf(cur), width = Math.max(0, cur.getBoundingClientRect().width - SIZE);
      if (Math.random() < 0.3 && idx < list.length - 1) {
        const next = list[idx + 1]!;
        place(next, Math.random() * Math.max(0, next.getBoundingClientRect().width - SIZE), "1");
        return;
      }
      if (Math.random() < 0.08 && idx > 0) { place(list[0]!, 0, "1"); return; }
      let nx = s.x + s.dir * (24 + Math.random() * 50);
      if (nx > width || nx < 0) { s.dir = -s.dir; nx = Math.min(Math.max(0, nx), width); }
      place(cur, nx, "walk");
    };
    step();
    const timer = window.setInterval(step, STEP_MS);
    return () => {
      window.clearInterval(timer);
      timers.forEach(window.clearTimeout);
      ro?.disconnect();
      scroller.removeEventListener("pointerdown", onDown, { capture: true });
      scroller.removeEventListener("pointermove", onMove, { capture: true });
      scroller.removeEventListener("pointerup", onEnd, { capture: true });
      scroller.removeEventListener("pointercancel", onEnd, { capture: true });
      scroller.removeEventListener("scroll", onScroll);
      api.current = null;
    };
  }, [scrollerRef, contentRef]);

  useEffect(() => { api.current?.ground(grounded); }, [grounded]);

  return (
    <span ref={node} aria-hidden="true" className="xmas-char" data-xmas-character="">
      <style>{css}</style><span className="xi">{glyph}</span>
    </span>
  );
}
