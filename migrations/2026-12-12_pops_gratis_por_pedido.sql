-- Pops por pedido (12 dic 2026): el cliente pide un Pop, Administración le
-- asigna Pops gratis (Admin › Usuarios, planner_benefits.free_flash_events) y
-- con eso lo crea en "Make a Pop" (POST /api/planner/pop). Cada Pop gasta uno.
-- Se recrean las dos funciones que se borraron con C3 (misma definición que
-- 2026-10-10d_eventos_flash.sql). Solo las llama el backend (service_role).

create or replace function public.consumir_evento_flash_gratis(p_planner_id uuid)
returns boolean
language sql
set search_path to 'public', 'pg_temp'
as $$
  with usado as (
    update public.planner_benefits
       set free_flash_events = free_flash_events - 1, updated_at = now()
     where planner_id = p_planner_id and free_flash_events > 0
    returning 1
  )
  select exists (select 1 from usado);
$$;

create or replace function public.devolver_evento_flash_gratis(p_planner_id uuid)
returns void
language sql
set search_path to 'public', 'pg_temp'
as $$
  update public.planner_benefits
     set free_flash_events = free_flash_events + 1, updated_at = now()
   where planner_id = p_planner_id;
$$;

revoke all on function public.consumir_evento_flash_gratis(uuid) from public, anon, authenticated;
revoke all on function public.devolver_evento_flash_gratis(uuid) from public, anon, authenticated;
grant execute on function public.consumir_evento_flash_gratis(uuid) to service_role;
grant execute on function public.devolver_evento_flash_gratis(uuid) to service_role;
