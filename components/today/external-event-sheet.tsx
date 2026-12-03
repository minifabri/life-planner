"use client";

import { useState } from "react";
import { SharePanel } from "@/components/sharing/share-panel";
import { Button, Field, Segmented, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { KindIcon } from "@/components/today/quiet-events";
import { clearOccurrenceOverride, clearOverride, keepOverride, saveOccurrenceOverride, saveOverride } from "@/lib/data/api";
import { useAreas, useInvalidateDay, useOffline } from "@/lib/data/hooks";
import { addDays, atLocalTime, localTimeString } from "@/lib/dates/local";
import { localDateString } from "@/lib/dates/today";
import { displayTitle, KIND_LABEL } from "@/lib/events/kind";
import type { Occurrence } from "@/lib/events/day";
import { canOverride, canOverrideOccurrences, canOverrideTime, FIELD_LABEL, overrideRow, type OverridableFields } from "@/lib/events/overrides";
import type { Attention, EventRow } from "@/lib/supabase/types";

/** Come si vede un orario nel foglio: "15:00–16:00". */
function timeRange(event: Pick<EventRow, "start_at" | "end_at" | "tz">): string | null {
  if (!event.start_at) return null;
  const start = localTimeString(new Date(event.start_at), event.tz);
  return event.end_at ? `${start}–${localTimeString(new Date(event.end_at), event.tz)}` : start;
}

function fieldsOf(e: EventRow): OverridableFields {
  return { title: e.title, notes: e.notes, location: e.location, start_at: e.start_at, end_at: e.end_at, area_id: e.area_id, attention: e.attention };
}

/**
 * Un evento di Google o iCloud (D78): si legge com'è, e si può modificare nell'app (titolo, descrizione, luogo, orario, area,
 * attenzione) senza toccare l'originale: la modifica sta a parte, resta anche dopo la sync e si toglie con "Ripristina originale".
 * La modifica vale solo nell'app: su Google o nel Calendario dell'iPhone l'evento resta com'è.
 */
/** "sab 12 dic, 09:00–10:30": giorno e orario di un'occorrenza, nel fuso dell'evento. */
function occurrenceLabel(start: Date, end: Date | null, tz: string): string {
  const day = new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(start).replace(/\./g, "");
  const from = localTimeString(start, tz);
  return `${day}, ${end ? `${from}–${localTimeString(end, tz)}` : from}`;
}

export function ExternalEventSheet({ event, occurrence, onClose }: { event: EventRow; occurrence?: Occurrence; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [movingOccurrence, setMovingOccurrence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areas = useAreas().data ?? [];
  const areaName = (id: string | null) => areas.find((a) => a.id === id)?.name ?? null;
  const invalidate = useInvalidateDay();
  const toast = useToast();
  const offline = useOffline();

  const editable = canOverride(event);
  const timeEditable = canOverrideTime(event);
  const override = event.override ?? null;
  // Una serie si sposta occorrenza per occorrenza (D78): lo spostamento resta nell'app e vale solo per quella.
  const occ = canOverrideOccurrences(event) && occurrence?.start ? occurrence : null;
  const occMoved = !!occ?.exceptionId?.startsWith("occ:");
  const durationMs = event.start_at && event.end_at ? new Date(event.end_at).getTime() - new Date(event.start_at).getTime() : 0;
  const occStart = occ?.start ?? null;
  const [occForm, setOccForm] = useState(() => ({
    date: occStart ? localDateString(occStart, event.tz) : "",
    startTime: occStart ? localTimeString(occStart, event.tz) : "",
    endTime: occ?.end && event.end_at ? localTimeString(occ.end, event.tz) : "",
  }));
  const original = override?.original ?? fieldsOf(event);

  const start = event.start_at ? new Date(event.start_at) : null;
  const [f, setF] = useState(() => ({
    title: event.title,
    notes: event.notes ?? "",
    location: event.location ?? "",
    date: start ? localDateString(start, event.tz) : "",
    startTime: start ? localTimeString(start, event.tz) : "",
    endTime: event.end_at ? localTimeString(new Date(event.end_at), event.tz) : "",
    areaId: event.area_id ?? "",
    attention: event.attention as Attention,
  }));
  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => setF((prev) => ({ ...prev, [key]: value }));

  async function run(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      invalidate();
      done?.();
    } catch {
      setError("Non è stato possibile salvare: serve la connessione.");
    } finally {
      setBusy(false);
    }
  }

  /** Le modifiche attuali come riga da salvare (per salvare, e per annullare un ripristino). */
  function rowFor(edits: { title: string; notes: string; location: string; start_at: string | null; end_at: string | null; area_id: string | null; attention: Attention }) {
    return overrideRow(original, edits, timeEditable);
  }

  function save() {
    if (!f.title.trim()) return setError("Scrivi un titolo.");
    if (offline) return setError("Per modificare un evento serve la connessione.");
    let startAt: string | null = event.start_at;
    let endAt: string | null = event.end_at;
    if (timeEditable) {
      if (!f.date || !f.startTime) return setError("Scegli giorno e orario di inizio.");
      startAt = atLocalTime(f.date, f.startTime, event.tz).toISOString();
      endAt = f.endTime ? atLocalTime(f.endTime > f.startTime ? f.date : addDays(f.date, 1), f.endTime, event.tz).toISOString() : null;
    }
    const row = rowFor({ title: f.title, notes: f.notes, location: f.location, start_at: startAt, end_at: endAt, area_id: f.areaId || null, attention: f.attention });
    void run(
      () => saveOverride(event, row),
      () => {
        setEditing(false);
        onClose();
        if (!row) toast({ message: "Nessuna differenza dall’originale" });
      },
    );
  }

  function restore() {
    if (!override) return;
    if (offline) return setError("Per ripristinare serve la connessione.");
    const previous = rowFor({
      title: event.title,
      notes: event.notes ?? "",
      location: event.location ?? "",
      start_at: event.start_at,
      end_at: event.end_at,
      area_id: event.area_id,
      attention: event.attention,
    });
    void run(
      () => clearOverride(event.id),
      () => {
        onClose();
        toast({
          message: "Evento ripristinato com’era",
          actionLabel: "Annulla",
          onAction: () => void saveOverride(event, previous).then(invalidate),
        });
      },
    );
  }

  function saveOccurrence() {
    if (!occ || !occStart) return;
    if (offline) return setError("Per spostare un’occorrenza serve la connessione.");
    if (!occForm.date || !occForm.startTime) return setError("Scegli giorno e orario di inizio.");
    const newStart = atLocalTime(occForm.date, occForm.startTime, event.tz);
    const newEnd = occForm.endTime ? atLocalTime(occForm.endTime > occForm.startTime ? occForm.date : addDays(occForm.date, 1), occForm.endTime, event.tz) : null;
    const previous = occMoved && occ.end !== undefined ? { start: occStart, end: occ.end } : null;
    const backToOriginal = newStart.getTime() === occ.originalStart.getTime() && (newEnd ? newEnd.getTime() - newStart.getTime() === durationMs : !event.end_at);
    void run(
      () => (backToOriginal ? clearOccurrenceOverride(event.id, occ.originalStart) : saveOccurrenceOverride(event, occ.originalStart, newStart, newEnd)),
      () => {
        setMovingOccurrence(false);
        onClose();
        toast({
          message: backToOriginal ? "Occorrenza rimessa dov’era" : "Occorrenza spostata, solo nell’app",
          actionLabel: "Annulla",
          onAction: () =>
            void (previous ? saveOccurrenceOverride(event, occ.originalStart, previous.start, previous.end) : clearOccurrenceOverride(event.id, occ.originalStart)).then(invalidate),
        });
      },
    );
  }

  function restoreOccurrence() {
    if (!occ || !occStart) return;
    if (offline) return setError("Per ripristinare serve la connessione.");
    const previous = { start: occStart, end: occ.end };
    void run(
      () => clearOccurrenceOverride(event.id, occ.originalStart),
      () => {
        onClose();
        toast({ message: "Occorrenza rimessa dov’era", actionLabel: "Annulla", onAction: () => void saveOccurrenceOverride(event, occ.originalStart, previous.start, previous.end).then(invalidate) });
      },
    );
  }

  const heading = editing ? "Modifica nell’app" : event.kind !== "event" ? KIND_LABEL[event.kind] : "Evento";
  const sourceName = event.source === "icloud" ? "dal calendario dell’iPhone (iCloud)" : "da Google Calendar";

  if (movingOccurrence && occ && occStart) {
    return (
      <Sheet title="Sposta questa occorrenza" isOpen onClose={onClose}>
        <p className="text-sm text-text-2">
          {displayTitle(event)}: ora {occurrenceLabel(occStart, occ.end, event.tz)}. Le altre occorrenze non cambiano.
        </p>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveOccurrence();
          }}
        >
          <Field label="Giorno" htmlFor="occ-date">
            <input id="occ-date" type="date" required value={occForm.date} onChange={(e) => setOccForm({ ...occForm, date: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex gap-3">
            <Field label="Inizio" htmlFor="occ-start">
              <input id="occ-start" type="time" required value={occForm.startTime} onChange={(e) => setOccForm({ ...occForm, startTime: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Fine (facoltativa)" htmlFor="occ-end">
              <input id="occ-end" type="time" value={occForm.endTime} onChange={(e) => setOccForm({ ...occForm, endTime: e.target.value })} className={inputClass} />
            </Field>
          </div>
          <p className="text-xs text-text-3">Lo spostamento resta solo nell’app: {event.source === "icloud" ? "nel Calendario dell’iPhone" : "su Google"} l’occorrenza resta com’è. Per salvarlo serve la connessione.</p>
          {error ? (
            <p role="alert" className="text-sm text-gold">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy}>
              Sposta
            </Button>
            <Button variant="quiet" disabled={busy} onClick={() => setMovingOccurrence(false)}>
              Annulla
            </Button>
          </div>
        </form>
      </Sheet>
    );
  }

  if (!editing) {
    return (
      <Sheet title={heading} isOpen onClose={onClose}>
        <p className="flex items-center gap-2 text-[17px] leading-snug">
          <KindIcon kind={event.kind} title={event.title} size={16} />
          {displayTitle(event)}
        </p>
        {timeRange(event) && !event.all_day && !occ ? <p className="text-sm text-text-2">{timeRange(event)}</p> : null}
        {event.location ? <p className="text-sm text-text-2">{event.location}</p> : null}
        {event.notes ? <p className="whitespace-pre-wrap text-sm text-text-2">{event.notes}</p> : null}

        {occ && occStart ? (
          <div className="flex flex-col gap-2 rounded-xl border border-line-2 px-3 py-2.5 text-sm">
            <p>
              Questa occorrenza: <span className="font-medium">{occurrenceLabel(occStart, occ.end, event.tz)}</span>
            </p>
            {occMoved ? (
              <p className="text-xs text-text-3">
                Spostata nell’app. Originale: {occurrenceLabel(occ.originalStart, event.end_at ? new Date(occ.originalStart.getTime() + durationMs) : null, event.tz)}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => setMovingOccurrence(true)}>
                Sposta questa occorrenza
              </Button>
              {occMoved ? (
                <Button variant="quiet" disabled={busy} onClick={restoreOccurrence}>
                  Ripristina occorrenza
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {override ? (
          <div className="flex flex-col gap-1 rounded-xl border border-line-2 bg-surface-2 px-3 py-2.5 text-sm">
            <p className="text-text">Modificato nell’app: {override.changed.map((c) => FIELD_LABEL[c]).join(", ")}.</p>
            <ul className="flex flex-col gap-0.5 text-xs text-text-3">
              {override.changed.includes("title") ? <li>Titolo originale: {override.original.title}</li> : null}
              {override.changed.includes("time") ? <li>Orario originale: {timeRange({ ...event, start_at: override.original.start_at, end_at: override.original.end_at })}</li> : null}
              {override.changed.includes("location") ? <li>Luogo originale: {override.original.location ?? "nessuno"}</li> : null}
              {override.changed.includes("notes") ? <li className="truncate">Descrizione originale: {override.original.notes?.trim() ? override.original.notes.trim().replace(/\s+/g, " ") : "nessuna"}</li> : null}
              {override.changed.includes("area") ? <li>Area originale: {areaName(override.original.area_id) ?? "nessuna"}</li> : null}
              {override.changed.includes("attention") ? <li>Attenzione originale: {{ low: "bassa", medium: "media", high: "alta" }[override.original.attention]}</li> : null}
            </ul>
          </div>
        ) : null}

        {override?.stale ? (
          <div className="flex flex-col gap-2 rounded-xl border border-gold px-3 py-2.5" role="group" aria-label="L’evento originale è cambiato">
            <p className="text-sm">L’evento originale è cambiato dopo la tua modifica. Cosa tieni?</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void run(() => keepOverride(event))}>
                Tengo la mia
              </Button>
              <Button disabled={busy} variant="quiet" onClick={restore}>
                Usa l’originale
              </Button>
            </div>
          </div>
        ) : null}

        <p className="text-xs text-text-3">
          Questo evento arriva {sourceName}. Le modifiche fatte qui restano solo nell’app: {event.source === "icloud" ? "nel Calendario dell’iPhone" : "su Google"} l’evento resta com’è.
        </p>
        {error ? (
          <p role="alert" className="text-sm text-gold">
            {error}
          </p>
        ) : null}
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => setEditing(true)}>
              Modifica
            </Button>
            {override ? (
              <Button disabled={busy} onClick={restore}>
                Ripristina originale
              </Button>
            ) : null}
          </div>
        ) : null}
        <SharePanel type="event" id={event.id} />
      </Sheet>
    );
  }

  return (
    <Sheet title={heading} isOpen onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Titolo" htmlFor="ext-title">
          <input id="ext-title" autoFocus value={f.title} onChange={(e) => set("title", e.target.value)} autoComplete="off" className={inputClass} />
        </Field>
        {timeEditable ? (
          <>
            <Field label="Giorno" htmlFor="ext-date">
              <input id="ext-date" type="date" required value={f.date} onChange={(e) => set("date", e.target.value)} className={inputClass} />
            </Field>
            <div className="flex gap-3">
              <Field label="Inizio" htmlFor="ext-start">
                <input id="ext-start" type="time" required value={f.startTime} onChange={(e) => set("startTime", e.target.value)} className={inputClass} />
              </Field>
              <Field label="Fine (facoltativa)" htmlFor="ext-end">
                <input id="ext-end" type="time" value={f.endTime} onChange={(e) => set("endTime", e.target.value)} className={inputClass} />
              </Field>
            </div>
          </>
        ) : (
          <p className="text-xs text-text-3">
            {event.rrule ? "È un evento ripetuto: titolo, luogo, descrizione, area e attenzione valgono per tutta la serie; l’orario di una singola occorrenza si sposta dal suo foglio, con «Sposta questa occorrenza»." : "L’orario di un evento di tutto il giorno si cambia dove è nato."}
          </p>
        )}
        <Field label="Luogo" htmlFor="ext-location">
          <input id="ext-location" value={f.location} onChange={(e) => set("location", e.target.value)} autoComplete="off" className={inputClass} />
        </Field>
        <Field label="Descrizione" htmlFor="ext-notes">
          <textarea id="ext-notes" rows={4} value={f.notes} onChange={(e) => set("notes", e.target.value)} className={`${inputClass} py-2.5`} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-text-2">Attenzione</span>
          <Segmented
            label="Attenzione"
            value={f.attention}
            onChange={(v) => set("attention", v)}
            options={[
              { value: "low", label: "Bassa" },
              { value: "medium", label: "Media" },
              { value: "high", label: "Alta" },
            ]}
          />
        </div>
        {areas.length ? (
          <Field label="Area" htmlFor="ext-area">
            <select id="ext-area" value={f.areaId} onChange={(e) => set("areaId", e.target.value)} className={inputClass}>
              <option value="">Nessuna</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <p className="text-xs text-text-3">La modifica resta solo nell’app e l’originale non cambia. Per salvarla serve la connessione.</p>
        {error ? (
          <p role="alert" className="text-sm text-gold">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Salva
          </Button>
          <Button variant="quiet" disabled={busy} onClick={() => setEditing(false)}>
            Annulla
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
