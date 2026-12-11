import { describe, expect, it } from "vitest";
import type { EventRow } from "../supabase/types";
import { canConvertEventToTask, canConvertExternalToTask, planEventToTask, planExternalToTask } from "./to-task";

const NOW = new Date("2026-12-11T09:00:00Z");

function event(over: Partial<EventRow>): EventRow {
  return {
    id: "e",
    title: "Dentista",
    notes: null,
    location: null,
    start_at: null,
    end_at: null,
    all_day: false,
    start_date: null,
    end_date: null,
    tz: "Europe/Rome",
    rrule: null,
    area_id: null,
    attention: "low",
    source: "app",
    kind: "event",
    gcal_calendar_id: null,
    gcal_event_id: null,
    gcal_etag: null,
    icloud_calendar_id: null,
    icloud_href: null,
    icloud_etag: null,
    lesson: null,
    is_private: false,
    deleted_at: null,
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T08:00:00Z",
    ...over,
  };
}

function single(e: EventRow) {
  const start = e.start_at ? new Date(e.start_at) : null;
  return { event: e, start, end: e.end_at ? new Date(e.end_at) : null, originalStart: start ?? new Date(`${e.start_date}T00:00:00+01:00`) };
}

describe("canConvertEventToTask", () => {
  it("solo eventi dell'app, non compleanni", () => {
    expect(canConvertEventToTask(event({}))).toBe(true);
    expect(canConvertEventToTask(event({ source: "gcal" }))).toBe(false);
    expect(canConvertEventToTask(event({ source: "icloud" }))).toBe(false);
    expect(canConvertEventToTask(event({ kind: "birthday", rrule: "FREQ=YEARLY" }))).toBe(false);
  });

  it("una serie solo con una regola nota e non riservata", () => {
    expect(canConvertEventToTask(event({ rrule: "FREQ=WEEKLY;BYDAY=MO" }))).toBe(true);
    expect(canConvertEventToTask(event({ rrule: "FREQ=WEEKLY;BYDAY=MO", is_private: true }))).toBe(false);
    expect(canConvertEventToTask(event({ rrule: "FREQ=YEARLY;BYMONTH=3" }))).toBe(false);
    expect(canConvertEventToTask(event({ is_private: true }))).toBe(true);
  });
});

describe("planEventToTask", () => {
  it("un evento con orario: stesso giorno, ora e durata; l'evento si elimina", () => {
    const e = event({ start_at: "2026-12-15T09:30:00Z", end_at: "2026-12-15T10:15:00Z", notes: "Portare referti", location: "Via Roma 1", area_id: "a", attention: "high" });
    const plan = planEventToTask(single(e), false, NOW);
    expect(plan.task).toEqual({
      title: "Dentista",
      notes: "Portare referti\nVia Roma 1",
      date: "2026-12-15",
      time: "10:30",
      duration_min: 45,
      due_date: null,
      window_start: null,
      attention: "high",
      area_id: "a",
      remind: false,
      is_private: false,
    });
    expect(plan.repeat).toEqual({ kind: "none" });
    expect(plan.eventPatch).toEqual({ deleted_at: NOW.toISOString() });
  });

  it("come promemoria porta la notifica", () => {
    const e = event({ start_at: "2026-12-15T09:30:00Z" });
    expect(planEventToTask(single(e), true, NOW).task).toMatchObject({ remind: true, time: "10:30", duration_min: null });
  });

  it("tutto il giorno: niente ora", () => {
    const e = event({ all_day: true, start_date: "2026-12-20" });
    expect(planEventToTask(single(e), true, NOW).task).toMatchObject({ date: "2026-12-20", time: null, duration_min: null });
  });

  it("riservato resta riservato", () => {
    const e = event({ start_at: "2026-12-15T09:30:00Z", is_private: true });
    expect(planEventToTask(single(e), false, NOW).task.is_private).toBe(true);
  });

  it("un evento spostato prende l'orario nuovo", () => {
    const e = event({ start_at: "2026-12-15T09:30:00Z", end_at: "2026-12-15T10:30:00Z" });
    const occ = { event: e, start: new Date("2026-12-16T16:00:00Z"), end: new Date("2026-12-16T16:30:00Z"), originalStart: new Date(e.start_at!) };
    expect(planEventToTask(occ, false, NOW).task).toMatchObject({ date: "2026-12-16", time: "17:00", duration_min: 30 });
  });

  it("una serie dal primo giorno: attività ricorrente con la stessa regola, l'evento si elimina", () => {
    const e = event({ start_at: "2026-12-07T17:00:00Z", end_at: "2026-12-07T18:00:00Z", rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20270301T235959Z" });
    const plan = planEventToTask(single(e), false, NOW);
    expect(plan.task).toMatchObject({ date: "2026-12-07", time: "18:00", duration_min: 60 });
    expect(plan.repeat).toEqual({ kind: "fixed", rrule: "FREQ=WEEKLY;BYDAY=MO", until: "2027-03-01" });
    expect(plan.eventPatch).toEqual({ deleted_at: NOW.toISOString() });
  });

  it("una serie da un giorno dopo il primo: l'evento finisce il giorno prima", () => {
    const e = event({ start_at: "2026-12-07T17:00:00Z", end_at: "2026-12-07T18:00:00Z", rrule: "FREQ=WEEKLY;BYDAY=MO" });
    const original = new Date("2026-12-14T17:00:00Z");
    // L'occorrenza è stata spostata al martedì: la ripetizione resta sul lunedì.
    const occ = { event: e, start: new Date("2026-12-15T17:00:00Z"), end: new Date("2026-12-15T18:00:00Z"), originalStart: original };
    const plan = planEventToTask(occ, true, NOW);
    expect(plan.task).toMatchObject({ date: "2026-12-14", time: "18:00", remind: true });
    expect(plan.repeat).toEqual({ kind: "fixed", rrule: "FREQ=WEEKLY;BYDAY=MO", until: null });
    expect(plan.eventPatch).toEqual({ rrule: "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261213T235959Z" });
  });

  it("una serie di tutto il giorno", () => {
    const e = event({ all_day: true, start_date: "2026-12-01", rrule: "FREQ=MONTHLY" });
    const occ = { event: e, start: null, end: null, originalStart: new Date("2026-12-31T23:00:00Z") };
    const plan = planEventToTask(occ, false, NOW);
    expect(plan.task).toMatchObject({ date: "2027-01-01", time: null });
    expect(plan.eventPatch).toEqual({ rrule: "FREQ=MONTHLY;UNTIL=20261231T235959Z" });
  });
});

describe("eventi di Google e dell'iPhone", () => {
  it("si trasformano se non sono condivisi; una serie solo dalla sua occorrenza", () => {
    expect(canConvertExternalToTask(event({ source: "gcal" }), false)).toBe(true);
    expect(canConvertExternalToTask(event({ source: "icloud", rrule: "FREQ=WEEKLY" }), true)).toBe(true);
    expect(canConvertExternalToTask(event({ source: "icloud", rrule: "FREQ=WEEKLY" }), false)).toBe(false);
    expect(canConvertExternalToTask(event({ source: "gcal", foreign: true }), false)).toBe(false);
    expect(canConvertExternalToTask(event({ source: "app" }), false)).toBe(false);
    expect(canConvertExternalToTask(event({ source: "imayoga" }), false)).toBe(false);
  });

  it("di una serie diventa un'attività singola, dove si vede l'occorrenza", () => {
    const e = event({ source: "gcal", start_at: "2026-12-07T17:00:00Z", end_at: "2026-12-07T18:00:00Z", rrule: "FREQ=WEEKLY;BYDAY=MO" });
    const occ = { event: e, start: new Date("2026-12-15T17:00:00Z"), end: new Date("2026-12-15T17:30:00Z"), originalStart: new Date("2026-12-14T17:00:00Z") };
    const plan = planExternalToTask(occ, true, NOW);
    expect(plan.task).toMatchObject({ date: "2026-12-15", time: "18:00", duration_min: 30, remind: true });
    expect(plan.repeat).toEqual({ kind: "none" });
  });
});
