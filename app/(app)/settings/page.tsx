"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabase } from "@/lib/supabase/client";
import { sync } from "@/lib/sync/engine";
import { DEFAULT_WEEK_END_HOUR, DEFAULT_WEEK_START_HOUR } from "@/lib/calendar/view";
import { forgetCachedData, forgetEverything } from "@/lib/sync/persister";
import { useAuth } from "@/components/auth/auth-provider";
import { Field, inputClass } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/page-header";
import { useStartTour } from "@/components/tour/tour-provider";
import { NewPasswordForm } from "@/components/auth/new-password-form";
import { ManageAccountsSection } from "@/components/settings/manage-accounts";
import { FriendsSection } from "@/components/settings/friends";
import { InstallHint } from "@/components/pwa/install-hint";
import { TOUR_LABEL, type TourId } from "@/lib/tour/tour";
import { createExport, deleteAccount, deliverExport } from "@/lib/data/export";
import { useProfile } from "@/lib/data/hooks";
import { searchPlaces, useWeatherPlace } from "@/lib/data/weather";
import { useLogUnlocked } from "@/lib/data/log-hooks";
import { DEFAULT_PREFS } from "@/lib/reminders/defaults";
import type { NotificationPrefs } from "@/lib/supabase/types";
import { DEFAULT_EVENING_TIME } from "@/lib/today/overview";
import { applyTheme, readTheme, type Theme } from "@/lib/theme";
import type { PlaceResult } from "@/lib/weather/forecast";
import { useGcalCalendars } from "@/lib/gcal/hooks";
import { useIcloudAccount } from "@/lib/icloud/hooks";
import { useImayogaAccount, useImayogaConfigured } from "@/lib/imayoga/hooks";
import { connectImayoga, disconnectImayoga, imayogaErrorMessage, syncImayoga } from "@/lib/imayoga/sync";
import { useHealthLink } from "@/lib/health/hooks";
import { createHealthToken, healthEndpoint, revokeHealthLink } from "@/lib/health/link";
import { useChatgptLink } from "@/lib/chatgpt/hooks";
import { GPT_INSTRUCTIONS } from "@/lib/chatgpt/instructions";
import { chatgptSchemaUrl, createChatgptToken, revokeChatgptLink } from "@/lib/chatgpt/link";
import {
  checkPushSupport,
  currentPlatform,
  currentSubscription,
  isAndroid,
  isIOS,
  isStandalone,
  scheduleTestNotification,
  subscribeToPush,
  type PushSupport,
} from "@/lib/push/subscribe";
import {
  forgetLock,
  hasLockCredential,
  platformAuthenticatorAvailable,
  registerLock,
  verifyLock,
} from "@/lib/lock/webauthn";

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-5 py-5 md:px-10 md:py-7">
      <PageHeader eyebrow="Impostazioni" title="Preferenze" />
      <ThemeSection />
      <GuideSection />
      <DaySection />
      <WeatherSection />
      <MoviesCreditsSection />
      <NotificationsSection />
      <LockSection />
      <CalendarsSection />
      <WeekHoursSection />
      <ImayogaSection />
      <WorkoutsSection />
      <HealthSection />
      <AssistantSection />
      <ChatgptSection />
      <TemplatesSection />
      <DataSection />
      <FriendsSection />
      <ManageAccountsSection />
      <AccountSection />
      <DeleteAccountSection />
    </div>
  );
}

function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="label-mono">{title}</h2>
      <div className="flex flex-col gap-3 border-t border-line pt-4">{children}</div>
      {note ? <p className="text-xs leading-relaxed text-text-3">{note}</p> : null}
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-4 text-sm">
      <span className="text-text-2">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

function Button({ children, onClick, primary, disabled }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-xl px-4 text-sm transition-colors disabled:opacity-40 ${
        primary ? "bg-accent-fill font-medium text-on-accent" : "border border-line-2 text-text hover:bg-surface-2"
      }`}
    >
      {children}
    </button>
  );
}

function Status({ text, tone = "neutral" }: { text: string | null; tone?: "neutral" | "ok" | "warn" }) {
  if (!text) return null;
  const color = tone === "ok" ? "text-accent" : tone === "warn" ? "text-gold" : "text-text-2";
  return (
    <p role="status" aria-live="polite" className={`text-sm ${color}`}>
      {text}
    </p>
  );
}

/* ---------------- Guida ---------------- */
const SECTION_TOURS = (Object.keys(TOUR_LABEL) as TourId[]).filter((id) => id !== "intro");

function GuideSection() {
  const startTour = useStartTour();
  return (
    <Section
      title="Guida"
      note="Il tour iniziale mostra su Oggi, passo per passo, le cose principali del planner. Ogni sezione ha anche un breve tour suo, che parte la prima volta che la apri."
    >
      <div className="self-start">
        <Button onClick={() => startTour("intro")}>Rivedi il tour iniziale</Button>
      </div>
      <div role="group" aria-labelledby="guide-sections" className="flex flex-col gap-2">
        <p id="guide-sections" className="text-xs text-text-2">
          Rivedi il tour di una sezione
        </p>
        <div className="flex flex-wrap gap-2">
          {SECTION_TOURS.map((id) => (
            <Button key={id} onClick={() => startTour(id)}>
              {TOUR_LABEL[id]}
            </Button>
          ))}
        </div>
      </div>
    </Section>
  );
}

/* ---------------- Tema ---------------- */
function ThemeSection() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  function apply(t: Theme) {
    setTheme(t);
    applyTheme(t);
    getSupabase().from("profiles").update({ theme: t }).neq("theme", t).then(() => {});
  }
  return (
    <Section title="Aspetto">
      <div role="group" aria-label="Tema" className="flex gap-0.5 self-start rounded-xl border border-line bg-surface p-[3px]">
        {(["dark", "light"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={theme === t}
            onClick={() => apply(t)}
            className={`min-h-9 rounded-[9px] px-4 text-[13px] ${theme === t ? "bg-surface-2 text-text" : "text-text-2"}`}
          >
            {t === "dark" ? "Scuro" : "Chiaro"}
          </button>
        ))}
      </div>
    </Section>
  );
}

/* ---------------- Mattino e sera ---------------- */
function DaySection() {
  const profile = useProfile();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<{ name?: string; evening?: string }>({});
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const name = draft.name ?? profile?.display_name ?? "";
  const evening = draft.evening ?? profile?.evening_review_time?.slice(0, 5) ?? DEFAULT_EVENING_TIME;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    const { error } = await getSupabase()
      .from("profiles")
      .update({ display_name: name.trim() || null, evening_review_time: evening })
      .eq("owner_id", profile!.owner_id);
    if (error) return setStatus({ text: "Non salvato: serve la connessione.", tone: "warn" });
    await qc.invalidateQueries({ queryKey: ["profile"] });
    setDraft({});
    setStatus({ text: "Salvato.", tone: "ok" });
  }

  return (
    <Section
      title="Mattino e sera"
      note="In cima a Oggi trovi la panoramica della giornata; dall'ora indicata, la revisione di ciò che è rimasto aperto. Chiuse, tornano il giorno dopo."
    >
      <form onSubmit={save} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <Field label="Come ti chiamo" htmlFor="profile-name">
            <input
              id="profile-name"
              type="text"
              autoComplete="given-name"
              maxLength={40}
              value={name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className={inputClass}
            />
          </Field>
          <Field label="Revisione della sera dalle" htmlFor="profile-evening">
            <input
              id="profile-evening"
              type="time"
              required
              value={evening}
              onChange={(e) => setDraft({ ...draft, evening: e.target.value })}
              className={inputClass}
            />
          </Field>
        </div>
        <button
          type="submit"
          disabled={!profile}
          className="min-h-11 self-start rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:opacity-40"
        >
          Salva
        </button>
      </form>
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Meteo ---------------- */
/** Crediti obbligatori per i dati dei film (D81): TMDB e, per dove vederli, JustWatch. */
function MoviesCreditsSection() {
  return (
    <Section
      title="Film"
      note="Questo prodotto usa l'API di TMDB ma non è approvato né certificato da TMDB. I dati su dove vedere un film in Italia sono di JustWatch. TMDB riceve solo il titolo che cerchi o il numero del film, mai i tuoi dati."
    >
      <Row label="Dati dei film" value="TMDB" />
    </Section>
  );
}

function WeatherSection() {
  const profile = useProfile();
  const place = useWeatherPlace();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setBusy(true);
    setStatus(null);
    try {
      const found = await searchPlaces(query);
      setResults(found);
      if (found.length === 0) setStatus({ text: "Nessuna città con questo nome.", tone: "warn" });
    } catch {
      setResults(null);
      setStatus({ text: "Ricerca non riuscita: serve la connessione.", tone: "warn" });
    }
    setBusy(false);
  }

  async function choose(next: PlaceResult | null) {
    setStatus(null);
    const { error } = await getSupabase()
      .from("profiles")
      .update({ weather_city: next?.name ?? null, weather_lat: next?.latitude ?? null, weather_lon: next?.longitude ?? null })
      .eq("owner_id", profile!.owner_id);
    if (error) return setStatus({ text: "Non salvato: serve la connessione.", tone: "warn" });
    await qc.invalidateQueries({ queryKey: ["profile"] });
    setResults(null);
    setQuery("");
    setStatus({ text: next ? "Città salvata." : "Città tolta.", tone: "ok" });
  }

  return (
    <Section
      title="Meteo"
      note="Serve al Guardaroba: le Idee e gli outfit pianificati tengono conto della previsione per questa città, fino a 16 giorni. Dati di Open-Meteo.com, gratuito: riceve solo la città cercata e le sue coordinate."
    >
      <Row label="Città" value={place?.name ?? "Non impostata"} />
      <form onSubmit={search} className="flex flex-wrap items-end gap-3">
        <Field label={place ? "Cambia città" : "Cerca la tua città"} htmlFor="weather-city">
          <input
            id="weather-city"
            type="search"
            autoComplete="off"
            maxLength={60}
            placeholder="Es. Milano"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={inputClass}
          />
        </Field>
        <button
          type="submit"
          disabled={!profile || busy || query.trim().length < 2}
          className="min-h-11 rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:opacity-40"
        >
          Cerca
        </button>
      </form>
      {results && results.length > 0 ? (
        <ul aria-label="Città trovate" className="flex flex-col gap-1.5">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => void choose(r)}
                className="flex min-h-11 w-full items-center rounded-xl border border-line px-3 text-left text-sm text-text transition-colors hover:bg-surface-2"
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {place ? (
        <div>
          <Button onClick={() => void choose(null)}>Togli la città</Button>
        </div>
      ) : null}
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Notifiche ---------------- */
const PREF_KEYS = Object.keys(DEFAULT_PREFS) as (keyof NotificationPrefs)[];
type TimeKey = "morning_overview_time" | "quiet_start" | "quiet_end" | "meal_prep_reminder_time" | "medicine_morning_time" | "medicine_evening_time";
type ToggleKey = Exclude<keyof NotificationPrefs, TimeKey>;

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-(--accent-fill)" />
      <span className="flex flex-col">
        <span>{label}</span>
        {hint ? <span className="text-xs text-text-3">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Cosa notificare e quando: vale per tutti i dispositivi, si salva solo con la rete. */
function NotificationPrefsForm() {
  const profile = useProfile();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Partial<NotificationPrefs>>({});
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  // Un profilo rimasto in cache da prima di questo incremento non ha ancora questi campi.
  const value = <K extends keyof NotificationPrefs>(key: K): NotificationPrefs[K] => draft[key] ?? profile?.[key] ?? DEFAULT_PREFS[key];
  const time = (key: TimeKey) => value(key).slice(0, 5);
  const set = (patch: Partial<NotificationPrefs>) => {
    setDraft({ ...draft, ...patch });
    setStatus(null);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = Object.fromEntries(PREF_KEYS.map((k) => [k, value(k)]));
    const { error } = await getSupabase().from("profiles").update(row).eq("owner_id", profile!.owner_id);
    if (error) return setStatus({ text: "Non salvato: serve la connessione.", tone: "warn" });
    await qc.invalidateQueries({ queryKey: ["profile"] });
    setDraft({});
    setStatus({ text: "Salvato.", tone: "ok" });
  }

  const toggle = (key: ToggleKey, label: string, hint?: string) => (
    <Toggle id={`pref-${key}`} label={label} hint={hint} checked={value(key)} onChange={(v) => set({ [key]: v })} />
  );
  const timeField = (key: TimeKey, label: string) => (
    <Field label={label} htmlFor={`pref-${key}`}>
      <input id={`pref-${key}`} type="time" required value={time(key)} onChange={(e) => set({ [key]: e.target.value })} className={inputClass} />
    </Field>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-5 border-t border-line pt-4">
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-text-2">Cosa ti avvisa</legend>
        {toggle("notify_medium", "Attenzione media", "Un avviso all'orario; al mattino se non c'è un orario.")}
        {toggle("notify_high", "Attenzione alta", "Come sopra, più un richiamo il giorno prima.")}
        {toggle("notify_meal_prep", "Pasti da preparare", "La sera prima, se l'attività è ancora aperta.")}
        {toggle("notify_medicines", "Medicine", "All'orario della mattina e della sera, se c'è qualcosa da segnare. Senza nomi.")}
        {toggle("notify_morning", "Panoramica del mattino")}
        {toggle("notify_evening", "Revisione della sera", "Solo se resta qualcosa di aperto.")}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        {timeField("morning_overview_time", "Avvisi del mattino alle")}
        {timeField("meal_prep_reminder_time", "Avviso dei pasti alle")}
      </div>
      <div className="flex flex-wrap gap-3">
        {timeField("medicine_morning_time", "Medicine del mattino alle")}
        {timeField("medicine_evening_time", "Medicine della sera alle")}
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs text-text-2">Silenzio</legend>
        <div className="flex flex-wrap gap-3">
          {timeField("quiet_start", "Dalle")}
          {timeField("quiet_end", "Alle")}
        </div>
        {toggle("quiet_allow_high", "L'attenzione alta arriva comunque")}
        <p className="text-xs leading-relaxed text-text-3">
          Gli avvisi che cadono in questa fascia arrivano quando finisce. Con lo stesso orario di inizio e di fine il silenzio è spento.
        </p>
      </fieldset>
      <button
        type="submit"
        disabled={!profile}
        className="min-h-11 self-start rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:opacity-40"
      >
        Salva
      </button>
      <Status text={status?.text ?? null} tone={status?.tone} />
    </form>
  );
}

function NotificationsSection() {
  const [support] = useState<PushSupport | null>(() => (typeof window === "undefined" ? null : checkPushSupport()));
  const [env] = useState(() => (typeof window === "undefined" ? null : { platform: currentPlatform(), standalone: isStandalone() }));
  const [subscribed, setSubscribed] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone: "neutral" | "ok" | "warn" } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    currentSubscription().then((s) => setSubscribed(!!s));
  }, []);

  async function enable() {
    setBusy(true);
    setStatus(null);
    try {
      await subscribeToPush();
      setSubscribed(true);
      setStatus({ text: "Notifiche attive su questo dispositivo.", tone: "ok" });
    } catch (e) {
      setStatus({ text: `Non è stato possibile attivarle: ${(e as Error).message}`, tone: "warn" });
    } finally {
      setBusy(false);
    }
  }

  async function test(delay: number) {
    setBusy(true);
    try {
      const at = await scheduleTestNotification(delay);
      setStatus({
        text: `Prova pianificata per le ${at.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}. Chiudi l'app e aspetta: arriva entro un minuto da quell'orario.`,
        tone: "neutral",
      });
    } catch (e) {
      setStatus({ text: `Errore: ${(e as Error).message}`, tone: "warn" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Notifiche"
      note="Su iPhone le notifiche funzionano solo con l'app aggiunta alla schermata Home e aperta da lì; su Android arrivano anche dal browser, ma conviene installarla. Si attivano su ogni dispositivo; le preferenze valgono per tutti. Le registrazioni del Log non mandano avvisi."
    >
      {env ? <InstallHint platform={env.platform} standalone={env.standalone} /> : null}
      {support && !support.ok && support.reason === "denied" ? (
        <Status text="Le notifiche sono bloccate nelle impostazioni del dispositivo per questa app." tone="warn" />
      ) : null}
      {support && !support.ok && (support.reason === "no-sw" || support.reason === "no-push") ? (
        <Status text="Questo browser non supporta le notifiche push." tone="warn" />
      ) : null}

      <Row label="Stato" value={subscribed ? <span className="text-accent">Attive</span> : <span className="text-text-3">Non attive</span>} />
      <div className="flex flex-wrap gap-2">
        {!subscribed ? (
          <Button primary onClick={enable} disabled={busy || !support?.ok}>
            Attiva notifiche
          </Button>
        ) : (
          <>
            <Button onClick={() => test(60)} disabled={busy}>
              Prova tra 1 minuto
            </Button>
            <Button onClick={() => test(0)} disabled={busy}>
              Prova subito
            </Button>
          </>
        )}
      </div>
      <Status text={status?.text ?? null} tone={status?.tone} />
      <NotificationPrefsForm />
    </Section>
  );
}

/* ---------------- Blocco Log (spike S2) ---------------- */
function LockSection() {
  const { session } = useAuth();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [registered, setRegistered] = useState(() => typeof window !== "undefined" && hasLockCredential());
  const [status, setStatus] = useState<{ text: string; tone: "neutral" | "ok" | "warn" } | null>(null);

  useEffect(() => {
    platformAuthenticatorAvailable().then(setAvailable);
  }, []);

  async function register() {
    setStatus(null);
    try {
      await registerLock(session!.user.id, session!.user.email ?? "planner");
      setRegistered(true);
      setStatus({ text: "Face ID / Touch ID configurato. Ora prova lo sblocco.", tone: "ok" });
    } catch (e) {
      setStatus({ text: `Configurazione non riuscita: ${(e as Error).message}`, tone: "warn" });
    }
  }

  async function verify() {
    setStatus(null);
    try {
      const ok = await verifyLock();
      setStatus(ok ? { text: "Sblocco riuscito con verifica biometrica.", tone: "ok" } : { text: "Verifica non confermata.", tone: "warn" });
    } catch (e) {
      setStatus({ text: `Sblocco non riuscito: ${(e as Error).message}`, tone: "warn" });
    }
  }

  return (
    <Section
      title="Blocco del Log · test"
      note="Serve a proteggere l'apertura delle registrazioni sensibili. È una protezione dell'interfaccia, non cifratura. Su iPhone viene salvata una passkey nel portachiavi."
    >
      <Row
        label="Face ID / Touch ID"
        value={available === null ? "…" : available ? <span className="text-accent">Disponibile</span> : <span className="text-text-3">Non disponibile</span>}
      />
      <div className="flex flex-wrap gap-2">
        {!registered ? (
          <Button primary onClick={register} disabled={!available}>
            Configura
          </Button>
        ) : (
          <>
            <Button primary onClick={verify}>
              Prova lo sblocco
            </Button>
            <Button
              onClick={() => {
                forgetLock();
                setRegistered(false);
                setStatus(null);
              }}
            >
              Rimuovi
            </Button>
          </>
        )}
      </div>
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Ore della Settimana ---------------- */
function WeekHoursSection() {
  const profile = useProfile();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<{ start?: number; end?: number }>({});
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const start = draft.start ?? profile?.week_start_hour ?? DEFAULT_WEEK_START_HOUR;
  const end = draft.end ?? profile?.week_end_hour ?? DEFAULT_WEEK_END_HOUR;
  const hour = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    const { error } = await getSupabase().from("profiles").update({ week_start_hour: start, week_end_hour: end }).eq("owner_id", profile!.owner_id);
    if (error) return setStatus({ text: "Non salvato: serve la connessione.", tone: "warn" });
    await qc.invalidateQueries({ queryKey: ["profile"] });
    setDraft({});
    setStatus({ text: "Salvato.", tone: "ok" });
  }

  return (
    <Section title="Ore della Settimana" note="La Settimana su desktop mostra queste ore. Quello che cade fuori sta in una riga compatta sopra o sotto la griglia, che si apre con un tocco.">
      <form onSubmit={save} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <Field label="Dalle" htmlFor="week-start">
            <select id="week-start" value={start} onChange={(e) => setDraft({ ...draft, start: Number(e.target.value) })} className={inputClass}>
              {Array.from({ length: 13 }, (_, h) => (
                <option key={h} value={h}>
                  {hour(h)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Alle" htmlFor="week-end">
            <select id="week-end" value={end} onChange={(e) => setDraft({ ...draft, end: Number(e.target.value) })} className={inputClass}>
              {Array.from({ length: 12 }, (_, i) => 13 + i).map((h) => (
                <option key={h} value={h}>
                  {hour(h)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <button type="submit" disabled={!profile} className="min-h-11 self-start rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2 disabled:opacity-40">
          Salva
        </button>
        <Status text={status?.text ?? null} tone={status?.tone} />
      </form>
    </Section>
  );
}

/* ---------------- Calendari ---------------- */
function CalendarsSection() {
  const { data: account } = useIcloudAccount();
  const { data: google } = useGcalCalendars();
  const googleCount = google?.length ?? 0;
  return (
    <Section title="Calendari" note="Gli eventi dell'iPhone e di Google compaiono qui da soli e si modificano là dove sono nati.">
      <Row
        label="Google Calendar"
        value={
          googleCount ? (
            google!.some((c) => c.last_error) ? (
              <span className="text-gold">Da ricollegare</span>
            ) : (
              <span className="text-accent">{googleCount === 1 ? "Collegato" : `${googleCount} calendari`}</span>
            )
          ) : (
            <span className="text-text-3">Non collegato</span>
          )
        }
      />
      <div>
        <Link
          href="/settings/google"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          {googleCount ? "Gestisci" : "Collega Google Calendar"}
        </Link>
      </div>
      <Row
        label="Calendario iCloud"
        value={
          account ? (
            account.last_error ? (
              <span className="text-gold">Da ricollegare</span>
            ) : (
              <span className="text-accent">Collegato</span>
            )
          ) : (
            <span className="text-text-3">Non collegato</span>
          )
        }
      />
      <div>
        <Link
          href="/settings/icloud"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          {account ? "Gestisci" : "Collega il calendario iCloud"}
        </Link>
      </div>
    </Section>
  );
}

/* ---------------- Lezioni da imayoga ---------------- */
function ImayogaSection() {
  const qc = useQueryClient();
  const account = useImayogaAccount();
  const configured = useImayogaConfigured();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  async function act(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const text = await action();
      setStatus(text ? { text, tone: "ok" } : null);
    } catch (e) {
      setStatus({ text: imayogaErrorMessage(e), tone: "warn" });
    } finally {
      await Promise.all([qc.invalidateQueries({ queryKey: ["imayoga-account"] }), qc.invalidateQueries({ queryKey: ["events"] })]);
      setBusy(false);
    }
  }

  async function update() {
    const result = await syncImayoga();
    const changes = result ? result.updated + result.removed : 0;
    return changes === 0 ? "Tutto aggiornato." : changes === 1 ? "1 lezione aggiornata." : `${changes} lezioni aggiornate.`;
  }

  const connected = !!account.data;
  // Chi non ha il segreto di imayoga non vede la sezione (D76); chi è già collegato la vede sempre.
  if (!connected && configured.data !== true) return null;
  const lastSync = account.data?.last_synced_at
    ? new Date(account.data.last_synced_at).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "Mai";

  return (
    <Section
      title="Lezioni imayoga"
      note="Le lezioni pubblicate su imayoga compaiono in Oggi come eventi di un'ora e si modificano in imayoga. Le bozze e gli slot individuali non prenotati restano fuori."
    >
      <Row
        label="Lezioni da imayoga"
        value={
          account.isPending ? (
            "…"
          ) : connected ? (
            account.data?.last_error ? (
              <span className="text-gold">Da riconfigurare</span>
            ) : (
              <span className="text-accent">Collegate</span>
            )
          ) : (
            <span className="text-text-3">Non collegate</span>
          )
        }
      />
      {connected ? <Row label="Ultimo aggiornamento" value={lastSync} /> : null}
      <div className="flex flex-wrap gap-2">
        {connected ? (
          <>
            <Button onClick={() => act(update)} disabled={busy}>
              {busy ? "Aggiorno…" : "Aggiorna ora"}
            </Button>
            <Button
              onClick={() =>
                act(async () => {
                  await disconnectImayoga();
                  return null;
                })
              }
              disabled={busy}
            >
              Scollega
            </Button>
          </>
        ) : (
          <Button
            onClick={() =>
              act(async () => {
                await connectImayoga();
                return update();
              })
            }
            disabled={busy || account.isPending}
          >
            {busy ? "Collego…" : "Collega le lezioni"}
          </Button>
        )}
      </div>
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Allenamenti ---------------- */
function WorkoutsSection() {
  return (
    <Section title="Allenamenti" note="Si aggiungono da “Aggiungi” scegliendo Allenamento, o scrivendo ad esempio “corsa domani 45 min”. In Oggi compaiono quando la settimana ne ha almeno uno.">
      <div>
        <Link
          href="/workouts"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          Storico e riepilogo
        </Link>
      </div>
    </Section>
  );
}

/* ---------------- Salute di Apple ---------------- */
function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Senza accesso agli appunti il testo resta selezionabile a mano.
    }
  }

  return (
    <Field label={label} htmlFor={id}>
      <div className="flex gap-2">
        <input id={id} readOnly value={value} onFocus={(e) => e.currentTarget.select()} className={`${inputClass} min-w-0 flex-1 font-mono text-xs`} />
        <Button onClick={copy}>{copied ? "Copiato" : "Copia"}</Button>
      </div>
    </Field>
  );
}

function HealthSection() {
  const qc = useQueryClient();
  const link = useHealthLink();
  // Il Comando rapido c'è solo su iPhone: su Android la sezione non serve, a meno di un collegamento già fatto.
  const [android] = useState(() => typeof window !== "undefined" && isAndroid());
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  async function act(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const text = await action();
      setStatus(text ? { text, tone: "ok" } : null);
    } catch {
      setStatus({ text: "Operazione non riuscita. Controlla la connessione e riprova.", tone: "warn" });
    } finally {
      await qc.invalidateQueries({ queryKey: ["health-link"] });
      setBusy(false);
    }
  }

  const create = () =>
    act(async () => {
      setToken(await createHealthToken());
      return null;
    });

  const revoke = () =>
    act(async () => {
      await revokeHealthLink();
      setToken(null);
      return "Token revocato. Gli allenamenti già arrivati restano.";
    });

  const linked = !!link.data;
  const lastReceived = link.data?.last_received_at
    ? new Date(link.data.last_received_at).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "Mai";

  if (android && !linked && !token) return null;

  return (
    <Section
      title="Salute di Apple"
      note="Sola lettura: un Comando rapido sull’iPhone manda qui gli allenamenti registrati da iPhone o Apple Watch. Se ce n’è uno in programma nello stesso giorno e nella stessa disciplina lo completano; gli altri si aggiungono come già fatti."
    >
      <Row
        label="Allenamenti da Salute"
        value={link.isPending ? "…" : linked ? <span className="text-accent">Token attivo</span> : <span className="text-text-3">Non collegata</span>}
      />
      {linked ? <Row label="Ultimo invio" value={lastReceived} /> : null}
      {token ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line-2 p-3">
          <p className="text-sm text-text-2">Copia indirizzo e token nel Comando rapido. Il token si vede solo adesso: se lo perdi, generane uno nuovo.</p>
          <CopyField id="health-endpoint" label="Indirizzo" value={healthEndpoint()} />
          <CopyField id="health-token" label="Token" value={token} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={create} disabled={busy || link.isPending}>
          {linked ? "Genera un nuovo token" : "Genera il token"}
        </Button>
        {linked ? (
          <Button onClick={revoke} disabled={busy}>
            Revoca
          </Button>
        ) : null}
      </div>
      {linked && !token ? <p className="text-xs leading-relaxed text-text-3">Un nuovo token toglie validità a quello in uso nel Comando rapido.</p> : null}
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Assistente ---------------- */
function AssistantSection() {
  return (
    <Section title="Assistente" note="Il dot: un assistente sempre a portata di mano, in basso. Scegli tu cosa può leggere e modificare, sezione per sezione.">
      <div>
        <Link
          href="/settings/assistant"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          Impostazioni dell&apos;assistente
        </Link>
      </div>
    </Section>
  );
}

/* ---------------- ChatGPT ---------------- */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Senza accesso agli appunti si copia dal testo qui sotto.
    }
  }
  return <Button onClick={copy}>{copied ? "Copiate" : label}</Button>;
}

function ChatgptSection() {
  const qc = useQueryClient();
  const link = useChatgptLink();
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);

  async function act(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(null);
    try {
      const text = await action();
      setStatus(text ? { text, tone: "ok" } : null);
    } catch {
      setStatus({ text: "Operazione non riuscita. Controlla la connessione e riprova.", tone: "warn" });
    } finally {
      await qc.invalidateQueries({ queryKey: ["chatgpt-link"] });
      setBusy(false);
    }
  }

  const create = () =>
    act(async () => {
      setToken(await createChatgptToken());
      return null;
    });

  const revoke = () =>
    act(async () => {
      await revokeChatgptLink();
      setToken(null);
      return "Token revocato: il GPT non può più leggere né scrivere. Ciò che ha già aggiunto resta.";
    });

  const linked = !!link.data;
  const lastUsed = link.data?.last_used_at
    ? new Date(link.data.last_used_at).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "Mai";

  return (
    <Section
      title="ChatGPT"
      note="Un GPT personalizzato che legge agenda, Spesa e Wishlist e può aggiungere attività, eventi, articoli e prodotti. Non vede il Log, le medicine e ciò che è riservato, e non modifica né elimina nulla."
    >
      <Row
        label="GPT Life Planner"
        value={link.isPending ? "…" : linked ? <span className="text-accent">Token attivo</span> : <span className="text-text-3">Non collegato</span>}
      />
      {linked ? <Row label="Ultimo uso" value={lastUsed} /> : null}
      {token ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line-2 p-3">
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-text-2">
            <li>Su chatgpt.com apri Esplora GPT › Crea, scheda Configura.</li>
            <li>Incolla le istruzioni nel campo Istruzioni.</li>
            <li>In Azioni scegli Crea nuova azione › Importa da URL e incolla lo schema.</li>
            <li>In Autenticazione scegli Chiave API, tipo Bearer, e incolla il token.</li>
            <li>Salva il GPT come «Solo io».</li>
          </ol>
          <p className="text-sm text-text-2">Il token si vede solo adesso: se lo perdi, generane uno nuovo.</p>
          <CopyField id="chatgpt-schema" label="Schema (Importa da URL)" value={chatgptSchemaUrl()} />
          <CopyField id="chatgpt-token" label="Token" value={token} />
          <div>
            <CopyButton value={GPT_INSTRUCTIONS} label="Copia le istruzioni" />
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={create} disabled={busy || link.isPending}>
          {linked ? "Genera un nuovo token" : "Genera il token"}
        </Button>
        {linked ? (
          <Button onClick={revoke} disabled={busy}>
            Revoca
          </Button>
        ) : null}
      </div>
      {linked && !token ? <p className="text-xs leading-relaxed text-text-3">Un nuovo token toglie validità a quello in uso nel GPT.</p> : null}
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Template ---------------- */
function TemplatesSection() {
  return (
    <Section title="Template" note="Gruppi di attività che tornano uguali, come la preparazione di una lezione: scegli il giorno di partenza e nascono tutte insieme.">
      <div>
        <Link
          href="/settings/templates"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          Gestisci i template
        </Link>
      </div>
    </Section>
  );
}

/* ---------------- Dati ---------------- */
function DataSection() {
  const unlocked = useLogUnlocked();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; tone: "neutral" | "ok" | "warn" } | null>(null);

  async function exportData() {
    setBusy(true);
    setStatus({ text: "Preparo l'archivio…", tone: "neutral" });
    try {
      const file = await createExport(unlocked);
      const saved = await deliverExport(file);
      setStatus(
        saved
          ? {
              text: unlocked
                ? `Archivio pronto: ${file.name}. Contiene anche ciò che è riservato: tienilo in un posto sicuro.`
                : `Archivio pronto: ${file.name}. Ciò che è riservato non c’è: sblocca il Log e ripeti per averlo.`,
              tone: "ok",
            }
          : null,
      );
    } catch {
      setStatus({ text: "Esportazione non riuscita: serve la connessione.", tone: "warn" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Dati"
      note="L'esportazione è un archivio ZIP con tutti i tuoi dati: un file JSON per tabella, CSV per Spesa, Wishlist, Log e Pasti, e gli eventi creati qui in formato calendario. L'importazione porta dentro eventi e promemoria da un file .ics. I dati stanno nel progetto Supabase di chi gestisce l'app: solo tu li vedi nell'app, ma chi la gestisce può accedervi dalla dashboard."
    >
      <div className="flex flex-wrap gap-2">
        <Button onClick={exportData} disabled={busy}>
          {busy ? "Esporto…" : "Esporta i dati"}
        </Button>
        <Link
          href="/settings/import"
          className="inline-flex min-h-11 items-center rounded-xl border border-line-2 px-4 text-sm text-text transition-colors hover:bg-surface-2"
        >
          Importa da calendario
        </Link>
      </div>
      <Status text={status?.text ?? null} tone={status?.tone} />
    </Section>
  );
}

/* ---------------- Eliminazione dell'account ---------------- */
function DeleteAccountSection() {
  const { session } = useAuth();
  const router = useRouter();
  const email = session?.user.email ?? "";
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = email !== "" && typed.trim().toLowerCase() === email.toLowerCase();

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(typed.trim());
    } catch {
      setBusy(false);
      return setError("Account non eliminato: serve la connessione. Non è stato tolto nulla.");
    }
    // L'account non esiste più: si toglie ciò che resta su questo dispositivo.
    await currentSubscription()
      .then((s) => s?.unsubscribe())
      .catch(() => {});
    forgetLock();
    await getSupabase().auth.signOut({ scope: "local" }).catch(() => {});
    await forgetEverything();
    router.replace("/login");
  }

  return (
    <Section title="Elimina account" note="Toglie per sempre l'account e tutto ciò che contiene. I backup già fatti fuori dall'app restano dove sono.">
      {open ? (
        <form onSubmit={remove} className="flex flex-col gap-3 rounded-[14px] border border-line-2 p-4">
          <p className="text-sm leading-relaxed">
            Verranno eliminati attività, eventi, Log, liste, pasti, allenamenti, template e collegamenti ai calendari.{" "}
            <strong className="font-medium text-gold">Non si può annullare</strong>, e non potrai creare un nuovo account da qui. Se non l&apos;hai fatto, esporta prima i dati.
          </p>
          <Field label={`Per confermare scrivi la tua email (${email})`} htmlFor="delete-confirm">
            <input
              id="delete-confirm"
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className={inputClass}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-gold">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              onClick={() => {
                setOpen(false);
                setTyped("");
                setError(null);
              }}
              disabled={busy}
            >
              Annulla
            </Button>
            <button
              type="submit"
              disabled={!matches || busy}
              className="min-h-11 rounded-xl border border-gold px-4 text-sm text-gold transition-colors hover:bg-surface-2 disabled:opacity-40"
            >
              {busy ? "Elimino…" : "Elimina tutto per sempre"}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <Button onClick={() => setOpen(true)} disabled={!email}>
            Elimina account…
          </Button>
        </div>
      )}
    </Section>
  );
}

/* ---------------- Password (D76) ---------------- */
function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button
            onClick={() => {
              setOpen(true);
              setDone(false);
            }}
          >
            Cambia password
          </Button>
        </div>
        <Status text={done ? "Password cambiata." : null} tone="ok" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-line-2 p-4">
      <NewPasswordForm
        idPrefix="change"
        submitLabel="Salva la password"
        onDone={() => {
          setOpen(false);
          setDone(true);
        }}
      />
      <div>
        <Button onClick={() => setOpen(false)}>Annulla</Button>
      </div>
    </div>
  );
}

/* ---------------- Account e diagnostica (spike S4) ---------------- */
function AccountSection() {
  const { session } = useAuth();
  const router = useRouter();
  const [env] = useState<{ standalone: boolean; ios: boolean } | null>(() =>
    typeof window === "undefined" ? null : { standalone: isStandalone(), ios: isIOS() }
  );

  const expires = session?.expires_at ? new Date(session.expires_at * 1000) : null;

  return (
    <Section title="Account" note="Si entra con email e password; se la dimentichi, dalla schermata di accesso scegli «Primo accesso o password dimenticata?» e ne scegli una nuova con un codice via email.">
      <Row label="Email" value={session?.user.email ?? "—"} />
      <Row label="App installata" value={env ? (env.standalone ? "Sì" : "No, nel browser") : "…"} />
      <Row label="Accesso dal" value={session?.user.last_sign_in_at ? new Date(session.user.last_sign_in_at).toLocaleString("it-IT") : "—"} />
      <Row label="Token rinnovato fino alle" value={expires ? expires.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "—"} />
      <ChangePassword />
      <div>
        <Button
          onClick={async () => {
            // Prima si prova a inviare ciò che è in attesa; poi i dati salvati sul dispositivo si tolgono.
            await sync();
            await getSupabase().auth.signOut();
            await forgetCachedData();
            router.replace("/login");
          }}
        >
          Esci
        </Button>
      </div>
    </Section>
  );
}
