-- Incremento 42 — Amici (D77). Vedi docs/technical-design.md, sezione 13.
--
-- Una riga per richiesta di amicizia. Dal client non si scrive mai la tabella: tutto passa da funzioni
-- `security definer` che controllano chi può fare cosa, e la lettura passa da `my_connections()`, che
-- non rivela a chi ha chiesto se la richiesta è stata rifiutata o bloccata.
--
-- Nessuna ricerca degli account: si chiede con l'email esatta e la risposta è sempre «inviata», anche se
-- l'email non ha un account. In quel caso la riga resta con `addressee_id` vuoto e si collega da sola
-- se un giorno nasce un account con quell'email.
--
-- Stati: pending → accepted | declined | blocked; accepted → removed (tolto, con Annulla per un'ora) | blocked.
-- `acted_by` è chi ha fatto l'ultima scelta (chi ha bloccato, chi ha tolto).

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  requester_email text not null,
  addressee_id uuid null references auth.users (id) on delete cascade,
  addressee_email text not null check (char_length(addressee_email) between 3 and 254),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'blocked', 'removed')),
  acted_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz null,
  check (addressee_id is null or addressee_id <> requester_id)
);

-- Una sola riga per coppia di persone, in qualsiasi direzione, e una sola richiesta per email.
create unique index connections_pair on public.connections (least(requester_id, addressee_id), greatest(requester_id, addressee_id))
  where addressee_id is not null;
create unique index connections_requester_email on public.connections (requester_id, addressee_email);
create index connections_addressee on public.connections (addressee_id, status);
create index connections_email_waiting on public.connections (addressee_email) where addressee_id is null;
create index connections_acted_by on public.connections (acted_by);

alter table public.connections enable row level security;

-- Lettura diretta solo delle amicizie accettate e delle richieste ricevute; il resto passa da my_connections().
create policy connections_select_own on public.connections
  for select to authenticated
  using (
    addressee_id = (select auth.uid())
    or (requester_id = (select auth.uid()) and status = 'accepted')
  );
-- Scritture solo dalle funzioni qui sotto.
create policy connections_insert_none on public.connections
  for insert to authenticated with check (false);
create policy connections_update_none on public.connections
  for update to authenticated using (false) with check (false);
create policy connections_delete_none on public.connections
  for delete to authenticated using (false);

-- ---------------------------------------------------------------
-- Chiedere l'amicizia
-- ---------------------------------------------------------------
-- Risposte: 'sent' (sempre, che l'email abbia un account o no), 'self', 'invalid', 'limit', 'blocked'
-- (hai bloccato tu questa persona: prima va sbloccata), 'friends' (siete già amici).
create or replace function public.request_connection(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  my_email text;
  email text := lower(trim(coalesce(p_email, '')));
  target uuid;
  existing public.connections;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if char_length(email) not between 3 and 254 or email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    return 'invalid';
  end if;
  select lower(u.email) into my_email from auth.users u where u.id = me;
  if email = my_email then
    return 'self';
  end if;

  select u.id into target from auth.users u where lower(u.email) = email;

  if target is not null then
    select * into existing from public.connections c
    where least(c.requester_id, c.addressee_id) = least(me, target)
      and greatest(c.requester_id, c.addressee_id) = greatest(me, target);
  else
    select * into existing from public.connections c where c.requester_id = me and c.addressee_email = email;
  end if;

  if existing.id is not null then
    -- Già amici, o richiesta già partita da me: nulla da fare.
    if existing.status = 'accepted' then
      return 'friends';
    end if;
    if existing.status = 'pending' and existing.requester_id = me then
      return 'sent';
    end if;
    -- L'altra persona mi aveva già chiesto l'amicizia: chiederla a mia volta vuol dire accettare.
    if existing.status = 'pending' and existing.addressee_id = me then
      update public.connections set status = 'accepted', acted_by = me, responded_at = now() where id = existing.id;
      return 'friends';
    end if;
    if existing.status = 'blocked' and existing.acted_by = me then
      return 'blocked';
    end if;
    -- Rifiutata o bloccata dall'altra persona: per chi chiede resta «inviata» e non riparte nulla (D70).
    if existing.status in ('declined', 'blocked') and existing.acted_by is distinct from me then
      return 'sent';
    end if;
    -- Rifiutata da me in passato, o amicizia tolta: si riparte da una richiesta nuova.
    delete from public.connections where id = existing.id;
  end if;

  if (select count(*) from public.connections c where c.requester_id = me and c.status = 'pending') >= 20 then
    return 'limit';
  end if;

  insert into public.connections (requester_id, requester_email, addressee_id, addressee_email)
  values (me, coalesce(my_email, ''), target, email);
  return 'sent';
end;
$$;

-- ---------------------------------------------------------------
-- Rispondere, togliere, sbloccare, annullare
-- ---------------------------------------------------------------
-- p_answer: 'accept' | 'decline' | 'block' (da chi riceve, su una richiesta in attesa; 'block' anche su un'amicizia)
--           'undo' (entro un'ora, chi ha risposto torna alla richiesta in attesa, o all'amicizia se l'aveva tolta)
--           'remove' (togliere un amico), 'withdraw' (ritirare una propria richiesta), 'unblock' (togliere un blocco).
-- Restituisce lo stato nuovo, o 'gone' se la riga non c'è più. Errore 42501 se l'azione non è permessa.
create or replace function public.respond_connection(p_id uuid, p_answer text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  c public.connections;
begin
  if me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into c from public.connections where id = p_id and (requester_id = me or addressee_id = me) for update;
  if c.id is null then
    raise exception 'not found' using errcode = '42501';
  end if;

  if p_answer in ('accept', 'decline') and c.status = 'pending' and c.addressee_id = me then
    update public.connections
    set status = case p_answer when 'accept' then 'accepted' else 'declined' end, acted_by = me, responded_at = now()
    where id = c.id;
    return case p_answer when 'accept' then 'accepted' else 'declined' end;
  end if;

  if p_answer = 'block' and (
    (c.status = 'pending' and c.addressee_id = me)
    or c.status = 'accepted'
  ) then
    update public.connections set status = 'blocked', acted_by = me, responded_at = now() where id = c.id;
    return 'blocked';
  end if;

  if p_answer = 'remove' and c.status = 'accepted' then
    update public.connections set status = 'removed', acted_by = me, responded_at = now() where id = c.id;
    return 'removed';
  end if;

  if p_answer = 'undo' and c.acted_by = me and c.responded_at > now() - interval '1 hour' then
    -- Tolto per sbaglio: torna l'amicizia. Risposta data per sbaglio: torna la richiesta.
    if c.status = 'removed' then
      update public.connections set status = 'accepted' where id = c.id;
      return 'accepted';
    end if;
    if c.addressee_id = me and c.status in ('accepted', 'declined', 'blocked') then
      update public.connections set status = 'pending', acted_by = null, responded_at = null where id = c.id;
      return 'pending';
    end if;
  end if;

  if p_answer = 'withdraw' and c.requester_id = me and c.status in ('pending', 'declined') then
    delete from public.connections where id = c.id;
    return 'gone';
  end if;
  if p_answer = 'unblock' and c.status = 'blocked' and c.acted_by = me then
    delete from public.connections where id = c.id;
    return 'gone';
  end if;

  raise exception 'not allowed' using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------
-- Leggere le proprie amicizie e richieste
-- ---------------------------------------------------------------
-- kind: 'incoming' (ricevuta, da accettare), 'outgoing' (inviata, in attesa), 'friend', 'blocked' (bloccata da me),
--       'declined' / 'removed' (rifiutata o tolta da me nell'ultima ora: servono solo all'Annulla).
-- Per chi ha chiesto, una richiesta rifiutata resta «in attesa». Chi è stato bloccato o tolto non vede più la riga.
create or replace function public.my_connections()
returns table (id uuid, kind text, other_id uuid, name text, email text, created_at timestamptz, responded_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id,
    case
      when c.status = 'accepted' then 'friend'
      when c.status = 'removed' then 'removed'
      when c.status = 'blocked' then 'blocked'
      when c.status = 'declined' and c.acted_by = (select auth.uid()) then 'declined'
      when c.requester_id = (select auth.uid()) then 'outgoing'
      else 'incoming'
    end,
    -- Di una richiesta inviata non si dice nulla che riveli se l'email ha un account: né id né nome.
    case when not (c.requester_id = (select auth.uid()) and c.status in ('pending', 'declined'))
      then case when c.requester_id = (select auth.uid()) then c.addressee_id else c.requester_id end end,
    case when not (c.requester_id = (select auth.uid()) and c.status in ('pending', 'declined'))
      then nullif(trim(p.display_name), '') end,
    case when c.requester_id = (select auth.uid()) then c.addressee_email else c.requester_email end,
    c.created_at,
    case when c.requester_id = (select auth.uid()) and c.status in ('pending', 'declined') then null else c.responded_at end
  from public.connections c
  left join public.profiles p
    on p.owner_id = case when c.requester_id = (select auth.uid()) then c.addressee_id else c.requester_id end
  where (c.requester_id = (select auth.uid()) or c.addressee_id = (select auth.uid()))
    and (
      c.status in ('pending', 'accepted')
      -- Rifiutata: per chi l'ha chiesta resta «in attesa».
      or (c.status = 'declined' and c.requester_id = (select auth.uid()))
      -- Bloccata: la vede solo chi ha bloccato, per poter sbloccare.
      or (c.status = 'blocked' and c.acted_by = (select auth.uid()))
      -- Rifiutata o tolta da me nell'ultima ora: serve all'Annulla.
      or (c.status in ('declined', 'removed') and c.acted_by = (select auth.uid()) and c.responded_at > now() - interval '1 hour')
    );
$$;

revoke execute on function public.request_connection(text) from public, anon;
revoke execute on function public.respond_connection(uuid, text) from public, anon;
revoke execute on function public.my_connections() from public, anon;
grant execute on function public.request_connection(text) to authenticated;
grant execute on function public.respond_connection(uuid, text) to authenticated;
grant execute on function public.my_connections() to authenticated;

-- ---------------------------------------------------------------
-- Un account nuovo con un'email già invitata riceve le richieste in attesa
-- ---------------------------------------------------------------
create or replace function public.link_pending_connections()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.connections c
  set addressee_id = new.id
  where c.addressee_id is null
    and c.addressee_email = lower(new.email)
    and c.requester_id <> new.id
    -- Se le due persone hanno già una riga (l'invitato aveva chiesto per primo), quella vale e questa resta in sospeso.
    and not exists (
      select 1 from public.connections o
      where least(o.requester_id, o.addressee_id) = least(c.requester_id, new.id)
        and greatest(o.requester_id, o.addressee_id) = greatest(c.requester_id, new.id)
    );
  return new;
end;
$$;

revoke execute on function public.link_pending_connections() from public, anon, authenticated;

create trigger on_auth_user_link_connections
  after insert on auth.users
  for each row execute function public.link_pending_connections();

-- ---------------------------------------------------------------
-- Notifiche delle richieste (dispatch-reminders)
-- ---------------------------------------------------------------
alter table public.reminders drop constraint if exists reminders_target_type_check;
alter table public.reminders add constraint reminders_target_type_check
  check (target_type in ('event', 'task', 'log_entry', 'meal_plan', 'digest', 'test', 'friend'));
