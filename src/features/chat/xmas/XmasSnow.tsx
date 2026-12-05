const FLAKES = Array.from({ length: 16 }, (_, i) => ({
  left: `${(i * 37 + 7) % 100}%`,
  size: 2 + (i % 3),
  dur: `${10 + ((i * 7) % 9)}s`,
  delay: `-${(i * 13) % 14}s`,
  drift: `${((i % 5) - 2) * 12}px`,
  opacity: 0.25 + (i % 4) * 0.12,
}));

const css = `
@keyframes xmas-snow{from{transform:translate3d(0,-10px,0)}to{transform:translate3d(var(--x),105vh,0)}}
.xmas-flake{animation:xmas-snow var(--d) linear var(--s) infinite;will-change:transform}
@media(prefers-reduced-motion:reduce){.xmas-flake{animation:none;display:none}}
`;

/** Лёгкий снег на фоне чата (за сообщениями, не перехватывает нажатия). */
export function XmasSnow() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-[1] overflow-hidden">
      <style>{css}</style>
      {FLAKES.map((f, i) => (
        <i key={i} className="xmas-flake absolute top-0 block rounded-full bg-white"
          style={{ left: f.left, width: f.size, height: f.size, opacity: f.opacity,
            "--d": f.dur, "--s": f.delay, "--x": f.drift } as React.CSSProperties} />
      ))}
    </div>
  );
}
