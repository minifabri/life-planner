"use client";

import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { DaySigns } from "@/components/days/day-signs";
import { KindIcon } from "@/components/today/quiet-events";
import { AreaDot, areaTintStyle } from "@/components/today/task-row";
import { Icon } from "@/components/ui/icon";
import { AttentionMark, Diamond } from "@/components/ui/marks";
import { WorkoutIcon } from "@/components/workouts/workout-row";
import type { EditorDraft, EditorTarget } from "@/components/today/item-editor";
import { SharedMark } from "@/components/sharing/shared-mark";
import {
  canMoveEvent,
  canMoveOccurrence,
  DRAG_STEP_MIN,
  dragPlacement,
  hourRange,
  layoutBlocks,
  minutesToTime,
  outsideHours,
  slotAt,
  timeToMinutes,
  timedBlocks,
  type DayView,
  type Placement,
} from "@/lib/calendar/view";
import { formatDuration, shortDate, trimTime, weekdayName, type LocalDate } from "@/lib/dates/local";
import { daySigns, signsText } from "@/lib/days/marks";
import type { Occurrence } from "@/lib/events/day";
import { displayTitle, KIND_LABEL } from "@/lib/events/kind";
import { canOverride, canOverrideOccurrences, canOverrideTime } from "@/lib/events/overrides";
import type { Area, DayMark, Task, Workout } from "@/lib/supabase/types";
import { LOAD_LABEL } from "@/lib/tasks/load";
import { shownStatus } from "@/lib/workouts/summary";

/** Altezza di un'ora e durata minima disegnata: un blocco non scende mai sotto i 44 px toccabili. */
const HOUR_PX = 56;
const MIN_BLOCK_MIN = Math.ceil((46 / HOUR_PX) * 60);
/** Scarto orizzontale tra blocchi sovrapposti a cascata. */
const CASCADE_PX = 18;

/** Un blocco con orario che si sposta o si ridimensiona sulla griglia (stile Outlook). */
export type RetimeTarget = { kind: "event"; occurrence: Occurrence } | { kind: "task"; task: Task };
export type RetimeMode = "move" | "resize";

/** Solo ciò che si può cambiare: eventi singoli dell'app o di altri calendari (con la modifica locale, D81) e attività con orario aperte e proprie. */
function eventRetimable(event: Occurrence["event"]): boolean {
  if (event.is_private || event.all_day) return false;
  // Di una serie (esterna, D81, o creata nell'app) si sposta una sola occorrenza; le altre serie non si trascinano.
  if (event.rrule) return canOverrideOccurrences(event) || canMoveOccurrence(event);
  return canMoveEvent(event) || (canOverride(event) && canOverrideTime(event));
}
function taskRetimable(task: Task): boolean {
  return !task.foreign && !task.is_private && task.status === "open";
}

type DragState = { key: string; mode: RetimeMode; target: RetimeTarget; origin: Placement; grab: number; current: Placement; moved: boolean; x: number; y: number };

export type Dragged = { task: Task } | { workout: Workout } | { occurrence: Occurrence; fromDay: LocalDate };

/** Il doppio clic crea solo sullo spazio libero: sopra un elemento vale il suo clic. */
function onEmptySpace(e: MouseEvent) {
  return !(e.target as Element).closest("button, a, input, label");
}

/** Aspetto di un allenamento secondo lo stato: fatto pieno, in programma tratteggiato arancio, saltato grigio. */
function workoutLook(workout: Workout, today: LocalDate) {
  const status = shownStatus(workout, today);
  if (status === "done") return { status, className: "workout-done", label: "fatto" };
  if (status === "skipped") return { status, className: "border-dashed border-line-2 bg-bg text-text-3", label: "saltato" };
  return { status, className: "workout-planned bg-bg", label: null };
}

/** Icona dell'allenamento: la spunta quando è fatto. */
function WorkoutGlyph({ status }: { status: ReturnType<typeof shownStatus> }) {
  return status === "done" ? (
    <Icon name="check" size={13} strokeWidth={2.2} className="shrink-0 text-workout" />
  ) : (
    <WorkoutIcon size={12} muted={status === "skipped"} />
  );
}

const chipClass =
  "flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-[10px] border px-2 py-1.5 text-left text-[13px] leading-snug hover:bg-surface-2";

/** Settimana su desktop: sette colonne con attività in testa ed eventi posizionati sull'orario; gli spazi vuoti restano vuoti. */
export function WeekGrid({
  views,
  today,
  marks,
  nowTime,
  windowStart,
  windowEnd,
  areaById,
  dragged,
  onDragStart,
  onDragEnd,
  onDropOn,
  onOpenDay,
  onEdit,
  onEditWorkout,
  onCreate,
  onRetime,
}: {
  views: DayView[];
  today: LocalDate;
  /** Segni dei giorni (ufficio, viaggio): piccole icone accanto alla data. */
  marks: DayMark[];
  nowTime: string;
  /** Finestra oraria scelta in Impostazioni (7 e 22 di default). */
  windowStart?: number | null;
  windowEnd?: number | null;
  areaById: Map<string, Area>;
  dragged: Dragged | null;
  onDragStart: (item: Dragged) => void;
  onDragEnd: () => void;
  onDropOn: (day: LocalDate) => void;
  onOpenDay: (day: LocalDate) => void;
  onEdit: (target: EditorTarget) => void;
  onEditWorkout: (workout: Workout) => void;
  /** Doppio clic su uno spazio libero del giorno: nuovo elemento, con l'orario se il clic è sulla griglia. */
  onCreate: (day: LocalDate, draft?: EditorDraft) => void;
  /** Un blocco spostato (giorno e orario) o ridimensionato (fine) con il mouse o con Alt + frecce. */
  onRetime: (target: RetimeTarget, to: Placement, mode: RetimeMode) => void;
}) {
  const [over, setOver] = useState<LocalDate | null>(null);
  const { startHour, endHour } = hourRange(windowStart, windowEnd);
  const split = views.map((v) => outsideHours(timedBlocks(v), startHour, endHour));
  const [showBefore, setShowBefore] = useState(false);
  const [showAfter, setShowAfter] = useState(false);
  const anyBefore = split.some((x) => x.before.length > 0);
  const anyAfter = split.some((x) => x.after.length > 0);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const top = (min: number) => ((Math.max(min, startHour * 60) - startHour * 60) / 60) * HOUR_PX;
  const visibleMin = (b: { startMin: number; endMin: number }) => Math.min(b.endMin, endHour * 60) - Math.max(b.startMin, startHour * 60);

  // Spostare e ridimensionare con il puntatore: i blocchi originali restano dove sono, un'ombra mostra dove finiranno.
  const dayEls = useRef(new Map<LocalDate, HTMLElement>());
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const originals = new Map(split.flatMap((x) => x.inside).map((b) => [b.key, b]));

  function minuteAt(day: LocalDate, clientY: number): number {
    const rect = dayEls.current.get(day)?.getBoundingClientRect();
    return rect ? startHour * 60 + ((clientY - rect.top) / HOUR_PX) * 60 : startHour * 60;
  }
  function dayAt(clientX: number, fallback: LocalDate): LocalDate {
    let best = fallback;
    let bestDistance = Infinity;
    for (const [day, el] of dayEls.current) {
      const rect = el.getBoundingClientRect();
      const distance = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
      if (distance < bestDistance) {
        best = day;
        bestDistance = distance;
      }
    }
    return best;
  }
  function begin(e: PointerEvent, key: string, day: LocalDate, target: RetimeTarget, mode: RetimeMode) {
    const block = originals.get(key);
    if (e.button !== 0 || !block) return;
    if (mode === "resize") e.stopPropagation();
    const origin: Placement = { day, startMin: block.startMin, endMin: block.endMin };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    dragRef.current = { key, mode, target, origin, grab: minuteAt(day, e.clientY) - (mode === "resize" ? block.endMin : block.startMin), current: origin, moved: false, x: e.clientX, y: e.clientY };
  }
  function move(e: PointerEvent) {
    const d = dragRef.current;
    if (!d || (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5)) return;
    const day = d.mode === "resize" ? d.origin.day : dayAt(e.clientX, d.current.day);
    const current = dragPlacement(d.origin, d.mode, { day, min: minuteAt(day, e.clientY) }, d.grab);
    const next = { ...d, current, moved: true };
    dragRef.current = next;
    setDrag(next);
  }
  function end(e: PointerEvent, cancelled = false) {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d?.moved) return;
    // Il clic che segue il rilascio non deve aprire il foglio.
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 60);
    const { origin, current } = d;
    if (!cancelled && (current.day !== origin.day || current.startMin !== origin.startMin || current.endMin !== origin.endMin)) onRetime(d.target, current, d.mode);
  }
  /** Alt + frecce su/giù sposta di un quarto d'ora; con Maiusc cambia la durata. */
  function keyRetime(e: KeyboardEvent, key: string, day: LocalDate, target: RetimeTarget) {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const block = originals.get(key);
    if (!block) return;
    e.preventDefault();
    const delta = e.key === "ArrowUp" ? -DRAG_STEP_MIN : DRAG_STEP_MIN;
    const origin: Placement = { day, startMin: block.startMin, endMin: block.endMin };
    const mode: RetimeMode = e.shiftKey ? "resize" : "move";
    const to = dragPlacement(origin, mode, { day, min: (mode === "resize" ? block.endMin : block.startMin) + delta }, 0);
    if (to.startMin !== origin.startMin || to.endMin !== origin.endMin) onRetime(target, to, mode);
  }
  const pointerProps = (key: string, day: LocalDate, target: RetimeTarget) => ({
    onPointerDown: (e: PointerEvent) => begin(e, key, day, target, "move"),
    onPointerMove: move,
    onPointerUp: (e: PointerEvent) => end(e),
    onPointerCancel: (e: PointerEvent) => end(e, true),
    onKeyDown: (e: KeyboardEvent) => keyRetime(e, key, day, target),
    "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
  });
  /** Il bordo in basso di un blocco: cambia la durata. */
  const resizeHandle = (key: string, day: LocalDate, target: RetimeTarget) => (
    <span
      aria-hidden
      onPointerDown={(e) => begin(e, key, day, target, "resize")}
      onPointerMove={move}
      onPointerUp={(e) => end(e)}
      onPointerCancel={(e) => end(e, true)}
      className="absolute inset-x-3 bottom-0 z-10 h-2 cursor-ns-resize rounded-full hover:bg-text-3/40"
    />
  );
  // L'etichetta "Senza orario" compare a sinistra solo se in settimana c'è qualcosa senza orario.
  const anyUntimed = views.some((v) => v.occurrences.some((o) => o.allDay) || v.untimed.length > 0 || v.workouts.some((w) => !w.time));

  return (
    <div className="hidden md:flex" data-tour="calendar-grid">
      <div aria-hidden className="w-11 shrink-0">
        {/* Spazio dell'intestazione e delle attività: l'altezza la decide la colonna più alta. */}
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-7 gap-px rounded-[14px] border border-line-2 bg-line-2">
        {views.map((view, index) => {
          const isToday = view.day === today;
          const signs = daySigns(view.day, marks, [], today);
          const allDay = view.occurrences.filter((o) => o.allDay);
          const placed = layoutBlocks(split[index].inside, MIN_BLOCK_MIN);
          const { before, after } = split[index];
          return (
            <section
              key={view.day}
              aria-label={`${weekdayName(view.day)} ${shortDate(view.day)}`}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== view.day) setOver(view.day);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                onDropOn(view.day);
              }}
              className={`flex min-w-0 flex-col bg-bg first:rounded-l-[13px] last:rounded-r-[13px] ${over === view.day ? "bg-surface-2" : ""}`}
            >
              <button
                type="button"
                onClick={() => onOpenDay(view.day)}
                aria-label={`Apri ${weekdayName(view.day)} ${shortDate(view.day)}: ${LOAD_LABEL[view.load.level].toLowerCase()}${signs.length ? `, ${signsText(signs)}` : ""}`}
                className={`flex min-h-11 flex-col gap-1.5 px-2 pb-2 pt-2.5 text-left hover:bg-surface-2 ${isToday ? "bg-accent-soft" : ""}`}
              >
                <span className="flex items-baseline gap-1.5">
                  <span className={`font-mono text-[10.5px] uppercase tracking-[0.08em] ${isToday ? "text-accent" : "text-text-3"}`}>{weekdayName(view.day).slice(0, 3)}</span>
                  <span className={`text-xl ${isToday ? "font-medium text-accent" : "font-light text-text"}`}>{Number(view.day.slice(8))}</span>
                  <DaySigns signs={signs} size={12} className="ml-auto self-center" />
                </span>
                <span className="h-[3px] overflow-hidden rounded-full bg-line">
                  <span className={`block h-full rounded-full ${view.load.level === "full" ? "bg-accent" : "bg-text-3"}`} style={{ width: `${view.load.ratio * 100}%` }} />
                </span>
              </button>

              <ul
                onDoubleClick={(e) => {
                  if (onEmptySpace(e)) onCreate(view.day);
                }}
                className="relative flex min-h-[52px] flex-1 flex-col gap-1 border-b border-line-2 px-1 pb-1.5"
              >
                {index === 0 && anyUntimed ? (
                  <li aria-hidden className="absolute -left-11 bottom-2 w-9 text-right font-mono text-[10px] uppercase leading-tight tracking-[0.06em] text-text-3">
                    senza
                    <br />
                    orario
                  </li>
                ) : null}
                {view.quiet.map((o) => (
                  <li key={o.key}>
                    <button
                      type="button"
                      onClick={() => onEdit({ kind: "event", occurrence: o })}
                      className="flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-[10px] px-2 text-left text-xs leading-snug text-text-3 hover:bg-surface-2 hover:text-text-2"
                    >
                      <KindIcon kind={o.event.kind} title={o.event.title} size={12} />
                      <span className="sr-only">{KIND_LABEL[o.event.kind]}: </span>
                      <span className="min-w-0 break-words">{displayTitle(o.event)}</span>
                    </button>
                  </li>
                ))}
                {allDay.map((o) => (
                  <li key={o.key}>
                    <button
                      type="button"
                      draggable={canMoveEvent(o.event)}
                      onDragStart={() => onDragStart({ occurrence: o, fromDay: view.day })}
                      onDragEnd={onDragEnd}
                      onClick={() => onEdit({ kind: "event", occurrence: o })}
                      style={areaTintStyle(areaById.get(o.event.area_id ?? ""))}
                      className={`${chipClass} border-line-2 bg-surface-2 ${o.event.area_id && areaById.has(o.event.area_id) ? "area-tint rounded-l-none" : ""}`}
                    >
                      <span className="text-text-3">
                        <KindIcon kind={o.event.kind} title={o.event.title} size={12} />
                      </span>
                      {o.event.kind !== "event" ? <span className="sr-only">{KIND_LABEL[o.event.kind]}: </span> : null}
                      <span className="min-w-0 break-words font-medium">{displayTitle(o.event)}</span>
                      <SharedMark item={o.event} size={16} />
                      <AttentionMark level={o.event.attention} />
                    </button>
                  </li>
                ))}
                {view.untimed.map((t) => (
                  <li key={t.id}>
                    <TaskChip
                      task={t}
                      area={areaById.get(t.area_id ?? "")}
                      deadline={!t.date && t.due_date === view.day}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                      onEdit={onEdit}
                    />
                  </li>
                ))}
                {view.workouts
                  .filter((w) => !w.time)
                  .map((w) => {
                    const look = workoutLook(w, today);
                    return (
                      <li key={w.id}>
                        <button
                          type="button"
                          draggable
                          onDragStart={() => onDragStart({ workout: w })}
                          onDragEnd={onDragEnd}
                          onClick={() => onEditWorkout(w)}
                          className={`${chipClass} ${look.className}`}
                        >
                          <WorkoutGlyph status={look.status} />
                          <span className="sr-only">Allenamento: </span>
                          <span className="min-w-0 break-words">{w.activity}</span>
                          {look.label ? <span className="ml-auto shrink-0 text-xs text-text-3">{look.label}</span> : null}
                        </button>
                      </li>
                    );
                  })}
              </ul>

              {anyBefore ? (
                <OutsideStrip
                  label={`prima delle ${String(startHour).padStart(2, "0")}`}
                  arrow="up"
                  blocks={before}
                  open={showBefore}
                  onToggle={() => setShowBefore(!showBefore)}
                  areaById={areaById}
                  onEdit={onEdit}
                  onEditWorkout={onEditWorkout}
                />
              ) : null}

              {/* I giorni già passati restano leggibili, appena in secondo piano. */}
              <div
                onDoubleClick={(e) => {
                  if (!onEmptySpace(e)) return;
                  const offset = ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR_PX) * 60;
                  const { start, end } = slotAt(offset, startHour);
                  // L'orario vale per qualunque tipo si scelga nel foglio.
                  onCreate(view.day, { type: "event", startTime: start, endTime: end, time: start });
                }}
                ref={(el) => {
                  if (el) dayEls.current.set(view.day, el);
                  else dayEls.current.delete(view.day);
                }}
                className={`relative select-none ${view.day < today ? "opacity-80" : ""}`}
                style={{ height: hours.length * HOUR_PX }}
              >
                {hours.map((h, i) => (
                  <div key={h} aria-hidden className="absolute inset-x-0 border-t border-line-2" style={{ top: i * HOUR_PX }}>
                    {index === 0 ? (
                      <span className="absolute -left-11 -top-2 w-9 text-right font-mono text-[10.5px] text-text-3">{String(h).padStart(2, "0")}</span>
                    ) : null}
                  </div>
                ))}
                {isToday && timeToMinutes(nowTime) >= startHour * 60 && timeToMinutes(nowTime) <= endHour * 60 ? (
                  <div aria-label={`Adesso, ${nowTime}`} role="img" className="absolute inset-x-0 z-10 h-px bg-accent" style={{ top: top(timeToMinutes(nowTime)) }}>
                    <span className="absolute -left-1 -top-[3px] size-[7px] rounded-full bg-accent" />
                  </div>
                ) : null}
                <ul>
                  {placed.map((b) => {
                    // A cascata ogni blocco copre l'inizio del precedente (titolo e orario restano leggibili); altrimenti affiancati.
                    const style = {
                      top: top(b.startMin),
                      height: (visibleMin(b) / 60) * HOUR_PX - 2,
                      ...(b.cascade
                        ? { left: b.lane * CASCADE_PX + 2, width: `calc(100% - ${b.lane * CASCADE_PX + 4}px)`, zIndex: b.lane + 1, boxShadow: b.lane ? "-2px 2px 6px rgb(0 0 0 / 0.28)" : undefined }
                        : { left: `calc(${(b.lane / b.lanes) * 100}% + 2px)`, width: `calc(${100 / b.lanes}% - 4px)` }),
                    };
                    // Affiancati e stretti: titolo a capo, segni nascosti; al passaggio del mouse o con la tastiera il blocco si allarga sopra i vicini.
                    const narrow = b.lanes > 1 && !b.cascade;
                    const baseLiClass = narrow
                      ? "group/ev absolute hover:z-30 hover:!left-0.5 hover:!w-[calc(100%-4px)] hover:shadow-lg focus-within:z-30 focus-within:!left-0.5 focus-within:!w-[calc(100%-4px)] focus-within:shadow-lg"
                      : "absolute";
                    const dragging = drag?.moved && drag.key === b.key;
                    const liClass = `${baseLiClass}${dragging ? " opacity-40" : ""}`;
                    const hideNarrow = narrow ? "hidden group-hover/ev:inline-flex group-focus-within/ev:inline-flex" : "";
                    const time = `${String(Math.floor(b.startMin / 60)).padStart(2, "0")}:${String(b.startMin % 60).padStart(2, "0")}`;
                    if (b.occurrence) {
                      const o = b.occurrence;
                      const area = areaById.get(o.event.area_id ?? "");
                      const target: RetimeTarget | null = eventRetimable(o.event) ? { kind: "event", occurrence: o } : null;
                      return (
                        <li key={b.key} className={liClass} style={style}>
                          <button
                            type="button"
                            draggable={!target && canMoveEvent(o.event)}
                            onDragStart={() => onDragStart({ occurrence: o, fromDay: view.day })}
                            onDragEnd={onDragEnd}
                            onClick={() => {
                              if (!suppressClick.current) onEdit({ kind: "event", occurrence: o });
                            }}
                            {...(target ? pointerProps(b.key, view.day, target) : {})}
                            style={areaTintStyle(area)}
                            className={`${target ? "cursor-grab active:cursor-grabbing " : ""}flex size-full flex-col overflow-hidden rounded-[10px] border border-line-2 bg-surface-2 ${narrow ? "px-1.5" : "px-2"} py-1 text-left text-sm leading-snug hover:bg-line ${area ? "area-tint rounded-l-none" : ""}`}
                          >
                            <span className="flex items-center gap-1.5">
                              <span className={`text-text-3 ${hideNarrow}`}>
                                <KindIcon kind={o.event.kind} title={o.event.title} size={12} />
                              </span>
                              {o.event.kind !== "event" ? <span className="sr-only">{KIND_LABEL[o.event.kind]}: </span> : null}
                              <span className={`min-w-0 flex-1 font-medium ${narrow ? "line-clamp-2 break-words group-hover/ev:line-clamp-none group-focus-within/ev:line-clamp-none" : "truncate"}`}>{displayTitle(o.event)}</span>
                              <span className={`flex items-center gap-1.5 ${hideNarrow}`}>
                                <SharedMark item={o.event} size={16} />
                                <AttentionMark level={o.event.attention} />
                              </span>
                            </span>
                            <span className="truncate text-[12.5px] text-text-2">
                              {[o.endTime ? `${time}–${o.endTime}` : time, area?.name].filter(Boolean).join(" · ")}
                            </span>
                          </button>
                          {target ? resizeHandle(b.key, view.day, target) : null}
                        </li>
                      );
                    }
                    if (b.workout) {
                      const w = b.workout;
                      const look = workoutLook(w, today);
                      return (
                        <li key={b.key} className={liClass} style={style}>
                          <button
                            type="button"
                            draggable
                            onDragStart={() => onDragStart({ workout: w })}
                            onDragEnd={onDragEnd}
                            onClick={() => onEditWorkout(w)}
                            className={`flex size-full flex-col overflow-hidden rounded-[10px] border px-2 py-1 text-left text-[13px] leading-snug hover:bg-surface-2 ${look.className}`}
                          >
                            <span className="flex items-center gap-1.5">
                              <WorkoutGlyph status={look.status} />
                              <span className="sr-only">Allenamento: </span>
                              <span className={`min-w-0 truncate ${look.status === "done" ? "font-medium" : ""}`}>{w.activity}</span>
                            </span>
                            <span className="truncate text-xs text-text-2">
                              {[time, w.duration_min ? formatDuration(w.duration_min) : null, look.label].filter(Boolean).join(" · ")}
                            </span>
                          </button>
                        </li>
                      );
                    }
                    const t = b.task!;
                    const done = t.status === "done";
                    const target: RetimeTarget | null = taskRetimable(t) ? { kind: "task", task: t } : null;
                    return (
                      <li key={b.key} className={liClass} style={style}>
                        <button
                          type="button"
                          draggable={!target && !t.foreign}
                          onDragStart={() => onDragStart({ task: t })}
                          onDragEnd={onDragEnd}
                          onClick={() => {
                            if (!suppressClick.current) onEdit({ kind: "task", task: t });
                          }}
                          {...(target ? pointerProps(b.key, view.day, target) : {})}
                          className={`${target ? "cursor-grab active:cursor-grabbing " : ""}flex size-full flex-col overflow-hidden rounded-[10px] border border-dashed border-line-2 bg-bg px-2 py-1 text-left text-[13px] leading-snug hover:bg-surface-2`}
                        >
                          <span className="flex items-center gap-1.5">
                            <span className={`min-w-0 flex-1 truncate ${done ? "text-text-3 line-through" : ""}`}>{t.title}</span>
                            <SharedMark item={t} size={16} />
                          </span>
                          <span className="truncate text-xs text-text-2">
                            {[trimTime(t.time!), t.duration_min ? formatDuration(t.duration_min) : null].filter(Boolean).join(" · ")}
                          </span>
                        </button>
                        {target ? resizeHandle(b.key, view.day, target) : null}
                      </li>
                    );
                  })}
                </ul>
                {drag?.moved && drag.current.day === view.day ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0.5 z-40 overflow-hidden rounded-[10px] border-2 border-accent bg-accent-soft px-2 py-1"
                    style={{
                      top: top(drag.current.startMin),
                      height: Math.max(((drag.current.endMin - drag.current.startMin) / 60) * HOUR_PX - 2, 24),
                    }}
                  >
                    <span className="font-mono text-[12px] text-accent">
                      {minutesToTime(drag.current.startMin)}
                      {drag.current.endMin > drag.current.startMin ? `–${minutesToTime(drag.current.endMin)}` : ""}
                    </span>
                  </div>
                ) : null}
              </div>
              {anyAfter ? (
                <OutsideStrip
                  label={`dopo le ${String(endHour % 24).padStart(2, "0")}`}
                  arrow="down"
                  blocks={after}
                  open={showAfter}
                  onToggle={() => setShowAfter(!showAfter)}
                  areaById={areaById}
                  onEdit={onEdit}
                  onEditWorkout={onEditWorkout}
                />
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

type OutsideBlock = ReturnType<typeof timedBlocks>[number];

/** Gli elementi fuori dalla finestra oraria: una riga compatta ("2 prima delle 07") che si apre con un tocco, uguale per tutte le colonne. */
function OutsideStrip({
  label,
  arrow,
  blocks,
  open,
  onToggle,
  areaById,
  onEdit,
  onEditWorkout,
}: {
  label: string;
  arrow: "up" | "down";
  blocks: OutsideBlock[];
  open: boolean;
  onToggle: () => void;
  areaById: Map<string, Area>;
  onEdit: (target: EditorTarget) => void;
  onEditWorkout: (workout: Workout) => void;
}) {
  if (blocks.length === 0) return <div aria-hidden className="min-h-11 border-line-2 first:border-t" />;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return (
    <div className={`flex flex-col gap-1 px-1 py-1 ${arrow === "up" ? "border-b border-line-2" : "border-t border-line-2"}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-1.5 rounded-[10px] px-2 text-left text-xs text-text-2 hover:bg-surface-2 hover:text-text"
      >
        <span aria-hidden className="text-text-3">{open !== (arrow === "up") ? "▴" : "▾"}</span>
        <span>
          {blocks.length} {label}
        </span>
      </button>
      {open ? (
        <ul className="flex flex-col gap-1">
          {blocks.map((b) => {
            const o = b.occurrence;
            const w = b.workout;
            const t = b.task;
            const area = o ? areaById.get(o.event.area_id ?? "") : undefined;
            const title = o ? displayTitle(o.event) : w ? w.activity : t!.title;
            const onClick = () => (o ? onEdit({ kind: "event", occurrence: o }) : w ? onEditWorkout(w) : onEdit({ kind: "task", task: t! }));
            return (
              <li key={b.key}>
                <button
                  type="button"
                  onClick={onClick}
                  style={areaTintStyle(area)}
                  className={`${chipClass} flex-col items-start gap-0 border-line bg-surface ${area ? "area-tint rounded-l-none" : ""}`}
                >
                  <span className="w-full truncate font-medium">{title}</span>
                  <span className="text-xs text-text-2">{hhmm(b.startMin)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** Un'attività senza orario: si apre con un clic e si trascina su un altro giorno. */
export function TaskChip({
  task,
  area,
  meta,
  deadline = false,
  onDragStart,
  onDragEnd,
  onEdit,
}: {
  task: Task;
  area?: Area;
  meta?: string;
  /** Attività nel periodo mostrata nel suo ultimo giorno utile. */
  deadline?: boolean;
  onDragStart: (item: Dragged) => void;
  onDragEnd: () => void;
  onEdit: (target: EditorTarget) => void;
}) {
  const done = task.status === "done";
  return (
    <button
      type="button"
      draggable={!task.foreign}
      onDragStart={() => onDragStart({ task })}
      onDragEnd={onDragEnd}
      onClick={() => onEdit({ kind: "task", task })}
      className={`${chipClass} border-dashed border-line-2`}
    >
      {deadline && !done ? (
        <Diamond label="Scadenza" />
      ) : (
        <span aria-hidden className="size-[9px] shrink-0 rounded-full border-[1.3px] border-text-3" />
      )}
      <span className={`min-w-0 break-words ${done ? "text-text-3 line-through" : deadline ? "text-gold" : ""}`}>{task.title}</span>
      <SharedMark item={task} size={16} />
      <AreaDot area={area} />
      {done || deadline ? null : <AttentionMark level={task.attention} />}
      {meta ? <span className="ml-auto shrink-0 text-[11.5px] text-text-3">{meta}</span> : null}
    </button>
  );
}
