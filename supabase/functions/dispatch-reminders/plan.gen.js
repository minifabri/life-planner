// File generato da scripts/build-functions.mjs a partire da lib/reminders/plan.ts. Non modificare a mano.

// lib/dates/local.ts
import { TZDate as TZDate2 } from "npm:@date-fns/tz@1.5.0";

// lib/dates/today.ts
import { TZDate } from "npm:@date-fns/tz@1.5.0";
import { format, getISOWeek } from "npm:date-fns@4.4.0";
import { it } from "npm:date-fns@4.4.0/locale";
var DEFAULT_TZ = "Europe/Rome";
function localDateString(now = /* @__PURE__ */ new Date(), tz = DEFAULT_TZ) {
  return format(new TZDate(now, tz), "yyyy-MM-dd");
}

// lib/dates/local.ts
var DAY_MS = 864e5;
function toUtc(d) {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
}
function fromUtc(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
function addDays(d, n) {
  return fromUtc(toUtc(d) + n * DAY_MS);
}
function diffDays(a, b) {
  return Math.round((toUtc(a) - toUtc(b)) / DAY_MS);
}
function isoWeekday(d) {
  return new Date(toUtc(d)).getUTCDay() || 7;
}
function endOfMonth(d) {
  const [y, m] = d.split("-").map(Number);
  return fromUtc(Date.UTC(y, m, 0));
}
function fmt(d, options) {
  return new Intl.DateTimeFormat("it-IT", { ...options, timeZone: "UTC" }).format(toUtc(d));
}
function weekdayName(d) {
  return fmt(d, { weekday: "long" });
}
function shortDate(d) {
  return fmt(d, { day: "numeric", month: "short" }).replace(".", "");
}
function relativeDay(d, today) {
  const delta = diffDays(d, today);
  if (delta === 0) return "oggi";
  if (delta === 1) return "domani";
  if (delta === -1) return "ieri";
  if (delta > 1 && delta < 7) return weekdayName(d);
  return shortDate(d);
}
function dueLabel(due, today) {
  const delta = diffDays(due, today);
  if (delta === 0) return "entro oggi";
  if (delta === 1) return "entro domani";
  if (delta > 1 && delta < 7) return `entro ${weekdayName(due)}`;
  if (delta >= 7 && due === endOfMonth(today)) return "entro fine mese";
  return `entro il ${shortDate(due)}`;
}
function startOfLocalDay(d, tz = DEFAULT_TZ) {
  return atLocalTime(d, "00:00", tz);
}
function atLocalTime(d, time, tz = DEFAULT_TZ) {
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(new TZDate2(y, m - 1, day, hh, mm, 0, tz).getTime());
}
function localTimeString(instant, tz = DEFAULT_TZ) {
  const d = new TZDate2(instant.getTime(), tz);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function trimTime(time) {
  return time.slice(0, 5);
}

// cjs-shim:rrule
import pkg from "npm:rrule@2.8.1";
var RRule = pkg.RRule;

// lib/recurrence/expand.ts
function utc(d) {
  return /* @__PURE__ */ new Date(`${d}T00:00:00Z`);
}
function occurrenceDates(rrule, start, from, to) {
  if (to < from || to < start) return [];
  const options = RRule.parseString(rrule.replace(/^RRULE:/i, ""));
  const rule = new RRule({ ...options, dtstart: utc(start) });
  return rule.between(utc(from), utc(to), true).map((d) => d.toISOString().slice(0, 10));
}

// lib/events/day.ts
function eventsForDay(events, exceptions, day, tz = DEFAULT_TZ) {
  const dayStart = startOfLocalDay(day, tz);
  const dayEnd = startOfLocalDay(addDays(day, 1), tz);
  const byEvent = /* @__PURE__ */ new Map();
  for (const ex of exceptions) {
    const map = byEvent.get(ex.event_id) ?? /* @__PURE__ */ new Map();
    map.set(new Date(ex.original_start).getTime(), ex);
    byEvent.set(ex.event_id, map);
  }
  const out = [];
  for (const event of events) {
    if (event.deleted_at) continue;
    const exMap = byEvent.get(event.id);
    if (event.all_day) {
      if (!event.start_date) continue;
      const span = event.end_date && event.end_date > event.start_date ? event.end_date : event.start_date;
      const starts2 = event.rrule ? occurrenceDates(event.rrule, event.start_date, day, day) : event.start_date <= day && day <= span ? [event.start_date] : [];
      for (const d of starts2) {
        const originalStart = startOfLocalDay(d, event.tz);
        if (exMap?.get(originalStart.getTime())?.cancelled) continue;
        out.push({
          key: `${event.id}:${d}`,
          event,
          allDay: true,
          start: null,
          end: null,
          originalStart,
          startTime: null,
          endTime: null,
          durationMin: null
        });
      }
      continue;
    }
    if (!event.start_at) continue;
    const firstStart = new Date(event.start_at);
    const durationMs = event.end_at ? Math.max(0, new Date(event.end_at).getTime() - firstStart.getTime()) : 0;
    let starts;
    if (event.rrule) {
      const startDate = localDateString(firstStart, event.tz);
      const wallTime = localTimeString(firstStart, event.tz);
      starts = occurrenceDates(event.rrule, startDate, addDays(day, -1), addDays(day, 1)).map(
        (d) => atLocalTime(d, wallTime, event.tz)
      );
      if (exMap) {
        for (const ex of exMap.values()) {
          if (ex.cancelled || !ex.new_start_at) continue;
          const original = new Date(ex.original_start);
          if (!starts.some((s) => s.getTime() === original.getTime())) starts.push(original);
        }
      }
    } else {
      starts = [firstStart];
    }
    for (const originalStart of starts) {
      const ex = exMap?.get(originalStart.getTime());
      if (ex?.cancelled) continue;
      const start = ex?.new_start_at ? new Date(ex.new_start_at) : originalStart;
      const end = ex?.new_end_at ? new Date(ex.new_end_at) : new Date(start.getTime() + durationMs);
      const overlaps = start < dayEnd && (end > dayStart || start >= dayStart);
      if (!overlaps) continue;
      out.push({
        key: `${event.id}:${originalStart.toISOString()}`,
        event,
        allDay: false,
        start,
        end,
        originalStart,
        startTime: start >= dayStart ? localTimeString(start, tz) : "00:00",
        endTime: event.end_at || ex?.new_end_at ? localTimeString(end, tz) : null,
        durationMin: durationMs ? Math.round((Math.min(end.getTime(), dayEnd.getTime()) - Math.max(start.getTime(), dayStart.getTime())) / 6e4) : null,
        exceptionId: ex?.new_start_at ? ex.id : null
      });
    }
  }
  return out.sort(
    (a, b) => Number(b.allDay) - Number(a.allDay) || (a.startTime ?? "").localeCompare(b.startTime ?? "")
  );
}

// lib/events/overrides.ts
function canOverride(event) {
  return (event.source === "gcal" || event.source === "icloud") && !event.foreign;
}
function canOverrideTime(event) {
  return !event.rrule && !event.all_day && !!event.start_at;
}
function sourceEtag(event) {
  return event.gcal_etag ?? event.icloud_etag ?? null;
}
function fieldsOf(event) {
  return {
    title: event.title,
    notes: event.notes,
    location: event.location,
    start_at: event.start_at,
    end_at: event.end_at,
    area_id: event.area_id,
    attention: event.attention
  };
}
function applyOverrides(events, overrides) {
  if (overrides.length === 0) return events;
  const byEvent = new Map(overrides.map((o) => [o.event_id, o]));
  const visible = events.filter((event) => !(byEvent.get(event.id)?.hidden && canOverride(event)));
  return visible.map((event) => {
    const o = byEvent.get(event.id);
    if (!o || !canOverride(event) || o.changed.length === 0) return event;
    const has = (f) => o.changed.includes(f);
    const withTime = has("time") && canOverrideTime(event) && !!o.start_at;
    const etag = sourceEtag(event);
    const applied = {
      changed: o.changed.filter((f) => f !== "time" || withTime),
      original: fieldsOf(event),
      stale: !!o.base_etag && !!etag && o.base_etag !== etag
    };
    return {
      ...event,
      title: has("title") && o.title ? o.title : event.title,
      notes: has("notes") ? o.notes || null : event.notes,
      location: has("location") ? o.location || null : event.location,
      start_at: withTime ? o.start_at : event.start_at,
      end_at: withTime ? o.end_at : event.end_at,
      area_id: has("area") ? o.area_id : event.area_id,
      attention: has("attention") && o.attention ? o.attention : event.attention,
      override: applied,
      // L'ultima modifica è la più recente tra l'evento e la modifica locale.
      updated_at: o.updated_at && o.updated_at > event.updated_at ? o.updated_at : event.updated_at
    };
  });
}
function overrideIdsMovedInto(overrides, have, from, until) {
  const [start, end] = [new Date(from).getTime(), new Date(until).getTime()];
  return overrides.filter((o) => {
    if (o.hidden || have.has(o.event_id) || !o.changed.includes("time") || !o.start_at) return false;
    const at = new Date(o.start_at).getTime();
    return at >= start && at < end;
  }).map((o) => o.event_id);
}
var sameInstant = (a, b) => new Date(a).getTime() === new Date(b).getTime();
function mergeOccurrenceOverrides(exceptions, overrides) {
  if (overrides.length === 0) return exceptions;
  const rest = exceptions.filter((ex) => !overrides.some((o) => o.event_id === ex.event_id && sameInstant(o.original_start, ex.original_start)));
  return [
    ...rest,
    ...overrides.map((o) => ({
      id: `occ:${o.id}`,
      event_id: o.event_id,
      original_start: o.original_start,
      // Un'occorrenza trasformata in attività o promemoria non si vede più (D84).
      cancelled: !!o.hidden,
      new_start_at: o.hidden ? null : o.new_start_at,
      new_end_at: o.new_end_at
    }))
  ];
}
function touchedByOccurrences(events, overrides) {
  if (overrides.length === 0) return events;
  const latest = /* @__PURE__ */ new Map();
  for (const o of overrides) {
    if (o.updated_at && o.updated_at > (latest.get(o.event_id) ?? "")) latest.set(o.event_id, o.updated_at);
  }
  return events.map((e) => {
    const at = latest.get(e.id);
    return at && at > e.updated_at ? { ...e, updated_at: at } : e;
  });
}

// lib/private/items.ts
var PRIVATE_TASK_TITLE = "Attivit\xE0 riservata";
var PRIVATE_EVENT_TITLE = "Evento riservato";
function neutralized(item, title) {
  if (!item.is_private) return item;
  return { ...item, title, ..."notes" in item ? { notes: null } : {}, ..."location" in item ? { location: null } : {} };
}

// lib/tasks/classify.ts
function windowStartOf(task, tz = DEFAULT_TZ) {
  return task.window_start ?? localDateString(new Date(task.created_at), tz);
}
function promotionLead(windowStart, due) {
  return diffDays(due, windowStart) <= 7 ? 1 : 3;
}
function isPromoted(task, today, tz = DEFAULT_TZ) {
  if (task.date || !task.due_date || task.due_date < today) return false;
  const lead = promotionLead(windowStartOf(task, tz), task.due_date);
  return today >= addDays(task.due_date, -lead);
}
function classifyTask(task, day, today, tz = DEFAULT_TZ) {
  if (task.deleted_at || task.status === "dismissed") return null;
  if (task.status === "done") {
    if (task.date === day) return task.time ? "agenda" : "todo";
    if (task.completed_at && localDateString(new Date(task.completed_at), tz) === day) return "todo";
    return null;
  }
  if (task.date) {
    if (task.date === day) return task.time ? "agenda" : "todo";
    if (task.date < today && day === today) return "overdue";
    return null;
  }
  if (task.due_date) {
    if (task.due_date < today) return day === today ? "overdue" : null;
    if (day === today) return isPromoted(task, today, tz) ? "todo" : "window";
    return day > today && day === task.due_date ? "todo" : null;
  }
  return null;
}
function overdueSince(task) {
  return task.original_date ?? task.date ?? task.due_date;
}
var ATTENTION_ORDER = { high: 0, medium: 1, low: 2 };
function groupTasks(tasks, day, today, tz = DEFAULT_TZ) {
  const out = { overdue: [], agenda: [], todo: [], window: [] };
  for (const t of tasks) {
    const section = classifyTask(t, day, today, tz);
    if (section) out[section].push(t);
  }
  out.overdue.sort((a, b) => (overdueSince(a) ?? "").localeCompare(overdueSince(b) ?? ""));
  out.agenda.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  out.todo.sort(
    (a, b) => Number(a.status === "done") - Number(b.status === "done") || ATTENTION_ORDER[a.attention] - ATTENTION_ORDER[b.attention] || a.created_at.localeCompare(b.created_at)
  );
  out.window.sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));
  return out;
}

// lib/medicines/schedule.ts
var SLOTS = ["morning", "evening"];
function slotTimes(p) {
  return { morning: trimTime(p?.medicine_morning_time ?? "08:00"), evening: trimTime(p?.medicine_evening_time ?? "21:00") };
}
function isDueOn(m, day) {
  if (day < m.start_date || m.end_date && day > m.end_date) return false;
  if (m.schedule === "weekdays") return m.weekdays.includes(isoWeekday(day));
  if (m.schedule === "cycle") {
    const on = m.cycle_on ?? 1;
    const off = m.cycle_off ?? 0;
    const period = Math.floor(diffDays(day, m.start_date) / (m.cycle_unit === "day" ? 1 : 7));
    return period % (on + off) < on;
  }
  return true;
}
function dueIn(medicines, day, slot) {
  return medicines.filter((m) => m[slot] && isDueOn(m, day)).map((medicine) => ({ medicine, day, slot }));
}
var doseKey = (medicineId, day, slot) => `${medicineId}:${day}:${slot}`;
function doseIndex(doses) {
  return new Map(doses.map((d) => [doseKey(d.medicine_id, d.day, d.slot), d]));
}

// lib/medicines/reminders.ts
var MEDICINE_BODY = "Tocca per segnare cosa hai preso.";
var SLOT_TITLE = { morning: "Promemoria del mattino", evening: "Promemoria della sera" };
function planMedicineReminders(input) {
  const { times, tz, from, to, shift } = input;
  const medicines = input.medicines;
  const index = doseIndex(input.doses);
  const out = [];
  const inWindow = (at) => at > from && at <= to;
  for (let day = input.firstDay; day <= input.lastDay; day = addDays(day, 1)) {
    for (const slot of SLOTS) {
      const planned = atLocalTime(day, times[slot], tz);
      const fireAt = shift(planned);
      if (!inWindow(fireAt)) continue;
      const open = dueIn(medicines, day, slot).filter(
        (d) => new Date(d.medicine.created_at) <= planned && !index.has(doseKey(d.medicine.id, d.day, d.slot))
      );
      if (open.length) out.push({ key: `med:${slot}:${day}`, fireAt, title: SLOT_TITLE[slot], body: MEDICINE_BODY });
    }
  }
  const taken = new Set(out.map((r) => r.fireAt.getTime()));
  for (const d of input.doses) {
    if (d.status !== "snoozed" || !d.remind_at) continue;
    const planned = new Date(d.remind_at);
    if (new Date(d.updated_at) > planned) continue;
    const fireAt = shift(planned);
    if (!inWindow(fireAt) || taken.has(fireAt.getTime())) continue;
    taken.add(fireAt.getTime());
    out.push({ key: `med:snooze:${planned.toISOString()}`, fireAt, title: "Promemoria", body: MEDICINE_BODY });
  }
  return out;
}

// lib/today/overview.ts
var DEFAULT_EVENING_TIME = "20:30";
function overviewMode(nowTime, eveningTime = DEFAULT_EVENING_TIME) {
  return nowTime >= eveningTime.slice(0, 5) ? "evening" : "morning";
}
function greeting(nowTime, eveningTime = DEFAULT_EVENING_TIME) {
  if (overviewMode(nowTime, eveningTime) === "evening") return "Buonasera";
  return nowTime < "13:00" ? "Buongiorno" : "Buon pomeriggio";
}
function salute(word, name) {
  const n = name?.trim();
  return n ? `${word}, ${n}.` : `${word}.`;
}
var count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function nextDeadline(tasks, today) {
  const last = addDays(today, 6);
  const rank = { high: 0, medium: 1, low: 2 };
  const upcoming = tasks.filter((t) => t.status === "open" && !t.deleted_at && !t.date && t.due_date && t.due_date > today && t.due_date <= last).sort((a, b) => a.due_date.localeCompare(b.due_date) || rank[a.attention] - rank[b.attention]);
  return upcoming[0] ?? null;
}
function morningOverview(input) {
  const { events, openTasks, overdue, today } = input;
  const parts = [
    events ? count(events, "appuntamento", "appuntamenti") : null,
    openTasks.length ? `${openTasks.length} attivit\xE0` : null
  ].filter(Boolean);
  let day = parts.length ? `Oggi ${parts.join(" e ")}` : "Oggi niente in programma";
  const dueToday = openTasks.filter((t) => t.due_date === today).length;
  if (dueToday) day += dueToday === 1 ? "; una scade oggi" : `; ${dueToday} scadono oggi`;
  const extra = [
    parts.length && input.loadLabel ? input.loadLabel : null,
    overdue ? count(overdue, "rimasta indietro", "rimaste indietro") : null
  ].filter(Boolean);
  const tail = extra.length ? ` ${extra[0]}${extra.slice(1).map((e) => `, ${e}`).join("")}.` : "";
  const next = nextDeadline(input.allTasks, today);
  const when = next ? relativeDay(next.due_date, today) : "";
  return {
    text: `${salute(greeting(input.nowTime, input.eveningTime), input.name)} ${day}.${tail}`,
    note: next ? `${when.charAt(0).toUpperCase()}${when.slice(1)} scade \xAB${next.title}\xBB.` : null
  };
}
function eveningHeading(name, open) {
  const rest = open === 0 ? "Tutto fatto per oggi." : open === 1 ? "Resta un'attivit\xE0 aperta." : `Restano ${open} attivit\xE0 aperte.`;
  return `${salute("Buonasera", name)} ${rest}`;
}

// lib/sharing/friends.ts
var collator = new Intl.Collator("it", { sensitivity: "base" });
function displayName(c) {
  return c.name?.trim() || c.email;
}
function planFriendReminders(input, from, to, shift) {
  const out = [];
  const add = (r, at) => {
    const fireAt = shift(new Date(at));
    if (fireAt > from && fireAt <= to) out.push({ ...r, fireAt });
  };
  for (const r of input.incoming) {
    add(
      { key: `friend:${r.id}`, targetId: r.id, title: "Richiesta di amicizia", body: `${displayName(r)} vuole aggiungerti agli amici`, url: "/today" },
      r.at
    );
  }
  for (const r of input.accepted) {
    add(
      { key: `friend-ok:${r.id}`, targetId: r.id, title: "Nuovo amico", body: `${displayName(r)} ha accettato la tua richiesta`, url: "/settings#amici" },
      r.at
    );
  }
  return out;
}

// lib/movies/cinema.ts
var WARN_DAYS = 3;
var CINEMA_NOTIFY_TIME = "09:00";
function planCinemaReminders(movies, from, to, tz, shift) {
  const out = [];
  const add = (r, day) => {
    const fireAt = shift(atLocalTime(day, CINEMA_NOTIFY_TIME, tz));
    if (fireAt > from && fireAt <= to)
      out.push({ ...r, fireAt, url: "/lists/movies" });
  };
  for (const m of movies) {
    if (!m.cinema || m.status !== "to_watch") continue;
    if (m.release_date)
      add(
        {
          key: `movie:${m.id}:release:${m.release_date}`,
          targetId: m.id,
          title: m.title,
          body: "Esce oggi in sala"
        },
        m.release_date
      );
    if (m.cinema_until) {
      add(
        {
          key: `movie:${m.id}:until:${m.cinema_until}`,
          targetId: m.id,
          title: m.title,
          body: `Al cinema ancora per ${WARN_DAYS} giorni, fino al ${shortDate(m.cinema_until)}`
        },
        addDays(m.cinema_until, -WARN_DAYS)
      );
    }
  }
  return out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}

// lib/sharing/shares.ts
function shareWhen(s, today, tz) {
  if (s.task_date) return s.task_time ? `${relativeDay(s.task_date, today)} alle ${shortTime(trimTime(s.task_time))}` : relativeDay(s.task_date, today);
  if (s.due_date) return dueLabel(s.due_date, today);
  if (s.all_day && s.start_date) return `${relativeDay(s.start_date, today)}, tutto il giorno`;
  if (!s.start_at) return "";
  const start = new Date(s.start_at);
  const day = localDateString(start, tz);
  const time = shortTime(localTimeString(start, tz));
  const evening = Number(localTimeString(start, tz).slice(0, 2)) >= 18;
  const when = day === today && evening ? "stasera" : relativeDay(day, today);
  return `${when} alle ${time}`;
}
function shareSummary(s, today, tz) {
  const when = shareWhen(s, today, tz);
  return when ? `${s.title}, ${when}` : s.title;
}
function shortTime(hhmm) {
  return hhmm.replace(/^0(\d)/, "$1").replace(/:00$/, "");
}
function planShareReminders(input, from, to, tz, shift) {
  const out = [];
  const add = (r, at, body) => {
    const fireAt = shift(new Date(at));
    if (fireAt > from && fireAt <= to) out.push({ ...r, fireAt, body: body(localDateString(fireAt, tz)) });
  };
  for (const s of input.incoming) {
    add(
      { key: `share:${s.id}`, targetId: s.id, title: `${displayName(s)} vuole condividere con te`, url: "/today" },
      s.at,
      (today) => shareSummary(s, today, tz)
    );
  }
  for (const s of input.accepted) {
    add({ key: `share-ok:${s.id}`, targetId: s.id, title: "Condivisione accettata", url: "/today" }, s.at, () => `${displayName(s)} ha accettato: ${s.title}`);
  }
  return out;
}

// lib/reminders/plan.ts
function inQuietHours(time, start, end) {
  const [t, s, e] = [trimTime(time), trimTime(start), trimTime(end)];
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}
function afterQuietHours(instant, settings) {
  const { timezone: tz, quiet_start, quiet_end } = settings;
  const time = localTimeString(instant, tz);
  if (!inQuietHours(time, quiet_start, quiet_end)) return instant;
  const day = localDateString(instant, tz);
  const end = trimTime(quiet_end);
  return atLocalTime(time >= end ? addDays(day, 1) : day, end, tz);
}
function sentence(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
function enabled(attention, s) {
  return attention === "high" ? s.notify_high : attention === "medium" ? s.notify_medium : false;
}
function planReminders(input, from, to) {
  const { settings: s } = input;
  const occurrenceOverrides = input.occurrenceOverrides ?? [];
  const exceptions = mergeOccurrenceOverrides(input.exceptions, occurrenceOverrides);
  const tasks = input.tasks.map((t) => neutralized(t, PRIVATE_TASK_TITLE));
  const events = touchedByOccurrences(applyOverrides(input.events, input.overrides ?? []), occurrenceOverrides).map((e) => neutralized(e, PRIVATE_EVENT_TITLE));
  const tz = s.timezone;
  const morning = trimTime(s.morning_overview_time);
  const evening = trimTime(s.evening_review_time);
  const out = [];
  function add(r, at, bypassQuiet, updatedAt, day, body) {
    const fireAt = bypassQuiet ? at : afterQuietHours(at, s);
    if (fireAt <= from || fireAt > to) return;
    if (new Date(updatedAt) > fireAt) return;
    out.push({
      ...r,
      fireAt,
      body: sentence(body(relativeDay(day, localDateString(fireAt, tz))))
    });
  }
  const firstDay = addDays(localDateString(from, tz), -1);
  const lastDay = addDays(localDateString(to, tz), 1);
  for (const t of tasks) {
    if (t.deleted_at || t.status !== "open") continue;
    if (t.source === "meal") {
      if (!s.notify_meal_prep || !t.date) continue;
      const time2 = t.time ? trimTime(t.time) : null;
      add(
        {
          key: `task:${t.id}:meal:${t.date}${time2 ? `T${time2}` : ""}`,
          targetType: "task",
          targetId: t.id,
          title: t.title,
          url: "/today"
        },
        atLocalTime(t.date, time2 ?? trimTime(s.meal_prep_reminder_time), tz),
        false,
        t.updated_at,
        t.date,
        () => t.notes ?? ""
      );
      continue;
    }
    if (!t.remind && !enabled(t.attention, s)) continue;
    const day = t.date ?? t.due_date;
    if (!day || day < firstDay || day > lastDay) continue;
    const time = t.date && t.time ? trimTime(t.time) : null;
    const bypass = t.attention === "high" && s.quiet_allow_high;
    const base = {
      targetType: "task",
      targetId: t.id,
      title: t.title,
      url: "/today"
    };
    const stamp = `${day}${time ? `T${time}` : ""}`;
    const body = (when) => time ? `${when} alle ${time}` : t.date ? `Da fare ${when}` : `Scade ${when}`;
    add(
      { ...base, key: `task:${t.id}:at:${stamp}` },
      atLocalTime(day, time ?? morning, tz),
      bypass,
      t.updated_at,
      day,
      body
    );
    if (t.attention === "high" && s.notify_high) {
      add(
        { ...base, key: `task:${t.id}:before:${stamp}` },
        atLocalTime(addDays(day, -1), time ?? evening, tz),
        bypass,
        t.updated_at,
        day,
        body
      );
    }
  }
  const noisy = events.filter((e) => !e.deleted_at && enabled(e.attention, s));
  if (noisy.length) {
    const seen = /* @__PURE__ */ new Set();
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      for (const o of eventsForDay(noisy, exceptions, day, tz)) {
        if (seen.has(o.key)) continue;
        seen.add(o.key);
        const e = o.event;
        const bypass = e.attention === "high" && s.quiet_allow_high;
        const base = {
          targetType: "event",
          targetId: e.id,
          title: e.title,
          url: "/today"
        };
        if (o.allDay || !o.start) {
          const date2 = localDateString(o.originalStart, e.tz);
          const body2 = (when) => `${when}, tutto il giorno`;
          add(
            { ...base, key: `event:${e.id}:at:${date2}` },
            atLocalTime(date2, morning, tz),
            bypass,
            e.updated_at,
            date2,
            body2
          );
          if (e.attention === "high") {
            add(
              { ...base, key: `event:${e.id}:before:${date2}` },
              atLocalTime(addDays(date2, -1), evening, tz),
              bypass,
              e.updated_at,
              date2,
              body2
            );
          }
          continue;
        }
        const stamp = o.start.toISOString();
        const date = localDateString(o.start, tz);
        const time = localTimeString(o.start, tz);
        const body = (when) => `${when} alle ${time}${e.location ? ` \xB7 ${e.location}` : ""}`;
        add(
          { ...base, key: `event:${e.id}:at:${stamp}` },
          o.start,
          bypass,
          e.updated_at,
          date,
          body
        );
        if (e.attention === "high") {
          add(
            { ...base, key: `event:${e.id}:before:${stamp}` },
            atLocalTime(addDays(date, -1), time, tz),
            bypass,
            e.updated_at,
            date,
            body
          );
        }
      }
    }
  }
  for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
    if (s.notify_morning) {
      const fireAt = afterQuietHours(atLocalTime(day, morning, tz), s);
      if (fireAt > from && fireAt <= to) {
        const sections = groupTasks(tasks, day, day, tz);
        const overview = morningOverview({
          name: input.name,
          nowTime: morning,
          eveningTime: evening,
          events: eventsForDay(events, exceptions, day, tz).length,
          openTasks: [...sections.agenda, ...sections.todo].filter(
            (t) => t.status === "open"
          ),
          overdue: sections.overdue.length,
          allTasks: tasks,
          today: day
        });
        out.push({
          key: `digest:morning:${day}`,
          targetType: "digest",
          targetId: null,
          fireAt,
          title: "La tua giornata",
          body: overview.note ? `${overview.text} ${overview.note}` : overview.text,
          url: "/today"
        });
      }
    }
    if (s.notify_evening) {
      const fireAt = afterQuietHours(atLocalTime(day, evening, tz), s);
      if (fireAt > from && fireAt <= to) {
        const sections = groupTasks(tasks, day, day, tz);
        const open = [...sections.agenda, ...sections.todo].filter(
          (t) => t.status === "open"
        ).length;
        if (open > 0) {
          out.push({
            key: `digest:evening:${day}`,
            targetType: "digest",
            targetId: null,
            fireAt,
            title: "Revisione della sera",
            body: eveningHeading(input.name, open),
            url: "/today"
          });
        }
      }
    }
  }
  if (s.notify_medicines !== false && input.medicines?.length) {
    const reminders = planMedicineReminders({
      medicines: input.medicines,
      doses: input.doses ?? [],
      times: slotTimes(s),
      tz,
      firstDay,
      lastDay,
      from,
      to,
      shift: (at) => afterQuietHours(at, s)
    });
    for (const r of reminders)
      out.push({ ...r, targetType: "digest", targetId: null, url: "/today" });
  }
  if (input.friends) {
    for (const r of planFriendReminders(
      input.friends,
      from,
      to,
      (at) => afterQuietHours(at, s)
    ))
      out.push({ ...r, targetType: "digest" });
  }
  if (input.shares) {
    for (const r of planShareReminders(
      input.shares,
      from,
      to,
      tz,
      (at) => afterQuietHours(at, s)
    ))
      out.push({ ...r, targetType: "digest" });
  }
  if (input.movies?.length) {
    for (const r of planCinemaReminders(
      input.movies,
      from,
      to,
      tz,
      (at) => afterQuietHours(at, s)
    ))
      out.push({ ...r, targetType: "digest" });
  }
  return out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}
export {
  afterQuietHours,
  inQuietHours,
  overrideIdsMovedInto,
  planReminders
};
