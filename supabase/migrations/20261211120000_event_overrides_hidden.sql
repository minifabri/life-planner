-- Nascondere nell'app un evento di Google o iCloud trasformato in attività o promemoria (D84, seguito).
--
-- L'evento resta sul suo calendario e la sync continua a riscriverlo: «nascosto» è una modifica locale come le altre (D81).
-- `event_overrides.hidden` nasconde un evento singolo; `event_occurrence_overrides.hidden` una sola occorrenza di una serie
-- (con `new_start_at` uguale a `original_start` se non era stata spostata). Togliere il segno lo fa ricomparire (Annulla).
-- Nessuna nuova tabella né policy: valgono quelle delle due tabelle.

alter table public.event_overrides add column hidden boolean not null default false;
alter table public.event_occurrence_overrides add column hidden boolean not null default false;
