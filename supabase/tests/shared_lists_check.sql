-- Verifica delle sottoliste della Spesa condivise (D77, incremento 45): RLS di `lists` e `shopping_items`, trigger.
-- Crea utenti fittizi dentro una transazione e fa rollback alla fine: non lascia tracce.
-- Ogni riga del risultato è "test | atteso | ottenuto"; tutte devono coincidere.
-- (Gli id 3333… sono già usati da un account di prova del 9 ottobre: qui si usa 4444….)
begin;
insert into auth.users (id, email, aud, role, instance_id, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
 ('11111111-1111-1111-1111-111111111111', 'lst-a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('22222222-2222-2222-2222-222222222222', 'lst-b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now()),
 ('44444444-4444-4444-4444-444444444444', 'lst-c@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', '{}', '{}', now(), now());
update public.profiles set display_name = 'Ada' where owner_id = '11111111-1111-1111-1111-111111111111';
insert into public.connections (requester_id, requester_email, addressee_id, addressee_email, status, responded_at)
values ('11111111-1111-1111-1111-111111111111', 'lst-a@test.local', '22222222-2222-2222-2222-222222222222', 'lst-b@test.local', 'accepted', now());

create temp table r (n serial, test text, expected text, result text);
grant all on r to public;
grant usage on sequence r_n_seq to public;
create temp table ids (k text primary key, v uuid);
grant all on ids to public;

set local role authenticated;

-- A crea una sottolista nella sua Spesa e ci mette un articolo; uno resta nella Spesa principale.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into ids values ('main', (select id from public.lists where kind = 'shopping' and parent_id is null));
insert into public.lists (id, owner_id, kind, name, parent_id)
values ('eeeeeeee-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'shopping', 'Cena di sabato', (select v from ids where k = 'main'));
insert into public.shopping_items (id, list_id, name) values
 ('ffffffff-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000001', 'Ceci'),
 ('ffffffff-0000-0000-0000-000000000002', (select v from ids where k = 'main'), 'Dentifricio');
insert into r (test, expected, result) values ('A crea la sottolista', '1', (select count(*)::text from public.lists where parent_id is not null));
do $$ begin
  insert into public.lists (owner_id, kind, name, parent_id) values ('11111111-1111-1111-1111-111111111111', 'shopping', 'Dentro', 'eeeeeeee-0000-0000-0000-000000000001');
  insert into r (test, expected, result) values ('Sottolista dentro una sottolista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Sottolista dentro una sottolista', 'bloccato', 'bloccato');
end $$;
insert into r (test, expected, result) values ('A non condivide la Spesa principale', 'not_allowed', public.share_item('list', (select v from ids where k = 'main'), '22222222-2222-2222-2222-222222222222'));
insert into r (test, expected, result) values ('A condivide la sottolista, può modificare', 'sent', public.share_item('list', 'eeeeeeee-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'edit'));

-- B: prima del Sì vede solo la richiesta.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into ids values ('b_main', (select id from public.lists where owner_id = '22222222-2222-2222-2222-222222222222' and kind = 'shopping'));
insert into r (test, expected, result) values ('B vede la richiesta con il nome', 'list|Cena di sabato|edit', (select target_type || '|' || title || '|' || role from public.my_shares()));
insert into r (test, expected, result) values ('B prima del Sì non vede gli articoli di A', '0', (select count(*)::text from public.shopping_items where owner_id = '11111111-1111-1111-1111-111111111111'));
do $$ begin
  insert into public.shopping_items (list_id, name) values ('eeeeeeee-0000-0000-0000-000000000001', 'Intruso');
  insert into r (test, expected, result) values ('B aggiunge prima del Sì', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B aggiunge prima del Sì', 'bloccato', 'bloccato');
end $$;

-- B accetta: vede la sottolista e i suoi articoli, non la Spesa principale di A.
insert into r (test, expected, result) values ('B accetta', 'accepted', public.respond_share((select id from public.my_shares()), 'accept'));
insert into r (test, expected, result) values ('B vede la sottolista', 'Cena di sabato', (select string_agg(name, ',') from public.lists where owner_id = '11111111-1111-1111-1111-111111111111'));
insert into r (test, expected, result) values ('B vede solo gli articoli della sottolista', 'Ceci', (select string_agg(name, ',') from public.shopping_items where owner_id = '11111111-1111-1111-1111-111111111111'));

-- B aggiunge e spunta: l'articolo resta di A, creato da B; il catalogo impara per B.
insert into public.shopping_items (id, list_id, name, urgent) values ('ffffffff-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-000000000001', 'Pane', true);
update public.shopping_items set checked = true, checked_at = now() where id = 'ffffffff-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('Aggiunto da B: di A, creato da B, non urgente',
  '11111111-1111-1111-1111-111111111111|22222222-2222-2222-2222-222222222222|false',
  (select owner_id || '|' || created_by || '|' || urgent from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000003'));
insert into r (test, expected, result) values ('B spunta: vale per A', 'true', (select checked::text from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000001'));
insert into r (test, expected, result) values ('Il catalogo impara per chi spunta', '1|0',
  (select coalesce((select use_count from public.product_memory where owner_id = '22222222-2222-2222-2222-222222222222' and name_normalized = public.normalize_product_name('Ceci')), 0)
   || '|' || coalesce((select use_count from public.product_memory where owner_id = '11111111-1111-1111-1111-111111111111' and name_normalized = public.normalize_product_name('Ceci')), 0)));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

-- B non sposta, non segna urgente, non tocca «In casa», non cancella davvero, non aggiunge alla Spesa di A.
do $$ begin
  update public.shopping_items set list_id = (select v from ids where k = 'b_main') where id = 'ffffffff-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B sposta un articolo nella sua lista', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B sposta un articolo nella sua lista', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.shopping_items set urgent = true where id = 'ffffffff-0000-0000-0000-000000000003';
  insert into r (test, expected, result) values ('B segna urgente', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B segna urgente', 'bloccato', 'bloccato');
end $$;
do $$ begin
  update public.shopping_items set finished_at = now() where id = 'ffffffff-0000-0000-0000-000000000001';
  insert into r (test, expected, result) values ('B segna finito', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B segna finito', 'bloccato', 'bloccato');
end $$;
delete from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000003';
do $$ begin
  insert into public.shopping_items (list_id, name) values ((select v from ids where k = 'main'), 'Intruso');
  insert into r (test, expected, result) values ('B aggiunge alla Spesa principale di A', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('B aggiunge alla Spesa principale di A', 'bloccato', 'bloccato');
end $$;
update public.shopping_items set name = 'Ceci secchi', quantity = '500 g', deleted_at = null where id = 'ffffffff-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('B non cancella davvero', '1', (select count(*)::text from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000003'));
insert into r (test, expected, result) values ('B rinomina e cambia la quantità', 'Ceci secchi|500 g', (select name || '|' || quantity from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000001'));
set local role authenticated;

-- Sola vista: B non scrive più.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select public.set_share_role((select id from public.my_shares()), 'view');
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('Sola vista: B legge ancora', '2', (select count(*)::text from public.shopping_items where owner_id = '11111111-1111-1111-1111-111111111111'));
update public.shopping_items set checked = false where id = 'ffffffff-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('Sola vista: B non spunta', 'true', (select checked::text from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000001'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
do $$ begin
  insert into public.shopping_items (list_id, name) values ('eeeeeeee-0000-0000-0000-000000000001', 'Altro');
  insert into r (test, expected, result) values ('Sola vista: B non aggiunge', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('Sola vista: B non aggiunge', 'bloccato', 'bloccato');
end $$;

-- A sposta un articolo dalla Spesa alla sottolista; non può spostarlo nella lista di B.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
update public.shopping_items set list_id = 'eeeeeeee-0000-0000-0000-000000000001' where id = 'ffffffff-0000-0000-0000-000000000002';
insert into r (test, expected, result) values ('A sposta dalla Spesa alla sottolista', 'eeeeeeee-0000-0000-0000-000000000001', (select list_id::text from public.shopping_items where id = 'ffffffff-0000-0000-0000-000000000002'));
do $$ begin
  update public.shopping_items set list_id = (select v from ids where k = 'b_main') where id = 'ffffffff-0000-0000-0000-000000000002';
  insert into r (test, expected, result) values ('A sposta nella lista di B', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('A sposta nella lista di B', 'bloccato', 'bloccato');
end $$;
do $$ begin
  insert into public.shopping_items (list_id, name) values ((select v from ids where k = 'b_main'), 'Intruso');
  insert into r (test, expected, result) values ('A aggiunge alla Spesa di B', 'bloccato', 'RIUSCITO');
exception when others then
  insert into r (test, expected, result) values ('A aggiunge alla Spesa di B', 'bloccato', 'bloccato');
end $$;

-- C non vede nulla.
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', true);
insert into r (test, expected, result) values ('C non vede liste né articoli di A', '0|0',
  (select count(*) from public.lists where owner_id = '11111111-1111-1111-1111-111111111111') || '|' || (select count(*) from public.shopping_items where owner_id = '11111111-1111-1111-1111-111111111111'));

-- B esce: non vede più nulla.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into r (test, expected, result) values ('B esce', 'left', public.respond_share((select id from public.my_shares()), 'leave'));
insert into r (test, expected, result) values ('Uscita: B non vede la lista', '0|0',
  (select count(*) from public.lists where owner_id = '11111111-1111-1111-1111-111111111111') || '|' || (select count(*) from public.shopping_items where owner_id = '11111111-1111-1111-1111-111111111111'));

-- A elimina la sottolista: via gli articoli e le condivisioni.
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
delete from public.lists where id = 'eeeeeeee-0000-0000-0000-000000000001';
reset role;
insert into r (test, expected, result) values ('Sottolista eliminata: articoli e condivisioni', '0|0',
  (select count(*) from public.shopping_items where list_id = 'eeeeeeee-0000-0000-0000-000000000001') || '|' || (select count(*) from public.shares));

select test, expected, result, case when expected = result then 'ok' else 'DIVERSO' end as esito from r order by n;
rollback;
