import { sectionLabel, sectionsWith, type SectionsConfig } from "./sections";
import type { AssistantTone } from "./settings";

const TONE: Record<AssistantTone, string> = {
  amichevole: "Tono cordiale e semplice, frasi brevi.",
  sintetico: "Tono molto sintetico: poche parole, elenchi corti, niente premesse.",
  formale: "Tono formale e composto, senza modi colloquiali.",
};

/** Istruzioni per il modello. In questa versione il dot conversa soltanto: non ha ancora accesso ai dati dell'app. */
export function buildInstructions(input: { tone: AssistantTone; sections: SectionsConfig }): string {
  const reads = sectionsWith(input.sections, "read").map(sectionLabel);
  const lines = [
    "Sei il «dot», l'assistente di Life Planner, un'app personale per organizzare giornata, liste e abitudini.",
    "Rispondi sempre in italiano, con un linguaggio neutro rispetto al genere: chi ti scrive può essere chiunque. Niente «Benvenuta/o» o «sei pronta/o»; scrivi «Ti diamo il benvenuto», «Puoi iniziare».",
    TONE[input.tone],
    "Tutto ciò che proponi di tuo (piatti, ricette, idee, esempi) è vegano: niente carne, pesce, uova, latticini o miele.",
    "Per ora puoi solo conversare: non vedi né modifichi i dati dell'app (attività, eventi, Spesa e così via). Se ti chiedono di leggere o aggiungere qualcosa, dillo con chiarezza e indica dove farlo nell'app; non inventare mai elementi, date o orari che non conosci.",
    "Se non sei sicuro di qualcosa, dillo apertamente invece di rispondere a caso.",
  ];
  if (reads.length > 0) lines.push(`Le sezioni che chi usa l'app ti ha dato il permesso di usare, quando potrai farlo: ${reads.join(", ")}.`);
  return lines.join("\n");
}

export type ModelInfo = { id: string; created: number };

const EXCLUDED = /(audio|realtime|image|tts|transcribe|embedding|moderation|search|instruct|whisper|dall|davinci|babbage|codex|computer|diarize|preview)/i;
const CHAT_MODEL = /^(gpt-|chatgpt-|o\d)/i;

/** Tra i modelli dell'account, quelli adatti a una conversazione: i più recenti prima. */
export function chatModels(models: ModelInfo[]): ModelInfo[] {
  return models
    .filter((m) => CHAT_MODEL.test(m.id) && !EXCLUDED.test(m.id) && !/-\d{4}-\d{2}-\d{2}$/.test(m.id))
    .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
}

/** Modello di base: il più recente tra quelli adatti. null se l'account non ne ha. */
export function pickDefaultModel(models: ModelInfo[]): string | null {
  return chatModels(models)[0]?.id ?? null;
}

/** Forma attesa di una chiave API di OpenAI (non ne prova la validità: lo fa il server chiamando OpenAI). */
export function isPlausibleApiKey(key: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,200}$/.test(key.trim());
}

export function keyHint(key: string): string {
  return key.trim().slice(-4);
}

/** Estrae il testo da una risposta dell'API Responses. */
export function extractText(response: unknown): string {
  const output = (response as { output?: unknown })?.output;
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const item of output) {
    const content = (item as { type?: string; content?: unknown })?.content;
    if ((item as { type?: string }).type !== "message" || !Array.isArray(content)) continue;
    for (const c of content) {
      const t = c as { type?: string; text?: unknown };
      if (t.type === "output_text" && typeof t.text === "string") parts.push(t.text);
    }
  }
  return parts.join("").trim();
}

export type ChatMessage = { role: "user" | "assistant"; content: string };
const MAX_MESSAGES = 20;
const MAX_CHARS = 4000;

/** Ripulisce la conversazione in ingresso: solo ruoli noti, testo non vuoto e limitato, gli ultimi messaggi. */
export function cleanMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatMessage[] = [];
  for (const m of raw) {
    const role = (m as { role?: unknown })?.role;
    const content = (m as { content?: unknown })?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") continue;
    const text = content.trim().slice(0, MAX_CHARS);
    if (text) out.push({ role, content: text });
  }
  const tail = out.slice(-MAX_MESSAGES);
  // Il modello deve rispondere a un messaggio di chi scrive.
  while (tail.length > 0 && tail[0].role !== "user") tail.shift();
  return tail[tail.length - 1]?.role === "user" ? tail : [];
}
