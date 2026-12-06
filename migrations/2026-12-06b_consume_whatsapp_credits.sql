-- A4 (aprobado por Alberto, 6 dic 2026): cobro atómico de créditos de WhatsApp desde el backend.
-- Resta p_amount solo si alcanza el saldo. Si no alcanza, lanza NO_CREDITS.
--   * p_side_event_id de un Pop (invitation_id null)      -> descuenta side_events.credits
--   * p_side_event_id de un side event de boda            -> descuenta invitations.credits de esa boda
--   * solo p_invitation_id                                -> descuenta invitations.credits
-- Devuelve el saldo restante. Solo service_role (backend).
CREATE OR REPLACE FUNCTION public.consume_whatsapp_credits(
  p_invitation_id uuid DEFAULT NULL,
  p_side_event_id bigint DEFAULT NULL,
  p_amount integer DEFAULT 1
)
RETURNS numeric
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_inv uuid := p_invitation_id;
  v_se_inv uuid;
  v_found boolean;
  v_remaining numeric;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  IF p_side_event_id IS NOT NULL THEN
    SELECT invitation_id, true INTO v_se_inv, v_found
      FROM public.side_events WHERE id = p_side_event_id;
    IF NOT coalesce(v_found, false) THEN
      RAISE EXCEPTION 'SIDE_EVENT_NOT_FOUND';
    END IF;

    IF v_se_inv IS NULL THEN
      UPDATE public.side_events
         SET credits = credits - p_amount
       WHERE id = p_side_event_id AND coalesce(credits, 0) >= p_amount
      RETURNING credits INTO v_remaining;
      IF v_remaining IS NULL THEN
        RAISE EXCEPTION 'NO_CREDITS';
      END IF;
      RETURN v_remaining;
    END IF;

    v_inv := v_se_inv;
  END IF;

  IF v_inv IS NULL THEN
    RAISE EXCEPTION 'MISSING_TARGET';
  END IF;

  UPDATE public.invitations
     SET credits = credits - p_amount
   WHERE id = v_inv AND coalesce(credits, 0) >= p_amount
  RETURNING credits INTO v_remaining;
  IF v_remaining IS NULL THEN
    RAISE EXCEPTION 'NO_CREDITS';
  END IF;
  RETURN v_remaining;
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_whatsapp_credits(uuid, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_whatsapp_credits(uuid, bigint, integer) TO service_role;
