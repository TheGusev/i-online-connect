/** Сегменты по числу историй автора: видно, сколько историй у профиля и на какой мы сейчас. */
export function StorySegments({
  ids,
  index,
  disabled,
  onSelect,
}: {
  ids: string[];
  index: number;
  disabled?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      data-story-segments=""
      role="group"
      aria-label={`История ${index + 1} из ${ids.length}`}
      className="absolute inset-x-3 bottom-full z-30 mb-1 flex items-center gap-1"
    >
      {ids.map((id, position) => (
        <button
          key={id}
          type="button"
          disabled={disabled}
          aria-label={`История ${position + 1} из ${ids.length}`}
          aria-current={position === index ? "true" : undefined}
          onClick={() => onSelect(id)}
          className="grid h-6 min-w-0 flex-1 place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <span
            className={`block w-full rounded-full transition-all duration-300 ${
              position === index
                ? "h-1.5 bg-primary shadow-glow"
                : position < index
                  ? "h-1 bg-primary/70"
                  : "h-1 bg-white/30"
            }`}
          />
        </button>
      ))}
    </div>
  );
}
