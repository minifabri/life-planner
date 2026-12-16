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

// lib/assistant/tools.ts
var READABLE_NOW = ["tasks", "events", "shopping", "wishlist"];
function readableNow(cfg) {
  return READABLE_NOW.filter((id) => cfg[id].read);
}
var MAX_TOOL_ROUNDS = 4;
var MAX_OUTPUT_CHARS = 24e3;
var DATE = { type: "string", description: "Data nel formato AAAA-MM-GG." };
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
  const text = JSON.stringify(value);
  if (text.length <= MAX_OUTPUT_CHARS) return text;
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
    "Non modifichi nulla nell'app: non puoi aggiungere, spostare n\xE9 eliminare. Se te lo chiedono, spiega che per ora puoi solo leggere e indica dove farlo nell'app.",
    "Non inventare mai elementi, date, orari o prezzi che non hai letto con uno strumento: se non lo sai, dillo apertamente."
  ];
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
    const text = content.trim().slice(0, MAX_CHARS);
    if (text) out.push({ role, content: text });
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
var UNIT = "kg|hg|g|gr|l|lt|ml|cl|pz|conf|confezioni|confezione|bottiglie|bottiglia|lattine|lattina|vasetti|vasetto|pacchi|pacco|scatole|scatola";
var NUMBER = "\\d+(?:[.,]\\d+)?";
var LEADING = new RegExp(`^(${NUMBER})\\s*(?:(${UNIT})\\b\\.?\\s*(?:di\\s+|d')?|\\s+)(\\S.*)$`, "i");
var TRAILING_TIMES = new RegExp(`^(.*\\S)\\s+(?:x\\s*(\\d+)|(\\d+)\\s*x)$`, "i");
var TRAILING_UNIT = new RegExp(`^(.*\\S)\\s+(${NUMBER})\\s*(${UNIT})\\.?$`, "i");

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
function formatPrice(amount, currency, estimate) {
  if (amount === null) return null;
  const number = new Intl.NumberFormat("it-IT", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
  const unit = !currency || currency === "EUR" ? "\u20AC" : currency;
  return `${estimate ? "~ " : ""}${number} ${unit}`;
}

// lib/chatgpt/actions.ts
var MAX_AGENDA_DAYS = 31;
var fail = (error) => ({ ok: false, error });
function isLocalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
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
export {
  MAX_TOOL_ROUNDS,
  buildInstructions,
  chatModels,
  cleanMessages,
  extractText,
  extractToolCalls,
  followUpInput,
  isPlausibleApiKey,
  keyHint,
  localDateString,
  normalizeSettings,
  parseRange,
  parseToolArgs,
  pickDefaultModel,
  readAgenda,
  readLists,
  toolOutput,
  toolsFor
};
