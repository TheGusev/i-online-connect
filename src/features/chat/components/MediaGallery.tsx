import { API_URL } from "@/api/client";
import { videoPosterUrl } from "../video-poster";
/**
 * Галерея всех фото и видео диалога или сообщества.
 *
 * Открывается поверх чата, чтобы не терять позицию в переписке. Данные
 * подгружаются страницами при прокрутке и обновляются при каждом открытии.
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight, Images, MessageCircle, Play, X, Download, FileText, Link2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { chatApi, mediaUrl, spacesApi } from "@/api";
import type { GalleryItem } from "@/api";
import { Button } from "@/components/ds";
import { cn } from "@/lib/utils";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { useOverlayPresence } from "@/lib/useOverlayPresence";
import { ZoomablePhoto } from "./ZoomablePhoto";
import { saveChatFile } from "../file-download";
import { fileSizeLabel } from "../file-rules";
import { toast } from "sonner";

type Scope = "conversation" | "space";
type Filter = "all" | "image" | "video" | "file" | "link";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Все" },
  { value: "image", label: "Фото" },
  { value: "video", label: "Видео" },
  { value: "file", label: "Документы" },
  { value: "link", label: "Ссылки" },
];

const EMPTY_TEXT: Record<Filter, string> = {
  all: "Здесь появятся фото и видео из переписки",
  image: "Фото пока нет",
  video: "Видео пока нет",
  file: "Документов пока нет",
  link: "Ссылок пока нет",
};

function durationLabel(ms: number) {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function dateLabel(iso: string) {
  return new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

export function useMediaGallery(scope: Scope, id: string, filter: Filter, enabled: boolean) {
  const kind = filter === "all" ? undefined : filter;
  return useInfiniteQuery({
    queryKey: ["gallery", scope, id, filter],
    queryFn: ({ pageParam }) =>
      scope === "conversation"
        ? chatApi.getConversationMedia(id, kind, pageParam)
        : spacesApi.getSpaceMedia(id, kind, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    staleTime: 0,
  });
}

/** Кнопка в шапке чата. */
export function MediaGalleryButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      onClick={onClick}
      aria-label="Медиа"
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full border border-primary/40 text-primary transition-[background-color,box-shadow] hover:bg-primary/10 active:shadow-glow",
        className,
      )}
    >
      <Images className="size-5" aria-hidden="true" />
    </Button>
  );
}

export function MediaGallery({
  scope,
  id,
  open,
  onClose,
  onShowInChat,
}: {
  scope: Scope;
  id: string;
  open: boolean;
  onClose: () => void;
  /** Переход к сообщению в ленте; по умолчанию ищем его среди уже загруженных. */
  onShowInChat?: (messageId: string) => Promise<boolean | void> | boolean | void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const { mounted, leaving } = useOverlayPresence(open, 260);
  const gallery = useMediaGallery(scope, id, filter, open);
  const items = gallery.data?.pages.flatMap((page) => page.items) ?? [];
  const sentinel = useRef<HTMLDivElement>(null);
  const isList = filter === "file" || filter === "link";

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !gallery.hasNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting && !gallery.isFetchingNextPage) void gallery.fetchNextPage();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [gallery, items.length]);

  useEffect(() => {
    if (!open) setViewIndex(null);
  }, [open]);

  useEffect(() => {
    if (!mounted) return;
    return lockBodyScroll();
  }, [mounted]);

  if (!mounted || typeof document === "undefined") return null;

  const showInChat = (item: { id: string }) => {
    setViewIndex(null);
    onClose();
    if (onShowInChat) {
      void Promise.resolve(onShowInChat(item.id))
        .then((found) => { if (found === false) toast("Сообщение слишком далеко в истории. Прокрутите чат вверх, чтобы подгрузить старые."); })
        .catch(() => undefined);
      return;
    }
    requestAnimationFrame(() => {
      const node = document.getElementById(`message-${item.id}`)
        ?? document.querySelector<HTMLElement>(`[data-tile-id="${item.id}"]`);
      node?.scrollIntoView({ block: "center", behavior: "smooth" });
      const bubble = node?.querySelector("[data-bubble]") ?? node;
      bubble?.classList.add("msg-flash");
      window.setTimeout(() => bubble?.classList.remove("msg-flash"), 1300);
    });
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Медиа" className={cn("fixed inset-0 z-[90] flex flex-col overflow-y-auto overscroll-contain bg-background", leaving ? "layer-leave" : "layer-enter")}>
      <div className="sticky top-0 z-10 bg-background">
      <header className="flex items-center gap-3 border-b border-border px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <h2 className="hud-title flex-1">Медиа</h2>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={onClose}
          aria-label="Закрыть галерею"
          className="grid size-10 place-items-center rounded-full border border-primary/40 text-primary"
        >
          <X className="size-5" aria-hidden="true" />
        </Button>
      </header>
      <div className="flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={filter === option.value}
            onClick={() => setFilter(option.value)}
            className={cn(
              "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors",
              filter === option.value
                ? "border-primary bg-primary text-primary-foreground shadow-glow"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      </div>
      <div className="flex-1 px-1 pb-[env(safe-area-inset-bottom)]">
        {gallery.isPending ? (
          <div className="grid grid-cols-3 gap-1">
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="aspect-square animate-pulse rounded-md bg-card" />
            ))}
          </div>
        ) : gallery.isError ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Не удалось загрузить галерею.</p>
        ) : items.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">{EMPTY_TEXT[filter]}</p>
        ) : isList ? (
          <GalleryList items={items as unknown as GalleryEntry[]} onShowInChat={showInChat} />
        ) : (
          <div className="grid grid-cols-3 gap-1">
            {items.map((item, index) => {
              const url = mediaUrl(item.mediaUrl) ?? item.mediaUrl;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setViewIndex(index)}
                  aria-label={item.kind === "video" ? "Открыть видео" : "Открыть фото"}
                  className="relative aspect-square overflow-hidden rounded-md border border-primary/15 bg-card"
                >
                  {item.kind === "video" ? (
                    <>
                      <video src={`${url}#t=0.1`} poster={videoPosterUrl(item.mediaUrl, API_URL)} preload="metadata" muted playsInline className="size-full object-cover" />
                      <span className="absolute inset-0 grid place-items-center">
                        <span className="grid size-8 place-items-center rounded-full bg-primary/90 text-primary-foreground shadow-glow">
                          <Play className="size-4" aria-hidden="true" />
                        </span>
                      </span>
                      {item.durationMs ? (
                        <span className="absolute bottom-1 right-1 rounded-full bg-background/80 px-1.5 text-[10px] font-semibold tabular-nums">
                          {durationLabel(item.durationMs)}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <img src={url} alt="" loading="lazy" className="size-full object-cover" />
                  )}
                </button>
              );
            })}
          </div>
        )}
        <div ref={sentinel} className="h-8" />
      </div>

      <GalleryViewer
        items={items}
        index={viewIndex}
        onIndex={setViewIndex}
        onClose={() => setViewIndex(null)}
        onShowInChat={showInChat}
      />
    </div>,
    document.body,
  );
}

export function GalleryViewer({
  items,
  index,
  onIndex,
  onClose,
  onShowInChat,
  extraActions,
}: {
  items: GalleryItem[];
  /** null — закрыт: окно ещё живёт в DOM, пока идёт анимация выхода. */
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  onShowInChat?: ((item: GalleryItem) => void) | undefined;
  /** Дополнительные действия внизу просмотра (ответить, удалить). */
  extraActions?: ((item: GalleryItem) => ReactNode) | undefined;
}) {
  const { mounted, leaving } = useOverlayPresence(index !== null, 260);
  const lastIndex = useRef(0);
  if (index !== null) lastIndex.current = index;
  const active = index ?? lastIndex.current;
  const item = items[active];
  if (!mounted || !item) return null;
  if (typeof document === "undefined") return null;
  return createPortal(<GalleryViewerReady items={items} index={active} item={item} leaving={leaving} onIndex={onIndex} onClose={onClose} onShowInChat={onShowInChat} extraActions={extraActions} />, document.body);
}

function GalleryViewerReady({
  items,
  index,
  item,
  leaving,
  onIndex,
  onClose,
  onShowInChat,
  extraActions,
}: {
  items: GalleryItem[];
  index: number;
  item: GalleryItem;
  leaving: boolean;
  onIndex: (index: number) => void;
  onClose: () => void;
  onShowInChat?: ((item: GalleryItem) => void) | undefined;
  extraActions?: ((item: GalleryItem) => ReactNode) | undefined;
}) {
  const [zoomed, setZoomed] = useState(false);
  const initialIndex = useRef(index);
  const zoomRef = useRef(false);
  const [viewportRef, embla] = useEmblaCarousel({
    startIndex: initialIndex.current,
    loop: false,
    duration: 16,
    skipSnaps: false,
    watchDrag: (_api, event) => !zoomRef.current && (!(event instanceof TouchEvent) || event.touches.length === 1),
  });
  const drag = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  const [pull, setPull] = useState(0);

  const goTo = useCallback((target: number, smooth = true) => {
    if (target < 0 || target >= items.length) return;
    embla?.scrollTo(target, !smooth);
  }, [embla, items.length]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);
  const next = useCallback(() => goTo(index + 1), [goTo, index]);

  useEffect(() => {
    if (!embla) return;
    const select = () => {
      const selected = embla.selectedScrollSnap();
      if (selected !== index) onIndex(selected);
      setZoomed(false);
    };
    embla.on("settle", select);
    return () => { embla.off("settle", select); };
  }, [embla, index, onIndex]);

  useEffect(() => {
    return lockBodyScroll();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") prev();
      if (event.key === "ArrowRight") next();
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, onClose, prev]);

  const progress = Math.min(1, pull / 300);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр вложения"
      className={cn("fixed inset-0 z-[95] flex select-none flex-col overflow-hidden", leaving ? "layer-leave" : "layer-enter")}
      style={{ backgroundColor: `color-mix(in oklab, var(--background) ${Math.round((1 - progress * 0.7) * 100)}%, transparent)` }}
    >
      <header className="flex items-center gap-3 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)]" style={{ opacity: 1 - progress }}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{item.authorName}</p>
          <p className="text-xs tabular-nums text-muted-foreground">{dateLabel(item.createdAt)} · {index + 1} из {items.length}</p>
        </div>
        <Button type="button" size="icon" variant="secondary" onClick={onClose} aria-label="Закрыть" className="size-10 border-primary/40 text-primary">
          <X className="size-5" aria-hidden="true" />
        </Button>
      </header>
      <div className="relative min-h-0 flex-1">
        <div
          ref={viewportRef}
          data-no-swipe
          className="size-full overflow-hidden overscroll-contain touch-pan-y"
          style={{
            transform: pull ? `translateY(${pull}px) scale(${1 - progress * 0.25})` : undefined,
            transition: pull ? undefined : "transform 260ms cubic-bezier(.22,1,.36,1)",
          }}
          onTouchStartCapture={(event) => {
            if (zoomed || event.touches.length !== 1) { drag.current = null; setPull(0); return; }
            const t = event.touches[0];
            drag.current = t ? { x: t.clientX, y: t.clientY, axis: null } : null;
          }}
          onTouchMoveCapture={(event) => {
            if (zoomed || event.touches.length !== 1) return;
            const d = drag.current;
            const t = event.touches[0];
            if (!d || !t) return;
            const dx = t.clientX - d.x;
            const dy = t.clientY - d.y;
            if (!d.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) d.axis = dy > Math.abs(dx) ? "y" : "x";
            if (d.axis === "y") setPull(Math.max(0, dy));
          }}
          onTouchEndCapture={() => {
            const closing = drag.current?.axis === "y" && pull > 120;
            drag.current = null;
            if (closing) onClose(); else setPull(0);
          }}
          onTouchCancel={() => { drag.current = null; setPull(0); }}
        >
          <div className="flex size-full touch-pan-y">
          {items.map((slide, i) => {
            const near = Math.abs(i - index) <= 1;
            const src = mediaUrl(slide.mediaUrl) ?? slide.mediaUrl;
            return (
              <div key={slide.id} className="grid h-full min-w-0 flex-[0_0_100%] place-items-center p-3">
                {!near ? null : slide.kind === "video" ? (
                  i === index ? (
                    <video src={src} poster={videoPosterUrl(slide.mediaUrl, API_URL)} controls playsInline autoPlay className="max-h-full max-w-full rounded-2xl" />
                  ) : (
                    <video src={src} poster={videoPosterUrl(slide.mediaUrl, API_URL)} preload="metadata" playsInline muted className="max-h-full max-w-full rounded-2xl" />
                  )
                ) : (
                  <div className="size-full overflow-hidden rounded-2xl" data-no-gesture>
                    <ZoomablePhoto
                      src={src}
                      className="gallery-img rounded-2xl"
                      key={`${slide.id}-${i === index ? "active" : "adjacent"}`}
                      {...(i === index ? { onZoomChange: (value: boolean) => { zoomRef.current = value; setZoomed(value); } } : {})}
                    />
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </div>
        {index > 0 ? (
          <Button type="button" size="icon" variant="secondary" onClick={prev} aria-label="Предыдущее" className="absolute left-3 top-1/2 hidden -translate-y-1/2 border-primary/40 text-primary sm:inline-flex">
            <ChevronLeft className="size-5" aria-hidden="true" />
          </Button>
        ) : null}
        {index < items.length - 1 ? (
          <Button type="button" size="icon" variant="secondary" onClick={next} aria-label="Следующее" className="absolute right-3 top-1/2 hidden -translate-y-1/2 border-primary/40 text-primary sm:inline-flex">
            <ChevronRight className="size-5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {onShowInChat || extraActions || item.kind === "image" || item.kind === "video" ? <div
        className="flex flex-nowrap items-center justify-center gap-3 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2 [&_button]:size-12 [&_button]:shrink-0 [&_button]:gap-0 [&_button]:rounded-full [&_button]:border [&_button]:border-primary/30 [&_button]:p-0 [&_button]:text-[0px] [&_button_svg]:size-5"
        style={{ opacity: 1 - progress }}
      >
        {item.kind === "image" || item.kind === "video" ? <Button variant="secondary" aria-label="Сохранить" title="Сохранить" onClick={() => void saveChatFile(item.mediaUrl, item.kind === "video" ? `video-${item.id}.mp4` : `photo-${item.id}.jpg`, item.kind === "image")}><Download aria-hidden="true" /></Button> : null}
        {extraActions?.(item)}
        {onShowInChat ? <Button
          type="button"
          variant="secondary"
          aria-label="Показать в чате"
          title="Показать в чате"
          onClick={() => onShowInChat(item)}
        ><MessageCircle aria-hidden="true" /></Button> : null}
      </div> : null}
    </div>
  );
}


type GalleryEntry = {
  id: string;
  kind: "file" | "link";
  mediaUrl: string;
  fileName?: string;
  fileSize?: number;
  text?: string;
  createdAt: string;
  authorName: string;
};

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Документы и ссылки списком: тап открывает, «В чате» ведёт к сообщению. */
function GalleryList({ items, onShowInChat }: { items: GalleryEntry[]; onShowInChat: (item: { id: string }) => void }) {
  return (
    <ul className="divide-y divide-border px-3" data-no-swipe>
      {items.map((item) => {
        const isLink = item.kind === "link";
        const title = isLink ? hostOf(item.mediaUrl) : (item.fileName ?? "Файл");
        const subtitle = isLink ? (item.text ?? item.mediaUrl) : fileSizeLabel(item.fileSize ?? 0);
        const Icon = isLink ? Link2 : FileText;
        return (
          <li key={item.id} className="flex items-center gap-3 py-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => {
                if (isLink) window.open(item.mediaUrl, "_blank", "noopener,noreferrer");
                else void saveChatFile(item.mediaUrl, title);
              }}
            >
              <span className="block truncate text-sm font-semibold text-foreground">{title}</span>
              <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{item.authorName} · {dateLabel(item.createdAt)}</span>
            </button>
            <button
              type="button"
              onClick={() => onShowInChat(item)}
              aria-label="Показать в чате"
              className="h-11 shrink-0 rounded-full border border-primary/40 px-3 text-xs font-semibold text-primary hover:bg-primary/10"
            >
              В чате
            </button>
          </li>
        );
      })}
    </ul>
  );
}
