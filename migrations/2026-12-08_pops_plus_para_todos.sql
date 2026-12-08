-- Pops+ para todos (8 dic 2026, temporal)
--
-- De momento todas las cuentas tienen Pops+ (sin Free ni prueba) y la app no
-- enseña plan, precios ni "gratis".
-- pops_plan_de devuelve 'plus' para cualquier cuenta, así se apagan juntos
-- todos los topes de Free que dependen de ella: pop_es_plus (guardar un Pop,
-- importar / traer invitados), los triggers de 30 personas, 3 Pops activos y
-- formularios (2026-11-23c) y "A mi cliente" / "Enviar después" al crear.
--
-- Gemelos en el código: PLUS_PARA_TODOS en iattend--backend/helpers/
-- popsSuscripcion.js y en iattend-vite/src/pages/Board/PopsApp/vistaPlanAdmin.js.
--
-- Para regresar a Free: volver a correr la función de
-- 2026-11-23c_pops_plus_plan.sql (la que termina en `else 'free'`) y poner los
-- dos PLUS_PARA_TODOS en false.

create or replace function public.pops_plan_de(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_user_id is null then 'free'
    else 'plus'
  end;
$$;

revoke all on function public.pops_plan_de(uuid) from public;
grant execute on function public.pops_plan_de(uuid) to authenticated, service_role;
