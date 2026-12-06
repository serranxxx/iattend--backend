-- A8 (aprobado por Alberto, 6 dic 2026): las RPC de Lia solo las llama el backend (service_role).
-- Ningún frontend (vite, events, next) las llama según los recorridos de dic 2026.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         'get_event_summary','get_event_details','get_guests_by_status','get_guests_without_table',
         'get_tables_occupancy','get_failed_dispatches','get_unread_messages','get_latest_messages',
         'get_seen_not_replied','get_whatsapp_history','get_recent_state_changes','get_side_events_summary',
         'get_side_event_guests','get_feedback_analysis','update_guest_state','assign_guest_table',
         'create_table','delete_table','update_event_date','update_side_event_guest_state',
         'submit_message_feedback','submit_action_feedback','log_ai_interaction','consume_ai_credit')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;
