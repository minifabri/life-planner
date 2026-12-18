"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { DayMarksLine } from "@/components/days/day-signs";
import { DayOutfits } from "@/components/wardrobe/today-outfit";
import { LaundryPanel } from "@/components/wardrobe/laundry-panel";
import { MealFollowUp } from "@/components/meals/meal-followup";
import { MedicineFollowUp } from "@/components/medicines/medicine-followup";
import { MovieFollowUp } from "@/components/movies/movie-followup";
import { ShipmentFollowUp } from "@/components/wishlist/shipment-followup";
import { FriendRequests } from "@/components/sharing/friend-requests";
import { ShareRequests } from "@/components/sharing/share-requests";
import { EventBlock } from "@/components/today/event-block";
import { EveningReview, MorningOverview, useDismissedToday } from "@/components/today/overview-card";
import { ItemEditor, type EditorTarget } from "@/components/today/item-editor";
import { QuickAdd } from "@/components/today/quick-add";
import { QuietEvents } from "@/components/today/quiet-events";
import { RescheduleDialog } from "@/components/today/reschedule-dialog";
import { RowAction, TaskRow } from "@/components/today/task-row";
import { Icon } from "@/components/ui/icon";
import { WorkoutRow } from "@/components/workouts/workout-row";
import { WorkoutSheet } from "@/components/workouts/workout-sheet";
import { EmptyState } from "@/components/ui/page-header";
import {
  useAreas,
  useEvents,
  useOffline,
  useProfile,
  useTaskActions,
  useTasks,
  useTimezone,
  useToday,
} from "@/lib/data/hooks";
import { useKeepUnlockedWhileActive } from "@/lib/data/log-hooks";
import { useWeekDayMarks } from "@/lib/data/day-marks-hooks";
import { useWeekWorkouts, useWorkoutActions } from "@/lib/data/workouts-hooks";
import {
  addDays,
  atLocalTime,
  dueLabel,
  endOfWeek,
  formatDuration,
  localTimeString,
  relativeDay,
  trimTime,
  weekStart,
  type LocalDate,
} from "@/lib/dates/local";
import { todayHeading } from "@/lib/dates/today";
import { onDayRequested, takeRequestedDay } from "@/lib/nav/day-handoff";
import { eventsForDay, type Occurrence } from "@/lib/events/day";
import { splitQuiet } from "@/lib/events/kind";
import { groupTasks, overdueSince, windowSummary } from "@/lib/tasks/classify";
import { timeToMinutes } from "@/lib/calendar/view";
import { LOAD_LABEL, PART_LABEL, dayLoad, loadSplit } from "@/lib/tasks/load";
import { eveningHeading, morningOverview, overviewMode } from "@/lib/today/overview";
import type { Task, Workout } from "@/lib/supabase/types";
import { shownStatus, summarize, summaryLabel, workoutsOfDay } from "@/lib/workouts/summary";

type AgendaItem = { key: string; time: string | null; task?: Task; occurrence?: Occurrence };

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.closest("input, textarea, select, [role=dialog]") !== null || target.isContentEditable);
}

export default function TodayPage() {
  const tz = useTimezone();
  const { today, now } = useToday(tz);
  const [selected, setSelected] = useState<LocalDate | null>(null);
  const day = selected ?? today;
  const isToday = day === today;

  // Con il Log sbloccato si leggono attività ed eventi riservati: usarli rimanda il blocco, come nel Log.
  useKeepUnlockedWhileActive();
  const tasksQuery = useTasks(day, tz);
  const eventsQuery = useEvents(day, tz);
  const areas = useAreas().data;
  const actions = useTaskActions(today, tz);
  // Gli allenamenti della settimana del giorno: servono anche al riepilogo. Se mancano, il resto si mostra comunque.
  const weekWorkouts = useWeekWorkouts(day).data ?? [];
  const workoutActions = useWorkoutActions();
  const dayMarks = useWeekDayMarks(day).data ?? [];
  const [workout, setWorkout] = useState<Workout | null>(null);

  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [rescheduling, setRescheduling] = useState<Task | null>(null);
  const [overdueOpen, setOverdueOpen] = useState(false);
  const [windowOpen, setWindowOpen] = useState(false);
  const profile = useProfile();
  const [morningClosed, closeMorning] = useDismissedToday("planner-overview-closed", today);
  const [eveningClosed, closeEvening] = useDismissedToday("planner-review-closed", today);

  // Arrivando da Settimana o Mese si apre il giorno scelto lì. La pagina resta montata tra una
  // navigazione e l'altra (Activity): lo stato iniziale non basta, gli effetti invece ripartono a ogni ritorno.
  useLayoutEffect(() => {
    const requested = takeRequestedDay();
    // La richiesta si legge una volta sola, al ritorno sulla pagina: non è uno stato derivabile durante il render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (requested) setSelected(requested);
    // Con la pagina già aperta la richiesta arriva dalla ricerca.
    return onDayRequested(() => {
      const day = takeRequestedDay();
      if (day) setSelected(day);
    });
  }, []);

  const go = (delta: number) => setSelected(addDays(day, delta));
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  // Desktop: frecce per cambiare giorno (N apre il Quick Capture, da qualsiasi schermata).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || document.querySelector("[role=dialog]")) return;
      if (e.key === "ArrowLeft") goRef.current(-1);
      else if (e.key === "ArrowRight") goRef.current(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Mobile: swipe orizzontale per cambiare giorno (le frecce restano l'alternativa visibile).
  const touch = useRef<{ x: number; y: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    touch.current = isTyping(e.target) ? null : { x: t.clientX, y: t.clientY };
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (!touch.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.current.x;
    const dy = t.clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 40) go(dx < 0 ? 1 : -1);
  }

  const areaById = new Map((areas ?? []).map((a) => [a.id, a]));
  const sections = groupTasks(tasksQuery.data ?? [], day, today, tz);
  // Compleanni e spedizioni restano fuori dall'agenda e dal carico: si vedono in piccolo sotto il titolo.
  const { regular: occurrences, quiet } = splitQuiet(
    eventsQuery.data ? eventsForDay(eventsQuery.data.events, eventsQuery.data.exceptions, day, tz) : [],
  );

  const agenda: AgendaItem[] = [
    ...occurrences.map((o) => ({ key: o.key, time: o.startTime, occurrence: o })),
    ...sections.agenda.map((t) => ({ key: t.id, time: t.time ? trimTime(t.time) : null, task: t })),
  ].sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  const nowTime = localTimeString(now, tz);
  const nowIndex = isToday ? agenda.findIndex((i) => i.time !== null && i.time > nowTime) : -1;

  const workouts = workoutsOfDay(weekWorkouts, day);
  const weekSummary = summarize(weekWorkouts, weekStart(day), endOfWeek(day));

  const loadItems = [
    ...occurrences.map((o) => ({ startMin: o.allDay || !o.startTime ? null : timeToMinutes(o.startTime), minutes: o.durationMin })),
    ...[...sections.agenda, ...sections.todo]
      .filter((t) => t.status === "open")
      .map((t) => ({ startMin: t.time ? timeToMinutes(trimTime(t.time)) : null, minutes: t.duration_min })),
    ...workouts
      .filter((w) => shownStatus(w, today) === "planned")
      .map((w) => ({ startMin: w.time ? timeToMinutes(trimTime(w.time)) : null, minutes: w.duration_min })),
  ];
  const load = dayLoad(loadItems.map((i) => i.minutes));
  // La barra distingue ciò che è già passato da ciò che resta: un giorno passato è tutto alle spalle, uno futuro tutto davanti.
  const split = loadSplit(loadItems, isToday ? timeToMinutes(nowTime) : day < today ? 24 * 60 : 0);
  const loadText = [LOAD_LABEL[load.level], split.peak ? PART_LABEL[split.peak] : null].filter(Boolean).join(" · ");

  const h = todayHeading(atLocalTime(day, "12:00", tz), tz);
  const eyebrow = isToday ? "Oggi" : relativeDay(day, today);
  // Con dati in cache si mostrano quelli, anche se l'aggiornamento non riesce: l'avviso di rete è nella barra in alto.
  const missing = tasksQuery.data === undefined || eventsQuery.data === undefined;
  const offline = useOffline();
  const failed = missing && (offline || tasksQuery.isError || eventsQuery.isError);
  const loading = missing && !failed;
  const openTask = (task: Task) => setEditor({ kind: "task", task });

  // Panoramica del mattino e revisione della sera: solo guardando oggi, con i dati già arrivati.
  const openToday = [...sections.agenda, ...sections.todo].filter((t) => t.status === "open");
  const mode = overviewMode(nowTime, profile?.evening_review_time);
  const card = !isToday || missing ? null : mode === "morning" ? (morningClosed ? null : "morning") : eveningClosed ? null : "evening";
  const morning =
    card === "morning"
      ? morningOverview({
          name: profile?.display_name,
          nowTime,
          eveningTime: profile?.evening_review_time,
          events: occurrences.length,
          openTasks: openToday,
          overdue: sections.overdue.length,
          loadLabel: LOAD_LABEL[load.level],
          allTasks: tasksQuery.data ?? [],
          today,
        })
      : null;

  const nowLine = (
    <li aria-label={`Adesso, ${nowTime}`} className="flex h-6 items-center gap-3">
      <span className="w-11 shrink-0 font-mono text-[11px] text-accent">{nowTime}</span>
      <span className="flex flex-1 items-center">
        <span className="-ml-[3px] size-[7px] rounded-full bg-accent shadow-[0_0_0_4px_var(--accent-soft)]" />
        <span className="h-px flex-1 bg-accent opacity-45" />
      </span>
    </li>
  );

  return (
    <div
      className="mx-auto flex w-full max-w-3xl lg:max-w-4xl flex-col gap-6 px-5 py-5 md:px-10 md:py-7"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <header className="flex flex-col gap-3">
        <div className="flex items-end justify-between">
          <div className="flex flex-col gap-1.5">
            <span className="label-mono">
              {eyebrow} · Settimana {h.week}
            </span>
            <h1 className="text-[34px] font-light leading-[1.05] tracking-[-0.02em] md:text-[40px]">
              {h.weekday} <span className="text-text-3">{h.dayMonth}</span>
            </h1>
          </div>
          <div className="-mr-2.5 flex">
            <button type="button" onClick={() => go(-1)} aria-label="Giorno precedente" data-tour="day" className="flex size-11 items-center justify-center rounded-xl text-text-2 hover:bg-surface-2 hover:text-text">
              <Icon name="chevronLeft" />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Giorno successivo" data-tour="day" className="flex size-11 items-center justify-center rounded-xl text-text-2 hover:bg-surface-2 hover:text-text">
              <Icon name="chevronRight" />
            </button>
            <Link href="/settings" aria-label="Impostazioni" data-tour="settings" className="flex size-11 items-center justify-center rounded-xl text-text-2 hover:bg-surface-2 hover:text-text md:hidden">
              <Icon name="settings" />
            </Link>
          </div>
        </div>
        <DayMarksLine key={day} day={day} today={today} marks={dayMarks} className="-my-2.5" />
        <QuietEvents occurrences={quiet} onOpen={(occurrence) => setEditor({ kind: "event", occurrence })} className="-my-2.5" />
        <div className="flex flex-col gap-2" data-tour="load">
          <div className="flex min-h-6 items-baseline justify-between gap-3">
            <span className="text-[13px] text-text-2">{loadText}</span>
            <span className="flex items-baseline gap-1">
              {load.minutes ? <span className="font-mono text-xs text-text-3">{formatDuration(load.minutes)} pianificate</span> : null}
              {!isToday ? (
                <button type="button" onClick={() => setSelected(null)} className="-my-2.5 -mr-2.5 min-h-11 rounded-lg px-2.5 text-[13px] text-accent hover:bg-surface-2">
                  Torna a oggi
                </button>
              ) : null}
            </span>
          </div>
          <div
            role="img"
            aria-label={`${loadText}${load.minutes ? `: ${formatDuration(load.minutes)} pianificate` : ""}`}
            className="flex h-1 gap-0.5 overflow-hidden rounded-full bg-line"
          >
            {split.past > 0 ? <div className="rounded-full bg-text-3 opacity-45 transition-[width] duration-300" style={{ width: `${split.past * 100}%` }} /> : null}
            {split.rest > 0 ? <div className="rounded-full bg-accent transition-[width] duration-300" style={{ width: `${split.rest * 100}%` }} /> : null}
          </div>
        </div>
      </header>

      {failed ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-[14px] border border-line-2 px-4 py-3 text-sm">
          <p>{offline ? "Questo giorno non è disponibile senza rete. Offline trovi ieri, oggi e domani." : "Non riesco a caricare i dati. Controlla la connessione."}</p>
          <button
            type="button"
            onClick={() => {
              tasksQuery.refetch();
              eventsQuery.refetch();
            }}
            className="-ml-2.5 min-h-11 rounded-lg px-2.5 text-accent hover:bg-surface-2"
          >
            Riprova
          </button>
        </div>
      ) : null}

      {morning ? <MorningOverview text={morning.text} note={morning.note} onClose={closeMorning} /> : null}
      {card === "evening" ? (
        <EveningReview
          heading={eveningHeading(profile?.display_name, openToday.length)}
          tasks={openToday}
          onComplete={actions.complete}
          onTomorrow={(t) => actions.moveTo(t, addDays(today, 1))}
          onPickDate={setRescheduling}
          onClose={closeEvening}
        />
      ) : null}

      {isToday ? <FriendRequests /> : null}
      {isToday ? <ShareRequests today={today} tz={tz} /> : null}

      {isToday && sections.overdue.length > 0 ? (
        <section className="flex flex-col">
          <h2>
            <button
              type="button"
              aria-expanded={overdueOpen}
              onClick={() => setOverdueOpen((v) => !v)}
              className="flex min-h-11 w-full items-center justify-between rounded-xl border border-line bg-surface px-3.5 text-sm text-text-2 hover:text-text"
            >
              <span>
                {sections.overdue.length === 1 ? "1 rimasta indietro" : `${sections.overdue.length} rimaste indietro`}
              </span>
              <Icon name="chevronRight" size={16} className={`transition-transform ${overdueOpen ? "rotate-90" : ""}`} />
            </button>
          </h2>
          {overdueOpen ? (
            <ul className="flex flex-col pt-1">
              {sections.overdue.map((t) => {
                const since = overdueSince(t);
                return (
                  <TaskRow
                    key={t.id}
                    task={t}
                    area={areaById.get(t.area_id ?? "")}
                    meta={since ? `da ${relativeDay(since, today)}` : undefined}
                    showTime
                    onToggle={() => actions.toggle(t)}
                    onOpen={() => openTask(t)}
                    actions={
                      <>
                        <RowAction label={`Sposta a oggi: ${t.title}`} onClick={() => actions.moveToToday(t)}>
                          Oggi
                        </RowAction>
                        <RowAction label={`Riprogramma: ${t.title}`} onClick={() => setRescheduling(t)}>
                          Riprogramma
                        </RowAction>
                      </>
                    }
                  />
                );
              })}
            </ul>
          ) : null}
        </section>
      ) : null}

      {failed ? null : (
        <>
          <Section title="Agenda">
            {loading ? (
              <Skeleton />
            ) : agenda.length === 0 ? (
              <EmptyState title="Niente in programma." hint="Gli appuntamenti e le attività con orario compaiono qui." />
            ) : (
              <ul className="flex flex-col gap-1.5">
                {agenda.map((item, i) => (
                  <AgendaRow key={item.key} time={item.time} before={i === nowIndex ? nowLine : null}>
                    {item.occurrence ? (
                      <EventBlock
                        occurrence={item.occurrence}
                        area={areaById.get(item.occurrence.event.area_id ?? "")}
                        past={isToday && !item.occurrence.allDay && (item.occurrence.endTime ?? item.occurrence.startTime ?? "99") <= nowTime}
                        onOpen={() => setEditor({ kind: "event", occurrence: item.occurrence! })}
                      />
                    ) : (
                      <TaskRow
                        task={item.task!}
                        area={areaById.get(item.task!.area_id ?? "")}
                        onToggle={() => actions.toggle(item.task!)}
                        onOpen={() => openTask(item.task!)}
                      />
                    )}
                  </AgendaRow>
                ))}
                {isToday && nowIndex === -1 && agenda.some((i) => i.time !== null) ? nowLine : null}
              </ul>
            )}
          </Section>

          <Section title={isToday ? "Da fare oggi" : "Da fare"}>
            {loading ? (
              <Skeleton />
            ) : sections.todo.length === 0 ? (
              <EmptyState title={isToday ? "Giornata libera." : "Niente da fare."} hint="Scrivi qui sotto e premi Invio per aggiungere." />
            ) : (
              <ul className="flex flex-col">
                {sections.todo.map((t) => (
                  <TaskRow
                    key={t.id}
                    task={t}
                    area={areaById.get(t.area_id ?? "")}
                    // Per le preparazioni il dettaglio è il piatto, o il giorno e l'ora della lezione.
                    meta={(t.source === "meal" || t.source === "lesson") && t.notes ? t.notes : t.due_date && t.status === "open" ? dueLabel(t.due_date, today) : undefined}
                    onToggle={() => actions.toggle(t)}
                    onOpen={() => openTask(t)}
                    onRemove={t.source === "meal" && t.status === "open" ? () => actions.remove(t) : undefined}
                  />
                ))}
              </ul>
            )}
            <QuickAdd day={day} today={today} onDetails={(title) => setEditor({ kind: "new", day, draft: { title } })} />
          </Section>

          {weekSummary.total > 0 ? (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <h2 className="label-mono">Allenamento</h2>
                <Link href="/workouts" className="-my-2.5 -mr-2.5 flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-[13px] text-text-2 hover:bg-surface-2 hover:text-text">
                  <span>
                    <span className="sr-only">Storico degli allenamenti. </span>
                    Settimana: {summaryLabel(weekSummary)}
                  </span>
                  <Icon name="chevronRight" size={14} />
                </Link>
              </div>
              {workouts.length > 0 ? (
                <ul className="flex flex-col">
                  {workouts.map((w) => (
                    <WorkoutRow key={w.id} workout={w} today={today} onToggle={() => workoutActions.toggle(w)} onOpen={() => setWorkout(w)} />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {isToday ? <MedicineFollowUp today={today} /> : null}

          {isToday ? <MovieFollowUp /> : null}

          <DayOutfits day={day} today={today} />

          {isToday ? <MealFollowUp today={today} /> : null}

          {isToday ? <ShipmentFollowUp today={today} /> : null}

          {isToday ? <LaundryPanel today={today} mode="today" /> : null}
        </>
      )}

      {isToday && sections.window.length > 0 ? (
        <section className="flex flex-col">
          <h2>
            <button
              type="button"
              aria-expanded={windowOpen}
              onClick={() => setWindowOpen((v) => !v)}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-dashed border-line-2 px-3.5 py-2 text-left text-sm text-text-2 hover:text-text"
            >
              <span>{windowSummary(sections.window, today)}</span>
              <Icon name="chevronRight" size={16} className={`shrink-0 transition-transform ${windowOpen ? "rotate-90" : ""}`} />
            </button>
          </h2>
          {windowOpen ? (
            <ul className="flex flex-col pt-1">
              {sections.window.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  area={areaById.get(t.area_id ?? "")}
                  meta={t.due_date ? dueLabel(t.due_date, today) : undefined}
                  onToggle={() => actions.toggle(t)}
                  onOpen={() => openTask(t)}
                  actions={
                    <RowAction label={`Fai oggi: ${t.title}`} onClick={() => actions.moveToToday(t)}>
                      Oggi
                    </RowAction>
                  }
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {editor ? (
        <ItemEditor
          key={editor.kind === "task" ? editor.task.id : editor.kind === "event" ? editor.occurrence.key : "new"}
          target={editor}
          today={today}
          tz={tz}
          onClose={() => setEditor(null)}
          onDeleteTask={actions.remove}
        />
      ) : null}

      {workout ? <WorkoutSheet key={workout.id} target={{ kind: "edit", workout }} today={today} onClose={() => setWorkout(null)} /> : null}

      {rescheduling ? (
        <RescheduleDialog
          task={rescheduling}
          today={today}
          onClose={() => setRescheduling(null)}
          onMove={(date) => {
            actions.moveTo(rescheduling, date);
            setRescheduling(null);
          }}
          onDismiss={() => {
            actions.dismiss(rescheduling);
            setRescheduling(null);
          }}
        />
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="label-mono">{title}</h2>
      {children}
    </section>
  );
}

/** Riga dell'agenda: orario a sinistra, contenuto a destra. */
function AgendaRow({ time, before, children }: { time: string | null; before: ReactNode; children: ReactNode }) {
  return (
    <>
      {before}
      <li className="flex gap-3">
        <span className="w-11 shrink-0 pt-3 font-mono text-xs text-text-3">{time ?? "—"}</span>
        <ul className="min-w-0 flex-1">{children}</ul>
      </li>
    </>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Caricamento" className="flex flex-col gap-2">
      <div className="h-11 animate-pulse rounded-xl bg-surface" />
      <div className="h-11 animate-pulse rounded-xl bg-surface" />
    </div>
  );
}
