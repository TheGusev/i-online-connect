const COLORS = ["#ff3b3b", "#ffd400", "#3bff6a", "#3bb7ff", "#ff4bd8", "#ff9a1f"];
const COUNT = 25;
const SWAGS = 5;
const PER = COUNT / SWAGS;
/** Провисание провода в px (≈1 мм): не больше 1,5 мм. */
const SAG = 4;

const BULBS = Array.from({ length: COUNT }, (_, i) => {
  const swag = Math.floor(i / PER);
  const u = ((i % PER) + 0.5) / PER;
  return {
    color: COLORS[i % COLORS.length]!,
    left: `${(((swag + u) / SWAGS) * 100).toFixed(3)}%`,
    top: (4 * SAG * u * (1 - u)).toFixed(2),
    dur: `${(0.7 + ((i * 37) % 17) / 10).toFixed(2)}s`,
    delay: `${(((i * 53) % 20) / 10).toFixed(2)}s`,
    peak: (0.55 + ((i * 29) % 10) / 22).toFixed(2),
  };
});

const PATH = `M0,0 ${Array.from({ length: SWAGS }, (_, s) =>
  `Q${((s + 0.5) * 100) / SWAGS},${2 * SAG} ${((s + 1) * 100) / SWAGS},0`).join(" ")}`;

const css = `
@keyframes xmas-bulb{0%,100%{opacity:.2;box-shadow:0 0 1px var(--c)}50%{opacity:var(--p);box-shadow:0 0 5px 1px var(--c)}}
.xmas-bulb{animation:xmas-bulb var(--d) ease-in-out var(--s) infinite}
@media(prefers-reduced-motion:reduce){.xmas-bulb{animation:none;opacity:.85}}
`;

/** Гирлянда по нижней кромке шапки: провод с лёгким провисанием дугами. Родитель должен быть relative. */
export function XmasGarland() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0">
      <style>{css}</style>
      <svg viewBox={`0 0 100 ${SAG}`} preserveAspectRatio="none"
        className="absolute inset-x-0 top-0 w-full overflow-visible" style={{ height: SAG }}>
        <path d={PATH} fill="none" stroke="rgba(16,185,129,.6)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      {BULBS.map((b, i) => (
        <i key={i} className="xmas-bulb absolute block h-[6px] w-[4px] rounded-full"
          style={{ left: b.left, top: `${b.top}px`, transform: "translateX(-50%)", background: b.color,
            "--c": b.color, "--d": b.dur, "--s": b.delay, "--p": b.peak } as React.CSSProperties} />
      ))}
    </div>
  );
}
