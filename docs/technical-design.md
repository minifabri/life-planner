# Personal Life Planner — Technical Design (Fase 4)

> Documento di riferimento tecnico, da usare insieme a `product-definition.md`.
> Stato: **Fase 4 — decisioni T1–T8 approvate il 9 ottobre 2026.** Prossimo passo: avvio della Fase 5 (incremento 0) su conferma esplicita.
> Ultimo aggiornamento: 9 ottobre 2026.

## 0. Come usare questo documento (anche per Claude Code)

- Stati delle decisioni, come nella Product Definition:
  - **[APPROVATO]** deciso con Bibi.
  - **[PROPOSTA]** scelta tecnica raccomandata, da confermare.
  - **[DA VERIFICARE]** fatto non ancora confermato sul campo: va provato con uno spike prima di costruirci sopra.
- Quando questo documento e la Product Definition sembrano in conflitto, vale la Product Definition per il *cosa* e questo documento per il *come*. In caso di dubbio, chiedere.
- Ogni incremento (sezione 13) ha criteri di accettazione. Non dichiarare un incremento completato senza averli verificati su iPhone (PWA installata) e desktop.

---

## 1. Principi tecnici

1. **Proporzionato**: un'app personale per un utente. Niente microservizi, niente code di messaggi, niente backend separato se Supabase e Next.js bastano.
2. **Costo zero** [APPROVATO]: solo piani gratuiti. Ogni scelta deve restare dentro i limiti free (sezione 11).
3. **Il database è la fonte di verità**: Postgres con Row Level Security. Il client parla direttamente con Supabase per i dati; il server Next.js esiste solo per ciò che il browser non può o non deve fare.
4. **Offline mirato** [APPROVATO]: Spesa e Today funzionano senza rete; il resto è online.
5. **Dati portabili**: export completo in formati aperti, backup automatico fuori da Supabase.
6. **Testabile**: la logica difficile (parser, ricorrenze, date, promozione delle attività nel periodo) vive in moduli TypeScript puri con test unitari.

---

## 2. Stack

| Livello | Scelta | Stato | Note |
|---|---|---|---|
| Framework | **Next.js 16.x** (App Router), TypeScript, React 19 | [APPROVATO] Next.js | Ultima stabile al 9 ottobre 2026: 16.4. È annunciato un aggiornamento di sicurezza per il 14 ottobre: partire dalla versione patchata |
| Database, Auth, Storage | **Supabase** (Postgres 15+, Auth, Storage, Cron, Edge Functions) | [APPROVATO] | Piano Free |
| Hosting frontend | **Vercel** Hobby | [APPROVATO] | Uso personale, non commerciale |
| Stile | **Tailwind CSS v4** + CSS custom properties per i token | [PROPOSTA] | I token del design system v0.1 diventano variabili CSS; Tailwind solo come utility |
| Componenti accessibili | **React Aria Components** | [PROPOSTA] | Dialog, menu, date picker, gestione touch/tastiera e focus già accessibili |
| Animazioni | **Motion** (motion.dev) | [PROPOSTA] | Rispetta `prefers-reduced-motion` via `useReducedMotion` |
| Dati lato client | **TanStack Query v5** + **Dexie** (IndexedDB) | [PROPOSTA] | Cache persistente e coda delle modifiche offline (sezione 6) |
| Validazione | **Zod** | [PROPOSTA] | Schemi condivisi client/server |
| Date e fusi | **date-fns v4** + `@date-fns/tz` | [PROPOSTA] | Temporal non ancora utilizzabile ovunque su Safari iOS: rivalutare più avanti |
| Ricorrenze | **rrule** (RFC 5545) | [PROPOSTA] | Stesso formato di Google Calendar |
| PWA | Manifest nativo di Next.js + service worker con **Serwist** | [PROPOSTA] | Serwist è l'opzione indicata dalla guida PWA ufficiale di Next.js per l'offline |
| Web Push | Libreria **web-push** (VAPID) | [PROPOSTA] | Vedi sezione 7 |
| Test | **Vitest** (unitari), **Playwright** (e2e, incluso WebKit mobile) | [PROPOSTA] | |
| Package manager | pnpm | [PROPOSTA] | |

**Alternative scartate**
- *Backend Node/Express separato*: più controllo ma più codice e un servizio in più da ospitare. Supabase copre auth, RLS, cron e funzioni.
- *Motori di sync locale-first (PowerSync, ElectricSQL, Replicache)*: ottimi, ma eccessivi per un solo utente con offline limitato a due sezioni, e aggiungono un servizio e una dipendenza di licenza o di piano.
- *Server Actions per le scritture*: comode, ma falliscono offline. Le scritture dati passano dal client verso Supabase, così la coda offline è una sola.

---

## 3. Architettura

```
 iPhone (PWA installata)            Desktop (browser)
        │                                 │
        ▼                                 ▼
 ┌──────────────────────────────────────────────────┐
 │ Next.js su Vercel                                │
 │  - UI (App Router, client components)            │
 │  - Service worker (Serwist): asset, offline, push│
 │  - Route handler server-only:                    │
 │      /api/link-preview   (metadati wishlist)     │
 │      /api/google/*       (OAuth + sync GCal)     │
 │      /api/push/subscribe (salva subscription)    │
 │      /api/export         (export dati)           │
 └───────────────┬──────────────────────────────────┘
                 │ supabase-js (JWT utente, RLS)
                 ▼
 ┌──────────────────────────────────────────────────┐
 │ Supabase                                         │
 │  - Postgres + RLS (tutte le tabelle)             │
 │  - Auth (OTP via email)                          │
 │  - Cron (pg_cron + pg_net)                       │
 │  - Edge Function "dispatch-reminders" (Web Push) │
 │  - Edge Function "daily-maintenance"             │
 └──────────────────────────────────────────────────┘
                 ▲
 GitHub Actions (backup notturno cifrato) ───────────┘
```

**Chi fa cosa**
- **Client** → CRUD su tutte le tabelle direttamente con supabase-js. Le policy RLS garantiscono che ogni riga sia accessibile solo al proprietario.
- **Route handler Next.js** → solo operazioni che richiedono segreti o accesso di rete lato server: token Google, fetch di pagine esterne, export.
- **Supabase Cron + Edge Functions** → lavori pianificati: invio notifiche ogni minuto, manutenzione giornaliera (ricorrenze, sync GCal, pulizia).
- **Vercel Cron non viene usato per le notifiche**: sul piano Hobby i cron girano al massimo una volta al giorno con precisione di un'ora.

---

## 4. Autenticazione e sicurezza

### 4.1 Login [PROPOSTA]
- **Supabase Auth con codice OTP via email** (6 cifre digitate nell'app), non magic link.
  - Motivo: su iPhone la PWA installata ha uno storage separato da Safari. Un magic link aperto dalla mail si apre in Safari e non autentica l'app installata. Il codice si digita nell'app stessa.
- Sessione lunga con refresh automatico: il login si fa raramente.
- Registrazione chiusa: dopo la creazione dell'account di Bibi, le nuove registrazioni vengono disabilitate nelle impostazioni di Supabase Auth.
- **Altri account (D76)**: la registrazione resta chiusa; gli account li aggiunge, disattiva ed elimina chi amministra, da Impostazioni › Persone (incremento 40). Accesso con **email e password**; il codice OTP resta per il primo accesso, per la password dimenticata e come alternativa. L'invio dei codici richiede un SMTP personalizzato: quello predefinito di Supabase scrive solo agli indirizzi dei membri dell'organizzazione e con limiti orari bassi. **[DA VERIFICARE]** quale SMTP usa oggi il progetto.

### 4.2 Blocco del Personal Log [APPROVATO: Face ID/PIN; PROPOSTA: implementazione]
- **WebAuthn** con autenticatore di piattaforma (Face ID su iPhone, Touch ID/Windows Hello su desktop), `userVerification: "required"`. Si registra una credenziale locale al primo utilizzo; lo sblocco è una verifica locale. **[DA VERIFICARE]** comportamento di WebAuthn nella PWA installata su iOS (spike S2).
- **Fallback PIN** di 4–6 cifre: hash (Argon2id via WebCrypto/wasm o PBKDF2) salvato nel profilo; tentativi limitati con attesa crescente.
- Sblocco valido per la sessione con timeout (proposta: 5 minuti di inattività o app in background).
- **È una protezione dell'interfaccia, non cifratura**: i dati sensibili sono protetti da login, RLS e cifratura a riposo del provider. Va scritto anche nell'app, per onestà.

### 4.3 Titoli neutri [APPROVATO]
- Le notifiche e le viste generali (calendario, ricerca con Log bloccato) usano un titolo neutro per le registrazioni con `is_sensitive = true`. Il testo reale non viene mai inserito nel payload delle notifiche push.

### 4.4 Sicurezza generale
- RLS attiva su **ogni** tabella, con policy `owner_id = auth.uid()`; test automatici che lo verificano.
- Segreti (VAPID privata, client secret Google, service role key) solo nelle variabili d'ambiente server di Vercel e nei secrets/Vault di Supabase. Mai con prefisso `NEXT_PUBLIC_`.
- Token Google in uno schema `private` non esposto dall'API REST, accessibile solo con service role.
- Nessun dato personale in URL, query string o log.
- Header di sicurezza (CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) come da guida PWA di Next.js.
- `/api/link-preview` con protezione SSRF (sezione 9.3).

---

## 5. Modello dati (schema Postgres)

> Bozza di schema, da tradurre in migrazioni SQL in Supabase. Convenzioni:
> - `id uuid primary key` generato **dal client** (UUID v7) per permettere la creazione offline.
> - `owner_id uuid not null references auth.users on delete cascade` su ogni tabella.
> - `created_at`, `updated_at timestamptz not null default now()` con trigger su `updated_at`.
> - `deleted_at timestamptz` (soft delete) dove serve per sync e undo; pulizia definitiva dopo 30 giorni.
> - RLS: `select/insert/update/delete using (owner_id = auth.uid())`.

### 5.1 Tabelle

**profiles** (1:1 con l'utente)
```
owner_id (pk), display_name, timezone text default 'Europe/Rome',
theme text check in ('dark','light') default 'dark',
morning_overview_time time default '07:00', evening_review_time time default '20:30',
quiet_start time default '22:00', quiet_end time default '07:30',
meal_prep_reminder_time time default '20:00',
notify_medium bool default true, notify_high bool default true, quiet_allow_high bool default false,
notify_meal_prep bool default true, notify_morning bool default false, notify_evening bool default false,
log_lock_pin_hash text null, log_lock_webauthn jsonb null
```

**areas** — aree di vita opzionali
```
id, owner_id, name, color_dark, color_light, sort_order int, archived_at
```

**events** — Evento (non si spunta)
```
id, owner_id, title, notes, location,
start_at timestamptz null, end_at timestamptz null,       -- eventi con orario
all_day boolean default false, start_date date null, end_date date null,
tz text not null default 'Europe/Rome',
rrule text null,                                          -- ricorrenza RFC 5545
area_id uuid null, attention text check in ('low','medium','high') default 'low',
source text check in ('app','gcal','icloud','imayoga') default 'app',
kind text check in ('event','shipment','birthday') default 'event',   -- incremento 29
gcal_calendar_id text null, gcal_event_id text null, gcal_etag text null,
icloud_calendar_id uuid null, icloud_href text null, icloud_etag text null,
deleted_at
unique (owner_id, gcal_calendar_id, gcal_event_id)
```
**event_exceptions** — singole occorrenze spostate o cancellate di un evento ricorrente
```
id, owner_id, event_id, original_start timestamptz, cancelled boolean,
new_start_at timestamptz null, new_end_at timestamptz null
```

**tasks** — Attività (si completa)
```
id, owner_id, title, notes,
date date null, time time null, duration_min int null,    -- pianificazione
due_date date null,                                       -- scadenza / fine finestra
window_start date null,                                   -- inizio finestra "nel periodo"
attention text check in ('low','medium','high') default 'low',
remind boolean not null default false,                     -- promemoria: notifica anche con attenzione bassa (incremento 27)
area_id uuid null,
status text check in ('open','done','dismissed') default 'open',
completed_at timestamptz null,
original_date date null,                                  -- per "Rimaste indietro"
recurrence_id uuid null,
source text check in ('manual','recurrence','template','meal','lesson','shopping','laundry') default 'manual',
meal_plan_id uuid null references meal_plans on delete set null,
event_id uuid null references events on delete set null, -- lezione di imayoga da preparare
deleted_at
```
Stati derivati, calcolati nel client da funzioni pure (`lib/tasks/classify.ts`):
- **Agenda**: `date = oggi` e `time` valorizzato.
- **Da fare oggi**: `date = oggi`, senza `time`; oppure attività nel periodo **promossa** (sotto).
- **Nel periodo**: `date is null` e `due_date is not null`.
- **Rimaste indietro**: `status = 'open'` e `date < oggi`; oppure nel periodo con `due_date < oggi`.
- **Promozione** [APPROVATO, D32 della Product Definition]: un'attività nel periodo compare in "Da fare oggi" quando `oggi >= due_date - lead`, con `lead = 1` giorno se la finestra (`due_date - window_start`) è ≤ 7 giorni, `lead = 3` giorni se è più lunga. Se `window_start` è nullo si usa la data di creazione.

**recurrences**
```
id, owner_id, kind text check in ('fixed','after_completion'),
rrule text null,                    -- per 'fixed' (es. FREQ=WEEKLY;BYDAY=MO)
interval_days int null,             -- per 'after_completion' (es. 30)
template jsonb not null,            -- titolo, orario, durata, area, attenzione dell'attività da generare
active boolean default true, until date null
```
Generazione (proposta):
- `fixed`: la manutenzione giornaliera crea le istanze dei prossimi 14 giorni che non esistono ancora.
- `after_completion`: quando un'istanza viene completata, si crea la successiva a `completed_at + interval_days`.
- Un'istanza mancata finisce in "Rimaste indietro" come le altre; la ricorrenza va avanti comunque.

**log_categories**
```
id, owner_id, name, color, is_sensitive boolean default false,
track_last boolean default true, keywords text[] default '{}', sort_order
```
Predefinite all'onboarding: Ciclo (sensibile), Trattamenti (sensibile), Unghie, Parrucchiere, Estetica, Personale.

**log_entries**
```
id, owner_id, category_id, title, notes, date date not null, time time null,
tags text[] default '{}', is_sensitive boolean not null, deleted_at
```
`is_sensitive` è copiato dalla categoria al salvataggio e può essere modificato a mano.

**workouts** — Allenamento (si pianifica e si completa, non resta indietro)
```
id, owner_id, activity text not null,                     -- disciplina, testo libero
date date not null, time time null, duration_min int null, notes,
status text check in ('planned','done','skipped') default 'planned', completed_at timestamptz null,
distance_m int null, energy_kcal int null, avg_hr int null,
source text check in ('app','health') default 'app', health_id text null,
deleted_at
unique (owner_id, health_id)
```
"Saltato" per un allenamento in programma in un giorno passato si calcola in lettura (`shownStatus`), senza scritture.

**day_marks** — Segni dei giorni (D50): `date`, `kind` (`office` | `travel`), unico per utente, giorno e segno. Nessun `deleted_at`: togliere il segno elimina la riga. L'allenamento non è un segno salvato: si ricava da `workouts`. Nemmeno il viaggio dal calendario (D72, 9.1d): si ricava dagli eventi.

**lists** — contenitore predisposto per la condivisione futura
```
id, owner_id, kind text check in ('shopping','wishlist'), name
```
(La condivisione, D77, userà la tabella generale `shares` invece di `list_members`, e `lists.parent_id` per le sottoliste della Spesa: vedi incrementi 42–45.)

**shopping_items**
```
id, owner_id, list_id, name, quantity text null, department text null,
checked boolean default false, checked_at timestamptz null, finished_at timestamptz null, deleted_at
```
"In casa" (Pasti, D43) non ha una tabella sua: sono gli articoli con `checked` e senza `finished_at`, anche se già tolti dalla lista (`deleted_at`). Regole in `lib/shopping/pantry.ts`; la cache `pantry-items` segue la outbox come la lista (`applyToPantry`). Migrazione `20261011110000_pantry.sql`. Gli ingredienti in uso (D45) non hanno dati propri: si ricavano dai nomi dei pasti in `lib/meals/ingredients.ts`.

**Articoli urgenti** (migrazione `20261015110000_shopping_urgent.sql`): `shopping_items.urgent` e `task_id`, `tasks.shopping_item_id` con `source = 'shopping'`. Segnare un articolo urgente crea un'attività con `window_start` oggi, `due_date` oggi + 2 e attenzione alta. Le regole stanno in `lib/shopping/urgent.ts` (operazioni per la outbox, come i pasti) e sono ripetute dai trigger `shopping_items_sync_task` e `tasks_sync_shopping`: comprato ↔ completata, articolo eliminato → attività ancora da fare eliminata (annulla la rimette), attività eliminata → articolo non più urgente, rinomina → titolo "Comprare …".

**product_memory** — catalogo appreso, mai gestito a mano
```
id, owner_id, name_normalized text, display_name, department text null,
use_count int default 0, last_used_at timestamptz
unique (owner_id, name_normalized)
```
Aggiornata quando un articolo viene spuntato (`use_count + 1`, `last_used_at = now()`). Punteggio dei suggerimenti: `use_count + max(0, 30 - giorni dall'ultimo uso) / 3` (lo stesso del prototipo, da tarare).
Implementazione (incremento 4): la aggiorna il trigger `shopping_items_learn` nella stessa transazione dell'articolo (migrazione `20261010110000_shopping_memory.sql`, verifica in `supabase/tests/shopping_memory_check.sql`), così resta coerente anche con le modifiche sincronizzate dalla outbox.
- Nuovo articolo senza reparto → eredita quello imparato per lo stesso nome (`normalize_product_name`: minuscolo, senza accenti).
- Nome o reparto modificati → il catalogo impara il nuovo reparto (anche "nessuno").
- Spunta → `use_count + 1` e `last_used_at = checked_at`; spunta tolta → `use_count - 1`. "Svuota completati" è un soft delete e non tocca il catalogo.
- I suggerimenti mostrano solo prodotti comprati almeno una volta (`use_count > 0`), per non riproporre errori di battitura.

**wishlist_items**
```
id, owner_id, list_id, name, brand null, category text null, url null,
price_amount numeric null, price_currency text null, price_is_estimate boolean default false,
image_url null, notes null, interest smallint check between 1 and 3 default 2,
status text check in ('wanted','bought','discarded') default 'wanted',
source text check in ('manual','link','chatgpt'), metadata_fetched_at timestamptz null, deleted_at
```

**wardrobe_items**, **outfits**, **wardrobe_wears** — guardaroba [APPROVATO, T13]
```
wardrobe_items: id, owner_id, name null, image_path null, thumb_path null, image_url null,
                category text check in ('top','bottom','dress','outerwear','shoes','accessory','bag','other'),
                subcategory null, colors text[], seasons text[], styles text[], occasions text[],
                material null, brand null, warmth smallint null check between 1 and 5,
                layerable boolean default true,
                status text check in ('clean','worn','to_wash') default 'clean',
                favorite boolean default false, notes null, deleted_at
outfits:        id, owner_id, name null, item_ids uuid[], styles text[], occasions text[], seasons text[],
                favorite boolean default false, notes null, deleted_at
wardrobe_wears: id, owner_id, worn_on date, outfit_id null → outfits (on delete set null), item_ids uuid[]
wardrobe_style: owner_id pk, liked_styles text[], liked_colors text[], avoid text[], weights jsonb null
outfit_feedback: id, owner_id, item_ids uuid[], signature text, verdict text check in ('like','dislike')
outfit_plans:   id, owner_id, date date, event_id null → events (on delete set null), label text null,
                outfit_id null → outfits (on delete set null), item_ids uuid[]
```
- Foto in Supabase Storage, bucket privato `wardrobe`: `<owner_id>/<id>.jpg` e `<owner_id>/<id>_thumb.jpg`, con policy sul primo segmento del percorso. Si mostrano con URL firmati di un'ora. Compressione nel browser prima dell'upload (lato lungo 1600 px, miniatura 400 px, JPEG).
- `image_url` è l'immagine esterna di un capo arrivato senza foto propria (previsto per il passaggio dalla Wishlist).
- `outfits.item_ids` è un elenco di id e non una tabella di collegamento: ogni modifica dell'outfit è una sola scrittura nella outbox. Il database non verifica che gli id esistano; i capi non vengono mai cancellati davvero (`deleted_at`), e l'app conta come "non più nel guardaroba" gli id che non trova.
- `wardrobe_wears` registra solo utilizzi effettivi; `item_ids` è la fotografia dei capi indossati quel giorno, indipendente dalle modifiche successive all'outfit.
- `wardrobe_style` ha una riga per utente e si scrive direttamente, con la rete (non passa dalla outbox). Senza riga vale il profilo di partenza dell'app (`DEFAULT_STYLE`). `weights` contiene solo i pesi diversi da quelli predefiniti.
- `outfit_feedback.signature` è l'elenco degli id ordinati e uniti da "|": una combinazione ha un solo giudizio, a prescindere dall'ordine dei capi. L'unicità è garantita dall'app (aggiorna il giudizio esistente), non da un vincolo.
- `outfit_plans` non ha eliminazione reversibile: la riga sparisce e "Annulla" la reinserisce con lo stesso id. `label` è il titolo dell'evento al momento della scelta (non segue le modifiche successive al titolo) o un testo libero. I capi mostrati sono quelli di `outfit_id` finché l'outfit esiste, altrimenti `item_ids`.
- `wardrobe_items.wishlist_item_id` (null, → `wishlist_items` on delete set null) lega il capo all'articolo da cui nasce. `wishlist_items` ha in più `garment` (stessi valori di `wardrobe_items.category`, null se non è abbigliamento), `colors text[]` e `styles text[]`.
- Le foto dei capi eliminati da più di 7 giorni vengono tolte dallo Storage all'apertura del Guardaroba, con la rete (`purgeDeletedWardrobePhotos`).

**Lavatrici** (D69, migrazione `20261018100000_laundry.sql`)
```
wardrobe_items.wash_group text null check in ('dark','light','colored','delicate')   -- null = automatico
tasks.laundry_group       text null check in ('dark','light','colored','delicate')   -- con source = 'laundry'
laundry_loads: id, owner_id, wash_group null, washed_on date, item_ids uuid[],
               task_id null → tasks (on delete set null), created_at
```
- Le regole sono in `lib/wardrobe/laundry.ts` (pure, con test): gruppo automatico da colori e materiale, riconoscimento delle lavatrici scritte a mano dal titolo, proposte, dimensione del carico (mediana delle ultime 5 lavatrici del gruppo, da 2 in su, tra 3 e 15), nota per stendere.
- Nessun trigger: completare la lavatrice non cambia i capi da solo. `useTaskActions().complete` chiede il foglio "Lavatrice fatta" (`lib/nav/laundry-handoff.ts`, un solo foglio nella shell) e i capi tornano puliti solo con la conferma, in un'unica scrittura nella outbox insieme alla riga di `laundry_loads`. Annulla cancella la riga e rimette gli stati di prima.
- Le lavatrici aperte si leggono con la chiave `["tasks", "laundry"]` (`source = 'laundry'` o titolo con lavatrice/bucato/lavaggio): stando sotto "tasks" la cache segue da sola le modifiche alle attività, e chi legge filtra con `plannedLaundry`.
- "Non ora" è salvato solo sul dispositivo (`localStorage`, `planner-laundry-snoozed`): numero di capi del gruppo al momento in cui è stato messo da parte.
- `laundry_loads` non è nell'export, come le altre tabelle del guardaroba.

**meal_plans** — planner pasti [APPROVATO, MVP]
```
id, owner_id, date date not null,
slot text check in ('breakfast','lunch','snack','dinner','extra'),  -- 'extra': fuori pasto e condimenti, una riga per giorno
name text not null,                -- vuoto solo per un pasto mangiato fuori
prep_mode text check in ('ready','to_prep') not null,
eaten_out boolean default false,
condiments text not null default '',  -- "olio, limone": fuori dal nome, contano in nutrienti e ingredienti (D66)
prepared boolean default false, prepared_at timestamptz null,
reminder_task_id uuid null references tasks on delete set null,
unique (owner_id, date, slot)
```

**meal_memory** — pasti ricorrenti, per i suggerimenti
```
id, owner_id, slot, name_normalized, display_name,
default_prep_mode text, use_count int, last_used_at,
nutrients text[] null,     -- corretti a mano; null = riconosciuti dal nome
hidden_at timestamptz null -- "Non proporre" nelle Idee di questo momento
snoozed_until date null    -- "Meno spesso": fuori dalle Idee di questo momento fino a questo giorno
unique (owner_id, slot, name_normalized)
```

Regole del planner pasti (logica in `lib/meals/`):
- Pasto `to_prep` e non `prepared` → esiste un'attività il giorno prima (`date = pasto.date - 1`, `source = 'meal'`, titolo "Preparare {slot} di domani", note con il nome del piatto). Per un pasto di oggi il giorno prima è passato: l'attività è oggi ("Preparare {slot} di oggi") con un orario (`time`) un'ora circa prima del pasto (colazione 07:30, pranzo 12:00, merenda 15:30, cena 19:00); se quell'orario è già passato, al prossimo quarto d'ora, mai nel passato (`reminderSchedule` in `lib/meals/rules.ts`). Nessuna attività per i pasti di giorni passati.
- Spuntare l'attività → `meal_plans.prepared = true`. Rimettere da fare l'attività → `prepared = false`.
- Segnare "Preparato" dal planner → l'attività collegata diventa `done`.
- Eliminare l'attività → solo il promemoria sparisce (`reminder_task_id = null`); il pasto resta `to_prep`. Non viene ricreata automaticamente.
- Passare il pasto a `ready` o eliminarlo → l'attività collegata viene eliminata.
- Pasti di giorni passati non generano attività.
- La sincronizzazione pasto ↔ attività avviene nella stessa transazione, con due trigger (`tasks_sync_meal`, `meal_plans_sync_task`), così resta coerente anche con modifiche fatte offline e sincronizzate dopo.

Come è stato realizzato (incremento 5, 10 ottobre 2026):
- Le regole vivono due volte, volutamente: in `lib/meals/rules.ts` (funzioni pure che producono le operazioni per la outbox, così l'interfaccia si aggiorna subito e funziona senza rete) e nei trigger del database (che garantiscono la coerenza qualunque cosa arrivi). Le due versioni sono idempotenti: applicarle entrambe dà lo stesso risultato. I trigger hanno preso il posto della funzione `set_meal_prepared` prevista all'inizio. Verifica dei trigger: `supabase/tests/meal_sync_check.sql`.
- "Giorni passati" include oggi: un pasto di oggi da preparare non crea un'attività per ieri. Si spunta **Preparato** direttamente dal planner.
- Togliere **Preparato** dal planner rimette da fare l'attività collegata, se esiste ancora.
- Tornare da Pronto a Da preparare crea una nuova attività (è una scelta esplicita); dopo aver eliminato l'attività a mano, invece, niente la ricrea.
- Cambiare il piatto aggiorna le note dell'attività collegata. In Today il piatto compare sotto il titolo dell'attività.
- `meal_memory`: una riga per momento e nome normalizzato, con id deterministico; a ogni pasto aggiunto o rinominato `use_count + 1` e la modalità scelta diventa quella abituale.
- Offline: la settimana corrente e i ricorrenti vengono scaricati a ogni apertura; le altre settimane solo se già visitate.

**templates**
```
id, owner_id, name, items jsonb  -- [{title, day_offset, time, duration_min, area_id, attention}]
```

**reminders** — notifiche pianificate
```
id, owner_id, target_type text check in ('event','task','log_entry','meal_plan','digest'),
target_id uuid null, fire_at timestamptz not null, kind text check in ('auto','custom'),
title_snapshot text, sent_at timestamptz null, attempts int default 0,
dedupe_key text null  -- unica per (owner_id, dedupe_key)
index on (fire_at) where sent_at is null
```
Dall'incremento 9 è il registro degli invii e la coda dei tentativi, non un elenco pianificato in anticipo (sezione 7.4).

**medicines** e **medicine_doses** (D74, incremento 38)
```
medicines:      id, owner_id, name, kind ('medicine','supplement'), morning bool, evening bool,
                schedule ('daily','weekdays','cycle'), weekdays smallint[] (1 = lunedì … 7 = domenica),
                cycle_on, cycle_off (settimane sì / no), start_date, end_date null, created_at, updated_at
medicine_doses: id, owner_id, medicine_id → medicines (cascade), day, slot ('morning','evening'),
                status ('taken','skipped','snoozed'), remind_at (solo con snoozed), created_at, updated_at
                unique (owner_id, medicine_id, day, slot)
profiles:       + medicine_morning_time ('08:00'), medicine_evening_time ('21:00'), notify_medicines (true)
```
Nessuna riga in `medicine_doses` = nessuna risposta: l'app non segna nulla da sola (D70).

**push_subscriptions**
```
id, owner_id, endpoint text unique, p256dh text, auth text, user_agent text,
created_at, last_success_at
```

**gcal_calendars**
```
id, owner_id, gcal_calendar_id text, summary, color, selected boolean,
sync_token text null, last_synced_at timestamptz null
```
**icloud_accounts** e **icloud_calendars** (sezione 9.6)
```
icloud_accounts:  owner_id pk, apple_id text, home_url text null, last_synced_at, last_error text null
icloud_calendars: id, owner_id, url text, name, color, selected boolean, ctag text null, last_synced_at
                  unique (owner_id, url)
```
**private.google_tokens** (schema non esposto)
```
owner_id pk, refresh_token text, access_token text, expires_at timestamptz, scopes text[]
```

### 5.2 Fusi orari [APPROVATO nella Product Definition 5.3]
- Eventi con orario: istanti assoluti (`timestamptz`) + `tz`.
- Attività, registrazioni e pasti: `date` e `time` locali, senza fuso.
- "Oggi" e i confini del giorno si calcolano nel `profiles.timezone`.
- Le ricorrenze vengono espanse nel fuso dell'evento, così l'ora legale non sposta gli orari.

### 5.3 Ricerca
- Estensioni `unaccent` e `pg_trgm`.
- Funzione RPC `search_all(q text, types text[], from_date date, to_date date, include_sensitive boolean, max_results int)` che unisce i risultati di events, tasks, log_entries, shopping_items, wishlist_items, meal_plans e workouts e li ordina per somiglianza e data. Gira con i permessi di chi chiama (RLS).
- Tolleranza agli errori: il testo si confronta senza accenti né maiuscole, anche senza spazi (`"lent icchie"` → `"lenticchie"`), e con `word_similarity()` per gli errori di battitura (soglia 0,5).
- Date in linguaggio naturale nella ricerca ("ottobre", "settembre 2025", "2025") interpretate dal parser client e trasformate in filtri.

Come è stato realizzato (incremento 10, 10 ottobre 2026):
- **Niente colonna generata `search_text` né indici trigram**, diversamente dalla bozza: `search_all` dà un punteggio a ogni riga, quindi gli indici non verrebbero usati, e una colonna in più cambierebbe la forma delle righe che il client legge con `select *` e riscrive dalla outbox. Con i dati di una persona la lettura completa costa pochi millisecondi; se servirà, si aggiungono indici su espressione (`public.search_text(...)` è immutabile apposta).
- **Registrazioni riservate, a Log bloccato: non compaiono affatto** (diversamente dalla bozza e dalla 4.3, che prevedevano il titolo neutro): anche un segnaposto direbbe che la parola cercata c'è. È la stessa regola della cronologia del Log (incremento 7). La palette lo dice in fondo ai risultati. `include_sensitive` è `true` solo a Log sbloccato.
- Logica pura con test in `lib/search/query.ts`: periodo nel testo, comandi, raggruppamento e descrizione dei risultati, destinazione.
- **Command palette** (`components/search/search-provider.tsx`): `⌘K` / `Ctrl+K` su desktop e pulsante "Cerca" nella barra laterale; su mobile l'icona in alto in ogni schermata. `N` resta la cattura diretta.
  - Senza testo: "Aggiungi…" e i comandi (vai a una sezione, cambia tema). Con il testo: i risultati per tipo, poi "Aggiungi «testo»" (apre il Quick Capture con quel testo) e i comandi che corrispondono.
  - Un'attività si apre nel modulo di modifica (così si raggiungono anche quelle senza data); un evento apre il suo giorno; il resto apre la sezione.
  - Tastiera: frecce, Invio, Esc. Ruoli `combobox` / `listbox`.
- La ricerca vuole la connessione; i comandi funzionano anche senza. I risultati non entrano nella cache salvata sul dispositivo.
- Non incluso: filtro per tipo nell'interfaccia (la funzione lo accetta già); apertura diretta di registrazioni, pasti, articoli e allenamenti (si apre la sezione); per le serie di eventi la data è quella della prima occorrenza; filtro "Senza data" nel Calendario (ancora [PROPOSTA]).

---

## 6. Sincronizzazione e offline

### 6.1 Strategia [APPROVATO: offline per Spesa e Today; PROPOSTA: implementazione]
1. **Lettura**: TanStack Query con persistenza in IndexedDB. All'avvio l'app mostra subito i dati in cache, poi aggiorna in background.
2. **Scrittura ottimistica**: ogni modifica aggiorna subito la cache locale e viene messa in una **outbox** (tabella Dexie) con id, tabella, operazione, payload e timestamp.
3. **Svuotamento della outbox**: in ordine, quando c'è rete. Trigger: avvio dell'app, ritorno in primo piano (`visibilitychange`), evento `online`, timer ogni 30 secondi mentre l'app è aperta.
   - **Non si usa la Background Sync API**: Safari iOS non la supporta, quindi la sync avviene quando l'app viene aperta o torna in primo piano.
4. **Id generati dal client** (UUID v7): un elemento creato offline ha già il suo id definitivo; niente rimappature.
5. **Conflitti**: vince l'ultima modifica che arriva al server, campo per campo (vedi 6.4; la proposta iniziale era last-write-wins per riga con `updated_at`). Con un solo utente i conflitti reali sono rari (stesso elemento modificato su due dispositivi offline). Caso speciale: spuntare e togliere la spunta su due dispositivi → vince l'ultima azione, accettabile.
6. **Aggiornamento tra dispositivi**: refetch al ritorno in primo piano. Supabase Realtime solo sulla Spesa (utile con telefono e computer aperti insieme), entro il limite free di 200 connessioni.

### 6.2 Cosa funziona offline
| Sezione | Lettura | Scrittura |
|---|---|---|
| Today (oggi, ieri, domani) | ✓ | ✓ completa, rimanda, riprogramma, aggiungi |
| Spesa | ✓ | ✓ aggiungi, spunta, svuota; suggerimenti dalla cache di product_memory |
| Quick Capture | — | ✓ salva nella outbox (il parser gira nel client) |
| Planner pasti | ✓ settimana corrente in cache | ✓ |
| Allenamenti | ✓ settimane già aperte e storico in cache | ✓ |
| Week, Month, Wishlist, Log, Ricerca | ultima versione in cache, in sola lettura | ✗ con avviso discreto "Serve la connessione" |
| Recupero dati da link | ✗ | ✗ (l'URL viene salvato, i metadati si recuperano dopo) |

Il Log sensibile **non** viene salvato in IndexedDB in chiaro: resta online-only. [PROPOSTA]

### 6.3 Service worker (Serwist)
- Precache della shell dell'app e degli asset statici.
- Strategia network-first per le pagine, fallback alla shell offline.
- Gestione di `push` e `notificationclick` (apre la schermata giusta tramite deep link).

### 6.4 Come è stato realizzato (incremento 3, 10 ottobre 2026)
- **Modifiche come dati** (`lib/sync/ops.ts`, puro e testato): ogni scrittura è un'operazione `insert` / `update` / `delete` su una tabella. La stessa descrizione serve a inviarla a Supabase e ad applicarla ai dati in cache. Gli inserimenti partono come upsert che ignora i doppioni: rimandare una modifica la cui risposta è andata persa non crea nulla due volte.
- **Outbox** (`lib/sync/outbox.ts`, Dexie, database `planner`): le modifiche si inviano una alla volta, in ordine. Senza rete, con errori 5xx o con la sessione da rinnovare (401) l'invio si ferma e riprova al giro successivo; un rifiuto vero del server (4xx) scarta la modifica, avvisa con un toast e rilegge i dati.
- **Cache** (`lib/sync/engine.ts`): il risultato di ogni lettura è "dati del server + modifiche ancora in attesa", quindi un refetch non cancella ciò che non è ancora partito. La cache di TanStack Query è salvata in IndexedDB (7 giorni) per profilo, aree, categorie, liste, ricorrenze, attività, eventi, lista della spesa e catalogo dei prodotti. Il Log non viene salvato.
- **Giorni disponibili offline**: oggi, ieri e domani vengono scaricati a ogni apertura; gli altri giorni solo se già visitati.
- **Conflitti**: vince l'ultima modifica che arriva al server, campo per campo (le azioni rapide inviano solo i campi cambiati). Non si confronta `updated_at`: con un confronto per riga, completare un'attività offline verrebbe annullato da una modifica al titolo fatta più tardi su un altro dispositivo. **[APPROVATO il 10 ottobre 2026]**: sostituisce il confronto su `updated_at` del punto 5 della 6.1.
- **Ricorrenze**: la prossima attività "N giorni dopo" nasce offline insieme al completamento (id deterministico). Le occorrenze a calendario fisso si creano solo con la rete: a ogni apertura, al cambio di giorno e dopo ogni invio riuscito.
- **Registrazioni riservate del Log**: non passano dalla outbox (che è in chiaro sul dispositivo). Dal Quick Capture senza rete l'app risponde "Per questa registrazione serve la connessione".
- **Uscita dall'account**: si prova a inviare ciò che è in attesa, poi la cache salvata viene cancellata. Le modifiche non inviate restano nella outbox, legate all'utente, e partono al prossimo accesso.
- **Service worker**: sorgente in `app/sw.ts`, compilato in build da `@serwist/turbopack` e servito come file statico su `/serwist/sw.js` con scope `/` (stessa registrazione del vecchio `/sw.js`, quindi l'iscrizione push resta valida). Precache di script, stili, font e delle schermate; le richieste verso Supabase non passano dal service worker. Un nuovo deploy si vede alla seconda apertura dell'app.
- **Avviso di stato**: una riga discreta in alto, solo quando serve ("Sei offline", "N modifiche in attesa").

---

## 7. Notifiche

### 7.1 Vincoli verificati
- iPhone: Web Push solo con la PWA **installata nella schermata Home** (iOS 16.4+), permesso richiesto **da un gesto dell'utente** (un pulsante), mai al caricamento della pagina. In Safari normale la Push API non è disponibile.
- Vercel Hobby: cron al massimo una volta al giorno, con precisione di un'ora → inadatto alle notifiche.
- Supabase: `pg_cron` + `pg_net` possono invocare una Edge Function ogni minuto, con i segreti in Vault. **[DA VERIFICARE]** disponibilità di Supabase Cron sul piano Free (spike S3): la pagina prezzi non lo esclude ma non lo cita esplicitamente.

### 7.2 Flusso [PROPOSTA]
1. Quando un elemento viene creato o modificato, il client (o un trigger) calcola le notifiche secondo il livello di attenzione [APPROVATO, Product Definition 5.4]:
   - Bassa: nessuna.
   - Media: una notifica all'orario (o all'orario della morning overview se senza orario).
   - Alta: notifica + richiamo il giorno prima.
   - Fasce di silenzio: le notifiche che cadono dentro vengono spostate alla fine della fascia (tranne le alte, se configurato).
   - Attività dei pasti: notifica all'orario `meal_prep_reminder_time` (proposta 20:00) del giorno prima, se il pasto non è ancora preparato; per un pasto di oggi, all'orario dell'attività.
   Le righe vanno in `reminders`.
2. **Supabase Cron ogni minuto** → `net.http_post` verso l'Edge Function `dispatch-reminders`.
3. La funzione seleziona i `reminders` con `fire_at <= now()` e `sent_at is null` (max 50 per giro), ricontrolla che il target esista e non sia già completato, invia il push a tutte le subscription dell'utente, segna `sent_at`. In caso di risposta 404/410 elimina la subscription scaduta.
4. Payload: titolo neutro per i contenuti sensibili, deep link alla schermata.

**Rischio e alternativa**: la Edge Function gira su Deno; la libreria `web-push` va importata con `npm:web-push` e la compatibilità va provata (spike S1). Se non funziona, il cron Supabase chiama invece una route Next.js su Vercel (`/api/cron/dispatch`, runtime Node, protetta da un segreto condiviso). Le invocazioni stanno comodamente nei limiti free in entrambi i casi (~43.000 al mese).

### 7.3 Onboarding notifiche
- Su iPhone, se l'app non è installata, una schermata spiega come aggiungerla alla Home (Condividi → Aggiungi alla schermata Home).
- Il permesso si chiede solo da un pulsante esplicito in Impostazioni o al primo promemoria impostato, mai all'avvio.

### 7.4 Come è stato realizzato (incremento 9, 10 ottobre 2026)
- **Scostamento dal punto 1 del flusso [APPROVATO il 10 ottobre 2026]**: le notifiche non vengono scritte in anticipo dal client. A ogni giro del cron la Edge Function `dispatch-reminders` le ricava dallo stato reale di attività ed eventi per gli ultimi 10 minuti, le registra in `reminders` con una chiave (`dedupe_key`) e invia ciò che è in attesa. Così le serie di eventi notificano senza aprire l'app, e ciò che è completato, spostato o eliminato non notifica: non c'è nulla da tenere allineato.
- **Regole** in `lib/reminders/plan.ts` (puro, con test):
  - Media: all'orario; senza orario all'ora del mattino (`morning_overview_time`). Le attività "nel periodo" avvisano nell'ultimo giorno utile.
  - Alta: in più il richiamo del giorno prima, alla stessa ora locale; senza orario all'ora della revisione serale.
  - Eventi: all'inizio (quelli di tutto il giorno al mattino); le serie rispettano eccezioni e cambio dell'ora.
  - Promemoria (`tasks.remind`, incremento 27): la stessa notifica della media, anche con attenzione bassa o con il livello spento nelle impostazioni.
  - Pasti: l'attività "Preparare … di domani" avvisa a `meal_prep_reminder_time` se è ancora aperta (quella di un pasto di oggi, al suo `time`), qualunque sia l'attenzione.
  - Silenzio: l'invio slitta alla fine della fascia e il testo si adegua ("Ieri alle 23:00"); le alte la attraversano solo con `quiet_allow_high`. Un elemento con orario dentro la fascia viene quindi avvisato dopo il suo orario.
  - Panoramica del mattino e revisione della sera: facoltative, spente in partenza; la sera solo se resta qualcosa di aperto.
  - Un elemento creato o modificato dopo l'orario previsto non manda l'avviso in ritardo. Spostato a un altro orario, avvisa di nuovo (la chiave contiene data e ora).
- **Stesso codice in produzione e nei test**: `pnpm build:functions` impacchetta il modulo in `supabase/functions/dispatch-reminders/plan.gen.js` (le librerie restano fuori, Deno le prende da npm alle versioni di `package.json`); `pnpm test` fallisce se il file non è aggiornato. Dopo una modifica alle regole la funzione va ripubblicata.
- **Prova senza invii**: chiamata con `{"dryRun": true, "at": "<istante>", "minutes": <n>}` la funzione risponde con ciò che registrerebbe.
- Il registro più vecchio di 30 giorni viene tolto una volta al giorno.
- **Impostazioni → Notifiche**: attivazione per dispositivo; preferenze (livelli, pasti, mattino, sera, orari, silenzio) valide per tutti i dispositivi, salvate solo con la rete.
- Non incluso: notifiche dal Personal Log (le registrazioni non hanno un livello di attenzione, quindi la regola dei titoli neutri oggi non ha casi); anticipo configurabile per gli eventi; apertura diretta dell'elemento dalla notifica (si apre Oggi).

---

## 8. Quick Capture e parser

- Modulo puro `lib/parser/` (TypeScript), eseguito nel client: funziona offline ed è istantaneo.
- Input: testo + data di riferimento + timezone. Output: `{ kind, title, date, time, durationMin, windowEnd, category, sensitive, confidence, spans }` dove `spans` indica quali parti del testo hanno generato ogni campo (per evidenziarle e correggerle).
- Il prototipo contiene già una prima versione funzionante delle regole (artboard Quick Capture): da riscrivere in TypeScript con test.
- **Test-driven**: una suite di frasi italiane reali (quelle del brief e del prototipo, più quelle che Bibi userà) con il risultato atteso. Ogni bug trovato nell'uso diventa un nuovo caso di test.
- Le parole chiave del Log si leggono da `log_categories.keywords`, così il parser impara categorie nuove senza cambiare codice.
- Allenamenti: il parser riceve le discipline (`activities`: quelle predefinite più quelle già scritte nell'app, mai i nomi arrivati da Salute). Una frase è un allenamento se **comincia** con una di queste, come parola intera; con una ripetizione, una scadenza o "ricordami" resta un'attività o un evento.
- Fallback AI: [FUTURO], come da Product Definition.

---

## 9. Integrazioni

### 9.1 Google Calendar [APPROVATO: lettura + scrittura dei soli eventi creati nell'app]
- **OAuth 2.0** con un progetto Google Cloud personale. Scope: `calendar.events` (lettura/scrittura eventi) e `calendar.calendarlist.readonly` (elenco calendari).
- **Stato di pubblicazione dell'app OAuth**: in stato "Testing" i refresh token scadono dopo **7 giorni**, quindi l'integrazione smetterebbe di funzionare ogni settimana. Va portata in stato "In production" senza verifica, accettando la schermata "app non verificata" al primo collegamento. **[DA VERIFICARE]** al momento della configurazione che questo sia consentito per gli scope scelti con un solo utente.
- **Sync in lettura** (per ogni calendario selezionato):
  - Prima sync: eventi da 30 giorni fa a 12 mesi avanti con `singleEvents=true` (le ricorrenze arrivano già espanse).
  - Sync successive incrementali con `syncToken`; se Google risponde 410, si rifà la sync completa.
  - Quando: all'apertura dell'app (al massimo ogni 10 minuti) e nella manutenzione giornaliera.
  - Upsert su `events` con `source = 'gcal'` e chiave unica (`gcal_calendar_id`, `gcal_event_id`).
- **Scrittura**: gli eventi creati nell'app vengono inseriti nel calendario predefinito scelto, con `extendedProperties.private.plannerId = events.id`. In lettura, un evento con quella proprietà viene riconosciuto e non duplicato.
- **Proprietà unica**: gli eventi `source = 'gcal'` non si modificano nell'app (pulsante "Apri in Google Calendar"). Gli eventi nati nell'app si modificano nell'app e l'app aggiorna GCal; se vengono modificati in GCal, alla sync successiva vince GCal e l'app mostra le modifiche.
- Notifiche push di Google (canali watch): [FUTURO], la sync su apertura basta per un uso personale.

### 9.1b Google Calendar dall'indirizzo segreto iCal [RICHIESTO il 15 ottobre 2026, D56; realizzato nell'incremento 29]
- **Perché così**: la sync OAuth (9.1) aspetta ancora il progetto Google Cloud. Ogni calendario Google ha un "Indirizzo segreto in formato iCal" (Impostazioni → calendario → Integra calendario) che restituisce l'intero calendario in `.ics`: basta per leggere, senza client OAuth né verifica dell'app. Quando arriverà 9.1, gli stessi eventi verranno collegati (stesso id), non duplicati.
- **Segreto**: l'indirizzo vale come una password. Si incolla in Impostazioni → Calendari → Google Calendar (`/settings/google`), viene verificato e custodito in Vault (`gcal:<owner_id>:<gcal_calendars.id>`, funzioni `gcal_set_feed`/`gcal_get_feed`/`gcal_delete_feed`, solo service role); il client non lo rilegge mai. Va via con l'eliminazione dell'account (`delete_account_secrets`).
- **Edge Function `gcal-ics`** (JWT verificato nel codice, come `icloud-caldav`): `connect` (controlla la forma `https://calendar.google.com/calendar/ical/<id>/private-<chiave>/basic.ics`, scarica, salva in `gcal_calendars` con il nome `X-WR-CALNAME` e in Vault), `fetch` (scarica e restituisce il file), `disconnect` (toglie indirizzo, calendario ed eventi). Scarica solo da `calendar.google.com`, senza seguire redirect, al massimo 15 MB.
- **Logica nel client**: `lib/gcal/feed.ts` (puro, con test: forma dell'indirizzo, eventi del periodo, impronta del contenuto, piano di scrittura) e `lib/gcal/sync.ts`. Il file passa dal parser di 9.5. Si tengono gli eventi da 30 giorni fa in poi; per ognuno un'impronta (cyrb53 di campi ed eccezioni) salvata in `events.gcal_etag`: si riscrivono solo gli eventi cambiati. Un evento sparito dal file si toglie, tranne se è uscito dal periodo perché passato.
- **Dati**: `events.source = 'gcal'`, `gcal_calendar_id` (id Google del calendario), `gcal_event_id` (UID), id deterministico da `ics:<UID>` come import e iCloud. `gcal_calendars.last_error` segnala un indirizzo reimpostato su Google (404). Area e attenzione non vengono toccate dalla sync.
- **Sync**: all'apertura e al ritorno in primo piano, al massimo ogni 10 minuti (`useGcalAutoSync`), e con "Aggiorna ora". Google aggiorna l'indirizzo segreto con un ritardo che può arrivare a qualche ora.
- **[DA VERIFICARE]** con il calendario reale: dimensione del file, ritardo di aggiornamento, eventi ricorrenti modificati.

### 9.1c Tipi di evento: spedizioni e compleanni [RICHIESTO il 15 ottobre 2026, D57; realizzato nell'incremento 29]
- `events.kind`: `event`, `shipment`, `birthday`. Logica in `lib/events/kind.ts` (puro, con test).
- **Spedizione**: un evento letto da un file o da un calendario esterno (Google, iCloud, import) il cui titolo inizia con 📦 (`kindFromTitle`, in `toEventInput`). Il pacchetto si toglie dal titolo mostrato e lo sostituisce un'icona.
- **Compleanno**: si crea nell'app (Aggiungi → Evento → "Compleanno"): tutto il giorno, `rrule = FREQ=YEARLY` (per il 29 febbraio `FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1`, così cade l'ultimo giorno di febbraio). Eliminando: "Solo quest'anno" o "Tutti gli anni".
- **Discreti**: `splitQuiet` li separa dall'agenda. Non contano nel carico, nella panoramica del mattino né tra le occasioni degli outfit (le spedizioni). In Oggi una riga grigia sotto il titolo del giorno (`QuietEvents`); in Settimana in cima alla colonna (desktop) e sotto la barra del giorno (mobile); nel Mese nell'anteprima del giorno e nella descrizione per lo screen reader, nessun segno nelle celle. Le notifiche seguono l'attenzione, come per gli altri eventi (bassa di default: nessuna notifica).

### 9.1d Categorie degli eventi e giorni in viaggio [RICHIESTO il 20 ottobre 2026, D72; realizzato nell'incremento 36]
- `events.kind` accetta anche `appointment`, `travel`, `stay`, `ticket`, `reservation`, `deadline` (migrazione `20261020100000_event_categories.sql`).
- **Riconoscimento** (`kindFromTitle` in `lib/events/kind.ts`, puro, con test): prima l'emoji a inizio titolo (✈ 🚆 🚌 ⛴ viaggio, 🏨 🛏 soggiorno, 🎟 🎭 🎬 biglietto, 🍽 🥂 prenotazione, 🩺 💇 💅 🦷 appuntamento, ⏰ 💳 🧾 scadenza, 📦 spedizione), poi le parole, in minuscolo e senza accenti, in quest'ordine: parole forti di scadenza («scadenza», «rinnovo»), verbi da attività («preparare», «controllare», «prenotare»…: il titolo è un'attività intorno all'evento, resta `event`), viaggio, soggiorno, biglietto, appuntamento, prenotazione, parole deboli di scadenza («pagamento», «abbonamento»), «prenotazione». Una freccia tra due luoghi senza altre parole è un viaggio («CA939 · Pechino → Roma»). Formato reale della schedulazione: `✈ CA940 · Roma Fiumicino (FCO) → Pechino (PEK)`, `🏨 Nome — camera` di più giorni; i treni a volte senza emoji (`Treno Italo 9927 · Roma Termini → Napoli Afragola`).
- **Dove si applica**: file `.ics`, Google (l'impronta comprende il tipo, quindi alla prima sync dopo l'aggiornamento gli eventi si riscrivono una volta con il tipo nuovo), iCloud (prima non salvava il tipo: ora lo salva e, a ogni sync, corregge quello degli eventi non cambiati) ed eventi dell'app (Quick Capture e modifica: il tipo segue il titolo; il compleanno resta una scelta).
- **Aspetto**: le nuove categorie restano nell'agenda (non sono discrete come spedizioni e compleanni). `KindIcon` mostra l'icona grigia della categoria (viaggio: aereo, treno, autobus, nave o auto da `travelMode`), `displayTitle` toglie l'emoji che ha dato la categoria. In Oggi, Settimana (desktop e mobile) e nel dettaglio dell'evento.
- **Giorni in viaggio** (`lib/days/travel.ts`, puro, con test): `travelDays` legge gli eventi da 30 giorni prima a 30 dopo il periodo mostrato e segna: il giorno di ogni viaggio con orario o tratta (un promemoria di tutto il giorno non basta); ogni giorno di un soggiorno; dal check-in al check-out scritti come due eventi; dalla partenza al ritorno seguendo le tratte (`travelRoute` legge «A → B», «A - B», «da A a B», «from A to B»; due luoghi sono uguali se hanno una parola in comune), al massimo 30 giorni tra una tratta e l'altra e 60 in tutto. Le tratte dentro un viaggio già trovato non ne aprono un altro.
- **Niente righe nuove**: `useDayMarks` unisce i segni di `day_marks` e quelli ricavati (`withTravelDays`, id `auto:travel:<giorno>`, campo `auto` con i titoli). Togliere un viaggio ricavato salva in `question_answers` la chiave `travel:<giorno>` con `no` (D70: la risposta No non torna) ed elimina l'eventuale riga a mano; il toast «Viaggio tolto» ha Annulla (`toggleMarkPlan` in `lib/days/marks.ts`). Rimetterlo a mano crea una riga normale.
- **[DA VERIFICARE]** con i dati reali: parole che sbagliano categoria.
- **Eventi doppi** (D73): `withoutIcloudDuplicates` in `lib/events/duplicates.ts` (puro, con test), applicato in `fetchEvents`, quindi in tutte le viste e nei giorni in viaggio. Un evento iCloud non ripetuto è la copia di uno di Google se hanno inizio e fine entro 30 minuti (o gli stessi giorni, se di tutto il giorno) e almeno una parola del titolo di tre caratteri in comune. Nessuna riga cambia. Restano doppi nella ricerca (`search_all`, lato database).

### 9.1e Modifiche locali degli eventi esterni [RICHIESTO il 2 dicembre 2026, D81; realizzato nell'incremento 49]
- **Perché a parte**: la sync riscrive gli eventi di Google (`gcal_etag`, 9.1b) e iCloud: una modifica sulla riga `events` andrebbe persa. Le modifiche stanno in `event_overrides` (migrazione `20261202100000_event_overrides.sql`, RLS e quattro policy come le altre tabelle), una riga per evento (`unique (event_id)`, `on delete cascade`), agganciata allo **stesso id** dell'evento: la sync riscrive l'evento, la modifica resta. Se l'evento sparisce dal calendario la sync lo elimina in modo morbido (`deleted_at`): la modifica resta ma non si vede, e se torna torna anche lei.
- **Campi**: `changed text[]` elenca i campi davvero cambiati (`title`, `notes`, `location`, `time`, `area`, `attention`); contano solo quelli, così «nessuna descrizione» e «nessuna area» si possono scegliere. `time` = `start_at`/`end_at`. `base_etag` è l'impronta originale al momento della modifica.
- **Applicazione in lettura**: `applyOverrides` (`lib/events/overrides.ts`, puro, con test), in `fetchEvents` dopo `withoutIcloudDuplicates` (le copie si confrontano sugli orari originali). L'evento resta con lo stesso id e prende `override: { changed, original, stale }`, quindi tutte le viste, le notifiche del client e i giorni in viaggio lo vedono già modificato. L'orario non si applica a serie (`rrule`) né a eventi di tutto il giorno; per le serie valgono gli altri campi su tutta la serie.
- **Domanda se l'originale cambia** (D70): `stale` quando `base_etag` è diverso dall'impronta attuale. Il foglio chiede «Tengo la mia» (`keepOverride`, aggiorna `base_etag`) o «Usa l'originale» (toglie la modifica). La domanda non torna.
- **Scrittura**: direttamente nel database, senza outbox (`saveOverride`, `clearOverride`), con messaggio chiaro offline. «Ripristina originale» ha Annulla.
- **UI**: `components/today/external-event-sheet.tsx`, usato da `ItemEditor` per `source` `gcal` e `icloud` (non per imayoga né per gli eventi condivisi).
- **Notifiche del server**: `planReminders` riceve `overrides` (`PlanInput`) e applica `applyOverrides` prima di tutto, quindi orario, luogo, titolo e attenzione modificati valgono anche per gli avvisi (il richiamo del giorno prima, l'avviso all'inizio, la panoramica del mattino). `dispatch-reminders/index.ts` legge `event_overrides` del proprietario; `plan.gen.js` si rigenera con `pnpm build:functions`. L'ultima modifica dell'evento è la più recente tra l'evento e la modifica (`updated_at`): spostare un evento a un orario già passato non genera un avviso in ritardo. **Pubblicata il 2 dicembre 2026** (versione 10 di `dispatch-reminders`; il 3 dicembre la versione 11, che legge anche gli eventi spostati da lontano; la 14 aggiunge gli spostamenti delle occorrenze e include gli avvisi dei film (D79) `verify_jwt` spento come prima: si autentica con `x-cron-secret`); dai log, i giri del cron rispondono 200 con tempi in linea con la versione 9. Ogni modifica a `plan.ts` richiede di rigenerare `plan.gen.js` e di ripubblicare la funzione.
- **Ricerca**: `search_all` (migrazioni `20261202125000` e `20261202135000`) unisce `event_overrides` solo per `source in ('gcal','icloud')` dello stesso proprietario e mostra titolo, luogo e orario modificati; l'evento si trova anche dal testo originale (titolo, descrizione e luogo di prima).
- **Azioni del GPT**: `buildAgenda` (`lib/chatgpt/actions.ts`) riceve `overrides` e li applica dopo `withoutIcloudDuplicates`, quindi l'agenda mostra titolo, luogo e orario modificati; `chatgpt-actions/index.ts` li legge (solo del proprietario). Le scritture del GPT (nuove attività ed eventi) non cambiano. **Pubblicata il 3 dicembre 2026** (versione 2 di `chatgpt-actions`, `verify_jwt` spento: si autentica con il token personale); `/openapi.json` risponde 200 e senza token l'agenda 401. Non provata con un vero token del GPT.
- **Evento spostato da lontano**: gli eventi si leggono per la data originale (finestra della vista, ±3 giorni nelle notifiche, periodo ±1 giorno nel GPT), quindi uno spostato dalla modifica dentro la finestra ma con l'originale fuori non veniva letto. `overrideIdsMovedInto` (puro, con test) dice quali id aggiungere; lo usano `fetchEvents`, `dispatch-reminders` e `chatgpt-actions`, con una seconda lettura per id. Verificato nel browser: un evento del 20 dicembre spostato al 3 compare nella settimana del 30 novembre e non in quella del 14 dicembre. La ricerca non ha il problema (`search_all` unisce le tabelle).
- **Trascinare e ridimensionare** (D82, incremento 50): `WeekGrid` usa i pointer events (non il drag HTML5) sui blocchi con orario che si possono cambiare: eventi singoli dell'app (`canMoveEvent`) o esterni con orario (`canOverride` + `canOverrideTime`, via `retimedOverrideRow`), attività con orario aperte e proprie. Logica pura in `lib/calendar/view.ts` (`dragPlacement`, passo `DRAG_STEP_MIN` = 15, `instantAtMinute`, `minutesToTime`), con test. Il giorno si ricava dalla colonna sotto il puntatore (`dayAt`), il minuto dalla posizione nella colonna; il bordo in basso è il maniglione di `ridimensiona`, ancorato alla fine vera del blocco (un blocco corto è disegnato più alto della sua durata). Il clic dopo il rilascio è soppresso (60 ms). Tastiera: Alt + frecce, con Maiusc la durata. Il salvataggio è in `retime` della pagina Settimana: eventi dell'app con `updateEvent` (offline va in outbox), attività con `useTaskActions().retime`, eventi esterni con `saveOverride` (serve la connessione); sempre con Annulla.
- **Attenzione a pubblicare dal ramo giusto**: `dispatch-reminders` è modificata da più lavori (qui gli override D81 e D82, altrove i film D79). Pubblicare da un ramo che non ha l'ultimo `main` cancella le modifiche degli altri (successo il 3 dicembre: la versione 13 aveva tolto gli avvisi dei film, rimessi dalla 14). Prima di pubblicare: unire `main`, rigenerare con `pnpm build:functions` e confrontare la versione online (`get_edge_function`) con quella attesa.
- **[DA VERIFICARE]** con Google e iCloud veri: che l'impronta cambi davvero solo quando l'evento cambia, e che la sync non elimini mai in modo definitivo gli eventi con una modifica.

- **Orario di una singola occorrenza** (D81, seguito): la sync riscrive `event_exceptions` a ogni cambiamento della serie, quindi lo spostamento sta in `event_occurrence_overrides` (migrazione `20261203100000`, RLS e quattro policy, `unique (event_id, original_start)`, `original_start` = inizio previsto dalla serie). `mergeOccurrenceOverrides` (`lib/events/overrides.ts`, puro, con test) li trasforma in eccezioni con id `occ:<id>`, che prendono il posto di quella della fonte per la stessa occorrenza: `eventsForDay` e tutto ciò che lo usa (viste, notifiche, GPT) li vedono senza altre modifiche. `eventsForDay` ora trova anche un'occorrenza spostata *lontano* (prima la serie si espandeva solo da un giorno prima a uno dopo, quindi uno spostamento di più giorni non compariva): per ogni eccezione con `new_start_at` aggiunge il suo inizio originale. `Occurrence.exceptionId` dice se l'occorrenza è spostata (`occ:…`). `touchedByOccurrences` porta l'ultima modifica della serie a quella dello spostamento (niente avviso in ritardo). Foglio: `external-event-sheet.tsx` (Sposta questa occorrenza, Ripristina occorrenza, Annulla); Settimana: le occorrenze di serie esterne si trascinano (`retime` → `saveOccurrenceOverride`). **Serie create nell'app**: la stessa interfaccia (`OccurrencePanel`, `OccurrenceMoveSheet` in `components/today/occurrence-move.tsx`, condivisa con le serie esterne) ma lo spostamento è una normale eccezione in `event_exceptions` (nessuna sync la riscrive): `moveOccurrence` / `resetOccurrence` in `lib/data/api.ts`, via outbox (anche offline); `canMoveOccurrence` in `lib/calendar/view.ts`. Notifiche e GPT le leggono già dalle eccezioni, senza ripubblicare le funzioni. `lib/sync/ops.ts` confronta gli istanti per valore (`sameValue`), non come testo: il server scrive `…+00:00`, il client `….000Z`, e senza questo la cancellazione e il nuovo spostamento in attesa non riconoscevano la riga già letta. Le notifiche (`planReminders(…, occurrenceOverrides)`) e il GPT (`buildAgenda(…, occurrenceOverrides)`) li leggono: **pubblicate il 3 dicembre 2026** (`dispatch-reminders` versione 14, `chatgpt-actions` versione 3: contenuto online identico al repository). Verificato nel browser: trascinamento (10:00 → 12:00 solo per quel giovedì), spostamento dal foglio a nove giorni di distanza (compare nella settimana giusta e non in quella originale), ripristino.

### 9.2 imayoga [APPROVATO il 10 ottobre 2026: sola lettura, solo lezioni pubblicate, accesso con token]
- **Cosa espone** il progetto Supabase `ima-yoga` (id `fmlndlnpooyrvnzhmota`): `classes` (data, ora di inizio, tipo, livello, `published`, `is_individual`, `personal_client_id`), `bookings` (stato `booked` o `waitlist`), `events` (nome, data, ora, luogo, `published`, `archived`). Le lezioni non hanno né durata né luogo.
- **Regole (D11)**:
  - solo lezioni con `published = true`; le bozze non entrano;
  - durata **60 minuti** (`end_at = start_at + 60 min`); gli orari sono sempre italiani (`Europe/Rome`), qualunque sia il fuso del profilo;
  - lezioni individuali solo se prenotate (almeno un `booked`) o assegnate a un'allieva (`personal_client_id`); gli slot vuoti restano fuori;
  - entrano anche gli eventi pubblicati e non archiviati, con il loro luogo e la stessa durata;
  - sola lettura: nessuna scrittura verso imayoga.
- **Su ima-yoga**: funzione `planner_feed(p_token, p_from, p_to)` (security definer, eseguibile da `anon`) che restituisce lezioni ed eventi pubblicati con `is_individual`, numero di prenotati e `assigned`. Il token si confronta con l'impronta SHA-256 conservata in `planner_feed_tokens` (RLS, solo admin); un token sbagliato dà errore (403), non un elenco vuoto. La funzione pubblica `public_calendar_preview` non bastava: non dice se una lezione è individuale né se è prenotata. Copia della migrazione in `supabase/external/ima-yoga_planner_feed.sql` (il repository di imayoga non ha una cartella di migrazioni).
- **Segreto**: `imayoga:<owner_id>` in Vault del planner, con indirizzo, chiave publishable di imayoga e token. È **per utente**: solo l'account che ha il segreto riceve le lezioni; gli altri account del planner ottengono `not_configured`. Creato a mano via SQL per l'account di Bibi; il token è stato generato dentro il database e non compare in nessun file. Per revocarlo basta eliminare la riga di `planner_feed_tokens`.
- **Edge Function `imayoga-feed`** (JWT verificato nel codice, come `icloud-caldav`): autentica l'utente, legge il segreto con `imayoga_get_feed_config` (solo service role) e fa una sola chiamata https a `planner_feed` su `*.supabase.co`, senza seguire redirect. Risponde `{ ok, items }` oppure `not_configured`, `invalid_token`, `imayoga_unreachable`.
- **Logica nel client**, in `lib/imayoga/`: `map.ts` (puro, con test: riga del feed → evento, filtro degli slot individuali vuoti, titoli, durata e fuso, piano di sync) e `sync.ts` (orchestrazione), più `hooks.ts`.
- **Dati**: `events.source = 'imayoga'`; l'id dell'evento deriva da quello della lezione (`imayoga:class:<id>`, `imayoga:event:<id>`), quindi non servono colonne di collegamento e una seconda sync non duplica. Tabella `imayoga_accounts` (RLS e quattro policy): la riga dice che le lezioni sono seguite e tiene `last_synced_at` e `last_error`.
- **Titoli**: "Tipo · Livello" (es. "Ashtanga · Intermedio"); per le individuali "Lezione individuale", senza il nome dell'allieva. Area "Insegnamento yoga" alla creazione; area e attenzione non vengono poi toccate dalla sync.
- **Sync**: periodo da 30 giorni fa a 12 mesi avanti; all'apertura dell'app e al ritorno in primo piano (al massimo ogni 10 minuti), più "Aggiorna ora" in Impostazioni → Lezioni imayoga. Si scrive solo ciò che è cambiato. Una lezione che il feed non elenca più (eliminata, tolta dalla pubblicazione, individuale rimasta senza prenotazioni) viene segnata `deleted_at`, tranne quando è solo uscita dal periodo perché passata; se torna nel feed, torna anche nell'app.
- **Scollega**: gli eventi `source = 'imayoga'` vengono segnati `deleted_at` e la riga di `imayoga_accounts` eliminata; il segreto resta, quindi si può ricollegare.
- **Proprietà unica**: gli eventi `source = 'imayoga'` non si modificano nell'app.
- **Prenotati (11 ottobre 2026)**: `planner_feed` restituisce anche `capacity`, `booked` e `waitlist` (nomi, in ordine di prenotazione) e `assigned_name`; delle persone esce solo il nome. La sync li salva in `events.lesson` (jsonb: `individual`, `capacity`, `booked`, `waitlist`, `assigned`), così il dettaglio si legge anche senza rete; un cambio nei prenotati conta come modifica della lezione. Il dettaglio è `components/today/lesson-sheet.tsx`.
- **Da preparare (11 ottobre 2026)**: attività con `source = 'lesson'` ed `event_id`, id deterministico (`lesson-prep:<id evento>`), creata e tolta via outbox (`lib/data/lessons.ts`). Lo stato della lezione si legge dall'attività (assente = niente da preparare, aperta = da preparare, completata = preparata): nessuna colonna sull'evento e nessun trigger. Regole pure in `lib/imayoga/prep.ts` (con test): giorno prima della lezione, mai prima di oggi; dopo ogni sync le preparazioni aperte seguono la lezione (tolta → attività eliminata; altro giorno → attività spostata; nuovo nome o orario → titolo e dettaglio aggiornati). Scollegando imayoga le preparazioni aperte si eliminano.
- **[FUTURO]** sync lato server, se servirà per le notifiche.

### 9.3 Recupero dati dai link (wishlist)
- Route handler `/api/link-preview?url=` eseguito su Vercel.
- Lettura in ordine di priorità: JSON-LD `Product` (nome, immagine, `offers.price`, valuta), Open Graph (`og:title`, `og:image`, `product:price:amount`), `<title>`.
- Protezioni: solo `http/https`, risoluzione DNS e blocco di IP privati/locali (anti-SSRF), timeout 5 secondi, massimo 1,5 MB letti, al massimo 3 redirect, user agent dichiarato.
- Campi non trovati restano vuoti, con l'indicazione nell'interfaccia di cosa non è stato recuperato. Mai valori inventati.
- **Limite noto**: Amazon, Zalando, Sephora e Douglas spesso bloccano richieste automatiche o rendono i dati via JavaScript. Ci aspettiamo risultati parziali; vanno misurati su link reali di Bibi (incremento 7).
- Le immagini restano come URL esterni (nessuna copia in Storage nell'MVP).
- **Come è stato realizzato (incremento 8, 10 ottobre 2026)**:
  - La route è `POST /api/link-preview` con l'indirizzo nel corpo JSON, non `?url=`: così il link non finisce nei log delle richieste. Risponde solo a chi ha una sessione valida dell'app (token verificato su Supabase Auth): non è un proxy aperto.
  - Anti-SSRF in due tempi: controllo dell'indirizzo (`lib/wishlist/ssrf.ts`: solo http/https, porte 80 e 443, niente credenziali, niente host interni o IP non pubblici) e controllo degli indirizzi risolti **dentro la connessione stessa** (`lookup` personalizzato in `lib/wishlist/fetch-page.ts`), così un nome che cambia risposta tra controllo e richiesta non passa. Ogni redirect viene ricontrollato.
  - Lettura dei metadati in `lib/wishlist/metadata.ts` (JSON-LD `Product` anche dentro `@graph`, poi Open Graph, poi `<title>`); solo immagini https.
  - I dati del link riempiono solo i campi vuoti; ciò che è scritto a mano non viene toccato. L'interfaccia dice cosa non è arrivato ("Dal link non è arrivato: prezzo").
  - Un articolo salvato con un link ma senza dati (dal Quick Capture o senza rete) viene completato alla prima apertura della wishlist con la connessione; il tentativo viene segnato anche se fallisce, per non riprovare a ogni apertura ("Rileggi il link" dall'articolo).
  - **Prima misura, dal computer di sviluppo** (non da Vercel, e senza i link reali di Bibi): pagine prodotto di Apple Store e The Ordinary complete di nome, immagine, prezzo e marca; Amazon e Zalando raggiungibili (provate solo pagine non di prodotto); Sephora e Douglas rispondono 403 alle richieste automatiche, quindi per loro il link resta salvato e i dati si scrivono a mano. Da ripetere dal deploy con link veri.

### 9.4 Import da ChatGPT [APPROVATO: incolla + formato guidato]
- Parser client per righe `Nome | Marca | Categoria | Prezzo | Nota`, con fallback tollerante per elenchi puntati e numerati.
- Prezzi con `~` o "circa" → `price_is_estimate = true`.
- Righe non riconosciute restano nell'anteprima come testo modificabile.
- Realizzazione (incremento 8): `lib/wishlist/chatgpt.ts` e `lib/wishlist/price.ts`. Accetta anche tabelle Markdown; con il formato guidato le frasi senza barre sono commento e si saltano. Di un intervallo di prezzo ("25-30 €") si tiene il valore più basso, come indicativo; un prezzo illeggibile resta nella nota. Nell'anteprima si corregge il nome e si sceglie cosa importare; gli altri campi si modificano dopo, dall'articolo.

### 9.5 Import da file .ics [APPROVATO il 10 ottobre 2026: import una tantum, prima della sync]
- Da Impostazioni → Dati → Importa da calendario (`/settings/import`). Uno o più file `.ics` (export di Google Calendar, Calendario Apple, Outlook), letti nel browser: nessun dato passa da un server diverso da Supabase.
- Parser puro in `lib/import/ics.ts`: `VEVENT` → evento, `VTODO` aperto → attività. Gestisce giorni interi (fine esclusa), UTC, `TZID` e orari senza fuso (fuso del profilo), `RRULE` (con `UNTIL` riportato al giorno locale), `EXDATE` e occorrenze modificate (`RECURRENCE-ID`) come `event_exceptions`.
- Anteprima prima del salvataggio: periodo "Da oggi in poi" (predefinito) o "Tutto", selezione voce per voce, e passaggio Evento → Attività per le voci non ricorrenti. Le voci non importabili (annullate, completate, senza data) sono elencate con il motivo.
- Gli elementi importati sono dell'app (`source = 'app'`, modificabili). L'id è deterministico dall'UID del file (`ics:<UID>`, `ics-task:<UID>`): reimportare non duplica e un elemento eliminato non viene ricreato.
- **Da tenere presente per la sync Google (9.1)**: l'`iCalUID` di un evento Google coincide con l'UID dell'export. La sync deve riconoscere gli eventi già importati (stesso id deterministico) e collegarli invece di duplicarli, e non deve riscriverli su GCal.
- Limiti noti: la ripetizione dei `VTODO` non viene importata; le occorrenze modificate di una serie mantengono titolo e luogo della serie; i fusi con nome non IANA (alcuni export di Outlook) vengono letti nel fuso del profilo, con avviso nell'anteprima.

### 9.6 Calendario iCloud via CalDAV [APPROVATO il 10 ottobre 2026: sola lettura, in aggiunta a Google]
- **Perché così**: una PWA non può leggere il calendario dell'iPhone (EventKit è riservato alle app native). Gli eventi di Bibi stanno in parte su iCloud e in parte su Google: quelli iCloud si leggono via CalDAV, quelli Google con la sync 9.1.
- **Credenziali**: Apple ID + **password per app** generata da Bibi su account.apple.com (richiede l'autenticazione a due fattori). Inserite una volta in Impostazioni → Calendari → Calendario iCloud (`/settings/icloud`), verificate contro iCloud e custodite in Vault (segreto `icloud:<owner_id>`); il client non le rilegge mai. La password per app si revoca da Apple senza toccare quella dell'account.
- **Edge Function `icloud-caldav`**: porta d'accesso autenticata con il token dell'utente. Azioni: `connect` (verifica e salva le credenziali), `disconnect` (elimina credenziali, calendari ed eventi iCloud), `dav` (inoltra una richiesta aggiungendo le credenziali). Inoltra solo `PROPFIND` e `REPORT`, solo in https verso `caldav.icloud.com` e `pNN-caldav.icloud.com`, senza seguire redirect: la sola lettura è garantita dal server e le credenziali non possono finire altrove.
- **Logica nel client**, in moduli di `lib/icloud/`: `caldav.ts` (puro, con test: costruzione delle richieste, lettura delle risposte multistatus, confronto degli etag) e `sync.ts` (orchestrazione). Il contenuto `.ics` di ogni evento passa dal parser di 9.5 (`lib/import/ics.ts`), senza copie.
- **Scoperta**: `current-user-principal` → `calendar-home-set` (memorizzato in `icloud_accounts.home_url`) → elenco dei calendari di eventi con nome, colore e `ctag`. Bibi sceglie quali seguire; di default nessuno (il calendario di lavoro resta escluso, D10).
- **Sync in lettura** per ogni calendario seguito: se il `ctag` non è cambiato e la sync è già avvenuta oggi non si fa nulla; altrimenti `calendar-query` sugli eventi da 30 giorni fa a 12 mesi avanti, confronto degli `etag` e `calendar-multiget` dei soli eventi cambiati (40 per richiesta).
- **Eliminazioni**: un evento che iCloud non elenca più viene segnato `deleted_at`, tranne quando è semplicemente uscito dal periodo perché passato: in quel caso resta come storico.
- **Quando**: all'apertura dell'app e al ritorno in primo piano (al massimo ogni 10 minuti), più il pulsante "Aggiorna ora". Non c'è sync in background: un evento aggiunto sull'iPhone compare alla successiva apertura dell'app. **[FUTURO]** sync lato server nella manutenzione giornaliera, se servirà per le notifiche.
- **Dati**: `events.source = 'icloud'` con `icloud_calendar_id`, `icloud_href`, `icloud_etag`; tabelle `icloud_accounts` e `icloud_calendars` (RLS e quattro policy). Le ricorrenze restano come `rrule` + `event_exceptions`, come nell'import. Area e attenzione non vengono toccate dalla sync.
- **Proprietà unica**: gli eventi `source = 'icloud'` non si modificano nell'app; si modificano nel Calendario dell'iPhone e la sync successiva porta le modifiche. Nessuna scrittura verso iCloud.
- **Duplicati**: l'id deriva dall'UID (`ics:<UID>`), come nell'import da file: un evento già importato viene collegato alla sync (diventa `source = 'icloud'`, in sola lettura), non duplicato. I promemoria di Apple (`VTODO`) non sono esposti via CalDAV da iOS 13 e restano fuori.
- **[DA VERIFICARE]** con l'account reale: scoperta dei calendari condivisi da altri, comportamento con molti eventi ricorrenti, limiti di frequenza di iCloud.

### 9.7 Cose da fare ed eventi dalle mail [PROPOSTA, non pianificata]
- Richiesta di Bibi del 10 ottobre 2026: leggere le mail e ricavarne attività ed eventi.
- Idea: lettura in sola lettura (Gmail via OAuth `gmail.readonly`, posta iCloud via IMAP con password per app) delle mail recenti della casella principale. Prima fase a regole: inviti `.ics` allegati e conferme strutturate (schema.org: voli, prenotazioni, appuntamenti). Seconda fase con modello AI lato server per le mail scritte a mano (oggi [FUTURO]: il testo delle mail passerebbe da un servizio AI, con costo a consumo).
- Vincolo: nessuna creazione automatica. Le mail producono **proposte** in una lista "Da confermare" con mittente e frase d'origine; Bibi accetta, corregge o scarta.
- Alternativa leggera: un indirizzo a cui inoltrare solo le mail rilevanti, senza accesso alla casella.

### 9.8 Salute di Apple [APPROVATO: sola lettura; DA VERIFICARE: il Comando rapido, con uno spike sull'iPhone]
- **Vincolo**: una PWA non può leggere HealthKit. I dati escono dall'iPhone solo con un Comando rapido.
- **Meccanismo**: un Comando rapido legge gli allenamenti ("Trova allenamenti") e li invia con una richiesta https `POST` alla Edge Function `health-workouts`. Realizzato il 10 ottobre 2026 dal lato dell'app; il Comando rapido resta da costruire con lo spike.
- **Accesso**: token personale (`lp_` più 32 byte casuali) generato in Impostazioni → Salute di Apple e mostrato una volta sola. Nel database solo l'impronta SHA-256, in `health_links` (RLS e quattro policy, una riga per utente). Un nuovo token sostituisce il precedente; "Revoca" elimina la riga. Gli allenamenti già arrivati restano.
- **Edge Function `health-workouts`** (senza JWT: l'autenticazione è il token, nell'header `Authorization: Bearer …` oppure `x-health-token`): solo `POST`, corpo fino a 256 kB e 200 allenamenti. Cerca l'impronta del token, legge il fuso del profilo, scrive soltanto nella tabella `workouts` di chi possiede il token e aggiorna `last_received_at`. Risponde `{ ok, received, completed, created, known, rejected, message }`; `message` è una frase in italiano che il Comando rapido può mostrare. Errori: 401 token mancante o sconosciuto, 400 richiesta non valida, 413 troppo grande.
- **Cosa si manda**: `{ "workouts": [ … ] }` (o direttamente l'elenco). Per ogni allenamento:
  - `start` (obbligatorio): data ISO 8601; senza fuso vale l'ora del profilo. `end` facoltativo.
  - `type`: il nome del tipo di allenamento, in italiano o in inglese.
  - `duration` ("45:12", "1:02:33" o minuti) oppure `duration_min`; se manca si usa `end − start`.
  - `energy` ("312 kcal", anche kJ) oppure `energy_kcal`; `distance` ("5,2 km", "800 m", miglia) oppure `distance_km` / `distance_m`; `avg_hr`.
  - `id`: l'identificativo di Salute, se il Comando rapido lo espone. Senza, `health_id` si ricava da inizio e disciplina (`2026-10-12T18:30|corsa`).
  - Una voce senza un inizio leggibile si scarta e viene contata in `rejected`.
- **Logica** in `lib/health/import.ts` (pura, con test, senza librerie: le date passano da `Intl`). La funzione usa lo stesso codice, impacchettato in `health.gen.js` da `pnpm build:functions`.
  - **Discipline**: i nomi di Salute si riconducono a Corsa, Camminata, Escursione, Bici, Nuoto, Yoga, Pilates, Hiit, Forza (basta che una parola cominci nel modo giusto: "Outdoor Run", "Allenamento funzionale della forza"). Gli altri tengono il loro nome.
  - **Abbinamento**: un allenamento di Salute completa quello dello stesso giorno e della stessa disciplina che non ha ancora un `health_id`; tra più candidati, prima quelli da fare, poi il più vicino per orario. Il nome e l'orario scelti nell'app restano; le misure di Salute si scrivono solo dove ci sono. Un allenamento già segnato come fatto a mano tiene il suo `completed_at`. Senza candidati si crea una riga `source = 'health'`, `status = 'done'`.
  - **Ripetibilità**: `health_id` (unico per utente) rende l'invio ripetibile. Un allenamento già arrivato non si tocca più, nemmeno se nell'app è stato modificato o eliminato.
- **Spike** (resta da fare, sull'iPhone): quali campi espone "Trova allenamenti" (tipo, inizio, fine, durata, calorie, distanza, identificativo) e in che formato; se un'automazione "a fine allenamento" parte senza conferma. **Piano B**: automazione a orario fisso ogni sera. La lettura è tollerante sui formati proprio perché lo spike può ancora cambiarli.

---

### 9.9 GPT personalizzato "Life Planner" (Azioni di ChatGPT) [RICHIESTO il 19 novembre 2026, D75; realizzato nell'incremento 39]
- **Forma**: un GPT personalizzato di chi usa l'app (non un plugin, che ChatGPT non ha più), con Azioni OpenAPI e autenticazione a chiave API (Bearer). Scelto rispetto a un'App/connettore MCP, che richiederebbe OAuth 2.1 e la modalità sviluppatore di ChatGPT.
- **Accesso**: token personale `lp_…` come per Salute (9.8), generato in Impostazioni › ChatGPT e mostrato una volta sola; nel database solo l'impronta, in `chatgpt_links` (RLS e quattro policy, una riga per utente, migrazione `20261119100000_chatgpt_links.sql`). È separato da quello di Salute, così si revocano uno alla volta. Revoca = eliminazione della riga.
- **Edge Function `chatgpt-actions`** (senza JWT: l'autenticazione è il token). Con la chiave di servizio ogni query filtra per `owner_id`. Azioni:
  - `GET /openapi.json` (pubblico): lo schema, da importare nell'editor del GPT con "Importa da URL".
  - `GET /agenda?from&to` (al massimo 31 giorni, di base 7 da oggi): eventi e attività giorno per giorno con `eventsForDay` e `classifyTask`, senza le copie iCloud (D73); se il periodo comprende oggi anche rimaste indietro e nel periodo. Restituisce `today` per calcolare "domani", "venerdì".
  - `GET /lists`: Spesa da comprare e Wishlist dei desiderati.
  - `POST /tasks`: attività `source = 'manual'`; con solo `due_date` è nel periodo (da oggi), senza date è per oggi.
  - `POST /events`: evento `source = 'app'` con data e ore locali nel fuso del profilo, categoria da `kindFromTitle`; senza orario è di tutto il giorno.
  - `POST /shopping` (al massimo 50): reparto lasciato al trigger `shopping_items_learn`; ciò che è già in lista non si duplica.
  - `POST /wishlist` (al massimo 30): `source = 'chatgpt'`, prezzo letto con `parsePrice` (indicativo con "~" o intervalli, D21), nessun doppione con stesso nome e marca.
- **Esclusi**: Log, medicine, attività ed eventi riservati (`is_private`); nessuna modifica né eliminazione, che restano nell'app con il loro Annulla.
- Le scritture vanno dritte nel database: l'app le vede alla prossima lettura (non passano dalla outbox). Gli eventi non vengono scritti su Google Calendar (la sync è in sola lettura, 9.1b).
- Logica pura in `lib/chatgpt/actions.ts` e schema in `lib/chatgpt/openapi.ts`, con test; impacchettati per la funzione in `chatgpt.gen.js` (`pnpm build:functions`). Istruzioni del GPT in `lib/chatgpt/instructions.ts` (italiano neutro, cibo vegano, conferma prima di scrivere), copiabili dalle Impostazioni.

### 9.10 Film e TMDB [RICHIESTO il 2 dicembre 2026, D78; realizzato nell'incremento 46; suggerimenti: D80, incremento 48]
- **Edge Function `tmdb`** (utente verificato nel codice con `auth.getUser`, come `imayoga-feed`; senza verifica JWT della piattaforma). Azioni: `search` (titolo, `/search/movie`), `details` (`/movie/{id}` con `watch/providers`, regione IT; `in_theaters` solo per uscite recenti, da `/movie/now_playing?region=IT`), `suggest` (`/movie/{id}/recommendations` degli ultimi tre film visti, a turno; altrimenti `/trending/movie/week`; esclude ciò che è già in lista). Lingua `it-IT`. Risposte ripulite e limitate nei campi (la locandina deve essere un percorso `/nome.jpg`, come vincola anche il database).
- **`discover`** (D80, incremento 48): `{ genres?, maxMinutes?, yearFrom?, yearTo?, streaming?, seeds?, exclude?, page? }` → `/discover/movie` ordinato per popolarità, con almeno 300 voti e media da 6,3 (`with_genres` in O, `with_runtime.lte`, `primary_release_date`, e per lo streaming `watch_region=IT` con `with_watch_monetization_types=flatrate`), più i `recommendations` dei film visti di partenza (filtrati per genere, epoca e voto, perché non portano durata né piattaforma). Ogni risultato porta `genre_ids`, `rating` e `because` (il film visto da cui viene). Tutti i numeri in ingresso sono validati e limitati; a TMDB non arriva nulla dell'utente oltre ai numeri dei film.
- **Token**: segreto `tmdb` in Vault, letto solo da `tmdb_get_token()` (service role). Mai nel client né nel codice. Senza segreto la funzione risponde `not_configured` e l'app lascia aggiungere i film a mano.
- **Privacy**: a TMDB arrivano solo il titolo cercato o i numeri dei film, mai dati dell'utente. Le locandine si caricano da `image.tmdb.org` con `referrerPolicy=no-referrer`.
- **Crediti**: obbligatori per TMDB e, per dove vederlo, JustWatch; stanno in Impostazioni › Film e sotto «Dove vederlo».

### 9.11 Assistente «dot» [RICHIESTO il 16 dicembre 2026, D85; prima versione: incremento 55]
- **Forma**: un assistente opzionale, che da incremento 56 **legge** attività, eventi, Spesa e Acquisti e da incremento 57 vi **propone aggiunte** (mai modifiche o eliminazioni di ciò che esiste), con una bolla fissa (`components/assistant/assistant-dot.tsx`, montata in `AppShell`) che si vede solo con consenso, assistente acceso, chiave collegata e modello scelto (`dotAvailable`). Neutra, non viola pieno (riservato all'azione principale). Conversazione in memoria, non salvata.
- **Accesso al modello**: chiave API OpenAI personale, in Vault (`assistant:<owner_id>`; funzioni `assistant_set_key`, `assistant_get_key`, `assistant_delete_key`, solo service role; tolta anche da `delete_account_secrets`). Non torna mai al client: nella tabella resta solo `key_hint` (ultime quattro cifre). **Accesso con l'abbonamento ChatGPT** («Sign in with ChatGPT»): oggi per le app ospitate è una prova limitata su richiesta (modulo di interesse e client approvato in OpenAI Platform › OAuth apps); il flusso aperto a tutti è solo per app locali (redirect su `127.0.0.1`). Resta [DA VERIFICARE] con OpenAI; se arriva, si aggiunge come secondo modo di collegamento (OAuth con PKCE, scope `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, Responses API con `store: false` e `stream: true`, nessun tool ospitato).
- **Tabella `assistant_settings`** (RLS e quattro policy, una riga per persona, migrazione `20261216100000_assistant.sql`): `enabled`, `consented_at`, `key_hint`, `model`, `sections` (per sezione `{ read, write, mode }`), `include_private`, `tone`, `dot_side`, `proactive`. Di base tutto spento; col consenso tutte le sezioni sono accese con conferma, tranne **Medicine e Log** (spente).
- **Edge Function `assistant-chat`** (senza verifica JWT della piattaforma: l'utente è verificato nel codice con `auth.getUser`). Azioni: `save_key` (prova la chiave con `GET /v1/models`, sceglie il modello più recente adatto, salva in Vault), `remove_key` (toglie la chiave e spegne l'assistente), `models`, `chat` (Responses API, `store: false`; il server ricontrolla consenso, accensione e modello). Errori: `not_enabled`, `no_key`, `invalid_key`, `no_models`, `rate_limited`, `upstream`.
- **Strumenti in sola lettura** (incremento 56, Responses API con function calling, `lib/assistant/tools.ts`): `get_agenda` (se si legge Attività o Eventi; `from`/`to`, di base 7 giorni, al massimo 31) e `get_lists` (se si legge Spesa o Acquisti). Le query stanno in `lib/assistant/queries.ts` e riusano `buildAgenda` e `buildLists` di D75 (stesse regole di Oggi e del Calendario). Una sezione senza «Legge» non viene nemmeno interrogata, e il risultato dichiara `non_consentito` perché il modello non la scambi per vuota. Il server ricontrolla i permessi a ogni chiamata (`toolsFor`). Al massimo 4 giri di strumenti, poi il modello risponde senza. Le chiamate si rimandano senza `id` e senza il ragionamento interno (`store: false`). Elementi riservati, Log e medicine non si leggono mai (anche con `include_private`, che per ora è disattivato nell'interfaccia). Il pezzo di query duplica quello di `chatgpt-actions`: in un secondo momento si può unificare.
- **Proposte di aggiunta** (incremento 57, `lib/assistant/proposals.ts`, `apply.ts`): con «Modifica» accesa per una sezione il modello riceve `propose_task`, `propose_event`, `propose_shopping`, `propose_wishlist`. Non scrivono: il server controlla gli argomenti con i parser di D75 (`parseTaskInput`, `parseEventInput`, `planShopping`, `planWishlist`, doppioni compresi) e restituisce `proposals` insieme al testo. L'app mostra una scheda con «Conferma» / «No» e salva con le proprie funzioni (outbox, `createTask`, `createEvent`, `insertShoppingItem`, `createWishlistItems`); con il modo «Subito, con Annulla» salva da sola. Ogni salvataggio ha Annulla (toast e scheda, `softDelete`). Un «No» è comunicato al modello nel messaggio successivo perché non riproponga (D70). Il server ricontrolla i permessi a ogni chiamata.
- **Suggerimenti proattivi** (incremento 58, `lib/assistant/proactive.ts`): nessuna notifica e nessuna chiamata in background. Con «Suggerimenti proattivi» acceso e almeno una sezione leggibile, la prima apertura del dot in un giorno (data locale, memorizzata sul dispositivo in `localStorage`, solo dopo una risposta riuscita) invia da sola un messaggio nascosto che chiede il riepilogo: attività indietro, scadenze vicine, eventi di oggi e domani, al massimo una proposta (con la scheda di conferma consueta). Una richiesta a OpenAI al giorno per dispositivo; nessuna modifica al server.
- **Pasti, Film, Guardaroba** (incremento 59): letture `get_meals` (da oggi, al massimo 14 giorni), `get_movies` (da vedere e ultimi 30 visti con voto), `get_wardrobe` (capi, outfit e pianificazioni, **solo testi**: nessuna foto né percorso di immagine). Proposte `propose_meal` (da oggi in avanti, un momento occupato non si sovrascrive, sempre vegano per istruzione al modello), `propose_movie` (film scritto a mano, senza dati TMDB; un titolo già in lista non si ripropone), `propose_outfit` (pianificazione per un giorno con soli capi esistenti, id controllati dal server). L'app salva con `addMeal` (con promemoria se «da preparare»), `addMovie`, `createPlan`; l'Annulla toglie la riga (e il promemoria del pasto). Le letture usano sempre `owner_id`; non si leggono i film di liste condivise.
- **Logica pura** in `lib/assistant/` con test: `sections.ts` (sezioni, permessi, coerenza lettura/modifica), `settings.ts`, `prompt.ts` (istruzioni in italiano neutro e vegano, scelta del modello, ripulitura dei messaggi); impacchettata per la funzione in `assistant.gen.js` (`pnpm build:functions`).
- **Pannello** `/settings/assistant` (voce in Impostazioni): consenso, interruttore, collegamento e modello, permessi per sezione, tono, posizione, suggerimenti proattivi (ancora senza effetto), revoca del consenso.

## 10. Export, backup, eliminazione

- **Export** [APPROVATO: dati esportabili] da Impostazioni → Dati: archivio ZIP con un file JSON per tabella, CSV per Spesa, Wishlist, Log e Pasti, `.ics` per gli eventi creati nell'app. Generato da `/api/export` con il token dell'utente.
- **Backup automatico** [PROPOSTA]: GitHub Action pianificata ogni notte su un repository **privato** di Bibi:
  1. `pg_dump` dello schema `public` con la stringa di connessione salvata nei segreti del repository.
  2. Cifratura del dump con **age** (chiave pubblica nel repository, chiave privata solo in possesso di Bibi).
  3. Commit del file cifrato; conservazione degli ultimi 30 backup.
  Gratuito, fuori da Supabase, e nessun dato sensibile in chiaro su GitHub.
- **Eliminazione account**: cancellazione di tutte le righe (cascade da `auth.users`), delle subscription push e del collegamento Google (revoca del token).

Come è stato realizzato (incremento 13, 11 ottobre 2026):
- **Export nel browser, non da `/api/export`**: il client legge le proprie righe da Supabase (RLS) e costruisce l'archivio sul dispositivo. I dati non passano da Vercel e non serve un endpoint con il token dell'utente; è lo stesso principio dell'import `.ics`.
  - Logica pura con test in `lib/export/`: `zip.ts` (archivio senza compressione, nessuna libreria in più), `csv.ts` (BOM e CRLF, per Excel e Numeri), `ics.ts` (eventi → iCalendar; il test rilegge l'uscita con `lib/import/ics.ts`), `bundle.ts` (quali file, con quale contenuto).
  - Contenuto: `LEGGIMI.txt`; `json/<tabella>.json` per 17 tabelle, con tutte le colonne e anche gli elementi eliminati di recente; `csv/` per Spesa, Wishlist, Log e Pasti (solo elementi non eliminati); `eventi.ics` con gli eventi nati nell'app (non quelli di iCloud o imayoga).
  - Fuori dall'archivio: hash del PIN e chiavi del blocco, credenziali dei calendari, dispositivi delle notifiche, registro delle notifiche.
  - **Registrazioni riservate solo a Log sbloccato**: a Log bloccato non vengono nemmeno chieste al server, e l'interfaccia e `LEGGIMI.txt` lo dicono.
  - Su iPhone l'archivio passa dal foglio di condivisione ("Salva su File"); su desktop è un download.
- **Eliminazione account**: Edge Function `delete-account`, con il token dell'utente e l'email riscritta come conferma (ricontrollata dal server). Toglie i segreti in Vault della persona (`delete_account_secrets`: credenziali iCloud e feed imayoga) e poi l'utente; tutte le tabelle, le subscription push e `private.google_tokens` hanno `on delete cascade`. Sul dispositivo si tolgono cache, outbox, subscription push e passkey del blocco. Verifica in una transazione annullata: 23 righe in 13 tabelle e 2 segreti → 0, dati altrui intatti.
  - Con le registrazioni chiuse (4.1), dopo l'eliminazione non si può creare un nuovo account dall'app.
  - La revoca del token Google non c'è perché il collegamento Google non è ancora stato costruito (1c).
- **Backup automatico**: modello del workflow e guida in `backup/` (`backup.yml`, `README.md`). Gira nel repository privato dei backup, non in questo: lì bastano il token predefinito di GitHub e un solo segreto (`SUPABASE_DB_URL`, stringa del *session pooler*: la connessione diretta è solo IPv6). La chiave privata age la genera e la conserva Bibi. **Non ancora eseguito**: servono il repository, la chiave e il segreto; il ripristino va provato.

---

## 11. Hosting e costi

| Servizio | Piano | Limiti rilevanti (verificati il 9/10/2026) | Uso previsto |
|---|---|---|---|
| Supabase | Free | 500 MB di database, 5 GB di egress, 1 GB di storage, 500.000 invocazioni di Edge Functions, 200 connessioni Realtime, **massimo 2 progetti attivi**, pausa dopo 1 settimana di inattività, nessun backup scaricabile | Database < 50 MB per anni di uso personale; ~45.000 invocazioni al mese per le notifiche |
| Vercel | Hobby | Uso personale e non commerciale; cron solo giornalieri | Hosting Next.js e route server |
| GitHub | Free | Actions gratuite per repository privati entro la quota mensile | Backup notturno (~1 minuto al giorno) |
| Google Cloud | Gratuito | Calendar API entro le quote gratuite | Sync personale |
| Hugging Face e jsDelivr | Gratuito, senza account | Download pubblici | Modello e motore del riconoscimento dei capi, scaricati una volta per dispositivo (37 MB) |
| Dominio | Opzionale | Il sottodominio `*.vercel.app` è gratuito | Nessun costo se non serve un dominio proprio |

**Costo mensile previsto: 0 €.**

Note:
- **Pausa del progetto Supabase**: con l'uso quotidiano non dovrebbe verificarsi. **[DA VERIFICARE]** se le chiamate del cron ogni minuto contano come attività. In ogni caso il backup notturno protegge i dati.
- **Due progetti attivi**: se il tuo account Supabase ne ha già uno (ad esempio per imayoga), questo sarebbe il secondo e ultimo progetto gratuito disponibile.

---

## 12. Struttura del repository [PROPOSTA]

```
/app
  (app)/today, /calendar/{day,week,month}, /lists/{shopping,meals,wishlist,wardrobe},
  /log, /settings, /search
  (auth)/login
  api/link-preview, api/google/{connect,callback,sync}, api/push/subscribe, api/export
  manifest.ts
/components            UI riutilizzabile (TaskRow, EventBlock, Sheet, Chip, Segmented…)
/lib
  parser/              Quick Capture (puro, con test)
  dates/               oggi, finestre, fusi
  tasks/               classificazione Today, promozione, riprogrammazione
  recurrence/          generazione istanze
  meals/               regole pasto ↔ attività
  search/
  sync/                outbox, Dexie, persistenza query
  supabase/            client, tipi generati
/styles/tokens.css     token del design system v0.1 (dark/light)
/supabase
  migrations/          SQL versionato
  functions/dispatch-reminders, functions/daily-maintenance
  seed.sql             dati dimostrativi per sviluppo
/tests                 unit (Vitest) ed e2e (Playwright)
/docs                  product-definition.md, technical-design.md
.github/workflows/backup.yml
```

Tipi TypeScript del database generati con `supabase gen types`.

---

## 13. Piano di implementazione (Fase 5)

Ogni incremento si chiude solo dopo la verifica dei criteri su iPhone (PWA installata) e desktop, inclusi stati vuoti, errori e accessibilità.

**Incremento 0 — Fondamenta e spike**
- Progetto Next.js, Supabase (migrazioni, RLS), Vercel, login OTP, PWA installabile, token di design, layout mobile/desktop vuoti.
- Spike da chiudere prima di procedere:
  - **S1** Web Push end-to-end sul tuo iPhone: Cron → Edge Function → notifica ricevuta con app chiusa.
  - **S2** Face ID con WebAuthn nella PWA installata.
  - **S3** Supabase Cron disponibile e funzionante sul piano Free.
  - **S4** Login OTP dentro la PWA installata, con sessione persistente.
- Criteri: app installata sull'iPhone, login funzionante, RLS verificata da test, esito scritto di ogni spike (con eventuale piano B).

**Incremento 1 — Today, attività, eventi**
- CRUD attività ed eventi, Agenda, Da fare oggi, Rimaste indietro con Oggi/Riprogramma, completamento con undo, nel periodo con promozione, ricorrenze di entrambi i tipi.
- Criteri: test unitari di classificazione e promozione; flusso completo dal telefono.

**Incremento 1b — Import da calendario (.ics)** *(aggiunto il 10 ottobre 2026)*
- Import una tantum da file `.ics` con anteprima (sezione 9.5).
- Criteri: suite di test del parser; import di un export reale di Google Calendar dall'iPhone e dal desktop; secondo import dello stesso file senza duplicati.

**Incremento 1c — Google Calendar** *(anticipato dal 12 il 10 ottobre 2026)*
- Sync continua come da sezione 9.1. Richiede prima il progetto Google Cloud con client OAuth creato da Bibi.

**Incremento 1d — Calendario iCloud** *(aggiunto il 10 ottobre 2026)*
- Sync in sola lettura via CalDAV come da sezione 9.6. Richiede prima la password per app creata da Bibi.
- Criteri: test dei moduli puri (lettura delle risposte CalDAV, confronto etag); un evento creato, spostato ed eliminato sull'iPhone compare, si sposta e sparisce nell'app; nessun duplicato con gli eventi già importati da file.

**Incremento 1e — Lezioni da imayoga** *(aggiunto il 10 ottobre 2026)*
- Sync in sola lettura come da sezione 9.2. Realizzato il 10 ottobre 2026: migrazione su `ima-yoga`, migrazione `imayoga_feed`, Edge Function `imayoga-feed`, `lib/imayoga/`, sezione in Impostazioni.
- Criteri: test dei moduli puri (mappatura, filtro degli slot individuali vuoti, durata e fuso, eliminazioni); le lezioni pubblicate compaiono nell'app con l'orario giusto; una bozza non compare e compare dopo la pubblicazione; uno slot individuale compare solo dopo una prenotazione; seconda sync senza duplicati.

**Incremento 2 — Quick Capture**
- Parser con suite di test, foglio di cattura con chip correggibili, prefissi.
- Criteri: tutte le frasi della suite interpretate correttamente; cattura sotto i 3 secondi per frasi semplici.

**Incremento 3 — Offline per Today e Spesa**
- Persistenza cache, outbox, svuotamento al ritorno in primo piano (realizzazione: sezione 6.4). Funzionano offline Today, il Quick Capture e la Spesa (aggiungi, spunta, modifica, svuota; il catalogo dei prodotti lo aggiorna il database alla sincronizzazione).
- Criteri: modalità aereo sull'iPhone → modifiche → riattivazione → dati coerenti su desktop.

**Incremento 4 — Spesa**
- Lista con reparti appresi, suggerimenti da product_memory, storico, svuota completati, Realtime.
- Realizzato il 10 ottobre 2026 sul livello dati online: l'aggancio alla outbox arriva con l'unione dell'incremento 3 (le scritture della Spesa sono tutte in `lib/data/shopping.ts`).
- Reparti proposti, in ordine di lista: Frutta e verdura, Frigo, Pane e forno, Dispensa, Surgelati, Bevande, Casa, Cura della persona; senza reparto → "Altro". Il dizionario iniziale prodotto → reparto è arrivato con la revisione qui sotto.
- Revisione dell'esperienza (10 ottobre 2026, su richiesta di Bibi):
  - **Reparto riconosciuto dal nome** (`lib/shopping/catalog.ts`): un dizionario italiano prodotto → reparto e icona. Vale solo in visualizzazione, quando l'articolo non ha un reparto scelto o imparato (`departmentOf`), quindi non scrive nulla nel database e il reparto imparato vince sempre. Conta la prima parola riconosciuta ("cioccolato al latte" è cioccolato), a pari posizione la frase più lunga ("latte detergente" batte "latte"); "surgelato" nel nome porta tra i Surgelati.
  - **Quadratini al posto delle righe** (`components/shopping/item-tile.tsx`): icona che evoca il prodotto (lucide-react, stesso tratto delle icone dell'app; se il nome non dice nulla, l'icona del reparto), nome, quantità. Tocco = spunta, tre puntini = modifica.
  - **Una sfumatura per reparto**: token `--dept-*` in `app/globals.css`, con luminosità e saturazione delle aree; l'oro resta riservato all'attenzione alta.
  - **Suggerimenti come nel prototipo**: elenco sotto il campo con icona e "24 volte · 6 g fa", frecce e Invio da tastiera; riga "Compri spesso" (stesso punteggio dei suggerimenti) in cima; i presi stanno in "Nel carrello". A differenza del prototipo, Invio senza un suggerimento evidenziato aggiunge ciò che è scritto, non il primo suggerimento.
- La quantità si può scrivere insieme al nome ("2 latte", "latte x2", "500 g farina"), anche dal Quick Capture (`lib/shopping/entry.ts`).
- Criteri: test di `lib/shopping`; verifica SQL del catalogo; dal telefono: aggiungi, assegna un reparto, spunta, svuota, riaggiungi dallo storico e ritrova il reparto; con telefono e computer aperti insieme la lista si aggiorna da sola.

**Incremento 5 — Planner pasti**
- Settimana, quattro pasti, ricorrenti per pasto, Pronto/Da preparare, attività del giorno prima sincronizzata. Realizzazione: fine della sezione 5.1. La notifica delle 20:00 arriva con l'incremento 9.
- Criteri: test delle regole pasto ↔ attività, incluse le modifiche fatte offline.

**Incremento 6 — Calendario Week e Month**
- Viste mobile e desktop, drag & drop su desktop, fascia "Periodo".
- Come è stato realizzato (10 ottobre 2026):
  - Logica pura in `lib/calendar/view.ts` (griglia del mese, contenuto e carico di ogni giorno, elementi principali, segni del mese, fascia Periodo, spostamento di un evento, corsie dei blocchi sovrapposti), con test.
  - Dati: le query di attività ed eventi accettano un intervallo di giorni (`["tasks", dal, al]`, `["events", dal, al]`) e passano dalla stessa cache e dalla stessa outbox di Today: settimane e mesi già aperti si rivedono offline e le modifiche fatte lì restano in coda come le altre.
  - **Settimana, mobile**: elenco dei sette giorni con barra di carico e fino a tre elementi; il tocco apre il Giorno. Per spostare un elemento si apre e si cambia la data.
  - **Settimana, desktop**: sette colonne con attività senza orario in testa e blocchi posizionati sull'orario (8–20, allargato a ciò che c'è). Si trascinano tra i giorni le attività e gli eventi nati nell'app e non ricorrenti; serie ed eventi di Google o iCloud restano fermi. Un evento spostato mantiene ora locale e durata.
  - **Fascia Periodo** (D33): attività nel periodo ancora aperte la cui finestra tocca la settimana; trascinate su un giorno prendono quella data. Nell'ultimo giorno utile compaiono anche nella colonna, con il segno di scadenza.
  - **Mese**: solo segni nelle celle (appuntamento, lezione di imayoga, attività, rombo oro per scadenze e cose importanti) con legenda; un tocco mostra l'anteprima del giorno sotto la griglia, il doppio tocco o "Apri il giorno" apre il Giorno. I segni del Log arrivano con l'incremento 7.
  - Il giorno scelto passa alla vista Giorno in memoria (`lib/nav/day-handoff.ts`), non nell'URL.
  - Non incluso: trascinamento verticale per cambiare orario; filtro "Senza data" (ancora [PROPOSTA] nella Product Definition 6).

**Incremento 7 — Personal Log**
- Categorie, timeline, "ultima volta", blocco Face ID/PIN, titoli neutri.
- Come è stato realizzato (10 ottobre 2026):
  - Logica pura con test: `lib/log/timeline.ts` (cronologia, filtri, gruppi per mese, "ultima volta", tag, giorni con registrazioni), `lib/lock/pin.ts` (hash e verifica del PIN, attese dopo gli errori). Stato dello sblocco in `lib/lock/session.ts`.
  - **Riservate, a Log bloccato**: dal server si chiedono solo `id` e `date`. Titolo, note, tag e categoria non arrivano al dispositivo; in cronologia compare "Registrazione riservata" e le categorie riservate non mostrano l'"ultima volta". Cercando o filtrando, i segnaposto spariscono (non si può sapere se corrispondono).
  - **Riservate, a Log sbloccato**: il contenuto sta solo in memoria e viene tolto al blocco. Non entra nella cache salvata né nella outbox: per scriverle serve la connessione.
  - **Non riservate**: passano dalla outbox come le altre modifiche e restano in cache sul dispositivo (lettura e scrittura offline).
  - **PIN** (4–6 cifre): hash PBKDF2-SHA-256 con sale casuale e 210.000 iterazioni in `profiles.log_lock_pin_hash`; vale su tutti i dispositivi. Dopo tre errori si aspetta 30 secondi, poi il doppio a ogni errore, fino a 15 minuti (conteggio sul dispositivo).
  - **Face ID / Touch ID**: facoltativo, per dispositivo, in aggiunta al PIN (WebAuthn, credenziale locale come nello spike S2).
  - **Scadenza dello sblocco**: 5 minuti senza attività, oppure app in secondo piano per più di un minuto (non subito: la finestra di Face ID manda l'app in secondo piano per qualche secondo). Ricaricando l'app il Log torna bloccato; anche all'uscita dall'account.
  - **Categorie**: creazione, modifica (nome, colore, riservata, "ultima volta", parole per il Quick Capture) ed eliminazione dalla vista Categorie, solo con la rete. Rendere riservata una categoria vale per le registrazioni nuove.
  - **Mese**: un trattino neutro nei giorni con almeno una registrazione, riservata o no (D24).
  - Si tengono in vista le ultime 2.000 registrazioni per tipo.
  - Non incluso: sezione "Da ricordare" di Today con i segni del Log; titoli neutri in notifiche (incremento 9) e ricerca globale (incremento 10).

**Incremento 7b — Allenamenti** *(aggiunto il 10 ottobre 2026)*
- Allenamento come tipo a sé (Product Definition 7.14).
- Come è stato realizzato (10 ottobre 2026):
  - Migrazione `workouts` (tabella con RLS e quattro policy; "Allenamento" tolta dalle aree predefinite di `handle_new_user`).
  - Logica pura con test in `lib/workouts/`: `summary.ts` (stato mostrato, allenamenti del giorno, riepilogo, storico per settimane, suggerimenti delle discipline, distanze) e `convert.ts` (da attività e da evento).
  - Dati in `lib/data/workouts.ts` e `workouts-hooks.ts`: query `["workouts", dal, al]`, salvata sul dispositivo; le scritture passano dalla outbox (`applyToWorkouts` in `lib/sync/ops.ts`). Today chiede la settimana del giorno, la stessa chiave della vista Settimana.
  - Interfaccia: `components/workouts/` (riga e foglio), terza scelta in `ItemEditor`, sezione in Today, chip e blocchi in Settimana, segno in Mese, pagina `/workouts`, tipo "Allenamento" nel Quick Capture.
  - Il calendario non aspetta gli allenamenti: se la loro lettura fallisce, attività ed eventi si mostrano comunque.
- Criteri: test dei moduli puri, del parser, del piano di cattura, del calendario e della sync; `rls_check.sql` esteso a `workouts`; dal telefono: aggiungi, completa, annulla, sposta, trasforma un'attività, ritrova tutto offline.
- Non incluso: ripetizioni degli allenamenti; notifiche (incremento 9).

**Incremento 7c — Salute di Apple** *(aggiunto il 10 ottobre 2026)*
- Come da sezione 9.8.
- Come è stato realizzato (10 ottobre 2026), dal lato dell'app:
  - Migrazione `health_link` (tabella `health_links` con RLS e quattro policy).
  - Logica pura con test in `lib/health/`: `import.ts` (lettura di ciò che arriva, discipline, abbinamento, frase di risposta) e `token.ts` (token e impronta).
  - Edge Function `health-workouts`, con `health.gen.js` generato da `scripts/build-functions.mjs`.
  - Dati in `lib/health/link.ts` e `hooks.ts`; sezione "Salute di Apple" in Impostazioni (genera, rigenera, revoca, ultimo invio).
- Criteri: test dei moduli puri; `rls_check.sql` esteso a `health_links`; prova dal vivo della funzione con un utente di prova (token sbagliato rifiutato, allenamento in programma completato, allenamento nuovo aggiunto, secondo invio senza duplicati).
- Resta da fare: lo spike sull'iPhone, il Comando rapido e la prova con un allenamento vero.

**Incremento 8 — Wishlist**
- Inserimento manuale, recupero da link con test su link reali, import da ChatGPT. Realizzazione: sezioni 9.3 e 9.4. Elenco per stato (desiderati, acquistati, scartati) e categoria, ordinato per interesse; passa dalla outbox e resta in cache come le altre liste (il recupero dal link richiede la rete).

**Incremento 9 — Notifiche**
- Calcolo dei reminder, fasce di silenzio, dispatch, impostazioni. Realizzazione: sezione 7.4.
- Criteri: test di `lib/reminders`; prova a secco della funzione; dal telefono: attività ad attenzione media con orario tra pochi minuti → notifica con app chiusa; la stessa completata prima dell'orario → nessuna notifica.

**Incremento 10 — Ricerca globale e command palette**
- Realizzazione: fine della sezione 5.3.
- Criteri: test di `lib/search`; verifica SQL di `search_all`; dal telefono: icona in alto → "lent icchie" trova le lenticchie; "unghie ottobre" filtra il mese; a Log bloccato una registrazione riservata non compare, sbloccato sì. Da desktop: `⌘K`, frecce e Invio senza mouse.

**Incremento 11 — Morning overview, Evening review, Templates**
- Morning overview ed Evening review anticipate il 10 ottobre 2026 (i Templates restano da fare):
  - Logica pura con test in `lib/today/overview.ts` (quale card mostrare, saluto, frase di sintesi, prossima scadenza); card in `components/today/overview-card.tsx`.
  - **Mattino**: frase del prototipo ("Buongiorno, Bibi. Oggi 3 appuntamenti e 8 attività; una scade oggi.") con carico, rimaste indietro e, a parte, la scadenza più vicina dei prossimi sei giorni. Resta fino all'ora della review o alla chiusura.
  - **Sera**: dall'ora di `profiles.evening_review_time` (20:30), le attività di oggi ancora aperte con Completa · Domani · Scegli data; ciò che si lascia finisce tra le rimaste indietro.
  - La chiusura vale per il giorno e per il dispositivo (`localStorage`), non è sincronizzata.
  - Impostazioni → "Mattino e sera": nome usato nel saluto (`display_name`) e ora della review, solo con la rete.
  - Non incluso: notifica facoltativa che accompagna le card (incremento 9); `morning_overview_time` resta inutilizzato fino ad allora.
- Templates (11 ottobre 2026):
  - Logica pura con test in `lib/templates/apply.ts`: pulizia e lettura delle voci, applicazione da un giorno di partenza, template ricavato da attività esistenti, etichette.
  - **Impostazioni → Template** (`/settings/templates`): elenco, creazione, modifica ed eliminazione, solo con la rete come le altre impostazioni. Ogni voce ha titolo, giorni dopo la partenza, ora e durata facoltative, area, attenzione.
  - **Applica**: si sceglie il giorno di partenza, si vede l'anteprima con le date e si conferma. Le attività nascono con `source = 'template'` e passano dalla outbox: i template restano in cache, quindi si applicano anche offline. Il toast permette di annullare tutte le attività create.
  - **Crea da attività esistenti**: si sceglie un periodo, si spuntano le attività e il primo giorno diventa la partenza; poi si dà un nome e si ritocca.
  - Un'area che non esiste più viene lasciata vuota all'applicazione. Le attività create non restano legate al template: modificarlo dopo non le cambia.
  - Nessuna migrazione: la tabella `templates` esiste dallo schema iniziale.
  - Non incluso: note e ripetizioni nelle voci; attività "nel periodo" o eventi dentro un template; applicazione dal Quick Capture o dalla command palette.
- Criteri dei Templates: test di `lib/templates`; dal telefono: crea un template di tre voci su due giorni, applicalo da domani, ritrova le attività in Oggi e in Settimana, annulla dal toast; ripeti l'applicazione senza rete.

**Allineamento al prototipo** *(10 ottobre 2026)*
- Segni comuni in `components/ui/marks.tsx`: rombo oro per attenzione alta e scadenze, punto viola per l'attenzione media (al posto della scritta "Importante").
- **Oggi**: caselle tonde; area di vita scritta nel dettaglio della riga (il punto colorato resta sugli eventi); barra di carico in due parti, passato e resto, con la parte più piena della giornata (`loadSplit` in `lib/tasks/load.ts`); eventi già finiti attenuati; X sulle preparazioni dei pasti. Ogni eliminazione di un'attività si può annullare dal toast (`restoreTask`).
- **Quick Capture**: chip con il nome del campo, chip "In" con la destinazione (`destinationLabel`), note su "Nel periodo" e categorie riservate. Dopo "Aggiungi" il foglio si chiude, come prima.
- **Settimana**: su mobile numero del giorno, tempo libero (`freeLabel`) e segni distinti per evento, attività e scadenza; su desktop legenda nella barra laterale, giorni passati attenuati e conferma dello spostamento con Annulla.
- **Log**: tessere "Ultima volta" in testa alla cronologia. Nel Mese il Log resta un trattino neutro (D24).
- Non toccata la Spesa: le sue differenze sono sul ramo `claude/shopping-list-ux-4ae3ef`.

**Segni dei giorni** *(12 ottobre 2026, D50)*
- Migrazione `day_marks` (RLS e quattro policy), `rls_check.sql` esteso.
- Logica pura con test in `lib/days/marks.ts`: segni di un giorno (`daySigns`), allenamenti che contano, testi, operazione metti/togli.
- Dati in `lib/data/day-marks.ts` e `day-marks-hooks.ts`: query `["day-marks", dal, al]`, salvata sul dispositivo; le scritture passano dalla outbox (`applyToDayMarks`). L'id nasce da utente, giorno e segno (`deterministicId`): due dispositivi offline non creano doppioni.
- Interfaccia in `components/days/day-signs.tsx`: `DaySigns` (icone), `DayMarksLine` (riga del giorno), `DayMarksSheet`, `UpcomingDays` (Guardaroba). Icone di `lucide-react`.
- La tabella entra nell'export; l'eliminazione dell'account la porta via con l'utente.

**Incremento 12 — Google Calendar** → anticipato, vedi 1c.

**Incremento 13 — Export, backup automatico, eliminazione account**
- Realizzazione: fine della sezione 10.
- Criteri: test di `lib/export`; dal telefono e dal desktop: esporta, apri l'archivio, apri un CSV in un foglio di calcolo, importa `eventi.ics` in un calendario; a Log bloccato le riservate non ci sono, sbloccato sì. Backup: una esecuzione manuale riuscita e un file decifrato con la chiave privata. Eliminazione: provata su un account di prova, non su quello vero.

**Incremento 14 — Guardaroba, fondamenta** *(11 ottobre 2026)*
- Migrazione `wardrobe_items` e bucket `wardrobe`; moduli puri in `lib/wardrobe/` (`catalog.ts` classificazione assistita, `list.ts` filtri, `image.ts` compressione) con test; catalogo a griglia in `/lists/wardrobe` con filtri e cambio di stato in blocco; voce "Guardaroba" in Liste e nella barra laterale.
- Le scritture passano dalla outbox; l'upload della foto richiede la rete.

**Incremento 15 — Guardaroba, outfit e utilizzi** *(11 ottobre 2026)*
- Migrazione `20261012110000_outfits.sql`: `outfits` e `wardrobe_wears`, con RLS e le quattro policy.
- Logica pura con test in `lib/wardrobe/outfits.ts`: ordine della moodboard, capi mancanti, sostituzione, etichette proposte dai capi (condivise da almeno metà di quelli che ne dichiarano), stato proposto dopo l'utilizzo, storico per outfit, ricerca.
- Dati in `lib/data/outfits.ts`: `recordWear` scrive l'utilizzo e gli stati dei capi in un unico `commit`; `undoWear` fa il contrario. `outfits` e `wardrobe-wears` sono tra le query salvate sul dispositivo.
- Interfaccia: selettore "Capi · Outfit" e ricerca nella pagina; `OutfitSheet` (moodboard, scelta e sostituzione dei capi nello stesso foglio, senza finestre annidate), `OutfitCard`, `WearSheet`.
- Non incluso: l'export (sezione 10) non contiene ancora le tabelle del guardaroba né le foto.
- Criteri: test di `lib/wardrobe`; dal telefono: fotografa due capi, crea un outfit dalla selezione, sostituisci un capo, segna "Indossato oggi" scegliendo un capo da lavare, ritrova l'etichetta sull'outfit, annulla dal toast; ripeti la creazione di un outfit senza rete.

**Incremento 16 — Guardaroba, idee** *(11 ottobre 2026)*
- Migrazione `20261012130000_wardrobe_suggestions.sql`: `wardrobe_style` e `outfit_feedback`, con RLS e le quattro policy.
- Motore puro con test in `lib/wardrobe/suggest.ts`, senza servizi esterni:
  - **Filtro preliminare**: per ogni categoria si tengono i capi migliori valutati da soli (6 per top, bottom e vestiti; 4 per scarpe, capispalla, accessori e borse). Le basi sono top × bottom più i vestiti: al più 42.
  - **Completamento**: a ogni base si aggiungono le scarpe migliori; il capospalla col freddo, o col mite se la base è leggera; un accessorio o una borsa solo se non peggiora il voto.
  - **Voto**: otto fattori tra 0 e 1 (colore, stile, occasione, termico, disponibilità, preferenze, giudizi, varietà) in media pesata. Pesi in `DEFAULT_WEIGHTS`, sovrascrivibili da `wardrobe_style.weights`.
  - **Dati mancanti**: un fattore senza dati vale 0,5 e non entra nella motivazione.
  - **Giudizi**: "Mi piace" e "Non mi piace" spostano il voto di ogni coppia di capi della combinazione; la combinazione scartata esatta è esclusa.
  - **Diversità**: le proposte mostrate differiscono di almeno due capi, uno se non è possibile.
  - **Temperatura**: indicata a mano (freddo, mite, caldo) oppure ricavata dalla stagione, dichiarandolo nella proposta.
- `suggestOutfits` (per oggi), `suggestAround` (Consigliato, Elegante, Alternativo intorno a un capo), `suggestDiscover` (capi meno usati, combinazioni mai indossate né salvate).
- Interfaccia: `IdeasView` e `StyleSheet`; "Abbina" nella scheda del capo; "Salva" riusa `OutfitSheet`, "Indossato oggi" riusa `WearSheet`.
- Non incluso: meteo reale (arrivato con l'incremento 28), regolazione dei pesi dall'interfaccia, motivazione quando si scarta.
- Criteri: test di `lib/wardrobe/suggest`; dal telefono, con almeno una decina di capi classificati: apri Idee, cambia occasione e tempo, dai un "Non mi piace" e verifica che la proposta sparisca e torni con Annulla; "Abbina" da un capo e ottieni tre proposte diverse; salva una proposta come outfit; modifica "Il mio stile" e verifica che l'ordine cambi.

**Incremento 17 — Guardaroba, outfit pianificati** *(12 ottobre 2026)*
- Migrazione `20261013100000_outfit_plans.sql`: `outfit_plans`, con RLS e le quattro policy.
- Logica pura con test in `lib/wardrobe/plans.ts`: pianificazioni da oggi in avanti, capi di una pianificazione, problemi da segnalare, titolo.
- Dati in `lib/data/outfits.ts` (`createPlan`, `updatePlan`, `deletePlan`, `restorePlan`), dalla outbox; `outfit-plans` è tra le query salvate sul dispositivo. Si leggono le pianificazioni da ieri in avanti.
- Interfaccia: `PlanSheet` (giorno, eventi del giorno letti con `useEvents` ed `eventsForDay`, occasione), `PlanList` nella vista Outfit, `DayOutfits` in Oggi. "Pianifica" in `OutfitSheet` e nelle Idee.
- Oggi legge anche capi, outfit e pianificazioni del guardaroba (tre query in più, dalla cache del dispositivo quando c'è).
- Non incluso: pianificazioni in Settimana, in Mese e nella scheda dell'evento; scelta dell'evento senza rete per i giorni non ancora scaricati.
- Criteri: test di `lib/wardrobe/plans`; dal telefono: pianifica un outfit per domani legandolo a un evento, ritrovalo in "In programma"; pianificane uno per oggi e ritrovalo in Oggi; metti da lavare un suo capo e verifica la segnalazione; "Indossato oggi" dalla pianificazione; Togli e Annulla.

**Incremento 18 — Guardaroba e Wishlist** *(12 ottobre 2026)*
- Migrazione `20261013110000_wardrobe_wishlist.sql`: solo colonne aggiunte (`wishlist_items.garment`, `colors`, `styles`; `wardrobe_items.wishlist_item_id`), nessuna tabella nuova.
- Logica pura con test in `lib/wardrobe/wishlist.ts`: `guessGarment` (tipo di capo dal nome), `wardrobeRowFromWish` (il capo da creare), `compatibility` (simili, abbinamenti, outfit da completare, e cosa manca per dire di più). I colori neutri sono gli stessi del motore delle Idee (`NEUTRALS`).
- Interfaccia: campi di abbigliamento e `WardrobeMatch` nella scheda della Wishlist; "Salva e aggiungi al guardaroba" sugli acquistati (`addWishToWardrobe`, dalla outbox).
- Le righe salvate sul dispositivo da una versione precedente non hanno i campi nuovi: il codice li tratta come vuoti.
- Non incluso: confronto nelle card dell'elenco, tipo e colori letti dal link, ricerca per colore.
- Criteri: test di `lib/wardrobe/wishlist`; dal telefono: segna un articolo come capo con tipo e colori e leggi il confronto; spostalo in Acquistati e aggiungilo al guardaroba; ritrovalo tra i capi con l'immagine del negozio; riapri l'articolo e verifica "già nel guardaroba".

**Incremento 19 — Guardaroba, numeri e proposte dalla foto** *(12 ottobre 2026)*
- Nessuna migrazione.
- **Statistiche**: logica pura con test in `lib/wardrobe/stats.ts` (`itemUsage`, `outfitUsage`, `wardrobeStats`), calcolata nel browser da capi, outfit e utilizzi già in cache; `StatsView` come quarta voce del selettore; riga d'uso nella scheda del capo. Lo storico letto è limitato agli ultimi 1000 utilizzi.
- **Colori dalla foto**: `detectColors` in `lib/wardrobe/image.ts` riduce la metà centrale della foto a 48 × 48 px su un canvas; `dominantColors` in `lib/wardrobe/colors.ts` (puro, con test) assegna ogni pixel al colore più vicino della tavolozza dell'app e tiene al più due colori che coprono almeno il 22% dell'area. Nessun servizio esterno, nessun invio della foto.
- **Nome proposto**: `suggestName` accorda il colore al nome generico della categoria; per "Pantaloni/Gonne" senza sottocategoria propone "Pantaloni", perché dalla sola categoria non si distingue una gonna.
- Limiti noti: uno sfondo colorato al centro della foto falsa i colori; fantasie e più colori vicini vengono ridotti a uno o due; il tipo di capo non viene riconosciuto.
- Criteri: test di `lib/wardrobe/stats` e `lib/wardrobe/colors`; dal telefono: fotografa un capo nero e uno chiaro e verifica colori e nome proposti; scrivi un nome a mano, cambia categoria e verifica che resti il tuo; apri Numeri dopo qualche "Indossato oggi".

**Incrementi 20–22 — Pasti: settimana, nutrienti, idee** *(12 ottobre 2026; realizzati insieme)*
- Migrazione `20261012140000_meal_nutrients.sql`: due colonne su `meal_memory` (`nutrients`, `hidden_at`). Nessuna tabella nuova: correzioni e idee nascoste passano dalla outbox come il resto della memoria dei pasti.
- **20, vista settimanale**: selettore Giorno · Settimana · Idee in `/lists/meals`; `WeekView`. Il foglio del pasto si apre per giorno e momento, non più solo per il giorno scelto.
- **21, nutrienti** (`lib/meals/nutrients.ts`, puro, con test):
  - Dizionario italiano alimento → nutrienti. Le parole si confrontano per radice (singolare e plurale coincidono), con parole esatte dove la radice confonde ("pesce"/"pesca", "pera"/"per") e coppie di parole ("frutta secca", "fiocchi di latte"). "Integrale" aggiunge le fibre.
  - `nutrientsOf` usa la correzione a mano, se c'è, altrimenti il nome. La correzione sta in `meal_memory.nutrients` e si legge per nome normalizzato: `setNutrientsOps` la scrive su tutte le righe con quel nome. Una riga creata solo per questo ha `use_count = 0` e non entra tra i ricorrenti.
  - `weekBalance`: per ogni nutriente i pasti che lo portano, in tutto e per giorno. "Poco" sotto metà dei pasti riconosciuti (un quarto per i grassi), solo da quattro pasti riconosciuti in su.
  - Interfaccia: `BalanceCard`, riga dei nutrienti sotto ogni pasto e nel giorno, pulsanti nel `MealSheet`.
- **22, idee** (`lib/meals/suggest.ts`, puro, con test; piatti dell'app in `lib/meals/dishes.ts`):
  - Candidati: i ricorrenti del momento (`use_count > 0`) e i piatti dell'app non già tra i ricorrenti; esclusi quelli nascosti e quelli già in programma nel giorno.
  - Voto: media pesata di cinque fattori tra 0 e 1 (bilancio 3, in casa 2, varietà 2, abitudine 2, tipo di giorno 1; `WEIGHTS`). Un fattore senza dati vale 0,5.
  - Ordine: due abituali ogni piatto nuovo, ciascun gruppo per voto; a parità, per nome. Stessi dati, stesse proposte.
  - Varietà: conta la distanza in giorni dallo stesso piatto nella settimana del giorno, in quella prima e, da oggi, in quella dopo (quelle già in cache).
  - I nutrienti dei piatti dell'app non sono scritti a mano: si ricavano dal nome, e un test verifica che il dizionario li riconosca tutti. Un altro test verifica che siano tutti vegani: chi aggiunge un piatto all'elenco non può introdurre carne, pesce, uova, latticini o miele.
  - Interfaccia: `MealIdeasView`.
- Non incluso: grammi e calorie, obiettivi, preferenze alimentari, pesi regolabili dall'interfaccia.
- Criteri: test di `lib/meals`; dal telefono: passa a Settimana e aggiungi un pasto in un altro giorno; controlla il riepilogo dopo quattro o più pasti; correggi i nutrienti di un piatto e ritrovali la volta dopo; apri Idee su un giorno con momenti vuoti, aggiungi una proposta, nascondine una e annulla; ripeti un'aggiunta senza rete.

**Incremento 23 — Pasti: micronutrienti del giorno** *(12 ottobre 2026)*
- Nessuna migrazione: i micronutrienti si ricavano dal nome e non si salvano.
- `lib/meals/food-index.ts`: il riconoscimento per radice, parola esatta e coppie di parole, tolto da `nutrients.ts` e condiviso. Un alimento presente in più voci le somma.
- `lib/meals/micros.ts` (puro, con test): `SOURCES`, per ogni micronutriente l'elenco delle buone fonti; `recognizeMicros`; `daySummary` (per ogni nutriente e micronutriente, in quanti pasti del giorno compare; i pasti riconosciuti sono quelli di cui si conosce almeno un nutriente o un micronutriente); `rowsNote` per la frase della riga chiusa. Una coppia di parole vale al posto delle singole ("semi di zucca" non porta la vitamina A della zucca).
- Interfaccia: `DayNutrients` prende il posto della riga "Nel giorno" nella vista Giorno. Chiuso di default, pulsante con `aria-expanded`; le barre sono decorative e ogni riga ha il testo per lo screen reader. `dayNutrients` non serve più ed è stato tolto.
- Un test verifica che ogni piatto proposto dall'app abbia almeno un micronutriente riconosciuto.
- Non incluso: correzione a mano, B12 e vitamina D, micronutrienti nel riepilogo della settimana e nel voto delle Idee.
- Criteri: test di `lib/meals`; dal telefono: in un giorno con almeno due pasti leggi la riga dei micronutrienti, aprila e controlla che le barre seguano i piatti; cambia un piatto e guarda la barra muoversi.

**Incremento 24 — Guardaroba, riconoscimento dalla foto** *(12 ottobre 2026)*
- Nessuna migrazione: i colori sono testo libero in `colors text[]`. Nessun servizio a pagamento e nessuna chiave: tutto gira nel browser.
- **Colori** (`lib/wardrobe/colors.ts`, puro, con test; sostituisce la lettura dell'incremento 19):
  - `detectColors` riduce la foto intera a 96 × 96 px; `garmentMask` toglie lo sfondo: il colore che prevale lungo i bordi e tutto ciò che gli somiglia partendo da lì (soglie `STEP` tra pixel vicini e `REACH` dal colore dei bordi, così segue le ombre graduali). Se i bordi non hanno un colore prevalente, o resta meno del 12% dell'immagine, si torna al riquadro centrale.
  - Ogni pixel va alla tavolozza in OKLCH (luminosità, intensità, tinta), non più a fasce di tinta HSL. Tavolozza allargata: marrone, rosa, giallo, arancione, azzurro, bordeaux. Oro e argento restano scelte a mano.
  - Luci e ombre non sono un secondo colore: i grigi scuri accanto al nero contano come nero e i grigi chiari accanto al bianco come bianco; un colore scuro vince sul nero delle sue pieghe; le coppie di `SHADES` (blu/azzurro, rosso/bordeaux, beige/marrone…) diventano due colori solo dal 40% in su.
  - `NEUTRALS` in `suggest.ts` comprende il marrone.
- **Tipo di capo** (modello MobileCLIP-S0 nel dispositivo, via `@huggingface/transformers`):
  - `lib/wardrobe/vision-labels.ts`: 57 tipi di capo con categoria, genere e numero per l'accordo, e la descrizione in inglese data al modello; più gli stili dell'app e otto materiali.
  - `scripts/build-wardrobe-vision.mjs` (`pnpm build:vision`) calcola una volta le impronte delle descrizioni con la parte "testo" del modello e le scrive in `vision-embeddings.gen.json` (vettori a 16 bit, circa 100 kB). Un test confronta l'hash delle descrizioni con quello del file: se si cambiano le descrizioni senza rigenerare, `pnpm test` fallisce.
  - `vision.worker.ts` carica in un worker la sola parte "immagine" (`vision_model_fp16.onnx`, 23 MB, revisione fissata) e il motore WebAssembly di ONNX Runtime senza WebGPU (14 MB, da jsDelivr). Entrambi restano nella cache del browser (`transformers-cache`): dopo il primo uso funziona senza rete. `vision-model.ts` prepara il quadrato centrale a 256 px e si carica solo con `import()`, alla prima foto.
  - `vision.ts` (puro, con test): le somiglianze diventano quote; la categoria è la somma dei suoi tipi e si propone dal 60%; il tipo dal 50% con dieci punti di vantaggio sul secondo; lo stile dal 60%; il materiale dal 90%, o dal tipo quando lo dice già ("giacca di pelle"). "Jeans" come materiale solo per pantaloni, capispalla e vestiti. Sotto le soglie non si propone nulla.
  - `suggestName` accorda il colore ai tipi noti; `suggestDefaults` legge anche il tipo (maglietta, dolcevita, felpa, giacca di pelle…).
  - Nella scheda (`item-sheet.tsx`) il riconoscimento arriva dopo i colori e scrive solo i campi non ancora toccati; una foto cambiata nel frattempo annulla la risposta in arrivo.
- Misure (12 ottobre 2026, 40 foto pubbliche di capi, Chromium su Mac): categoria giusta 38 su 40 e mai sbagliata (2 senza proposta), tipo giusto 36 e sbagliato 2; circa 250 ms a foto dopo il primo caricamento. La versione a 8 bit del modello (12 MB) dà risultati casuali e non va usata. **[DA VERIFICARE]** tempi e memoria su iPhone.
- Licenza: i pesi convertiti (`Xenova/mobileclip_s0`) portano la licenza Apple del codice di esempio, che ne consente uso e ridistribuzione; il repository originale Apple li indica per ricerca. Va bene per uso personale; se l'app venisse distribuita, passare a un modello Apache 2.0 (es. `Marqo/marqo-fashionSigLIP`, 54–94 MB).
- Limiti noti: capi indossati o foto con più oggetti spesso non danno proposta; sfondi molto vari tornano al riquadro centrale; un capo dello stesso colore dello sfondo può perdere il secondo colore; stile e materiale sono le proposte meno affidabili; il riconoscimento vale solo per i capi nuovi.
- Criteri: test di `lib/wardrobe/colors`, `lib/wardrobe/vision` e `lib/wardrobe/wardrobe`; dal telefono: fotografa un capo nero su fondo chiaro, uno blu scuro e uno marrone e verifica colori, categoria, tipo e nome; cambia la categoria a mano e verifica che resti la tua; attiva la modalità aereo e fotografa un altro capo: il riconoscimento deve funzionare ancora.

**Incremento 25 — Pasti: extra e mangiato fuori** *(12 ottobre 2026)*
- Migrazione `20261013120000_meal_extras_eaten_out.sql`: `meal_plans.eaten_out`; `'extra'` tra i valori di `slot` in `meal_plans` e `meal_memory`; `search_all` ridefinita solo per l'etichetta "extra" e per il titolo "Mangiato fuori" dei pasti senza nome.
- **Extra**: nessuna tabella nuova. Sono una riga di `meal_plans` con `slot = 'extra'`, sempre `ready`, una per giorno (il vincolo di unicità esistente). Così passano dalla outbox, contano in `weekBalance`, `daySummary` e nelle Idee come un pasto in più, e hanno ricorrenti e correzione dei nutrienti senza codice nuovo. `SLOTS` resta di quattro: striscia dei giorni e Idee non li vedono.
- **Mangiato fuori**: `setEatenOutOps` in `lib/meals/rules.ts` (il pasto diventa `ready`, l'attività collegata si elimina; il trigger esistente fa lo stesso nel database). `addMeal(..., out)` e `saveMeal` in `lib/data/meals.ts`: un pasto fuori non scrive in `meal_memory`, salvo una correzione dei nutrienti. `saveMeal` prende il posto di `renameMeal` e `setMealNutrients`.
- Un pasto con nome vuoto è escluso da `weekBalance` e `daySummary` (non è "un pasto di cui il nome non dice nulla"). `mealTitle` dà il testo da mostrare.
- Interfaccia: casella nel `MealSheet`, pulsante "Mangiato fuori" sul pasto vuoto, riga Extra nel Giorno e nella `WeekView`. Export: colonna "Fuori" in `csv/pasti.csv`.
- Non incluso: più righe di extra per giorno, quantità, idee per gli extra.
- Criteri: test di `lib/meals`; dal telefono: segna una cena come mangiata fuori da vuota e da pasto "Da preparare" (l'attività sparisce da Oggi); aggiungi extra con olio e guarda i grassi salire nel giorno e nella settimana; ripeti senza rete.

**Incremento 26 — Pasti: idee nel foglio, "Meno spesso", più piatti** *(12 ottobre 2026)*
- Migrazione `20261013130000_meal_idea_snooze.sql`: `meal_memory.snoozed_until`.
- **Meno spesso**: `snoozeIdeaOp` (`SNOOZE_DAYS` = 21) scrive il giorno fino a cui non proporre; `suggestMeals` esclude il piatto finché `snoozed_until >= giorno`. Rimettere il piatto a mano (`rememberMealOp`) lo azzera, come per `hidden_at`.
- **Idee nel foglio**: `MealSheet` riceve le stesse idee della vista Idee (`ideasFor` nella pagina), tolte quelle già tra i ricorrenti mostrati; tre alla volta. Solo per un pasto vuoto, da oggi in avanti, non per gli extra. Segnaposto del campo per momento (`PLACEHOLDER`).
- **Piatti** (`lib/meals/dishes.ts`): 148 piatti (28 colazioni, 30 merende, 90 tra pranzo e cena). Gli stessi test di prima ne verificano veganità e riconoscimento.
- **Voto** (`WEIGHTS`): due fattori in più, peso 1 ciascuno, che contano solo per i piatti nuovi (per gli abituali valgono 0,5). `taste`: quota degli alimenti del piatto che compaiono nei piatti già usati, in qualunque momento. `fresh`: un numero tra 0 e 1 ricavato da settimana, momento e nome: stesso ordine dentro la settimana, diverso la settimana dopo.
- Non incluso: piatti scaricati da internet (servirebbe un servizio esterno), aggiornamento dell'elenco senza una nuova versione dell'app, "Meno spesso" di durata regolabile.
- Criteri: test di `lib/meals`; dal telefono: apri una merenda vuota e controlla esempio e idee; tocca "Meno" e guarda arrivare un'altra idea, poi annulla dal toast; "Altre idee" gira; aggiungi un'idea con un tocco; ripeti senza rete.

**Incremento 27 — Promemoria sulle attività** *(12 ottobre 2026, su richiesta di Bibi)*
- Migrazione `20261013140000_task_remind.sql`: `tasks.remind`.
- **Regola** (`lib/reminders/plan.ts`): un'attività con `remind` e una data (`date` o `due_date`) manda una notifica all'orario, al mattino se non ha un orario, nell'ultimo giorno utile se è "nel periodo". Vale con qualunque attenzione e anche con il livello spento in Impostazioni: è una richiesta fatta su quell'attività. La chiave è la stessa della notifica per livello, quindi media + promemoria avvisa una volta sola. Il richiamo del giorno prima resta dell'attenzione alta. Fascia di silenzio, completamento, eliminazione e spostamento valgono come per le altre.
- **Interfaccia**: casella "Promemoria" nell'editor dell'attività, sotto giorno e ora, solo con "Un giorno" o "Nel periodo" (senza data il flag si azzera al salvataggio). Se il dispositivo non riceve notifiche, sotto la casella compare "Attiva notifiche" (il permesso si chiede da lì, sezione 7.3). Campanella grigia sulla riga dell'attività in Oggi.
- **Ripetizioni**: il flag entra nel `template` della ricorrenza (`remind`, assente = no) e passa alle occorrenze.
- La Edge Function `dispatch-reminders` legge la colonna: va ripubblicata dopo la migrazione.
- Non incluso: anticipo scelto ("10 minuti prima"), promemoria sugli eventi (restano per livello di attenzione), casella nel Quick Capture e nei template ("ricordami" continua a dare attenzione media), campanella nella griglia della settimana.
- Criteri: test di `lib/reminders`; dal telefono: attività ad attenzione bassa con promemoria e orario tra pochi minuti → notifica con app chiusa; la stessa completata prima → nessuna notifica; senza promemoria → nessuna notifica.
- **Quick Capture** *(aggiunto il 17 ottobre 2026, su richiesta di Bibi)*: chip "+ promemoria" (campanella) sulle attività; tocca per accenderlo o spegnerlo. "Ricordami di…" lo accende al posto dell'attenzione media (sugli eventi, che non hanno promemoria, resta attenzione media). Sotto i chip una riga dice quando arriva la notifica, con "Attiva notifiche" se il dispositivo non le riceve (`components/pwa/push-offer.tsx`, lo stesso dell'editor). Senza giorno la riga chiede di sceglierne uno e il flag si azzera al salvataggio (`planCapture`). "Altri dettagli" porta il flag nel modulo completo.

**Incremento 28 — Guardaroba, meteo** *(12 ottobre 2026)*
- Migrazione `20261013150000_weather_place.sql`: solo colonne sul profilo (`weather_city`, `weather_lat`, `weather_lon`, tutte o nessuna), nessuna tabella nuova.
- Servizio: Open-Meteo, gratuito e senza chiave (uso non commerciale, dati CC BY 4.0 citati nelle Impostazioni). Il browser chiama direttamente `geocoding-api.open-meteo.com` (ricerca della città) e `api.open-meteo.com` (previsione giornaliera, 16 giorni, fuso della città): partono solo il testo cercato e le coordinate della città, nessun segreto e nessun dato dell'account.
- Logica pura con test in `lib/weather/forecast.ts`: indirizzi, lettura tollerante delle risposte, `bandOf` (percepita, `(2 × massima + minima) / 3`: sotto 12° freddo, da 22° caldo), `forecastText`. In `lib/wardrobe/suggest.ts` `thermalMismatch` riusa il calcolo del fattore termico; in `lib/wardrobe/plans.ts` `weatherIssue`.
- Dati in `lib/data/weather.ts`: `searchPlaces`, `useForecast` (query `weather`, valida un'ora, salvata sul dispositivo: senza rete resta l'ultima previsione scaricata).
- Interfaccia: sezione "Meteo" nelle Impostazioni (cerca, scegli, togli); `IdeasView` usa la fascia di oggi quando non si sceglie a mano; `PlanSheet` e `PlanList` mostrano la previsione del giorno e l'eventuale segnalazione.
- Non incluso: idee per un giorno futuro, meteo in Oggi, posizione del telefono, pioggia nel voto.
- Criteri: test di `lib/weather` e `lib/wardrobe/plans`; dal telefono: Impostazioni → Meteo, cerca e scegli la città; apri Idee e verifica la riga del meteo e che "Non considera il meteo" sparisca; "Pianifica" per un giorno entro due settimane e per uno oltre; ritrova la previsione in "In programma"; ripeti senza rete.

L'ordine segue l'uso quotidiano: dopo l'incremento 5 l'app sostituisce già promemoria, liste e spesa.

---

**Incremento 29 — Google Calendar (indirizzo segreto), spedizioni e compleanni** *(15 ottobre 2026, su richiesta di Bibi)*
- Sezioni 9.1b e 9.1c. Migrazione `event_kinds_gcal_ics`, Edge Function `gcal-ics`, `lib/gcal/`, `lib/events/kind.ts`, pagina `/settings/google`, riga discreta in Oggi, Settimana e Mese, opzione "Compleanno" nell'editor.
- Criteri: test dei moduli puri (indirizzo, periodo, impronta, piano di scrittura, tipo dal titolo, ricorrenza annuale e 29 febbraio, separazione dall'agenda); un evento 📦 creato su Google compare in piccolo nel suo giorno dopo l'aggiornamento di Google; un compleanno creato nell'app compare l'anno dopo; seconda sync senza scritture.

**Incremento 30 — Calendario più leggibile** *(16 ottobre 2026, su richiesta di Bibi, D64)*
- Token: `--workout` (arancio, uguale a `--area-train`) e utility `text-workout`/`bg-workout`/`border-workout`; classi `.area-tint` (sfumatura, bordo e striscia di 3 px dell'area, `--area` impostato da `areaTintStyle`), `.workout-done` e `.workout-planned` in `app/globals.css`, con il loro hover (stanno fuori dai layer e vincono sulle utility).
- `EventBlock` (Oggi, anteprima del Mese) e i blocchi della Settimana desktop usano `.area-tint`; il punto dell'area resta nelle righe e nella Settimana mobile.
- Allenamenti: `WorkoutIcon` (muscolo, come il segno del giorno) nelle righe e nei blocchi, spunta quando fatto; `WorkoutMark` diventa un punto arancio nel Mese. Stato da `shownStatus`.
- Settimana desktop: la zona senza orario riempie lo spazio sopra l'agenda (le griglie orarie dei sette giorni restano allineate), bordo più marcato ed etichetta "senza orario" a sinistra; giorni passati all'80%; dettagli a 12 px in `text-2`. Legenda della barra laterale aggiornata.
- Criteri: lint, typecheck, test e build; su desktop e iPhone, nei due temi, una settimana con eventi di aree diverse, un allenamento fatto, uno in programma e uno saltato.

**Incremento 31 — Condimenti del pasto** *(16 ottobre 2026, su richiesta di Bibi, D66)*
- Migrazione `meal_condiments`: colonna `meal_plans.condiments` (testo, vuoto di default, massimo 200 caratteri); `search_all` cerca anche nei condimenti.
- `mealFoods` (piatto + condimenti) e `setCondimentsOps` in `lib/meals/rules.ts`; `mealNutrients` e `hasFoods` in `lib/meals/nutrients.ts`. Bilancio della settimana, riepilogo del giorno, micronutrienti, ingredienti in casa usati e Idee leggono piatto e condimenti; la correzione a mano dei nutrienti resta del piatto e i condimenti si aggiungono.
- Foglio del pasto: campo "Condimenti (facoltativo)" sotto il piatto (non per gli extra), con la riga di cosa aggiungono. Nel Giorno e nella Settimana i condimenti stanno nella riga piccola ("Con olio, limone · …"), mai nel titolo né nelle note dell'attività di preparazione. Export CSV: colonna "Condimenti".
- Criteri: test dei moduli puri; su iPhone e desktop, "Farro, broccoli e tofu" con condimenti "olio, limone" mostra il titolo invariato, i grassi tra i nutrienti, la vitamina C nel riepilogo del giorno, e l'olio in casa risulta usato.

**Incremento 32 — Tour guidato** *(16 ottobre 2026, su richiesta di Bibi, D67)*
- Migrazione `tours_seen`: colonna `profiles.tours_seen text[]` con gli id dei tour visti o saltati (`intro`; poi uno per sezione). Resta sotto la RLS del profilo.
- `lib/tour/tour.ts` (puro, con test): passi del tour iniziale, `withSeen`/`hasSeen`, `visibleSteps` (salta i passi il cui elemento non è visibile: lo stesso elenco vale per iPhone e desktop), `unionRect` (più elementi in un solo riflettore, es. le quattro liste della barra laterale) e `placeCard` (fumetto a destra della barra laterale, altrimenti sotto o sopra l'elemento, sempre dentro lo schermo).
- `lib/data/tour.ts`: `markTourSeen` aggiorna subito la cache del profilo e poi Supabase; se il salvataggio non riesce (offline) il tour resta segnato sul dispositivo (`tours-seen-pending` in localStorage) e si riprova al prossimo avvio con `flushPendingTours`.
- `components/tour/tour-provider.tsx`: `TourProvider` nel layout dell'app, `useStartTour()`. Gli elementi da evidenziare hanno `data-tour="…"` (barra mobile e laterale, frecce del giorno, barra del carico, aggiunta veloce, Cerca, Impostazioni). Il riflettore è un riquadro con un'ombra `--scrim` attorno; il fumetto è un `dialog` modale: fuoco sul pulsante principale, Tab resta nel fumetto, Esc salta, frecce avanti e indietro, animazioni spente con `prefers-reduced-motion`. Impostazioni › Guida › "Rivedi il tour" porta su Oggi e lo riavvia.
- Criteri: lint, typecheck, test e build; su iPhone e desktop il tour parte al primo accesso, Salta e Ho capito non lo fanno ricomparire (nemmeno sull'altro dispositivo), "Rivedi il tour" funziona.
- **Seguito** (incremento 33): tour di sezione (Calendario, Liste, Log…), con un id ciascuno in `TOURS` e partenza alla prima apertura della sezione.

**Incremento 33 — Tour di sezione** *(16 ottobre 2026, su richiesta di Bibi, D67)*
- `lib/tour/tour.ts`: sei tour brevi in `TOURS`, con id `calendar`, `shopping`, `meals`, `wishlist`, `wardrobe`, `log` e nome in `TOUR_LABEL`. Ognuno ha da 2 a 4 passi, tutti su un elemento vero, e ogni passo racconta una funzione poco visibile (su richiesta di Bibi, niente "Settimana mostra la settimana"):
  - **Calendario**: trascinare per spostare, con annulla, e doppio clic per creare (desktop); la fascia Periodo da trascinare su un giorno (desktop); il "+" accanto a ogni giorno (iPhone); i segni discreti (rombo oro, ufficio, viaggio, 📦, compleanni);
  - **Spesa**: il reparto imparato dalle correzioni; l'articolo urgente che diventa «Comprare …» in Oggi; ciò che si spunta finisce «In casa» nei Pasti; *Di stagione*;
  - **Pasti**: «Da preparare» crea l'attività del giorno prima, e «mangiato fuori»; Idee vegane e «Meno»; equilibrio della settimana e micronutrienti; «Finito» rimette l'ingrediente nella Spesa;
  - **Wishlist**: dati recuperati dal link; import da ChatGPT; articolo segnato come capo e confrontato con il Guardaroba, che ci entra quando lo si compra;
  - **Guardaroba**: proposte dalla foto e «Indossato oggi»; segni ufficio e viaggio; Idee col meteo e «Pianifica»; Numeri;
  - **Log**: parole delle categorie che il Quick Capture riconosce; *Ultima volta*; categorie riservate, con un titolo neutro nelle notifiche.
- Anche il tour iniziale è riscritto sui trucchi: frasi del Quick Capture (ripetizioni, «ricordami», compleanni, link), prefissi «spesa:» e «log:», tasto N, scorrere tra i giorni, ⌘K, template. Il passo che diceva che l'area si riconosce da sola è stato tolto, perché il parser non la riconosce.
- Il fumetto ha una **X** («Chiudi la guida», 44 px) al posto di "Salta": chiude in ogni momento e conta come visto, come Esc.
- Quando un passo ha una versione per desktop e una per iPhone, i due passi stanno uno dopo l'altro con elementi diversi e `visibleSteps` tiene quello sullo schermo.
- `autoTour(seen, pathname, pages)` (puro, con test) decide cosa parte da solo. Finché il tour iniziale non è visto o saltato parte solo quello, su Oggi. Dopo parte il tour della sezione aperta, se il suo id non è in `profiles.tours_seen`, così i due tour non si sovrappongono mai. Il Calendario ha il tour su Settimana.
- `TourProvider`: `TOUR_PAGE` ha la pagina di ogni tour. `waitForTargets` aspetta tutti gli elementi, oppure il primo più 800 ms per i dati che arrivano dopo (al massimo 2 s). Se nessun passo è visibile (sezione vuota) il tour non parte e aspetta la prossima apertura. "Inizia" resta solo sul passo di benvenuto senza elemento.
- `data-tour` passa per `Button` (`tour`), `Segmented` (`tour` sul gruppo e sulle singole opzioni) e `UpcomingDays`. La fascia Periodo aggancia il passo al suggerimento "Trascina su un giorno", che su iPhone è nascosto: lì il passo si salta.
- Impostazioni › Guida: "Rivedi il tour iniziale" e un pulsante per ogni sezione, che apre la sezione e riavvia il suo tour.
- Criteri: lint, typecheck, test e build; su iPhone e desktop ogni tour parte alla prima apertura della sezione e solo dopo il tour iniziale, non ricompare una volta visto o saltato, e si rivede dalle Impostazioni.

**Incremento 34 — Attività ed eventi riservati, previsioni del ciclo** *(16 ottobre 2026, su richiesta di Bibi, D68)*
- Migrazione `private_items`: colonna `is_private` (falso di default) su `tasks` ed `events`, con il vincolo che un evento riservato sia nato nell'app; `search_all` esclude attività ed eventi riservati se `include_sensitive` è falso, come per il Log.
- **Lettura** (`lib/data/private.ts`): `fetchTasks` e `fetchEvents` leggono solo le righe non riservate, che restano in cache sul dispositivo come prima. Le riservate hanno query proprie con chiave `private-items` (non in `PERSISTED_QUERIES`): a Log bloccato si chiedono solo le colonne di quando e quanto (`TASK_STUB_COLUMNS`, `EVENT_STUB_COLUMNS`) e il client mette un titolo neutro (`taskFromStub`, `eventFromStub` in `lib/private/items.ts`); a Log sbloccato le righe intere, con `gcTime` 0, tolte dalla memoria al blocco (`forgetPrivateItems`). `useTasks`, `useEvents`, `useRangeTasks` e `useRangeEvents` uniscono le due cose (`mergeById`), così Oggi, Settimana, Mese, carico e panoramica le contano senza codice nuovo. Senza rete le riservate mancano e il resto si mostra.
- **Scrittura**: `commitDirect` in `lib/sync/engine.ts` invia le operazioni subito, senza outbox; `api.ts` sceglie la strada con `writer(is_private)` per creare, modificare, completare, eliminare e cancellare un'occorrenza. Un elemento che diventa riservato (o smette di esserlo) passa di qui; poi si rileggono le query pubbliche e riservate. La cache pubblica rifiuta le righe riservate (`applyToTasks`, `applyToDayEvents`).
- **Editor**: casella "Riservata/o" con il lucchetto, per eventi e per attività manuali o da template senza ripetizione (una riservata non si ripete: il modello della ricorrenza, con il titolo, sarebbe in cache); niente "Trasforma in allenamento". Aprire un riservato a Log bloccato mostra il foglio del PIN; sbloccato, `PrivateItemEditor` legge la riga intera dal server. Lucchetto grigio nelle righe e nei blocchi.
- **Notifiche**: `planReminders` passa attività ed eventi da `neutralized`: titolo «Attività riservata» / «Evento riservato», senza note né luogo, anche nella panoramica del mattino. La Edge Function `dispatch-reminders` legge `is_private` (va ripubblicata dopo la migrazione).
- **Altro**: a Log bloccato l'export lascia fuori tasks ed eventi riservati (`RESERVED_COLUMN`); i template da attività e gli outfit pianificati non usano elementi riservati (sono salvati sul dispositivo). Lo sblocco si rinnova usando Oggi e il Calendario (`useKeepUnlockedWhileActive`).
- **Ciclo** (`lib/cycle/predict.ts`, puro con test): categorie il cui nome inizia con "ciclo", "mestruazion" o "period"; giorni registrati a distanza di al più un giorno di pausa formano un ciclo. Durata del ciclo: media degli ultimi sei intervalli tra 18 e 50 giorni, altrimenti 28; durata delle mestruazioni: media dei cicli registrati giorno per giorno, altrimenti 5. Ovulazione 14 giorni prima dell'inizio successivo, fertili da 5 giorni prima a 1 dopo. In ritardo fino a 14 giorni il ciclo è atteso da oggi; oltre si torna al calendario (manca probabilmente una registrazione). Mai previsti i giorni già registrati o passati; i fertili solo dopo l'ultimo ciclo registrato.
- `useCyclePrediction` (`lib/data/cycle-hooks.ts`) calcola solo a Log sbloccato, dalle registrazioni in memoria. Nel Mese: anello tratteggiato `--cycle` sul numero del giorno previsto, fondo `--fertile-soft` sui fertili, voci di legenda, riga con media e prossimo ciclo e "non è un metodo contraccettivo"; pulsante "Mostra riservati" / "Nascondi riservati".
- Non incluso: ripetizioni per le attività riservate; "Riservato" nel Quick Capture; previsioni in Oggi e Settimana; promemoria del ciclo.
- Criteri: lint, typecheck, test e build; dal telefono: crea un evento riservato, blocca il Log e verifica «Evento riservato» con l'orario giusto in Oggi, Settimana e Mese, e la notifica neutra; aprilo (chiede il PIN) e modificalo; senza rete il salvataggio dice che serve la connessione; cerca il titolo a Log bloccato (non c'è) e sbloccato (c'è). Con almeno due cicli registrati nel Log, sblocca e apri il Mese: anelli e giorni fertili, poi "Nascondi riservati" li toglie.

**Incremento 35 — Pacchi arrivati e Acquisti** *(19 ottobre 2026, su richiesta di Bibi, D71)*
- Migrazione `20261019100000_shipment_followup.sql`: `wishlist_items.status` accetta anche `arrived`, `returning`, `returned`; colonne `shipment_event_id` (→ `events`, on delete set null), `arrived_on`, `return_by`, `return_task_id` (→ `tasks`, on delete set null); `tasks.source` accetta `return`. Trigger `tasks_sync_return`: l'attività di restituzione completata porta l'articolo a `returned`, riaperta a `returning`.
- Logica pura con test in `lib/wishlist/shipments.ts`: `shipmentQuestions` (spedizioni dei 7 giorni prima di oggi non collegate a un articolo né con risposta «Non è arrivato», chiave `ship:<evento>:<giorno>` salvata sul dispositivo), `matchWanted` (articolo desiderato con più parole in comune con il titolo, solo se unico), `arrivalOps`/`returnedOps` (modifiche e annullamento, dalla outbox).
- Interfaccia: `ShipmentFollowUp` in Oggi, sotto i pasti di ieri; pagina `/lists/wishlist` rinominata Acquisti (stessa rotta), con la sezione «Arrivati, da decidere» e la scheda Resi.
- Non incluso: domanda nel giorno stesso della consegna; articolo nato dal pacco con prezzo o immagine; «Alla fine lo tengo» su un reso (si cambia lo stato dalla scheda).
- Criteri: lint, typecheck, test e build; dal telefono: con un evento 📦 di ieri, rispondi alle tre scelte e usa Annulla; completa l'attività di restituzione e ritrova l'articolo tra i restituiti.

**Incremento 36 — Categorie degli eventi e giorni in viaggio** *(20 ottobre 2026, su richiesta di Bibi, D72)*
- Migrazione `20261020100000_event_categories.sql` (solo il vincolo su `events.kind`), applicata prima del codice.
- `lib/events/kind.ts` (riconoscimento, mezzo, tratta), `lib/days/travel.ts` (giorni in viaggio), `toggleMarkPlan` in `lib/days/marks.ts`, `useDayMarks` con i segni ricavati, `kind` nella sync iCloud, nel Quick Capture e nella modifica degli eventi.
- Interfaccia: icona della categoria in Oggi, Settimana e nel dettaglio; nel foglio del giorno «Dal calendario: …» e il toast «Viaggio tolto» con Annulla.
- Criteri: lint, typecheck, test e build; dal telefono: dopo «Aggiorna ora» in Google Calendar i voli hanno l'icona dell'aereo e l'hotel quella del letto; in Settimana dal 12 dicembre al 3 gennaio c'è l'aereo accanto alla data; togli il viaggio da un giorno e usa Annulla.

**Incremento 37 — Eventi doppi Google–iCloud** *(21 ottobre 2026, su richiesta di Bibi, D73)*
- `lib/events/duplicates.ts` e il filtro in `fetchEvents`; nessuna migrazione.
- Criteri: lint, typecheck, test e build; dal telefono: in Settimana i voli di dicembre compaiono una volta sola, con l'icona dell'aereo.
**Incremento 38 — Medicine e integratori** *(21 ottobre 2026, su richiesta di Bibi, D74)*
- Migrazione `20261021100000_medicines.sql`: tabelle `medicines` e `medicine_doses` con RLS e le quattro policy, orari e interruttore nel profilo. Applicata prima del codice; advisor di sicurezza senza avvisi nuovi.
- `lib/medicines/schedule.ts` (puro, con test): `isDueOn` (inizio/fine, certi giorni, cicli di settimane contati dalla data di inizio), `todayMedicines` (momenti già arrivati, ieri senza risposta, «ricordamelo» in attesa), `snoozeOptions`, `history`, controlli della scheda. `lib/medicines/reminders.ts`: notifiche del momento e dei «ricordamelo», titolo neutro, una sola notifica per orario.
- `planReminders` riceve `medicines` e `doses`; la Edge Function `dispatch-reminders` le legge (risposte degli ultimi tre giorni) ed è stata ripubblicata.
- Dati: `lib/data/medicines.ts` passa dalla outbox (`applyToMedicines`, `applyToDoses`); una risposta è un upsert su `(owner_id, medicine_id, day, slot)` con annulla che torna allo stato di prima.
- Interfaccia: `MedicineFollowUp` in Oggi, pagina `/lists/medicines` con `MedicineSheet`, orari e interruttore in Impostazioni › Notifiche, tour di sezione «medicines», tabelle nell'export. Il selettore di Liste scorre se le cinque voci non stanno nella larghezza.
- Criteri: lint, typecheck, test e build; su iPhone: aggiungi una medicina per la mattina, all'orario arriva la notifica e la card in Oggi; «Ricordamelo › Tra 1 ora» la ripropone (con notifica) dopo un'ora; lasciata senza risposta, il giorno dopo compare «Ieri …» con Sì / No.

**Incremento 39 — GPT personalizzato per ChatGPT** *(19 novembre 2026, su richiesta di Bibi, D75)*
- Migrazione `20261119100000_chatgpt_links.sql` applicata; advisor di sicurezza senza avvisi nuovi. Edge Function `chatgpt-actions` pubblicata senza verifica JWT. Sezione 9.9.
- Impostazioni › ChatGPT: genera, rigenera e revoca il token; mostra schema, token, istruzioni da copiare e i passi per creare il GPT.
- Criteri: lint, typecheck, test e build; da ChatGPT (web e app sull'iPhone): crea il GPT con lo schema e il token, chiedi "cosa ho domani?", aggiungi un'attività, un evento, due articoli alla Spesa e tre prodotti alla Wishlist e ritrovali nell'app; revoca il token e verifica che il GPT riceva l'errore.

**Incremento 40 — Altri account, gestiti da Bibi** *(25 novembre 2026, su richiesta di Bibi, D76)*
- **Da verificare nella dashboard di Supabase** (non leggibili da qui): registrazioni chiuse (Authentication › Sign In / Providers › «Allow new users to sign up» spento); accesso con email e password attivo; SMTP personalizzato (per esempio Resend, con un dominio mittente verificato), provato con un indirizzo esterno all'organizzazione; lunghezza minima della password 8 caratteri (il client la controlla già); protezione dalle password trapelate se il piano la offre (avviso dell'advisor). Al 25 novembre nel progetto c'erano altri due account oltre a quello di Bibi, entrati quando la registrazione era aperta.
- **Migrazioni** applicate prima del codice: `20261125100000_accounts_admin.sql` (tabella `app_admins` con RLS e quattro policy: lettura della propria riga, scritture negate dal client; nuovo `handle_new_user`) e `20261125101000_drop_imayoga_is_configured.sql` (la funzione dava un avviso dell'advisor: il controllo è passato a `imayoga-feed`). Riga di Bibi in `app_admins` inserita a mano via SQL. Advisor di sicurezza: nessun avviso nuovo.
- **Valori di partenza** degli account nuovi: nome vuoto; aree Lavoro, Casa, Salute e benessere, Tempo libero, Persone; categorie del Log Salute (riservata), Cura personale, Personale. Niente Ciclo. Verificato con un utente finto in una transazione annullata. Gli account esistenti non cambiano.
- **Edge Function `admin-users`** (JWT verificato): controlla `app_admins`, poi con la service role `list` (email, ultimo accesso, disattivato, amministra), `add` (`createUser` con email confermata e senza password), `deactivate` / `reactivate` (`ban_duration` lungo / `none`; la disattivazione elimina le `push_subscriptions`), `delete` (conferma con l'email). Non agisce su sé stessi né su altri amministratori. La pulizia dell'eliminazione è in `supabase/functions/_shared/account-cleanup.ts`, condivisa con `delete-account`, che ora toglie anche le foto del Guardaroba da Storage (prima restavano).
- **`imayoga-feed`** risponde a `{"action": "status"}` con `{ configured }`; Impostazioni mostra la sezione solo a chi ha il segreto o è già collegato.
- **Accesso** (`app/(auth)/login`): email e password; «Primo accesso o password dimenticata?» manda il codice e poi chiede la nuova password (`components/auth/new-password-form.tsx`); «Entra con un codice via email» resta. `shouldCreateUser: false`: un'email senza account riceve «Questa email non è abilitata…». Account disattivato: «Questo account è stato disattivato…».
- **Impostazioni**: **Persone** (solo per chi amministra, `components/settings/manage-accounts.tsx`): aggiungi, disattiva / riattiva con Annulla, elimina scrivendo l'email. **Account**: «Cambia password». **Dati**: nota su dove stanno i dati.
- **Primo accesso**: se il nome manca, su Oggi un foglio «Ti diamo il benvenuto · Come ti chiamiamo?» con Salta, prima del tour iniziale; la risposta (anche Salta) si segna in `tours_seen` come `name` e non torna (D70).
- `lib/accounts/accounts.ts` (puro, con test): email, password, `needsName`, messaggi degli errori di Auth e di `admin-users`, ordine dell'elenco. Procedura in `README.md`.
- Criteri: lint, typecheck, test e build verdi. Da fare su iPhone (PWA installata) e desktop: da Impostazioni › Persone aggiungi un account di prova; dall'altro dispositivo il codice arriva, si sceglie la password, compare «Come ti chiamiamo?», le aree sono quelle generiche, imayoga non c'è, nessun dato di Bibi è visibile; esci e rientra con la password; «password dimenticata» funziona; disattiva: non entra più e non riceve notifiche; riattiva; elimina. Con l'account di Bibi tutto resta com'era, e la prima volta si entra con il codice e si sceglie la password (o si continua con il codice).

**Incremento 41 — Android** *(25 novembre 2026, su richiesta di Bibi)*
- L'app non cambia: è la stessa PWA. Cambiano le istruzioni. `lib/pwa/platform.ts` (puro, con test) riconosce iPhone, Android e il resto; `lib/pwa/install.ts` tiene da parte l'evento `beforeinstallprompt` di Chrome (preso all'avvio in `ServiceWorkerRegister`).
- Impostazioni › Notifiche: `components/pwa/install-hint.tsx` mostra su iPhone i passi di Safari, su Android il pulsante «Installa l'app» quando Chrome lo offre, altrimenti i passi dal menu ⋮ (e una riga per Samsung Internet). Installata o su desktop: niente.
- Salute di Apple nascosta su Android, salvo un collegamento già fatto. Testi del login e delle notifiche validi per tutti e due i telefoni.
- **[DA VERIFICARE]** su un telefono Android vero: installazione da Chrome, accesso con password e con codice, notifica di prova, blocco del Log con impronta (WebAuthn), Spesa offline.

**Incrementi 42–45 — Amici e condivisione con consenso** *(pianificati il 30 novembre 2026, su richiesta di Bibi, D77; da iniziare solo con il via esplicito)*
- **Principio**: si condivide la riga vera, non una copia. La RLS diventa `owner_id = auth.uid() or shared_with_me(target_type, target_id, min_role)`; la funzione (`security definer`, `stable`) legge `shares` con `status = 'accepted'` ed evita la ricorsione tra policy. Il client non filtra per proprietario, quindi le cose condivise compaiono da sole nelle letture e nella cache offline; vanno controllati uno per uno i punti che oggi danno per scontato «questa riga è mia»: `dispatch-reminders`, i trigger che creano attività (pasti, urgenti, lavatrici), `product_memory`, export, ricerca, scrittura verso Google Calendar.
- **`connections`**: `id, requester_id, addressee_id, status ('pending','accepted','declined','blocked'), created_at, responded_at`, una riga per coppia. Richiesta con la funzione `request_connection(email)` (`security definer`; risponde sempre «inviata», massimo 20 richieste in attesa). Nomi degli amici con `my_friends()` (nome e iniziale, mai l'email).
- **`shares`**: `id, owner_id, recipient_id, target_type ('event','task','list'), target_id, role ('view','edit'), status ('pending','accepted','declined','left','revoked'), recipient_area_id, recipient_attention, hidden, created_at, responded_at, notified_at`, unica per `(target_type, target_id, recipient_id)`. Insert solo verso un amico accettato e per una cosa propria; chi riceve aggiorna solo `status` e le sue scelte. Indice su `(recipient_id, target_type, target_id) where status = 'accepted'`.
- **Notifiche**: richieste di amicizia e di condivisione (con il titolo) e «… ha accettato» passano da `dispatch-reminders` con `dedupe_key` `friend:<id>` / `share:<id>`; eventi e attività condivisi avvisano chi riceve con la sua attenzione. Le modifiche non si notificano nella prima versione.
- **42 Amici**: migrazione `connections` con RLS e quattro policy, funzioni, `lib/sharing/friends.ts` puro con test, Impostazioni › Amici, card in Oggi, notifica.
- **43 Condivisione + eventi**: migrazione `shares`, `shared_with_me`, policy su `events` ed `event_exceptions` (chi riceve: sola lettura), Condividi nel dettaglio, iniziale nelle viste, avvisi per chi riceve, export solo delle proprie righe.
- **43 — fatto il 30 novembre 2026** (migrazione `20261130110000_shares.sql`, verifica `supabase/tests/shares_check.sql`):
  - Al posto di `shared_with_me(target_type, target_id, min_role)` riga per riga c'è `shared_ids(type, min_role)`, che restituisce l'insieme degli id: la policy è `id in (select shared_ids('event'))` e Postgres la calcola una volta per query. Vale solo con un'amicizia accettata e, per gli eventi, se l'evento non è diventato riservato.
  - Come `connections`, `shares` non si scrive dal client: `share_item`, `respond_share` (`accept`, `decline`, `leave`, `revoke`, `undo` entro un'ora, con `previous_status`), `set_share_prefs` (area propria e attenzione), lettura con `my_shares()` (con titolo e orario per la card in Oggi; per chi condivide una rifiutata resta «in attesa»). `notified_at` non serve: bastano le `dedupe_key` `share:<id>` / `share-ok:<id>`.
  - Un'amicizia tolta o bloccata sospende le condivisioni (con l'Annulla dell'amicizia tornano); un'amicizia cancellata (nuova richiesta dopo averla tolta, sblocco, account eliminato) le chiude: una nuova amicizia non le fa ricomparire. Rifiutata, o con chi riceve uscito, la stessa condivisione non si ripropone (D70). Un evento eliminato davvero porta via le sue condivisioni.
  - Si condividono eventi dell'app, di Google e di iCloud; non le lezioni di imayoga né gli eventi riservati.
  - Corretto anche un buco preesistente: un'eccezione si scrive solo su un proprio evento (prima bastava `owner_id`).
  - Client: `lib/sharing/shares.ts` (puro, con test) applica a ogni evento ricevuto l'area e l'attenzione di chi riceve (`foreign`, `shared_from`, `shared_with`) dentro `fetchEvents`, quindi anche nella cache offline. Dettaglio: «Condiviso con» e Condividi verso un amico con un tocco; un evento ricevuto apre una scheda in sola lettura con «La tua attenzione», «La tua area» ed «Esci dalla condivisione». Non si trascina nella settimana; i pacchi di un evento ricevuto non fanno domande. Iniziale di chi condivide (o di chi riceve) nelle viste. Export solo delle proprie righe di `events` ed `event_exceptions`. La ricerca trova anche gli eventi ricevuti.
  - `dispatch-reminders`: gli eventi ricevuti avvisano con l'attenzione di chi riceve; richiesta ricevuta («Ada vuole condividere con te» · «Teatro, stasera alle 21») e richiesta accettata.
  - **Applicate il 30 novembre 2026** le migrazioni di 42 e 43 al progetto `life-planner`. `connections_check.sql` (28/28) e `shares_check.sql` (38/38) tutte «ok». Advisor di sicurezza: nessun avviso nuovo oltre a quello atteso sulle funzioni `security definer` chiamabili da chi ha un account (sono l'interfaccia voluta, e ognuna controlla `auth.uid()`); resta quello già noto sulla protezione dalle password trapelate (incremento 40).
  - Corretto in 42 prima dell'applicazione: in `request_connection` la variabile `email` era ambigua con `auth.users.email` e la funzione falliva sempre.
- **44 Attività**: policy su `tasks` (chi riceve completa e rimette da fare; un trigger rifiuta le altre colonne), «Fatta da …» (`completed_by`). Niente ricorrenze condivise; nessun Condividi su attività nate da pasti, lavatrici, urgenti.
- **44 — fatto il 30 novembre 2026** (migrazione applicata, `shared_tasks_check.sql` 25/25 «ok», advisor senza avvisi nuovi, `dispatch-reminders` versione 8) (`20261130120000_shared_tasks.sql`, verifica `supabase/tests/shared_tasks_check.sql`):
  - `tasks.completed_by`, impostato da un trigger quando un'attività diventa fatta (e tolto quando torna da fare). Lo stesso trigger (`tasks_shared_update`) lascia a chi riceve solo `status` tra `open` e `done`, `completed_at` e `completed_by`: titolo, data, attenzione, eliminazione, «scarta» e proprietario restano di chi l'ha creata. Policy `tasks_update_shared` con `shared_ids('task')`.
  - Si condividono solo attività `manual` o `template`, senza ricorrenza, non riservate né scartate (`canShareTask` nel client, `share_item` sul server). `my_shares()` restituisce anche `task_date`, `task_time`, `due_date` per la card in Oggi («Regalo per Cleo, domani alle 18»).
  - Client: `fetchTasks` applica area e attenzione di chi riceve; un'attività ricevuta apre `SharedTaskSheet` (Completa / Rimetti da fare, «Fatta da …», la tua attenzione e area, Esci); spostarla, scartarla o eliminarla risponde «Solo chi l'ha creata può spostarla o modificarla» (`useTaskActions`), e nella settimana non si trascina. «Fatta da …» anche nella riga dell'attività. Export solo delle proprie attività.
  - `dispatch-reminders`: le attività ricevute avvisano chi le riceve con la sua attenzione (senza il promemoria di chi l'ha creata); richieste e accettazioni anche per le attività.
- **45 — fatto il 30 novembre 2026** (migrazione `20261130130000_shared_lists.sql` applicata, `shared_lists_check.sql` 29/29 «ok», advisor senza avvisi nuovi oltre a `set_share_role`, `dispatch-reminders` versione 9):
  - `lists.parent_id` (sottolista della propria Spesa principale, controllata da `lists_check_parent`), `shopping_items.created_by`. Policy di lettura con `shared_ids('list')`, di scrittura con `shared_ids('list', 'edit')`; l'inserimento ora controlla anche che la lista sia propria o ricevuta con «Può modificare» (prima bastava `owner_id`).
  - Trigger `shopping_items_bind_list`: l'articolo è sempre di chi possiede la lista, anche quando lo aggiunge un amico; chi riceve non lo sposta, non lo segna urgente e non tocca «In casa»; spostare tra la Spesa e una sottolista lo fa solo chi possiede entrambe.
  - `shopping_items_learn`: il catalogo appreso impara per chi aggiunge o spunta (`auth.uid()`), non per chi possiede la lista.
  - Si condividono solo le sottoliste (`share_item('list', …)`), con `role` `edit` o `view`, cambiabile dopo con `set_share_role`. `my_shares()` dà il nome della lista.
  - Client: `lib/shopping/sublists.ts` (puro, con test). In Spesa una riga di liste (Spesa, le proprie, le ricevute, «Nuova lista»); per una propria «Condividi» (con «Può modificare» / «Solo vedere»), «Rinomina», «Elimina»; per una ricevuta «Da … · Puoi modificarla / Solo da vedere» ed «Esci». In sola vista niente campo per aggiungere e niente spunta. Nella modifica di un articolo, «Lista» per spostarlo tra la Spesa e le proprie sottoliste, con Annulla; per un articolo ricevuto niente «Urgente». `listId('shopping')` restituisce sempre la Spesa principale propria. «In casa» e l'export solo con le proprie righe.
  - Le sottoliste si creano, rinominano ed eliminano solo con la rete (come le condivisioni); gli articoli restano offline come prima.
  - **Limite noto**: un articolo urgente di una sottolista condivisa, spuntato da chi riceve, non completa l'attività «Comprare …» di chi possiede la lista (la RLS delle attività non lo permette); la completa la prossima volta chi la possiede.
- **45 Spesa e sottoliste** (piano): `lists.parent_id`, `shopping_items.created_by`, policy su `lists` e `shopping_items` (`edit` o `view`), sezioni in Spesa, spostamento di un articolo tra Spesa e sottolista, catalogo appreso per chi spunta.
- **Test**: per ogni tabella toccata uno script in `supabase/tests/` con due utenti finti in una transazione annullata (prima e dopo il Sì, dopo l'uscita, dopo la fine dell'amicizia); advisor di sicurezza dopo ogni migrazione.

**Incremento 46 — Film** *(2 dicembre 2026, su richiesta di Bibi, D78)*
- Migrazione `20261202120000_movies.sql` (applicata al progetto `life-planner`; verifica `supabase/tests/movies_check.sql`: 25 su 26 «ok» alla prima esecuzione, l'unico «diverso» era il test che contava anche condivisioni reali di altri account, corretto): `lists.kind` accetta `movies`; `lists_parent_kind` e `lists_check_parent` valgono per Spesa e Film (una sottolista sta dentro la principale dello stesso tipo); lista Film principale per gli account esistenti e in `handle_new_user`; tabella `movies` con RLS e le quattro policy (`owner_id = auth.uid()` o lista in `shared_ids('list')`, scrittura con `'edit'`), trigger `movies_bind_list` (il film è di chi possiede la lista, `created_by`, `watched_by` e `watched_at` impostati dal server, chi riceve non sposta né collega a eventi), indice unico `(list_id, tmdb_id)`, realtime; `my_shares()` restituisce anche `list_kind` (per «nei tuoi Film»); `tmdb_get_token()`. Advisor di sicurezza: nessun avviso nuovo.
- Edge Function `tmdb` pubblicata (sezione 9.10). **Da fare a mano**: `select vault.create_secret('<token di lettura TMDB>', 'tmdb');`
- `lib/movies/movies.ts` (puro, con test): locandina, dettagli, doppioni, viste, «Stasera cosa guardiamo?» (`pickTonight`), domanda «Avete visto …?» (`seenQuestions`, chiave `movie-seen:<id>` in `question_answers`). `lib/movies/tmdb.ts` (puro, con test): lettura prudente delle risposte e punti di partenza dei suggerimenti. `lib/shopping/sublists.ts` generalizzato per tipo di lista (Spesa / Film).
- Dati: `lib/data/movies.ts` (film dalla outbox con Annulla; liste con nome solo con la rete), `lib/data/tmdb.ts`, tabella `movies` in `Table`, nel sync, nella cache persistita e nell'export.
- Interfaccia: `/lists/movies`, `MovieAddSheet`, `MovieSheet`, `TonightSheet`, `MovieFollowUp` in Oggi, schede e intestazione delle liste riusate dalla Spesa (`components/shopping/sublists.tsx` con `scope`), icona `film`, voce nel selettore di Liste e nella barra laterale, crediti in Impostazioni.
- Fuori da questo incremento: serie TV, nota (voto e «cosa è piaciuto»: incrementi 51 e 52), ricerca globale e ChatGPT per i film.
- Criteri: lint, typecheck, test e build; dal telefono: dopo aver salvato il segreto, cerca «perfect days», aggiungilo (locandina, durata, generi), aprilo (dove vederlo), «Serata film» per domani sera, segnalo come visto e usa Annulla; crea «Serata con Cleo», condividila con un amico che può modificare e verifica che lui aggiunga e segni come visto; dopo l'ora della serata, in Oggi compare «Avete visto …?».

**Incremento 48 — Suggeriscimi un film** *(3 dicembre 2026, su richiesta di Bibi, D80)*
- Nessuna migrazione. Edge Function `tmdb`: nuova azione `discover` (sezione 9.10); **va ripubblicata** (`deploy_edge_function`), il segreto `tmdb` è già quello dell'incremento 46.
- `lib/movies/suggest.ts` (puro, con test): umori con i loro generi TMDB, epoche, gusti dai film visti (`tasteOf`: ultimi 30 visti, i più recenti pesano un po' di più, tre generi, niente sotto i tre film), richiesta a TMDB (`discoverRequest`; con un umore i gusti non restringono, contano nel punteggio), «Dalla tua lista» (`fromList`, un dato ignoto non scarta), ordine dei film nuovi (`rank`: umore ×3, gusto ×2, «simile a» +2, voto/10 a parità), motivo di ciascuno (`reasonFor`). I nomi dei generi salvati nei film si riconoscono con alias (`genreId`); un nome sconosciuto non pesa. `parseSuggestions` in `lib/movies/tmdb.ts`; `discoverMovies` in `lib/data/tmdb.ts`.
- Interfaccia: `SuggestSheet` (pulsante «Suggeriscimi un film» in `/lists/movies`); `useAddMovie` (aggiunta con Annulla) estratto da `MovieAddSheet` e usato anche dal nuovo foglio. «Dalla tua lista» funziona anche senza rete; «Da scoprire» mostra un avviso se TMDB non risponde o non è configurato.
- Fuori da questo incremento: «non mi interessa» che resta tra le sessioni (per ora «Altre idee» fa scorrere le pagine, fino a 5), nota (voto e «cosa è piaciuto»: incrementi 51 e 52), serie TV, «dove vederlo» sulle carte dei film nuovi (si vede nella scheda dopo l'aggiunta).
- Criteri: lint, typecheck, test e build; dal telefono, dopo aver ripubblicato la funzione: apri Film › «Suggeriscimi un film»; scegli «Voglia di ridere» e controlla che compaiano commedie con il motivo; aggiungi «Fino a 90 min» ed «Epoca: Classici»; accendi «In streaming in Italia»; tocca «Altre idee»; aggiungi un film e usa Annulla; con tre film visti compare «In base ai miei gusti» e il motivo «Simile a …»; senza rete resta «Dalla tua lista».

**Incremento 55 — Assistente «dot», prima versione** *(16 dicembre 2026, su richiesta di Bibi, D85)*
- Migrazione `20261216100000_assistant.sql` applicata; advisor di sicurezza senza avvisi nuovi. Edge Function `assistant-chat` pubblicata senza verifica JWT. Sezione 9.11.
- Impostazioni › Assistente: consenso, interruttore, chiave API e modello, permessi per sezione (lettura, modifica, modo), tono, posizione del dot, revoca.
- Il dot (bolla in basso) conversa; non vede ancora i dati dell'app.
- Criteri: lint, typecheck, test e build; da iPhone e desktop: dai il consenso, collega una chiave, scrivi al dot, spegni l'assistente e verifica che la bolla sparisca, revoca il consenso e verifica che la chiave sia tolta.
- Fuori da questo incremento: lettura e modifica dei dati con conferma e Annulla (incremento successivo), suggerimenti proattivi, Pasti, Film e Guardaroba, accesso con l'abbonamento ChatGPT (serve l'approvazione di OpenAI).

**Incremento 56 — Il dot legge agenda e liste** *(16 dicembre 2026, su richiesta di Bibi, D85)*
- Nessuna migrazione. Edge Function `assistant-chat` ripubblicata (v2) con il ciclo degli strumenti; `assistant.gen.js` rigenerato.
- `lib/assistant/tools.ts` (con test): strumenti per i permessi, avviso sulle sezioni non consentite, estrazione delle chiamate, input del giro successivo. `lib/assistant/queries.ts`: letture per agenda e liste. Le istruzioni del modello includono data e fuso di oggi.
- Interfaccia: saluto del dot e testo del consenso dicono cosa legge; «Includi gli elementi riservati» è spento e non modificabile.
- Criteri: lint, typecheck, test e build verdi; da iPhone e desktop con una chiave reale: «cosa ho domani?», «cosa devo comprare?», spegni «Legge» su Eventi e verifica che il dot dica di non poterli vedere.
- Fuori da questo incremento: modifica dei dati con conferma e Annulla (incremento 57), suggerimenti proattivi, Pasti, Film e Guardaroba, elementi riservati.

**Incremento 57 — Il dot propone aggiunte** *(16 dicembre 2026, su richiesta di Bibi, D85)*
- Nessuna migrazione. Edge Function `assistant-chat` ripubblicata (v3); `assistant.gen.js` rigenerato.
- Strumenti `propose_*` per attività, eventi, Spesa e Wishlist; schede di conferma nel dot con Annulla; modo «Subito, con Annulla» rispettato per sezione. `createWishlistItems` restituisce gli id creati (per l'Annulla).
- Criteri: lint, typecheck, test e build verdi; da iPhone e desktop con una chiave reale: «aggiungi latte di avena e pane alla spesa» → scheda → Conferma → articoli in Spesa → Annulla; «No» e verifica che non si riproponga; sezione su «Subito, con Annulla».
- Fuori da questo incremento: modificare, completare o eliminare elementi esistenti, suggerimenti proattivi, Pasti, Film, Guardaroba, elementi riservati.

**Incremento 58 — Suggerimenti proattivi** *(16 dicembre 2026, su richiesta di Bibi, D85)*
- Nessuna migrazione e nessun cambio alla funzione. Riepilogo del giorno alla prima apertura del dot (vedi 9.11); testo dell'interruttore aggiornato.
- Criteri: lint, typecheck, test e build verdi; da iPhone e desktop con una chiave reale: accendi «Suggerimenti proattivi», apri il dot e verifica il riepilogo; richiudi e riapri e verifica che non si ripeta; il giorno dopo si ripete.
- Fuori da questo incremento: bolle o notifiche fuori dal dot, suggerimenti a ogni apertura, Pasti, Film, Guardaroba, modifica ed eliminazione.

**Incremento 59 — Il dot e Pasti, Film, Guardaroba** *(16 dicembre 2026, su richiesta di Bibi, D85)*
- Nessuna migrazione. Edge Function `assistant-chat` ripubblicata (v4); `assistant.gen.js` rigenerato. `addMeal` restituisce il pasto salvato (serve all'Annulla).
- Criteri: lint, typecheck, test e build verdi; da iPhone e desktop con una chiave reale: «cosa mangio domani?», «proponimi una cena per giovedì» → scheda → Conferma → pasto nel planner (con promemoria se da preparare) → Annulla; «aggiungi Perfect Days ai film»; «che outfit metto sabato?» → scheda con capi veri → Conferma → pianificazione in Guardaroba.
- Fuori da questo incremento: modifica ed eliminazione, nuovi capi (servono le foto), film con dati TMDB, Medicine e Log, elementi riservati.

## 14. Decisioni approvate

Tutte le proposte delle sezioni precedenti contrassegnate come [PROPOSTA] e riassunte qui sono state approvate. Restano [DA VERIFICARE] solo i fatti da confermare con gli spike S1–S4.

| # | Decisione | Stato |
|---|---|---|
| T1 | Stile e componenti: Tailwind v4 + token CSS, React Aria Components, Motion | [APPROVATO] |
| T2 | Login: OTP via email (non magic link), registrazioni chiuse dopo il primo account | [APPROVATO] |
| T3 | Offline: TanStack Query + Dexie con outbox, last-write-wins; Log sensibile non salvato offline | [APPROVATO] |
| T4 | Notifiche: Supabase Cron ogni minuto + Edge Function; piano B route su Vercel | [APPROVATO] |
| T5 | Backup: GitHub Action notturna, dump cifrato con age su repository privato, ultimi 30 | [APPROVATO] |
| T6 | Tabelle separate `shopping_items` e `wishlist_items` | [APPROVATO] |
| T7 | Notifica dell'attività di preparazione pasti alle 20:00 del giorno prima, configurabile | [APPROVATO] |
| T8 | Ordine degli incrementi come nella sezione 13 | [APPROVATO] |
| T9 | Import una tantum da `.ics` (1b) e Google Calendar (1c) subito dopo l'incremento 1, prima di Quick Capture | [APPROVATO il 10 ottobre 2026] |
| T10 | imayoga (1e): sola lettura, solo lezioni pubblicate, 60 minuti, individuali solo se prenotate; accesso con funzione protetta da token su `ima-yoga` (sezione 9.2) | [APPROVATO il 10 ottobre 2026] |
| T11 | Allenamenti (7b): tabella `workouts` separata; "saltato" calcolato in lettura; nessuna voce di navigazione | [APPROVATO il 10 ottobre 2026] |
| T12 | Salute di Apple (7c): Comando rapido → Edge Function con token personale (sezione 9.8) | [Lato app realizzato; Comando rapido DA VERIFICARE con lo spike] |
| T13 | Guardaroba: foto in Supabase Storage (bucket privato, URL firmati, compressione nel browser); capi dell'outfit come elenco di id; storico degli utilizzi in una tabella propria | [APPROVATO l'11 ottobre 2026] |
| T14 | ChatGPT (D75): GPT personalizzato con Azioni → Edge Function `chatgpt-actions` con token personale (sezione 9.9) | [Lato app realizzato; GPT DA VERIFICARE con la prova da ChatGPT] |
| T15 | Assistente «dot» (D85): bolla in-app con chiave API OpenAI personale in Vault → Edge Function `assistant-chat` (sezione 9.11) | [Realizzato; accesso con l'abbonamento ChatGPT DA VERIFICARE con OpenAI] |

## 15. Ambiente (risposte del 9 ottobre 2026)
- **Supabase**: l'account ha due progetti attivi (`ima-yoga`, `game-night`) e uno in pausa (`playlist-builder`), quindi il limite Free è raggiunto. Decisione: **mettere in pausa `game-night`** all'inizio dell'incremento 0, subito prima di creare il progetto del planner (regione consigliata: `eu-central-1`, come gli altri).
- **Codice**: nuovo **repository privato su GitHub**; il backup va in un secondo repository privato.
- **Indirizzo**: sottodominio gratuito `*.vercel.app`; il nome si sceglie con il nome dell'app (A9 della Product Definition).
- **Esito spike (9 ottobre 2026)**: **S3 superato**, pg_cron gira ogni minuto sul piano Free. **S1 lato server superato**: la Edge Function con `npm:web-push` gira su Deno e consegna richieste firmate al servizio push di Apple; resta da confermare la ricezione sul tuo iPhone. S2 e S4 da provare sul dispositivo.
- **Deploy**: Vercel `life-planner`, produzione su `life-planner-theta-mocha.vercel.app` (alias `life-planner-blastafb-5752.vercel.app`). Supabase `life-planner`, id `hvliluilwazzcphukyjn`; `game-night` messo in pausa.
- **Browser desktop**: **Chrome**. I test e2e coprono Chromium (desktop) e WebKit (iPhone); notifiche e WebAuthn si verificano anche a mano su Chrome e sulla PWA installata.

---

## Fonti consultate
- [Supabase — Pricing](https://supabase.com/pricing)
- [Supabase — Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)
- [Vercel — Usage & Pricing for Cron Jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing)
- [Next.js — Blog (16.4, aggiornamento di sicurezza del 14 ottobre)](https://nextjs.org/blog)
- [Next.js — Progressive Web Apps](https://nextjs.org/docs/app/guides/progressive-web-apps)
- [Pushpad — iOS special requirements for web push](https://pushpad.xyz/blog/ios-special-requirements-for-web-push-notifications)
- [Google — Using OAuth 2.0 to Access Google APIs](https://developers.google.com/identity/protocols/oauth2)

**Incremento 47 — Film al cinema** *(3 dicembre 2026, su richiesta di Bibi, D79)*
- Migrazione `20261202130000_movies_cinema.sql`: `movies.cinema`, `cinema_until`, `cinema_estimate`, `release_date` (vincoli di coerenza, indice parziale); il trigger `movies_bind_list` impedisce a chi riceve la lista di cambiarli.
- `lib/movies/cinema.ts` (puro, testato): stima, etichette, «in scadenza», domanda dopo la scadenza (`movie-cinema:<id>`), `planCinemaReminders`. `plan.ts` li include; `dispatch-reminders` legge i film `cinema` da vedere del proprietario.
- UI: sezione «Al cinema» nella scheda, etichetta e filtro nella lista, righe e domanda in Oggi.

**Incremento 51 — Voto ai film visti** *(5 dicembre 2026, su richiesta di Bibi, D83)*
- Migrazione `20261205100000_movies_rating.sql`: `movies.rating smallint` (1–10) e vincolo `movies_rating_needs_watched` (il voto esiste solo con `status = 'watched'`); `movies_bind_list` lo azzera quando il film non è visto, quindi anche rimettendolo da vedere. Nessuna nuova tabella né policy: valgono quelle di `movies`, per cui chi riceve con «Può modificare» può votare. Applicata il 5 dicembre 2026; advisor di sicurezza senza segnalazioni nuove.
- `lib/movies/movies.ts` (puro, con test): `RATINGS`, `isRating`, `ratingLabel` («8/10»), `nextRating` (stesso voto = toglie), `watchedLabel` con il voto in coda. `setRating` in `lib/data/movies.ts` passa dalla outbox (anche offline) e restituisce l'annullamento; `markToWatch` azzera il voto e il suo annullamento lo ripristina.
- UI: sezione «Voto» nella scheda (griglia 5×2, pulsanti ≥ 44 px, `aria-pressed`, Annulla); il voto compare nell'elenco «Visti».
- Fuori da questo incremento: voto per persona nelle liste condivise, nota scritta, ordinare o filtrare per voto, usare i voti per i suggerimenti (D80).

**Incremento 52 — Mezzo punto e «cosa è piaciuto»** *(5 dicembre 2026, su richiesta di Bibi, D83)*
- Migrazione `20261205120000_movies_rating_half_likes.sql`: `movies.rating` da `smallint` a `numeric(3,1)` con vincolo `movies_rating_half_steps` (1–10, passi di 0,5); nuova colonna `movies.liked text[]` con vincoli sulle voci ammesse (`movies_liked_values`, le stesse chiavi di `LIKES`), sulla lunghezza e `movies_liked_needs_watched`. `movies_bind_list` azzera voto e `liked` quando il film non è visto. Nessuna nuova tabella né policy. Applicata il 5 dicembre 2026.
- `lib/movies/movies.ts` (puro, con test): `isRating` (passi di 0,5), `ratingLabel` («8,5/10»), `hasHalf`, `toggleHalf`, `nextRating` (tiene il mezzo punto cambiando numero); `LIKES`, `cleanLikes`, `toggleLike`, `likesLabel`. `setLiked` in `lib/data/movies.ts` (outbox); `markToWatch` azzera anche `liked` e il suo annullamento lo ripristina. Aggiungere una voce richiede di cambiare `LIKES` **e** il vincolo `movies_liked_values`.
- UI: nella sezione «Voto» della scheda, il pulsante «+ mezzo punto» (attivo solo con un voto sotto il 10) e le chip «Cosa ti è piaciuto» (`aria-pressed`, ≥ 44 px); in sola vista le voci sono una frase.
- Fuori da questo incremento: filtrare o ordinare per voto o per voce, usarli per i suggerimenti (D80), voto per persona nelle liste condivise, voci scritte a mano.

**Incremento 53 — Da evento ad attività o promemoria** *(11 dicembre 2026, su richiesta di Bibi, D84)*
- Nessuna migrazione: si scrivono righe di `tasks`, `recurrences` ed `events` già esistenti.
- `lib/events/to-task.ts` (puro, con test): `canConvertEventToTask` (solo `source = 'app'`, niente compleanni, di una serie solo una regola che `parseRRule` capisce e non riservata) e `planEventToTask`: i campi dell'attività (giorno e ora nel fuso dell'evento; di una serie conta l'inizio originale dell'occorrenza, non lo spostamento), la ripetizione `fixed` con la stessa RRULE senza `UNTIL` (che passa in `recurrences.until`) e la modifica dell'evento: `deleted_at` se è un evento singolo o il primo giorno della serie, altrimenti la RRULE con `UNTIL` al giorno prima.
- `convertEventToTask` in `lib/data/api.ts`: inserimenti e modifica dell'evento in un solo `commit` (o `commitDirect` se riservato); restituisce l'annullamento, che rimette l'evento com'era, ferma la ricorrenza ed elimina le attività aperte che ha creato.
- UI: nel foglio di modifica dell'evento, «Trasforma in…» al posto di «Trasforma in allenamento» apre la scelta Attività / Promemoria / Allenamento / Annulla; toast con Annulla.
- Fuori da questo incremento: eventi di Google e dell'iPhone (incremento 54), le eccezioni della serie (spostamenti e cancellazioni) non passano all'attività ricorrente, trasformare un'attività in evento.

**Incremento 54 — Eventi di Google e dell'iPhone in attività o promemoria** *(11 dicembre 2026, su richiesta di Bibi, D84)*
- Migrazione `20261211120000_event_overrides_hidden.sql`: `event_overrides.hidden` e `event_occurrence_overrides.hidden` (boolean, default false). Nessuna nuova tabella né policy. Applicata l'11 dicembre 2026; advisor di sicurezza senza segnalazioni nuove.
- `lib/events/overrides.ts`: `applyOverrides` toglie gli eventi esterni con `hidden`; `mergeOccurrenceOverrides` fa di un'occorrenza nascosta un'eccezione cancellata; `overrideIdsMovedInto` ignora i nascosti. Valgono quindi per viste, notifiche del server e GPT, che leggono anche la colonna `hidden`.
- `lib/events/to-task.ts`: `canConvertExternalToTask` (Google o iCloud, non condiviso da altri; di una serie serve l'occorrenza) e `planExternalToTask` (sempre attività singola, dove si vede l'occorrenza).
- `convertExternalEventToTask` in `lib/data/api.ts` (serve la connessione): evento singolo → `event_overrides.hidden` (riga nuova con `changed = '{}'`, o quella della modifica esistente); occorrenza di una serie → riga in `event_occurrence_overrides` con `new_start_at = original_start` (o quella dello spostamento esistente). Poi l'attività con `createTask`. L'annullamento elimina l'attività e toglie il segno (o la riga creata).
- UI: in `ExternalEventSheet`, «Trasforma in…» accanto a «Modifica» apre Attività / Promemoria / Annulla; toast con Annulla.
- **Edge Function da ripubblicare** (`dispatch-reminders` e `chatgpt-actions`, con i `.gen.js` rigenerati): finché non lo sono, il server non conosce `hidden` e un evento esterno nascosto con attenzione media o alta continua ad avvisare, e il GPT lo vede.
- Fuori da questo incremento: la ricerca (`search_all`) trova ancora gli eventi nascosti; una serie esterna intera in attività ricorrente.

