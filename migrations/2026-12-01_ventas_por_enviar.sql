-- Ventas "para enviar después" (iattend-vite /sales → Crear venta y enviar
-- después): el vendedor registra solo el pago (plan, precio, descuento) y
-- después llena el cliente y el evento y le manda el acceso
-- (POST /api/ventas/:venta_id/enviar → controllers/ventas.js enviarVenta,
-- que crea la invitación y la liga a la venta).
--
-- Mientras tanto la venta no tiene invitación ni Pop: el check
-- ventas_evento_check (2026-10-13c) lo prohibía. Ahora también basta con
-- por_enviar = true.
--
-- Correr ANTES de desplegar el backend con "enviar después". Sin la columna,
-- misVentas falla (select de por_enviar).

alter table public.ventas
  add column if not exists por_enviar boolean not null default false;

alter table public.ventas drop constraint if exists ventas_evento_check;
alter table public.ventas
  add constraint ventas_evento_check
  check (invitation_id is not null or side_event_id is not null or por_enviar);
