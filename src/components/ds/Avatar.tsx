import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { cn } from "@/lib/utils";
import { mediaUrl } from "@/api";

import { isAvatarCacheAvailable, loadAvatar, peekAvatar } from "./avatar-cache";
import { avatarIndicators, trustRingLabel, type AvatarTrust } from "./trust-ring";

const sizeMap = {
  xs: "size-7 text-[10px]",
  sm: "size-9 text-xs",
  list: "size-8 text-[11px]",
  md: "size-12 text-sm",
  lg: "size-16 text-base",
  xl: "size-24 text-xl",
} as const;

const badgeMap = {
  xs: "size-3.5 [&_svg]:size-2",
  sm: "size-4 [&_svg]:size-2.5",
  list: "size-4 [&_svg]:size-2.5",
  md: "size-5 [&_svg]:size-3",
  lg: "size-6 [&_svg]:size-3.5",
  xl: "size-8 [&_svg]:size-5",
} as const;

export interface AvatarProps {
  name: string;
  src?: string | null;
  loading?: "eager" | "lazy";
  size?: keyof typeof sizeMap;
  verified?: boolean;
  online?: boolean;
  /** Кольцо верификации; не передано — кольца нет (как раньше). */
  trust?: AvatarTrust;
  className?: string;
}

const smallSizes = new Set(["xs", "sm", "list"]);

/** Ширина миниатюры по размеру аватара (с запасом под экраны 3x). Сервер умеет 128, 256 и 384. */
const THUMB_WIDTH: Record<keyof typeof sizeMap, number> = {
  xs: 128,
  sm: 128,
  list: 128,
  md: 256,
  lg: 256,
  xl: 384,
};

/** Фото профиля лежат как /api/media-file/<id>/<uuid>.jpg: для них просим миниатюру, остальные ссылки не трогаем. */
const PROFILE_PHOTO = /^(?:https?:\/\/[^/]+)?\/(?:api\/media-file|media)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:jpe?g|png|webp)$/i;

function thumbUrl(url: string | undefined, size: keyof typeof sizeMap): string | undefined {
  return url && PROFILE_PHOTO.test(url) ? `${url}?w=${THUMB_WIDTH[size]}` : url;
}

/** Кольцо верификации. Анимация на паузе, пока аватар вне экрана. */
export function TrustRing({ trust, size, children }: { trust: AvatarTrust; size: keyof typeof sizeMap; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (!node || trust === "none" || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting ?? true));
    observer.observe(node);
    return () => observer.disconnect();
  }, [trust]);
  const label = trustRingLabel[trust];
  return (
    <span
      ref={ref}
      className="trust-ring"
      data-trust={trust}
      data-small={size === "xs" || size === "list" ? "true" : undefined}
      data-paused={visible ? undefined : "true"}
      style={{ ["--tr-w" as string]: smallSizes.has(size) ? "2px" : "3px" }}
      {...(label ? { role: "img", "aria-label": label, title: label } : {})}
    >
      {children}
    </span>
  );
}

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/** Состояние фото: ждём кэш, показываем blob из кэша, прямую загрузку или инициалы. */
type PhotoView =
  | { src: string | undefined; kind: "pending" }
  | { src: string | undefined; kind: "blob"; url: string }
  | { src: string | undefined; kind: "direct" }
  | { src: string | undefined; kind: "failed" };

/** Ленивые аватарки не качаем, пока они далеко от видимой области. */
function useNearViewport(ref: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [near, setNear] = useState(!enabled);
  useEffect(() => {
    if (!enabled || near) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, near, ref]);
  return near;
}

export function Avatar({
  name,
  src,
  size = "md",
  loading = "lazy",
  verified = false,
  online = false,
  trust,
  className,
}: AvatarProps) {
  const remote = thumbUrl(mediaUrl(src), size);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const near = useNearViewport(wrapperRef, loading === "lazy");
  const [view, setView] = useState<PhotoView>(() => {
    const hit = remote ? peekAvatar(remote) : undefined;
    return hit ? { src: remote, kind: "blob", url: hit } : { src: remote, kind: "pending" };
  });

  // Не показываем фото прошлого src, пока эффект не отработал.
  const known = remote ? peekAvatar(remote) : undefined;
  let current: PhotoView = view;
  if (view.src !== remote) current = { src: remote, kind: "pending" };
  if (current.kind === "pending" && known) current = { src: remote, kind: "blob", url: known };

  useEffect(() => {
    if (!remote) {
      setView({ src: remote, kind: "failed" });
      return;
    }
    const hit = peekAvatar(remote);
    if (hit) {
      setView({ src: remote, kind: "blob", url: hit });
      return;
    }
    // Локальные превью (data:, blob:) не кэшируем; без Cache Storage грузим напрямую.
    if (/^(data:|blob:)/i.test(remote) || !isAvatarCacheAvailable()) {
      setView({ src: remote, kind: "direct" });
      return;
    }
    if (!near) {
      setView({ src: remote, kind: "pending" });
      return;
    }
    let alive = true;
    setView({ src: remote, kind: "pending" });
    void loadAvatar(remote).then((url) => {
      if (alive) setView(url ? { src: remote, kind: "blob", url } : { src: remote, kind: "direct" });
    });
    return () => {
      alive = false;
    };
  }, [remote, near]);

  const indicators = avatarIndicators(online, trust, verified);

  const photo = (
    <div
      ref={wrapperRef}
      className={cn(
        "flex items-center justify-center overflow-hidden rounded-full bg-primary-soft font-bold text-primary-ink",
        !online && "ring-2 ring-card",
        sizeMap[size],
      )}
    >
      {current.kind === "blob" ? (
        <img
          src={current.url}
          alt={name}
          className="size-full object-cover"
          onError={() => setView({ src: remote, kind: "failed" })}
        />
      ) : current.kind === "direct" && remote ? (
        <img
          src={remote}
          alt={name}
          className="size-full object-cover"
          loading={loading}
          onError={() => setView({ src: remote, kind: "failed" })}
        />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
    </div>
  );

  return (
    <div
      className={cn(
        "relative inline-flex shrink-0 rounded-full",
        // Онлайн показываем розовым пульсирующим ореолом вместо зелёной точки.
        online && (smallSizes.has(size) ? "avatar-ring avatar-ring-sm" : "avatar-ring"),
        className,
      )}
      {...(online ? { title: "Сейчас в сети" } : {})}
    >
      {indicators.trustRing && trust ? <TrustRing trust={trust} size={size}>{photo}</TrustRing> : photo}
      {indicators.badge && (
        <span
          title={trust ? (trustRingLabel[trust] ?? "Профиль подтверждён") : "Профиль подтверждён"}
          className={cn(
            "absolute -bottom-0.5 -right-0.5 grid place-items-center rounded-full bg-gradient-verified text-primary-foreground ring-2 ring-card",
            badgeMap[size],
          )}
        >
          <Check strokeWidth={3.5} aria-hidden="true" />
          <span className="sr-only">{trust ? trustRingLabel[trust] : "Подтверждён"}</span>
        </span>
      )}
      {online && <span className="sr-only">Сейчас в сети</span>}
    </div>
  );
}
