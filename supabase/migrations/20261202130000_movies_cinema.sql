-- Incremento 47 — Film al cinema (D79). Vedi docs/technical-design.md, sezione 13.
--
-- Un film «da vedere» si può segnare «Al cinema», con una scadenza («entro quando vederlo»). La scadenza è una stima
-- (uscita in sala + 5 settimane, `cinema_estimate`) finché la persona non la cambia: TMDB non conosce la fine della
-- programmazione nei cinema italiani. `release_date` è l'uscita in sala da TMDB. Chi riceve una lista condivisa non
-- tocca questi campi: restano di chi possiede la lista, e gli avvisi arrivano solo a lui.

alter table public.movies
  add column cinema boolean not null default false,
  add column cinema_until date,
  add column cinema_estimate boolean not null default false,
  add column release_date date,
  add constraint movies_cinema_fields check (cinema or (cinema_until is null and not cinema_estimate)),
  add constraint movies_cinema_estimate_needs_date check (not cinema_estimate or cinema_until is not null);

-- Per gli avvisi: i film «Al cinema» ancora da vedere.
create index movies_cinema_idx on public.movies (owner_id) where cinema and status = 'to_watch';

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

revoke execute on function public.movies_bind_list() from public, anon, authenticated;
