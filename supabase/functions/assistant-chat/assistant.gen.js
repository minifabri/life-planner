// File generato da scripts/build-functions.mjs a partire da lib/assistant/edge.ts. Non modificare a mano.

// lib/assistant/sections.ts
var ASSISTANT_SECTIONS = [
  { id: "tasks", label: "Attivit\xE0", hint: "Scadenze, promemoria, cose da fare", sensitive: false },
  { id: "events", label: "Eventi e calendario", hint: "Eventi dell'app, di Google e dell'iPhone", sensitive: false },
  { id: "shopping", label: "Spesa", hint: "Articoli da comprare", sensitive: false },
  { id: "wishlist", label: "Acquisti", hint: "Wishlist e articoli desiderati", sensitive: false },
  { id: "meals", label: "Pasti", hint: "Piani e idee, sempre vegani", sensitive: false },
  { id: "movies", label: "Film", hint: "Da vedere, visti e voti", sensitive: false },
  { id: "wardrobe", label: "Guardaroba", hint: "Capi e outfit, solo testi", sensitive: false },
  { id: "medicines", label: "Medicine", hint: "Terapie e orari: dati di salute", sensitive: true },
  { id: "log", label: "Log", hint: "Diario e registrazioni personali", sensitive: true }
];
var IDS = ASSISTANT_SECTIONS.map((s) => s.id);
function defaultSections() {
  const out = {};
  for (const s of ASSISTANT_SECTIONS) out[s.id] = { read: !s.sensitive, write: !s.sensitive, mode: "confirm" };
  return out;
}
function normalizeSections(raw) {
  const base = defaultSections();
  if (!raw || typeof raw !== "object") return base;
  const source = raw;
  for (const id of IDS) {
    const item = source[id];
    if (!item || typeof item !== "object") continue;
    const o = item;
    const read = typeof o.read === "boolean" ? o.read : base[id].read;
    const write = read && (typeof o.write === "boolean" ? o.write : base[id].write);
    base[id] = { read, write, mode: o.mode === "direct" ? "direct" : "confirm" };
  }
  return base;
}
function sectionLabel(id) {
  return ASSISTANT_SECTIONS.find((s) => s.id === id).label;
}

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
function fmt(d, options) {
  return new Intl.DateTimeFormat("it-IT", { ...options, timeZone: "UTC" }).format(toUtc(d));
}
function weekdayName(d) {
  return fmt(d, { weekday: "long" });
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

// lib/events/duplicates.ts
var TOLERANCE_MS = 30 * 6e4;
function titleWords(title) {
  return new Set(
    title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)
  );
}
function close(a, b) {
  if (!a || !b) return a === b;
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= TOLERANCE_MS;
}
function isSameEvent(a, b) {
  if (a.rrule || b.rrule || a.all_day !== b.all_day) return false;
  const sameTime = a.all_day ? a.start_date === b.start_date && (a.end_date ?? a.start_date) === (b.end_date ?? b.start_date) : close(a.start_at, b.start_at) && close(a.end_at ?? a.start_at, b.end_at ?? b.start_at);
  if (!sameTime) return false;
  const words2 = titleWords(b.title);
  return [...titleWords(a.title)].some((w) => words2.has(w));
}
function withoutIcloudDuplicates(events) {
  const google = events.filter((e) => e.source === "gcal" && !e.deleted_at);
  if (google.length === 0) return events;
  return events.filter((e) => e.source !== "icloud" || !google.some((g) => isSameEvent(e, g)));
}

// lib/events/kind.ts
var EMOJI = {
  shipment: ["\u{1F4E6}"],
  travel: ["\u2708", "\u{1F6EB}", "\u{1F6EC}", "\u{1F686}", "\u{1F684}", "\u{1F685}", "\u{1F682}", "\u{1F683}", "\u{1F688}", "\u{1F68C}", "\u{1F68D}", "\u26F4", "\u{1F6A2}", "\u{1F6F3}", "\u{1F9F3}", "\u{1F697}", "\u{1F698}"],
  stay: ["\u{1F3E8}", "\u{1F6CF}", "\u{1F3E1}", "\u{1F3E9}"],
  ticket: ["\u{1F39F}", "\u{1F3AB}", "\u{1F3AD}", "\u{1F3AC}", "\u{1F3B5}", "\u{1F3B6}", "\u{1F3A4}", "\u{1F3B8}", "\u{1F3BB}", "\u{1F5BC}", "\u{1F3DB}", "\u{1F3AA}", "\u{1F3DF}"],
  reservation: ["\u{1F37D}", "\u{1F374}", "\u{1F942}", "\u{1F377}", "\u{1F6CE}"],
  appointment: ["\u{1FA7A}", "\u{1F487}", "\u{1F485}", "\u{1F9B7}", "\u{1F3E5}", "\u{1F486}", "\u{1F488}", "\u{1F469}\u200D\u2695", "\u{1F468}\u200D\u2695", "\u{1F9D1}\u200D\u2695", "\u{1F9D6}"],
  deadline: ["\u23F0", "\u23F3", "\u231B", "\u{1F4B3}", "\u{1F9FE}", "\u{1F4B6}", "\u{1F4B8}", "\u{1F4B0}"]
};
function emojiKind(title) {
  const start = title.trimStart();
  for (const kind of Object.keys(EMOJI)) {
    if (EMOJI[kind].some((e) => start.startsWith(e))) return kind;
  }
  return null;
}
var LEADING_EMOJI = /^\s*[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]+\s*/u;
function words(list) {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join("|")})(?![\\p{L}\\p{N}])`, "u");
}
function normalize(text2) {
  return text2.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
var TRAIN = ["tren[oi]", "train", "frecciarossa", "frecciargento", "frecciabianca", "italo", "trenitalia", "intercity", "eurostar", "tgv", "railjet"];
var BUS = ["autobus", "bus", "pullman", "flixbus", "itabus", "navetta", "shuttle"];
var SHIP = ["traghett[oi]", "ferry", "nave", "aliscafo", "catamarano", "crociera", "cruise", "moby", "tirrenia", "grimaldi"];
var CAR = ["noleggio auto", "autonoleggio", "car rental", "rent a car", "hertz", "avis", "europcar", "sixt"];
var PLANE = [
  "vol[oi]",
  "flight",
  "aere[oi]",
  "aeroporto",
  "airport",
  "imbarco",
  "boarding",
  "ryanair",
  "easyjet",
  "wizz ?air",
  "vueling",
  "volotea",
  "lufthansa",
  "ita airways",
  "british airways",
  "air france",
  "klm",
  "aeroitalia",
  "emirates",
  "iberia"
];
var RULES = [
  ["deadline", words(["scadenza", "scadenze", "scade", "scadono", "rinnov[oa]", "rinnovare", "renewal", "deadline"])],
  ["travel", words([...PLANE, ...TRAIN, ...BUS, ...SHIP, ...CAR, "partenza per"])],
  [
    "stay",
    words([
      "hotel",
      "albergo",
      "airbnb",
      "b&b",
      "bed and breakfast",
      "ostello",
      "hostel",
      "resort",
      "agriturismo",
      "casa vacanze",
      "booking\\.com",
      "check[- ]?in",
      "check[- ]?out",
      "soggiorno",
      "pernottamento",
      "dormitorio",
      "stay at"
    ])
  ],
  [
    "ticket",
    words([
      "concert[oi]",
      "concert",
      "cinema",
      "film",
      "teatro",
      "theat(?:re|er)",
      "muse[oi]",
      "museum",
      "mostra",
      "exhibition",
      "spettacolo",
      "bigliett[oi]",
      "tickets?",
      "festival",
      "opera",
      "balletto",
      "musical",
      "stadio",
      "ticketone"
    ])
  ],
  [
    "appointment",
    words([
      "medic[oa]",
      "dottor\\p{L}*",
      "dott",
      "dr",
      "doctor",
      "dentist[ai]?",
      "ortodontist\\p{L}*",
      "visita (?:medica|specialistica|di controllo)",
      "visit[ae] \\p{L}+(?:ic[ahe]|al[ei])",
      "visite mediche",
      "estetista",
      "centro estetico",
      "parrucchier\\p{L}*",
      "barbiere",
      "hairstylist",
      "taglio",
      "piega",
      "manicure",
      "pedicure",
      "ceretta",
      "epilazione",
      "laser",
      "massaggi[oi]",
      "fisioterap\\p{L}*",
      "osteopat\\p{L}*",
      "oculist\\p{L}*",
      "ginecolog\\p{L}*",
      "\\p{L}+olog[oa]",
      "\\p{L}+iatra",
      "dermatolog\\p{L}*",
      "cardiolog\\p{L}*",
      "nutrizionist\\p{L}*",
      "psicolog\\p{L}*",
      "psicoterap\\p{L}*",
      "terapia",
      "analisi del sangue",
      "esami del sangue",
      "prelievo",
      "ecografia",
      "radiografia",
      "vaccino",
      "check-?up",
      "consulenza",
      "consulente",
      "appuntamento",
      "appointment",
      "commercialista",
      "avvocat[oa]",
      "notaio",
      "veterinari[oa]"
    ])
  ],
  [
    "reservation",
    words([
      "ristorante",
      "restaurant",
      "trattoria",
      "osteria",
      "pizzeria",
      "bistrot",
      "tavolo",
      "thefork",
      "the fork",
      "reservation",
      "esperienza",
      "experience",
      "tour",
      "escursione",
      "degustazione",
      "tasting",
      "spa",
      "visita guidata"
    ])
  ],
  ["deadline", words(["pagamento", "pagare", "bollett[ae]", "rata", "assicurazione", "bollo", "tass[ae]", "f24", "imu", "tari", "canone", "abbonamento", "subscription", "revisione auto"])],
  ["reservation", words(["prenotazione", "prenotat[oa]", "booking"])]
];
var TODO = words([
  "preparare",
  "controllare",
  "ricontrollare",
  "verificare",
  "prenotare",
  "cercare",
  "organizzare",
  "confermare",
  "stampare",
  "scaricare",
  "chiamare",
  "comprare",
  "disdire",
  "annullare",
  "ricordare"
]);
var ARROW = /\s*(?:→|->|➝|➔|⟶|⇒)\s*/u;
function kindFromTitle(title) {
  const byEmoji = emojiKind(title);
  if (byEmoji) return byEmoji;
  const text2 = normalize(title.replace(LEADING_EMOJI, ""));
  const [strong, ...rest] = RULES;
  if (strong[1].test(text2)) return strong[0];
  if (TODO.test(text2)) return "event";
  for (const [kind, re] of rest) if (re.test(text2)) return kind;
  if (ARROW.test(text2)) return "travel";
  return "event";
}
function displayTitle(event) {
  if (event.kind === "event" || event.kind === "birthday" || emojiKind(event.title) !== event.kind) return event.title;
  return event.title.replace(LEADING_EMOJI, "").trim() || event.title;
}
var MODE_RULES = [
  ["train", words(TRAIN), ["\u{1F686}", "\u{1F684}", "\u{1F685}", "\u{1F682}", "\u{1F683}", "\u{1F688}"]],
  ["bus", words(BUS), ["\u{1F68C}", "\u{1F68D}"]],
  ["ship", words(SHIP), ["\u26F4", "\u{1F6A2}", "\u{1F6F3}"]],
  ["car", words(CAR), ["\u{1F697}", "\u{1F698}"]]
];
var ROUTE_NOISE = words([...PLANE, ...TRAIN, ...BUS, ...SHIP, "da", "a", "per", "from", "to", "andata", "ritorno", "partenza", "arrivo"]);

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

// lib/shopping/entry.ts
function normalizeName(name) {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
var UNIT = "kg|hg|g|gr|l|lt|ml|cl|pz|conf|confezioni|confezione|bottiglie|bottiglia|lattine|lattina|vasetti|vasetto|pacchi|pacco|scatole|scatola";
var NUMBER = "\\d+(?:[.,]\\d+)?";
var LEADING = new RegExp(`^(${NUMBER})\\s*(?:(${UNIT})\\b\\.?\\s*(?:di\\s+|d')?|\\s+)(\\S.*)$`, "i");
var TRAILING_TIMES = new RegExp(`^(.*\\S)\\s+(?:x\\s*(\\d+)|(\\d+)\\s*x)$`, "i");
var TRAILING_UNIT = new RegExp(`^(.*\\S)\\s+(${NUMBER})\\s*(${UNIT})\\.?$`, "i");
function quantity(number, unit) {
  return unit ? `${number} ${unit.toLowerCase()}` : number;
}
function parseEntry(text2) {
  const clean = text2.replace(/\s+/g, " ").trim();
  const leading = LEADING.exec(clean);
  if (leading) return { name: leading[3], quantity: quantity(leading[1], leading[2]) };
  const times = TRAILING_TIMES.exec(clean);
  if (times) return { name: times[1], quantity: times[2] ?? times[3] };
  const unit = TRAILING_UNIT.exec(clean);
  if (unit) return { name: unit[1], quantity: quantity(unit[2], unit[3]) };
  return { name: clean, quantity: null };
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

// lib/wishlist/price.ts
var SYMBOLS = { "\u20AC": "EUR", $: "USD", "\xA3": "GBP" };
var CODES = ["EUR", "USD", "GBP", "CHF"];
function parseAmount(text2) {
  const digits = text2.replace(/[^\d.,]/g, "");
  if (!/\d/.test(digits)) return null;
  const lastComma = digits.lastIndexOf(",");
  const lastDot = digits.lastIndexOf(".");
  let normalized;
  if (lastComma !== -1 && lastDot !== -1) {
    normalized = lastComma > lastDot ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  } else if (lastComma !== -1) {
    normalized = /,\d{1,2}$/.test(digits) ? digits.replace(",", ".") : digits.replace(/,/g, "");
  } else {
    normalized = /^\d{1,3}(\.\d{3})+$/.test(digits) ? digits.replace(/\./g, "") : digits;
  }
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}
function parsePrice(text2) {
  const clean = text2.trim();
  if (!clean) return null;
  const match = clean.match(/\d[\d.,]*/);
  if (!match) return null;
  const amount = parseAmount(match[0]);
  if (amount === null) return null;
  const upper = clean.toUpperCase();
  const symbol = Object.keys(SYMBOLS).find((s) => clean.includes(s));
  const currency = symbol ? SYMBOLS[symbol] : CODES.find((c) => upper.includes(c)) ?? (/\bEURO?\b/.test(upper) ? "EUR" : null);
  const range = /\d\s*[-–—]\s*\d/.test(clean) || /\b(da|tra|fra)\b.*\b(a|e)\b/i.test(clean);
  const estimate = range || /[~≈]|circa|intorno|indicativ|sui\b|about|approx/i.test(clean);
  return { amount, currency, estimate };
}
function formatPrice(amount, currency, estimate) {
  if (amount === null) return null;
  const number = new Intl.NumberFormat("it-IT", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  const unit = !currency || currency === "EUR" ? "\u20AC" : currency;
  return `${estimate ? "~ " : ""}${number} ${unit}`;
}

// lib/chatgpt/actions.ts
var MAX_AGENDA_DAYS = 31;
var MAX_SHOPPING_ITEMS = 50;
var MAX_WISHLIST_ITEMS = 30;
var MAX_TITLE = 200;
var MAX_NOTES = 2e3;
var fail = (error) => ({ ok: false, error });
function isBody(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isLocalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
function normalizeTime(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const [h, m] = [Number(match[1]), Number(match[2])];
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
function text(value, max) {
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
}
function notes(value) {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return clean ? clean.slice(0, MAX_NOTES) : null;
}
function present(body, key) {
  return body[key] !== void 0 && body[key] !== null && body[key] !== "";
}
var ATTENTION = ["low", "medium", "high"];
function plausible(date, today) {
  return diffDays(date, today) >= -366 && diffDays(date, today) <= 5 * 366;
}
function parseTaskInput(body, today) {
  if (!isBody(body)) return fail("Serve un oggetto JSON.");
  const title = text(body.title, MAX_TITLE);
  if (!title) return fail("Manca il titolo dell'attivit\xE0.");
  if (present(body, "date") && !isLocalDate(body.date)) return fail("La data deve essere nel formato AAAA-MM-GG.");
  if (present(body, "due_date") && !isLocalDate(body.due_date)) return fail("La scadenza deve essere nel formato AAAA-MM-GG.");
  const date = present(body, "date") ? body.date : null;
  const due = present(body, "due_date") ? body.due_date : null;
  for (const d of [date, due]) if (d && !plausible(d, today)) return fail(`La data ${d} \xE8 troppo lontana da oggi (${today}).`);
  const time = present(body, "time") ? normalizeTime(body.time) : null;
  if (present(body, "time") && !time) return fail("L'orario deve essere nel formato HH:mm.");
  let duration = null;
  if (present(body, "duration_min")) {
    const n = Number(body.duration_min);
    if (!Number.isInteger(n) || n < 1 || n > 1440) return fail("La durata va in minuti, da 1 a 1440.");
    duration = n;
  }
  if (present(body, "attention") && !ATTENTION.includes(body.attention)) return fail("L'attenzione pu\xF2 essere low, medium o high.");
  const attention = present(body, "attention") ? body.attention : "low";
  const inWindow = !date && !!due;
  if (inWindow && due < today) return fail("La scadenza \xE8 gi\xE0 passata.");
  return {
    ok: true,
    value: {
      title,
      notes: notes(body.notes),
      date: inWindow ? null : date ?? today,
      // Nel periodo l'orario non ha senso: conta solo il giorno entro cui farla.
      time: inWindow ? null : time,
      duration_min: duration,
      due_date: inWindow ? due : null,
      window_start: inWindow ? today : null,
      attention,
      remind: body.remind === true,
      source: "manual"
    }
  };
}
function parseEventInput(body, today, tz = DEFAULT_TZ) {
  if (!isBody(body)) return fail("Serve un oggetto JSON.");
  const title = text(body.title, MAX_TITLE);
  if (!title) return fail("Manca il titolo dell'evento.");
  if (!isLocalDate(body.date)) return fail("Serve la data dell'evento, nel formato AAAA-MM-GG.");
  const date = body.date;
  if (!plausible(date, today)) return fail(`La data ${date} \xE8 troppo lontana da oggi (${today}).`);
  if (present(body, "end_date") && !isLocalDate(body.end_date)) return fail("La data di fine deve essere nel formato AAAA-MM-GG.");
  const endDate = present(body, "end_date") ? body.end_date : null;
  if (endDate && endDate < date) return fail("La data di fine viene prima dell'inizio.");
  if (endDate && diffDays(endDate, date) > 60) return fail("Un evento pu\xF2 durare al massimo 60 giorni.");
  const start = present(body, "start_time") ? normalizeTime(body.start_time) : null;
  if (present(body, "start_time") && !start) return fail("L'orario di inizio deve essere nel formato HH:mm.");
  const end = present(body, "end_time") ? normalizeTime(body.end_time) : null;
  if (present(body, "end_time") && !end) return fail("L'orario di fine deve essere nel formato HH:mm.");
  if (end && !start) return fail("C'\xE8 l'orario di fine ma manca quello di inizio.");
  if (present(body, "attention") && !ATTENTION.includes(body.attention)) return fail("L'attenzione pu\xF2 essere low, medium o high.");
  const base = {
    title,
    notes: notes(body.notes),
    location: text(body.location, 300),
    tz,
    attention: present(body, "attention") ? body.attention : "low",
    kind: kindFromTitle(title),
    source: "app"
  };
  if (!start) {
    return { ok: true, value: { ...base, all_day: true, start_date: date, end_date: endDate, start_at: null, end_at: null } };
  }
  const startAt = atLocalTime(date, start, tz);
  let endAt = null;
  if (end) {
    const endDay = endDate ?? (end <= start ? addDays(date, 1) : date);
    endAt = atLocalTime(endDay, end, tz);
    if (endAt <= startAt) return fail("L'evento finisce prima di iniziare.");
  }
  return {
    ok: true,
    value: { ...base, all_day: false, start_date: null, end_date: null, start_at: startAt.toISOString(), end_at: endAt?.toISOString() ?? null }
  };
}
function items(body, max, what) {
  if (!isBody(body) || !Array.isArray(body.items)) return fail(`Serve un elenco "items" di ${what}.`);
  if (body.items.length === 0) return fail(`L'elenco "items" \xE8 vuoto.`);
  if (body.items.length > max) return fail(`Al massimo ${max} ${what} per volta.`);
  return { ok: true, value: body.items };
}
function planShopping(body, open) {
  const list = items(body, MAX_SHOPPING_ITEMS, "articoli");
  if (!list.ok) return list;
  const seen = new Set(open.map((i) => normalizeName(i.name)));
  const plan = { create: [], already: [] };
  for (const raw of list.value) {
    let entry = null;
    if (typeof raw === "string") {
      const clean = text(raw, MAX_TITLE);
      entry = clean ? parseEntry(clean) : null;
    } else if (isBody(raw)) {
      const name = text(raw.name, MAX_TITLE);
      const quantity2 = typeof raw.quantity === "number" ? String(raw.quantity) : text(raw.quantity, 40);
      entry = name ? quantity2 ? { name, quantity: quantity2 } : parseEntry(name) : null;
    }
    if (!entry || !entry.name) return fail("Ogni articolo deve avere un nome.");
    const key = normalizeName(entry.name);
    if (seen.has(key)) {
      plan.already.push(entry.name);
      continue;
    }
    seen.add(key);
    plan.create.push(entry);
  }
  return { ok: true, value: plan };
}
function httpUrl(value) {
  const raw = text(value, 2e3);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
function planWishlist(body, wanted) {
  const list = items(body, MAX_WISHLIST_ITEMS, "prodotti");
  if (!list.ok) return list;
  const key = (name, brand) => `${normalizeName(name)}|${normalizeName(brand ?? "")}`;
  const seen = new Set(wanted.map((w) => key(w.name, w.brand)));
  const plan = { create: [], already: [] };
  for (const raw of list.value) {
    if (!isBody(raw)) return fail("Ogni prodotto deve essere un oggetto con almeno il nome.");
    const name = text(raw.name, MAX_TITLE);
    if (!name) return fail("Ogni prodotto deve avere un nome.");
    const brand = text(raw.brand, 120);
    let amount = null;
    let currency = null;
    let estimate = false;
    let priceNote = null;
    if (typeof raw.price === "number" && Number.isFinite(raw.price) && raw.price > 0) {
      [amount, currency] = [Math.round(raw.price * 100) / 100, "EUR"];
    } else if (typeof raw.price === "string" && raw.price.trim()) {
      const price = parsePrice(raw.price);
      if (price) [amount, currency, estimate] = [price.amount, price.currency ?? "EUR", price.estimate];
      else priceNote = `Prezzo: ${raw.price.trim().slice(0, 60)}`;
    }
    if (raw.price_is_estimate === true) estimate = true;
    const interest = [1, 2, 3].includes(Number(raw.interest)) ? Number(raw.interest) : 2;
    const note = [notes(raw.notes), priceNote].filter(Boolean).join("\n") || null;
    const k = key(name, brand);
    if (seen.has(k)) {
      plan.already.push(brand ? `${name} (${brand})` : name);
      continue;
    }
    seen.add(k);
    plan.create.push({
      name,
      brand,
      category: text(raw.category, 80),
      url: httpUrl(raw.url),
      price_amount: amount,
      price_currency: amount === null ? null : currency,
      price_is_estimate: amount === null ? false : estimate,
      notes: note,
      interest,
      source: "chatgpt"
    });
  }
  return { ok: true, value: plan };
}
function parseRange(params, today) {
  const from = params.from || today;
  if (!isLocalDate(from)) return fail("from deve essere nel formato AAAA-MM-GG.");
  const to = params.to || addDays(from, 6);
  if (!isLocalDate(to)) return fail("to deve essere nel formato AAAA-MM-GG.");
  if (to < from) return fail("to viene prima di from.");
  if (diffDays(to, from) + 1 > MAX_AGENDA_DAYS) return fail(`Al massimo ${MAX_AGENDA_DAYS} giorni per richiesta.`);
  return { ok: true, value: { from, to } };
}
function taskOut(task, withDue = false) {
  const out = { title: task.title, time: task.time ? task.time.slice(0, 5) : null, done: task.status === "done", attention: task.attention };
  if (withDue && (task.due_date || task.date)) out.due_date = task.due_date ?? task.original_date ?? task.date;
  if (task.notes) out.notes = task.notes.slice(0, 300);
  return out;
}
function buildAgenda(range, today, tz, tasks, events, exceptions, overrides = [], occurrenceOverrides = []) {
  const visible = applyOverrides(withoutIcloudDuplicates(events.filter((e) => !e.is_private && !e.deleted_at)), overrides);
  const allExceptions = mergeOccurrenceOverrides(exceptions, occurrenceOverrides);
  const days = [];
  for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
    const dayEvents = eventsForDay(visible, allExceptions, day, tz).map(
      (o) => ({
        title: displayTitle(o.event),
        all_day: o.allDay,
        start: o.startTime,
        end: o.endTime,
        location: o.event.location,
        kind: o.event.kind
      })
    );
    const dayTasks = tasks.filter((t) => {
      const section = classifyTask(t, day, today, tz);
      return section === "agenda" || section === "todo";
    }).sort((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99") || a.title.localeCompare(b.title)).map((t) => taskOut(t, !t.date));
    days.push({ date: day, weekday: weekdayName(day), events: dayEvents, tasks: dayTasks });
  }
  const agenda = { today, timezone: tz, days };
  if (range.from <= today && today <= range.to) {
    agenda.overdue = tasks.filter((t) => classifyTask(t, today, today, tz) === "overdue").map((t) => taskOut(t, true));
    agenda.in_window = tasks.filter((t) => classifyTask(t, today, today, tz) === "window").map((t) => taskOut(t, true));
  }
  return agenda;
}
function buildLists(shopping, wishlist) {
  return {
    shopping: shopping.map((i) => ({ name: i.name, quantity: i.quantity, department: i.department, urgent: !!i.urgent })),
    wishlist: [...wishlist].sort((a, b) => b.interest - a.interest).map((w) => ({
      name: w.name,
      brand: w.brand,
      category: w.category,
      price: formatPrice(w.price_amount === null ? null : Number(w.price_amount), w.price_currency, w.price_is_estimate),
      interest: w.interest,
      url: w.url
    }))
  };
}
function names(list) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}
function addedMessage(where, created, already) {
  const parts = [];
  if (created.length > 0) parts.push(`Aggiunto alla ${where}: ${names(created)}.`);
  if (already.length > 0) parts.push(`Gi\xE0 in ${where}: ${names(already)}.`);
  return parts.join(" ") || "Niente da aggiungere.";
}
function taskMessage(task, today) {
  if (task.due_date) return `Attivit\xE0 \xAB${task.title}\xBB aggiunta, da fare entro il ${task.due_date}.`;
  const when = task.date === today ? "oggi" : `il ${task.date}`;
  return `Attivit\xE0 \xAB${task.title}\xBB aggiunta per ${when}${task.time ? ` alle ${task.time}` : ""}.`;
}
function eventMessage(event, date, startTime) {
  return `Evento \xAB${event.title}\xBB aggiunto il ${date}${startTime ? ` alle ${startTime}` : event.end_date ? ` fino al ${event.end_date}` : ", tutto il giorno"}.`;
}

// lib/assistant/proposals.ts
var MEAL_SLOTS = ["breakfast", "lunch", "snack", "dinner"];
var MEAL_SLOT_LABEL = { breakfast: "colazione", lunch: "pranzo", snack: "merenda", dinner: "cena" };
var WRITE_TOOLS = {
  propose_task: "task",
  propose_event: "event",
  propose_shopping: "shopping",
  propose_wishlist: "wishlist",
  propose_meal: "meal",
  propose_movie: "movie",
  propose_outfit: "outfit"
};
function isWriteTool(name) {
  return Object.prototype.hasOwnProperty.call(WRITE_TOOLS, name);
}
function planProposal(tool, args, ctx) {
  const base = { id: ctx.id, mode: ctx.mode };
  const body = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  switch (WRITE_TOOLS[tool]) {
    case "meal": {
      const name = text(body.name, 200);
      if (!name) return bad("Manca il nome del piatto.");
      if (!isLocalDate(body.date)) return bad("Serve la data del pasto, nel formato AAAA-MM-GG.");
      if (!plausible(body.date, ctx.today) || body.date < ctx.today) return bad(`La data ${body.date} non va bene: i pasti si pianificano da oggi (${ctx.today}) in avanti.`);
      const slot = MEAL_SLOTS.find((s) => s === body.slot);
      if (!slot) return bad("Il momento deve essere breakfast, lunch, snack o dinner.");
      const taken = ctx.existingMeals?.find((m) => m.date === body.date && m.slot === slot);
      if (taken) return bad(`Per ${MEAL_SLOT_LABEL[slot]} del ${body.date} c'\xE8 gi\xE0 un pasto: non si sovrascrive.`);
      const prep_mode = body.prep_mode === "to_prep" ? "to_prep" : "ready";
      const summary = `Aggiungo ai Pasti, ${MEAL_SLOT_LABEL[slot]} del ${body.date}: ${name}${prep_mode === "to_prep" ? " (da preparare)" : ""}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "meal", rows: [{ name, date: body.date, slot, prep_mode }], summary, already: [] } };
    }
    case "movie": {
      const title = text(body.title, 200);
      if (!title) return bad("Manca il titolo del film.");
      const year = Number.isInteger(body.year) && body.year >= 1870 && body.year <= 2200 ? body.year : null;
      const norm = (v) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const dup = ctx.existingMovies?.some((m) => norm(m.title) === norm(title) && (m.year === null || year === null || m.year === year));
      if (dup) return { ok: true, proposal: null, message: `\xAB${title}\xBB \xE8 gi\xE0 nei Film: non si aggiunge di nuovo.` };
      const summary = `Aggiungo ai Film da vedere: \xAB${title}\xBB${year ? ` (${year})` : ""}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "movie", rows: [{ title, year }], summary, already: [] } };
    }
    case "outfit": {
      if (!isLocalDate(body.date)) return bad("Serve la data, nel formato AAAA-MM-GG.");
      if (!plausible(body.date, ctx.today) || body.date < ctx.today) return bad(`La data ${body.date} non va bene: gli outfit si pianificano da oggi (${ctx.today}) in avanti.`);
      const ids = Array.isArray(body.item_ids) ? [...new Set(body.item_ids.filter((i) => typeof i === "string"))] : [];
      if (ids.length === 0 || ids.length > 12) return bad("Servono da 1 a 12 capi, con gli id letti da get_wardrobe.");
      const known = new Map((ctx.wardrobe ?? []).map((w) => [w.id, w]));
      const missing = ids.filter((i) => !known.has(i));
      if (missing.length > 0) return bad("Alcuni id non sono capi del Guardaroba: usa solo gli id letti da get_wardrobe.");
      const label = text(body.label, 120);
      const names2 = ids.map((i) => known.get(i)?.name || known.get(i)?.category || "capo");
      const summary = `Pianifico per il ${body.date}${label ? ` (\xAB${label}\xBB)` : ""} l'outfit: ${join(names2)}.`;
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "outfit", rows: [{ title: label ?? "Outfit", date: body.date, label, item_ids: ids }], summary, already: [] } };
    }
    case "task": {
      const r = parseTaskInput(args, ctx.today);
      if (!r.ok) return r;
      const summary = taskMessage(r.value, ctx.today).replace(/ aggiunta/, "");
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "task", rows: [r.value], summary: `Aggiungo ${lower(summary)}`, already: [] } };
    }
    case "event": {
      const r = parseEventInput(args, ctx.today, ctx.tz);
      if (!r.ok) return r;
      const date = args.date;
      const start = r.value.all_day ? null : args.start_time ?? null;
      const summary = eventMessage(r.value, date, start).replace(/ aggiunto/, "");
      return { ok: true, message: `Proposta pronta: ${summary}`, proposal: { ...base, kind: "event", rows: [r.value], summary: `Aggiungo ${lower(summary)}`, already: [] } };
    }
    case "shopping": {
      const r = planShopping(args, ctx.openShopping);
      if (!r.ok) return r;
      const { create, already } = r.value;
      if (create.length === 0) return { ok: true, proposal: null, message: addedMessage("Spesa", [], already) };
      const names2 = create.map((i) => i.quantity ? `${i.name} (${i.quantity})` : i.name);
      const summary = `Aggiungo alla Spesa: ${join(names2)}.`;
      return { ok: true, message: `Proposta pronta: ${summary} ${already.length ? addedMessage("Spesa", [], already) : ""}`.trim(), proposal: { ...base, kind: "shopping", rows: create, summary, already } };
    }
    case "wishlist": {
      const r = planWishlist(args, ctx.wantedWishlist);
      if (!r.ok) return r;
      const { create, already } = r.value;
      if (create.length === 0) return { ok: true, proposal: null, message: addedMessage("Wishlist", [], already) };
      const summary = `Aggiungo alla Wishlist: ${join(create.map((w) => w.brand ? `${w.name} (${w.brand})` : w.name))}.`;
      return { ok: true, message: `Proposta pronta: ${summary} ${already.length ? addedMessage("Wishlist", [], already) : ""}`.trim(), proposal: { ...base, kind: "wishlist", rows: create, summary, already } };
    }
  }
}
function bad(error) {
  return { ok: false, error };
}
function lower(s) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
function join(list) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} e ${list[list.length - 1]}`;
}

// lib/assistant/tools.ts
var READABLE_NOW = ["tasks", "events", "shopping", "wishlist", "meals", "movies", "wardrobe"];
function readableNow(cfg) {
  return READABLE_NOW.filter((id) => cfg[id].read);
}
var WRITE_SECTION = { propose_task: "tasks", propose_event: "events", propose_shopping: "shopping", propose_wishlist: "wishlist", propose_meal: "meals", propose_movie: "movies", propose_outfit: "wardrobe" };
function writableNow(cfg) {
  return READABLE_NOW.filter((id) => cfg[id].write);
}
var MAX_TOOL_ROUNDS = 4;
var MAX_OUTPUT_CHARS = 24e3;
var DATE = { type: "string", description: "Data nel formato AAAA-MM-GG." };
var TIME = { type: "string", description: "Ora locale HH:mm." };
var ATTENTION2 = { type: "string", enum: ["low", "medium", "high"], description: "low (normale), medium (notifica), high (importante). Di base low." };
var PROPOSE = "Prepara una proposta: non salva nulla da sola. L'app mostra una scheda e chi la usa conferma (oppure, se ha scelto cos\xEC, l'app salva subito con Annulla). ";
var WRITE_DEFS = {
  propose_task: {
    type: "function",
    name: "propose_task",
    description: PROPOSE + "Un'attivit\xE0. Con solo due_date \xE8 \xABda fare entro\xBB; senza date \xE8 per oggi.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, notes: { type: "string" }, date: DATE, due_date: DATE, time: TIME, duration_min: { type: "integer", description: "Minuti, da 1 a 1440." }, attention: ATTENTION2, remind: { type: "boolean", description: "Con notifica all'ora indicata." } },
      required: ["title"],
      additionalProperties: false
    }
  },
  propose_event: {
    type: "function",
    name: "propose_event",
    description: PROPOSE + "Un evento del calendario. Senza start_time \xE8 di tutto il giorno.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, date: DATE, end_date: DATE, start_time: TIME, end_time: TIME, location: { type: "string" }, notes: { type: "string" }, attention: ATTENTION2 },
      required: ["title", "date"],
      additionalProperties: false
    }
  },
  propose_shopping: {
    type: "function",
    name: "propose_shopping",
    description: PROPOSE + "Articoli da aggiungere alla Spesa, al massimo 50; ci\xF2 che \xE8 gi\xE0 in lista non si ripete. Cibo sempre vegano se lo scegli tu.",
    parameters: {
      type: "object",
      properties: { items: { type: "array", items: { type: "string", description: "Per esempio \xAB2 latte di avena\xBB." }, minItems: 1, maxItems: 50 } },
      required: ["items"],
      additionalProperties: false
    }
  },
  propose_meal: {
    type: "function",
    name: "propose_meal",
    description: PROPOSE + "Un pasto nel planner dei Pasti, da oggi in avanti. Sempre vegano: niente carne, pesce, uova, latticini o miele. Un momento gi\xE0 occupato non si sovrascrive.",
    parameters: {
      type: "object",
      properties: { name: { type: "string", description: "Il piatto." }, date: DATE, slot: { type: "string", enum: ["breakfast", "lunch", "snack", "dinner"] }, prep_mode: { type: "string", enum: ["ready", "to_prep"], description: "ready (pronto) o to_prep (da preparare, con promemoria). Di base ready." } },
      required: ["name", "date", "slot"],
      additionalProperties: false
    }
  },
  propose_movie: {
    type: "function",
    name: "propose_movie",
    description: PROPOSE + "Un film da aggiungere ai Film da vedere. Usa titolo e anno veri: se non sei sicuro del film, chiedi.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, year: { type: "integer" } },
      required: ["title"],
      additionalProperties: false
    }
  },
  propose_outfit: {
    type: "function",
    name: "propose_outfit",
    description: PROPOSE + "Un outfit pianificato per un giorno, fatto solo con capi del Guardaroba: gli id si leggono con get_wardrobe, mai inventati.",
    parameters: {
      type: "object",
      properties: { date: DATE, item_ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 12 }, label: { type: "string", description: "Occasione, per esempio \xABCena fuori\xBB." } },
      required: ["date", "item_ids"],
      additionalProperties: false
    }
  },
  propose_wishlist: {
    type: "function",
    name: "propose_wishlist",
    description: PROPOSE + "Prodotti da salvare nella Wishlist, al massimo 30.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            type: "object",
            properties: { name: { type: "string" }, brand: { type: "string" }, category: { type: "string" }, price: { type: ["number", "string"], description: "Euro, oppure testo come \xAB~25 \u20AC\xBB." }, url: { type: "string" }, notes: { type: "string" }, interest: { type: "integer", enum: [1, 2, 3] } },
            required: ["name"],
            additionalProperties: false
          }
        }
      },
      required: ["items"],
      additionalProperties: false
    }
  }
};
function toolsFor(cfg) {
  const can = new Set(readableNow(cfg));
  const tools = [];
  if (can.has("tasks") || can.has("events")) {
    tools.push({
      type: "function",
      name: "get_agenda",
      description: "Legge l'agenda di chi usa l'app, giorno per giorno: eventi e attivit\xE0 del periodo, pi\xF9 le attivit\xE0 rimaste indietro e quelle da fare entro una scadenza. Di base da oggi per 7 giorni, al massimo 31. Restituisce anche la data di oggi, per calcolare \xABdomani\xBB o \xABvenerd\xEC\xBB.",
      parameters: {
        type: "object",
        properties: { from: { ...DATE, description: "Primo giorno (di base oggi)." }, to: { ...DATE, description: "Ultimo giorno (di base 6 giorni dopo from)." } },
        additionalProperties: false
      }
    });
  }
  if (can.has("shopping") || can.has("wishlist")) {
    tools.push({
      type: "function",
      name: "get_lists",
      description: "Legge la Spesa (articoli ancora da comprare) e la Wishlist (prodotti desiderati, dal pi\xF9 al meno voluto).",
      parameters: { type: "object", properties: {}, additionalProperties: false }
    });
  }
  if (can.has("meals")) {
    tools.push({
      type: "function",
      name: "get_meals",
      description: "Legge i pasti pianificati (momento, piatto, se pronto o da preparare, se gi\xE0 preparato). Di base da oggi per 7 giorni, al massimo 14.",
      parameters: { type: "object", properties: { from: { ...DATE, description: "Primo giorno (di base oggi)." }, to: { ...DATE, description: "Ultimo giorno (di base 6 giorni dopo from)." } }, additionalProperties: false }
    });
  }
  if (can.has("movies")) {
    tools.push({
      type: "function",
      name: "get_movies",
      description: "Legge i Film: quelli da vedere e gli ultimi visti, con voto e cosa \xE8 piaciuto.",
      parameters: { type: "object", properties: {}, additionalProperties: false }
    });
  }
  if (can.has("wardrobe")) {
    tools.push({
      type: "function",
      name: "get_wardrobe",
      description: "Legge il Guardaroba in testo (nessuna foto): capi con id, categoria, colori, stagioni, stato, e gli outfit salvati e pianificati. Gli id servono per propose_outfit.",
      parameters: { type: "object", properties: {}, additionalProperties: false }
    });
  }
  for (const name of Object.keys(WRITE_TOOLS)) {
    if (cfg[WRITE_SECTION[name]].write) tools.push(WRITE_DEFS[name]);
  }
  return tools;
}
function omittedLabels(cfg, ids) {
  return ids.filter((id) => !cfg[id].read).map(sectionLabel);
}
function withOmitted(value, omitted) {
  if (omitted.length === 0) return value;
  return { ...value, non_consentito: `Chi usa l'app non ti ha dato accesso a: ${omitted.join(", ")}. Non \xE8 che siano vuote: non puoi vederle.` };
}
function extractToolCalls(response) {
  const output = response?.output;
  if (!Array.isArray(output)) return [];
  const calls = [];
  for (const item of output) {
    const o = item;
    if (o.type !== "function_call" || typeof o.call_id !== "string" || typeof o.name !== "string") continue;
    calls.push({ call_id: o.call_id, name: o.name, arguments: typeof o.arguments === "string" ? o.arguments : "{}" });
  }
  return calls;
}
function parseToolArgs(raw) {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function toolOutput(value) {
  const text2 = JSON.stringify(value);
  if (text2.length <= MAX_OUTPUT_CHARS) return text2;
  return JSON.stringify({ error: "Il risultato \xE8 troppo lungo: chiedi un periodo pi\xF9 breve." });
}
function followUpInput(input, calls, outputs) {
  return [
    ...input,
    ...calls.map((c) => ({ type: "function_call", call_id: c.call_id, name: c.name, arguments: c.arguments })),
    ...calls.map((c, i) => ({ type: "function_call_output", call_id: c.call_id, output: outputs[i] ?? "{}" }))
  ];
}

// lib/assistant/prompt.ts
var TONE = {
  amichevole: "Tono cordiale e semplice, frasi brevi.",
  sintetico: "Tono molto sintetico: poche parole, elenchi corti, niente premesse.",
  formale: "Tono formale e composto, senza modi colloquiali."
};
function buildInstructions(input) {
  const can = readableNow(input.sections);
  const labels = can.map(sectionLabel);
  const lines = [
    "Sei il \xABdot\xBB, l'assistente di Life Planner, un'app personale per organizzare giornata, liste e abitudini.",
    "Rispondi sempre in italiano, con un linguaggio neutro rispetto al genere: chi ti scrive pu\xF2 essere chiunque. Niente \xABBenvenuta/o\xBB o \xABsei pronta/o\xBB; scrivi \xABTi diamo il benvenuto\xBB, \xABPuoi iniziare\xBB.",
    TONE[input.tone],
    "Tutto ci\xF2 che proponi di tuo (piatti, ricette, idee, esempi) \xE8 vegano: niente carne, pesce, uova, latticini o miele.",
    `Oggi \xE8 ${input.today} (fuso ${input.timezone}).`,
    "Non inventare mai elementi, date, orari o prezzi che non hai letto con uno strumento: se non lo sai, dillo apertamente."
  ];
  const writes = writableNow(input.sections).map(sectionLabel);
  if (writes.length > 0) {
    lines.push(
      `Puoi solo proporre aggiunte, con gli strumenti propose_*, per: ${writes.join(", ")}. Non salvi nulla tu: l'app mostra una scheda e chi la usa conferma (o annulla). Non dire mai che qualcosa \xE8 stato aggiunto: di' che hai preparato la proposta.`,
      "Proponi solo ci\xF2 che ti \xE8 stato chiesto, con dati che conosci: se manca la data di un evento chiedila, non indovinarla. Se chi usa l'app ha detto di no a una proposta, non riproporla.",
      "Non puoi spostare, modificare n\xE9 eliminare elementi gi\xE0 esistenti: se te lo chiedono, spiega che per ora si fa dall'app."
    );
  } else {
    lines.push("Non modifichi nulla nell'app: non puoi aggiungere, spostare n\xE9 eliminare. Se te lo chiedono, spiega che si fa dall'app, o che si pu\xF2 darti il permesso di proporre aggiunte in Impostazioni \u203A Assistente.");
  }
  if (labels.length > 0) {
    lines.push(
      `Puoi leggere con gli strumenti solo queste sezioni: ${labels.join(", ")}. Leggi i dati soltanto quando servono a rispondere e riassumi: non elencare tutto se non richiesto.`,
      "Se uno strumento segnala sezioni non consentite, di' che non puoi vederle; non dire che sono vuote."
    );
  } else {
    lines.push("Per ora non hai accesso ai dati dell'app: se te li chiedono, di' che chi usa l'app pu\xF2 darti accesso in Impostazioni \u203A Assistente.");
  }
  return lines.join("\n");
}
var EXCLUDED = /(audio|realtime|image|tts|transcribe|embedding|moderation|search|instruct|whisper|dall|davinci|babbage|codex|computer|diarize|preview)/i;
var CHAT_MODEL = /^(gpt-|chatgpt-|o\d)/i;
function chatModels(models) {
  return models.filter((m) => CHAT_MODEL.test(m.id) && !EXCLUDED.test(m.id) && !/-\d{4}-\d{2}-\d{2}$/.test(m.id)).sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
}
function pickDefaultModel(models) {
  return chatModels(models)[0]?.id ?? null;
}
function isPlausibleApiKey(key) {
  return /^sk-[A-Za-z0-9_-]{20,200}$/.test(key.trim());
}
function keyHint(key) {
  return key.trim().slice(-4);
}
function extractText(response) {
  const output = response?.output;
  if (!Array.isArray(output)) return "";
  const parts = [];
  for (const item of output) {
    const content = item?.content;
    if (item.type !== "message" || !Array.isArray(content)) continue;
    for (const c of content) {
      const t = c;
      if (t.type === "output_text" && typeof t.text === "string") parts.push(t.text);
    }
  }
  return parts.join("").trim();
}
var MAX_MESSAGES = 20;
var MAX_CHARS = 4e3;
function cleanMessages(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const m of raw) {
    const role = m?.role;
    const content = m?.content;
    if (role !== "user" && role !== "assistant" || typeof content !== "string") continue;
    const text2 = content.trim().slice(0, MAX_CHARS);
    if (text2) out.push({ role, content: text2 });
  }
  const tail = out.slice(-MAX_MESSAGES);
  while (tail.length > 0 && tail[0].role !== "user") tail.shift();
  return tail[tail.length - 1]?.role === "user" ? tail : [];
}

// lib/assistant/settings.ts
var DEFAULT_ASSISTANT_SETTINGS = {
  enabled: false,
  consented_at: null,
  key_hint: null,
  model: null,
  sections: normalizeSections(null),
  include_private: false,
  tone: "amichevole",
  dot_side: "right",
  proactive: false
};
var TONES = ["amichevole", "sintetico", "formale"];
function normalizeSettings(row) {
  const d = DEFAULT_ASSISTANT_SETTINGS;
  if (!row) return { ...d, sections: normalizeSections(null) };
  const str = (v) => typeof v === "string" && v ? v : null;
  return {
    enabled: row.enabled === true,
    consented_at: str(row.consented_at),
    key_hint: str(row.key_hint),
    model: str(row.model),
    sections: normalizeSections(row.sections),
    include_private: row.include_private === true,
    tone: TONES.includes(row.tone) ? row.tone : d.tone,
    dot_side: row.dot_side === "left" ? "left" : "right",
    proactive: row.proactive === true
  };
}

// lib/assistant/queries.ts
var TASK_COLUMNS = "id, title, notes, date, time, duration_min, due_date, window_start, attention, status, completed_at, original_date, created_at, deleted_at";
var EVENT_COLUMNS = "id, title, notes, location, start_at, end_at, all_day, start_date, end_date, tz, rrule, area_id, attention, source, kind, gcal_calendar_id, gcal_event_id, gcal_etag, icloud_calendar_id, icloud_href, icloud_etag, lesson, is_private, deleted_at, created_at, updated_at";
function check(result) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
async function readAgenda(db, owner, tz, today, range, cfg) {
  const { from, to } = range;
  const tasks = cfg.tasks.read ? await readTasks(db, owner, today, range) : [];
  const events = cfg.events.read ? await readEvents(db, owner, range) : { events: [], exceptions: [], overrides: [], occurrenceOverrides: [] };
  const agenda = buildAgenda({ from, to }, today, tz, tasks, events.events, events.exceptions, events.overrides, events.occurrenceOverrides);
  return withOmitted(agenda, omittedLabels(cfg, ["tasks", "events"]));
}
async function readTasks(db, owner, today, { from, to }) {
  const q = () => db.from("tasks").select(TASK_COLUMNS).eq("owner_id", owner).eq("is_private", false).is("deleted_at", null);
  const [inRange, open] = await Promise.all([
    q().gte("date", from).lte("date", to).limit(1e3),
    // Rimaste indietro e nel periodo: le aperte senza giorno o di un giorno passato.
    q().eq("status", "open").or(`date.is.null,date.lt.${today}`).limit(500)
  ]);
  return [...new Map([...check(inRange), ...check(open)].map((t) => [t.id, t])).values()];
}
async function readEvents(db, owner, { from, to }) {
  const s = new Date((/* @__PURE__ */ new Date(`${from}T00:00:00Z`)).getTime() - 864e5).toISOString();
  const e = new Date((/* @__PURE__ */ new Date(`${to}T00:00:00Z`)).getTime() + 2 * 864e5).toISOString();
  const events = check(
    await db.from("events").select(EVENT_COLUMNS).eq("owner_id", owner).eq("is_private", false).is("deleted_at", null).or(`rrule.not.is.null,and(start_at.lt.${e},or(end_at.gt.${s},start_at.gte.${s})),and(start_date.lte.${to},or(end_date.gte.${from},start_date.gte.${from}))`).limit(2e3)
  );
  const overrides = check(
    await db.from("event_overrides").select("id, event_id, changed, title, notes, location, start_at, end_at, area_id, attention, base_etag, updated_at, hidden").eq("owner_id", owner)
  );
  const moved = overrideIdsMovedInto(overrides, new Set(events.map((ev) => ev.id)), s, e);
  if (moved.length) {
    events.push(...check(await db.from("events").select(EVENT_COLUMNS).eq("owner_id", owner).eq("is_private", false).is("deleted_at", null).in("id", moved)));
  }
  const occurrenceOverrides = check(
    await db.from("event_occurrence_overrides").select("id, event_id, original_start, new_start_at, new_end_at, base_etag, updated_at, hidden").eq("owner_id", owner)
  );
  const recurring = events.filter((ev) => ev.rrule).map((ev) => ev.id);
  const exceptions = recurring.length ? check(await db.from("event_exceptions").select("id, event_id, original_start, cancelled, new_start_at, new_end_at").eq("owner_id", owner).in("event_id", recurring)) : [];
  return { events, exceptions, overrides, occurrenceOverrides };
}
async function readLists(db, owner, cfg) {
  const [shopping, wishlist] = await Promise.all([
    cfg.shopping.read ? db.from("shopping_items").select("name, quantity, department, urgent").eq("owner_id", owner).eq("checked", false).is("deleted_at", null).order("created_at") : Promise.resolve({ data: [], error: null }),
    cfg.wishlist.read ? db.from("wishlist_items").select("name, brand, category, price_amount, price_currency, price_is_estimate, interest, url").eq("owner_id", owner).eq("status", "wanted").is("deleted_at", null).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null })
  ]);
  return withOmitted(buildLists(check(shopping), check(wishlist)), omittedLabels(cfg, ["shopping", "wishlist"]));
}
async function readMeals(db, owner, range) {
  const rows = check(
    await db.from("meal_plans").select("date, slot, name, prep_mode, eaten_out, prepared").eq("owner_id", owner).gte("date", range.from).lte("date", range.to).order("date")
  );
  return { from: range.from, to: range.to, meals: rows.map((m) => ({ date: m.date, slot: m.slot, name: m.eaten_out && !m.name ? "(mangiato fuori)" : m.name, ready: m.prep_mode === "ready", prepared: m.prepared, eaten_out: m.eaten_out })) };
}
async function readMovies(db, owner) {
  const rows = check(
    await db.from("movies").select("title, year, genres, status, watched_at, rating, liked, cinema").eq("owner_id", owner).order("created_at", { ascending: false }).limit(300)
  );
  return {
    to_watch: rows.filter((m) => m.status === "to_watch").map((m) => ({ title: m.title, year: m.year, genres: m.genres, cinema: m.cinema })),
    watched: rows.filter((m) => m.status === "watched").sort((a, b) => (b.watched_at ?? "").localeCompare(a.watched_at ?? "")).slice(0, 30).map((m) => ({ title: m.title, year: m.year, watched_at: m.watched_at, rating: m.rating, liked: m.liked }))
  };
}
async function readWardrobe(db, owner, today) {
  const [items2, outfits, plans] = await Promise.all([
    db.from("wardrobe_items").select("id, name, category, subcategory, colors, seasons, styles, occasions, brand, warmth, status, favorite").eq("owner_id", owner).is("deleted_at", null).limit(400),
    db.from("outfits").select("id, name, item_ids, occasions, favorite").eq("owner_id", owner).is("deleted_at", null).limit(100),
    db.from("outfit_plans").select("date, label, outfit_id, item_ids").eq("owner_id", owner).gte("date", today).order("date").limit(60)
  ]);
  return { items: check(items2), outfits: check(outfits), planned: check(plans) };
}
async function readProposalContext(db, owner, tool, today) {
  if (tool === "propose_meal") {
    const rows = check(await db.from("meal_plans").select("date, slot").eq("owner_id", owner).gte("date", today));
    return { existingMeals: rows };
  }
  if (tool === "propose_movie") {
    const rows = check(await db.from("movies").select("title, year").eq("owner_id", owner).limit(1e3));
    return { existingMovies: rows };
  }
  if (tool === "propose_outfit") {
    const rows = check(await db.from("wardrobe_items").select("id, name, category").eq("owner_id", owner).is("deleted_at", null).limit(1e3));
    return { wardrobe: rows };
  }
  return {};
}
export {
  MAX_TOOL_ROUNDS,
  WRITE_SECTION,
  buildInstructions,
  chatModels,
  cleanMessages,
  extractText,
  extractToolCalls,
  followUpInput,
  isPlausibleApiKey,
  isWriteTool,
  keyHint,
  localDateString,
  normalizeSettings,
  parseRange,
  parseToolArgs,
  pickDefaultModel,
  planProposal,
  readAgenda,
  readLists,
  readMeals,
  readMovies,
  readProposalContext,
  readWardrobe,
  toolOutput,
  toolsFor
};
