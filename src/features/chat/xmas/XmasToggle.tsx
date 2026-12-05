import { useXmasMode } from "./useXmasMode";

/** Миниатюрный вертикальный тумблер: ручка вверху — включено. */
export function XmasToggle({ className = "" }: { className?: string }) {
  const [on, toggle] = useXmasMode();
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Новогоднее настроение"
      onClick={() => toggle()}
      className={`grid size-10 shrink-0 place-items-center rounded-full border border-primary/40 text-primary transition-[background-color,box-shadow] hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}>
      <span aria-hidden="true"
        className={`relative block h-[22px] w-[11px] rounded-full transition-colors ${on ? "bg-primary/60 shadow-glow" : "bg-muted-foreground/40"}`}>
        <span className="absolute left-[1.5px] size-2 rounded-full bg-white transition-[top] duration-200"
          style={{ top: on ? "2px" : "12px" }} />
      </span>
    </button>
  );
}
