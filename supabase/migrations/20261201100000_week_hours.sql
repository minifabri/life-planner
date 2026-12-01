-- Finestra oraria della Settimana su desktop: dalle 7 alle 22 di default, regolabile in Impostazioni.
-- Gli elementi fuori finestra non allungano la griglia: stanno in una fascia compatta sopra e sotto.
alter table public.profiles
  add column week_start_hour smallint not null default 7 check (week_start_hour between 0 and 12),
  add column week_end_hour smallint not null default 22 check (week_end_hour between 13 and 24);
