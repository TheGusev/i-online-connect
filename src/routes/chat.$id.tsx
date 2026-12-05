import { ActivityBadge, VoicePing } from "@/features/chat/components/ActivityBadge";
import { Link, createFileRoute } from "@tanstack/react-router";
import { isNearBottom } from "@/features/chat/scroll";
import { highlightMessageBubble } from "@/features/chat/message-highlight";
import { useReadingMode } from "@/features/chat/useReadingMode";
import { FloatingPanel } from "@/features/chat/components/FloatingPanel";
import { ScrollToLatestButton } from "@/features/chat/components/ScrollToLatestButton";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { ChatBackground } from "@/features/chat/components/ChatBackground";
import { useQueryClient } from "@tanstack/react-query";
import { overlayMessages, prependOlder, type MessageWindow } from "@/features/chat/message-window";
import { ArrowLeft, CalendarHeart, StickyNote } from "lucide-react";
import { RenameNoteChatButton } from "@/features/chat/NoteChatControls";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useKeyboardInset } from "@/hooks/useViewportHeight";
import { XmasToggle, XmasGarland, XmasSnow, XmasCharacter, useXmasMode } from "@/features/chat/xmas";

import type { MeetingKind, Message, MessageQuote } from "@/api";
import { Avatar, Button, getTrustLevel } from "@/components/ds";
import { MeetingSheet } from "@/features/chat/components/MeetingSheet";
import { MessageBubble, quotePreview } from "@/features/chat/components/MessageBubble";
import { MessageActions } from "@/features/chat/components/MessageActions";
import { ChatComposer } from "@/features/chat/components/ChatComposer";
import { ChatInfoRail } from "@/features/chat/components/ChatInfoRail";
import { MediaAlbum } from "@/features/chat/components/MediaAlbum";
import { groupMessages } from "@/features/chat/albums";
import { usePhotoBatch, withPending } from "@/features/chat/usePhotoBatch";
import { useFileUpload } from "@/features/chat/useFileUpload";
import { chatApi, mediaUrl } from "@/api";
import { MediaGallery, MediaGalleryButton } from "@/features/chat/components/MediaGallery";
import { SafetyMenu } from "@/features/chat/components/SafetyMenu";
import { StarterChips } from "@/features/chat/components/StarterChips";
import { useVerificationStatus } from "@/features/trust/hooks";
import {
  useConversation,
  useDeleteMessage,
  useEditMessage,
  useMarkConversationRead,
  useMessageStarters,
  useMessages,
  useSendMediaMessage,
  useMessagesCache,
  useSendMessage,
  useSendVoiceMessage,
  useSuggestMeeting,
} from "@/features/chat/hooks";
import { useChatSocket, type ChatSocketEvent } from "@/features/chat/useChatSocket";
import { useSessionStore } from "@/store/useSessionStore";
import { ReactionContext, mergeRemoteReactions, useToggleReaction } from "@/features/chat/reactions";

export const Route = createFileRoute("/chat/$id")({
  head: () => ({
    meta: [
      { title: "Переписка — Я Онлайн" },
      {
        name: "description",
        content:
          "Спокойный чат с подсказками первой фразы от AI и возможностью предложить встречу.",
      },
      { property: "og:title", content: "Переписка — Я Онлайн" },
      {
        property: "og:description",
        content: "Диалог с человеком из подборки: без давления и таймеров ответа.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ConversationPage,
});

/** «Сегодня», «Вчера» или дата — разделители между днями. */
function dayLabel(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(date)) / 86_400_000);
  if (diffDays === 0) return "Сегодня";
  if (diffDays === 1) return "Вчера";
  return date.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function sameDay(a: string, b: string) {
  const x = new Date(a);
  const y = new Date(b);
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
}

function ConversationPage() {
  useEffect(() => lockBodyScroll(), []);
  const { id } = Route.useParams();
  const queryClient = useQueryClient();
  const myId = useSessionStore((s) => s.user?.id);
  const { data: conversation } = useConversation(id);
  const isNotes = conversation?.kind === "notes";
  const { messages: liveMessages, isPending, isSuccess: messagesReady, hasNextPage: liveHasNextPage, isFetchingNextPage: liveFetchingNextPage, fetchNextPage: liveFetchNextPage } = useMessages(id);
  // «Показать в чате» для старых сообщений: окно живёт отдельно от кэша ленты.
  const [windowState, setWindowState] = useState<MessageWindow | null>(null);
  const [windowLoading, setWindowLoading] = useState(false);
  const win = windowState?.conversationId === id ? windowState : null;
  const messages = useMemo(() => (win ? overlayMessages(win.items, liveMessages) : liveMessages), [win, liveMessages]);
  const hasNextPage = win ? win.hasMore : liveHasNextPage;
  const isFetchingNextPage = win ? windowLoading : liveFetchingNextPage;
  const loadOlderWindow = useCallback(async () => {
    if (!win || !win.hasMore || !win.nextBefore || windowLoading) return;
    setWindowLoading(true);
    try {
      const page = await chatApi.getMessages(id, win.nextBefore);
      setWindowState((cur) => (cur && cur.conversationId === id && cur.nextBefore === win.nextBefore ? prependOlder(cur, page) : cur));
    } finally {
      setWindowLoading(false);
    }
  }, [id, win, windowLoading]);
  const fetchNextPage = useCallback(async (): Promise<void> => {
    if (win) { await loadOlderWindow(); return; }
    await liveFetchNextPage();
  }, [win, loadOlderWindow, liveFetchNextPage]);
  const cache = useMessagesCache(id);
  const files = useFileUpload<Message>({ authorId: myId ?? "me", conversationId: id,
    upload: (file, tempId, replyId, progress) => chatApi.sendFile(id, file, tempId, replyId, progress),
    commit: message => { cache.upsert(message); void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] }); },
  });
  const toggleReaction = useToggleReaction({ type: "chat", id });
  const send = useSendMessage(id);
  const sendVoice = useSendVoiceMessage(id);
  const sendMedia = useSendMediaMessage(id);
  const photoBatch = usePhotoBatch<Message>({
    authorId: myId ?? "me",
    upload: (file, clientTempId) => chatApi.sendMediaMessage(id, file, clientTempId),
    commit: (message) => {
      cache.upsert({ ...message, status: message.status ?? "sent" });
      void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
    },
  });
  // Фото и видео доступны после видео-подтверждения профиля: так меньше анонимного спама.
  const verification = useVerificationStatus();
  const canSendMedia = verification.data?.status === "verified";
  const suggestMeeting = useSuggestMeeting(id);
  const markRead = useMarkConversationRead(id);
  const editMessage = useEditMessage(id);
  const deleteMessage = useDeleteMessage(id);

  const keyboardInset = useKeyboardInset();
  const [xmas] = useXmasMode();
  const [draft, setDraft] = useState("");
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [actionsFor, setActionsFor] = useState<Message | null>(null);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [replyTo, setReplyTo] = useState<MessageQuote | null>(null);
  const [replyAlbum, setReplyAlbum] = useState<{ thumb?: string | undefined; count: number } | null>(null);
  const [actionsAlbum, setActionsAlbum] = useState<Message[] | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const [scrollReadyFor, setScrollReadyFor] = useState<string | null>(null);
  const initialScrollReady = scrollReadyFor === id;

  const isEmptyThread = messagesReady && messages !== undefined && messages.length === 0;
  const chatStarted = Boolean(
    messages?.some((m) => m.authorId === myId) && messages?.some((m) => m.authorId !== myId),
  );
  const { data: starters, isPending: startersPending } = useMessageStarters(
    id,
    Boolean(conversation) && !isNotes && Boolean(messages) && isEmptyThread,
  );

  // Входящие события: новое сообщение сразу в ленту, «прочитано» — на мои пузыри.
  const onSocketEvent = useCallback(
    (event: ChatSocketEvent) => {
      if (event.conversationId !== id) return;
      if (event.type === "message" && event.message) {
        const incoming = event.message;
        if (incoming.authorId === myId) {
          // Своё сообщение — уже добавлено оптимистично; просто синхронизируем статус.
          cache.upsert({ ...incoming, status: incoming.status ?? "sent" });
        } else {
          cache.upsert({ ...incoming, status: incoming.status ?? "sent" });
          // Мы в диалоге — сразу помечаем прочитанным.
          markRead.mutate();
        }
        void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
      }
      if (event.type === "message-updated" && event.message) {
        cache.upsert({ ...event.message, status: event.message.status ?? "sent" });
        void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
      }
      if (event.type === "reaction" && event.messageId && event.reactions) {
        const { messageId, reactions, authorId } = event;
        queryClient.setQueryData<{ pages: { items: Message[] }[] }>(["chat", "messages", id], (prev) => prev && {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            items: p.items.map((m) => m.id === messageId
              ? { ...m, reactions: mergeRemoteReactions(m.reactions, reactions, authorId === myId, event.actorEmojis ?? []) }
              : m),
          })),
        });
      }
      if (event.type === "message-deleted") {
        // Удалённое сообщение просто исчезает из открытого списка.
        if (event.messageId) cache.remove(event.messageId);
        void queryClient.invalidateQueries({ queryKey: ["chat", "messages", id] });
        void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
      }
      if (event.type === "read" && event.authorId && event.authorId !== myId && myId) {
        cache.markMineRead(myId);
        void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
      }
    },
    [id, myId, cache, markRead, queryClient],
  );

  const {
    typing,
    peerVoice,
    status: socketStatus,
    sendTyping,
  } = useChatSocket({
    conversationId: id,
    onEvent: onSocketEvent,
  });

  // Сокет переподключился — за время обрыва могли прийти сообщения.
  // true: первое подключение сокета тоже сверяет историю — сообщение могло прийти между загрузкой и подключением.
  const wasClosedRef = useRef(true);
  useEffect(() => {
    if (socketStatus === "closed") wasClosedRef.current = true;
    if (socketStatus === "open" && wasClosedRef.current) {
      wasClosedRef.current = false;
      void queryClient.invalidateQueries({ queryKey: ["chat", "messages", id] });
    }
  }, [socketStatus, id, queryClient]);

  const markReadOnce = useRef(false);
  useEffect(() => {
    if (markReadOnce.current || !conversation || conversation.unreadCount === 0) return;
    markReadOnce.current = true;
    markRead.mutate();
  }, [conversation, markRead]);

  // Первую страницу сразу ставим в конец до показа истории. Плавная прокрутка здесь
  // успевала показать середину диалога и активировать верхний sentinel.
  const lastId = messages?.[messages.length - 1]?.id;
  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);
  useLayoutEffect(() => {
    if (isPending || !messages || initialScrollReady) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;

    scroller.scrollTop = scroller.scrollHeight;
    setScrollReadyFor(id);

    // Повторяем после завершения ближайшей раскладки (шрифты/аудио могут уточнить высоту).
    const frame = requestAnimationFrame(() => {
      if (scrollerRef.current === scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [id, initialScrollReady, isPending, messages]);

  // Автопрокрутка вниз при новых сообщениях (но не при подгрузке истории вверх).
  const lastMine = messages?.[messages.length - 1]?.authorId === myId;
  const [voiceRecording, setVoiceRecording] = useState(false);
  const reading = useReadingMode({
    scrollerRef,
    ready: initialScrollReady,
    resetKey: id,
    keepPanels:
      Number(keyboardInset) > 0 ||
      draft.trim().length > 0 ||
      Boolean(replyTo) ||
      Boolean(editingMessage) ||
      socketStatus === "closed" ||
      voiceRecording ||
      sendMedia.isPending ||
      photoBatch.pending.length > 0 ||
      files.sending,
    lastId,
    lastMine,
  });
  useEffect(() => {
    if (!initialScrollReady) return;
    if (win) return;
    if (nearBottomRef.current || lastMine) scrollToBottom(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialScrollReady, lastId, scrollToBottom]);

  // Клавиатура сократила видимую область — держим последнее сообщение в кадре.
  // Прокручиваем один раз и только если до изменения пользователь был у низа.
  const nearBottomRef = useRef(true);
  const historyLoadingRef = useRef(false);
  useLayoutEffect(() => {
    const content = contentRef.current;
    const scroller = scrollerRef.current;
    if (!content || !scroller || !initialScrollReady || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current && !historyLoadingRef.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(content);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [initialScrollReady]);
  useEffect(() => {
    if (!initialScrollReady || !nearBottomRef.current) return;
    const frame = requestAnimationFrame(() => scrollToBottom(false));
    return () => cancelAnimationFrame(frame);
  }, [initialScrollReady, keyboardInset, scrollToBottom]);

  // Подгрузка ранних сообщений при прокрутке к верху с сохранением позиции.
  useEffect(() => {
    if (!initialScrollReady) return;
    const sentinel = topSentinelRef.current;
    if (!sentinel || !hasNextPage) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || isFetchingNextPage || historyLoadingRef.current) return;
        const prevHeight = scroller.scrollHeight;
        const prevTop = scroller.scrollTop;
        historyLoadingRef.current = true;
        void fetchNextPage().then(() => {
          requestAnimationFrame(() => {
            scroller.scrollTop = prevTop + (scroller.scrollHeight - prevHeight);
            historyLoadingRef.current = false;
          });
        }).catch(() => { historyLoadingRef.current = false; });
      },
      { root: scroller },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [initialScrollReady, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const participant = conversation?.participant;
  const peerOnline = Boolean(participant?.online || typing);
  const shared = useMemo(() => conversation?.sharedInterests ?? [], [conversation]);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    if (editingMessage) {
      if (editMessage.isPending) return;
      if (text !== editingMessage.text) {
        editMessage.mutate({ messageId: editingMessage.id, text, previous: editingMessage });
      }
      setEditingMessage(null);
      setDraft("");
      return;
    }
    send.mutate({
      text,
      clientTempId: crypto.randomUUID(),
      ...(replyTo ? { replyTo } : {}),
    });
    setReplyTo(null);
    setDraft("");
  };

  /** Цитата для плашки и оптимистичного пузыря. */
  const startReply = useCallback((message: Message, album?: Message[]) => {
    setEditingMessage(null);
    const firstPhoto = album?.[0];
    setReplyAlbum(album && album.length > 1 ? { thumb: firstPhoto?.mediaUrl ? (firstPhoto.mediaUrl.startsWith("blob:") ? firstPhoto.mediaUrl : (mediaUrl(firstPhoto.mediaUrl) ?? undefined)) : undefined, count: album.length } : null);
    setReplyTo({
      id: message.id,
      authorId: message.authorId,
      ...(message.kind ? { kind: message.kind } : {}),
      text: message.text,
    });
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  /** Переход к исходному сообщению с короткой подсветкой. */
  const quoteJumpFrame = useRef(0);
  useEffect(() => () => {
    cancelAnimationFrame(quoteJumpFrame.current);
  }, [id]);

  const jumpToMessage = useCallback((messageId: string) => {
    cancelAnimationFrame(quoteJumpFrame.current);
    const node = document.getElementById(`message-${messageId}`);
    const scroller = scrollerRef.current;
    if (!node || !scroller) return;
    const bubble = node.querySelector<HTMLElement>("[data-bubble]") ?? node;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const target = Math.max(0, Math.min(
      scroller.scrollHeight - scroller.clientHeight,
      scroller.scrollTop + node.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        (scroller.clientHeight - node.clientHeight) / 2,
    ));
    const started = performance.now();
    let previous = scroller.scrollTop;
    let stable = 0;

    scroller.scrollTo({ top: target, behavior: reduce ? "auto" : "smooth" });
    const check = (now: number) => {
      if (!bubble.isConnected || scrollerRef.current !== scroller) return;
      const position = scroller.scrollTop;
      stable = Math.abs(position - previous) < 0.5 ? stable + 1 : 0;
      previous = position;
      if ((now - started >= 120 && stable >= 3) || now - started >= 2000) {
        quoteJumpFrame.current = 0;
        const box = bubble.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        if (box.bottom > viewport.top && box.top < viewport.bottom) {
          highlightMessageBubble(bubble);
        }
        return;
      }
      quoteJumpFrame.current = requestAnimationFrame(check);
    };
    quoteJumpFrame.current = requestAnimationFrame(check);
  }, []);

  const retry = useCallback((message: Message) => {
    if (message.kind === "file" && message.clientTempId) { files.retry(message.clientTempId); return; }
    if (message.clientTempId && photoBatch.retry(message.clientTempId)) return;
    if (message.kind === "voice") {
      const variables = sendVoice.variables;
      if (!sendVoice.isPending && variables && variables.clientTempId === message.clientTempId) {
        sendVoice.mutate(variables);
      }
      return;
    }
    if (send.isPending) return;
    send.mutate({
      text: message.text,
      clientTempId: message.clientTempId ?? crypto.randomUUID(),
      retryId: message.id,
    });
  }, [files.retry, photoBatch.retry, send.isPending, send.mutate, sendVoice.isPending, sendVoice.variables, sendVoice.mutate]);
  const openActions = useCallback((message: Message) => { setActionsAlbum(null); setActionsFor(message); }, []);

  /** Выход из окна истории: возвращаемся к последним сообщениям. */
  const exitWindow = useCallback(() => {
    setWindowState(null);
    nearBottomRef.current = true;
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToBottom(false)));
  }, [scrollToBottom]);

  const sendingNow = send.isPending || sendVoice.isPending || sendMedia.isPending || photoBatch.pending.length > 0 || files.pending.length > 0;
  useEffect(() => {
    if (win && sendingNow) exitWindow();
  }, [win, sendingNow, exitWindow]);

  /** «Показать в чате»: если сообщения нет в ленте, открываем окно истории вокруг него. */
  const showMessage = useCallback(async (messageId: string) => {
    const find = () =>
      document.getElementById(`message-${messageId}`) ??
      document.querySelector<HTMLElement>(`[data-tile-id="${messageId}"]`);
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    historyLoadingRef.current = true;
    try {
      let node = find();
      if (!node) {
        const page = await chatApi.getMessagesAround(id, messageId).catch(() => null);
        if (!page) return false;
        nearBottomRef.current = false;
        setWindowState({
          conversationId: id,
          items: page.items,
          hasMore: page.hasMore,
          nextBefore: page.nextBefore,
          hasNewer: page.hasNewer ?? false,
        });
        await frame();
      }
      await frame();
      node = find();
      if (!node) return false;
      if (document.getElementById(`message-${messageId}`)) {
        jumpToMessage(messageId);
      } else {
        const tile = node;
        tile.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
        tile.classList.add("chat-media-glow");
        window.setTimeout(() => tile.classList.remove("chat-media-glow"), 700);
      }
      return true;
    } finally {
      historyLoadingRef.current = false;
    }
  }, [id, jumpToMessage]);

  return (
    <ReactionContext.Provider value={toggleReaction}>
    <div ref={reading.rootRef} className="keyboard-viewport-fixed chat-desk-frame flex flex-col overflow-hidden overscroll-none bg-background text-foreground">
      {socketStatus !== "open" ? (
        <div
          className="chat-reconnect-indicator"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="sr-only">Восстанавливаем соединение</span>
        </div>
      ) : null}
      <FloatingPanel edge="top" panelRef={reading.topRef}>
      <header className="relative border-b border-border bg-card/95 backdrop-blur">
        {xmas ? <XmasGarland /> : null}
        <div className="mx-auto flex min-h-[60px] w-full max-w-3xl items-center gap-3 px-3 py-2.5">
          <Link
            to="/chat"
            aria-label="К списку диалогов"
            className="grid size-10 place-items-center rounded-full border border-primary/40 text-primary transition-[background-color,box-shadow] hover:bg-primary/10 active:shadow-glow lg:hidden"
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </Link>

          {isNotes ? (
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                <StickyNote className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold">{participant?.name ?? "Заметки"}</p>
                <p className="text-xs text-muted-foreground">Только для вас</p>
              </div>
            </div>
          ) : participant ? (
            <Link
              to="/profile/$id"
              params={{ id: participant.id }}
              className="flex min-w-0 flex-1 items-center gap-2.5"
            >
              <Avatar
                size="sm"
                name={participant.name}
                src={participant.avatarUrl ?? null}
                online={peerOnline}
                trust={getTrustLevel(participant)}
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1">
                  <span className="truncate font-semibold">{participant.name}</span>
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {typing
                    ? "печатает…"
                    : peerOnline
                      ? "в сети"
                      : (participant.city ?? "не в сети")}
                </span>
              </span>
            </Link>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-2.5" aria-label="Загружаем диалог">
              <span className="size-9 shrink-0 animate-pulse rounded-full bg-secondary" />
              <span className="flex flex-col gap-2"><span className="h-4 w-24 animate-pulse rounded bg-secondary" /><span className="h-3 w-16 animate-pulse rounded bg-secondary" /></span>
            </span>
          )}

          <XmasToggle />
          <MediaGalleryButton onClick={() => setGalleryOpen(true)} className="size-10" />
          {isNotes && conversation ? (
            <RenameNoteChatButton key={conversation.id} conversation={conversation} />
          ) : (
            <SafetyMenu
              participantName={participant?.name ?? "Собеседник"}
              participantId={participant?.id ?? "unknown"}
            />
          )}
          <MediaGallery scope="conversation" id={id} open={galleryOpen} onClose={() => setGalleryOpen(false)} onShowInChat={showMessage} />
        </div>

      </header>
      </FloatingPanel>

      <div className="relative isolate flex min-h-0 flex-1 flex-col">
      <ChatBackground />
      {xmas ? <XmasSnow /> : null}
      <main
        ref={scrollerRef}
        style={{ paddingTop: "calc(var(--top-h, 0px) + 1rem)", paddingBottom: "calc(var(--bot-h, 0px) + 1rem)" }}
        onScroll={(event) => {
          const el = event.currentTarget;
          nearBottomRef.current = isNearBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
        }}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [-webkit-overflow-scrolling:touch] ${
          !isPending && messages && !initialScrollReady ? "invisible" : ""
        }`}
      >
        <div ref={contentRef} className="relative mx-auto flex w-full max-w-3xl flex-col">
          {xmas ? <XmasCharacter scrollerRef={scrollerRef} contentRef={contentRef} grounded={Number(keyboardInset) > 0 || Boolean(replyTo)} /> : null}
          {shared.length > 0 ? (
            <p className="mb-4 rounded-2xl bg-primary-soft/50 px-4 py-2.5 text-xs text-primary-ink">
              Общее у вас: {shared.join(", ")}
            </p>
          ) : null}

          {isPending ? (
            <p className="m-auto text-sm text-muted-foreground">Загружаем сообщения…</p>
          ) : isEmptyThread ? (
            <div className="m-auto max-w-sm text-center">
              <p className="text-sm text-muted-foreground">
                {isNotes
                  ? "Сохраните первую запись. Этот чат виден только вам."
                  : "Диалог ещё не начат. Напишите первое сообщение — или начните с подсказки ниже."}
              </p>
            </div>
          ) : (
            <>
              <div ref={topSentinelRef} className="h-px" />
              {hasNextPage ? (
                <div className="mb-3 flex justify-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isFetchingNextPage}
                    onClick={() => void fetchNextPage()}
                  >
                    {isFetchingNextPage ? "Загружаем…" : "Показать более ранние"}
                  </Button>
                </div>
              ) : null}
              {win ? (
                <button
                  type="button"
                  onClick={exitWindow}
                  className="fixed bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-30 xl:right-[21rem] rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-lg"
                >
                  К последним ↓
                </button>
              ) : null}
              <ul className="flex-1 space-y-3">
                {groupMessages([...withPending(messages ?? [], photoBatch.pending), ...files.pending] as Message[]).map((group, index, groups) => {
                  const message = group.type === "album" ? group.messages[0] : group.message;
                  if (!message) return null;
                  const prevGroup = groups[index - 1];
                  const prev = prevGroup
                    ? prevGroup.type === "album"
                      ? prevGroup.messages[prevGroup.messages.length - 1]
                      : prevGroup.message
                    : undefined;
                  const showDay = !prev || !sameDay(prev.createdAt, message.createdAt);
                  return (
                    <Fragment key={group.type === "album" ? `album-${message.clientTempId ?? message.id}` : message.clientTempId ?? message.id}>
                      {showDay ? (
                        <li className="flex justify-center py-1">
                          <span className="hud-label rounded-full bg-secondary px-3 py-1 text-[11px] text-muted-foreground">
                            {dayLabel(message.createdAt)}
                          </span>
                        </li>
                      ) : null}
                      {group.type === "album" ? (
                        <MediaAlbum
                          messages={group.messages}
                          authorName={participant?.name}
                          onRetry={(item) => {
                            if (item.clientTempId) photoBatch.retry(item.clientTempId);
                          }}
                          onActions={(item, album) => { setActionsAlbum(album); setActionsFor(item); }}
                          onReply={(album) => { if (album[0]) startReply(album[0], album); }}
                          onDelete={(list) => list.forEach((item) => deleteMessage.mutate({ messageId: item.id, previous: item }))}
                        />
                      ) : (
                        <MessageBubble
                          message={message}
                          onRetry={retry}
                          onActions={openActions}
                          onReply={startReply}
                          onQuoteClick={jumpToMessage}
                          {...(participant?.name ? { participantName: participant.name } : {})}
                        />
                      )}
                    </Fragment>
                  );
                })}
                <li className="flex h-9 items-center justify-start">
                    <ActivityBadge mode={voiceRecording ? "voice" : typing ? (peerVoice ? "peer-voice" : "typing") : null} />
                  </li>
              </ul>
            </>
          )}
        </div>
      </main>
      <ScrollToLatestButton visible={reading.arrowVisible} unseen={reading.unseen} onClick={reading.scrollToLatest} />
      </div>

      <FloatingPanel edge="bottom" panelRef={reading.bottomRef}
        className={`border-t border-border bg-card/95 backdrop-blur ${
          keyboardInset > 0
            ? "pb-0"
            : "pb-[max(0px,calc(env(safe-area-inset-bottom)_-_14px))]"
        }`}
      >
        <div className="mx-auto w-full max-w-3xl">
          {isEmptyThread && !isNotes && Boolean(conversation) && socketStatus === "open" ? (
            <StarterChips
              starters={starters ?? []}
              loading={startersPending}
              onPick={(text) => {
                setDraft(text);
                inputRef.current?.focus({ preventScroll: true });
              }}
            />
          ) : null}

          <VoicePing active={voiceRecording} send={sendTyping} />
            <ChatComposer
            onRecordingChange={setVoiceRecording}
            {...(canSendMedia && !editingMessage ? { onFile: (file: File) => { files.send(file, replyTo ?? undefined); setReplyTo(null); }, fileSending: files.sending } : {})}
            value={draft}
            onChange={setDraft}
            onSend={submit}
            onTyping={sendTyping}
            editing={Boolean(editingMessage)}
            onCancelEdit={() => {
              setEditingMessage(null);
              setDraft("");
            }}
            replyTo={
              replyTo
                ? {
                    authorName:
                      replyTo.authorId === myId ? "Вы" : (participant?.name ?? "Собеседник"),
                    preview: replyAlbum ? `Фото (${replyAlbum.count})` : quotePreview(replyTo),
                    ...(replyAlbum?.thumb ? { thumb: replyAlbum.thumb } : {}),
                  }
                : null
            }
            onCancelReply={() => { setReplyTo(null); setReplyAlbum(null); }}
            voiceSending={sendVoice.isPending}
            mediaSending={sendMedia.isPending}
            {...(canSendMedia && !editingMessage
              ? {
                  onPhotos: (photos, caption) => {
                    const quote = replyTo;
                    setReplyTo(null);
                    photoBatch.sendPhotos(photos, caption ? () => send.mutate({ text: caption, clientTempId: crypto.randomUUID(), ...(quote ? { replyTo: quote } : {}) }) : undefined);
                  },
                }
              : {})}
            {...(canSendMedia
              ? {
                  onMedia: (media) => {
                    if (sendMedia.isPending) return;
                    sendMedia.mutate({
                      media,
                      clientTempId: crypto.randomUUID(),
                      ...(replyTo ? { replyTo } : {}),
                    });
                    setReplyTo(null);
                  },
                }
              : {})}
            inputRef={inputRef}
            onVoice={(recording) => {
              if (sendVoice.isPending) return;
              sendVoice.mutate({
                recording,
                clientTempId: crypto.randomUUID(),
                ...(replyTo ? { replyTo } : {}),
              });
              setReplyTo(null);
            }}
            {...(chatStarted || isNotes
              ? {}
              : {
                  leading: (
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label="Предложить встречу"
                      onClick={() => setMeetingOpen(true)}
                    >
                      <CalendarHeart aria-hidden="true" />
                    </Button>
                  ),
                })}
          />
        </div>
      </FloatingPanel>

      <MessageActions
        message={actionsFor}
        mine={Boolean(actionsFor && actionsFor.authorId === myId)}
        onClose={() => { setActionsFor(null); setActionsAlbum(null); }}
        album={actionsAlbum}
        onDeleteAlbum={(list) => list.forEach((item) => deleteMessage.mutate({ messageId: item.id, previous: item }))}
        onReply={startReply}
        onEdit={(message) => {
          setEditingMessage(message);
          setDraft(message.text);
          inputRef.current?.focus({ preventScroll: true });
        }}
        onDelete={(message) => {
          if (editingMessage?.id === message.id) {
            setEditingMessage(null);
            setDraft("");
          }
          deleteMessage.mutate({ messageId: message.id, previous: message });
        }}
      />

      <MeetingSheet
        open={meetingOpen}
        onClose={() => setMeetingOpen(false)}
        participantName={participant?.name ?? "Привет"}
        submitting={suggestMeeting.isPending}
        onSubmit={(kind: MeetingKind, text: string) => {
          suggestMeeting.mutate({ kind, text }, { onSuccess: () => setMeetingOpen(false) });
        }}
      />
    </div>
    {conversation && !isNotes ? (
        <ChatInfoRail
          conversation={conversation}
          online={peerOnline}
          typing={Boolean(typing)}
          onOpenGallery={() => setGalleryOpen(true)}
          onSuggestMeeting={() => setMeetingOpen(true)}
        />
      ) : null}
    </ReactionContext.Provider>
  );
}
