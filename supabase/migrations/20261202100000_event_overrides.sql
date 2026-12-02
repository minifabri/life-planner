-- Modifiche locali agli eventi che arrivano da altri calendari (D78).
--
-- Gli eventi di Google e iCloud si riscrivono a ogni sync, quindi non si modificano direttamente: la modifica sta
-- in una riga a parte, agganciata all'evento (stesso id, quindi sopravvive alla sync) e applicata in lettura.
-- `changed` elenca i campi davvero cambiati: così "nessuna nota" o "nessuna area" si possono scegliere.
-- `base_etag` è l'impronta dell'evento originale quando si è modificato: se poi cambia, l'app chiede cosa tenere (D70).
-- Se l'evento sparisce dal calendario la sync lo elimina in modo morbido: la modifica resta ma non si vede, e se torna torna anche lei.

create table public.event_overrides (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  changed text[] not null default '{}' check (changed <@ array['title', 'notes', 'location', 'time', 'area', 'attention']::text[]),
  title text check (title is null or char_length(title) between 1 and 300),
  notes text,
  location text,
  start_at timestamptz,
  end_at timestamptz,
  area_id uuid references public.areas (id) on delete set null,
  attention text check (attention is null or attention in ('low', 'medium', 'high')),
  base_etag text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id)
);

create index event_overrides_owner_idx on public.event_overrides (owner_id);
create index event_overrides_area_idx on public.event_overrides (area_id);

create trigger event_overrides_set_updated_at
  before update on public.event_overrides
  for each row execute function public.set_updated_at();

alter table public.event_overrides enable row level security;

create policy event_overrides_select_own on public.event_overrides
  for select to authenticated using (owner_id = (select auth.uid()));
create policy event_overrides_insert_own on public.event_overrides
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy event_overrides_update_own on public.event_overrides
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy event_overrides_delete_own on public.event_overrides
  for delete to authenticated using (owner_id = (select auth.uid()));
