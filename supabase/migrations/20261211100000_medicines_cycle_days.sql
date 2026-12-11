-- Cicli delle medicine anche in giorni (es. 15 giorni sì, 15 no), non solo in settimane.
-- `cycle_unit` dice come leggere `cycle_on` e `cycle_off`; le righe esistenti restano in settimane.
alter table public.medicines
  add column cycle_unit text not null default 'week' check (cycle_unit in ('day', 'week'));

-- Un anno al massimo per parte: 365 giorni o 52 settimane.
alter table public.medicines drop constraint medicines_cycle_on_check;
alter table public.medicines drop constraint medicines_cycle_off_check;
alter table public.medicines
  add constraint medicines_cycle_on_check check (cycle_on between 1 and case when cycle_unit = 'day' then 365 else 52 end),
  add constraint medicines_cycle_off_check check (cycle_off between 1 and case when cycle_unit = 'day' then 365 else 52 end);
