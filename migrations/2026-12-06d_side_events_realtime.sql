-- B5 (aprobado por Alberto, 6 dic 2026): vite escucha cambios de side_events en el canal del dashboard.
-- Realtime respeta RLS: anon no recibe nada (no tiene SELECT); cada usuario solo ve los side events que gestiona.
ALTER PUBLICATION supabase_realtime ADD TABLE public.side_events;
