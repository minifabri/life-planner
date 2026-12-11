// Edge Function: calcola e invia le notifiche push dovute (technical-design.md, 7.2).
// Invocata ogni minuto da pg_cron (vedi migrazione cron_dispatch). Autenticazione: header x-cron-secret.
// A ogni giro: 1) dallo stato di attività, eventi (anche quelli condivisi da amici), medicine, amicizie e condivisioni ricava le notifiche degli ultimi minuti e le registra
// in `reminders` (una chiave per notifica, così nessuna parte due volte); 2) invia ciò che è in attesa.
// Le regole stanno in lib/reminders/plan.ts, impacchettato in plan.gen.js da `pnpm build:functions`.
// Con { "dryRun": true } nel corpo risponde con ciò che registrerebbe, senza scrivere né inviare.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { overrideIdsMovedInto, planReminders } from "./plan.gen.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BATCH = 50;
const MAX_ATTEMPTS = 5;
/** Minuti all'indietro coperti a ogni giro: assorbe un cron in ritardo o saltato. */
const LOOKBACK_MIN = 10;
const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
const PROFILE_COLUMNS =
  "display_name, timezone, morning_overview_time, evening_review_time, quiet_start, quiet_end, meal_prep_reminder_time, " +
  "notify_medium, notify_high, quiet_allow_high, notify_meal_prep, notify_morning, notify_evening, " +
  "medicine_morning_time, medicine_evening_time, notify_medicines";
const TASK_COLUMNS =
  "id, title, notes, date, time, due_date, window_start, attention, remind, status, completed_at, original_date, source, is_private, deleted_at, created_at, updated_at";

type Db = ReturnType<typeof createClient>;
type Planned = { key: string; targetType: string; targetId: string | null; fireAt: Date; title: string; body: string; url: string };

type Reminder = {
  id: string;
  owner_id: string;
  target_type: string;
  title_snapshot: string | null;
  body_snapshot: string | null;
  url: string | null;
  attempts: number;
};

type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };

Deno.serve(async (req: Request) => {
  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  const { data: cfgRows, error: cfgError } = await db.rpc("get_dispatch_config");
  const cfg = Array.isArray(cfgRows) ? cfgRows[0] : cfgRows;
  if (cfgError || !cfg?.cron_secret || !cfg?.vapid_private_key) {
    return json({ error: "configurazione mancante" }, 500);
  }
  if (req.headers.get("x-cron-secret") !== cfg.cron_secret) {
    return json({ error: "non autorizzato" }, 401);
  }

  const input = await req.json().catch(() => ({}));
  const dryRun = input?.dryRun === true;
  const now = dryRun && typeof input.at === "string" ? new Date(input.at) : new Date();
  if (Number.isNaN(now.getTime())) return json({ error: "data non valida" }, 400);
  const from = new Date(now.getTime() - (dryRun && Number(input.minutes) > 0 ? Number(input.minutes) : LOOKBACK_MIN) * 60_000);

  // 1) Notifiche maturate da poco, per chi ha almeno un dispositivo che le riceve.
  const { data: devices, error: devicesError } = await db.from("push_subscriptions").select("owner_id");
  if (devicesError) return json({ error: devicesError.message }, 500);
  const owners = [...new Set((devices ?? []).map((d: { owner_id: string }) => d.owner_id))];
  const preview: unknown[] = [];
  const planErrors: string[] = [];
  let planned = 0;
  for (const owner of owners) {
    try {
      const reminders = await planFor(db, owner, from, now);
      planned += reminders.length;
      if (dryRun) {
        preview.push(...reminders);
        continue;
      }
      if (reminders.length === 0) continue;
      const { error: saveError } = await db.from("reminders").upsert(
        reminders.map((r) => ({
          owner_id: owner,
          target_type: r.targetType,
          target_id: r.targetId,
          fire_at: r.fireAt.toISOString(),
          kind: "auto",
          title_snapshot: r.title,
          body_snapshot: r.body,
          url: r.url,
          dedupe_key: r.key,
        })),
        { onConflict: "owner_id,dedupe_key", ignoreDuplicates: true },
      );
      if (saveError) throw new Error(saveError.message);
    } catch (e) {
      planErrors.push((e as Error).message);
    }
  }
  if (dryRun) return json({ dryRun: true, from, to: now, planned: preview, errors: planErrors });

  // Una volta al giorno si toglie il registro più vecchio di un mese.
  if (now.getUTCHours() === 3 && now.getUTCMinutes() === 0) {
    await db.from("reminders").delete().lt("fire_at", new Date(now.getTime() - KEEP_DAYS * DAY_MS).toISOString());
  }

  // 2) Invio di ciò che è in attesa.
  webpush.setVapidDetails(cfg.vapid_subject, cfg.vapid_public_key, cfg.vapid_private_key);

  const { data: due, error } = await db
    .from("reminders")
    .select("id, owner_id, target_type, title_snapshot, body_snapshot, url, attempts")
    .is("sent_at", null)
    .lte("fire_at", new Date().toISOString())
    .lt("attempts", MAX_ATTEMPTS)
    .order("fire_at")
    .limit(BATCH);
  if (error) return json({ error: error.message }, 500);

  let sent = 0;
  let failed = 0;
  for (const r of (due ?? []) as Reminder[]) {
    const { data: subs } = await db
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("owner_id", r.owner_id);

    if (!subs || subs.length === 0) {
      await db.from("reminders").update({ attempts: r.attempts + 1, last_error: "nessuna subscription" }).eq("id", r.id);
      failed++;
      continue;
    }

    const payload = JSON.stringify({
      title: r.title_snapshot ?? "Planner",
      body: r.body_snapshot ?? "",
      url: r.url ?? "/today",
      tag: r.id,
    });

    let delivered = false;
    let lastError: string | null = null;
    for (const s of subs as Subscription[]) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: 60 * 60,
          // "high": sono avvisi a un orario preciso (medicine, eventi). Con "normal" Apple (priorità APNs 5) può
          // trattenerli quando l'iPhone risparmia energia, e consegnarli in ritardo o, oltre il TTL, mai.
          urgency: "high",
        });
        delivered = true;
        await db.from("push_subscriptions").update({ last_success_at: new Date().toISOString() }).eq("id", s.id);
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        lastError = `${status ?? "?"} ${(e as Error).message}`;
        if (status === 404 || status === 410) {
          await db.from("push_subscriptions").delete().eq("id", s.id);
        }
      }
    }

    if (delivered) {
      await db.from("reminders").update({ sent_at: new Date().toISOString(), attempts: r.attempts + 1, last_error: null }).eq("id", r.id);
      sent++;
    } else {
      await db.from("reminders").update({ attempts: r.attempts + 1, last_error: lastError }).eq("id", r.id);
      failed++;
    }
  }

  return json({ planned, checked: due?.length ?? 0, sent, failed, errors: planErrors });
});

/** Stato di una persona → notifiche con invio tra `from` (escluso) e `to` (compreso). */
async function planFor(db: Db, owner: string, from: Date, to: Date): Promise<Planned[]> {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const { data: profile, error: profileError } = await db.from("profiles").select(PROFILE_COLUMNS).eq("owner_id", owner).maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profile) return [];

  const { data: tasks, error: tasksError } = await db
    .from("tasks")
    .select(TASK_COLUMNS)
    .eq("owner_id", owner)
    .eq("status", "open")
    .is("deleted_at", null);
  if (tasksError) throw new Error(tasksError.message);

  // Eventi vicini (il margine copre fusi orari, richiami del giorno prima ed eventi su più giorni) e tutte le serie.
  const near = `and(start_at.gte."${new Date(from.getTime() - 3 * DAY_MS).toISOString()}",start_at.lte."${new Date(to.getTime() + 3 * DAY_MS).toISOString()}")`;
  const allDay = `and(all_day.is.true,start_date.gte.${day(from.getTime() - 60 * DAY_MS)},start_date.lte.${day(to.getTime() + 3 * DAY_MS)})`;
  const { data: ownEvents, error: eventsError } = await db
    .from("events")
    .select("*")
    .eq("owner_id", owner)
    .is("deleted_at", null)
    .or(`rrule.not.is.null,${near},${allDay}`);
  if (eventsError) throw new Error(eventsError.message);

  // Modifiche locali agli eventi di Google e iCloud (D81): solo le mie. Un evento spostato dentro la finestra si legge anche se
  // la sua data originale è fuori, altrimenti non avviserebbe.
  const { data: overrides, error: overridesError } = await db
    .from("event_overrides")
    .select("id, event_id, changed, title, notes, location, start_at, end_at, area_id, attention, base_etag, updated_at, hidden")
    .eq("owner_id", owner);
  if (overridesError) throw new Error(overridesError.message);
  const moved = overrideIdsMovedInto(
    overrides ?? [],
    new Set((ownEvents ?? []).map((e: { id: string }) => e.id)),
    new Date(from.getTime() - 3 * DAY_MS),
    new Date(to.getTime() + 3 * DAY_MS),
  );
  let movedEvents: Record<string, unknown>[] = [];
  if (moved.length) {
    const { data, error } = await db.from("events").select("*").eq("owner_id", owner).in("id", moved).is("deleted_at", null);
    if (error) throw new Error(error.message);
    movedEvents = (data ?? []) as Record<string, unknown>[];
  }

  // Condivisioni (D77). Accettate da me: gli eventi degli amici avvisano anche me, con la mia attenzione.
  const { data: received, error: receivedError } = await db
    .from("shares")
    .select("target_type, target_id, owner_id, recipient_attention")
    .eq("recipient_id", owner)
    .in("target_type", ["event", "task"])
    .eq("status", "accepted");
  if (receivedError) throw new Error(receivedError.message);
  type Received = { target_type: string; target_id: string; owner_id: string; recipient_attention: string | null };
  const friendIds = await acceptedFriends(db, owner);
  const activeAll = ((received ?? []) as Received[]).filter((r) => friendIds.has(r.owner_id));
  const active = activeAll.filter((r) => r.target_type === "event");

  // Attività ricevute (incremento 44): da fare insieme, con la mia attenzione e senza il promemoria scelto da chi l'ha creata.
  const activeTasks = activeAll.filter((r) => r.target_type === "task");
  let sharedTasks: Record<string, unknown>[] = [];
  if (activeTasks.length) {
    const { data, error } = await db
      .from("tasks")
      .select(TASK_COLUMNS)
      .in("id", activeTasks.map((r) => r.target_id))
      .eq("status", "open")
      .eq("is_private", false)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    const attention = new Map(activeTasks.map((r) => [r.target_id, r.recipient_attention]));
    sharedTasks = ((data ?? []) as Record<string, unknown>[]).map((t) => ({ ...t, remind: false, attention: attention.get(t.id as string) ?? t.attention }));
  }
  let sharedEvents: Record<string, unknown>[] = [];
  if (active.length) {
    const { data, error } = await db
      .from("events")
      .select("*")
      .in("id", active.map((r) => r.target_id))
      .eq("is_private", false)
      .is("deleted_at", null)
      .or(`rrule.not.is.null,${near},${allDay}`);
    if (error) throw new Error(error.message);
    const attention = new Map(active.map((r) => [r.target_id, r.recipient_attention]));
    sharedEvents = ((data ?? []) as Record<string, unknown>[]).map((e) => ({ ...e, attention: attention.get(e.id as string) ?? e.attention }));
  }
  const events = [...(ownEvents ?? []), ...movedEvents, ...sharedEvents];

  // Spostamenti delle singole occorrenze delle serie di Google e iCloud (D81): solo i miei.
  const { data: occurrenceOverrides, error: occurrenceError } = await db
    .from("event_occurrence_overrides")
    .select("id, event_id, original_start, new_start_at, new_end_at, base_etag, updated_at, hidden")
    .eq("owner_id", owner);
  if (occurrenceError) throw new Error(occurrenceError.message);

  const series = (events ?? []).filter((e: { rrule: string | null }) => e.rrule).map((e: { id: string }) => e.id);
  let exceptions: unknown[] = [];
  if (series.length) {
    const { data, error } = await db.from("event_exceptions").select("*").in("event_id", series);
    if (error) throw new Error(error.message);
    exceptions = data ?? [];
  }

  // Medicine (D74) e risposte degli ultimi giorni: servono per sapere cosa è ancora aperto e i "ricordamelo".
  const { data: medicines, error: medicinesError } = await db
    .from("medicines")
    .select("id, morning, evening, schedule, weekdays, cycle_on, cycle_off, cycle_unit, start_date, end_date, created_at")
    .eq("owner_id", owner);
  if (medicinesError) throw new Error(medicinesError.message);
  let doses: unknown[] = [];
  if (medicines?.length) {
    const { data, error } = await db
      .from("medicine_doses")
      .select("id, medicine_id, day, slot, status, remind_at, updated_at")
      .eq("owner_id", owner)
      .gte("day", day(from.getTime() - 3 * DAY_MS));
    if (error) throw new Error(error.message);
    doses = data ?? [];
  }

  // Amici (D77): richieste ricevute ancora in attesa e richieste proprie accettate di recente. Il margine di un
  // giorno copre l'invio spostato dalla fascia di silenzio; la chiave impedisce i doppioni.
  const since = new Date(from.getTime() - DAY_MS).toISOString();
  const { data: incoming, error: incomingError } = await db
    .from("connections")
    .select("id, requester_id, requester_email, created_at")
    .eq("addressee_id", owner)
    .eq("status", "pending")
    .gte("created_at", since);
  if (incomingError) throw new Error(incomingError.message);
  const { data: accepted, error: acceptedError } = await db
    .from("connections")
    .select("id, addressee_id, addressee_email, responded_at")
    .eq("requester_id", owner)
    .eq("status", "accepted")
    .gte("responded_at", since);
  if (acceptedError) throw new Error(acceptedError.message);
  type In = { id: string; requester_id: string; requester_email: string; created_at: string };
  type Ok = { id: string; addressee_id: string; addressee_email: string; responded_at: string };
  const others = [...(incoming ?? []).map((r: In) => r.requester_id), ...(accepted ?? []).map((r: Ok) => r.addressee_id)];
  const names = new Map<string, string | null>();
  if (others.length) {
    const { data, error } = await db.from("profiles").select("owner_id, display_name").in("owner_id", others);
    if (error) throw new Error(error.message);
    for (const p of (data ?? []) as { owner_id: string; display_name: string | null }[]) names.set(p.owner_id, p.display_name);
  }
  const friends = {
    incoming: (incoming ?? []).map((r: In) => ({ id: r.id, name: names.get(r.requester_id) ?? null, email: r.requester_email, at: r.created_at })),
    accepted: (accepted ?? []).map((r: Ok) => ({ id: r.id, name: names.get(r.addressee_id) ?? null, email: r.addressee_email, at: r.responded_at })),
  };

  // Richieste di condivisione ricevute e condivisioni mie accettate di recente, tra amici, di cose che ci sono ancora
  // (eventi, attività, sottoliste della Spesa).
  const { data: asked, error: askedError } = await db
    .from("shares")
    .select("id, owner_id, target_type, target_id, created_at")
    .eq("recipient_id", owner)
    .in("target_type", ["event", "task", "list"])
    .eq("status", "pending")
    .gte("created_at", since);
  if (askedError) throw new Error(askedError.message);
  const { data: agreed, error: agreedError } = await db
    .from("shares")
    .select("id, recipient_id, target_type, target_id, responded_at")
    .eq("owner_id", owner)
    .in("target_type", ["event", "task", "list"])
    .eq("status", "accepted")
    .gte("responded_at", since);
  if (agreedError) throw new Error(agreedError.message);
  type Asked = { id: string; owner_id: string; target_type: string; target_id: string; created_at: string };
  type Agreed = { id: string; recipient_id: string; target_type: string; target_id: string; responded_at: string };
  const askedRows = ((asked ?? []) as Asked[]).filter((r) => friendIds.has(r.owner_id));
  const agreedRows = ((agreed ?? []) as Agreed[]).filter((r) => friendIds.has(r.recipient_id));
  const shares = { incoming: [] as unknown[], accepted: [] as unknown[] };
  if (askedRows.length || agreedRows.length) {
    const ids = (type: string) => [...askedRows, ...agreedRows].filter((r) => r.target_type === type).map((r) => r.target_id);
    const byId = new Map<string, Record<string, unknown>>();
    if (ids("event").length) {
      const { data, error } = await db
        .from("events")
        .select("id, title, start_at, all_day, start_date")
        .in("id", ids("event"))
        .eq("is_private", false)
        .is("deleted_at", null);
      if (error) throw new Error(error.message);
      for (const t of (data ?? []) as Record<string, unknown>[]) byId.set(t.id as string, t);
    }
    if (ids("task").length) {
      const { data, error } = await db
        .from("tasks")
        .select("id, title, date, time, due_date")
        .in("id", ids("task"))
        .eq("is_private", false)
        .is("deleted_at", null);
      if (error) throw new Error(error.message);
      for (const t of (data ?? []) as { id: string; title: string; date: string | null; time: string | null; due_date: string | null }[]) {
        byId.set(t.id, { id: t.id, title: t.title, start_at: null, all_day: null, start_date: null, task_date: t.date, task_time: t.time, due_date: t.due_date });
      }
    }
    if (ids("list").length) {
      const { data, error } = await db.from("lists").select("id, name").in("id", ids("list")).not("parent_id", "is", null);
      if (error) throw new Error(error.message);
      for (const l of (data ?? []) as { id: string; name: string }[]) {
        byId.set(l.id, { id: l.id, title: l.name, start_at: null, all_day: null, start_date: null });
      }
    }
    const people = await peopleOf(db, owner, [...askedRows.map((r) => r.owner_id), ...agreedRows.map((r) => r.recipient_id)]);
    for (const r of askedRows) {
      const t = byId.get(r.target_id);
      const p = people.get(r.owner_id);
      if (t && p) shares.incoming.push({ ...t, id: r.id, name: p.name, email: p.email, at: r.created_at });
    }
    for (const r of agreedRows) {
      const t = byId.get(r.target_id);
      const p = people.get(r.recipient_id);
      if (t && p) shares.accepted.push({ ...t, id: r.id, name: p.name, email: p.email, at: r.responded_at });
    }
  }

  // Film al cinema (D79): solo di chi possiede la lista, ancora da vedere.
  const { data: movies, error: moviesError } = await db
    .from("movies")
    .select("id, title, cinema, status, cinema_until, release_date")
    .eq("owner_id", owner)
    .eq("cinema", true)
    .eq("status", "to_watch");
  if (moviesError) throw new Error(moviesError.message);

  const { display_name, ...settings } = profile as Record<string, unknown>;
  return planReminders(
    { settings, name: display_name, tasks: [...(tasks ?? []), ...sharedTasks], events, exceptions, overrides: overrides ?? [], occurrenceOverrides: occurrenceOverrides ?? [], medicines: medicines ?? [], doses, friends, shares, movies: movies ?? [] },
    from,
    to,
  );
}

/** Gli amici (amicizie accettate) di una persona: le condivisioni valgono solo tra amici. */
async function acceptedFriends(db: Db, owner: string): Promise<Set<string>> {
  const { data, error } = await db
    .from("connections")
    .select("requester_id, addressee_id")
    .eq("status", "accepted")
    .or(`requester_id.eq.${owner},addressee_id.eq.${owner}`);
  if (error) throw new Error(error.message);
  const out = new Set<string>();
  for (const c of (data ?? []) as { requester_id: string; addressee_id: string }[]) out.add(c.requester_id === owner ? c.addressee_id : c.requester_id);
  return out;
}

/** Nome ed email con cui `owner` conosce i suoi amici: l'email è quella della richiesta di amicizia. */
async function peopleOf(db: Db, owner: string, ids: string[]): Promise<Map<string, { name: string | null; email: string }>> {
  const out = new Map<string, { name: string | null; email: string }>();
  if (ids.length === 0) return out;
  const { data: conns, error } = await db
    .from("connections")
    .select("requester_id, requester_email, addressee_id, addressee_email")
    .eq("status", "accepted")
    .or(`requester_id.eq.${owner},addressee_id.eq.${owner}`);
  if (error) throw new Error(error.message);
  const { data: profiles, error: profilesError } = await db.from("profiles").select("owner_id, display_name").in("owner_id", ids);
  if (profilesError) throw new Error(profilesError.message);
  const names = new Map(((profiles ?? []) as { owner_id: string; display_name: string | null }[]).map((p) => [p.owner_id, p.display_name?.trim() || null]));
  type Conn = { requester_id: string; requester_email: string; addressee_id: string; addressee_email: string };
  for (const c of (conns ?? []) as Conn[]) {
    const [id, email] = c.requester_id === owner ? [c.addressee_id, c.addressee_email] : [c.requester_id, c.requester_email];
    if (ids.includes(id)) out.set(id, { name: names.get(id) ?? null, email });
  }
  return out;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
