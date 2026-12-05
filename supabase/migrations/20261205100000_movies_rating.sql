-- Voto ai film visti, da 1 a 10. Vedi docs/technical-design.md, sezione 13.
--
-- Il voto è unico per film, come «visto» (D78): lo dà chi possiede la lista o chi la riceve con «Può modificare».
-- Esiste solo per un film visto: rimettendolo tra i da vedere il voto si toglie.

alter table public.movies
  add column rating smallint check (rating between 1 and 10),
  add constraint movies_rating_needs_watched check (rating is null or status = 'watched');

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
      new.cinema := false;
      new.cinema_until := null;
      new.cinema_estimate := false;
    end if;
    if new.status = 'watched' then
      new.watched_by := coalesce(me, new.watched_by);
      new.watched_at := coalesce(new.watched_at, current_date);
    else
      new.watched_by := null;
      new.watched_at := null;
      new.rating := null;
    end if;
    return new;
  end if;

  new.owner_id := old.owner_id;
  new.created_by := old.created_by;
  if new.list_id is distinct from old.list_id and (list_owner <> old.owner_id or (me is not null and me <> old.owner_id)) then
    raise exception 'only the owner can move a movie' using errcode = '42501';
  end if;
  if me is not null and me <> old.owner_id and (
    new.event_id is distinct from old.event_id
    or new.cinema is distinct from old.cinema
    or new.cinema_until is distinct from old.cinema_until
    or new.cinema_estimate is distinct from old.cinema_estimate
    or new.release_date is distinct from old.release_date
  ) then
    raise exception 'only the owner can change this' using errcode = '42501';
  end if;
  -- «Visto» lo segna chi lo fa; tornando a «da vedere» si toglie tutto, voto compreso.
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
    new.rating := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.movies_bind_list() from public, anon, authenticated;
