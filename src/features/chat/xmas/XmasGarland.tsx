const COLORS = ["#ff3b3b", "#ffd400", "#3bff6a", "#3bb7ff", "#ff4bd8", "#ff9a1f"];
const COUNT = 22;
const BULBS = Array.from({ length: COUNT }, (_, i) => ({
  color: COLORS[i % COLORS.length]!,
  left: `${(i + 0.5) * (100 / COUNT)}%`,
  dur: `${(0.7 + ((i * 37) % 17) / 10).toFixed(2)}s`,
  delay: `${(((i * 53) % 20) / 10).toFixed(2)}s`,
  peak: (0.55 + ((i * 29) % 10) / 22).toFixed(2),
}));

const css = `
@keyframes xmas-bulb{0%,100%{opacity:.2;box-shadow:0 0 1px var(--c)}50%{opacity:var(--p);box-shadow:0 0 9px 2px var(--c)}}
.xmas-bulb{animation:xmas-bulb var(--d) ease-in-out var(--s) infinite}
@media(prefers-reduced-motion:reduce){.xmas-bulb{animation:none;opacity:.85}}
`;

/** Ровная гирлянда по нижней кромке шапки. Родитель должен быть relative. */
export function XmasGarland() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0">
      <style>{css}</style>
      <div className="absolute inset-x-0 top-0 h-px bg-emerald-500/60" />
      {BULBS.map((b, i) => (
        <i key={i} className="xmas-bulb absolute block h-[11px] w-[7px] rounded-full"
          style={{ left: b.left, top: 1, background: b.color,
            "--c": b.color, "--d": b.dur, "--s": b.delay, "--p": b.peak } as React.CSSProperties} />
      ))}
    </div>
  );
}
