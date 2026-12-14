-- Espacio base de "Subidos" de una invitación: 10 → 25 MB.
-- Correr en el SQL editor de Supabase.
--
-- Cambia el valor por defecto de las invitaciones nuevas y sube a 25 MB las
-- que tengan menos. Las que ya compraron 30, 50 o 100 MB se quedan igual.
-- Los Pops (side_events.storage_limit_mb) no cambian: siguen en 10 MB.

alter table public.invitations
  alter column storage_limit_mb set default 25;

update public.invitations
  set storage_limit_mb = 25
  where storage_limit_mb is null or storage_limit_mb < 25;
