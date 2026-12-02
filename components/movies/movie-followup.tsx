"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { useTimezone, useToday } from "@/lib/data/hooks";
import { markWatched } from "@/lib/data/movies";
import { useEveningEvents, useMovies } from "@/lib/data/movies-hooks";
import { saveAnswer } from "@/lib/data/questions";
import { useAnsweredKeys } from "@/lib/data/questions-hooks";
import { localDateString } from "@/lib/dates/today";
import { seenQuestionKey, seenQuestions, titleWithYear } from "@/lib/movies/movies";
import type { EventRow } from "@/lib/supabase/types";

/**
 * «Avete visto …?», in Oggi (D78, con D70): quando una Serata film è finita e il film è ancora «da vedere», chiede
 * Sì / No. Sì lo segna come visto nel giorno della serata, con Annulla; No non torna a chiedere. Niente viene
 * segnato da solo. Senza domande non mostra nulla.
 */
export function MovieFollowUp() {
  const tz = useTimezone();
  const { today, now } = useToday(tz);
  const toast = useToast();
  const me = useAuth().session?.user.id ?? null;
  const movies = useMovies().data;
  const answered = useAnsweredKeys();
  const eventIds = [...new Set((movies ?? []).flatMap((m) => (m.status === "to_watch" && m.event_id ? [m.event_id] : [])))];
  const events = useEveningEvents(eventIds).data;
  const [busy, setBusy] = useState<string | null>(null);

  if (!movies || !events || !answered) return null;
  const questions = seenQuestions(movies, events as unknown as EventRow[], new Set(answered), now, today);
  if (questions.length === 0) return null;

  async function answer(q: (typeof questions)[number], seen: boolean) {
    setBusy(q.movie.id);
    try {
      const e = q.event;
      const day = e.all_day && e.start_date ? e.start_date : e.start_at ? localDateString(new Date(e.start_at), e.tz || tz) : today;
      const undo = seen ? await markWatched(q.movie, day, me) : await saveAnswer(seenQuestionKey(q.movie.id), "no");
      toast({
        message: seen ? `«${q.movie.title}» è tra i visti` : "Va bene, non ti chiedo più di questo film",
        actionLabel: "Annulla",
        onAction: () => void undo().catch(() => {}),
      });
      // «Sì» ha già tolto la domanda (il film non è più da vedere); «No» la toglie con la risposta salvata.
    } catch {
      toast({ message: "Risposta non salvata. Riprova.", tone: "warn" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Serata film" className="flex flex-col gap-2">
      <h2 className="label-mono">Serata film</h2>
      <ul className="flex flex-col gap-2">
        {questions.map((q) => (
          <li key={q.movie.id} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
            <p className="text-sm">Avete visto «{titleWithYear(q.movie)}»?</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void answer(q, true)} disabled={busy === q.movie.id}>
                Sì
              </Button>
              <Button variant="quiet" onClick={() => void answer(q, false)} disabled={busy === q.movie.id}>
                No
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
