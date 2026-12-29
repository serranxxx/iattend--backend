-- Recordatorio "Tu mesa y la hora de la cena" (plantilla de Meta
-- event_table_assignment, id 1160905886783790, UTILITY, es_MX, aprobada el
-- 29 dic 2026). Sin encabezado, pie ni botones.
--
-- {{1}} event_title  → nombre del evento
-- {{2}} table_number → número de la mesa del invitado (tables.number), sale solo
-- {{3}} dinner_time  → hora de la cena, la elige el organizador al enviar ("8:30 pm")
--
-- Requiere el front que ya conoce table_number / dinner_time
-- (iattend-vite reminderVariables.js) y, para editarla en Admin, el backend con
-- esas llaves en VARIABLES (controllers/reminderTemplates.js).
-- Sugerencia: confirmados que ya tienen mesa.

insert into public.reminder_templates
  (slug, meta_name, language_code, name, description, body, body_variables,
   button_label, button_url, button_variable, suggestion, sort_order, is_active)
values
  ('mesa-y-cena', 'event_table_assignment', 'es_MX',
   'Tu mesa y la hora de la cena',
   'Recuerda a cada invitado su mesa y a qué hora se sirve la cena.',
   E'Hola, te recordamos que tu mesa para el evento *{{1}}* es la *{{2}}*.\n\nLa cena se servirá a las *{{3}}*. En tu invitación puedes consultar el itinerario completo.',
   array['event_title', 'table_number', 'dinner_time'],
   null, null, null,
   '{"segment":"confirmados","rules":[{"field":"table","op":"es","value":"con"}],"comb":"and","title":"Confirmados con mesa","reason":"Solo a ellos les sirve saber su mesa."}'::jsonb,
   (select coalesce(max(sort_order), 0) + 1 from public.reminder_templates),
   true)
on conflict (slug) do nothing;
