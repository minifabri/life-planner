"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Sheet } from "@/components/ui/sheet";
import { AssistantError, assistantErrorMessage, sendChat, useAssistantSettings } from "@/lib/assistant/client";
import type { ChatMessage } from "@/lib/assistant/prompt";
import { sectionLabel } from "@/lib/assistant/sections";
import { readableNow } from "@/lib/assistant/tools";
import { dotAvailable } from "@/lib/assistant/settings";

/**
 * Il «dot»: bolla fissa in basso (D85), visibile solo con consenso, assistente acceso e chiave collegata.
 * Neutro, non viola pieno (che resta all'azione principale): un cerchio con il punto dell'app dentro.
 * Legge soltanto, e solo le sezioni consentite (incremento 56); la conversazione resta in memoria finché non si chiude l'app.
 */
export function AssistantDot() {
  const { data: settings } = useAssistantSettings();
  const [open, setOpen] = useState(false);
  if (!settings || !dotAvailable(settings)) return null;

  const side = settings.dot_side === "left" ? "left-4" : "right-4";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Apri il dot, l'assistente"
        aria-haspopup="dialog"
        className={`fixed ${side} bottom-[calc(88px+env(safe-area-inset-bottom))] z-30 flex size-12 items-center justify-center rounded-full border border-line-2 bg-surface shadow-[0_6px_20px_rgba(0,0,0,0.25)] transition-colors hover:bg-surface-2 md:bottom-6`}
      >
        <span className="size-3.5 rounded-[4px] bg-accent-fill shadow-[0_0_0_3px_var(--accent-soft)]" />
      </button>
      <Sheet title="Dot" isOpen={open} onClose={() => setOpen(false)}>
        <Chat readable={readableNow(settings.sections).map(sectionLabel)} />
      </Sheet>
    </>
  );
}

function Chat({ readable }: { readable: string[] }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const content = text.trim();
    if (!content || busy) return;
    const next: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const reply = await sendChat(next);
      setMessages([...next, { role: "assistant", content: reply }]);
    } catch (err) {
      setError(assistantErrorMessage(err instanceof AssistantError ? err.code : "network"));
    } finally {
      setBusy(false);
      queueMicrotask(() => endRef.current?.scrollIntoView({ block: "end" }));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="log" aria-live="polite" aria-label="Conversazione con il dot" className="flex max-h-[50dvh] min-h-24 flex-col gap-2.5 overflow-y-auto">
        {messages.length === 0 ? (
          <p className="text-sm leading-relaxed text-text-2">
            {readable.length > 0
              ? `Ciao! Posso leggere ${readable.join(", ")} e rispondere alle tue domande, per esempio «cosa ho domani?». Per ora non modifico nulla.`
              : "Ciao! Per ora non ho accesso ai tuoi dati: puoi dare accesso alle sezioni in Impostazioni › Assistente. Intanto posso conversare."}
          </p>
        ) : (
          messages.map((m, i) => (
            <p
              key={i}
              className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                m.role === "user" ? "self-end bg-surface-2 text-text" : "self-start border border-line text-text"
              }`}
            >
              {m.content}
            </p>
          ))
        )}
        {busy ? (
          <p className="self-start text-sm text-text-3" aria-busy="true">
            Sto pensando…
          </p>
        ) : null}
        <div ref={endRef} />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-gold">
          {error}{" "}
          <Link href="/settings/assistant" className="underline underline-offset-2">
            Impostazioni
          </Link>
        </p>
      ) : null}
      <form onSubmit={send} className="flex items-end gap-2">
        <label htmlFor="dot-input" className="sr-only">
          Scrivi al dot
        </label>
        <textarea
          id="dot-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
          }}
          rows={1}
          maxLength={4000}
          placeholder="Scrivi al dot…"
          className="min-h-11 max-h-32 min-w-0 flex-1 resize-none rounded-xl border border-line-2 bg-bg px-3 py-2.5 text-base text-text placeholder:text-text-3 md:text-[15px]"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="min-h-11 rounded-xl bg-accent-fill px-4 text-sm font-medium text-on-accent disabled:opacity-40"
        >
          Invia
        </button>
      </form>
      {messages.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            setMessages([]);
            setError(null);
          }}
          className="min-h-11 self-start rounded-xl px-2 text-sm text-text-2 hover:text-text"
        >
          Nuova conversazione
        </button>
      ) : null}
    </div>
  );
}
