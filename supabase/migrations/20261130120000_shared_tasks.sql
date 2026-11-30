-- Incremento 44 — Attività condivise (D77). Vedi docs/technical-design.md, sezione 13.
--
-- Un'attività condivisa è da fare insieme: chi riceve la vede, la completa e la rimette da fare, e vale per tutti.
-- Il resto (titolo, data, attenzione, eliminazione) lo cambia solo chi l'ha creata. `completed_by` dice chi l'ha
-- fatta («Fatta da …»). Si condividono solo le attività scritte a mano o da un modello, senza ricorrenza e non
-- riservate: quelle nate da pasti, lavatrici, urgenti, lezioni e resi seguono la vita di chi le ha.

alter table public.tasks
  add column completed_by uuid null references auth.users (id) on delete set null;
create index tasks_completed_by_idx on public.tasks (completed_by);

-- ---------------------------------------------------------------
-- Lettura e scrittura per chi riceve
-- ---------------------------------------------------------------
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
      (p_type = 'event' and exists (select 1 from public.events e where e.id = s.target_id and not e.is_private))
      or (p_type = 'task' and exists (select 1 from public.tasks t where t.id = s.target_id and not t.is_private))
      or p_type not in ('event', 'task')
    );
$$;

drop policy tasks_select_own on public.tasks;
create policy tasks_select_own_or_shared on public.tasks
  for select to authenticated
  using (owner_id = (select auth.uid()) or id in (select public.shared_ids('task')));

-- Chi riceve aggiorna la riga; il trigger qui sotto lascia passare solo lo stato.
create policy tasks_update_shared on public.tasks
  for update to authenticated
  using (id in (select public.shared_ids('task')))
  with check (id in (select public.shared_ids('task')));

-- Chi l'ha fatta, e chi riceve tocca solo lo stato (da fare / fatta).
create or replace function public.tasks_shared_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  frozen text[] := array['status', 'completed_at', 'completed_by', 'updated_at'];
begin
  if me is not null and old.owner_id <> me then
    if new.status not in ('open', 'done') or (to_jsonb(new) - frozen) is distinct from (to_jsonb(old) - frozen) then
      raise exception 'only the owner can change this task' using errcode = '42501';
    end if;
  end if;
  if new.status = 'done' and old.status is distinct from 'done' then
    new.completed_by := me;
  elsif new.status <> 'done' then
    new.completed_by := null;
  end if;
  return new;
end;
$$;

create trigger tasks_shared_update
  before update on public.tasks
  for each row execute function public.tasks_shared_update();

-- ---------------------------------------------------------------
-- Condividere un'attività
-- ---------------------------------------------------------------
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
  elsif p_type = 'task' then
    if not exists (
      select 1 from public.tasks t
      where t.id = p_id and t.owner_id = me and t.deleted_at is null and not t.is_private
        and t.recurrence_id is null and t.source in ('manual', 'template') and t.status <> 'dismissed'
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
  update public.shares
  set status = 'pending', role = p_role, previous_status = null, acted_by = null, acted_at = null,
      responded_at = null, created_at = now()
  where id = existing.id;
  return 'sent';
end;
$$;

-- ---------------------------------------------------------------
-- my_shares(): anche le attività, con il loro giorno, l'ora e la scadenza
-- ---------------------------------------------------------------
drop function public.my_shares();
create function public.my_shares()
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
  task_date date,
  task_time time,
  due_date date,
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
    coalesce(e.title, t.title),
    e.start_at,
    e.all_day,
    e.start_date,
    e.tz,
    t.date,
    t.time,
    t.due_date,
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
  left join public.events e
    on s.target_type = 'event' and e.id = s.target_id and e.deleted_at is null and not e.is_private
  left join public.tasks t
    on s.target_type = 'task' and t.id = s.target_id and t.deleted_at is null and not t.is_private and t.status <> 'dismissed'
  left join public.profiles p on p.owner_id = o.other_id
  where (s.owner_id = (select auth.uid()) or s.recipient_id = (select auth.uid()))
    and (e.id is not null or t.id is not null)
    and (
      (s.owner_id = (select auth.uid()) and s.status in ('pending', 'accepted', 'declined', 'left'))
      or (s.recipient_id = (select auth.uid()) and s.status in ('pending', 'accepted'))
      or (s.acted_by = (select auth.uid()) and s.acted_at > now() - interval '1 hour')
    );
$$;

revoke execute on function public.my_shares() from public, anon;
grant execute on function public.my_shares() to authenticated;

-- ---------------------------------------------------------------
-- Pulizia: un'attività eliminata davvero porta via le sue condivisioni
-- ---------------------------------------------------------------
create or replace function public.delete_task_shares()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shares where target_type = 'task' and target_id = old.id;
  return old;
end;
$$;

create trigger tasks_delete_shares
  after delete on public.tasks
  for each row execute function public.delete_task_shares();

revoke execute on function public.delete_task_shares() from public, anon, authenticated;
revoke execute on function public.tasks_shared_update() from public, anon, authenticated;
