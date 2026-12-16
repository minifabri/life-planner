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
function sectionsWith(cfg, kind) {
  return IDS.filter((id) => cfg[id][kind]);
}
function sectionLabel(id) {
  return ASSISTANT_SECTIONS.find((s) => s.id === id).label;
}

// lib/assistant/prompt.ts
var TONE = {
  amichevole: "Tono cordiale e semplice, frasi brevi.",
  sintetico: "Tono molto sintetico: poche parole, elenchi corti, niente premesse.",
  formale: "Tono formale e composto, senza modi colloquiali."
};
function buildInstructions(input) {
  const reads = sectionsWith(input.sections, "read").map(sectionLabel);
  const lines = [
    "Sei il \xABdot\xBB, l'assistente di Life Planner, un'app personale per organizzare giornata, liste e abitudini.",
    "Rispondi sempre in italiano, con un linguaggio neutro rispetto al genere: chi ti scrive pu\xF2 essere chiunque. Niente \xABBenvenuta/o\xBB o \xABsei pronta/o\xBB; scrivi \xABTi diamo il benvenuto\xBB, \xABPuoi iniziare\xBB.",
    TONE[input.tone],
    "Tutto ci\xF2 che proponi di tuo (piatti, ricette, idee, esempi) \xE8 vegano: niente carne, pesce, uova, latticini o miele.",
    "Per ora puoi solo conversare: non vedi n\xE9 modifichi i dati dell'app (attivit\xE0, eventi, Spesa e cos\xEC via). Se ti chiedono di leggere o aggiungere qualcosa, dillo con chiarezza e indica dove farlo nell'app; non inventare mai elementi, date o orari che non conosci.",
    "Se non sei sicuro di qualcosa, dillo apertamente invece di rispondere a caso."
  ];
  if (reads.length > 0) lines.push(`Le sezioni che chi usa l'app ti ha dato il permesso di usare, quando potrai farlo: ${reads.join(", ")}.`);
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
export {
  buildInstructions,
  chatModels,
  cleanMessages,
  extractText,
  isPlausibleApiKey,
  keyHint,
  normalizeSettings,
  pickDefaultModel
};
