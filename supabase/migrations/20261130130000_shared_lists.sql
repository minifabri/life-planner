-- Incremento 45 — Spesa e sottoliste condivise (D77). Vedi docs/technical-design.md, sezione 13.
--
-- La Spesa principale resta privata. Dentro la Spesa si creano liste con un nome («Cena di sabato»): sono righe di
-- `lists` con `parent_id` = la Spesa principale. Una sottolista si condivide intera con un amico, in sola vista
-- (`view`) o con «Può modificare» (`edit`). Gli articoli restano di chi possiede la lista (`owner_id`), anche quando
-- li aggiunge un amico (`created_by`); il catalogo appreso (`product_memory`) impara invece per chi aggiunge o spunta.
-- Chi riceve con «Può modificare» aggiunge, modifica, spunta e toglie gli articoli; non li sposta in altre liste,
-- non li segna urgenti e non tocca «In casa» (finito), che restano di chi possiede la lista.

alter table public.lists
  add column parent_id uuid null references public.lists (id) on delete cascade;
alter table public.lists
  add constraint lists_parent_is_shopping check (parent_id is null or kind = 'shopping');
create index lists_parent_idx on public.lists (parent_id);

alter table public.shopping_items
  add column created_by uuid null default auth.uid() references auth.users (id) on delete set null;
create index shopping_items_created_by_idx on public.shopping_items (created_by);

-- Una sottolista sta dentro la propria Spesa principale, mai dentro un'altra sottolista o la lista di altri.
create or replace function public.lists_check_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is not null and not exists (
    select 1 from public.lists p
    where p.id = new.parent_id and p.owner_id = new.owner_id and p.kind = 'shopping' and p.parent_id is null
  ) then
    raise exception 'a sublist belongs to your own shopping list' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lists_check_parent
  before insert or update of parent_id, owner_id, kind on public.lists
  for each row execute function public.lists_check_parent();

-- ---------------------------------------------------------------
-- Chi vede che cosa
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
      or (p_type = 'list' and exists (select 1 from public.lists l where l.id = s.target_id and l.parent_id is not null))
    );
$$;

drop policy lists_select_own on public.lists;
create policy lists_select_own_or_shared on public.lists
  for select to authenticated
  using (owner_id = (select auth.uid()) or id in (select public.shared_ids('list')));

drop policy shopping_items_select_own on public.shopping_items;
create policy shopping_items_select_own_or_shared on public.shopping_items
  for select to authenticated
  using (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list')));

-- Si aggiunge in una propria lista o in una ricevuta con «Può modificare». Prima bastava `owner_id`, senza
-- controllare di chi fosse la lista: ora le liste degli altri si vedono, e il controllo serve.
drop policy shopping_items_insert_own on public.shopping_items;
create policy shopping_items_insert_own_or_shared on public.shopping_items
  for insert to authenticated
  with check (
    list_id in (select l.id from public.lists l where l.owner_id = (select auth.uid()))
    or list_id in (select public.shared_ids('list', 'edit'))
  );

drop policy shopping_items_update_own on public.shopping_items;
create policy shopping_items_update_own_or_shared on public.shopping_items
  for update to authenticated
  using (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list', 'edit')))
  with check (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list', 'edit')));

-- Gli articoli appartengono a chi possiede la lista; chi riceve tocca solo nome, quantità, reparto, spunta ed eliminazione.
create or replace function public.shopping_items_bind_list()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  list_owner uuid;
begin
  select l.owner_id into list_owner from public.lists l where l.id = new.list_id;
  if list_owner is null then
    raise exception 'list not found' using errcode = '23503';
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := list_owner;
    new.created_by := coalesce(me, new.created_by);
    if me is not null and me <> list_owner then
      new.urgent := false;
      new.task_id := null;
      new.finished_at := null;
    end if;
    return new;
  end if;

  new.owner_id := old.owner_id;
  new.created_by := old.created_by;
  if new.list_id is distinct from old.list_id then
    -- Spostare tra la Spesa e una sottolista: solo chi possiede entrambe.
    if list_owner <> old.owner_id or (me is not null and me <> old.owner_id) then
      raise exception 'only the owner can move an item' using errcode = '42501';
    end if;
  end if;
  if me is not null and me <> old.owner_id and (
    new.urgent is distinct from old.urgent
    or new.task_id is distinct from old.task_id
    or new.finished_at is distinct from old.finished_at
  ) then
    raise exception 'only the owner can change this' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger shopping_items_bind_list
  before insert or update on public.shopping_items
  for each row execute function public.shopping_items_bind_list();

-- Il catalogo appreso impara per chi aggiunge o spunta, anche in una lista di altri.
create or replace function public.shopping_items_learn()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  norm text := public.normalize_product_name(new.name);
  learner uuid := coalesce(auth.uid(), new.owner_id);
  bought int := 0;
begin
  if norm = '' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.department is null then
      new.department := (
        select m.department from public.product_memory m
        where m.owner_id = learner and m.name_normalized = norm
      );
    end if;
    if new.checked then
      bought := 1;
    end if;
  else
    if new.checked and not old.checked then
      bought := 1;
    elsif old.checked and not new.checked then
      bought := -1;
    end if;
    if bought = 0 and new.name = old.name and new.department is not distinct from old.department then
      return new;
    end if;
  end if;

  insert into public.product_memory as m (owner_id, name_normalized, display_name, department, use_count, last_used_at)
  values (
    learner, norm, btrim(new.name), new.department,
    greatest(bought, 0),
    case when bought = 1 then coalesce(new.checked_at, now()) end
  )
  on conflict (owner_id, name_normalized) do update set
    display_name = excluded.display_name,
    department = excluded.department,
    use_count = greatest(m.use_count + bought, 0),
    last_used_at = case when bought = 1 then excluded.last_used_at else m.last_used_at end;

  return new;
end;
$$;

-- ---------------------------------------------------------------
-- Condividere una sottolista, e cambiare «Può modificare» / sola vista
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
  elsif p_type = 'list' then
    if not exists (select 1 from public.lists l where l.id = p_id and l.owner_id = me and l.parent_id is not null) then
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

create or replace function public.set_share_role(p_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_role not in ('view', 'edit') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  update public.shares set role = p_role
  where id = p_id and owner_id = auth.uid() and target_type = 'list' and status <> 'revoked';
  if not found then
    raise exception 'not found' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.set_share_role(uuid, text) from public, anon;
grant execute on function public.set_share_role(uuid, text) to authenticated;

-- ---------------------------------------------------------------
-- my_shares(): anche le sottoliste, con il loro nome
-- ---------------------------------------------------------------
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
    coalesce(e.title, t.title, l.name),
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
  left join public.lists l
    on s.target_type = 'list' and l.id = s.target_id and l.parent_id is not null
  left join public.profiles p on p.owner_id = o.other_id
  where (s.owner_id = (select auth.uid()) or s.recipient_id = (select auth.uid()))
    and (e.id is not null or t.id is not null or l.id is not null)
    and (
      (s.owner_id = (select auth.uid()) and s.status in ('pending', 'accepted', 'declined', 'left'))
      or (s.recipient_id = (select auth.uid()) and s.status in ('pending', 'accepted'))
      or (s.acted_by = (select auth.uid()) and s.acted_at > now() - interval '1 hour')
    );
$$;

-- ---------------------------------------------------------------
-- Pulizia: una sottolista eliminata porta via le sue condivisioni
-- ---------------------------------------------------------------
create or replace function public.delete_list_shares()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shares where target_type = 'list' and target_id = old.id;
  return old;
end;
$$;

create trigger lists_delete_shares
  after delete on public.lists
  for each row execute function public.delete_list_shares();

revoke execute on function public.delete_list_shares() from public, anon, authenticated;
revoke execute on function public.lists_check_parent() from public, anon, authenticated;
revoke execute on function public.shopping_items_bind_list() from public, anon, authenticated;
