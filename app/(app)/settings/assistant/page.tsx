"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Field, Segmented, inputClass } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/page-header";
import {
  AssistantError,
  assistantErrorMessage,
  invalidateAssistantSettings,
  listChatModels,
  removeApiKey,
  saveApiKey,
  useAssistantSettings,
  useSaveAssistantSettings,
} from "@/lib/assistant/client";
import { ASSISTANT_SECTIONS, setAccess, setAll, type AssistantSectionId, type WriteMode } from "@/lib/assistant/sections";
import { isPlausibleApiKey } from "@/lib/assistant/prompt";
import type { AssistantSettings, AssistantTone, DotSide } from "@/lib/assistant/settings";

type Status = { text: string; tone: "ok" | "warn" } | null;

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p role="status" aria-live="polite" className={`text-sm ${status.tone === "ok" ? "text-accent" : "text-gold"}`}>
      {status.text}
    </p>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="label-mono">{title}</h2>
      <div className="flex flex-col gap-3 border-t border-line pt-4">{children}</div>
      {note ? <p className="text-xs leading-relaxed text-text-3">{note}</p> : null}
    </section>
  );
}

function Toggle({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm has-[:disabled]:cursor-default has-[:disabled]:opacity-50">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-(--accent-fill)" />
      <span className="flex flex-col">
        <span>{label}</span>
        {hint ? <span className="text-xs text-text-3">{hint}</span> : null}
      </span>
    </label>
  );
}

export default function AssistantPage() {
  const query = useAssistantSettings();
  const settings = query.data;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-5 py-5 md:px-10 md:py-7">
      <Link href="/settings" className="-ml-2 flex min-h-11 items-center self-start rounded-xl px-2 text-sm text-text-2 hover:text-text">
        ← Impostazioni
      </Link>
      <PageHeader eyebrow="Impostazioni" title="Assistente" muted="dot" />
      {query.isPending ? (
        <p className="text-sm text-text-3" aria-busy="true">
          Carico…
        </p>
      ) : query.isError || !settings ? (
        <p role="alert" className="text-sm text-gold">
          Non riesco a leggere le impostazioni. Controlla la connessione e riprova.
        </p>
      ) : !settings.consented_at ? (
        <Consent />
      ) : (
        <Panel settings={settings} />
      )}
    </div>
  );
}

/* ---------------- Consenso ---------------- */
function Consent() {
  const save = useSaveAssistantSettings();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  async function give() {
    setBusy(true);
    setStatus(null);
    try {
      await save({ consented_at: new Date().toISOString(), enabled: true });
    } catch {
      setStatus({ text: "Non sono riuscito a salvare il consenso. Controlla la connessione e riprova.", tone: "warn" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Prima di iniziare">
      <p className="text-sm leading-relaxed text-text-2">
        Il dot è un assistente che compare in basso e risponde alle tue domande. È spento finché non dai il consenso, e puoi toglierlo quando vuoi.
      </p>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-text-2">
        <li>Funziona con un servizio esterno, OpenAI, tramite la tua chiave API personale: i messaggi che scrivi al dot partono verso OpenAI.</li>
        <li>Quando chiedi qualcosa sulla tua agenda o sulle liste, il dot legge solo ciò che serve e lo manda a OpenAI per rispondere: titoli, note, luoghi e orari di attività ed eventi, articoli della Spesa e Acquisti, pasti, film con voti e capi del Guardaroba (solo testi).</li>
        <li>Con il consenso, il dot potrà leggere tutte le sezioni che lasci accese, tranne Medicine e Log, che restano spente finché non le accendi tu. Gli elementi riservati non si leggono mai.</li>
        <li>Il dot legge attività, eventi, Spesa, Acquisti, Pasti, Film e Guardaroba (solo testi, mai foto) e può aggiungervi cose nuove: attività, eventi, articoli, prodotti, pasti, film e outfit pianificati. Modificare o eliminare ciò che c&apos;è già e le altre sezioni arrivano con i prossimi aggiornamenti, sempre con le scelte che fai qui.</li>
        <li>Per ogni sezione scegli cosa può leggere, cosa può modificare e se chiede conferma. Ogni aggiunta ha sempre Annulla.</li>
        <li>La chiave resta custodita sul server e non torna mai nell&apos;app.</li>
      </ul>
      <div>
        <Button variant="primary" onClick={give} disabled={busy}>
          Do il consenso
        </Button>
      </div>
      <StatusLine status={status} />
    </Section>
  );
}

/* ---------------- Pannello ---------------- */
function Panel({ settings }: { settings: AssistantSettings }) {
  const save = useSaveAssistantSettings();
  const [status, setStatus] = useState<Status>(null);

  async function update(patch: Partial<AssistantSettings>) {
    setStatus(null);
    try {
      await save(patch);
    } catch {
      setStatus({ text: "Non sono riuscito a salvare. Controlla la connessione e riprova.", tone: "warn" });
    }
  }

  return (
    <>
      <Section title="Assistente">
        <Toggle
          id="assistant-enabled"
          label="Assistente acceso"
          hint={settings.key_hint ? "Il dot compare in basso in ogni schermata." : "Il dot compare quando colleghi la chiave API."}
          checked={settings.enabled}
          onChange={(enabled) => update({ enabled })}
        />
        <StatusLine status={status} />
      </Section>
      <ConnectionSection settings={settings} />
      <AccessSection settings={settings} update={update} />
      <BehaviourSection settings={settings} update={update} />
      <RevokeSection />
    </>
  );
}

/* ---------------- Collegamento ---------------- */
function ConnectionSection({ settings }: { settings: AssistantSettings }) {
  const qc = useQueryClient();
  const save = useSaveAssistantSettings();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [models, setModels] = useState<string[] | null>(null);

  const linked = !!settings.key_hint;

  async function act(run: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const text = await run();
      setStatus(text ? { text, tone: "ok" } : null);
    } catch (e) {
      setStatus({ text: assistantErrorMessage(e instanceof AssistantError ? e.code : "network"), tone: "warn" });
    } finally {
      await invalidateAssistantSettings(qc);
      setBusy(false);
    }
  }

  const connect = (e: FormEvent) => {
    e.preventDefault();
    return act(async () => {
      await saveApiKey(key.trim());
      setKey("");
      return "Chiave collegata. Il dot è pronto.";
    });
  };

  const remove = () =>
    act(async () => {
      await removeApiKey();
      setModels(null);
      return "Chiave rimossa dal server. Il dot non compare più.";
    });

  const loadModels = () =>
    act(async () => {
      setModels(await listChatModels());
      return null;
    });

  return (
    <Section
      title="Collegamento a OpenAI"
      note="Usa la chiave API di OpenAI, a consumo e separata dall'abbonamento ChatGPT: le richieste del dot si pagano sul tuo account OpenAI. L'accesso con l'abbonamento ChatGPT richiede un'approvazione di OpenAI per le app ospitate e sarà aggiunto se arriva."
    >
      {linked ? (
        <>
          <div className="flex min-h-9 items-center justify-between gap-4 text-sm">
            <span className="text-text-2">Chiave</span>
            <span className="font-mono text-accent">…{settings.key_hint}</span>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Modello" htmlFor="assistant-model">
              <select
                id="assistant-model"
                value={settings.model ?? ""}
                disabled={busy}
                onChange={(e) => act(async () => (await save({ model: e.target.value }), "Modello cambiato."))}
                className={inputClass}
              >
                {[...new Set([settings.model, ...(models ?? [])].filter((m): m is string => !!m))].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </Field>
            {models === null ? (
              <Button onClick={loadModels} disabled={busy}>
                Mostra i modelli
              </Button>
            ) : null}
          </div>
          <div>
            <Button onClick={remove} disabled={busy}>
              Rimuovi la chiave
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={connect} className="flex flex-col gap-3">
          <Field label="Chiave API di OpenAI" htmlFor="assistant-key">
            <input
              id="assistant-key"
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="sk-…"
              className={`${inputClass} font-mono`}
            />
          </Field>
          <p className="text-xs leading-relaxed text-text-3">La crei su platform.openai.com › API keys. Viene provata con OpenAI, poi custodita sul server: non si rilegge più.</p>
          <div>
            <Button type="submit" variant="primary" disabled={busy || !isPlausibleApiKey(key)}>
              Collega
            </Button>
          </div>
        </form>
      )}
      <StatusLine status={status} />
    </Section>
  );
}

/* ---------------- Cosa può fare ---------------- */
const MODE_OPTIONS: { value: WriteMode; label: string }[] = [
  { value: "confirm", label: "Chiede conferma" },
  { value: "direct", label: "Subito, con Annulla" },
];

function AccessSection({ settings, update }: { settings: AssistantSettings; update: (p: Partial<AssistantSettings>) => Promise<void> }) {
  const cfg = settings.sections;
  return (
    <Section
      title="Cosa può fare il dot"
      note="Per ogni sezione scegli se il dot può leggere e se può modificare. Oggi sa leggere e aggiungere in Attività, Eventi, Spesa, Acquisti, Pasti, Film e Guardaroba; modificare, eliminare e le altre sezioni valgono man mano che impara a usarle. Medicine e Log contengono dati di salute e personali, perciò partono spente."
    >
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => update({ sections: setAll(cfg, true) })}>Accendi tutto</Button>
        <Button onClick={() => update({ sections: setAll(cfg, false) })}>Spegni tutto</Button>
      </div>
      <ul className="flex flex-col divide-y divide-line">
        {ASSISTANT_SECTIONS.map((s) => {
          const a = cfg[s.id];
          const change = (patch: Partial<typeof a>) => update({ sections: setAccess(cfg, s.id as AssistantSectionId, patch) });
          return (
            <li key={s.id} className="flex flex-col gap-1 py-3">
              <div className="flex flex-col">
                <span className="text-sm">{s.label}</span>
                <span className="text-xs text-text-3">{s.hint}</span>
              </div>
              <div className="flex flex-wrap gap-x-6">
                <Toggle id={`assistant-read-${s.id}`} label="Legge" checked={a.read} onChange={(read) => change({ read })} />
                <Toggle id={`assistant-write-${s.id}`} label="Modifica" checked={a.write} onChange={(write) => change({ write })} />
              </div>
              {a.write ? (
                <Segmented label={`${s.label}: come modifica`} value={a.mode} options={MODE_OPTIONS} onChange={(mode) => change({ mode })} />
              ) : null}
            </li>
          );
        })}
      </ul>
      <Toggle
        id="assistant-private"
        label="Includi gli elementi riservati"
        hint="Per ora le attività e gli eventi riservati restano sempre fuori dal dot, come per il GPT di ChatGPT."
        checked={false}
        disabled
        onChange={() => undefined}
      />
    </Section>
  );
}

/* ---------------- Aspetto e comportamento ---------------- */
const SIDE_OPTIONS: { value: DotSide; label: string }[] = [
  { value: "right", label: "A destra" },
  { value: "left", label: "A sinistra" },
];
const TONE_OPTIONS: { value: AssistantTone; label: string }[] = [
  { value: "amichevole", label: "Cordiale" },
  { value: "sintetico", label: "Sintetico" },
  { value: "formale", label: "Formale" },
];

function BehaviourSection({ settings, update }: { settings: AssistantSettings; update: (p: Partial<AssistantSettings>) => Promise<void> }) {
  return (
    <Section title="Aspetto e tono">
      <Segmented label="Posizione del dot" value={settings.dot_side} options={SIDE_OPTIONS} onChange={(dot_side) => update({ dot_side })} />
      <Segmented label="Tono delle risposte" value={settings.tone} options={TONE_OPTIONS} onChange={(tone) => update({ tone })} />
      <Toggle
        id="assistant-proactive"
        label="Suggerimenti proattivi"
        hint="La prima volta che apri il dot in un giorno, ti fa il riepilogo: scadenze, attività indietro, eventi di oggi e domani. Una sola richiesta al giorno a OpenAI, solo quando apri il dot; mai notifiche."
        checked={settings.proactive}
        onChange={(proactive) => update({ proactive })}
      />
    </Section>
  );
}

/* ---------------- Revoca ---------------- */
function RevokeSection() {
  const qc = useQueryClient();
  const save = useSaveAssistantSettings();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  async function revoke() {
    setBusy(true);
    setStatus(null);
    try {
      await removeApiKey();
      await save({ consented_at: null, enabled: false });
    } catch (e) {
      setStatus({ text: assistantErrorMessage(e instanceof AssistantError ? e.code : "network"), tone: "warn" });
      setBusy(false);
      return;
    }
    await invalidateAssistantSettings(qc);
  }

  return (
    <Section title="Consenso" note="Revocando il consenso il dot sparisce e la chiave viene tolta dal server. Le scelte per sezione restano.">
      {sure ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-text-2">Togliere il consenso e la chiave?</span>
          <Button onClick={revoke} disabled={busy}>
            Sì, revoca
          </Button>
          <Button variant="quiet" onClick={() => setSure(false)} disabled={busy}>
            Annulla
          </Button>
        </div>
      ) : (
        <div>
          <Button onClick={() => setSure(true)}>Revoca il consenso</Button>
        </div>
      )}
      <StatusLine status={status} />
    </Section>
  );
}
