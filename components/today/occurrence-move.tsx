"use client";

import { useState } from "react";
import { Button, Field, inputClass } from "@/components/ui/form";
import { Sheet } from "@/components/ui/sheet";
import { addDays, atLocalTime, localTimeString } from "@/lib/dates/local";
import { localDateString } from "@/lib/dates/today";
import type { Occurrence } from "@/lib/events/day";
import { displayTitle } from "@/lib/events/kind";
import type { EventRow } from "@/lib/supabase/types";

/** "sab 12 dic, 09:00–10:30": giorno e orario di un'occorrenza, nel fuso dell'evento. */
export function occurrenceLabel(start: Date, end: Date | null, tz: string): string {
  const day = new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(start).replace(/\./g, "");
  const from = localTimeString(start, tz);
  return `${day}, ${end ? `${from}–${localTimeString(end, tz)}` : from}`;
}

/** Durata della serie (primo evento), in millisecondi: serve a ricostruire l'orario originale di un'occorrenza. */
export function seriesDurationMs(event: Pick<EventRow, "start_at" | "end_at">): number {
  return event.start_at && event.end_at ? new Date(event.end_at).getTime() - new Date(event.start_at).getTime() : 0;
}

/** L'occorrenza com'è nella serie, prima di ogni spostamento. */
export function originalOccurrenceLabel(event: EventRow, occurrence: Occurrence): string {
  const end = event.end_at ? new Date(occurrence.originalStart.getTime() + seriesDurationMs(event)) : null;
  return occurrenceLabel(occurrence.originalStart, end, event.tz);
}

/**
 * Il riquadro «Questa occorrenza» di una serie: giorno e orario, se è spostata e com'era, con le azioni.
 * Vale per le serie esterne (spostamento solo nell'app, D81) e per quelle create nell'app.
 */
export function OccurrencePanel({
  event,
  occurrence,
  moved,
  busy,
  onMove,
  onRestore,
}: {
  event: EventRow;
  occurrence: Occurrence;
  moved: boolean;
  busy: boolean;
  onMove: () => void;
  onRestore: () => void;
}) {
  if (!occurrence.start) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line-2 px-3 py-2.5 text-sm">
      <p>
        Questa occorrenza: <span className="font-medium">{occurrenceLabel(occurrence.start, occurrence.end, event.tz)}</span>
      </p>
      {moved ? <p className="text-xs text-text-3">Spostata. Originale: {originalOccurrenceLabel(event, occurrence)}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={onMove}>
          Sposta questa occorrenza
        </Button>
        {moved ? (
          <Button variant="quiet" disabled={busy} onClick={onRestore}>
            Ripristina occorrenza
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Il foglio per spostare una sola occorrenza: giorno e orari; il salvataggio e il messaggio li decide chi lo apre. */
export function OccurrenceMoveSheet({
  event,
  occurrence,
  note,
  busy,
  error,
  onSubmit,
  onCancel,
  onClose,
}: {
  event: EventRow;
  occurrence: Occurrence;
  /** Cosa succede all'originale, sotto il modulo. */
  note: string;
  busy: boolean;
  error: string | null;
  onSubmit: (start: Date, end: Date | null) => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const start = occurrence.start;
  const [f, setF] = useState(() => ({
    date: start ? localDateString(start, event.tz) : "",
    startTime: start ? localTimeString(start, event.tz) : "",
    endTime: occurrence.end && event.end_at ? localTimeString(occurrence.end, event.tz) : "",
  }));
  const [formError, setFormError] = useState<string | null>(null);
  if (!start) return null;

  function submit() {
    if (!f.date || !f.startTime) return setFormError("Scegli giorno e orario di inizio.");
    setFormError(null);
    const newStart = atLocalTime(f.date, f.startTime, event.tz);
    const newEnd = f.endTime ? atLocalTime(f.endTime > f.startTime ? f.date : addDays(f.date, 1), f.endTime, event.tz) : null;
    onSubmit(newStart, newEnd);
  }

  return (
    <Sheet title="Sposta questa occorrenza" isOpen onClose={onClose}>
      <p className="text-sm text-text-2">
        {displayTitle(event)}: ora {occurrenceLabel(start, occurrence.end, event.tz)}. Le altre occorrenze non cambiano.
      </p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Giorno" htmlFor="occ-date">
          <input id="occ-date" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className={inputClass} />
        </Field>
        <div className="flex gap-3">
          <Field label="Inizio" htmlFor="occ-start">
            <input id="occ-start" type="time" required value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Fine (facoltativa)" htmlFor="occ-end">
            <input id="occ-end" type="time" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} className={inputClass} />
          </Field>
        </div>
        <p className="text-xs text-text-3">{note}</p>
        {formError || error ? (
          <p role="alert" className="text-sm text-gold">
            {formError ?? error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Sposta
          </Button>
          <Button variant="quiet" disabled={busy} onClick={onCancel}>
            Annulla
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
