-- Incremento 43 — Condivisione con consenso, eventi (D77). Vedi docs/technical-design.md, sezione 13.
--
-- Si condivide la riga vera, non una copia: chi riceve, dopo il Sì, legge l'evento del proprietario grazie
-- alla RLS (`owner_id = auth.uid() or id in (select shared_ids('event'))`). Chi riceve non modifica l'evento;
-- sceglie solo la sua area e la sua attenzione, che stanno nella riga di `shares`.
--
-- Come per `connections`, dal client non si scrive mai la tabella: tutto passa da funzioni `security definer`.
-- La lettura passa da `my_shares()`, che per chi condivide mostra «in attesa» anche una condivisione rifiutata (D70).
--
-- Stati: pending → accepted | declined; accepted → left (chi riceve esce); qualsiasi → revoked (chi condivide smette).
-- `acted_by`, `acted_at` e `previous_status` servono all'Annulla, per un'ora.
-- Una condivisione vale finché le due persone sono amiche: un'amicizia tolta o bloccata la sospende
-- (con l'Annulla dell'amicizia torna), un'amicizia cancellata (nuova richiesta, sblocco, account eliminato) la chiude.
-- Per ora si condividono solo gli eventi; attività e liste arrivano con gli incrementi 44 e 45.

create table public.shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('event', 'task', 'list')),
  target_id uuid not null,
  role text not null default 'view' check (role in ('view', 'edit')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'left', 'revoked')),
  -- Le scelte di chi riceve: null vuol dire nessuna area e la stessa attenzione dell'evento.
  recipient_area_id uuid null references public.areas (id) on delete set null,
  recipient_attention text null check (recipient_attention in ('low', 'medium', 'high')),
  previous_status text null,
  acted_by uuid null references auth.users (id) on delete set null,
  acted_at timestamptz null,
  created_at timestamptz not null default now(),
  responded_at timestamptz null,
  updated_at timestamptz not null default now(),
  unique (target_type, target_id, recipient_id),
  check (recipient_id <> owner_id)
);

create index shares_recipient_accepted on public.shares (recipient_id, target_type, target_id) where status = 'accepted';
create index shares_owner on public.shares (owner_id, target_type, target_id);
create index shares_recipient_area on public.shares (recipient_area_id);
create index shares_acted_by on public.shares (acted_by);

create trigger shares_set_updated_at before update on public.shares
  for each row execute function public.set_updated_at();

alter table public.shares enable row level security;

-- Lettura diretta: chi riceve vede le sue righe, chi condivide le sue tranne quelle rifiutate (per lui restano «in attesa»).
create policy shares_select_own on public.shares
  for select to authenticated
  using (
    recipient_id = (select auth.uid())
    or (owner_id = (select auth.uid()) and status <> 'declined')
  );
-- Scritture solo dalle funzioni qui sotto.
create policy shares_insert_none on public.shares
  for insert to authenticated with check (false);
create policy shares_update_none on public.shares
  for update to authenticated using (false) with check (false);
create policy shares_delete_none on public.shares
  for delete to authenticated using (false);

-- ---------------------------------------------------------------
-- Aiuti
-- ---------------------------------------------------------------
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.connections c
    where c.status = 'accepted'
      and least(c.requester_id, c.addressee_id) = least(a, b)
      and greatest(c.requester_id, c.addressee_id) = greatest(a, b)
  );
$$;

-- Gli id delle cose che altri mi condividono, accettate e con un'amicizia ancora attiva.
-- Insieme, non riga per riga: la policy la usa come `id in (select ...)` e Postgres la calcola una volta.
-- Gli eventi diventati riservati dopo la condivisione non si vedono più.
create or replace function public.shared_ids(p_type text, p_min_role text default 'view')
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.target_id
  from public.shares s
  where s.recipient_id = (select auth.uid())
    and s.status = 'accepted'
    and s.target_type = p_type
    and (p_min_role = 'view' or s.role = 'edit')
    and public.are_friends(s.owner_id, s.recipient_id)
    and (
      p_type <> 'event'
      or exists (select 1 from public.events e where e.id = s.target_id and not e.is_private)
    );
$$;

revoke execute on function public.are_friends(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.shared_ids(text, text) from public, anon;
grant execute on function public.shared_ids(text, text) to authenticated;

-- ---------------------------------------------------------------
-- Eventi ed eccezioni: chi riceve legge, non scrive
-- ---------------------------------------------------------------
drop policy events_select_own on public.events;
create policy events_select_own_or_shared on public.events
  for select to authenticated
  using (owner_id = (select auth.uid()) or id in (select public.shared_ids('event')));

drop policy event_exceptions_select_own on public.event_exceptions;
create policy event_exceptions_select_own_or_shared on public.event_exceptions
  for select to authenticated
  using (owner_id = (select auth.uid()) or event_id in (select public.shared_ids('event')));

-- Un'eccezione si scrive solo su un proprio evento: prima bastava `owner_id`, ma ora chi riceve conosce l'id
-- dell'evento di un altro e potrebbe aggiungergli eccezioni sue.
drop policy event_exceptions_insert_own on public.event_exceptions;
create policy event_exceptions_insert_own on public.event_exceptions
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid()))
  );
drop policy event_exceptions_update_own on public.event_exceptions;
create policy event_exceptions_update_own on public.event_exceptions
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------
-- Condividere
-- ---------------------------------------------------------------
-- Risposte: 'sent' (richiesta partita, o già in attesa), 'already' (già accettata), 'not_friend', 'not_allowed'
-- (non è una cosa tua, è riservata, è una lezione, o il tipo non si condivide ancora).
-- Una condivisione rifiutata, o da cui chi riceve è uscito, non riparte (D70): per chi condivide resta «inviata».
create or replace function public.share_item(p_type text, p_id uuid, p_recipient uuid, p_role text default 'view')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  existing public.shares;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_role not in ('view', 'edit') then
    return 'not_allowed';
  end if;
  if p_type = 'event' then
    if not exists (
      select 1 from public.events e
      where e.id = p_id and e.owner_id = me and e.deleted_at is null and not e.is_private and e.source <> 'imayoga'
    ) then
      return 'not_allowed';
    end if;
  else
    return 'not_allowed';
  end if;
  if p_recipient is null or p_recipient = me or not public.are_friends(me, p_recipient) then
    return 'not_friend';
  end if;

  select * into existing from public.shares s
  where s.target_type = p_type and s.target_id = p_id and s.recipient_id = p_recipient
  for update;

  if existing.id is null then
    insert into public.shares (owner_id, recipient_id, target_type, target_id, role)
    values (me, p_recipient, p_type, p_id, p_role);
    return 'sent';
  end if;
  if existing.status = 'accepted' then
    return 'already';
  end if;
  if existing.status in ('pending', 'declined', 'left') then
    return 'sent';
  end if;
  -- Avevo smesso di condividere: si riparte da una richiesta nuova.
  update public.shares
  set status = 'pending', role = p_role, previous_status = null, acted_by = null, acted_at = null,
      responded_at = null, created_at = now()
  where id = existing.id;
  return 'sent';
end;
$$;

-- ---------------------------------------------------------------
-- Rispondere, uscire, smettere, annullare
-- ---------------------------------------------------------------
-- p_answer: 'accept' | 'decline' (chi riceve, su una richiesta in attesa), 'leave' (chi riceve, su una accettata),
--           'revoke' (chi condivide, in qualsiasi stato), 'undo' (entro un'ora, chi ha fatto l'ultima scelta torna indietro).
-- Restituisce lo stato nuovo. Errore 42501 se l'azione non è permessa.
create or replace function public.respond_share(p_id uuid, p_answer text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  s public.shares;
  next_status text;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into s from public.shares where id = p_id and (owner_id = me or recipient_id = me) for update;
  if s.id is null then
    raise exception 'not found' using errcode = '42501';
  end if;

  if p_answer = 'undo' then
    if s.acted_by = me and s.acted_at > now() - interval '1 hour' and s.previous_status is not null then
      update public.shares
      set status = s.previous_status, previous_status = null, acted_by = null, acted_at = null,
          responded_at = case when s.previous_status = 'pending' then null else s.responded_at end
      where id = s.id;
      return s.previous_status;
    end if;
    raise exception 'not allowed' using errcode = '42501';
  end if;

  next_status := case
    when p_answer = 'accept' and s.recipient_id = me and s.status = 'pending' then 'accepted'
    when p_answer = 'decline' and s.recipient_id = me and s.status = 'pending' then 'declined'
    when p_answer = 'leave' and s.recipient_id = me and s.status = 'accepted' then 'left'
    when p_answer = 'revoke' and s.owner_id = me and s.status <> 'revoked' then 'revoked'
  end;
  if next_status is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if next_status in ('accepted', 'declined') and not public.are_friends(s.owner_id, s.recipient_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  update public.shares
  set status = next_status, previous_status = s.status, acted_by = me, acted_at = now(),
      responded_at = case when next_status in ('accepted', 'declined') then now() else s.responded_at end
  where id = s.id;
  return next_status;
end;
$$;

-- Le scelte di chi riceve: la sua area (una delle sue, o nessuna) e la sua attenzione (null: quella dell'evento).
create or replace function public.set_share_prefs(p_id uuid, p_area_id uuid, p_attention text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_attention is not null and p_attention not in ('low', 'medium', 'high') then
    raise exception 'invalid attention' using errcode = '22023';
  end if;
  if p_area_id is not null and not exists (select 1 from public.areas a where a.id = p_area_id and a.owner_id = me) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.shares
  set recipient_area_id = p_area_id, recipient_attention = p_attention
  where id = p_id and recipient_id = me and status = 'accepted';
  if not found then
    raise exception 'not found' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------
-- Leggere le proprie condivisioni
-- ---------------------------------------------------------------
-- direction: 'incoming' (me la condividono) | 'outgoing' (la condivido io).
-- status visto da me: per chi condivide una rifiutata resta 'pending'; 'revoked', 'declined' e 'left' compaiono
-- solo a chi ha fatto la scelta nell'ultima ora, per l'Annulla. Si vedono solo le condivisioni tra amici, di cose
-- che esistono ancora; il titolo e l'orario servono alla card in Oggi, prima del Sì.
create or replace function public.my_shares()
returns table (
  id uuid,
  direction text,
  other_id uuid,
  name text,
  email text,
  target_type text,
  target_id uuid,
  role text,
  status text,
  title text,
  start_at timestamptz,
  all_day boolean,
  start_date date,
  tz text,
  recipient_area_id uuid,
  recipient_attention text,
  created_at timestamptz,
  acted_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id,
    case when s.owner_id = (select auth.uid()) then 'outgoing' else 'incoming' end,
    o.other_id,
    nullif(trim(p.display_name), ''),
    case when c.requester_id = o.other_id then c.requester_email else c.addressee_email end,
    s.target_type,
    s.target_id,
    s.role,
    case when s.owner_id = (select auth.uid()) and s.status = 'declined' then 'pending' else s.status end,
    e.title,
    e.start_at,
    e.all_day,
    e.start_date,
    e.tz,
    case when s.recipient_id = (select auth.uid()) then s.recipient_area_id end,
    case when s.recipient_id = (select auth.uid()) then s.recipient_attention end,
    s.created_at,
    case when s.acted_by = (select auth.uid()) then s.acted_at end
  from public.shares s
  cross join lateral (
    select case when s.owner_id = (select auth.uid()) then s.recipient_id else s.owner_id end as other_id
  ) o
  join public.connections c
    on c.status = 'accepted'
   and least(c.requester_id, c.addressee_id) = least(s.owner_id, s.recipient_id)
   and greatest(c.requester_id, c.addressee_id) = greatest(s.owner_id, s.recipient_id)
  join public.events e
    on s.target_type = 'event' and e.id = s.target_id and e.deleted_at is null and not e.is_private
  left join public.profiles p on p.owner_id = o.other_id
  where (s.owner_id = (select auth.uid()) or s.recipient_id = (select auth.uid()))
    and (
      (s.owner_id = (select auth.uid()) and s.status in ('pending', 'accepted', 'declined', 'left'))
      or (s.recipient_id = (select auth.uid()) and s.status in ('pending', 'accepted'))
      or (s.acted_by = (select auth.uid()) and s.acted_at > now() - interval '1 hour')
    );
$$;

revoke execute on function public.share_item(text, uuid, uuid, text) from public, anon;
revoke execute on function public.respond_share(uuid, text) from public, anon;
revoke execute on function public.set_share_prefs(uuid, uuid, text) from public, anon;
revoke execute on function public.my_shares() from public, anon;
grant execute on function public.share_item(text, uuid, uuid, text) to authenticated;
grant execute on function public.respond_share(uuid, text) to authenticated;
grant execute on function public.set_share_prefs(uuid, uuid, text) to authenticated;
grant execute on function public.my_shares() to authenticated;

-- ---------------------------------------------------------------
-- Pulizia
-- ---------------------------------------------------------------
-- Un evento eliminato davvero (non solo segnato) porta via le sue condivisioni.
create or replace function public.delete_event_shares()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shares where target_type = 'event' and target_id = old.id;
  return old;
end;
$$;

create trigger events_delete_shares
  after delete on public.events
  for each row execute function public.delete_event_shares();

-- Un'amicizia cancellata (richiesta nuova dopo averla tolta, sblocco) chiude le condivisioni tra le due persone:
-- una nuova amicizia non le fa ricomparire. Tolta o bloccata, invece, la riga resta e le condivisioni sono solo sospese.
create or replace function public.revoke_shares_of_connection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.addressee_id is not null then
    update public.shares
    set status = 'revoked', previous_status = null, acted_by = null, acted_at = null
    where status <> 'revoked'
      and least(owner_id, recipient_id) = least(old.requester_id, old.addressee_id)
      and greatest(owner_id, recipient_id) = greatest(old.requester_id, old.addressee_id);
  end if;
  return old;
end;
$$;

create trigger connections_revoke_shares
  after delete on public.connections
  for each row execute function public.revoke_shares_of_connection();

revoke execute on function public.delete_event_shares() from public, anon, authenticated;
revoke execute on function public.revoke_shares_of_connection() from public, anon, authenticated;
