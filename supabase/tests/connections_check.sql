-- Verifica degli Amici (D77, incremento 42): funzioni e RLS di `connections`.
-- (Gli id 3333… sono già usati da un account di prova del 9 ottobre: qui si usa 4444….)
-- Crea utenti fittizi dentro una transazione e fa rollback alla fine: non lascia tracce.
-- Ogni riga del risultato è "test | atteso | ottenuto"; tutte devono coincidere.
begin;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('11111111-1111-1111-1111-111111111111', 'amici-a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('22222222-2222-2222-2222-222222222222', 'amici-b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
update public.profiles set display_name = 'Bea' where owner_id = '22222222-2222-2222-2222-222222222222';

create temp table r (n serial, test text, expected text, result text);
grant all on r to public;
grant usage on sequence r_n_seq to public;

set local role authenticated;

-- A chiede a B, a un'email senza account e a sé.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A chiede a B', 'sent', public.request_connection(' Amici-B@test.local '));
insert into r (test, expected, result) values ('A chiede a un''email senza account', 'sent', public.request_connection('amici-c@test.local'));
insert into r (test, expected, result) values ('A chiede a sé', 'self', public.request_connection('amici-a@test.local'));
insert into r (test, expected, result) values ('Email non valida', 'invalid', public.request_connection('amici@'));
insert into r (test, expected, result) values ('A: inviate senza id né nome',
  'outgoing,outgoing|0|0', (select string_agg(kind, ',') || '|' || count(other_id) || '|' || count(name) from public.my_connections()));
insert into r (test, expected, result) values ('A non legge la tabella delle richieste inviate', '0', (select count(*)::text from public.connections));
do $$ begin
  insert into public.connections (requester_id, requester_email, addressee_id, addressee_email)
  values ('11111111-1111-1111-1111-111111111111', 'x', '22222222-2222-2222-2222-222222222222', 'y');
  insert into r (test, expected, result) values ('A scrive la tabella', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('A scrive la tabella', 'bloccato', 'bloccato');
end $$;
do $$ begin
  perform public.respond_connection((select id from public.my_connections() where email = 'amici-b@test.local'), 'accept');
  insert into r (test, expected, result) values ('A accetta la propria richiesta', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('A accetta la propria richiesta', 'bloccato', 'bloccato');
end $$;

-- B la riceve, accetta, annulla, rifiuta.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B vede la richiesta di A', 'incoming|amici-a@test.local', (select string_agg(kind || '|' || email, ',') from public.my_connections()));
insert into r (test, expected, result) values ('B accetta', 'accepted', public.respond_connection((select id from public.my_connections()), 'accept'));
insert into r (test, expected, result) values ('B annulla', 'pending', public.respond_connection((select id from public.my_connections()), 'undo'));
insert into r (test, expected, result) values ('B rifiuta', 'declined', public.respond_connection((select id from public.my_connections()), 'decline'));

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Per A resta in attesa', 'outgoing', (select kind from public.my_connections() where email = 'amici-b@test.local'));
insert into r (test, expected, result) values ('A richiede: non riparte', 'sent', public.request_connection('amici-b@test.local'));

-- B ci ripensa e chiede lui: la vecchia riga si sostituisce; A chiedendo a sua volta accetta.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B chiede ad A', 'sent', public.request_connection('amici-a@test.local'));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A chiede a B: diventano amici', 'friends', public.request_connection('amici-b@test.local'));
insert into r (test, expected, result) values ('A vede B tra gli amici, con il nome', 'friend|Bea', (select kind || '|' || name from public.my_connections() where email = 'amici-b@test.local'));
insert into r (test, expected, result) values ('A legge la riga dell''amicizia', '1', (select count(*)::text from public.connections));

-- A toglie B, poi annulla.
insert into r (test, expected, result) values ('A toglie B', 'removed', public.respond_connection((select id from public.my_connections() where email = 'amici-b@test.local'), 'remove'));
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B non vede più A', '0', (select count(*)::text from public.my_connections()));
do $$ begin
  perform public.respond_connection((select id from public.connections limit 1), 'undo');
  insert into r (test, expected, result) values ('B annulla al posto di A', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B annulla al posto di A', 'bloccato', 'bloccato');
end $$;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A annulla', 'accepted', public.respond_connection((select id from public.my_connections() where email = 'amici-b@test.local'), 'undo'));

-- B blocca A: A non può più chiedere (ma per A risulta «inviata»), B deve sbloccare.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B blocca A', 'blocked', public.respond_connection((select id from public.my_connections()), 'block'));
insert into r (test, expected, result) values ('B chiede ad A dopo averlo bloccato', 'blocked', public.request_connection('amici-a@test.local'));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A chiede a chi l''ha bloccato', 'sent', public.request_connection('amici-b@test.local'));
insert into r (test, expected, result) values ('A non vede più B', '0', (select count(*)::text from public.my_connections() where email = 'amici-b@test.local'));
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B sblocca', 'gone', public.respond_connection((select id from public.my_connections()), 'unblock'));

-- Nasce l'account dell'email invitata: la richiesta di A si collega.
reset role;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('44444444-4444-4444-4444-444444444444', 'amici-c@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
insert into r (test, expected, result) values ('C trova la richiesta di A', 'incoming|amici-a@test.local', (select string_agg(kind || '|' || email, ',') from public.my_connections()));

reset role;
select test, expected, result, case when expected = result then 'ok' else 'DIVERSO' end as esito from r order by n;
rollback;
