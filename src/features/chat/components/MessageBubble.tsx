import { AlertCircle, Check, CheckCheck, CalendarHeart, Clock, Reply } from "lucide-react";

import { LinkedText } from "./LinkedText";
import { LinkPreviewCard } from "./LinkPreviewCard";
import { splitLinks } from "@/features/chat/linkify";
import type { Message, MessageQuote } from "@/api";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/store/useSessionStore";
import { mediaUrl } from "@/api";
import { VoicePlayer } from "./VoicePlayer";
import { MediaAttachment } from "./MediaAttachment";
import { FileAttachment } from "./FileAttachment";
import { ReactionChips } from "./ReactionChip";
import { useMessageGestures } from "@/features/chat/useMessageGestures";
import { memo } from "react";

function time(iso: string) {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

/** Короткий текст цитаты: голос и встреча подписываются словами. */
export function quotePreview(quote: MessageQuote) {
  if (quote.kind === "file") return quote.text || "Файл";
  if (quote.kind === "voice") return "Голосовое сообщение";
  if (quote.kind === "image") return "Фото";
  if (quote.kind === "video") return "Видео";
  if (quote.kind === "meeting") return "Приглашение на встречу";
  return quote.text || "Сообщение";
}

/** Блокировки системного выделения и лупы iOS при удержании и свайпе. */
const NO_SELECT =
  "select-none [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none] [-webkit-user-select:none]";

export const MessageBubble = memo(function MessageBubble({
  message,
  onRetry,
  onActions,
  onReply,
  onQuoteClick,
  participantName,
}: {
  message: Message;
  /** Повторить отправку, если сообщение не ушло. */
  onRetry?: (message: Message) => void;
  /** Долгое нажатие, правый клик или свайп влево — меню действий. */
  onActions?: (message: Message) => void;
  /** Свайп вправо — ответить на сообщение. */
  onReply?: (message: Message) => void;
  /** Нажатие на цитату — переход к исходному сообщению. */
  onQuoteClick?: (messageId: string) => void;
  /** Имя собеседника для подписи цитаты. */
  participantName?: string;
}) {
  const myId = useSessionStore((s) => s.user?.id);
  const mine = message.authorId === myId || message.authorId === "me";
  const meeting = message.kind === "meeting";
  const voice = message.kind === "voice";
  const media = message.kind === "image" || message.kind === "video";
  const file = message.kind === "file";
  const failed = message.status === "failed";
  const deleted = Boolean(message.deletedAt);
  const replyable =
    Boolean(onReply) && !deleted && message.status !== "sending" && message.status !== "failed";
  const reaction = message.reactions?.length ? message.reactions : null;
  const gestures = useMessageGestures({
    ...(onActions && !deleted ? { onHold: () => onActions(message) } : {}),
    ...(replyable ? { onReply: () => onReply?.(message) } : {}),
  });
  const swipe = gestures;

  const quote = message.replyTo;

  // Время и галочки: у голосовых показываем их в одной строке с длительностью.
  const stamp = (
    <>
      {message.editedAt && !deleted ? <span className="opacity-80">изменено</span> : null}
      {time(message.createdAt)}
      {mine && !deleted ? (
        message.status === "sending" ? (
          <Clock className="size-3.5" aria-label="Отправляется" />
        ) : message.status === "read" ? (
          <CheckCheck className="size-3.5" aria-label="Прочитано" />
        ) : (
          <Check className="size-3.5" aria-label="Отправлено" />
        )
      ) : null}
    </>
  );
  const chip = reaction && !deleted ? <ReactionChips reactions={reaction} onBubble={mine} /> : null;
  const voiceInline = voice && Boolean(message.mediaUrl) && !deleted && !failed;
  // Время в строке текста, как в Telegram: только для простых текстовых сообщений.
  const textInline = !deleted && !failed && !voice && !media && !file && !meeting && !quote;
  // Фото и видео без розовой подложки: тонкая рамка, время поверх картинки.
  const bare = media && !deleted && Boolean(message.mediaUrl);
  // Сервер кладёт в текст служебные «Фото»/«Видео» — это не подпись.
  const rawCaption = bare ? (message.text ?? "").trim() : "";
  const caption = rawCaption === "Фото" || rawCaption === "Видео" ? "" : rawCaption;
  // Первая ссылка в тексте — компактная карточка предпросмотра под сообщением.
  const firstLink =
    !deleted && !failed && !voice && !media && !file && !meeting
      ? (splitLinks(message.text ?? "").find((p) => p.type === "link") as { href: string } | undefined)?.href ?? null
      : null;
  const bubbleTone = mine
    ? "rounded-br-lg bg-primary text-primary-foreground"
    : "rounded-bl-lg border border-border bg-card text-foreground";


  return (
    <li
      id={`message-${message.id}`}
      className={cn("flex scroll-mt-24 transition-shadow", entersNow(message) && "msg-in", NO_SELECT, mine ? "justify-end" : "justify-start")}
    >
      {swipe.offset > 4 ? <SwipeHint offset={swipe.offset} side="left" /> : null}
      <div
        data-bubble=""
        data-xmas-walk={!deleted && !failed && !media && !file && !meeting && message.status !== "sending" ? "" : undefined}
        draggable={false}
        {...gestures.handlers}
        style={{
          touchAction: "pan-y",
          transform: swipe.offset ? `translateX(${swipe.offset}px)` : undefined,
          transition: swipe.offset ? undefined : "transform 260ms cubic-bezier(.34,1.56,.64,1)",
        }}
        className={cn(
          "relative max-w-[78%] touch-pan-y text-sm leading-relaxed",
          // Долгое нажатие и свайп не должны вызывать выделение текста и лупу iOS.
          NO_SELECT,
          bare ? "flex w-[min(19rem,78%)] flex-col gap-1 rounded-2xl" : cn("rounded-3xl px-4 py-3 shadow-soft", bubbleTone),
          // Голосовые компактнее и без лишней рамки вокруг плеера.
          voiceInline && "px-3 py-2",
          voiceInline && !mine && "border-transparent bg-card/70",
          // Фото и видео занимают пузырь целиком — отступы минимальные.
          meeting && !mine && "border-primary/25 bg-gradient-warm",
          message.status === "sending" && "opacity-70",
          failed && "ring-2 ring-destructive/60",
        )}
      >
        {quote ? (
          <button
            type="button"
            onClick={() => onQuoteClick?.(quote.id)}
            className={cn(
              "mb-2 flex w-full flex-col items-start gap-0.5 rounded-2xl border-l-2 px-2.5 py-1.5 text-left text-xs",
              NO_SELECT,
              mine && !bare
                ? "border-primary-foreground/60 bg-primary-foreground/10 text-primary-foreground/85"
                : "border-primary bg-secondary/70 text-muted-foreground",
            )}
          >
            <span className="font-semibold">
              {quote.authorId === myId ? "Вы" : (participantName ?? "Собеседник")}
            </span>
            <span className="line-clamp-2 break-words opacity-90">{quotePreview(quote)}</span>
          </button>
        ) : null}
        <>
            {meeting ? (
              <span
                className={cn(
                  "mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide",
                  mine ? "text-primary-foreground/80" : "text-muted-foreground",
                )}
              >
                <CalendarHeart className="size-3.5" aria-hidden="true" />
                Приглашение на встречу
              </span>
            ) : null}
            {file ? <FileAttachment message={message} /> : voice && message.mediaUrl ? (
              <VoicePlayer
                id={message.id}
                src={mediaUrl(message.mediaUrl) ?? message.mediaUrl}
                duration={message.durationMs ?? 0}
                mine={mine}
                {...(voiceInline ? { meta: <>{chip}{stamp}</> } : {})}
              />
            ) : media && message.mediaUrl ? (
              <MediaAttachment
                kind={message.kind === "video" ? "video" : "image"}
                src={message.mediaUrl}
                durationMs={message.durationMs}
                className="w-full max-w-full"
                {...(failed ? {} : { overlay: stamp, ...(chip ? { overlayStart: <ReactionChips reactions={reaction!} overlay /> } : {}) })}
                message={{
                  id: message.id,
                  kind: message.kind === "video" ? "video" : "image",
                  mediaUrl: message.mediaUrl,
                  createdAt: message.createdAt,
                  authorId: message.authorId,
                  authorName: mine ? "Вы" : (participantName ?? "Собеседник"),
                }}
              />
            ) : (
              <p className="whitespace-pre-wrap break-words">
                <LinkedText text={message.text} mine={mine} />
                {textInline ? (
                  <span className="invisible ml-2 inline-flex items-center gap-1 text-[11px]" aria-hidden="true">{stamp}</span>
                ) : null}
              </p>
            )}
            {firstLink ? <LinkPreviewCard url={firstLink} mine={mine} /> : null}
        </>
        {caption ? (
          <p className={cn("whitespace-pre-wrap break-words rounded-3xl px-4 py-2.5 shadow-soft", bubbleTone)}>
            <LinkedText text={caption} mine={mine} />
          </p>
        ) : null}
        <span
          className={cn(
            "mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px]",
            mine && !deleted ? "text-primary-foreground/75" : "text-muted-foreground",
            voiceInline && "hidden",
            bare && !failed && "hidden",
            textInline && !reaction && "absolute bottom-2.5 right-4 mt-0",
          )}
        >
          {failed ? (
            <button
              type="button"
              onClick={() => onRetry?.(message)}
              className="inline-flex flex-col items-end gap-0.5 text-right font-semibold"
            >
              <span className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                <AlertCircle className="size-3.5" aria-hidden="true" />
                Не отправлено · повторить
              </span>
              {message.errorMessage ? (
                <span className="font-normal opacity-90">{message.errorMessage}</span>
              ) : null}
            </button>
          ) : (
            <>
              {chip ?? <span />}
              <span className="ml-auto inline-flex items-center gap-1">{stamp}</span>
            </>
          )}
        </span>
      </div>
      {swipe.offset < -4 ? <SwipeHint offset={swipe.offset} side="right" /> : null}
    </li>
  );
});

/** Значок «ответ» в круге: появляется сбоку и растёт по мере свайпа. */
function SwipeHint({ offset, side }: { offset: number; side: "left" | "right" }) {
  const p = Math.min(1, Math.abs(offset) / 40);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-8 shrink-0 place-items-center self-center rounded-full bg-primary/15 text-primary",
        side === "left" ? "mr-1" : "ml-1",
        p >= 1 && "bg-primary text-primary-foreground",
      )}
      style={{ opacity: p, transform: `scale(${0.5 + p * 0.5})`, transition: "background-color 120ms" }}
    >
      <Reply className={cn("size-4", side === "right" && "-scale-x-100")} />
    </span>
  );
}

const enteredMessages = new Map<string, boolean>();
/** Плавное появление только у только что пришедших или отправленных сообщений, не у истории. */
function entersNow(message: { id: string; clientTempId?: string | undefined; createdAt: string }) {
  const key = message.clientTempId ?? message.id;
  const known = enteredMessages.get(key);
  if (known !== undefined) return known;
  if (enteredMessages.size > 800) enteredMessages.clear();
  const fresh = Math.abs(Date.now() - Date.parse(message.createdAt)) < 3000;
  enteredMessages.set(key, fresh);
  return fresh;
}
