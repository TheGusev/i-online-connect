import { useState } from "react";

import { Button, Modal } from "@/components/ds";
import { cn } from "@/lib/utils";
import { hostOf, isSuspiciousUrl, splitLinks } from "@/features/chat/linkify";

/** Текст сообщения с кликабельными ссылками и телефонами; подозрительные ссылки — через подтверждение. */
export function LinkedText({ text, mine = false }: { text: string; mine?: boolean }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const parts = splitLinks(text);
  const tone = mine
    ? "text-primary-foreground decoration-primary-foreground/70"
    : "text-primary-ink decoration-primary-ink/60";
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === "text") return <span key={i}>{part.value}</span>;
        if (part.type === "phone") {
          return (
            <a
              key={i}
              href={part.href}
              className={cn("whitespace-nowrap font-semibold underline underline-offset-2", tone)}
              onClick={(event) => event.stopPropagation()}
            >
              {part.value}
            </a>
          );
        }
        return (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={cn("break-all font-semibold underline underline-offset-2", tone)}
            onClick={(event) => {
              event.stopPropagation();
              if (isSuspiciousUrl(part.href)) {
                event.preventDefault();
                setConfirm(part.href);
              }
            }}
          >
            {part.value}
          </a>
        );
      })}
      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title="Открыть ссылку?"
        description={confirm ? `Ссылка ведёт на внешний сайт: ${hostOf(confirm)}. Открыть?` : ""}
        footer={
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>Отмена</Button>
            <Button onClick={() => { if (confirm) window.open(confirm, "_blank", "noopener,noreferrer"); setConfirm(null); }}>Открыть</Button>
          </div>
        }
      />
    </>
  );
}
