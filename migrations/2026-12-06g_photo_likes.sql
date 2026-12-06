-- B2 (aprobado por Alberto, 6 dic 2026): tabla de likes del Photo Wall que usa el backend
-- (router/photos.js:107-190). Solo la toca el backend con service_role.
-- El UNIQUE (photo_id, guest_name) ya sirve como índice por photo_id.
CREATE TABLE IF NOT EXISTS public.photo_likes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id uuid NOT NULL REFERENCES public.event_photos(id) ON DELETE CASCADE,
  guest_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT photo_likes_photo_guest_unique UNIQUE (photo_id, guest_name)
);
ALTER TABLE public.photo_likes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.photo_likes FROM anon, authenticated;
