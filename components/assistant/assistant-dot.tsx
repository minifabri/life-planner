"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { applyProposal, type Undo } from "@/lib/assistant/apply";
import { BRIEF_PROMPT, BRIEF_STORAGE_KEY, shouldBrief } from "@/lib/assistant/proactive";
import { outcomeNote, type Proposal, type ProposalStatus } from "@/lib/assistant/proposals";
import { localTimeString } from "@/lib/dates/local";
import { useInvalidateDay, useTimezone, useToday } from "@/lib/data/hooks";
import { useInvalidateShopping } from "@/lib/data/shopping-hooks";
import { MOVIES_KEY } from "@/lib/data/movies";
import { PLANS_KEY } from "@/lib/data/outfits";
import { WISHLIST_KEY } from "@/lib/data/wishlist";
import { AssistantError, assistantErrorMessage, sendChat, useAssistantSettings } from "@/lib/assistant/client";
import type { ChatMessage } from "@/lib/assistant/prompt";
import { sectionLabel } from "@/lib/assistant/sections";
import { readableNow, writableNow } from "@/lib/assistant/tools";
import { dotAvailable } from "@/lib/assistant/settings";

/**
 * Il «dot»: bolla fissa in basso (D85), visibile solo con consenso, assistente acceso e chiave collegata.
 * Neutro, non viola pieno (che resta all'azione principale): un cerchio con il punto dell'app dentro.
 * Legge solo le sezioni consentite (incremento 56) e propone aggiunte (incremento 57): salva l'app, dopo il tocco su
 * «Conferma» (o subito, con Annulla, per le sezioni impostate così). La conversazione resta in memoria finché non si chiude l'app.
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
        <Chat proactive={settings.proactive} readable={readableNow(settings.sections).map(sectionLabel)} canWrite={writableNow(settings.sections).length > 0} />
      </Sheet>
    </>
  );
}

type Card = { proposal: Proposal; status: ProposalStatus };
type Message = ChatMessage & { cards?: Card[]; hidden?: boolean };

/** Ciò che torna al modello: il testo e, per ogni proposta, come è andata (la conversazione non è salvata altrove). */
function toWire(messages: Message[]): ChatMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.cards?.length ? `${m.content}\n${m.cards.map((c) => outcomeNote(c.proposal.summary, c.status)).join("\n")}` : m.content,
  }));
}

function Chat({ readable, canWrite, proactive }: { readable: string[]; canWrite: boolean; proactive: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const undos = useRef(new Map<string, Undo>());
  const toast = useToast();
  const qc = useQueryClient();
  const invalidateDay = useInvalidateDay();
  const invalidateShopping = useInvalidateShopping();
  const tz = useTimezone();
  const { today } = useToday(tz);

  function setStatus(id: string, status: ProposalStatus) {
    setMessages((all) => all.map((m) => (m.cards ? { ...m, cards: m.cards.map((c) => (c.proposal.id === id ? { ...c, status } : c)) } : m)));
  }

  function refresh() {
    invalidateDay();
    invalidateShopping();
    void qc.invalidateQueries({ queryKey: WISHLIST_KEY });
    for (const key of [["meals"], MOVIES_KEY, PLANS_KEY]) void qc.invalidateQueries({ queryKey: key });
  }

  async function undo(p: Proposal) {
    const fn = undos.current.get(p.id);
    if (!fn) return;
    try {
      await fn();
      undos.current.delete(p.id);
      setStatus(p.id, "undone");
      refresh();
    } catch {
      toast({ message: "Non sono riuscito ad annullare. Riprova.", tone: "warn" });
    }
  }

  async function confirm(p: Proposal) {
    try {
      undos.current.set(p.id, await applyProposal(p, today, localTimeString(new Date(), tz)));
      setStatus(p.id, "applied");
      refresh();
      toast({ message: "Aggiunto", actionLabel: "Annulla", onAction: () => void undo(p) });
    } catch {
      setStatus(p.id, "failed");
      toast({ message: "Modifica non salvata. Riprova.", tone: "warn" });
    }
  }
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const content = text.trim();
    if (!content || busy) return;
    setText("");
    await run([...messages, { role: "user", content }]);
  }

  async function run(next: Message[], briefDay?: string) {
    setMessages(next);
    setError(null);
    setBusy(true);
    try {
      const reply = await sendChat(toWire(next));
      const cards: Card[] = reply.proposals.map((proposal) => ({ proposal, status: "pending" }));
      setMessages([...next, { role: "assistant", content: reply.text, cards }]);
      if (briefDay) {
        try {
          localStorage.setItem(BRIEF_STORAGE_KEY, briefDay);
        } catch {}
      }
      // «Subito, con Annulla»: salva da sé e lascia l'Annulla nel messaggio.
      for (const c of cards) if (c.proposal.mode === "direct") void confirm(c.proposal);
    } catch (err) {
      setError(assistantErrorMessage(err instanceof AssistantError ? err.code : "network"));
    } finally {
      setBusy(false);
      queueMicrotask(() => endRef.current?.scrollIntoView({ block: "end" }));
    }
  }

  // Riepilogo del giorno (incremento 58): alla prima apertura del dot di oggi, se i suggerimenti sono accesi.
  const briefed = useRef(false);
  useEffect(() => {
    if (briefed.current || !today) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(BRIEF_STORAGE_KEY);
    } catch {}
    if (!shouldBrief({ proactive, readable: readable.length, lastBrief: last, today })) return;
    briefed.current = true;
    void run([{ role: "user", content: BRIEF_PROMPT, hidden: true }], today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, proactive, readable.length]);

  return (
    <div className="flex flex-col gap-3">
      <div role="log" aria-live="polite" aria-label="Conversazione con il dot" className="flex max-h-[50dvh] min-h-24 flex-col gap-2.5 overflow-y-auto">
        {messages.length === 0 && !busy ? (
          <p className="text-sm leading-relaxed text-text-2">
            {readable.length > 0
              ? `Ciao! Posso leggere ${readable.join(", ")} e rispondere alle tue domande, per esempio «cosa ho domani?». ${canWrite ? "Posso anche proporti cose da aggiungere: le salvo solo se confermi." : "Per ora non modifico nulla."}`
              : "Ciao! Per ora non ho accesso ai tuoi dati: puoi dare accesso alle sezioni in Impostazioni › Assistente. Intanto posso conversare."}
          </p>
        ) : (
          messages.filter((m) => !m.hidden).map((m, i) => (
            <div key={i} className={`flex max-w-[90%] flex-col gap-2 ${m.role === "user" ? "self-end" : "self-start"}`}>
              <p
                className={`whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  m.role === "user" ? "bg-surface-2 text-text" : "border border-line text-text"
                }`}
              >
                {m.content}
              </p>
              {m.cards?.map((c) => (
                <ProposalCard key={c.proposal.id} card={c} onConfirm={() => void confirm(c.proposal)} onDecline={() => setStatus(c.proposal.id, "declined")} onUndo={() => void undo(c.proposal)} />
              ))}
            </div>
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

function ProposalCard({ card, onConfirm, onDecline, onUndo }: { card: Card; onConfirm: () => void; onDecline: () => void; onUndo: () => void }) {
  const { proposal, status } = card;
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-line-2 bg-surface px-3.5 py-3 text-sm">
      <p className="leading-relaxed text-text">{proposal.summary}</p>
      {status === "pending" ? (
        <div className="flex gap-2">
          <button type="button" onClick={onConfirm} className="min-h-11 rounded-xl bg-accent-fill px-4 font-medium text-on-accent">
            Conferma
          </button>
          <button type="button" onClick={onDecline} className="min-h-11 rounded-xl border border-line-2 px-4 text-text-2 hover:text-text">
            No
          </button>
        </div>
      ) : status === "applied" ? (
        <div className="flex items-center gap-2 text-text-2">
          <span>Aggiunto.</span>
          <button type="button" onClick={onUndo} className="min-h-11 rounded-lg px-2 font-medium text-accent">
            Annulla
          </button>
        </div>
      ) : (
        <p className="text-text-3">{status === "declined" ? "Va bene, non aggiungo nulla." : status === "undone" ? "Annullato." : "Non salvato: riprova a chiedermelo."}</p>
      )}
    </div>
  );
}
