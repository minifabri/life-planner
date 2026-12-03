-- Incremento 46 — Film (D78). Vedi docs/technical-design.md, sezione 13.
--
-- Liste di film da vedere e visti, in Liste › Film. Ogni account ha una lista principale «Film», privata; dentro si
-- creano liste con un nome («Serata con Cleo»), come le sottoliste della Spesa: sono righe di `lists` con `kind = 'movies'`
-- e `parent_id` = la lista Film principale, e si condividono allo stesso modo (`share_item`, `shared_ids('list')`).
-- I film sono righe di `movies`, di chi possiede la lista (`owner_id`) anche quando li aggiunge un amico (`created_by`).
-- Chi riceve con «Può modificare» aggiunge, segna come visto e toglie; non sposta un film in altre liste e non lo
-- collega a un evento. «Visto» è unico per film (D78): `watched_by` dice chi l'ha segnato.
--
-- Il token di TMDB sta in Vault (segreto `tmdb`) e lo legge solo la Edge Function `tmdb` (service role).

-- ---------------------------------------------------------------
-- Liste di tipo «movies»
-- ---------------------------------------------------------------
alter table public.lists drop constraint lists_kind_check;
alter table public.lists add constraint lists_kind_check check (kind in ('shopping', 'wishlist', 'movies'));

alter table public.lists drop constraint lists_parent_is_shopping;
alter table public.lists add constraint lists_parent_kind check (parent_id is null or kind in ('shopping', 'movies'));

-- Una sottolista sta dentro la lista principale dello stesso tipo, mai dentro un'altra sottolista o la lista di altri.
create or replace function public.lists_check_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is not null and not exists (
    select 1 from public.lists p
    where p.id = new.parent_id and p.owner_id = new.owner_id and p.kind = new.kind and p.parent_id is null
  ) then
    raise exception 'a sublist belongs to your own main list' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- La lista Film principale: agli account esistenti e, da ora, a quelli nuovi.
insert into public.lists (owner_id, kind, name)
select u.id, 'movies', 'Film'
from auth.users u
where not exists (select 1 from public.lists l where l.owner_id = u.id and l.kind = 'movies' and l.parent_id is null);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (owner_id, display_name)
  values (new.id, null);

  insert into public.lists (owner_id, kind, name)
  values (new.id, 'shopping', 'Spesa'), (new.id, 'wishlist', 'Wishlist'), (new.id, 'movies', 'Film');

  insert into public.log_categories (owner_id, name, color, is_sensitive, keywords, sort_order)
  values
    (new.id, 'Salute', '#82A8EC', true, array['salute', 'medico', 'visita', 'farmaco', 'terapia'], 1),
    (new.id, 'Cura personale', '#79C7B5', false, array['parrucchiere', 'capelli', 'unghie', 'estetista'], 2),
    (new.id, 'Personale', '#A3A9B8', false, array[]::text[], 3);

  insert into public.areas (owner_id, name, color_dark, color_light, sort_order)
  values
    (new.id, 'Lavoro', '#82A8EC', '#3F6FC4', 1),
    (new.id, 'Casa', '#A3A9B8', '#6F7687', 2),
    (new.id, 'Salute e benessere', '#79C7B5', '#2E8C76', 3),
    (new.id, 'Tempo libero', '#B9A4FF', '#6B4FD8', 4),
    (new.id, 'Persone', '#E7A2C6', '#B8508A', 5);

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------
-- I film
-- ---------------------------------------------------------------
create table public.movies (
  id uuid primary key default gen_random_uuid(),
  -- Di chi possiede la lista, anche quando lo aggiunge un amico.
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  list_id uuid not null references public.lists (id) on delete cascade,
  -- Chi l'ha aggiunto e chi l'ha segnato come visto: in una lista condivisa può essere un amico.
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  watched_by uuid references auth.users (id) on delete set null,
  -- Senza `tmdb_id` il film è stato scritto a mano.
  tmdb_id integer,
  title text not null check (char_length(title) between 1 and 200),
  original_title text check (char_length(original_title) <= 200),
  year smallint check (year between 1870 and 2200),
  poster_path text check (poster_path ~ '^/[A-Za-z0-9._-]+$'),
  overview text check (char_length(overview) <= 3000),
  runtime_min smallint check (runtime_min between 1 and 1000),
  genres text[] not null default '{}',
  status text not null default 'to_watch' check (status in ('to_watch', 'watched')),
  watched_at date,
  -- La «Serata film» in calendario, se c'è.
  event_id uuid references public.events (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'watched') = (watched_at is not null))
);

create unique index movies_list_tmdb_key on public.movies (list_id, tmdb_id) where tmdb_id is not null;
create index movies_list_idx on public.movies (list_id);
create index movies_owner_idx on public.movies (owner_id);
create index movies_created_by_idx on public.movies (created_by);
create index movies_watched_by_idx on public.movies (watched_by);
create index movies_event_idx on public.movies (event_id) where event_id is not null;

create trigger movies_set_updated_at before update on public.movies
  for each row execute function public.set_updated_at();

alter table public.movies enable row level security;

create policy movies_select_own_or_shared on public.movies
  for select to authenticated
  using (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list')));

create policy movies_insert_own_or_shared on public.movies
  for insert to authenticated
  with check (
    list_id in (select l.id from public.lists l where l.owner_id = (select auth.uid()) and l.kind = 'movies')
    or list_id in (select public.shared_ids('list', 'edit'))
  );

create policy movies_update_own_or_shared on public.movies
  for update to authenticated
  using (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list', 'edit')))
  with check (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list', 'edit')));

create policy movies_delete_own_or_shared on public.movies
  for delete to authenticated
  using (owner_id = (select auth.uid()) or list_id in (select public.shared_ids('list', 'edit')));

-- I film appartengono a chi possiede la lista; chi riceve tocca solo lo stato «visto» e può togliere un film.
create or replace function public.movies_bind_list()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  list_owner uuid;
  list_kind text;
begin
  select l.owner_id, l.kind into list_owner, list_kind from public.lists l where l.id = new.list_id;
  if list_owner is null or list_kind <> 'movies' then
    raise exception 'movie list not found' using errcode = '23503';
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := list_owner;
    new.created_by := coalesce(me, new.created_by);
    if me is not null and me <> list_owner then
      new.event_id := null;
    end if;
    if new.status = 'watched' then
      new.watched_by := coalesce(me, new.watched_by);
      new.watched_at := coalesce(new.watched_at, current_date);
    else
      new.watched_by := null;
      new.watched_at := null;
    end if;
    return new;
  end if;

  new.owner_id := old.owner_id;
  new.created_by := old.created_by;
  if new.list_id is distinct from old.list_id and (list_owner <> old.owner_id or (me is not null and me <> old.owner_id)) then
    raise exception 'only the owner can move a movie' using errcode = '42501';
  end if;
  if me is not null and me <> old.owner_id and new.event_id is distinct from old.event_id then
    raise exception 'only the owner can change this' using errcode = '42501';
  end if;
  -- «Visto» lo segna chi lo fa; tornando a «da vedere» si toglie tutto.
  if new.status = 'watched' then
    if old.status <> 'watched' then
      new.watched_by := coalesce(me, new.watched_by);
    else
      new.watched_by := old.watched_by;
    end if;
    new.watched_at := coalesce(new.watched_at, old.watched_at, current_date);
  else
    new.watched_by := null;
    new.watched_at := null;
  end if;
  return new;
end;
$$;

create trigger movies_bind_list
  before insert or update on public.movies
  for each row execute function public.movies_bind_list();

revoke execute on function public.movies_bind_list() from public, anon, authenticated;
revoke execute on function public.lists_check_parent() from public, anon, authenticated;

alter publication supabase_realtime add table public.movies;


-- ---------------------------------------------------------------
-- my_shares(): anche il tipo della lista (Spesa o Film), per dire «nella tua Spesa» / «nei tuoi Film»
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
  acted_at timestamptz,
  list_kind text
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
    case when s.acted_by = (select auth.uid()) then s.acted_at end,
    l.kind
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

revoke execute on function public.my_shares() from public, anon;
grant execute on function public.my_shares() to authenticated;

-- ---------------------------------------------------------------
-- Il token di TMDB, in Vault: lo legge solo la Edge Function `tmdb`
-- ---------------------------------------------------------------
create or replace function public.tmdb_get_token()
returns text
language sql
security definer
set search_path = ''
as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'tmdb';
$$;

revoke execute on function public.tmdb_get_token() from public, anon, authenticated;
grant execute on function public.tmdb_get_token() to service_role;
