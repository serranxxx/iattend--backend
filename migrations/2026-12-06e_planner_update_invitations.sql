-- B6 (aprobado por Alberto, 6 dic 2026): el planner asignado (y Administration) puede actualizar
-- la invitación de su cliente y sus traducciones. Antes solo el dueño (user_id = auth.uid()).
DROP POLICY IF EXISTS inv_update_own ON public.invitations;
CREATE POLICY inv_update_own ON public.invitations
  FOR UPDATE TO public
  USING (public.can_manage_invitation(id))
  WITH CHECK (public.can_manage_invitation(id));

DROP POLICY IF EXISTS organizer_update_invitation_translations ON public.invitation_translations;
CREATE POLICY organizer_update_invitation_translations ON public.invitation_translations
  FOR UPDATE TO public
  USING (public.can_manage_invitation(invitation_id))
  WITH CHECK (public.can_manage_invitation(invitation_id));

DROP POLICY IF EXISTS organizer_upsert_invitation_translations ON public.invitation_translations;
CREATE POLICY organizer_upsert_invitation_translations ON public.invitation_translations
  FOR INSERT TO public
  WITH CHECK (public.can_manage_invitation(invitation_id));
