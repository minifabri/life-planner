-- Verifica dei Film (D78, incremento 46): lista principale, liste con un nome condivise, RLS e trigger di `movies`.
-- Crea utenti fittizi dentro una transazione e fa rollback alla fine: non lascia tracce.
-- Ogni riga del risultato è "test | atteso | ottenuto"; tutte devono coincidere.
begin;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('11111111-1111-1111-1111-111111111111', 'mov-a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('22222222-2222-2222-2222-222222222222', 'mov-b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('55555555-5555-5555-5555-555555555555', 'mov-c@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
insert into public.connections (requester_id, requester_email, addressee_id, addressee_email, status, responded_at)
values ('11111111-1111-1111-1111-111111111111', 'mov-a@test.local', '22222222-2222-2222-2222-222222222222', 'mov-b@test.local', 'accepted', now());

create temp table r (n serial, test text, expected text, result text);
grant all on r to public;
grant usage on sequence r_n_seq to public;
create temp table ids (k text primary key, v uuid);
grant all on ids to public;

-- Ogni account nuovo ha la lista Film principale.
insert into r (test, expected, result) values ('Lista Film principale per ogni account nuovo', '3',
  (select count(*)::text from public.lists where kind = 'movies' and parent_id is null and owner_id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '55555555-5555-5555-5555-555555555555')));

set local role authenticated;

-- A: lista con un nome, due film (uno a mano, uno di TMDB), uno nella lista principale.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into ids values ('main', (select id from public.lists where kind = 'movies' and parent_id is null));
insert into public.lists (id, owner_id, kind, name, parent_id)
values ('eeeeeeee-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'movies', 'Serata con Cleo', (select v from ids where k = 'main'));
insert into public.movies (id, list_id, tmdb_id, title, year, poster_path, runtime_min, genres) values
 ('ffffffff-0000-0000-0000-0000000000a1', 'eeeeeeee-0000-0000-0000-0000000000a1', 438631, 'Dune', 2021, '/abc.jpg', 155, '{Fantascienza}'),
 ('ffffffff-0000-0000-0000-0000000000a2', 'eeeeeeee-0000-0000-0000-0000000000a1', null, 'Perfect Days', null, null, null, '{}'),
 ('ffffffff-0000-0000-0000-0000000000a3', (select v from ids where k = 'main'), null, 'Privato', null, null, null, '{}');
insert into r (test, expected, result) values ('A crea la lista e i film', '1|3', (select count(*) from public.lists where parent_id is not null) || '|' || (select count(*) from public.movies));

do $$ begin
  insert into public.lists (owner_id, kind, name, parent_id) values ('11111111-1111-1111-1111-111111111111', 'movies', 'Dentro', 'eeeeeeee-0000-0000-0000-0000000000a1');
  insert into r (test, expected, result) values ('Lista dentro una lista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Lista dentro una lista', 'bloccato', 'bloccato');
end $$;
do $$ begin
  insert into public.lists (owner_id, kind, name, parent_id) values ('11111111-1111-1111-1111-111111111111', 'movies', 'Sbagliata', (select id from public.lists where kind = 'shopping' and parent_id is null and owner_id = '11111111-1111-1111-1111-111111111111'));
  insert into r (test, expected, result) values ('Lista Film dentro la Spesa', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Lista Film dentro la Spesa', 'bloccato', 'bloccato');
end $$;
do $$ begin
  insert into public.movies (list_id, tmdb_id, title) values ('eeeeeeee-0000-0000-0000-0000000000a1', 438631, 'Dune di nuovo');
  insert into r (test, expected, result) values ('Stesso film di TMDB due volte nella lista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Stesso film di TMDB due volte nella lista', 'bloccato', 'bloccato');
end $$;
do $$ begin
  insert into public.movies (list_id, title, poster_path) values ('eeeeeeee-0000-0000-0000-0000000000a1', 'Locandina strana', 'https://evil.example/x.jpg');
  insert into r (test, expected, result) values ('Locandina che non viene da TMDB', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Locandina che non viene da TMDB', 'bloccato', 'bloccato');
end $$;
do $$ begin
  insert into public.movies (list_id, title) values ((select id from public.lists where kind = 'shopping' and parent_id is null and owner_id = '11111111-1111-1111-1111-111111111111'), 'Nella Spesa');
  insert into r (test, expected, result) values ('Film in una lista della Spesa', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Film in una lista della Spesa', 'bloccato', 'bloccato');
end $$;

insert into r (test, expected, result) values ('A non condivide la lista Film principale', 'not_allowed', public.share_item('list', (select v from ids where k = 'main'), '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide la lista, può modificare', 'sent', public.share_item('list', 'eeeeeeee-0000-0000-0000-0000000000a1', '22222222-2222-2222-2222-222222222222', 'edit'));
insert into r (test, expected, result) values ('A non condivide con chi non è amico', 'not_friend', public.share_item('list', 'eeeeeeee-0000-0000-0000-0000000000a1', '55555555-5555-5555-5555-555555555555'));

-- B: prima del Sì vede solo la richiesta, con il tipo di lista.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B vede la richiesta con nome e tipo', 'list|Serata con Cleo|edit|movies', (select target_type || '|' || title || '|' || role || '|' || list_kind from public.my_shares()));
insert into r (test, expected, result) values ('B prima del Sì non vede i film di A', '0', (select count(*)::text from public.movies where owner_id = '11111111-1111-1111-1111-111111111111'));
do $$ begin
  insert into public.movies (list_id, title) values ('eeeeeeee-0000-0000-0000-0000000000a1', 'Intruso');
  insert into r (test, expected, result) values ('B aggiunge prima del Sì', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B aggiunge prima del Sì', 'bloccato', 'bloccato');
end $$;

-- B accetta: vede i due film della lista, non quello della lista principale.
insert into r (test, expected, result) values ('B accetta', 'accepted', public.respond_share((select id from public.my_shares()), 'accept'));
insert into r (test, expected, result) values ('B vede i film della lista, non il privato', 'Dune,Perfect Days',
  (select string_agg(title, ',' order by title) from public.movies where owner_id = '11111111-1111-1111-1111-111111111111'));

-- B aggiunge un film e segna «Dune» come visto: i film restano di A, con chi li ha toccati.
insert into public.movies (id, list_id, title, event_id) values ('ffffffff-0000-0000-0000-0000000000b1', 'eeeeeeee-0000-0000-0000-0000000000a1', 'Il pranzo di Babette', null);
update public.movies set status = 'watched', watched_at = '2026-12-01' where id = 'ffffffff-0000-0000-0000-0000000000a1';
reset role;
insert into r (test, expected, result) values ('Film aggiunto da B: di A, creato da B',
  '11111111-1111-1111-1111-111111111111|22222222-2222-2222-2222-222222222222',
  (select owner_id || '|' || created_by from public.movies where id = 'ffffffff-0000-0000-0000-0000000000b1'));
insert into r (test, expected, result) values ('«Visto» da B: stato, giorno e chi', 'watched|2026-12-01|22222222-2222-2222-2222-222222222222',
  (select status || '|' || watched_at || '|' || watched_by from public.movies where id = 'ffffffff-0000-0000-0000-0000000000a1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

-- B torna indietro: «da vedere» toglie giorno e chi.
update public.movies set status = 'to_watch', watched_at = null where id = 'ffffffff-0000-0000-0000-0000000000a1';
reset role;
insert into r (test, expected, result) values ('Di nuovo da vedere: niente giorno né chi', 'to_watch|null|null',
  (select status || '|' || coalesce(watched_at::text, 'null') || '|' || coalesce(watched_by::text, 'null') from public.movies where id = 'ffffffff-0000-0000-0000-0000000000a1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

-- B non sposta un film nella sua lista, non lo collega a un evento, non cambia il proprietario.
do $$ begin
  update public.movies set list_id = (select id from public.lists where kind = 'movies' and parent_id is null and owner_id = '22222222-2222-2222-2222-222222222222') where id = 'ffffffff-0000-0000-0000-0000000000a2';
  insert into r (test, expected, result) values ('B sposta un film nella sua lista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B sposta un film nella sua lista', 'bloccato', 'bloccato');
end $$;
update public.movies set owner_id = '22222222-2222-2222-2222-222222222222' where id = 'ffffffff-0000-0000-0000-0000000000a2';
reset role;
insert into r (test, expected, result) values ('B non cambia il proprietario', '11111111-1111-1111-1111-111111111111', (select owner_id::text from public.movies where id = 'ffffffff-0000-0000-0000-0000000000a2'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

-- B toglie un film; la lista principale di A resta invisibile a C (non amico) e a B.
delete from public.movies where id = 'ffffffff-0000-0000-0000-0000000000b1';
select set_config('request.jwt.claims', '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}', true);
insert into r (test, expected, result) values ('C (non amico) non vede nulla', '0|0', (select count(*) from public.movies where owner_id = '11111111-1111-1111-1111-111111111111') || '|' || (select count(*) from public.lists where owner_id = '11111111-1111-1111-1111-111111111111'));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A: il film tolto da B non c''è più', '0', (select count(*)::text from public.movies where id = 'ffffffff-0000-0000-0000-0000000000b1'));

-- A passa la lista in sola vista: B non scrive più.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select public.set_share_role((select id from public.shares limit 1), 'view');
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
do $$ begin
  insert into public.movies (list_id, title) values ('eeeeeeee-0000-0000-0000-0000000000a1', 'Sola vista');
  insert into r (test, expected, result) values ('B aggiunge in sola vista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B aggiunge in sola vista', 'bloccato', 'bloccato');
end $$;
update public.movies set status = 'watched', watched_at = '2026-12-02' where id = 'ffffffff-0000-0000-0000-0000000000a2';
reset role;
insert into r (test, expected, result) values ('B segna come visto in sola vista', 'to_watch', (select status from public.movies where id = 'ffffffff-0000-0000-0000-0000000000a2'));
set local role authenticated;

-- B esce: non vede più nulla.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select public.respond_share((select id from public.my_shares() limit 1), 'leave');
insert into r (test, expected, result) values ('Uscita: B non vede la lista né i film', '0|0',
  (select count(*) from public.lists where owner_id = '11111111-1111-1111-1111-111111111111') || '|' || (select count(*) from public.movies where owner_id = '11111111-1111-1111-1111-111111111111'));

-- A elimina la lista: via i film e le condivisioni.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
delete from public.lists where id = 'eeeeeeee-0000-0000-0000-0000000000a1';
reset role;
insert into r (test, expected, result) values ('Lista eliminata: film e condivisioni', '0|0',
  (select count(*) from public.movies where list_id = 'eeeeeeee-0000-0000-0000-0000000000a1') || '|' || (select count(*) from public.shares where target_id = 'eeeeeeee-0000-0000-0000-0000000000a1'));

-- Il token di TMDB non si legge da chi ha un account.
set local role authenticated;
do $$ begin
  perform public.tmdb_get_token();
  insert into r (test, expected, result) values ('tmdb_get_token da un utente', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('tmdb_get_token da un utente', 'bloccato', 'bloccato');
end $$;
reset role;

select test, expected, result, case when expected = result then 'ok' else 'DIVERSO' end as esito from r order by n;
rollback;
