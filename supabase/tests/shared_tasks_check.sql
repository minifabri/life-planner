-- Verifica delle attività condivise (D77, incremento 44): RLS di `tasks`, trigger sulle colonne, `completed_by`.
-- Crea utenti fittizi dentro una transazione e fa rollback alla fine: non lascia tracce.
-- Ogni riga del risultato è "test | atteso | ottenuto"; tutte devono coincidere.
-- (Gli id 3333… sono già usati da un account di prova del 9 ottobre: qui si usa 4444….)
begin;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('11111111-1111-1111-1111-111111111111', 'att-a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('22222222-2222-2222-2222-222222222222', 'att-b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('44444444-4444-4444-4444-444444444444', 'att-c@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
update public.profiles set display_name = 'Ada' where owner_id = '11111111-1111-1111-1111-111111111111';
insert into public.connections (requester_id, requester_email, addressee_id, addressee_email, status, responded_at)
values ('11111111-1111-1111-1111-111111111111', 'att-a@test.local', '22222222-2222-2222-2222-222222222222', 'att-b@test.local', 'accepted', now());

-- Attività di A: una a mano, una riservata, una di un pasto, una di una ricorrenza.
insert into public.recurrences (id, owner_id, kind, template, rrule)
select 'cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', kind, template, rrule
from (values ('fixed', '{"title":"x","attention":"low"}'::jsonb, 'FREQ=WEEKLY')) v(kind, template, rrule);
insert into public.tasks (id, owner_id, title, date, time, attention, source, is_private, recurrence_id) values
 ('dddddddd-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Regalo per Cleo', current_date + 1, '18:00', 'medium', 'manual', false, null),
 ('dddddddd-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Riservata', current_date + 1, null, 'low', 'manual', true, null),
 ('dddddddd-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Prepara il pranzo', current_date + 1, null, 'low', 'meal', false, null),
 ('dddddddd-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'Ogni settimana', current_date + 1, null, 'low', 'recurrence', false, 'cccccccc-0000-0000-0000-000000000001');

create temp table r (n serial, test text, expected text, result text);
grant all on r to public;
grant usage on sequence r_n_seq to public;

set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A condivide un''attività a mano', 'sent', public.share_item('task', 'dddddddd-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide una riservata', 'not_allowed', public.share_item('task', 'dddddddd-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide quella di un pasto', 'not_allowed', public.share_item('task', 'dddddddd-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide quella di una ricorrenza', 'not_allowed', public.share_item('task', 'dddddddd-0000-0000-0000-000000000004', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide con C, non amico', 'not_friend', public.share_item('task', 'dddddddd-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444'));

select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B vede la richiesta, con giorno e ora', 'task|Regalo per Cleo|18:00:00|Ada', (select target_type || '|' || title || '|' || task_time || '|' || name from public.my_shares()));
insert into r (test, expected, result) values ('B prima del Sì non legge l''attività', '0', (select count(*)::text from public.tasks));
update public.tasks set status = 'done' where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('B prima del Sì non la completa', 'open', (select status from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B accetta', 'accepted', public.respond_share((select id from public.my_shares()), 'accept'));
insert into r (test, expected, result) values ('B legge l''attività', 'Regalo per Cleo', (select string_agg(title, ',') from public.tasks));

-- B la completa: vale per tutti, con «Fatta da B».
update public.tasks set status = 'done', completed_at = now() where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('B la completa per tutti', 'done|22222222-2222-2222-2222-222222222222', (select status || '|' || completed_by from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
update public.tasks set status = 'open', completed_at = null where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('B la rimette da fare', 'open|-', (select status || '|' || coalesce(completed_by::text, '-') from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

-- B non cambia altro, né la elimina.
do $$ begin
  update public.tasks set title = 'Cambiato' where id = 'dddddddd-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B cambia il titolo', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B cambia il titolo', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.tasks set date = current_date + 5 where id = 'dddddddd-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B la sposta', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B la sposta', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.tasks set deleted_at = now() where id = 'dddddddd-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B la elimina (segnandola)', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B la elimina (segnandola)', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.tasks set status = 'dismissed' where id = 'dddddddd-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B la scarta', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B la scarta', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.tasks set owner_id = '22222222-2222-2222-2222-222222222222' where id = 'dddddddd-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B se la prende', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B se la prende', 'bloccato', 'bloccato');
end $$;
delete from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('B non la cancella', '1', (select count(*)::text from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;

-- C non vede né tocca nulla.
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
insert into r (test, expected, result) values ('C non legge le attività di A', '0', (select count(*)::text from public.tasks where owner_id = '11111111-1111-1111-1111-111111111111'));
update public.tasks set status = 'done' where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('C non la completa', 'open', (select status from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;

-- A la completa: completed_by è A; A cambia ancora tutto.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
update public.tasks set status = 'done', completed_at = now(), title = 'Regalo per Cleo (fatto)' where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('A la completa e la rinomina', 'done|11111111-1111-1111-1111-111111111111|Regalo per Cleo (fatto)',
  (select status || '|' || completed_by || '|' || title from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001'));
set local role authenticated;

-- B esce: non la vede più.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B esce', 'left', public.respond_share((select id from public.my_shares()), 'leave'));
insert into r (test, expected, result) values ('Uscita: B non la legge', '0', (select count(*)::text from public.tasks where owner_id = '11111111-1111-1111-1111-111111111111'));

-- Diventata riservata: non si vede più (dopo che B è rientrato).
select public.respond_share((select id from public.my_shares()), 'undo');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
update public.tasks set is_private = true where id = 'dddddddd-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Riservata: B non la legge', '0', (select count(*)::text from public.tasks where owner_id = '11111111-1111-1111-1111-111111111111'));

-- Eliminata davvero: le condivisioni se ne vanno.
reset role;
delete from public.tasks where id = 'dddddddd-0000-0000-0000-000000000001';
insert into r (test, expected, result) values ('Eliminata: nessuna condivisione', '0', (select count(*)::text from public.shares));

select test, expected, result, case when expected = result then 'ok' else 'DIVERSO' end as esito from r order by n;
rollback;
