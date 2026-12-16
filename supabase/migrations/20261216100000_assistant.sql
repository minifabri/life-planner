-- Incremento 55 — Assistente («dot»): consenso, permessi per sezione e chiave API personale.
-- Vedi docs/technical-design.md, sezione 9.11. La chiave OpenAI sta in Vault (`assistant:<owner_id>`), mai nel client.

-- ---------------------------------------------------------------
-- Impostazioni: una riga per persona. Di base tutto spento: senza consenso il dot non esiste.
-- `sections` ha una voce per sezione: { read, write, mode: 'confirm' | 'direct' } (lib/assistant/sections.ts).
-- ---------------------------------------------------------------
create table public.assistant_settings (
  owner_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  enabled boolean not null default false,
  consented_at timestamptz,
  key_hint text check (key_hint is null or char_length(key_hint) between 1 and 8),
  model text check (model is null or char_length(model) between 1 and 100),
  sections jsonb not null default '{}'::jsonb check (jsonb_typeof(sections) = 'object'),
  include_private boolean not null default false,
  tone text not null default 'amichevole' check (tone in ('amichevole', 'sintetico', 'formale')),
  dot_side text not null default 'right' check (dot_side in ('left', 'right')),
  proactive boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger assistant_settings_set_updated_at before update on public.assistant_settings
  for each row execute function public.set_updated_at();

alter table public.assistant_settings enable row level security;

create policy assistant_settings_select_own on public.assistant_settings
  for select to authenticated using (owner_id = (select auth.uid()));
create policy assistant_settings_insert_own on public.assistant_settings
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy assistant_settings_update_own on public.assistant_settings
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy assistant_settings_delete_own on public.assistant_settings
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------
-- Chiave API in Vault: la scrive e la legge solo la Edge Function (service role).
-- ---------------------------------------------------------------
create or replace function public.assistant_set_key(p_owner uuid, p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'assistant:' || p_owner::text;
  v_id uuid;
begin
  select id into v_id from vault.secrets where name = v_name;
  if v_id is null then
    perform vault.create_secret(p_key, v_name, 'Chiave API OpenAI per l''assistente');
  else
    perform vault.update_secret(v_id, p_key);
  end if;
end;
$$;

create or replace function public.assistant_get_key(p_owner uuid)
returns text
language sql
security definer
set search_path = ''
as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'assistant:' || p_owner::text;
$$;

create or replace function public.assistant_delete_key(p_owner uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from vault.secrets where name = 'assistant:' || p_owner::text;
$$;

revoke execute on function public.assistant_set_key(uuid, text) from public, anon, authenticated;
revoke execute on function public.assistant_get_key(uuid) from public, anon, authenticated;
revoke execute on function public.assistant_delete_key(uuid) from public, anon, authenticated;
grant execute on function public.assistant_set_key(uuid, text) to service_role;
grant execute on function public.assistant_get_key(uuid) to service_role;
grant execute on function public.assistant_delete_key(uuid) to service_role;

-- ---------------------------------------------------------------
-- Eliminazione dell'account: toglie anche la chiave dell'assistente (le righe spariscono a cascata).
-- Riscrive la funzione dell'incremento 13 con l'elenco dei segreti aggiornato.
-- ---------------------------------------------------------------
create or replace function public.delete_account_secrets(p_owner uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from vault.secrets
  where name in ('icloud:' || p_owner::text, 'imayoga:' || p_owner::text, 'assistant:' || p_owner::text)
     or name like 'gcal:' || p_owner::text || ':%';
$$;

revoke execute on function public.delete_account_secrets(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_secrets(uuid) to service_role;
