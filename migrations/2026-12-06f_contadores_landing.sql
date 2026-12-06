-- C7 (aprobado): typo 'asitente' -> 'asistente' en el contador de invitados confirmados.
CREATE OR REPLACE FUNCTION public.get_guest_states_total()
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)
  FROM (
    SELECT state::text AS state FROM guests
    UNION ALL
    SELECT state::text AS state FROM side_events_guests
  ) combined_states
  WHERE state IN ('asistente', 'confirmado');
$function$;

-- C8 (aprobado): contar todos los eventos (bodas en invitations + side events y Pops en side_events).
-- Se quita pop_events (legacy).
CREATE OR REPLACE FUNCTION public.get_total_events_count()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    COALESCE((SELECT COUNT(*) FROM invitations), 0) +
    COALESCE((SELECT COUNT(*) FROM side_events), 0);
$function$;
