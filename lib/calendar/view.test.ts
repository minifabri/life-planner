import { describe, expect, it } from "vitest";
import { weekStart } from "../dates/local";
import type { EventRow, Task, Workout } from "../supabase/types";
import { applyToDayEvents, applyToTasks, applyToWorkouts } from "../sync/ops";
import {
  buildDay,
  canMoveEvent,
  dayHighlights,
  dayMarks,
  freeLabel,
  hourRange,
  layoutBlocks,
  canMoveOccurrence,
  dragPlacement,
  instantAtMinute,
  minutesToTime,
  monthGrid,
  moveEventPatch,
  outsideHours,
  periodTasks,
  slotAt,
  timedBlocks,
  weekDays,
} from "./view";

const TZ = "Europe/Rome";
const TODAY = "2026-10-10"; // sabato
const AT = "2026-10-01T08:00:00.000Z";

function task(over: Partial<Task> & { id: string }): Task {
  return applyToTasks([], { kind: "insert", table: "tasks", row: { title: over.id, ...over } }, AT)[0];
}

function event(over: Partial<EventRow> & { id: string }): EventRow {
  const full = applyToDayEvents({ events: [], exceptions: [] }, { kind: "insert", table: "events", row: { title: over.id, rrule: "FREQ=DAILY", ...over } }, AT, TODAY, TZ).events[0];
  return { ...full, rrule: over.rrule ?? null };
}

describe("settimane e mesi", () => {
  it("la settimana va da lunedì a domenica", () => {
    expect(weekStart("2026-10-10")).toBe("2026-10-05");
    expect(weekDays("2026-10-05")).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11"]);
  });

  it("la griglia del mese copre settimane intere", () => {
    const october = monthGrid("2026-10-10");
    expect(october[0]).toBe("2026-09-28");
    expect(october.at(-1)).toBe("2026-11-01");
    expect(october).toHaveLength(35);
  });

  it("un mese che inizia di lunedì e dura 28 giorni occupa quattro righe; uno lungo ne occupa sei", () => {
    expect(monthGrid("2027-02-01")).toHaveLength(28);
    expect(monthGrid("2026-08-15")).toHaveLength(42);
  });
});

describe("buildDay", () => {
  const tasks = [
    task({ id: "con orario", date: "2026-10-12", time: "09:00:00", duration_min: 60 }),
    task({ id: "senza orario", date: "2026-10-12" }),
    task({ id: "fatta", date: "2026-10-12", status: "done" }),
    task({ id: "altro giorno", date: "2026-10-13" }),
    task({ id: "nel periodo", due_date: "2026-10-12", window_start: "2026-10-01" }),
    task({ id: "scartata", date: "2026-10-12", status: "dismissed" }),
  ];
  const events = [event({ id: "dentista", start_at: "2026-10-12T13:00:00.000Z", end_at: "2026-10-12T14:00:00.000Z" })];

  it("mette nel giorno eventi, attività con e senza orario, e l'ultimo giorno utile di una finestra", () => {
    const view = buildDay(tasks, events, [], "2026-10-12", TODAY, TZ);
    expect(view.occurrences.map((o) => o.event.id)).toEqual(["dentista"]);
    expect(view.timed.map((t) => t.id)).toEqual(["con orario"]);
    expect(view.untimed.map((t) => t.id)).toEqual(["senza orario", "nel periodo", "fatta"]);
  });

  it("il carico somma eventi e attività aperte", () => {
    expect(buildDay(tasks, events, [], "2026-10-12", TODAY, TZ).load).toMatchObject({ minutes: 120, level: "light" });
  });

  it("un giorno vuoto resta vuoto", () => {
    const view = buildDay(tasks, events, [], "2026-10-14", TODAY, TZ);
    expect([view.occurrences.length, view.timed.length, view.untimed.length, view.load.minutes]).toEqual([0, 0, 0, 0]);
  });
});

describe("dayHighlights", () => {
  it("prima ciò che ha un orario, poi le importanti; conta ciò che resta fuori", () => {
    const tasks = [
      task({ id: "normale", date: "2026-10-12" }),
      task({ id: "importante", date: "2026-10-12", attention: "high" }),
      task({ id: "alle 9", date: "2026-10-12", time: "09:00:00" }),
      task({ id: "fatta", date: "2026-10-12", status: "done" }),
    ];
    const events = [event({ id: "alle 15", start_at: "2026-10-12T13:00:00.000Z" })];
    const { items, more } = dayHighlights(buildDay(tasks, events, [], "2026-10-12", TODAY, TZ));
    expect(items.map((i) => i.title)).toEqual(["alle 9", "alle 15", "importante"]);
    expect(more).toBe(2);
  });
});

describe("dayMarks", () => {
  it("conta eventi, attività, scadenze e segnala le cose importanti", () => {
    const tasks = [
      task({ id: "a", date: "2026-10-12" }),
      task({ id: "b", date: "2026-10-12", attention: "high" }),
      task({ id: "scadenza", due_date: "2026-10-12", window_start: "2026-10-01" }),
      task({ id: "fatta", date: "2026-10-12", status: "done" }),
    ];
    const events = [event({ id: "e", start_at: "2026-10-12T13:00:00.000Z" })];
    const view = buildDay(tasks, events, [], "2026-10-12", TODAY, TZ);
    expect(dayMarks(view, tasks)).toEqual({ events: 1, lessons: 0, tasks: 2, deadlines: 1, workouts: 0, birthdays: 0, shipments: 0, important: true });
  });

  it("compleanni e spedizioni stanno a parte e non pesano sulla giornata", () => {
    const events = [
      event({ id: "pacco", title: "📦 Amazon", kind: "shipment", all_day: true, start_date: "2026-10-12" }),
      event({ id: "anna", title: "Anna", kind: "birthday", all_day: true, start_date: "2000-10-12", rrule: "FREQ=YEARLY" }),
      event({ id: "e", start_at: "2026-10-12T13:00:00.000Z", end_at: "2026-10-12T14:00:00.000Z" }),
    ];
    const view = buildDay([], events, [], "2026-10-12", TODAY, TZ);
    expect(view.occurrences.map((o) => o.event.id)).toEqual(["e"]);
    expect(view.quiet.map((o) => o.event.id)).toEqual(["anna", "pacco"]);
    expect(view.load.minutes).toBe(60);
    expect(dayMarks(view, [])).toMatchObject({ events: 1, birthdays: 1, shipments: 1 });
  });

  it("le lezioni di imayoga hanno un segno a parte", () => {
    const events = [event({ id: "e", start_at: "2026-10-12T13:00:00.000Z" }), event({ id: "lezione", start_at: "2026-10-12T16:00:00.000Z", source: "imayoga" })];
    const marks = dayMarks(buildDay([], events, [], "2026-10-12", TODAY, TZ), []);
    expect(marks.events).toBe(1);
    expect(marks.lessons).toBe(1);
  });
});

describe("freeLabel", () => {
  const day = "2026-10-12";
  const label = (tasks: Task[]) => freeLabel(buildDay(tasks, [], [], day, TODAY, TZ));

  it("giornate vuote e leggere si dicono così", () => {
    expect(label([])).toBe("giornata libera");
    expect(label([task({ id: "a", date: day, time: "09:00:00", duration_min: 60 })])).toBe("giornata leggera");
  });

  it("se tutto finisce entro le 18 dice da che ora è libera", () => {
    expect(label([task({ id: "a", date: day, time: "09:00:00", duration_min: 240 }), task({ id: "b", date: day, time: "15:00:00", duration_min: 90 })])).toBe("libera dalle 17");
  });

  it("altrimenti conta le ore che restano", () => {
    expect(label([task({ id: "a", date: day, time: "09:00:00", duration_min: 180 }), task({ id: "b", date: day, time: "19:00:00", duration_min: 60 })])).toBe("4 h libere");
    expect(label([task({ id: "a", date: day, time: "09:00:00", duration_min: 300 }), task({ id: "b", date: day, time: "19:00:00", duration_min: 180 })])).toBe("giornata piena");
  });
});

describe("periodTasks", () => {
  const tasks = [
    task({ id: "entro domenica", due_date: "2026-10-11", window_start: "2026-10-05" }),
    task({ id: "entro fine mese", due_date: "2026-10-31", window_start: "2026-10-01" }),
    task({ id: "scaduta", due_date: "2026-10-08", window_start: "2026-10-01" }),
    task({ id: "con giorno", date: "2026-10-11", due_date: "2026-10-11" }),
    task({ id: "finestra futura", due_date: "2026-11-30", window_start: "2026-11-01" }),
    task({ id: "fatta", due_date: "2026-10-11", status: "done" }),
  ];

  it("mostra le finestre aperte che toccano la settimana, in ordine di scadenza", () => {
    expect(periodTasks(tasks, "2026-10-05", "2026-10-11", TODAY).map((t) => t.id)).toEqual(["entro domenica", "entro fine mese"]);
  });

  it("in una settimana successiva restano solo le finestre ancora aperte", () => {
    expect(periodTasks(tasks, "2026-10-12", "2026-10-18", TODAY).map((t) => t.id)).toEqual(["entro fine mese"]);
  });
});

describe("spostare un evento", () => {
  it("mantiene l'ora locale anche attraverso il cambio dell'ora", () => {
    // 24 ottobre 10:00 a Roma (UTC+2) → 26 ottobre 10:00 a Roma (UTC+1).
    const e = event({ id: "e", start_at: "2026-10-24T08:00:00.000Z", end_at: "2026-10-24T09:30:00.000Z" });
    expect(moveEventPatch(e, "2026-10-24", "2026-10-26")).toEqual({
      start_at: "2026-10-26T09:00:00.000Z",
      end_at: "2026-10-26T10:30:00.000Z",
    });
  });

  it("sposta le date degli eventi di tutto il giorno", () => {
    const e = event({ id: "e", all_day: true, start_date: "2026-10-12", end_date: "2026-10-13" });
    expect(moveEventPatch(e, "2026-10-12", "2026-10-10")).toEqual({ start_date: "2026-10-10", end_date: "2026-10-11" });
  });

  it("sullo stesso giorno non cambia nulla", () => {
    expect(moveEventPatch(event({ id: "e", start_at: AT }), TODAY, TODAY)).toEqual({});
  });

  it("serie ed eventi di altri calendari non si spostano", () => {
    expect(canMoveEvent({ source: "app", rrule: null })).toBe(true);
    expect(canMoveEvent({ source: "app", rrule: "FREQ=WEEKLY" })).toBe(false);
    expect(canMoveEvent({ source: "gcal", rrule: null })).toBe(false);
    expect(canMoveEvent({ source: "icloud", rrule: null })).toBe(false);
    expect(canMoveEvent({ source: "app", rrule: null, foreign: true })).toBe(false);
  });
});

describe("griglia oraria", () => {
  const block = (key: string, start: number, end: number) => ({ key, startMin: start, endMin: end });

  it("i blocchi che non si toccano usano tutta la larghezza", () => {
    const placed = layoutBlocks([block("a", 540, 600), block("b", 600, 660)], 0);
    expect(placed.map((b) => [b.key, b.lane, b.lanes])).toEqual([
      ["a", 0, 1],
      ["b", 0, 1],
    ]);
  });

  it("i blocchi sovrapposti si affiancano", () => {
    const placed = layoutBlocks([block("a", 540, 660), block("b", 600, 720), block("c", 660, 700)], 0);
    expect(placed.map((b) => [b.key, b.lane, b.lanes])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 2],
    ]);
  });

  it("i blocchi sovrapposti ma con inizi distanti si sovrappongono a cascata, così il titolo di ognuno resta leggibile", () => {
    const placed = layoutBlocks([block("lezione", 900, 1020), block("dentista", 960, 990)], 0);
    expect(placed.map((b) => [b.key, b.lane, b.lanes, b.cascade])).toEqual([
      ["lezione", 0, 2, true],
      ["dentista", 1, 2, true],
    ]);
  });

  it("con inizi vicini, o troppe corsie, i blocchi restano affiancati", () => {
    const vicini = layoutBlocks([block("a", 900, 960), block("b", 910, 960)], 0);
    expect(vicini.map((b) => b.cascade)).toEqual([false, false]);
    const molti = layoutBlocks([0, 1, 2, 3, 4].map((i) => block(`b${i}`, 600 + i * 40, 900)), 0);
    expect(molti.every((b) => !b.cascade)).toBe(true);
  });

  it("un blocco senza durata occupa comunque lo spazio minimo", () => {
    const placed = layoutBlocks([block("a", 540, 540), block("b", 560, 620)], 45);
    expect(placed.map((b) => [b.key, b.endMin, b.lane, b.lanes])).toEqual([
      ["a", 585, 0, 2],
      ["b", 620, 1, 2],
    ]);
  });

  it("la griglia ha una finestra fissa e non si allarga agli elementi notturni", () => {
    expect(hourRange()).toEqual({ startHour: 7, endHour: 22 });
    expect(hourRange(6, 23)).toEqual({ startHour: 6, endHour: 23 });
    expect(hourRange(30, 3)).toEqual({ startHour: 12, endHour: 13 });
  });

  it("gli elementi fuori finestra vanno nelle fasce, quelli che sconfinano restano dentro", () => {
    const blocks = [block("notte", 0, 60), block("sconfina", 360, 480), block("giorno", 600, 660), block("tardi", 1320, 1380), block("finisce alle 7", 400, 420)];
    const { before, inside, after } = outsideHours(blocks, 7, 22);
    expect(before.map((b) => b.key)).toEqual(["notte", "finisce alle 7"]);
    expect(inside.map((b) => b.key)).toEqual(["sconfina", "giorno"]);
    expect(after.map((b) => b.key)).toEqual(["tardi"]);
  });

  it("i blocchi di un giorno sono eventi con orario e attività con orario", () => {
    const tasks = [task({ id: "t", date: "2026-10-12", time: "09:30:00", duration_min: 30 }), task({ id: "senza", date: "2026-10-12" })];
    const events = [
      event({ id: "e", start_at: "2026-10-12T13:00:00.000Z", end_at: "2026-10-12T14:00:00.000Z" }),
      event({ id: "tutto il giorno", all_day: true, start_date: "2026-10-12" }),
    ];
    const blocks = timedBlocks(buildDay(tasks, events, [], "2026-10-12", TODAY, TZ));
    expect(blocks.map((b) => [b.key.split(":")[0], b.startMin, b.endMin])).toEqual([
      ["e", 900, 960],
      ["t", 570, 600],
    ]);
  });
});

function workout(over: Partial<Workout> & { id: string; date: string }): Workout {
  return applyToWorkouts([], { kind: "insert", table: "workouts", row: { activity: over.id, ...over } }, AT, "2026-01-01", "2026-12-31")[0];
}

describe("allenamenti nel calendario", () => {
  const workouts = [
    workout({ id: "corsa", date: "2026-10-12", time: "18:00:00", duration_min: 45 }),
    workout({ id: "stretching", date: "2026-10-12" }),
    workout({ id: "forza", date: "2026-10-12", status: "done", duration_min: 60 }),
    workout({ id: "altro giorno", date: "2026-10-13", duration_min: 30 }),
  ];
  const view = buildDay([], [], [], "2026-10-12", TODAY, TZ, workouts);

  it("un giorno raccoglie i suoi allenamenti, prima quelli con orario", () => {
    expect(view.workouts.map((w) => w.id)).toEqual(["corsa", "stretching", "forza"]);
  });

  it("nel carico del giorno contano solo quelli ancora in programma", () => {
    expect(view.load.minutes).toBe(45);
    // Uno pianificato in un giorno passato è saltato: non occupa più tempo.
    const past = buildDay([], [], [], "2026-10-08", TODAY, TZ, [workout({ id: "saltato", date: "2026-10-08", duration_min: 40 })]);
    expect(past.load.minutes).toBe(0);
  });

  it("compaiono tra gli elementi principali e nei segni del mese", () => {
    expect(dayHighlights(view, 5).items.map((i) => [i.title, i.kind, i.time, i.done])).toEqual([
      ["corsa", "workout", "18:00", false],
      ["stretching", "workout", null, false],
      ["forza", "workout", null, true],
    ]);
    expect(dayMarks(view, []).workouts).toBe(3);
  });

  it("quelli con orario diventano blocchi della griglia", () => {
    expect(timedBlocks(view).map((b) => [b.key, b.startMin, b.endMin])).toEqual([["corsa", 1080, 1125]]);
  });
});

describe("slotAt", () => {
  it("arrotonda alla mezz'ora e dura un'ora", () => {
    expect(slotAt(0, 8)).toEqual({ start: "08:00", end: "09:00" });
    expect(slotAt(29, 8)).toEqual({ start: "08:00", end: "09:00" });
    expect(slotAt(95, 8)).toEqual({ start: "09:30", end: "10:30" });
  });

  it("resta dentro la giornata", () => {
    expect(slotAt(-600, 8)).toEqual({ start: "00:00", end: "01:00" });
    expect(slotAt(16 * 60, 8)).toEqual({ start: "23:30", end: "23:59" });
  });
});

describe("trascinamento nella griglia", () => {
  const origin = { day: "2026-12-03", startMin: 600, endMin: 660 };

  it("spostare mantiene la durata e arrotonda al quarto d'ora", () => {
    expect(dragPlacement(origin, "move", { day: "2026-12-03", min: 7 * 60 + 40 }, 20)).toEqual({ day: "2026-12-03", startMin: 7 * 60 + 15, endMin: 7 * 60 + 15 + 60 });
  });

  it("si può cambiare giorno e il blocco resta dentro la giornata", () => {
    expect(dragPlacement(origin, "move", { day: "2026-12-05", min: 23 * 60 + 50 }, 0)).toEqual({ day: "2026-12-05", startMin: 23 * 60, endMin: 24 * 60 });
    expect(dragPlacement(origin, "move", { day: "2026-12-04", min: -30 }, 0)).toMatchObject({ day: "2026-12-04", startMin: 0, endMin: 60 });
  });

  it("un blocco senza durata resta senza durata", () => {
    expect(dragPlacement({ day: "2026-12-03", startMin: 600, endMin: 600 }, "move", { day: "2026-12-03", min: 735 }, 0)).toEqual({ day: "2026-12-03", startMin: 735, endMin: 735 });
  });

  it("ridimensionare muove solo la fine, almeno un passo dopo l'inizio, nello stesso giorno", () => {
    expect(dragPlacement(origin, "resize", { day: "2026-12-04", min: 11 * 60 + 40 })).toEqual({ day: "2026-12-03", startMin: 600, endMin: 11 * 60 + 45 });
    expect(dragPlacement(origin, "resize", { day: "2026-12-03", min: 300 })).toEqual({ day: "2026-12-03", startMin: 600, endMin: 615 });
    expect(dragPlacement(origin, "resize", { day: "2026-12-03", min: 5000 }).endMin).toBe(24 * 60);
  });

  it("ridimensionando si parte dalla fine vera, anche se il blocco è disegnato più alto", () => {
    // Un blocco di 30 minuti (10:00–10:30) è disegnato come se ne durasse 50: lo si afferra a 10:50.
    const short = { day: "2026-12-03", startMin: 600, endMin: 630 };
    expect(dragPlacement(short, "resize", { day: "2026-12-03", min: 650 }, 20)).toEqual({ day: "2026-12-03", startMin: 600, endMin: 630 });
    expect(dragPlacement(short, "resize", { day: "2026-12-03", min: 710 }, 20)).toEqual({ day: "2026-12-03", startMin: 600, endMin: 690 });
  });

  it("minuti e istanti", () => {
    expect(minutesToTime(0)).toBe("00:00");
    expect(minutesToTime(24 * 60)).toBe("24:00");
    expect(instantAtMinute("2026-12-03", 9 * 60 + 30, "Europe/Rome").toISOString()).toBe("2026-12-03T08:30:00.000Z");
    expect(instantAtMinute("2026-12-03", 24 * 60, "Europe/Rome").toISOString()).toBe("2026-12-03T23:00:00.000Z");
  });
});

describe("spostare una sola occorrenza di una serie dell'app", () => {
  const serie = { source: "app", rrule: "FREQ=WEEKLY", foreign: undefined, all_day: false, start_at: "2026-12-07T09:00:00Z", is_private: false } as const;
  it("vale per le serie proprie con orario", () => {
    expect(canMoveOccurrence(serie)).toBe(true);
  });
  it("non per eventi singoli, di tutto il giorno, riservati, condivisi o di altri calendari", () => {
    expect(canMoveOccurrence({ ...serie, rrule: null })).toBe(false);
    expect(canMoveOccurrence({ ...serie, all_day: true })).toBe(false);
    expect(canMoveOccurrence({ ...serie, is_private: true })).toBe(false);
    expect(canMoveOccurrence({ ...serie, foreign: true })).toBe(false);
    expect(canMoveOccurrence({ ...serie, source: "gcal" })).toBe(false);
  });
});
