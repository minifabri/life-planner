-- Verifica della condivisione degli eventi (D77, incremento 43): funzioni di `shares` e RLS di eventi ed eccezioni.
-- Crea utenti fittizi dentro una transazione e fa rollback alla fine: non lascia tracce.
-- Ogni riga del risultato è "test | atteso | ottenuto"; tutte devono coincidere.
begin;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('11111111-1111-1111-1111-111111111111', 'cond-a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('22222222-2222-2222-2222-222222222222', 'cond-b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('44444444-4444-4444-4444-444444444444', 'cond-c@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
update public.profiles set display_name = 'Ada' where owner_id = '11111111-1111-1111-1111-111111111111';

-- A e B sono amici; C no.
insert into public.connections (requester_id, requester_email, addressee_id, addressee_email, status, responded_at)
values ('11111111-1111-1111-1111-111111111111', 'cond-a@test.local', '22222222-2222-2222-2222-222222222222', 'cond-b@test.local', 'accepted', now());

-- Eventi di A: uno normale (serie, con un'eccezione), uno riservato. Un'area di B.
insert into public.events (id, owner_id, title, start_at, end_at, rrule, attention)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Teatro', now() + interval '1 day', now() + interval '1 day 2 hours', 'FREQ=WEEKLY', 'medium');
insert into public.event_exceptions (owner_id, event_id, original_start, cancelled)
values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', now() + interval '8 days', true);
insert into public.events (id, owner_id, title, start_at, is_private)
values ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Visita', now() + interval '2 days', true);
insert into public.areas (id, owner_id, name, color_dark, color_light, sort_order)
values ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'Svago', '#888888', '#888888', 99),
       ('bbbbbbbb-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Lavoro', '#888888', '#888888', 99);

create temp table r (n serial, test text, expected text, result text);
grant all on r to public;
grant usage on sequence r_n_seq to public;

set local role authenticated;

-- A condivide.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A condivide con B', 'sent', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide di nuovo: già in attesa', 'sent', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide con C, non amico', 'not_friend', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444'));
insert into r (test, expected, result) values ('A condivide un evento riservato', 'not_allowed', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide un''attività (non ancora)', 'not_allowed', public.share_item('task', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));
do $$ begin
  insert into public.shares (owner_id, recipient_id, target_type, target_id)
  values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', 'event', 'aaaaaaaa-0000-0000-0000-000000000002');
  insert into r (test, expected, result) values ('A scrive la tabella', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('A scrive la tabella', 'bloccato', 'bloccato');
end $$;

-- B prima del Sì: vede la richiesta con il titolo, non l'evento.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B vede la richiesta', 'incoming|pending|Teatro|Ada', (select string_agg(direction || '|' || status || '|' || title || '|' || name, ',') from public.my_shares()));
insert into r (test, expected, result) values ('B prima del Sì non legge l''evento', '0', (select count(*)::text from public.events));
insert into r (test, expected, result) values ('B condivide un evento di A', 'not_allowed', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111'));

-- B accetta: legge evento ed eccezioni, non li modifica.
insert into r (test, expected, result) values ('B accetta', 'accepted', public.respond_share((select id from public.my_shares()), 'accept'));
insert into r (test, expected, result) values ('B legge l''evento', 'Teatro', (select string_agg(title, ',') from public.events));
insert into r (test, expected, result) values ('B legge l''eccezione', '1', (select count(*)::text from public.event_exceptions));
update public.events set title = 'Cambiato' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into r (test, expected, result) values ('B non modifica l''evento', 'Teatro', (select title from public.events where id = 'aaaaaaaa-0000-0000-0000-000000000001'));
delete from public.events where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into r (test, expected, result) values ('B non elimina l''evento', '1', (select count(*)::text from public.events));
do $$ begin
  insert into public.event_exceptions (owner_id, event_id, original_start, cancelled)
  values ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-0000-0000-0000-000000000001', now() + interval '15 days', true);
  insert into r (test, expected, result) values ('B aggiunge un''eccezione', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B aggiunge un''eccezione', 'bloccato', 'bloccato');
end $$;

-- B sceglie la sua area e attenzione; un'area di A no.
select public.set_share_prefs((select id from public.my_shares()), 'bbbbbbbb-0000-0000-0000-000000000001', 'high');
insert into r (test, expected, result) values ('B sceglie area e attenzione', 'bbbbbbbb-0000-0000-0000-000000000001|high', (select recipient_area_id || '|' || recipient_attention from public.my_shares()));
do $$ begin
  perform public.set_share_prefs((select id from public.my_shares()), 'bbbbbbbb-0000-0000-0000-000000000002', 'low');
  insert into r (test, expected, result) values ('B usa un''area di A', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B usa un''area di A', 'bloccato', 'bloccato');
end $$;

-- C non vede nulla.
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
insert into r (test, expected, result) values ('C non legge l''evento', '0', (select count(*)::text from public.events));
insert into r (test, expected, result) values ('C non vede condivisioni', '0', (select count(*)::text from public.my_shares()));

-- A: le scelte di B non le vede; la condivisione risulta accettata.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A vede accettata, senza le scelte di B', 'outgoing|accepted||', (select direction || '|' || status || '|' || coalesce(recipient_area_id::text, '') || '|' || coalesce(recipient_attention, '') from public.my_shares()));

-- L'evento diventa riservato: B non lo vede più.
update public.events set is_private = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Riservato: B non lo legge', '0', (select count(*)::text from public.events));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
update public.events set is_private = false where id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- B esce, poi annulla; poi esce davvero: A non può richiedere.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B esce', 'left', public.respond_share((select id from public.my_shares()), 'leave'));
insert into r (test, expected, result) values ('Uscita: B non lo legge', '0', (select count(*)::text from public.events));
insert into r (test, expected, result) values ('B annulla l''uscita', 'accepted', public.respond_share((select id from public.my_shares()), 'undo'));
insert into r (test, expected, result) values ('B esce di nuovo', 'left', public.respond_share((select id from public.my_shares()), 'leave'));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A ricondivide: non riparte', 'sent', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A smette di condividere', 'revoked', public.respond_share((select id from public.my_shares()), 'revoke'));
insert into r (test, expected, result) values ('A ricondivide dopo aver smesso', 'sent', public.share_item('event', 'aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222'));

-- B rifiuta: per A resta in attesa.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B rifiuta', 'declined', public.respond_share((select id from public.my_shares() where status = 'pending'), 'decline'));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Per A resta in attesa', 'pending', (select status from public.my_shares()));
insert into r (test, expected, result) values ('A non legge la riga rifiutata', '0', (select count(*)::text from public.shares));

-- Di nuovo accettata, poi l'amicizia finisce.
reset role;
update public.shares set status = 'accepted';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A toglie B dagli amici', 'removed', public.respond_connection((select id from public.connections limit 1), 'remove'));
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Amicizia tolta: B non lo legge', '0', (select count(*)::text from public.events));
insert into r (test, expected, result) values ('Amicizia tolta: B non vede la condivisione', '0', (select count(*)::text from public.my_shares()));
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into r (test, expected, result) values ('A annulla: torna l''amicizia', 'accepted', public.respond_connection((select id from public.my_connections() limit 1), 'undo'));
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Amicizia tornata: B lo legge', '1', (select count(*)::text from public.events));

-- Amicizia cancellata (A la toglie e poi richiede): la condivisione si chiude e non ricompare.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select public.respond_connection((select id from public.my_connections() limit 1), 'remove');
select public.request_connection('cond-b@test.local');
reset role;
insert into r (test, expected, result) values ('Amicizia cancellata: condivisione chiusa', 'revoked', (select status from public.shares));

-- Un evento eliminato davvero porta via le sue condivisioni.
delete from public.events where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into r (test, expected, result) values ('Evento eliminato: nessuna condivisione', '0', (select count(*)::text from public.shares));

select test, expected, result, case when expected = result then 'ok' else 'DIVERSO' end as esito from r order by n;
rollback;
