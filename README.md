# Planner

Web app personale (PWA) per organizzare la giornata: attività, appuntamenti, spesa, pasti, wishlist e Personal Log.
Documentazione di prodotto e tecnica in [`docs/`](docs/).

## Stack
Next.js 16 (App Router, Cache Components) · React 19 · Tailwind CSS v4 · Supabase (Postgres + RLS, Auth OTP, Cron, Edge Functions) · Vercel.

## Avvio in locale
```bash
pnpm install
cp .env.example .env.local   # valori in Supabase → Project Settings → API
pnpm dev
```

| Comando | Cosa fa |
|---|---|
| `pnpm dev` | Server di sviluppo |
| `pnpm build` | Build di produzione |
| `pnpm test` | Test unitari (Vitest) |
| `pnpm typecheck` | Tipi di route + TypeScript |
| `pnpm lint` | ESLint |

## Struttura
```
app/(auth)/login        Login con codice OTP via email
app/(app)/...           Sezioni dell'app (protette dal login)
app/icons/[file]        Icone PWA generate in build
app/manifest.ts         Manifest della PWA
app/sw.ts               Service worker (Serwist): precache della shell, offline, push
app/serwist/[path]      Route che lo compila in build e lo serve su /serwist/sw.js
lib/sync/               Outbox (Dexie), modifiche in attesa, cache delle query sul dispositivo
components/             UI condivisa (shell, icone, intestazioni, foglio, toast), vista Oggi e Quick Capture
lib/                    Logica pura con test (date, attività, ricorrenze, eventi, parser, capture) e accesso ai dati (data, supabase)
supabase/migrations     Schema SQL versionato
supabase/functions      Edge Functions (dispatch-reminders)
supabase/tests          Verifiche SQL (RLS)
docs/                   Product definition e technical design
```

## Infrastruttura
- **Supabase**: progetto `life-planner` (eu-central-1). Segreti in Vault: `project_url`, `cron_secret`, `vapid_public_key`, `vapid_private_key`, `vapid_subject`, `tmdb` (token di lettura di TMDB per la sezione Film: `select vault.create_secret('<token>', 'tmdb');` dall'SQL editor di Supabase, mai in chat né nel codice).
- **Cron**: job `dispatch-reminders` ogni minuto → Edge Function omonima → Web Push.
- **Vercel**: progetto `life-planner`, produzione su `life-planner-theta-mocha.vercel.app`.

## Account di altre persone (D76)
La registrazione è chiusa: gli account li gestisce chi ha una riga in `app_admins`, da **Impostazioni › Persone**.
- **Aggiungere**: scrivi l'email e premi Aggiungi. Di' alla persona di aprire l'app e scegliere «Primo accesso o password dimenticata?»: le arriva un codice via email e sceglie la sua password. Al primo accesso l'app le chiede come chiamarla, poi parte il tour.
- **Disattivare**: non entra più (la sessione aperta scade entro circa un'ora) e non riceve notifiche; i dati restano. **Riattiva** lo rimette com'era; le notifiche vanno riattivate dalle sue Impostazioni.
- **Eliminare**: toglie l'account con tutti i dati, foto del Guardaroba e segreti compresi. Non si può annullare.
- Un nuovo amministratore si aggiunge solo via SQL: `insert into public.app_admins (owner_id) values ('<id>');`.
- I codici via email richiedono un SMTP personalizzato in Supabase Auth: quello predefinito scrive solo ai membri dell'organizzazione.
- Di' alle persone che i dati stanno nel tuo progetto Supabase: nell'app ognuno vede solo i propri, ma dalla dashboard tu potresti vederli.

## Stato
Incremento 2 (Quick Capture) in verifica — vedi `docs/technical-design.md`, sezione 13.

Il parser del Quick Capture (`lib/parser/parse.ts`) ha una suite di frasi reali in `lib/parser/parse.test.ts`:
ogni frase interpretata male nell'uso va aggiunta lì con il risultato atteso, prima di correggere le regole.

Vitest 5 richiede Node 22.12 o successivo.
