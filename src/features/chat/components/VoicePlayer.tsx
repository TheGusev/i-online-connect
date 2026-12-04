import { Pause, Play, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ds";
import { cn } from "@/lib/utils";
import { VoiceWaveform, useVoiceAudio } from "@/features/chat/components/VoiceWave";
import { pauseOthers, playNextAfter, registerVoice, toggleRate, useVoiceRate } from "@/features/chat/voicePlayback";

const WAVE_BARS = 32;
const SCRUB_THRESHOLD_PX = 6;
const KEY_STEP_SECONDS = 5;

function formatDuration(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function VoicePlayer({
  id,
  src,
  duration,
  mine,
  meta,
}: {
  /** Идентификатор сообщения — для автопрослушивания подряд. */
  id?: string;
  src: string;
  duration: number;
  mine: boolean;
  /** Время отправки и галочки — в одной строке с длительностью. */
  meta?: React.ReactNode;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { audioUrl, peaks, error, retry } = useVoiceAudio(src, WAVE_BARS);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [playError, setPlayError] = useState(false);
  const rate = useVoiceRate();
  const key = id ?? src;
  const drag = useRef<{ x: number; y: number; active: boolean } | null>(null);

  const doPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    pauseOthers(key);
    audio.playbackRate = rate;
    audio
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false);
        setPlayError(true);
      });
  };
  const playRef = useRef(doPlay);
  playRef.current = doPlay;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const unregister = registerVoice(key, audio, () => playRef.current());
    const sync = () => setCurrent(audio.currentTime);
    const pause = () => setPlaying(false);
    const ended = () => {
      setPlaying(false);
      setCurrent(0);
      playNextAfter(key);
    };
    const onError = () => {
      setPlaying(false);
      setPlayError(true);
    };
    audio.addEventListener("timeupdate", sync);
    audio.addEventListener("ended", ended);
    audio.addEventListener("pause", pause);
    audio.addEventListener("error", onError);
    return () => {
      unregister();
      audio.removeEventListener("timeupdate", sync);
      audio.removeEventListener("ended", ended);
      audio.removeEventListener("pause", pause);
      audio.removeEventListener("error", onError);
    };
  }, [audioUrl, key]);

  useEffect(() => {
    setPlayError(false);
  }, [audioUrl]);

  const total = audioRef.current?.duration || duration / 1000;
  const progress = total > 0 ? Math.min(100, (current / total) * 100) : 0;
  const failed = error || playError;

  const handleRetry = () => {
    setPlayError(false);
    retry();
  };

  /** Длина записи: из <audio>, пока метаданные не загрузились — из сообщения. */
  const lengthOf = () => {
    const audio = audioRef.current;
    return audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration / 1000;
  };

  const seekTo = (clientX: number, element: HTMLElement) => {
    const audio = audioRef.current;
    const length = lengthOf();
    const rect = element.getBoundingClientRect();
    if (!audio || !(length > 0) || rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    audio.currentTime = ratio * length;
    setCurrent(audio.currentTime);
  };

  const scrubEnabled = !failed && Boolean(audioUrl);

  return (
    <div data-no-swipe className="flex min-w-44 items-center gap-2" data-voice-id={key}>
      {audioUrl ? <audio ref={audioRef} src={audioUrl} preload="metadata" /> : null}
      <Button
        type="button"
        size="icon"
        variant={mine ? "secondary" : "ghost"}
        className="size-8 shrink-0"
        data-no-gesture
        aria-label={
          failed
            ? "Повторить загрузку голосового сообщения"
            : playing
              ? "Пауза"
              : "Воспроизвести голосовое сообщение"
        }
        disabled={!audioUrl && !failed}
        onClick={() => {
          if (failed) {
            handleRetry();
            return;
          }
          const audio = audioRef.current;
          if (!audio) return;
          if (audio.paused) doPlay();
          else audio.pause();
        }}
      >
        {failed ? (
          <RotateCw className="size-4" aria-hidden="true" />
        ) : playing ? (
          <Pause className="size-4" aria-hidden="true" />
        ) : (
          <Play className="size-4" aria-hidden="true" />
        )}
      </Button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={scrubEnabled ? 0 : -1}
          aria-label="Перемотка голосового сообщения"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          aria-valuetext={`${formatDuration(current)} из ${formatDuration(total)}`}
          aria-disabled={!scrubEnabled}
          data-no-gesture
          className={cn("select-none py-1 touch-pan-y", scrubEnabled ? "cursor-pointer" : "cursor-default")}
          onPointerDown={(event) => {
            if (!scrubEnabled) return;
            if (event.pointerType === "mouse" && event.button !== 0) return;
            const mouse = event.pointerType === "mouse";
            drag.current = { x: event.clientX, y: event.clientY, active: mouse };
            if (mouse) {
              event.currentTarget.setPointerCapture(event.pointerId);
              seekTo(event.clientX, event.currentTarget);
            }
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state) return;
            if (!state.active) {
              const dx = event.clientX - state.x;
              const dy = event.clientY - state.y;
              if (Math.abs(dx) < SCRUB_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
              state.active = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            seekTo(event.clientX, event.currentTarget);
          }}
          onPointerUp={(event) => {
            const state = drag.current;
            drag.current = null;
            if (!state) return;
            if (!state.active) {
              const moved = Math.hypot(event.clientX - state.x, event.clientY - state.y);
              if (moved < SCRUB_THRESHOLD_PX) seekTo(event.clientX, event.currentTarget);
            }
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onKeyDown={(event) => {
            const audio = audioRef.current;
            if (!audio || !scrubEnabled) return;
            const step =
              event.key === "ArrowRight" ? KEY_STEP_SECONDS : event.key === "ArrowLeft" ? -KEY_STEP_SECONDS : 0;
            if (!step) return;
            event.preventDefault();
            audio.currentTime = Math.min(lengthOf(), Math.max(0, audio.currentTime + step));
            setCurrent(audio.currentTime);
          }}
        >
          <VoiceWaveform peaks={peaks} progress={progress} bars={WAVE_BARS} mine={mine} />
        </div>
        <div
          className={cn(
            "mt-0.5 flex items-center justify-between gap-2 text-[11px]",
            mine ? "text-primary-foreground/75" : "text-muted-foreground",
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">
              {failed ? "Не удалось загрузить — нажмите, чтобы повторить" : formatDuration(current || total)}
            </span>
            {!failed ? (
              <button
                type="button"
                data-no-gesture
                onClick={toggleRate}
                aria-label={`Скорость ${rate === 1 ? "1×" : "1,5×"}, переключить`}
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold leading-4",
                  mine ? "bg-primary-foreground/20" : "bg-secondary",
                  rate !== 1 && (mine ? "bg-primary-foreground/35" : "bg-primary/25 text-primary"),
                )}
              >
                {rate === 1 ? "1×" : "1,5×"}
              </button>
            ) : null}
          </span>
          {meta ? <span className="flex shrink-0 items-center gap-1">{meta}</span> : null}
        </div>
      </div>
    </div>
  );
}
