-- Orario di una singola occorrenza di un evento ripetuto di Google o iCloud (D78, seguito).
--
-- Le eccezioni delle serie (`event_exceptions`) le riscrive la sync a ogni cambiamento dell'evento, quindi lo spostamento
-- di un'occorrenza sta in una tabella a parte, agganciata alla serie (stesso id, quindi sopravvive alla sync) e unita alle
-- eccezioni in lettura. `original_start` è l'inizio previsto dalla serie: identifica l'occorrenza.
-- Se la serie sparisce dal calendario la sync la elimina in modo morbido: lo spostamento resta ma non si vede.

create table public.event_occurrence_overrides (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  original_start timestamptz not null,
  new_start_at timestamptz not null,
  new_end_at timestamptz,
  base_etag text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, original_start)
);

create index event_occurrence_overrides_owner_idx on public.event_occurrence_overrides (owner_id);

create trigger event_occurrence_overrides_set_updated_at
  before update on public.event_occurrence_overrides
  for each row execute function public.set_updated_at();

alter table public.event_occurrence_overrides enable row level security;

create policy event_occurrence_overrides_select_own on public.event_occurrence_overrides
  for select to authenticated using (owner_id = (select auth.uid()));
create policy event_occurrence_overrides_insert_own on public.event_occurrence_overrides
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy event_occurrence_overrides_update_own on public.event_occurrence_overrides
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy event_occurrence_overrides_delete_own on public.event_occurrence_overrides
  for delete to authenticated using (owner_id = (select auth.uid()));
