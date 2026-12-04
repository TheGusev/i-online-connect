const css = `
@keyframes story-ribbon-shine{from{transform:translateX(-120%)}to{transform:translateX(420%)}}
.story-ribbon-shine{animation:story-ribbon-shine 1.5s ease-in-out infinite}
@media(prefers-reduced-motion:reduce){.story-ribbon-shine{animation:none}}
`;

/** Фирменная анимированная лента загрузки: розовая заливка с бегущим бликом. */
export function StoryRibbon({ value, label }: { value: number; label: string }) {
  const percent = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-primary/15"
    >
      <style>{css}</style>
      <div
        className="relative h-full overflow-hidden rounded-full bg-primary transition-[width] duration-200 ease-out"
        style={{ width: `${percent}%` }}
      >
        <span
          aria-hidden="true"
          className="story-ribbon-shine absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/60 to-transparent"
        />
      </div>
    </div>
  );
}
