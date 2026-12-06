-- A3 (aprobado por Alberto, 6 dic 2026): borrar add_paid_credits.
-- Ningún repo la llama y anon la podía ejecutar para regalar tokens de Lia.
DROP FUNCTION IF EXISTS public.add_paid_credits(uuid, integer);
