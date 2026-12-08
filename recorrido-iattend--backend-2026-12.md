# Recorrido de iattend--backend — 2026-12

Repo: `iattend--backend` (API Node/Express de I attend). Recorrido hecho el 2026-12-05 sobre `main` (último commit `fa90488`). Solo lectura: no se cambió código.

**Marcas de certeza:** [Confirmado en código] = leído en el archivo y línea que se cita · [Inferido] = deducción razonable a partir del código · [Sin confirmar] = no se puede verificar desde el repo (vive en Supabase, en producción o en otro repo).
Las rutas `archivo:línea` son relativas a la raíz del repo, salvo las que empiezan con `iattend-vite/`, `iattend-events/` o `iattend-next/` (consumidores buscados con grep en esos repos locales).

---

## 1. Resumen

1. API REST Express 4 (CommonJS, Node 22) que sirve a iattend-vite (organizador/Admin/vendedores), iattend-events (invitado) e iattend-next (landing): ~45 routers montados en `index.js:109-170` [Confirmado en código].
2. Supabase es la base real de todo, con un solo cliente `service_role` que se salta RLS (`config/supabase.js:3-6`); la autorización vive en 10 middlewares, casi todos con Bearer de Supabase [Confirmado en código].
3. Mongo (`DB_CNN`) solo lo usan las rutas legacy de `/api/auth` (login, new-user, edit, renew, GET /, user/info), que ya no tienen consumidor activo; `create-user` usa Supabase Auth, no Mongo [Confirmado en código].
4. Features activas: Lia (Sonnet 4.6 + Haiku 4.5 + GPT-4o-mini + Gemini 2.5 Flash), invitaciones, invitados/importar Excel, WhatsApp (envíos, lotes, recordatorios, buzón), Pops (side events sin invitación) con chat, formulario, acceso en línea, lector y Pops+ (suscripción), Apple Wallet actualizable, pagos Stripe, ventas/vendedores/prospectos, Admin completo [Confirmado en código].
5. Hay endpoints públicos peligrosos: `POST /api/payment/create-free` (crea invitaciones con cualquier plan, `controllers/payment.js:325`), `GET /api/auth/` (lista usuarios Mongo con hash, `router/auth.js:20`), `/api/mail/send-mail` (relay de correo abierto, `router/mailer.js:6`) y `POST /api/wallet/pass` (firma pases arbitrarios, `router/wallet.js:8`) [Confirmado en código].
6. El webhook de Stripe no deduplica eventos, no maneja reembolsos/disputas y el webhook de WhatsApp no verifica la firma de Meta [Confirmado en código].
7. El esquema no se puede reconstruir desde `migrations/`: 25 RPCs y ~22 tablas que usa el código no se crean en ninguna migración [Confirmado en código].
8. CLAUDE.md y AGENTS.md están desfasados (AGENTS.md es una copia vieja de CLAUDE.md); hay más de 30 contradicciones concretas (sección 9).
9. Código muerto claro: rutas Mongo, `create-free` de payment, `walletController.js`, `send-gift`, `/normalize`, deps `mongodb`/`node-fetch`/`undici`, carpeta `images/`, `express.static` de carpetas que no existen.
10. No hay tests (`package.json:7`); no hay TODO/FIXME reales en el código.

---

## 2. Stack y estructura

### Stack y versiones clave [Confirmado en código]
| Pieza | Versión / detalle | Dónde |
|---|---|---|
| Runtime | Node `22.x` (`engines`), CommonJS, sin TypeScript ni build | `package.json:39-41` |
| Framework | `express` ^4.22.3, `cors` ^2.8.5, `nocache` ^4.0.0 | `package.json:20,18,25` |
| Base principal | `@supabase/supabase-js` ^2.95.3 (cliente service role) | `package.json:16`, `config/supabase.js:1-8` |
| Base legacy | `mongoose` ^8.24.7 (+ `mongodb` ^6.5.0 sin uso directo) | `package.json:22-23`, `database/config.js` |
| IA | `@anthropic-ai/sdk` ^0.96.0, `openai` ^5.1.0, `@google/generative-ai` ^0.24.1 | `package.json:13,28,14`, `config/ai.config.js:2-16` |
| Pagos | `stripe` ^20.3.1 | `package.json:31` |
| Wallet | `passkit-generator` ^3.7.0, `sharp` ^0.35.5, `node-forge` (requerido directo pero **no declarado**, viene transitivo) | `package.json:29-30`, `services/wallet/walletService.js:1` |
| Mensajería | `axios` ^1.21.0 (WhatsApp Graph), `nodemailer` ^10.3.1 (Gmail) | `package.json:17,27` |
| Auth propia | `jsonwebtoken` ^9.0.2, `bcryptjs` ^2.4.3 | `package.json:21,18` |
| Uploads | `multer` ^2.5.0 (fotos, comprobantes, catálogo del editor) | `package.json:24` |
| Sin uso | `mongodb`, `node-fetch`, `undici` (ningún `require`) | grep global |
| Dev | `nodemon` ^3.1.14; `npm test` es placeholder que falla | `package.json:7-8,34-36` |

Nombre histórico del paquete: `lovelink---backend` (`package.json:2`) [Confirmado en código]. Despliegue en DigitalOcean App Platform (comentario de `.gitignore`) [Inferido].

### Árbol de carpetas [Confirmado en código]
```
index.js              arranque: nocache, CORS allowlist, webhook Stripe (raw), parsers, ~45 routers, 3 schedulers
config/               clientes y catálogos: supabase.js, ai.config.js (modelos/costos), plans.js (catálogo con caché 60 s),
                      stripe.products.js / stripe.catalog.js / stripe.installments.js (price ids, MSI)
router/               47 routers Express; varios traen la lógica adentro (sideEvent*, storage*, ai.*, photos, adminStorage, adminSettings)
controllers/          33 controllers (auth, invitation, payment[router], supabase[processingPayment], whatsapp, whatsappWebhook,
                      reminderTemplates, guestImport, importarDeEvento, planner, ventas*, vendedores, prospectos, pagos,
                      admin*, supportTickets, walletServicio, walletController[muerto], conversacionesPop, msiPlazo…)
  templates/          correos HTML (gift, welcomeEnvelope, vendor/planner welcome, eventShared, popAcceso + emailPopListo.html, prospecto, activación)
middlewares/          10: validar-jwt (legacy), validar-admin, validar-duenio, validar-acceso-invitacion, validar-acceso-evento,
                      validar-planner, validar-vendedor-jwt, validar-vendedor-o-admin, validarProspectosAuth, solo-pop-plus
helpers/              19: jwt, adminAuth, roles, accesoEvento, clientEvent, popEvent, popPlus, popsSuscripcion, planPops,
                      plannerBenefits, plannerTemplate, sideEventClave, comisionStripe, detallesPdf, limiteMemoria,
                      simpleId, validatePhone, prospectosScheduler, walletScheduler
models/               user.js (Mongoose, legacy) + Lia: ai.orchestrator.js, sonnet.stream.loop.js, lia.prompt.js, lia.bloques.js, lia.ayuda.js
  wallet/pass.pass/   plantilla del pase (pass.json, icon/logo/primaryLogo @1x-3x)
services/             whatsappBulkWorker.js (lotes de WhatsApp) + wallet/ (walletService, datosPase, apns, avisos, geocodificar, README desfasado)
database/config.js    conexión Mongo (sin await)
migrations/           72 archivos (69 .sql + 3 scripts .js) que se corren a mano; NO contienen el esquema base
certificates/         certificados de Wallet solo locales (ignorados por .gitignore)
images/               blanco.png, nuevo_blanco.png — nadie los usa
```

### Arranque (`index.js`) [Confirmado en código]
- `nocache()` global (`:22`); `dbConnection()` sin await (`:25`).
- CORS allowlist (`:28-37`): `localhost:3000/3001/5173/3050`, `https://www.iattend.mx`, `https://www.iattend.site`, `https://beta.iattend.site`, `https://www.iattend.events`; sin `Origin` se permite (`:42`). Headers permitidos: `Content-Type, Authorization, token, vendor-token, x-codigo-invitado, x-token-registro, x-clave-lector` (`:50`).
- `express.static` de `public`, `uploads`, `drafts` (`:55-57`): las tres carpetas no existen.
- Webhook Stripe inline con `express.raw` antes de los parsers (`:59-97`).
- `express.json({limit:'5mb'})` para `/api/guests/import` y `/api/side-events` (`:102,104`); luego `express.json()` y `urlencoded` globales (`:105-106`).
- Schedulers en proceso: prospectos "volver a contactar" cada hora (`:172-173`), cuenta regresiva de Wallet (`:176-177`), reanudar lotes de WhatsApp (`:180-181`). Con varias instancias corren en cada una [Inferido].
- Sin manejador 404/errores propio; `unhandledRejection` solo loguea (`:11-13`).

### Formas de autenticación
Formas de autenticación que aparecen en el área:
- **JWT legacy, header `token`** (firmado con `SECRET_JWT_SEED`, 8 h, payload `{uid,name}`): `middlewares/validar-jwt.js:7-24`, `helpers/jwt.js:3-22` [Confirmado en código]. Solo lo usa `router/auth.js:17,19,21` [Confirmado en código]. Ningún archivo de `iattend-vite/src` manda el header `token` (grep `'token'`/`headers.*token` sin resultados) [Confirmado en código].
- **Bearer de Supabase** (`Authorization: Bearer <access_token>`, validado con `supabase.auth.getUser`):
  - `validarAdmin` → `helpers/adminAuth.js:7-33` (rol `Administration` en `profiles`) [Confirmado en código].
  - `validarAccesoInvitacion[Por]` → `middlewares/validar-acceso-invitacion.js:15-62` (dueño / planner asignado activo / Administration) [Confirmado en código].
  - `validarAccesoEvento` → `middlewares/validar-acceso-evento.js:47-118` (lo mismo para invitación o side event/Pop leídos del body, y revisa que `guestId`/`items[].guestId` sean del evento) [Confirmado en código].
  - `conSesion` (router/invitation.js:25-36) y `usuarioDeSesion`/`puedeGestionar` (`helpers/accesoEvento.js:10-33`) [Confirmado en código].
  - `validarDuenio` (`middlewares/validar-duenio.js:10-21`): correo fijo del dueño hardcodeado en `:8` [Confirmado en código].
- **Sin auth**: varias rutas públicas (ver tabla y sección G).
- **JWT de vendedor** (header `vendor-token`, mismo `SECRET_JWT_SEED`, 24 h, `{vendedorId, tipo}`): `helpers/jwt.js:24-43`, `middlewares/validar-vendedor-jwt.js`, `validar-vendedor-o-admin.js`, `validarProspectosAuth.js` [Confirmado en código].
- **Códigos de invitado** (`x-codigo-invitado`, `x-token-registro`) en rutas de side events / Pops y **clave de lector** (`x-clave-lector`, 4 caracteres derivados del id) en `/api/lector` [Confirmado en código].
- **PassKit**: `Authorization: ApplePass <token>` en `/api/wallet/v1/*` (`controllers/walletServicio.js:84-92`) [Confirmado en código].
- `validarAdmin` no revisa `profiles.active` (`helpers/adminAuth.js:18-30`), a diferencia de `helpers/accesoEvento.js:26` y la función SQL `es_admin_activo` [Confirmado en código].

### Inventario de migraciones
72 archivos: 69 .sql + 3 .js. Ninguno corre solo: todos se aplican a mano en el SQL editor de Supabase (los .js con `node … --apply`). Leyenda de los renglones: TABLE/VIEW/FN/TRIGGER/TYPE/IDX = create; COL+ add column; COL- drop column; COL~ alter column; RLS = enable row level security; POLICY/DROPPOLICY; GRANT/REVOKE; INSERT/UPDATE = datos. Número = línea del archivo. Extraído por script y revisado a mano en los archivos clave.

Scripts .js:
- `2026-07-25_side_pop_events_wallclock_time.js`: pasa `side_events.body.hour` y la fecha de `pop_events` (content.information.date) de instante UTC a hora de pared + `timezone`. Lee/actualiza `side_events` (:69 R, :95 W) y `pop_events` (:106 R, :140 W). Dry-run por omisión [Confirmado en código].
- `2026-09-18_subir_logos_gift_brands.js`: sube los 12 logos de bancos/tiendas (desde iattend-events/public/assets/banks) al bucket `assets` carpeta GiftBrands/ (:103, :115) y llena `gift_brands.logo_url` (:64 R, :118 W). Dry-run por omisión [Confirmado en código].
- `2026-10-28_sembrar_editor_catalog.js`: convierte los 16 íconos de lucide a SVG, los sube a `editor-assets` (:108, :110) y siembra `editor_categories` (:68 R, :72 W) / `editor_assets` (:79 R, :88 W); lista el bucket `assets` (:93, :97). Requiere módulos de `iattend-vite/node_modules` (`require(path.join(VITE, "node_modules", m))`, :56) [Confirmado en código].

Políticas creadas en varias líneas (el `on tabla` va en la línea siguiente): "read reminder dispatches" (2026-08-19_create_invitation_reminder_dispatches.sql:51), "read send batches" / "read send batch items" (2026-08-20_create_invitation_send_batches.sql:54,57), save_the_dates_select/insert/update (2026-09-03:46,51,56), std_reactions_select/insert (2026-09-05:29,34), "lectura anon de ai_agent_logs/ai_daily_usage/ai_pending_actions" (2026-09-15_ai_logs_lectura_anon.sql:27,31,35), gift_brands_lectura_publica (2026-09-18:100), plans_lectura_publica (2026-09-25:78), onboarding_slides_lectura_publica (2026-09-27:65), reminder_templates_lectura_publica (2026-10-27:76), editor_categories_lectura_publica / editor_assets_lectura_publica (2026-10-28:116,121), app_settings_lectura_publica (2026-10-28d:23).

Buckets creados por migración: `editor-assets` público (2026-10-28_create_editor_catalog.sql:156) y `pop-material` privado con límite de tamaño y MIME (2026-11-12b_pops_en_linea.sql:24) [Confirmado en código].

Detalle por archivo:

**2026-07-09_bulk_create_guests.sql** — RPCs de carga masiva desde Excel (insert en guests / side_events_guests y pareo de acompañantes). [Confirmado en código]
  - FN bulk_create_guests:9 · INSERT guests:19 · INSERT side_events_guests:35 · FN bulk_set_guest_companions:58

**2026-08-02_create_prospectos_ig.sql** — Tablero de prospectos de Instagram: enum prospecto_estado y tabla prospectos_ig. [Confirmado en código]
  - TYPE prospecto_estado:4 · TABLE prospectos_ig:13 · IDX prospectos_ig_vendedor_estado_idx on prospectos_ig:27

**2026-08-03_add_favorito_to_prospectos_ig.sql** — prospectos_ig.favorito. [Confirmado en código]
  - COL+ prospectos_ig.favorito:4

**2026-08-04_add_prospecto_detalle.sql** — Detalle de tarjeta de prospecto (email, teléfono, contexto, nivel de interés). [Confirmado en código]
  - COL+ prospectos_ig.email:5 · COL+ prospectos_ig.telefono:6 · COL+ prospectos_ig.post_contexto:7 · COL+ prospectos_ig.nivel_interes:8

**2026-08-06_create_invitation_versions.sql** — Historial de publicaciones: tabla invitation_versions + RPC publish_invitation / get_invitation_versions (ejecutables por anon/authenticated). El backend no las usa (las llama el front). [Confirmado en código]
  - TABLE invitation_versions:18 · RLS invitation_versions:33 · REVOKE ALL ON invitation_versions FROM anon, authenticated;:34 · FN publish_invitation:46 · INSERT invitation_versions:64 · GRANT EXECUTE ON FUNCTION publish_invitation(uuid, jsonb) TO anon, authenticated;:72 · FN get_invitation_versions:77 · GRANT EXECUTE ON FUNCTION get_invitation_versions(uuid, int, int) TO anon, authenticated;:106

**2026-08-19_create_invitation_reminder_dispatches.sql** — Registro de recordatorios manuales de WhatsApp; ajusta guests.reminder_count. [Confirmado en código]
  - TABLE invitation_reminder_dispatches:16 · RLS invitation_reminder_dispatches:49 · COL~ guests.reminder_count:61 · UPDATE guests:62

**2026-08-19_side_events_reminders.sql** — Recordatorios para side events: side_events.rsvp_deadline, contadores en side_events_guests y side_event_id en invitation_reminder_dispatches. [Confirmado en código]
  - COL+ side_events.rsvp_deadline:13 · COL+ side_events_guests.reminder_count:16 · COL+ side_events_guests.last_reminder_at:17 · COL+ invitation_reminder_dispatches.side_event_id:28

**2026-08-20_create_invitation_send_batches.sql** — Cola de envío masivo (lotes + items) que procesa services/whatsappBulkWorker.js. [Confirmado en código]
  - TABLE invitation_send_batches:12 · TABLE invitation_send_batch_items:32 · RLS invitation_send_batches:51 · RLS invitation_send_batch_items:52

**2026-08-20_send_batches_side_events.sql** — side_event_id en lotes e items de envío masivo. [Confirmado en código]
  - COL+ invitation_send_batches.side_event_id:10 · COL+ invitation_send_batch_items.side_event_id:13

**2026-09-03_create_save_the_dates.sql** — Tabla save_the_dates con RLS abierta (select/insert/update using(true) para anon). [Confirmado en código]
  - TABLE public.save_the_dates:7 · FN public.set_save_the_dates_updated_at:19 · TRIGGER trg_save_the_dates_updated_at:30 · GRANT select, insert, update on public.save_the_dates to anon, authenticated;:37 · GRANT all on public.save_the_dates to service_role;:38 · RLS public.save_the_dates:43 · DROPPOLICY "save_the_dates_select" on public.save_the_dates:45 · DROPPOLICY "save_the_dates_insert" on public.save_the_dates:50 · DROPPOLICY "save_the_dates_update" on public.save_the_dates:55

**2026-09-05_create_save_the_date_reactions.sql** — Reacciones del Save the Date (anon select/insert). [Confirmado en código]
  - TABLE public.save_the_date_reactions:5 · GRANT select, insert on public.save_the_date_reactions to anon, authenticated;:23 · GRANT all on public.save_the_date_reactions to service_role;:24 · RLS public.save_the_date_reactions:26 · DROPPOLICY "std_reactions_select" on public.save_the_date_reactions:28 · DROPPOLICY "std_reactions_insert" on public.save_the_date_reactions:33

**2026-09-14_admin_gastos_fijos_conceptos.sql** — admin_gastos_fijos: de 5 columnas fijas a conceptos jsonb (borra renta/nomina/software/marketing/otros). [Confirmado en código]
  - COL+ public.admin_gastos_fijos.conceptos:13 · COL- public.admin_gastos_fijos.renta:35 · COL- public.admin_gastos_fijos.nomina:36 · COL- public.admin_gastos_fijos.software:37 · COL- public.admin_gastos_fijos.marketing:38 · COL- public.admin_gastos_fijos.otros:39

**2026-09-14_create_admin_gastos_fijos.sql** — Tabla admin_gastos_fijos (meta de ingreso neto por mes) con baseline. [Confirmado en código]
  - TABLE public.admin_gastos_fijos:12 · FN public.set_admin_gastos_fijos_updated_at:28 · TRIGGER trg_admin_gastos_fijos_updated_at:39 · RLS public.admin_gastos_fijos:46 · INSERT public.admin_gastos_fijos:50

**2026-09-15_admin_stats_views.sql** — Vistas de analítica del admin (admin_evento_stats, admin_envios_stats, admin_envios_fallos, admin_recordatorios_stats, admin_buzon_stats). Sin GRANT explícito ni security_invoker. [Confirmado en código]
  - VIEW public.admin_evento_stats:20 · VIEW public.admin_envios_stats:132 · VIEW public.admin_envios_fallos:160 · VIEW public.admin_recordatorios_stats:176 · VIEW public.admin_buzon_stats:194

**2026-09-15_ai_logs_lectura_anon.sql** — ABRIÓ lectura anon de ai_agent_logs / ai_daily_usage / ai_pending_actions (revertido por 2026-09-29_cerrar_tablas_lia.sql). [Confirmado en código]
  - RLS public.ai_agent_logs:22 · RLS public.ai_daily_usage:23 · RLS public.ai_pending_actions:24 · DROPPOLICY "lectura anon de ai_agent_logs" on public.ai_agent_logs:26 · DROPPOLICY "lectura anon de ai_daily_usage" on public.ai_daily_usage:30 · DROPPOLICY "lectura anon de ai_pending_actions" on public.ai_pending_actions:34 · GRANT select on public.ai_agent_logs to anon;:39 · GRANT select on public.ai_daily_usage to anon;:40 · GRANT select on public.ai_pending_actions to anon;:41

**2026-09-18_create_gift_brands.sql** — Catálogo gift_brands + función gift_brand_key + RPC get_gift_brand_usage (solo service_role) + seed. [Confirmado en código]
  - FN public.gift_brand_key:26 · TABLE public.gift_brands:45 · FN public.set_gift_brands_updated_at:79 · TRIGGER trg_gift_brands_updated_at:90 · RLS public.gift_brands:97 · DROPPOLICY gift_brands_lectura_publica on public.gift_brands:99 · GRANT select on public.gift_brands to anon, authenticated;:109 · GRANT execute on function public.gift_brand_key(text) to anon, authenticated;:110 · FN public.get_gift_brand_usage:117 · GRANT execute on function public.get_gift_brand_usage() to service_role;:150 · INSERT public.gift_brands:163

**2026-09-24_planner_role.sql** — invitations.planner_id, trigger invitations_check_planner, can_manage_invitation(), y reescribe publish_invitation / get_invitation_versions con chequeo de permiso. [Confirmado en código]
  - COL+ public.invitations.planner_id:17 · FN public.check_invitation_planner:29 · TRIGGER invitations_check_planner:43 · FN public.can_manage_invitation:50 · GRANT EXECUTE ON FUNCTION public.can_manage_invitation(uuid) TO anon, authenticated;:71 · FN publish_invitation:76 · INSERT invitation_versions:92 · FN get_invitation_versions:100

**2026-09-25_create_plans_catalog.sql** — Tabla plans (seed free/paperless/lite/pro) + invitations.credits_included / side_events_included. [Confirmado en código]
  - TABLE public.plans:30 · FN public.set_plans_updated_at:57 · TRIGGER trg_plans_updated_at:68 · RLS public.plans:75 · DROPPOLICY plans_lectura_publica on public.plans:77 · GRANT select on public.plans to anon, authenticated;:85 · INSERT public.plans:89 · COL+ public.invitations.credits_included:141 · COL+ public.invitations.side_events_included:142

**2026-09-25b_plans_catalog_superficies.sql** — plans.description / highlights (copy de landing y checkout). [Confirmado en código]
  - COL+ public.plans.description:27 · COL+ public.plans.highlights:28 · UPDATE public.plans:31 · UPDATE public.plans:55 · UPDATE public.plans:72 · UPDATE public.plans:83

**2026-09-26_plans_catalog_visibilidad.sql** — plans.show_landing / show_checkout / show_app. [Confirmado en código]
  - COL+ public.plans.show_landing:17 · COL+ public.plans.show_checkout:18 · COL+ public.plans.show_app:19 · UPDATE public.plans:22 · UPDATE public.plans:23 · UPDATE public.plans:24 · UPDATE public.plans:26

**2026-09-26b_plans_photo_wall.sql** — plans.photo_wall_included e invitations.photo_wall_included (backfill). [Confirmado en código]
  - COL+ public.plans.photo_wall_included:13 · UPDATE public.plans:15 · COL+ public.invitations.photo_wall_included:18 · UPDATE public.invitations:23

**2026-09-27_create_onboarding_slides.sql** — Tabla onboarding_slides (lectura pública) + seed + columna config. [Confirmado en código]
  - TABLE public.onboarding_slides:15 · FN public.set_onboarding_slides_updated_at:46 · TRIGGER trg_onboarding_slides_updated_at:57 · RLS public.onboarding_slides:62 · DROPPOLICY onboarding_slides_lectura_publica on public.onboarding_slides:64 · GRANT select on public.onboarding_slides to anon, authenticated;:72 · INSERT public.onboarding_slides:78 · COL+ public.onboarding_slides.config:131 · UPDATE public.onboarding_slides:159

**2026-09-28_create_support_tickets.sql** — Tabla support_tickets (solo service_role). [Confirmado en código]
  - TABLE public.support_tickets:11 · FN public.set_support_tickets_updated_at:33 · TRIGGER trg_support_tickets_updated_at:44 · GRANT all on public.support_tickets to service_role;:48 · RLS public.support_tickets:49

**2026-09-29_cerrar_tablas_lia.sql** — Cierra ai_conversations / ai_agent_logs / ai_daily_usage / ai_pending_actions a anon y authenticated. [Confirmado en código]
  - RLS public.ai_conversations:30 · RLS public.ai_agent_logs:31 · RLS public.ai_daily_usage:32 · RLS public.ai_pending_actions:33 · REVOKE all on public.ai_conversations from anon, authenticated;:35 · REVOKE all on public.ai_agent_logs from anon, authenticated;:36 · REVOKE all on public.ai_daily_usage from anon, authenticated;:37 · REVOKE all on public.ai_pending_actions from anon, authenticated;:38

**2026-09-29_ventas_ecommerce.sql** — Vendedor 'Ecommerce' (y tipo de vendedor) para las ventas que registra el webhook. [Confirmado en código]
  - INSERT public.vendedores:13

**2026-09-29b_canje_creditos_lia.sql** — Saldo de Lia: get_or_create_daily_usage, get_lia_credits_status, canjear_creditos_lia; restringe consume_lia_credits a service_role (consume_lia_credits NO se crea aquí). [Confirmado en código]
  - FN public.get_or_create_daily_usage:31 · INSERT public.ai_daily_usage:55 · FN public.get_lia_credits_status:79 · FN public.canjear_creditos_lia:129 · REVOKE execute on function public.get_or_create_daily_usage(uuid) from public, anon, authenticated;:186 · REVOKE execute on function public.get_lia_credits_status(uuid) from public, anon, authenticated;:187 · REVOKE execute on function public.consume_lia_credits(uuid, numeric) from public, anon, authenticated;:188 · REVOKE execute on function public.canjear_creditos_lia(uuid, integer, integer) from public, anon, authenticated;:189 · GRANT execute on function public.get_or_create_daily_usage(uuid) to service_role;:190 · GRANT execute on function public.get_lia_credits_status(uuid) to service_role;:191 · GRANT execute on function public.consume_lia_credits(uuid, numeric) to service_role;:192 · GRANT execute on function public.canjear_creditos_lia(uuid, integer, integer) to service_role;:193

**2026-09-30_create_planner_notes.sql** — planner_notes y planner_agenda_events (el front las lee/escribe directo con RLS; el backend solo copia planner_notes en la plantilla). [Confirmado en código]
  - TABLE public.planner_notes:10 · FN public.set_planner_notes_updated_at:25 · TRIGGER planner_notes_updated_at:37 · TABLE public.planner_agenda_events:44 · RLS public.planner_notes:58 · RLS public.planner_agenda_events:59 · DROPPOLICY planner_notes_own on public.planner_notes:61 · POLICY planner_notes_own on public.planner_notes:62 · DROPPOLICY planner_agenda_events_own on public.planner_agenda_events:70 · POLICY planner_agenda_events_own on public.planner_agenda_events:71 · GRANT select, insert, update, delete on public.planner_notes to authenticated;:77 · GRANT select, insert, update, delete on public.planner_agenda_events to authenticated;:78

**2026-10-02_copy_dock_confirmacion.sql** — UPDATE de public.copy_bundles (slug invitation_ui_v1): agrega la sección dock. Tabla no creada en migraciones. [Confirmado en código]

**2026-10-03_links_pago_pro_meses.sql** — Filas de configuracion_pagos con links de pago PRO a meses. [Confirmado en código]
  - INSERT public.configuracion_pagos:27

**2026-10-09_guests_arrived_at.sql** — guests.arrived_at (lector de pases). [Confirmado en código]
  - COL+ public.guests.arrived_at:8

**2026-10-10_invitations_is_test.sql** — invitations.is_test. [Confirmado en código]
  - COL+ public.invitations.is_test:14

**2026-10-10b_planner_benefits.sql** — planner_benefits, planner_events y RPCs consumir_evento_gratis / devolver_evento_gratis. [Confirmado en código]
  - TABLE public.planner_benefits:14 · RLS public.planner_benefits:22 · TABLE public.planner_events:24 · IDX planner_events_planner_idx on public.planner_events:40 · RLS public.planner_events:42 · FN public.consumir_evento_gratis:46 · FN public.devolver_evento_gratis:60 · REVOKE all on function public.consumir_evento_gratis(uuid) from public, anon, authenticated;:69 · REVOKE all on function public.devolver_evento_gratis(uuid) from public, anon, authenticated;:70

**2026-10-10c_invitations_sin_cliente.sql** — invitations.user_id pasa a nullable (eventos 'para enviar después'). [Confirmado en código]
  - COL~ public.invitations.user_id:10

**2026-10-10d_eventos_flash.sql** — Eventos Flash (hoy Pops): columnas de dueño/planner/créditos en side_events, free_flash_events, planner_events.kind/side_event_id, RPCs consumir_/devolver_evento_flash_gratis. Comenta helpers/flashEvent.js (hoy helpers/popEvent.js). [Confirmado en código]
  - COL+ public.side_events.user_id:11 · COL+ public.side_events.user_email:12 · COL+ public.side_events.planner_id:13 · COL+ public.side_events.credits:14 · COL+ public.side_events.credits_included:15 · COL+ public.side_events.is_test:16 · IDX side_events_planner_idx on public.side_events:18 · IDX side_events_user_idx on public.side_events:19 · COL+ public.planner_benefits.free_flash_events:24 · COL+ public.planner_events.kind:28 · COL+ public.planner_events.side_event_id:29 · FN public.consumir_evento_flash_gratis:31 · FN public.devolver_evento_flash_gratis:44 · REVOKE all on function public.consumir_evento_flash_gratis(uuid) from public, anon, authenticated;:53 · REVOKE all on function public.devolver_evento_flash_gratis(uuid) from public, anon, authenticated;:54

**2026-10-10e_admin_como_planner.sql** — check_invitation_planner acepta Administration. [Confirmado en código]
  - FN public.check_invitation_planner:7

**2026-10-10f_whatsapp_flash.sql** — side_event_id en invitation_message_dispatches; invitation_id nullable en las tablas de envío. [Confirmado en código]
  - COL+ public.invitation_message_dispatches.side_event_id:13 · COL~ public.invitation_message_dispatches.invitation_id:19 · COL~ public.invitation_reminder_dispatches.invitation_id:20 · COL~ public.invitation_send_batches.invitation_id:21 · COL~ public.invitation_send_batch_items.invitation_id:22

**2026-10-10g_planner_events_procesando.sql** — Estado 'procesando' en planner_events; RPCs increment_side_event_credits y consume_side_event_credits. [Confirmado en código]
  - FN public.increment_side_event_credits:20 · REVOKE all on function public.increment_side_event_credits(bigint, integer) from public, anon, authenticated;:30 · FN public.consume_side_event_credits:32 · REVOKE all on function public.consume_side_event_credits(bigint, integer) from public;:44 · GRANT execute on function public.consume_side_event_credits(bigint, integer) to anon, authenticated;:45

**2026-10-13_pagos_comision_stripe.sql** — pagos.comision_stripe / comision_stripe_final. [Confirmado en código]
  - COL+ public.pagos.comision_stripe:8 · COL+ public.pagos.comision_stripe_final:9

**2026-10-13b_ventas_metodo_pago.sql** — ventas.metodo_pago + vista ventas_comprobante_pendiente (GRANT a anon). [Confirmado en código]
  - COL+ public.ventas.metodo_pago:5 · VIEW public.ventas_comprobante_pendiente:19 · GRANT select on public.ventas_comprobante_pendiente to anon, authenticated, service_role;:27

**2026-10-13c_ventas_flash.sql** — ventas.side_event_id; invitation_id nullable. [Confirmado en código]
  - COL~ public.ventas.invitation_id:5 · COL+ public.ventas.side_event_id:8

**2026-10-27_create_reminder_templates.sql** — reminder_templates (lectura pública) + seed; kind/reminder_template_id en lotes y dispatches. [Confirmado en código]
  - TABLE public.reminder_templates:22 · FN public.set_reminder_templates_updated_at:57 · TRIGGER trg_reminder_templates_updated_at:68 · RLS public.reminder_templates:73 · DROPPOLICY reminder_templates_lectura_publica on public.reminder_templates:75 · GRANT select on public.reminder_templates to anon, authenticated;:83 · GRANT all on public.reminder_templates to service_role;:84 · INSERT public.reminder_templates:89 · COL+ public.invitation_send_batches.kind:114 · COL+ public.invitation_send_batches.reminder_template_id:116 · COL+ public.invitation_reminder_dispatches.reminder_template_id:120 · COL+ public.invitation_reminder_dispatches.batch_id:122

**2026-10-27b_reminder_templates_footer.sql** — reminder_templates.footer / header_image_variable + alta event_day_reminder. [Confirmado en código]
  - COL+ public.reminder_templates.footer:12 · COL+ public.reminder_templates.header_image_variable:15 · INSERT public.reminder_templates:32 · UPDATE public.reminder_templates:49

**2026-10-27c_reminder_aviso_cuenta_bancaria.sql** — Solo UPDATE de filas de reminder_templates (cambio-cuenta-bancaria, confirma-asistencia…). [Confirmado en código]

**2026-10-27d_aviso_cuenta_bancaria_v2.sql** — Solo UPDATE de reminder_templates (cambio-cuenta-bancaria v2). [Confirmado en código]

**2026-10-28_create_editor_catalog.sql** — editor_categories / editor_assets (lectura pública), RPC editor_asset_usage (service_role), bucket editor-assets (público) + seed. [Confirmado en código]
  - TABLE public.editor_categories:25 · TABLE public.editor_assets:58 · FN public.set_editor_catalog_updated_at:90 · TRIGGER trg_editor_categories_updated_at:101 · TRIGGER trg_editor_assets_updated_at:106 · RLS public.editor_categories:112 · RLS public.editor_assets:113 · DROPPOLICY editor_categories_lectura_publica on public.editor_categories:115 · DROPPOLICY editor_assets_lectura_publica on public.editor_assets:120 · GRANT select on public.editor_categories to anon, authenticated;:127 · GRANT select on public.editor_assets to anon, authenticated;:128 · FN public.editor_asset_usage:135 · REVOKE all on function public.editor_asset_usage(text) from public, anon, authenticated;:149 · GRANT execute on function public.editor_asset_usage(text) to service_role;:150 · BUCKET(storage.buckets):156 insert into storage.buckets (id, name, public) · INSERT storage.buckets:156 · INSERT public.editor_categories:165 · INSERT public.editor_assets:177

**2026-10-28b_admin_storage_stats.sql** — RPC admin_storage_stats() sobre storage.objects (solo service_role). [Confirmado en código]
  - FN public.admin_storage_stats:13 · REVOKE all on function public.admin_storage_stats() from public, anon, authenticated;:46 · GRANT execute on function public.admin_storage_stats() to service_role;:47

**2026-10-28c_storage_por_invitacion.sql** — invitations.storage_limit_mb, RPC invitation_storage_usage (anon) y comprar_storage_extra (service_role). [Confirmado en código]
  - COL+ public.invitations.storage_limit_mb:15 · FN public.invitation_storage_usage:19 · GRANT execute on function public.invitation_storage_usage(uuid) to anon, authenticated;:35 · FN public.comprar_storage_extra:39 · REVOKE all on function public.comprar_storage_extra(uuid, integer, integer) from public, anon, authenticated;:89 · GRANT execute on function public.comprar_storage_extra(uuid, integer, integer) to service_role;:90

**2026-10-28d_app_settings.sql** — Tabla app_settings (lectura pública) con editor_design_styles. [Confirmado en código]
  - TABLE public.app_settings:13 · RLS public.app_settings:20 · DROPPOLICY app_settings_lectura_publica on public.app_settings:22 · GRANT select on public.app_settings to anon, authenticated;:28 · INSERT public.app_settings:30

**2026-10-29_editor_categoria_vectores.sql** — Categoría 'Vectores' en editor_categories. [Confirmado en código]
  - INSERT public.editor_categories:8

**2026-10-29b_flash_chat.sql** — side_event_messages / side_event_reactions (solo backend). [Confirmado en código]
  - TABLE public.side_event_messages:15 · TABLE public.side_event_reactions:29 · RLS public.side_event_messages:38 · RLS public.side_event_reactions:39 · REVOKE all on public.side_event_messages from anon, authenticated;:40 · REVOKE all on public.side_event_reactions from anon, authenticated;:41

**2026-10-29c_flash_registro.sql** — side_event_form_responses (solo backend). [Confirmado en código]
  - TABLE public.side_event_form_responses:14 · RLS public.side_event_form_responses:34 · REVOKE all on public.side_event_form_responses from anon, authenticated;:35

**2026-10-30_forms.sql** — Tabla forms ('Mis formularios', RLS por dueño). El backend no la usa directamente. [Confirmado en código]
  - TABLE public.forms:18 · IDX forms_user_idx on public.forms:28 · RLS public.forms:30 · DROPPOLICY forms_dueno_select on public.forms:32 · DROPPOLICY forms_dueno_insert on public.forms:33 · DROPPOLICY forms_dueno_update on public.forms:34 · DROPPOLICY forms_dueno_delete on public.forms:35 · POLICY forms_dueno_select on public.forms:36 · POLICY forms_dueno_insert on public.forms:37 · POLICY forms_dueno_update on public.forms:38 · POLICY forms_dueno_delete on public.forms:39 · REVOKE all on public.forms from anon;:41 · GRANT select, insert, update, delete on public.forms to authenticated;:42

**2026-10-30b_side_events_guests_arrived_at.sql** — side_events_guests.arrived_at. [Confirmado en código]
  - COL+ public.side_events_guests.arrived_at:7

**2026-10-31_wallet_actualizaciones.sql** — wallet_passes, wallet_devices, wallet_registrations, wallet_geocodes (solo backend). [Confirmado en código]
  - TABLE public.wallet_passes:16 · IDX wallet_passes_invitation_idx on public.wallet_passes:35 · IDX wallet_passes_side_idx on public.wallet_passes:36 · IDX wallet_passes_fecha_idx on public.wallet_passes:37 · TABLE public.wallet_devices:39 · TABLE public.wallet_registrations:46 · IDX wallet_registrations_serial_idx on public.wallet_registrations:53 · TABLE public.wallet_geocodes:55 · RLS public.wallet_passes:63 · RLS public.wallet_devices:64 · RLS public.wallet_registrations:65 · RLS public.wallet_geocodes:66 · REVOKE all on public.wallet_passes, public.wallet_devices, public.wallet_registrations, public.wallet_geocodes from a:68

**2026-11-01_storage_pops.sql** — side_events.storage_limit_mb, RPC pop_storage_usage (anon) y comprar_storage_pop (service_role). [Confirmado en código]
  - COL+ public.side_events.storage_limit_mb:14 · FN public.pop_storage_usage:18 · GRANT execute on function public.pop_storage_usage(bigint) to anon, authenticated;:32 · FN public.comprar_storage_pop:36 · REVOKE all on function public.comprar_storage_pop(bigint, integer, integer) from public, anon, authenticated;:86 · GRANT execute on function public.comprar_storage_pop(bigint, integer, integer) to service_role;:87

**2026-11-01b_side_events_public_code.sql** — side_events.public_code / legacy_link_enabled + gen_public_code(). [Confirmado en código]
  - FN public.gen_public_code:20 · COL+ public.side_events.public_code:39 · COL+ public.side_events.legacy_link_enabled:40 · UPDATE public.side_events:44 · UPDATE public.side_events:45 · COL~ public.side_events.public_code:47 · COL~ public.side_events.public_code:48 · IDX side_events_public_code_key on public.side_events:49

**2026-11-11_side_events_rls.sql** — RLS de side_events / side_events_guests (es_admin_activo, puede_gestionar_side_event*), grants por columna, consume_side_event_credits solo authenticated. [Confirmado en código]
  - FN public.es_admin_activo:60 · FN public.puede_gestionar_side_event_fila:77 · FN public.puede_gestionar_side_event:102 · REVOKE all on function public.es_admin_activo() from public;:116 · REVOKE all on function public.puede_gestionar_side_event_fila(uuid, uuid, uuid) from public;:117 · REVOKE all on function public.puede_gestionar_side_event(bigint) from public;:118 · GRANT execute on function public.es_admin_activo() to anon, authenticated;:119 · GRANT execute on function public.puede_gestionar_side_event_fila(uuid, uuid, uuid) to anon, authenticated;:120 · GRANT execute on function public.puede_gestionar_side_event(bigint) to anon, authenticated;:121 · RLS public.side_events:125 · DROPPOLICY side_events_gestion_select on public.side_events:127 · DROPPOLICY side_events_gestion_insert on public.side_events:128 · DROPPOLICY side_events_gestion_update on public.side_events:129 · DROPPOLICY side_events_gestion_delete on public.side_events:130 · DROPPOLICY side_events_solo_gestion_select on public.side_events:131 · DROPPOLICY side_events_solo_gestion_insert on public.side_events:132 · DROPPOLICY side_events_solo_gestion_update on public.side_events:133 · DROPPOLICY side_events_solo_gestion_delete on public.side_events:134 · POLICY side_events_gestion_select on public.side_events:137 · POLICY side_events_gestion_insert on public.side_events:141 · POLICY side_events_gestion_update on public.side_events:148 · POLICY side_events_gestion_delete on public.side_events:154 · POLICY side_events_solo_gestion_select on public.side_events:162 · POLICY side_events_solo_gestion_insert on public.side_events:166 · POLICY side_events_solo_gestion_update on public.side_events:173 · POLICY side_events_solo_gestion_delete on public.side_events:178 · REVOKE all on public.side_events from anon;:187 · REVOKE insert, update on public.side_events from authenticated;:188 · GRANT select, delete on public.side_events to authenticated;:189 · GRANT insert (%s) on public.side_events to authenticated', v_insert);:205 · GRANT update (%s) on public.side_events to authenticated', v_update);:206 · RLS public.side_events_guests:212 · DROPPOLICY side_events_guests_gestion on public.side_events_guests:214 · DROPPOLICY side_events_guests_solo_gestion on public.side_events_guests:215 · POLICY side_events_guests_gestion on public.side_events_guests:217 · POLICY side_events_guests_solo_gestion on public.side_events_guests:222 · REVOKE all on public.side_events_guests from anon;:229 · GRANT select, insert, update, delete on public.side_events_guests to authenticated;:230 · FN public.consume_side_event_credits:237 · REVOKE all on function public.consume_side_event_credits(bigint, integer) from public, anon;:259 · GRANT execute on function public.consume_side_event_credits(bigint, integer) to authenticated;:260

**2026-11-11b_storage_carpetas_pop.sql** — Políticas de storage.objects para carpetas flash-<id> en user_images (puede_carpeta_pop). [Confirmado en código]
  - FN public.puede_carpeta_pop:22 · REVOKE all on function public.puede_carpeta_pop(text) from public;:36 · GRANT execute on function public.puede_carpeta_pop(text) to anon, authenticated;:37 · DROPPOLICY user_images_pop_insert on storage.objects:39 · DROPPOLICY user_images_pop_update on storage.objects:40 · DROPPOLICY user_images_pop_delete on storage.objects:41 · POLICY user_images_pop_insert on storage.objects:43 · POLICY user_images_pop_update on storage.objects:47 · POLICY user_images_pop_delete on storage.objects:52

**2026-11-11c_pops_storage_10mb.sql** — Default de side_events.storage_limit_mb a 10 MB. [Confirmado en código]
  - COL~ public.side_events.storage_limit_mb:11

**2026-11-12_importar_invitados.sql** — RPC importar_invitados (transaccional) y restringe bulk_* a service_role. [Confirmado en código]
  - FN public.importar_invitados:19 · INSERT guests:42 · INSERT side_events_guests:54 · REVOKE execute on function public.importar_invitados(uuid, bigint, jsonb) from public, anon, authenticated;:104 · GRANT execute on function public.importar_invitados(uuid, bigint, jsonb) to service_role;:105 · REVOKE execute on function public.bulk_create_guests(uuid, bigint, text, jsonb) from public, anon, authenticated;:107 · GRANT execute on function public.bulk_create_guests(uuid, bigint, text, jsonb) to service_role;:108 · REVOKE execute on function public.bulk_set_guest_companions(text, jsonb) from public, anon, authenticated;:109 · GRANT execute on function public.bulk_set_guest_companions(text, jsonb) to service_role;:110

**2026-11-12b_pops_en_linea.sql** — side_events.acceso (luego borrada por 2026-11-12c), bucket privado pop-material, pop_storage_usage cuenta el material. [Confirmado en código]
  - COL+ public.side_events.acceso:14 · GRANT update (acceso) on public.side_events to authenticated;:18 · BUCKET(storage.buckets):24 insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) · INSERT storage.buckets:24 · FN public.pop_storage_usage:40 · GRANT execute on function public.pop_storage_usage(bigint) to anon, authenticated;:59

**2026-11-12c_acceso_en_tabla.sql** — Mueve acceso a la tabla side_event_acceso y BORRA la columna side_events.acceso. [Confirmado en código]
  - TABLE public.side_event_acceso:10 · RLS public.side_event_acceso:16 · REVOKE all on public.side_event_acceso from anon;:18 · GRANT select, insert, update, delete on public.side_event_acceso to authenticated;:19 · DROPPOLICY side_event_acceso_gestion on public.side_event_acceso:21 · POLICY side_event_acceso_gestion on public.side_event_acceso:22 · INSERT public.side_event_acceso:28 · COL- public.side_events.acceso:33

**2026-11-12d_whatsapp_freetext_pop.sql** — whatsapp_freetext_dispatches.side_event_id; invitation_id nullable. [Confirmado en código]
  - COL+ public.whatsapp_freetext_dispatches.side_event_id:9 · COL~ public.whatsapp_freetext_dispatches.invitation_id:11

**2026-11-16_guests_seat.sql** — guests.seat. [Confirmado en código]
  - COL+ public.guests.seat:7

**2026-11-16b_tables_rotation.sql** — tables.rotation. [Confirmado en código]
  - COL+ public.tables.rotation:5

**2026-11-23_side_events_guests_rls_rapida.sql** — Políticas de side_events_guests con side_events_que_gestiono() (una evaluación por consulta). [Confirmado en código]
  - FN public.side_events_que_gestiono:23 · REVOKE all on function public.side_events_que_gestiono() from public;:43 · GRANT execute on function public.side_events_que_gestiono() to authenticated;:44 · DROPPOLICY side_events_guests_gestion on public.side_events_guests:46 · DROPPOLICY side_events_guests_solo_gestion on public.side_events_guests:47 · POLICY side_events_guests_gestion on public.side_events_guests:49 · POLICY side_events_guests_solo_gestion on public.side_events_guests:54

**2026-11-23b_side_events_guests_quitar_gestor.sql** — Borra la política side_events_guests_gestor creada a mano en producción. [Confirmado en código]
  - DROPPOLICY side_events_guests_gestor on public.side_events_guests:16

**2026-11-23c_pops_plus_plan.sql** — pops_suscripciones, side_events.pops_plus, RPCs pops_plan_de / pop_es_plus, triggers pops_limite_invitados / pops_limite_formularios. [Confirmado en código]
  - TABLE public.pops_suscripciones:25 · RLS public.pops_suscripciones:36 · DROPPOLICY pops_suscripciones_propia on public.pops_suscripciones:38 · POLICY pops_suscripciones_propia on public.pops_suscripciones:39 · REVOKE all on public.pops_suscripciones from anon, authenticated;:43 · GRANT select on public.pops_suscripciones to authenticated;:44 · COL+ public.side_events.pops_plus:49 · FN public.pops_plan_de:55 · FN public.pop_es_plus:78 · REVOKE all on function public.pops_plan_de(uuid) from public;:94 · REVOKE all on function public.pop_es_plus(bigint) from public;:95 · GRANT execute on function public.pops_plan_de(uuid) to authenticated, service_role;:96 · GRANT execute on function public.pop_es_plus(bigint) to authenticated, service_role;:97 · FN public.pops_limite_invitados:101 · TRIGGER pops_limite_invitados:145 · FN public.pops_limite_formularios:151 · TRIGGER pops_limite_formularios:189

**2026-11-23d_side_events_guardar_backend.sql** — Quita a authenticated el UPDATE de name/url_image/body de side_events (se guarda por el backend). [Confirmado en código]
  - REVOKE update on public.side_events from authenticated;:17 · GRANT update (%s) on public.side_events to authenticated', v_update);:27

**2026-11-24_side_events_archived.sql** — side_events.archived_at; pops_limite_invitados ignora archivados. [Confirmado en código]
  - COL+ public.side_events.archived_at:7 · FN public.pops_limite_invitados:13

**2026-11-25_ventas_paperless.sql** — Plan Paperless en ventas (backfill INSERT ventas / pagos). [Confirmado en código]
  - INSERT public.ventas:24 · INSERT public.pagos:32

**2026-12-01_ventas_por_enviar.sql** — ventas.por_enviar (ventas 'para enviar después'). [Confirmado en código]
  - COL+ public.ventas.por_enviar:15

---

## 3. Rutas / endpoints

Todas las rutas con su prefijo real de `index.js`. "Quién la usa" se verificó con grep en los repos de front locales.

### 3.1 IA / Lia (`/api/ai`, `/api/ai/credits`, `/api/ai/write`, `/api/ai/pdf-info`, `/api/admin/lia`, IA de `/api/guests/import`)
| Método | Ruta completa | Qué hace | Auth / middleware | Quién la usa |
|---|---|---|---|---|
| GET | `/api/ai/credits/packages/list` | Lista `LIA_PACKAGES` (50→50, 100→80, 150→120 créditos I attend) — ai.credits.route.js:9-18 [Confirmado en código] | **Ninguna** (pública) — ai.credits.route.js:16 [Confirmado en código] | vite `src/pages/Lia/Lia.jsx:303,313` [Confirmado en código] |
| POST | `/api/ai/credits/purchase` | Canjea créditos I attend por saldo pagado de Lia vía RPC `canjear_creditos_lia`; solo paquetes de `LIA_PACKAGES`; 402 `NOT_ENOUGH_CREDITS` — ai.credits.route.js:21-49 [Confirmado en código] | `validarAccesoInvitacion` (Bearer de Supabase + dueño / planner asignado / Administration) [Confirmado en código] | vite Lia.jsx:335 [Confirmado en código] |
| GET | `/api/ai/credits/:invitationId` | Saldo de Lia del día con RPC `get_or_create_daily_usage` (crea la fila del día: GET con efecto) — ai.credits.route.js:52-76 [Confirmado en código] | `validarAccesoInvitacion` (lee `req.params.invitationId`, middleware:60-62) [Confirmado en código] | vite Lia.jsx:475 [Confirmado en código] |
| POST | `/api/ai/write` | "Texto con Lia": 1-3 opciones de texto para un campo (`greeting_text`, `greeting_title`, `quote`, `notice`, `rewrite_title`, `rewrite_body`) con Sonnet y `tool_choice` forzado; cobra `consume_lia_credits` — ai.write.route.js:22-141 [Confirmado en código] | `validarAccesoInvitacion` + plan con Lia (`planIncluyeLia`) + saldo > 0 (`get_lia_credits_status`) — :53, 63-74 [Confirmado en código] | vite `Build/PageSections/AiTextPanel.jsx:45`, `LiaRewrite.jsx:32` [Confirmado en código] |
| POST | `/api/ai/pdf-info` | Lee texto (≤ 15,000 chars) y hasta 6 URLs https de páginas del PDF y devuelve datos estructurados del evento (Sonnet, tool `datos_del_evento` forzada); **no** guarda nada ni cobra créditos de Lia; registra `pdf_info` en logs — ai.pdf.route.js:86-168 [Confirmado en código] | `validarAccesoInvitacion` solamente (sin chequeo de plan ni saldo) — :86 [Confirmado en código] | vite `Pdf/leerDatosPdf.js:26` [Confirmado en código] |
| POST | `/api/ai/greeting` | Saludo + resumen (días al evento, mensajes sin leer, cambios 24 h, vistos sin responder), `lia_included` y saldo. No cobra — ai.chat.route.js:624-767 [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite Lia.jsx:519 [Confirmado en código] |
| POST | `/api/ai/chat` | Chat del organizador. `stream=true` (default) → SSE (`intent`, `tool_start/end`, `text`, `block`, `replace`, `done`, `error`); `stream=false` → JSON vía `orchestrate` — ai.chat.route.js:773-1127 [Confirmado en código] | `validarAccesoInvitacion` + plan con Lia (403 `NOT_AVAILABLE`) + saldo > 0 (402 `NO_CREDITS`) — :773, 781-801 [Confirmado en código] | vite Lia.jsx:581 (siempre `stream: true`, :589) [Confirmado en código] |
| POST | `/api/ai/chat/approve` | Aprueba una `ai_pending_actions` (UPDATE atómico pending→executed), revalida pertenencia del invitado / mesa y ejecuta la RPC — ai.chat.route.js:1133-1260 [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite Lia.jsx:684 [Confirmado en código] |
| POST | `/api/ai/chat/reject` | Marca la acción `rejected` (solo si estaba `pending` y es de la invitación) — ai.chat.route.js:1266-1275 [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite Lia.jsx:717 [Confirmado en código] |
| POST | `/api/ai/chat/feedback` | Califica un mensaje (RPC `submit_message_feedback`) tras verificar que el mensaje es de la invitación — ai.chat.route.js:1281-1312 [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite Lia.jsx:765,774 [Confirmado en código] |
| POST | `/api/ai/chat/action-feedback` | Califica una acción (RPC `submit_action_feedback`) — ai.chat.route.js:1318-1345 [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite Lia.jsx:723,749 [Confirmado en código] |
| POST | `/api/ai/guest-chat` | Chat público para invitados con Haiku, SSE, sin tools; datos públicos del evento en el prompt (caché 60 s por invitación) — ai.chat.route.js:1356-1523 [Confirmado en código] | **Pública**; contenida en el handler (ver G) [Confirmado en código] | iattend-events `src/components/Invitation/LiaGuest/LiaGuest.tsx:129` [Confirmado en código] |
| GET | `/api/admin/lia/datos?tablas=conversaciones,logs,uso` | Devuelve **todas** las filas de `ai_conversations`, `ai_agent_logs`, `ai_daily_usage` (paginando de 1000 en 1000) con columnas fijas — controllers/adminLia.js:9-66 [Confirmado en código] | `validarAdmin` (Bearer → `resolveAdminUserId`) — router/adminLia.js:12; middlewares/validar-admin.js:4-16 [Confirmado en código] | vite `pages/Admin/sections/AnaliticaLia.jsx:8`, `catalogoAdminApi.js:60` [Confirmado en código] |
| POST | `/api/guests/import/normalize` | (Legacy) manda toda la lista del Excel a Gemini para normalizarla — guestImport.js:68-145; router/guestImport.js:14 [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` [Confirmado en código] | Solo pestañas con el front viejo (comentario router/guestImport.js:12-13) [Inferido] |
| POST | `/api/guests/import/map` | Gemini (respaldo Haiku) mapea encabezados del Excel a campos (≤ 80 encabezados, ≤ 6 filas de muestra, ≤ 40 valores distintos por columna) — guestImport.js:229-310 [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` [Confirmado en código] | front nuevo de importación [Inferido] |

Montaje: index.js:111 (`/api/ai/credits`, después de `express.json()` en :105), :113 (`/api/ai/write`), :115 (`/api/ai/pdf-info`), :116 (`/api/ai`), :165 (`/api/admin` → adminLia) [Confirmado en código].

### 3.2 Auth legacy, invitaciones, invitados, WhatsApp, correo, fotos, Save the Date
| Método | Ruta completa | Qué hace | Auth / middleware | Quién la usa |
|---|---|---|---|---|
| POST | `/api/auth/new-user` | Alta de usuario **en Mongo** (bcrypt) con `Role` e `Invitations` del body (`controllers/auth.js:176-228`) [Confirmado en código] | Ninguna (`router/auth.js:13`) [Confirmado en código] | `iattend-vite/src/services/apiLogin.js:17` y `iattend-events/src/services/apiLogin.ts:90` definen `onNewUser`, pero ninguno lo importa (grep) [Confirmado en código]: sin consumidor activo |
| POST | `/api/auth/create-user` | Alta **en Supabase Auth** + `profiles` (upsert) + evento `free` si no la crea un admin + plantilla de planner si el rol es planner/Administration (`controllers/auth.js:374-505`). **No toca Mongo** [Confirmado en código] | Pública; un `Role` solo con Bearer de admin (`:388-401`) [Confirmado en código] | vite `components/Auth/Login.jsx:243`, `components/Auth/CreateUser.jsx:57`, `pages/PreviewMood/AuthModal.jsx:59` [Confirmado en código] |
| POST | `/api/auth/ensure-account` | Idempotente: crea `profiles` si falta y un evento `free` si la cuenta es nueva (<30 min), sin rol y sin invitaciones (`controllers/auth.js:319-372`) [Confirmado en código] | **Ninguna**; confía en `userId` del body (`:320`) [Confirmado en código] | vite `context/SessionBridge.jsx`, `helpers/services/saveTheDateDraft.js` [Confirmado en código] |
| PUT | `/api/auth/edit/:id` | Edita usuario Mongo (Name, Email, Password, Role, Invitations, Enterprise) (`controllers/auth.js:231-285`) [Confirmado en código] | `validarJWT` (header `token`), pero **no compara `req.uid` con `:id`** [Confirmado en código] | Solo `iattend-events/src/components/Header/HeaderApp/HeaderApp.tsx:86,100`, componente que nadie importa (grep) [Confirmado en código]: muerto |
| POST | `/api/auth/login` | Login Mongo + bcrypt, devuelve JWT `token` (`controllers/auth.js:46-97`) [Confirmado en código] | Ninguna | `iattend-events/src/services/apiLogin.ts:58` (`onLogin`), sin importadores [Confirmado en código]; repo viejo `iattend---frontend` [Confirmado en código] |
| GET | `/api/auth/renew` | Re-firma el JWT (`controllers/auth.js:103-118`) [Confirmado en código] | `validarJWT` | `apiLogin.ts:34` (`renew_jwt`) sin importadores [Confirmado en código] |
| GET | `/api/auth/` | `user.find({})`: **todos los usuarios Mongo con su hash de contraseña** (`controllers/auth.js:123-134`) [Confirmado en código] | **Ninguna** (`router/auth.js:20`) [Confirmado en código] | `getUSers` en apiLogin (vite/events), sin importadores [Confirmado en código] |
| GET | `/api/auth/user/info` | Usuario Mongo completo por el uid del token (`controllers/auth.js:139-171`) [Confirmado en código] | `validarJWT` | Sin consumidor (grep `user/info` vacío) [Confirmado en código] |
| POST | `/api/invitation/create-from-preview` | Inserta invitación desde la vista previa; plan solo `pro`/`lite`/null, beneficios de `planEntitlements` (`controllers/invitation.js:254-299`) [Confirmado en código] | `conSesion` + `soloParaSiMismo('user_id')` + `previewSinPlan` (no admin → plan null) (`router/invitation.js:63`) [Confirmado en código] | vite `pages/PreviewMood/PreviewMoodPage.jsx:172` [Confirmado en código] |
| PATCH | `/api/invitation/set-plan` | Fija plan (`pro` o, cualquier otro valor, `lite`), beneficios y `active=true` (`controllers/invitation.js:301-325`) [Confirmado en código] | `validarAdmin` (`router/invitation.js:65`) [Confirmado en código] | Sin consumidor (grep) [Confirmado en código] |
| PATCH | `/api/invitation/update-active` | `invitations.active` (`controllers/invitation.js:4-32`) [Confirmado en código] | `validarAdmin` (`:66`) [Confirmado en código] | Sin consumidor (grep) [Confirmado en código] |
| PATCH | `/api/invitation/update-credits` | Sobrescribe `invitations.credits` (`controllers/invitation.js:34-62`) [Confirmado en código] | `validarAdmin` (`:69`) [Confirmado en código] | vite `pages/Admin/catalogoAdminApi.js` [Confirmado en código] |
| PATCH | `/api/invitation/update-data` | Sobrescribe `invitations.data` (`controllers/invitation.js:64-92`) [Confirmado en código] | `validarAccesoInvitacionPor(req.body.id)` (`:21,70`) [Confirmado en código] | vite `modules/Invitation/Build/PageSections/BuildPage.jsx` [Confirmado en código] |
| PATCH | `/api/invitation/update-fields` | name, label, phone_number, owners, url_image (`controllers/invitation.js:95-138`) [Confirmado en código] | ídem (`:71`) [Confirmado en código] | vite `modules/Header/Header.jsx` [Confirmado en código] |
| PATCH | `/api/invitation/add-owner` | Agrega un nombre a `owners` (`controllers/invitation.js:141-193`) [Confirmado en código] | ídem (`:72`) [Confirmado en código] | vite `pages/Admin/sections/EventosSection.jsx` [Confirmado en código] |
| PATCH | `/api/invitation/remove-owner` | Quita `owners[index]` (`controllers/invitation.js:196-251`) [Confirmado en código] | ídem (`:73`) [Confirmado en código] | vite `EventosSection.jsx` [Confirmado en código] |
| POST | `/api/invitation/save-preview` | Inserta invitación **plan `pro`** inline (`router/invitation.js:77-109`) [Confirmado en código] | `validarAdmin` [Confirmado en código] | Sin consumidor (vite usa solo el PATCH) [Confirmado en código] |
| PATCH | `/api/invitation/save-preview/:id` | Sobrescribe `data` + `updated_at` (`router/invitation.js:111-124`) [Confirmado en código] | `validarAccesoInvitacionPor(req.params.id)` [Confirmado en código] | vite `PreviewMoodPage.jsx:154` [Confirmado en código] |
| POST | `/api/invitation/create-free` | `createInvitationWithPlan(userId, plan, …)` (`router/invitation.js:126-148`) [Confirmado en código] | `conSesion` + `soloParaSiMismo('userId')` + `soloPlanFree` (no admin → solo `free`) [Confirmado en código] | vite `components/Payment/functions.js:120`, `pages/Board/PlannerLayout.jsx`, `pages/Admin/sections/UsuariosSection.jsx`, `helpers/services/saveTheDateDraft.js` [Confirmado en código] |
| POST | `/api/invitations/:id/confirmacion-publica` | Invitación `type='open'`: crea titular + ≤10 acompañantes en `guests` con estado `confirmado` y código de 6 caracteres de `crypto` (`router/invitationPublic.js:49-126`) [Confirmado en código] | **Pública**; límite por IP en memoria 30 / 10 min (`:24-38`) [Confirmado en código] | events `components/Invitation/Confirm/Confirm.tsx`, `InvitationDock.tsx` [Confirmado en código] |
| PATCH | `/api/invitations/:invitationId/acceso` | Cambia `type` a `open`/`closed` (candado) (`router/invitationPublic.js:133-152`) [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite `modules/Header/Header.jsx:335` [Confirmado en código] |
| DELETE | `/api/save-the-date/:invitationId/reactions/:reactionId` | Borra un mensaje/emoji del Save the Date tras revisar que sea de esa invitación (`router/saveTheDate.js:11-42`) [Confirmado en código] | `validarAccesoInvitacion` [Confirmado en código] | vite `modules/SaveTheDate/SaveTheDatePage.jsx:262` [Confirmado en código] |
| POST | `/api/storage/adopt-temp` | Mueve `temp/<id>/…` del bucket `user_images` a `<invitationID>/…` (`router/storage.js:81-117`) [Confirmado en código] | **Ninguna**; solo valida formato y que la invitación exista [Confirmado en código] | vite `helpers/services/saveTheDateDraft.js` [Confirmado en código] |
| POST | `/api/storage/temp-sweep` | Borra carpetas de `temp/` cuyo archivo más nuevo tenga >24 h (`router/storage.js:21-55,119-126`) [Confirmado en código] | **Ninguna** (acotado a `temp/`) [Confirmado en código] | vite `saveTheDateDraft.js` [Confirmado en código] |
| POST | `/api/photos/upload` | Sube imagen (multer en memoria, 3 MB) a bucket `event-photos` como `.webp` e inserta `event_photos`; máx. 10 por `guest_name` (`router/photos.js:15-104`) [Confirmado en código] | **Pública** [Confirmado en código] | events `components/Invitation/CameraView/CameraView.tsx:158` [Confirmado en código] |
| GET | `/api/photos/likes/event/:event_id` | Likes de todas las fotos del evento (`router/photos.js:107-132`) [Confirmado en código] | Pública | vite `components/PhotoWall/PhotoWall.jsx:78`, events `PhotoWall.tsx:205` [Confirmado en código] |
| GET | `/api/photos/:event_id` | Fotos del evento (`router/photos.js:135-152`) [Confirmado en código] | Pública | events `PhotoWall.tsx:192` [Confirmado en código] |
| POST | `/api/photos/:photo_id/like` | Toggle like por `guest_name` (`router/photos.js:155-190`) [Confirmado en código] | **Pública** | events `PhotoWall.tsx:310` [Confirmado en código] |
| DELETE | `/api/photos/:photo_id` | Borra archivo + fila; el evento puede ser invitación o side event/Pop (`router/photos.js:196-244`) [Confirmado en código] | Bearer + `puedeGestionar` sobre `duenosDeEvento` [Confirmado en código] | vite `PhotoWall.jsx:127` [Confirmado en código] |
| POST | `/api/whats` | Reenvía a Graph API el `payload` del cliente (plantilla) y registra en `invitation_message_dispatches` (`controllers/whatsapp.js:7-95`) [Confirmado en código] | `validarAccesoEvento` (`router/whatsapp.js:13`) [Confirmado en código] | vite `GuestManagement/GuestsPage.jsx:983`, `SideEvents/SideEvents.jsx:2131` [Confirmado en código] |
| POST | `/api/whats/reminders` | Recordatorio individual: Graph API + `invitation_reminder_dispatches` + contador `reminder_count`/`last_reminder_at` en `guests` o `side_events_guests` (`controllers/whatsapp.js:103-219`) [Confirmado en código] | `validarAccesoEvento` (`:14`) [Confirmado en código] | vite `GuestsPage.jsx:1146`, `SideEvents.jsx:712` (plantilla `reminder`) [Confirmado en código] |
| POST | `/api/whats/reminders/bulk` | Lote de recordatorios del banco: valida plantilla activa, toma teléfono/nombre de la base, solo titulares +52, sin repetir en 20 h; crea lote `kind='reminder'` y responde 202 (`controllers/reminderTemplates.js:254-379`) [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` (`:17`) [Confirmado en código] | vite `GuestsPage.jsx`, `SideEvents.jsx` [Confirmado en código] |
| POST | `/api/whats/bulk` | Lote de invitaciones (≤500 items con payload del cliente), 202 y worker en segundo plano (`controllers/whatsapp.js:225-309`) [Confirmado en código] | `validarAccesoEvento` (`:18`) [Confirmado en código] | vite `GuestsPage.jsx`, `SideEvents.jsx` [Confirmado en código] |
| POST | `/api/whats/freetext` | Texto libre a `to` y registro en `whatsapp_freetext_dispatches` (con `side_event_id` si es Pop) (`controllers/whatsapp.js:345-402`) [Confirmado en código] | `validarAccesoEvento` (`:19`) [Confirmado en código] | vite `WhatsappMessages/OpenChat/OpenChat.jsx`, `SideEvents/useBuzonPop.js`, etc. [Confirmado en código] |
| POST | `/api/whats/conversaciones` | Buzón de un Pop armado desde envíos + entrantes + salientes (`controllers/conversacionesPop.js:64-120`) [Confirmado en código] | `validarAccesoEvento` (`:21`) [Confirmado en código] | vite `SideEvents/useBuzonPop.js`, `BuzonPop.jsx` [Confirmado en código] |
| POST | `/api/whats/conversaciones/leidos` | Marca `whatsapp_incoming_messages.read=true` de un teléfono del Pop (`controllers/conversacionesPop.js:123-142`) [Confirmado en código] | `validarAccesoEvento` (`:22`) [Confirmado en código] | vite `useBuzonPop.js` [Confirmado en código] |
| GET | `/api/whats/media/:mediaId` | Proxy de media de Meta (stream) con el token de negocio (`controllers/whatsappWebhook.js:449-476`) [Confirmado en código] | **Ninguna, a propósito** (`router/whatsapp.js:23-25`) [Confirmado en código] | vite `OpenChat/OpenChat.jsx:17` [Confirmado en código] |
| GET | `/api/webhook/whatsapp` | Verificación de Meta (`hub.verify_token` vs `WA_WEBHOOK_VERIFY_TOKEN`) (`controllers/whatsappWebhook.js:11-30`) [Confirmado en código] | Token de verificación | Meta [Inferido] |
| POST | `/api/webhook/whatsapp` | Estados de envío + mensajes entrantes + detector de links de Instagram para `prospectos_ig` (`controllers/whatsappWebhook.js:417-445`) [Confirmado en código] | **Sin verificación de firma** [Confirmado en código] | Meta [Inferido] |
| GET | `/api/admin/reminder-templates` | Lista todas las plantillas + `VARIABLES` (`controllers/reminderTemplates.js:115-123`) [Confirmado en código] | `validarAdmin` (`router/adminReminderTemplates.js:18`) [Confirmado en código] | vite `pages/Admin/reminderTemplatesAdminApi.js` [Confirmado en código] |
| POST | `/api/admin/reminder-templates` | Crea plantilla (valida slug, variables, botón, imagen, sugerencia) (`:125-151`) [Confirmado en código] | `validarAdmin` (`:19`) [Confirmado en código] | ídem |
| POST | `/api/admin/reminder-templates/reorder` | Reescribe `sort_order` 1..n (`:189-203`) [Confirmado en código] | `validarAdmin` (`:20`) [Confirmado en código] | ídem |
| PATCH | `/api/admin/reminder-templates/:id` | Edita (`:153-180`) [Confirmado en código] | `validarAdmin` (`:21`) [Confirmado en código] | ídem |
| DELETE | `/api/admin/reminder-templates/:id` | Borra (hard delete) (`:182-186`) [Confirmado en código] | `validarAdmin` (`:22`) [Confirmado en código] | ídem |
| POST | `/api/mail/send-mail` | Manda cualquier `{to, subject, html}` desde la cuenta Gmail de I attend (`controllers/mailer.js:33-48`) [Confirmado en código] | **Ninguna** (`router/mailer.js:6`) [Confirmado en código] | `iattend-next/src/app/api/colaboradores/route.ts:96` (servidor), repo viejo `iattend---frontend/src/services/apiGuests.js` [Confirmado en código] |
| POST | `/api/mail/send-gift` | Correo de regalo con `giftEmailTemplate` (`controllers/mailer.js:50-65`) [Confirmado en código] | **Ninguna** (`router/mailer.js:7`) [Confirmado en código] | Sin consumidor (grep `send-gift` vacío) [Confirmado en código] |
| POST | `/api/guests/import/normalize` | Toda la lista a Gemini para normalizar (camino viejo) (`controllers/guestImport.js:70-146`) [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` (`router/guestImport.js:14`) [Confirmado en código] | Sin consumidor en vite (grep `guests/import/` solo da confirm, desde-evento, eventos, existentes, map) [Confirmado en código] |
| POST | `/api/guests/import/map` | Encabezados + ≤6 filas + valores distintos a Gemini, respaldo Haiku; devuelve mapeo de columnas (`controllers/guestImport.js:229-311`) [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` (`:15`) [Confirmado en código] | vite `GuestManagement/Importar/*` [Confirmado en código] |
| POST | `/api/guests/import/existentes` | Nombre y teléfono de los invitados del evento (≤10 000) (`controllers/guestImport.js:316-329`) [Confirmado en código] | `validarAccesoEvento` (`:16`) [Confirmado en código] | vite `Importar/ImportarInvitados.jsx:95` [Confirmado en código] |
| POST | `/api/guests/import/confirm` | RPC `importar_invitados` (≤3 000 filas), respaldo `bulk_create_guests` + `bulk_set_guest_companions` (`controllers/guestImport.js:342-432`) [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` (`:17`) [Confirmado en código] | vite Importar [Confirmado en código] |
| POST | `/api/guests/import/eventos` | Eventos del organizador (dueño o planner) con número de invitados (`controllers/importarDeEvento.js:22-85`) [Confirmado en código] | `validarAccesoEvento` (`:22`) [Confirmado en código] | vite `GuestsImportPage.jsx:31`, `SideEvents.jsx:481` [Confirmado en código] |
| POST | `/api/guests/import/desde-evento` | Invitados de un evento origen, revisando que también sea suyo (`controllers/importarDeEvento.js:87-130`) [Confirmado en código] | `validarAccesoEvento` + `soloPopPlus` (`:23`) [Confirmado en código] | vite `ImportarInvitados.jsx:140` [Confirmado en código] |

Nota de montaje: `/api/storage` se monta dos veces (`index.js:112` → `router/storage.route.js` y `index.js:145` → `router/storage.js`); las rutas no chocan (`storage.route.js` tiene `/package`, `/pop-upgrade`, `/pop-material/*`, `/upgrade`) [Confirmado en código]. `/api/guests/import` usa `express.json({limit:'5mb'})` antes del parser global (`index.js:102`) [Confirmado en código].

### 3.3 Pagos, planes, ventas, vendedores, prospectos, Pops+

#### A.1 `/api/payment` (controllers/payment.js, se exporta como router; index.js:120)
Ningún endpoint de este router exige sesión. `descuentoParaCheckout(req)` (helpers/plannerBenefits.js:61-78) lee el Bearer **si viene**, solo para aplicar el cupón de planner. [Confirmado en código]

| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| POST | `/api/payment/create-checkout` | Checkout `mode: payment` para una invitación existente (`invitationId`, `priceId`): créditos, side event, plan o upgrade. Rama Pop: `sideEventId` sin `invitationId` → solo price de tipo `credits`, valida que el side event no tenga `invitation_id` (payment.js:44-70). Upgrade: si `PRODUCTS[priceId].desde` no coincide con `invitations.plan` → 409 `UPGRADE_NO_APLICA` (payment.js:82-95). Side event suelto: 403 `SIDE_EVENTS_NOT_ALLOWED` si el plan no tiene `can_buy_side_events` (payment.js:99-113). **No valida que el priceId sea de una lista** fuera de esas dos reglas (payment.js:118-140). | Ninguna [Confirmado en código] | iattend-vite `components/Payment/functions.js:50,73`, `pages/Dashboard/Upsell/useMejorarPlan.js:30`, `PlansModal.jsx` [Confirmado en código] |
| POST | `/api/payment/create-checkout-invitation` | Checkout de plan para crear invitación nueva; datos de la invitación van a metadata (`userId,userEmail,name,phoneNumber,label,plan,owners`) (payment.js:155-199). Precio vía `resolverPrecioDePlan` (contado: `PLAN_PRICES` o `plans.stripe_price_id`; a meses: `lookupKey`) (payment.js:21-29). | Ninguna [Confirmado en código] | iattend-vite `Payment/functions.js:86` [Confirmado en código] |
| POST | `/api/payment/create-checkout-plan` | Igual pero con `userId` suelto en body (payment.js:201-241). | Ninguna [Confirmado en código] | iattend-vite `Payment/functions.js:105` [Confirmado en código] |
| POST | `/api/payment/create-checkout-preview` | Guarda `previewData` en `checkout_queue` (`createCheckoutQueue`) y crea Checkout con `metadata.queueId`; `successUrl`/`cancelUrl` salen del body sin validar (payment.js:243-286). | Ninguna [Confirmado en código] | iattend-vite `pages/Checkout/CheckoutPage.jsx:152`, `pages/PreviewMood/PublishModal.jsx:111` [Confirmado en código] |
| POST | `/api/payment/create-checkout-gift` | Checkout de regalo: `metadata.giftType='gift'`, `giftEmail`, `senderName`, `recipientName`, `giftMessage` (≤490). `priceId` sin validar (payment.js:288-323). | Ninguna [Confirmado en código] | iattend-vite `Payment/functions.js:131` [Confirmado en código] |
| POST | `/api/payment/create-free` | `createInvitationWithPlan(userId, plan, …)` con `userId` y `plan` **del body** (payment.js:325-345). | **Ninguna** [Confirmado en código] | Ninguno: vite usa `/api/invitation/create-free`; la URL de payment está comentada en `Payment/functions.js:121` [Confirmado en código] |
| GET | `/api/payment/prices` | Lista los 100 prices activos de Stripe con su producto (payment.js:347-372). | Ninguna [Confirmado en código] | iattend-vite `Payment/functions.js:6` [Confirmado en código] |
| POST | `/api/payment/webhook` | Webhook de Stripe, inline en index.js:59-97, `express.raw`, antes de `express.json()` (index.js:105). | Firma `stripe-signature` + `STRIPE_WEBHOOK_SECRET` (index.js:63-76) [Confirmado en código] | Stripe [Confirmado en código] |

#### A.2 Pagos / cobranza de vendedores (`/api/pagos`, router/pagos.js; index.js:151)
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| GET | `/api/pagos?venta_id=` | Historial de abonos de una venta con link firmado (1 h) al comprobante (controllers/pagos.js:83-137). | `validarVendedorOAdmin` (router/pagos.js:17); vendedor solo sus ventas (pagos.js:106) [Confirmado en código] | iattend-vite `modules/Sales/salesApi.js`, `pages/Admin/salesAdminApi.js` [Confirmado en código] |
| POST | `/api/pagos` | Registra abono (`metodo` ∈ transferencia/stripe/efectivo/otro) y devuelve saldo de la vista `ventas_saldo` (pagos.js:8-81). | Igual (router/pagos.js:18) [Confirmado en código] | mismos [Confirmado en código] |
| POST | `/api/pagos/:pago_id/comprobante` | Sube comprobante (imagen → webp q55 con sharp, o PDF; 15 MB) a bucket `comprobantes-pago` en `{venta_id}/{pago_id}.{ext}` (pagos.js:139-207; router/pagos.js:12-19). | Igual [Confirmado en código] | mismos [Inferido] |

#### A.3 Catálogo de planes (router/plans.js; index.js:160,168)
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| GET | `/api/plans` | Catálogo con precio de Stripe (caché 5 min) e `installments` (precio a meses), `Cache-Control: max-age=60`; quita `updated_by`/`created_at` (controllers/plans.js:42-56). | Ninguna [Confirmado en código] | iattend-vite `hooks/usePlans.js`, `PublishModal.jsx`; iattend-next `src/lib/plans.ts` [Confirmado en código] |
| GET | `/api/admin/plans` | Catálogo fresco + conteo de invitaciones por plan (plans.js:62-85). | `validarAdmin` + `validarDuenio` (router/plans.js:20) [Confirmado en código] | iattend-vite `pages/Admin/plansAdminApi.js` [Confirmado en código] |
| PATCH | `/api/admin/plans/:id` | Edita plan (valida tipos, verifica `stripe_price_id` contra Stripe, recalcula `is_public`), invalida caché y revalida landing (plans.js:114-226). | `validarAdmin` + `validarDuenio` (router/plans.js:21) [Confirmado en código] | mismo [Confirmado en código] |

#### A.4 Ventas de vendedores (`/api/ventas`, router/ventas.js; index.js:149)
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| GET | `/api/ventas/check-url?url=` | ¿Está libre `invitations.name`? (controllers/ventas.js:75-98). | **Ninguna** (router/ventas.js:12) [Confirmado en código] | `modules/Sales/salesApi.js` [Confirmado en código] |
| GET | `/api/ventas/check-cliente?correo=` | ¿Existe perfil con ese correo? devuelve `full_name` (ventas.js:18-41). | `validarVendedorJWT` [Confirmado en código] | salesApi.js [Confirmado en código] |
| GET | `/api/ventas/clientes?q=` | Busca perfiles por nombre/correo (≤15) (ventas.js:43-73). | `validarVendedorJWT` [Confirmado en código] | salesApi.js [Confirmado en código] |
| POST | `/api/ventas` | Crea venta: valida evento/plan (PRO/Lite)/descuento ≤ `vendedores.descuento_max_pct`; resuelve o crea usuario Supabase (contraseña aleatoria), crea invitación con `planEntitlements`, inserta `ventas`, rollback manual, correo de bienvenida (ventas.js:100-359). Con `enviar_despues: true` → `crearVentaPorEnviar` (solo pago, `por_enviar=true`) (ventas.js:376-406). | `validarVendedorJWT` [Confirmado en código] | salesApi.js, `VendorNewSale.jsx` [Confirmado en código] |
| POST | `/api/ventas/:venta_id/enviar` | Completa venta "por enviar": `crearEventoDeCliente`, liga invitación con update condicionado `por_enviar=true`, correo si cliente existente (ventas.js:413-470). | `validarVendedorJWT`; solo el vendedor dueño (ventas.js:424) [Confirmado en código] | salesApi.js [Confirmado en código] |

#### A.5 Vendedores (`/api/vendedores`, router/vendedores.js; index.js:147)
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| POST | `/api/vendedores/login` | Login con `codigo_acceso` de 6 dígitos → JWT de vendedor `{vendedorId, tipo}` 24 h (controllers/vendedores.js:7-44; helpers/jwt.js:24-43). | Ninguna, **sin rate limit** [Confirmado en código] | salesApi.js [Confirmado en código] |
| GET | `/api/vendedores/me/resumen` | Ventas mes/totales (vista `vendedores_metricas`) + comisión generada/pagada/pendiente del mes (vendedores.js:46-92). | `validarVendedorJWT` [Confirmado en código] | salesApi.js [Confirmado en código] |
| GET | `/api/vendedores/me/ventas` | Ventas del vendedor + saldo (`ventas_saldo`); tolera falta de columna `por_enviar` (42703) (vendedores.js:94-166). | `validarVendedorJWT` [Confirmado en código] | salesApi.js [Confirmado en código] |

#### A.6 Prospectos de Instagram (`/api/prospectos`, router/prospectos.js; index.js:148)
Todo pasa por `validarProspectosAuth` (router/prospectos.js:19): `vendor-token`, o Bearer de Supabase con `profiles.role` = `Administration` (admin) o `sales` (se liga a `vendedores` por email) (middlewares/validarProspectosAuth.js:11-75). [Confirmado en código]

| Método | Ruta | Qué hace | Restricción extra | Consumidor |
|---|---|---|---|---|
| GET | `/api/prospectos` | Todos los prospectos con vendedor (controllers/prospectos.js:17-36) | solo admin [Confirmado en código] | iattend-vite `modules/Prospectos/prospectosApi.js` [Confirmado en código] |
| GET | `/api/prospectos/mis-prospectos` | Los del vendedor, sin `sin_asignar` (prospectos.js:38-59) | solo vendedor [Confirmado en código] | idem [Confirmado en código] |
| PATCH | `/api/prospectos/:id/asignar` | Asigna vendedor, estado `asignado`, correo opcional (`notificar`) (prospectos.js:61-116) | solo admin [Confirmado en código] | idem [Inferido] |
| PATCH | `/api/prospectos/:id/estado` | Cambia estado (lista `ESTADOS_VALIDOS`), `motivo_finalizado` obligatorio al finalizar (prospectos.js:118-171) | vendedor solo los suyos y no puede volver a `sin_asignar` [Confirmado en código] | idem [Inferido] |
| POST | `/api/prospectos/:id/solicitar-activacion` | Correo al admin pidiendo iniciar la conversación en IG (prospectos.js:224-271) | solo vendedor dueño, estado `asignado` [Confirmado en código] | idem [Confirmado en código] |
| PATCH | `/api/prospectos/:id` | Edita notas/favorito/email/teléfono/post_contexto/nivel_interes (prospectos.js:176-220) | vendedor solo los suyos [Confirmado en código] | idem [Inferido] |

#### A.7 Admin de ventas y Stripe (`/api/admin`, router/adminVentas.js, router/adminStripe.js; index.js:152,164)
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| GET | `/api/admin/ventas` | Lista ventas (filtros mes/año/vendedor/plan/estado_pago) con saldo, comprobantes pendientes y comisión de Stripe; **antes concilia comisiones de Stripe pendientes** (controllers/adminVentas.js:13-130, l.46) | `validarAdmin` [Confirmado en código] | iattend-vite `pages/Admin/salesAdminApi.js`, `sections/AnaliticaPromedio.jsx` [Confirmado en código] |
| POST | `/api/admin/ventas` | Alta manual de venta para invitación o Pop (`side_event_id` → plan `Flash`), una por evento (adminVentas.js:262-352) | `validarAdmin` [Confirmado en código] | salesAdminApi.js [Confirmado en código] |
| PATCH | `/api/admin/ventas/:venta_id` | Edita precio/plan/vendedor/metodo_pago (adminVentas.js:132-171) | `validarAdmin` [Confirmado en código] | idem [Inferido] |
| GET | `/api/admin/pagos` | Ventas con abonos sin comprobante (vista `ventas_comprobante_pendiente`) (adminVentas.js:354-401) | `validarAdmin` [Confirmado en código] | idem [Confirmado en código] |
| GET | `/api/admin/vendedores` | Lista vendedores **incluido `codigo_acceso`** + `user_id` de su cuenta por email (adminVentas.js:403-432) | `validarAdmin` [Confirmado en código] | idem [Confirmado en código] |
| POST | `/api/admin/vendedores` | Crea vendedor con PIN único (5 intentos) y opcionalmente cuenta Supabase con **el PIN como contraseña**, perfil `role: 'sales'`, re-upsert a los 3 s (adminVentas.js:434-540) | `validarAdmin` [Confirmado en código] | idem [Confirmado en código] |
| PATCH | `/api/admin/vendedores/:vendedor_id` | Edita vendedor (no toca PIN; no deja volver/salir de `ecommerce`) (adminVentas.js:546-607) | `validarAdmin` [Confirmado en código] | idem [Confirmado en código] |
| GET | `/api/admin/invitaciones-disponibles?q=` | Invitaciones y Pops sin venta para el alta manual (adminVentas.js:177-260) | `validarAdmin` [Confirmado en código] | idem [Confirmado en código] |
| GET | `/api/admin/stripe/resumen` | Saldo, depósitos, 25 cargos, disputas abiertas, checkouts expirados 14 días (controllers/adminStripe.js:28-108) | `validarAdmin` + `validarDuenio` (router/adminStripe.js:15) [Confirmado en código] | iattend-vite `pages/Admin/stripeAdminApi.js:15` [Confirmado en código] |
| GET | `/api/admin/stripe/comisiones?anio&mes` | Comisiones de Stripe del mes por día en hora CDMX (adminStripe.js:113-147) | `validarAdmin` (router/adminStripe.js:18) [Confirmado en código] | **No encontré consumidor** en iattend-vite/src (grep `stripe/comisiones`) [Inferido] |
| POST | `/api/admin/usuarios/:user_id/pops-prueba` | Activa/quita prueba gratis de Pops+ (`activarPrueba`/`quitarPrueba`) (router/adminUsuarios.js:22-35) | `validarAdmin` [Confirmado en código] | (fuera de mi área; consumidor no verificado) [Sin confirmar] |

#### A.8 Otros
| Método | Ruta | Qué hace | Auth | Consumidor |
|---|---|---|---|---|
| GET | `/api/comprar/:productKey` | Crea Checkout de un producto de `CATALOGO` (solo los que tienen `priceId`), metadata `{origen:'comprar', productKey, priceId}`; regresa al `Origin` permitido o `CLIENT_URL` (router/comprar.js:19-46). El webhook no activa nada (solo revisión MSI). | Ninguna [Confirmado en código] | iattend-vite `pages/Precios/ComprarPage.jsx` (ruta `/comprar/:clave` en `router/AppRouter.jsx`) [Confirmado en código] |
| GET | `/api/configuracion-pagos` | Datos de transferencia (banco, CLABE, titular) y `stripe_links` por plan desde `configuracion_pagos` activos (controllers/configuracionPagos.js:4-35) | `validarVendedorOAdmin` (router/configuracionPagos.js:12) [Confirmado en código] | salesApi.js [Confirmado en código] |
| POST | `/api/pops/suscripcion/checkout` | Checkout `mode: subscription` de Pops+ (price por lookup key), reusa customer, `client_reference_id`+`metadata.userId`; 409 `YA_PLUS` (router/popsSuscripcion.js:36-66) | Bearer Supabase (`conSesion` → `usuarioDeSesion`, popsSuscripcion.js:24-34) [Confirmado en código] | iattend-vite `pages/Board/PopsApp/suscripcionPlus.js` [Confirmado en código] |
| POST | `/api/pops/suscripcion/portal` | Sesión del Billing Portal (config `PORTAL_CONFIG`) (popsSuscripcion.js:68-84) | Bearer [Confirmado en código] | idem [Confirmado en código] |
| GET | `/api/pops/suscripcion/pagos` | Suscripción, tarjeta y 24 facturas leídas de Stripe (popsSuscripcion.js:98-150) | Bearer [Confirmado en código] | iattend-vite `PopsApp/PopsAppPagos.jsx` [Confirmado en código] |

### 3.4 Pops / side events, lector, planner, storage, Apple Wallet
| Método | Ruta completa | Qué hace | Auth / middleware | Quién la usa |
|---|---|---|---|---|
| GET | /api/side-events/:clave/asistentes | Confirmados (primer nombre, iniciales, avatar) de un Pop con `showAttendees` (`router/sideEventPublic.js:71-106`) [Confirmado en código] | Pública | events `SideEvent/Asistentes/datosAsistentes.ts`, vite `SideEvents/datosAsistentes.js` [Confirmado en código] |
| POST | /api/side-events/:clave/confirmacion-publica | Alta titular+acompañantes en evento `type='open'` (`sideEventPublic.js:110-181`) [Confirmado en código] | Pública; límite 30/10 min por IP (Map propio) | events `SideEvent.tsx`, vite `SideEvents.jsx` [Confirmado en código] |
| GET | /api/side-events/:clave/chat | Mensajes paginados (50) + autores + reacciones (`sideEventChat.js:130-180`) [Confirmado en código] | `x-codigo-invitado` de confirmado | events `Chat/useChatPop.ts` [Confirmado en código] |
| POST | /api/side-events/:clave/chat | Enviar mensaje (`:183-202`) [Confirmado en código] | Código confirmado; 20/min | idem |
| POST | /api/side-events/:clave/chat/:msgId/reaccion | Prende/apaga reacción (`:205-231`) [Confirmado en código] | Código confirmado; 60/min | idem |
| GET | /api/side-events/:id/chat-moderacion | Últimos 100 con nombre completo (`:236-271`) [Confirmado en código] | Bearer organizador (dueño/planner/Admin) | vite `Workspace/useMensajesChat.js` [Confirmado en código] |
| DELETE | /api/side-events/:id/chat/:msgId | Oculta mensaje (`:274-291`) [Confirmado en código] | Bearer organizador | vite `InteractionMenu.jsx` [Inferido] |
| POST | /api/side-events/:id/chat/:msgId/restaurar | Deshace borrado (`:294-311`) [Confirmado en código] | Bearer organizador | vite `InteractionMenu.jsx` [Confirmado en código] |
| GET | /api/side-events/:clave/registro | Miembros y respuestas del pase (`sideEventForm.js:202-220`) [Confirmado en código] | `x-codigo-invitado` confirmado o `x-token-registro` | events `Registro/useEstadoRegistro.ts` [Confirmado en código] |
| POST | /api/side-events/:clave/registro/:guestId | Guarda respuestas + folio (`:223-266`) [Confirmado en código] | Igual; 30/min por miembro | events `Registro/RegistroCard.tsx` [Confirmado en código] |
| POST | /api/side-events/:clave/registro/:guestId/despues | Link propio para acompañante (`:270-289`) [Confirmado en código] | Solo con código (no token) | events `RegistroCard.tsx` [Confirmado en código] |
| GET | /api/side-events/:id/registro-respuestas | Todas las respuestas (lista/Excel) (`:292-331`) [Confirmado en código] | Bearer organizador | vite `Formularios/useFormularios.js` [Confirmado en código] |
| GET | /api/side-events/:clave/invitado | Invitado + acompañantes por código (`sideEventInvitado.js:69-77`) [Confirmado en código] | `x-codigo-invitado`; 60/min IP | events `SideEvent.tsx` [Confirmado en código] |
| POST | /api/side-events/:clave/respuesta | Confirmar/rechazar pase (`:83-114`) [Confirmado en código] | Código; 30/min IP | events `SideEvent.tsx` |
| POST | /api/side-events/:clave/avatar | Emoji/color (`:117-128`) [Confirmado en código] | Código | events `SideEvent.tsx` |
| GET | /api/side-events/:clave/acceso | Enlace/códigos/material firmados (`sideEventAcceso.js:77-95`) [Confirmado en código] | Abierto si `onlyConfirmed=false`; si no código confirmado/asistente o Bearer organizador; 60/min IP | events `Layout/TarjetaAcceso.tsx`, `helpers/acceso.ts` [Confirmado en código] |
| POST | /api/side-events/:id/guardar | Guarda `name`/`url_image`/`body`; 402 `POPS_PLUS` si Free usa funciones Plus (`sideEventGuardar.js:55-87`) [Confirmado en código] | `validarAccesoEvento` (Bearer) | vite `SideEvents/guardarSideEvent.js` [Confirmado en código] |
| GET | /api/side-events/:id/plan | `{ plus, prueba }` (`sideEventGuardar.js:90-112`) [Confirmado en código] | `validarAccesoEvento` | vite `PlanPops/planPopsUI.js` [Confirmado en código] |
| POST | /api/side-events/:id/archivar | `archived_at` on/off (`sideEventArchivo.js:53-73`) [Confirmado en código] | `validarAccesoEvento` + solo Pop | vite `PopsApp/PopsAppMisPops.jsx` [Confirmado en código] |
| DELETE | /api/side-events/:id | Borra invitados y el Pop (`sideEventArchivo.js:75-95`) [Confirmado en código] | `validarAccesoEvento` + solo Pop | vite `PopsAppMisPops.jsx` [Inferido] |
| GET | /api/lector/pop/:id | Lista confirmados/asistentes (`router/lectorPop.js:50-62`) [Confirmado en código] | `x-clave-lector` (4 chars derivados del id); 120/min IP | vite `Scanner/ScannerPage.jsx` [Confirmado en código] |
| POST | /api/lector/pop/:id/llegadas | Marca/desmarca llegada (≤60) (`lectorPop.js:66-84`) [Confirmado en código] | `x-clave-lector` | idem |
| POST | /api/whats/conversaciones | Buzón WhatsApp de un Pop (`controllers/conversacionesPop.js:64-121`; montado `router/whatsapp.js:21`) [Confirmado en código] | `validarAccesoEvento` | vite `SideEvents/useBuzonPop.js` [Confirmado en código] |
| POST | /api/whats/conversaciones/leidos | Marca leídos de un teléfono (`conversacionesPop.js:124-142`; `router/whatsapp.js:22`) [Confirmado en código] | `validarAccesoEvento` | idem [Inferido] |
| GET | /api/planner/beneficios | `free_events`, `free_flash_events`, `discount_pct` (`router/planner.js:16`; `controllers/planner.js:26-32`) [Confirmado en código] | `validarCuenta` | vite `PlannerEvent/plannerEventApi.js` [Confirmado en código] |
| POST | /api/planner/eventos | Evento (invitación) gratis para cliente; consume `consumir_evento_gratis` (`controllers/planner.js:34-83`) [Confirmado en código] | `validarPlanner` | vite `plannerEventApi.js` |
| POST | /api/planner/eventos/checkout | Stripe Checkout de evento lite/pro con descuento (`:85-156`) [Confirmado en código] | `validarPlanner` | idem |
| POST | /api/planner/eventos/:id/cliente | Asigna invitación "enviar después" a cliente (`:249-290`) [Confirmado en código] | `validarPlanner` | idem [Inferido] |
| GET | /api/planner/pop/precio (+ alias /flash/precio) | Precio del Pop en Stripe y descuento (`:295-302`) [Confirmado en código] | `validarPlanner` | vite `MakeAPop.jsx` [Inferido] |
| POST | /api/planner/pop (+ alias /flash) | Crea Pop (ilimitado, sin cobro); `destino` ≠ `mio` exige Pops+; modo `prueba` solo Admin (`:310-367`) [Confirmado en código] | `validarCuenta` | vite `MakeAPop.jsx`, `EnviarPop.jsx`, `borradorPop.js`, `modoPruebaPop.js` [Confirmado en código] |
| POST | /api/planner/pop/checkout (+ alias) | Checkout de Pop suelto; lo crea el webhook (`:370-420`) [Confirmado en código] | `validarPlanner` | [Sin confirmar] — no confirmé consumidor |
| POST | /api/planner/pop/:id/cliente (+ alias) | Asigna Pop "enviar después" a cliente (`:426-461`) [Confirmado en código] | `validarPlanner` | vite `EnviarPop.jsx` [Inferido] |
| GET | /api/planner/pop/correo-preview | HTML del correo de acceso (`router/planner.js:28-32`) [Confirmado en código] | `validarCuenta` | vite `MakeAPop.jsx`, `plannerEventApi.js` [Confirmado en código] |
| GET | /api/storage/package | Paquetes de invitación y Pop (`router/storage.route.js:26`) [Confirmado en código] | Pública | vite `UploadsPanel.jsx` [Confirmado en código] |
| POST | /api/storage/pop-upgrade | Sube límite del Pop a 20/30 MB (`:58-83`) [Confirmado en código] | `validarOrganizadorPop` (Bearer) | vite `UploadsPanel.jsx`, `helpers/services/storageQuota.js` [Confirmado en código] |
| POST | /api/storage/pop-material/subida | Permiso + URL de subida firmada (`:99-127`) [Confirmado en código] | `validarOrganizadorPop` + Pops Plus | vite `SideEvents/Acceso/materialApi.js` [Confirmado en código] |
| POST | /api/storage/pop-material/borrar | Borra material (`:130-143`) [Confirmado en código] | `validarOrganizadorPop` | idem |
| POST | /api/storage/upgrade | Invitación 10→30 MB por 100 créditos (`:146-168`) [Confirmado en código] (no es de Pops, mismo router) | `validarAccesoInvitacion` | vite [Sin confirmar] |
| POST | /api/wallet/pass | Firma un pase con los datos del body (`router/wallet.js:8`; `controllers/walletController.js:3-39`) [Confirmado en código] | **Ninguna** | **Sin consumidor** (events usa sus propias rutas Next `/api/wallet/pass` que reenvían a `/wallet/pase/...`) [Confirmado en código] |
| GET | /api/wallet/pase/invitacion/:invitationId/:guestId | Pase de invitado de boda (`walletServicio.js:49`) [Confirmado en código] | **Ninguna** | events `app/api/wallet/pass/route.ts:31` [Confirmado en código] |
| GET | /api/wallet/pase/side/:clave/:guestId | Pase de side event / Pop (`walletServicio.js:55-77`) [Confirmado en código] | `x-codigo-invitado` del invitado o su titular (se salta con `SIDE_EVENT_NUMERO_SIEMPRE=1` y sin código) | events `app/api/wallet/side-pass/route.ts:29` [Confirmado en código] |
| POST | /api/wallet/bienvenida | Notificación "Qué alegría recibirte" a pases de asistentes (`walletServicio.js:158-179`) [Confirmado en código] | **Ninguna** | vite `ScannerPage.jsx` [Confirmado en código] |
| POST | /api/wallet/actualizar | Push silencioso a pases registrados del evento (1/min) (`walletServicio.js:185-197`) [Confirmado en código] | **Ninguna** | vite `Build/PageSections/BuildPage.jsx` [Confirmado en código] |
| POST | /api/wallet/v1/devices/:device/registrations/:passType/:serial | Registrar dispositivo (`walletServicio.js:94-107`) [Confirmado en código] | `ApplePass <token>` | Apple Wallet |
| GET | /api/wallet/v1/devices/:device/registrations/:passType | Series cambiadas (`:109-121`) [Confirmado en código] | Ninguna (según spec Apple) | Apple Wallet |
| DELETE | /api/wallet/v1/devices/:device/registrations/:passType/:serial | Baja (`:123-132`) [Confirmado en código] | `ApplePass <token>` | Apple Wallet |
| GET | /api/wallet/v1/passes/:passType/:serial | Último pase (`:134-147`) [Confirmado en código] | `ApplePass <token>` | Apple Wallet |
| POST | /api/wallet/v1/log | Log de errores de Wallet a consola (`:149-152`) [Confirmado en código] | Ninguna | Apple Wallet |

Orden de montaje: `/api/side-events` con `express.json({limit:'5mb'})` antes del parser global (`index.js:104`); routers en `index.js:126-138`; `/api/lector` `index.js:141`; `/api/storage` `index.js:112` (+ `router/storage` en `:145`); `/api/wallet` `index.js:122`; `/api/planner` `index.js:150` [Confirmado en código].

### 3.5 Admin y soporte
Todos los de `/api/admin/*` llevan `validarAdmin` (Bearer de Supabase + rol Administration). Consumidores verificados con grep en iattend-vite/src.

| Método | Ruta completa | Qué hace | Auth | Quién la usa |
|---|---|---|---|---|
| GET | /api/admin/fonts | Lista `fonts` + uso por invitación (RPC `get_font_usage`) + etiqueta de cada invitación (router/adminFonts.js:12 → controllers/adminFonts.js:53-114) [Confirmado en código] | validarAdmin | vite `pages/Admin/fontsAdminApi.js` |
| GET | /api/admin/fonts/google-search | Busca en el catálogo de Google Fonts (`fetch('https://fonts.google.com/metadata/fonts')`, endpoint no oficial, caché en memoria 1 h), paginado `page`/`pageSize`≤100, filtros `q`/`category` (adminFonts.js:13 → controllers/adminFonts.js:14-51) [Confirmado en código] | validarAdmin | vite `fontsAdminApi.js` |
| POST | /api/admin/fonts | Instala una font (`family`, `google_axis`, `category`, `source` ∈ google_fonts/self_hosted/system); 409 si está repetida (controllers/adminFonts.js:118-154) [Confirmado en código] | validarAdmin | vite `fontsAdminApi.js` |
| PATCH | /api/admin/fonts/:id | Activa/desactiva (`active` boolean); 409 si al desactivar está en uso (controllers/adminFonts.js:156-205) [Confirmado en código] | validarAdmin | vite `fontsAdminApi.js` |
| GET | /api/admin/invitaciones | Catálogo paginado (limit ≤100, offset), `tipo=reales|pruebas` (prueba = `is_test` o dueño con rol sales/test/Administration/mkt), sin `data` completo, con `owner_name` (router/adminInvitaciones.js:12 → controllers/adminInvitaciones.js:17-103) [Confirmado en código] | validarAdmin | vite `pages/Admin/catalogoAdminApi.js:14` |
| GET | /api/admin/invitaciones/:invitation_id/data | Devuelve `data` completo de una invitación (para el iframe /host) (controllers/adminInvitaciones.js:107-127) [Confirmado en código] | validarAdmin | vite `catalogoAdminApi.js:19` |
| PATCH | /api/admin/invitaciones/:invitation_id/planner | Asigna/quita `planner_id` (valida rol planner/Administration) (controllers/adminInvitaciones.js:133-172) [Confirmado en código] | validarAdmin | vite `catalogoAdminApi.js:26` |
| PATCH | /api/admin/invitaciones/:invitation_id | "Editar información": whitelist de 21 columnas (`CAMPOS`, controllers/adminInvitaciones.js:182-204) + `perfil.full_name` en profiles (:239-302) [Confirmado en código] | validarAdmin | vite `catalogoAdminApi.js:36`, `sections/EditarInvitacion.jsx` |
| GET | /api/admin/gastos-fijos?anio&mes | Gastos fijos del mes; si no hay fila, hereda el último periodo anterior o el BASELINE (`guardado:false`) (router/adminGastosFijos.js:12 → controllers/adminGastosFijos.js:101-131) [Confirmado en código] | validarAdmin | vite `pages/Admin/gastosFijosApi.js` |
| PUT | /api/admin/gastos-fijos | Upsert por (anio, mes): `conceptos` (≤40, tipo fijo/por_venta) y `neto_venta` (controllers/adminGastosFijos.js:133-168) [Confirmado en código] | validarAdmin | vite `gastosFijosApi.js` |
| GET | /api/admin/gift-brands | Marcas + uso (RPC `get_gift_brand_usage`) + claves huérfanas (tarjetas sin marca) (router/adminGiftBrands.js:17 → controllers/adminGiftBrands.js:76-115) [Confirmado en código] | validarAdmin | vite `giftBrandsAdminApi.js`, `hooks/useGiftBrands.js` (comentario) |
| POST | /api/admin/gift-brands | Alta (`kind` store/bank, `name`→slug, aliases sin colisión) (controllers/adminGiftBrands.js:149-207) [Confirmado en código] | validarAdmin | vite `giftBrandsAdminApi.js` |
| PATCH | /api/admin/gift-brands/:id | Edita; renombrar o desactivar en uso → 409 (controllers/adminGiftBrands.js:224-335) [Confirmado en código] | validarAdmin | vite `giftBrandsAdminApi.js` |
| DELETE | /api/admin/gift-brands/:id | Borra si no está en uso (controllers/adminGiftBrands.js:337-369) [Confirmado en código] | validarAdmin | vite `giftBrandsAdminApi.js` |
| GET | /api/admin/editor-catalog | Todas las categorías y recursos (también ocultos) (router/adminEditorCatalog.js:29 → controllers/adminEditorCatalog.js:79-91) [Confirmado en código] | validarAdmin | vite `pages/Admin/editorCatalogAdminApi.js` |
| POST | /api/admin/editor-catalog/categories | Crea categoría (panel elements/photos, kind icon/image; shape prohibido) (controllers/adminEditorCatalog.js:95-124) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| POST | /api/admin/editor-catalog/categories/reorder | Reescribe `sort_order` 1..n (controllers/adminEditorCatalog.js:145-154) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js:20` |
| PATCH | /api/admin/editor-catalog/categories/:id | Edita name_es/name_en/section_key/new_until/is_active/parent_id (controllers/adminEditorCatalog.js:126-142) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| DELETE | /api/admin/editor-catalog/categories/:id | Borra solo si no tiene recursos ni hijas (controllers/adminEditorCatalog.js:158-172) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| POST | /api/admin/editor-catalog/assets | multipart `file` (multer memoria, 5 MB; PNG/JPG/WEBP/SVG), sube a bucket `editor-assets` en `<slug>/<uuid>.<ext>`, SVG "limpiado" con regex, inserta en `editor_assets` (router/adminEditorCatalog.js:24-36 → controllers/adminEditorCatalog.js:177-225) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| POST | /api/admin/editor-catalog/assets/reorder | Reescribe `sort_order` (controllers/adminEditorCatalog.js:246-255) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js:35` |
| GET | /api/admin/editor-catalog/assets/:id/usage | Cuántas invitaciones/side events usan la URL (RPC `editor_asset_usage`) (controllers/adminEditorCatalog.js:258-266) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js:36` |
| PATCH | /api/admin/editor-catalog/assets/:id | Edita name/tags/is_active/tintable/default_w/aspect/category_id (controllers/adminEditorCatalog.js:227-244) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| DELETE | /api/admin/editor-catalog/assets/:id | Borra si nadie lo usa y quita el archivo del bucket (solo si la URL es de `editor-assets`) (controllers/adminEditorCatalog.js:269-289) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js` |
| GET | /api/admin/storage | Uso de Storage (RPC `admin_storage_stats`) agregado por bucket, tipo, área, mes y evento; nombres de Pops desde `side_events` (router/adminStorage.js:47-101) [Confirmado en código] | validarAdmin | vite `catalogoAdminApi.js`, `sections/AnaliticaStorage.jsx` |
| GET | /api/admin/settings | Lee `app_settings` (router/adminSettings.js:18-22) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js:40` |
| PATCH | /api/admin/settings/:key | Upsert de un ajuste de la whitelist `PERMITIDOS` (hoy solo `editor_design_styles` → `{enabled}`) (router/adminSettings.js:14-34) [Confirmado en código] | validarAdmin | vite `editorCatalogAdminApi.js:41` |
| GET | /api/admin/onboarding-slides | Lista slides (router/adminOnboarding.js:18 → controllers/adminOnboarding.js:98-106) [Confirmado en código] | validarAdmin | vite `pages/Admin/onboardingAdminApi.js` |
| POST | /api/admin/onboarding-slides | Crea slide (kind de `KINDS_VALIDOS`, título obligatorio, `exclusive_plan` debe existir en `plans`, `config` con invitation_id/url/photos) (controllers/adminOnboarding.js:108-135) [Confirmado en código] | validarAdmin | vite `onboardingAdminApi.js` |
| POST | /api/admin/onboarding-slides/reorder | Reescribe `sort_order` (controllers/adminOnboarding.js:165-179) [Confirmado en código] | validarAdmin | vite `onboardingAdminApi.js` |
| PATCH | /api/admin/onboarding-slides/:id | Edita slide (controllers/adminOnboarding.js:137-156) [Confirmado en código] | validarAdmin | vite `onboardingAdminApi.js` |
| DELETE | /api/admin/onboarding-slides/:id | Borra slide (sin 404 si no existe) (controllers/adminOnboarding.js:158-162) [Confirmado en código] | validarAdmin | vite `onboardingAdminApi.js` |
| GET | /api/admin/usuarios/proveedores | Proveedor de login (google/apple/email) de cada cuenta, paginando `auth.admin.listUsers` de 1000 en 1000 (router/adminUsuarios.js:12 → controllers/adminUsuarios.js:77-95) [Confirmado en código] | validarAdmin | vite `pages/Admin/usuariosAdminApi.js` |
| PATCH | /api/admin/usuarios/:user_id | Cambia `full_name` (también en user_metadata de Auth) y/o `role` (Administration/sales/planner/mkt/test/null); impide quitarse Administración a uno mismo (controllers/adminUsuarios.js:18-70) [Confirmado en código] | validarAdmin | vite `usuariosAdminApi.js` |
| GET | /api/admin/planners/beneficios | `planner_benefits` + conteo de `planner_events` completados por tipo (controllers/adminUsuarios.js:100-123) [Confirmado en código] | validarAdmin | vite `usuariosAdminApi.js` |
| PUT | /api/admin/planners/:user_id/beneficios | Upsert de beneficios; a un cliente solo `free_flash_events` (controllers/adminUsuarios.js:127-167) [Confirmado en código] | validarAdmin | vite `usuariosAdminApi.js` |
| POST | /api/admin/planners | Alta de planner: cuenta Auth con contraseña aleatoria, perfil `planner`, beneficios 1+1, copia de plantilla, correo de bienvenida; si el correo falla devuelve la contraseña (controllers/adminUsuarios.js:180-259) [Confirmado en código] | validarAdmin | vite `usuariosAdminApi.js` |
| POST | /api/admin/pops/:id/creditos | Suma/resta créditos de WhatsApp de un Pop (`sumarCreditosPop` → RPC `increment_side_event_credits`, con respaldo read+update) (controllers/adminUsuarios.js:267-281; helpers/popEvent.js:141-157) [Confirmado en código] | validarAdmin | vite `catalogoAdminApi.js:42` |
| POST | /api/admin/usuarios/:user_id/pops-prueba | Activa/quita prueba gratis de Pops+ (`activarPrueba`/`quitarPrueba` de helpers/popsSuscripcion.js), lógica inline en el router (router/adminUsuarios.js:22-35) [Confirmado en código] | validarAdmin | vite `usuariosAdminApi.js` |
| POST | /api/support/tickets | Crea reporte de soporte (topic help/improvement/question/reminder_request, body ≤5000), resuelve remitente (sesión → dueño de `invitation_id` → body), guarda en `support_tickets` y manda correo a `SUPPORT_EMAIL` (router/supportTickets.js:11-12 → controllers/supportTickets.js:90-138) [Confirmado en código] | **Pública** (Bearer opcional) | vite `modules/Header/SupportTicketModal.jsx`, `modules/GuestManagement/Reminders/RemindersPanel.jsx`, `pages/Board/PlannerFeedback.jsx` |
| GET | /api/admin/support-tickets | Últimos 500 tickets (controllers/supportTickets.js:141-150) [Confirmado en código] | validarAdmin | vite `pages/Admin/supportTicketsAdminApi.js` |
| PATCH | /api/admin/support-tickets/:id | Cambia `status` (open/in_progress/resolved → `resolved_at`) y `admin_note` (≤2000) (controllers/supportTickets.js:153-181) [Confirmado en código] | validarAdmin | vite `supportTicketsAdminApi.js` |

---

## 4. Funciones del producto y su estado

### 4.1 Resumen de estado
| Función | Estado | Evidencia clave |
|---|---|---|
| Lia — chat del organizador (multi-modelo, tools, acciones con confirmación, bloques visuales) | Activo | `router/ai.chat.route.js:773-1275`; iattend-vite `src/pages/Lia/Lia.jsx:581` [Confirmado en código] |
| Lia — chat sin streaming (`orchestrate`) | Sin consumidor (vite siempre manda `stream: true`) | `router/ai.chat.route.js:1016-1105`; iattend-vite `Lia.jsx:589` [Confirmado en código] |
| Lia para invitados (`/guest-chat`) | Activo | `router/ai.chat.route.js:1356-1523`; iattend-events `LiaGuest.tsx:129` [Confirmado en código] |
| Texto / Reescribir con Lia, leer invitación PDF | Activo | `router/ai.write.route.js`, `router/ai.pdf.route.js` [Confirmado en código] |
| Créditos de Lia (50/día + saldo pagado, canje con créditos I attend) | Activo | `router/ai.credits.route.js`; `migrations/2026-09-29b_canje_creditos_lia.sql` [Confirmado en código] |
| Registro (Supabase Auth) y completar cuenta Google/Apple | Activo | `controllers/auth.js:319-505` [Confirmado en código] |
| Login/alta/edición Mongo (JWT `token`) | Legacy, sin consumidor activo | sección 3.2 [Confirmado en código] |
| Invitaciones: crear desde preview, editar datos/campos/dueños, candado público | Activo | `router/invitation.js`, `router/invitationPublic.js` [Confirmado en código] |
| `set-plan`, `update-active`, `POST save-preview` | Sin consumidor | `router/invitation.js:64-109` [Confirmado en código] |
| Importar invitados (Excel con IA `/map`, `/confirm` con `importar_invitados`, desde otro evento) | Activo; `/normalize` legacy | `router/guestImport.js:12-23` [Confirmado en código] |
| WhatsApp: envío individual y masivo, recordatorios (manual y banco de plantillas), buzón, texto libre | Activo | `controllers/whatsapp.js`, `services/whatsappBulkWorker.js`, `controllers/reminderTemplates.js` [Confirmado en código] |
| Photo Wall | Activo (subida solo para invitaciones) | `router/photos.js:32-41` [Confirmado en código] |
| Save the Date (moderar reacciones, archivos temporales) | Activo | `router/saveTheDate.js`, `router/storage.js` [Confirmado en código] |
| Pops: crear, guardar con límites Free/Plus, archivar/borrar, confirmación por código o pública, asistentes, chat, formulario, acceso en línea, lector, buzón, storage 10/20/30 MB | Activo | sección 3.4 [Confirmado en código] |
| Pops gratis (`planner_benefits.free_flash_events`) | Vestigial: se suma (Admin, compras de Pop/Bucket) pero nada lo consume | `controllers/planner.js:304-309`, `controllers/supabase.js:163-187` [Confirmado en código] |
| Pops+ (suscripción mensual Stripe, portal, prueba gratis) | Activo | `router/popsSuscripcion.js`, `helpers/popsSuscripcion.js` [Confirmado en código] |
| Eventos de planner (gratis/pagados con descuento, enviar después, plantilla demo) | Activo | `controllers/planner.js`, `helpers/plannerTemplate.js` [Confirmado en código] |
| Apple Wallet actualizable (servicio web PassKit, APNs, bienvenida, cuenta regresiva) | Activo si hay `WALLET_WEB_SERVICE_URL` + migración `2026-10-31` | `services/wallet/*`, `controllers/walletServicio.js` [Confirmado en código] |
| `POST /api/wallet/pass` (pase con datos del body) | Muerto y peligroso | `controllers/walletController.js` [Confirmado en código] |
| Pagos Stripe (preview → checkout, plan nuevo, upgrades, créditos, side event suelto, créditos de Pop, MSI, regalo) | Activo | `controllers/payment.js`, `controllers/supabase.js:87-161` [Confirmado en código] |
| Regalo (gift) | Activo pero no otorga plan ni invitación | `controllers/supabase.js:492-541` [Confirmado en código] |
| `POST /api/payment/create-free` | Muerto y peligroso | `controllers/payment.js:325-345` [Confirmado en código] |
| Ventas de vendedores (PIN, ventas, abonos, comprobantes, enviar después), ventas ecommerce automáticas, comisiones Stripe | Activo | `controllers/ventas*.js`, `controllers/pagos.js`, `helpers/comisionStripe.js` [Confirmado en código] |
| Prospectos de Instagram (alta desde WhatsApp, asignación, estados, regla de 10 días) | Activo | `controllers/prospectos.js`, `controllers/whatsappWebhook.js:148-221`, `helpers/prospectosScheduler.js` [Confirmado en código] |
| Admin: planes, fonts, catálogo de invitaciones, gastos fijos, marcas de regalos, catálogo del editor, storage, ajustes, onboarding, usuarios/roles, planners, ventas, Stripe, analítica Lia, soporte, banco de recordatorios | Activo | sección 3.5 y 3.3 [Confirmado en código] |
| `GET /api/admin/stripe/comisiones` | Sin consumidor encontrado | `router/adminStripe.js:18` [Inferido] |
| Fase 2 de Lia (`bulk_update_guest_state`, `bulk_assign_table`, `bulk_update_by_filter`) | No existe (se bloquea con mensaje "llegan muy pronto") | `router/ai.chat.route.js:596-615` [Confirmado en código] |

### 4.2 Lia en detalle
#### Resumen de modelos (ids exactos)

| Alias | Id | Precio en TOKEN_COSTS (USD / 1M in/out) | Dónde se usa |
|---|---|---|---|
| `AI_MODELS.SONNET` (`MODELS.anthropic`) | `claude-sonnet-4-6` | 3.00 / 15.00 | Chat del organizador (intent EMPATIA/AYUDA y todo fallback), `/api/ai/write`, `/api/ai/pdf-info` — config/ai.config.js:13,21; ai.chat.route.js:892,897,905; ai.write.route.js:107; ai.pdf.route.js:110 [Confirmado en código] |
| `AI_MODELS.HAIKU` | `claude-haiku-4-5` | 1.00 / 5.00 | `/api/ai/guest-chat` (ai.chat.route.js:1491) y respaldo de `/api/guests/import/map` (guestImport.js:287) [Confirmado en código] |
| `AI_MODELS.GPT` | `gpt-4o-mini` | 0.15 / 0.60 | **Sí se usa OpenAI**: el chat del organizador manda el intent `ACCION` a GPT (ai.chat.route.js:889-890; ai.orchestrator.js:136-205, 340-341) [Confirmado en código] |
| `AI_MODELS.GEMINI` | `gemini-2.5-flash` | 0.075 / 0.30 | Clasificador de intent (ai.orchestrator.js:44-76), respuesta a intent `CONSULTA_SIMPLE` (ai.chat.route.js:887-888; ai.orchestrator.js:208-285), `/api/guests/import/normalize` y `/map` (guestImport.js:85-92, 274-283) [Confirmado en código]. El precio parece de otro Flash, no de 2.5 Flash [Sin confirmar] |

Ruteo por intent (ai.orchestrator.js:15-76; ai.chat.route.js:886-898) [Confirmado en código]: Gemini clasifica en `CONSULTA_SIMPLE` → Gemini, `ACCION` → GPT-4o-mini, `EMPATIA`/`AYUDA`/desconocido/error de Gemini → Sonnet. Si Gemini/GPT lanzan error o responden vacío, se escala a Sonnet (ai.chat.route.js:894-906).
| Función | Qué hace para el usuario | Estado | Evidencia |
|---|---|---|---|
| Chat de Lia (organizador) | Responde sobre invitados, mesas, mensajes de WhatsApp, side events, itinerario y uso de la app; propone acciones con tarjeta | Activo | vite Lia.jsx:581; ai.chat.route.js:773-1014 [Confirmado en código] |
| Ruteo multi-modelo | Gemini clasifica, Gemini/GPT/Sonnet responden | Activo | ai.orchestrator.js:44-76; ai.chat.route.js:886-906 [Confirmado en código] |
| Tools de lectura (17 + `mostrar_bloque` + `ui_action`) | get_event_summary, get_guests_without_table, get_event_details, get_guests_by_status, get_whatsapp_history, get_tables_occupancy, get_latest_messages, get_unread_messages, get_seen_not_replied, get_failed_dispatches, get_side_events_summary, get_side_event_guests, get_notifications | Activo | ai.chat.route.js:31-238, 293-587 [Confirmado en código] |
| Acciones con confirmación | update_guest_state, assign_guest_table, create_table, delete_table, update_event_date, update_side_event_guest_state → fila en `ai_pending_actions` → Aprobar/Cancelar | Activo | ai.chat.route.js:379-579, 966-980, 1133-1275 [Confirmado en código] |
| Bloqueo de acciones en grupo | Regex sobre el mensaje si intent=ACCION, y tope de 3 propuestas por turno → mensaje "llegan muy pronto" | Activo (Fase 2 pendiente) | ai.chat.route.js:596-615, 853-863, 912-916 [Confirmado en código] |
| Bloques visuales | Lista de invitados, barra, resumen RSVP, mesas, comparación de lados, side events, atajo (destinos cerrados), soporte. Datos los pone el servidor filtrando por invitación; bloques automáticos si el modelo no pidió | Activo | models/lia.bloques.js:21-295; ai.chat.route.js:873-876, 918-928 [Confirmado en código] |
| Acciones de interfaz (`ui_action`) | filter_guests, filter_by_state, open_guest_form, open_guest_detail (saneadas) | Activo | ai.chat.route.js:463-485, 617-618 [Confirmado en código] |
| Guía de uso de la app | Texto fijo con pantallas/botones de vite dentro del prompt | Activo | models/lia.ayuda.js:16-111; lia.prompt.js:149-161 [Confirmado en código] |
| Saludo proactivo | Bienvenida con datos del día; `alerts` siempre `[]` | Activo (alertas vestigiales) | ai.chat.route.js:624-734 (alerts: [] en :732) [Confirmado en código] |
| Feedback de mensajes y acciones | 👍/👎 con nota | Activo | ai.chat.route.js:1281-1345 [Confirmado en código] |
| Créditos de Lia y canje | 50 gratis/día + saldo pagado que no caduca; canje con créditos I attend | Activo | ai.credits.route.js; migración 2026-09-29b [Confirmado en código] |
| Lia para invitados | Responde dudas del evento en la invitación pública | Activo | ai.chat.route.js:1433-1523; LiaGuest.tsx:129 [Confirmado en código] |
| "Texto con Lia" / "Reescribir con Lia" | Redacta opciones de texto para el editor | Activo | ai.write.route.js; AiTextPanel.jsx, LiaRewrite.jsx [Confirmado en código] |
| Leer invitación PDF | Pre llena "Información del evento" | Activo | ai.pdf.route.js; leerDatosPdf.js [Confirmado en código] |
| Datos de PDF para Lia | Si `data.formato === 'pdf'`, Lia usa `data.wallet.momentos` y `data.pdfInfo` en lugar del diseño | Activo | helpers/detallesPdf.js:23-70; usado en ai.chat.route.js:313, 1365 [Confirmado en código] |
| Analítica de Lia (Admin) | Conversaciones, costos y uso para Admin → Analítica | Activo | adminLia.js; AnaliticaLia.jsx [Confirmado en código] |
| Chat sin streaming (`orchestrate`) | Mismo chat en JSON | A medias / sin consumidor conocido: vite siempre manda `stream: true` | ai.chat.route.js:1016-1105; Lia.jsx:589 [Confirmado en código]; ningún otro consumidor encontrado [Inferido] |
| Importar Excel con IA | `/map` (nuevo) y `/normalize` (legacy) | `/map` activo, `/normalize` legacy | router/guestImport.js:12-15 [Confirmado en código] |

#### Flujo de confirmación `ai_pending_actions` [Confirmado en código]
1. La tool devuelve `{ requires_confirmation, action_type, payload, preview_text }` sin escribir nada (ai.chat.route.js:384-389, 407-412, 420-425, 453-458, 506-511, 573-578). Antes de proponer valida pertenencia: `guestDeLaInvitacion`, `sideGuestDeLaInvitacion`, mesa filtrada por `invitation_id` (:247-278, 415, 433, 448, 491, 570).
2. Los loops juntan las propuestas (sonnet.stream.loop.js:55; ai.orchestrator.js:116,188,265). Si son > 3 se descartan y se responde el aviso (ai.chat.route.js:912-916, 1037-1040).
3. INSERT en `ai_pending_actions` con `status: 'pending'` y se devuelven `id, action_type, preview_text, payload` (:968-980, 1060-1073).
4. `/chat/approve`: UPDATE condicional `pending → executed` con `executed_at` (:1144-1155) para evitar doble ejecución; revalida invitado (:1160-1170) y mesa (:1172-1183); ejecuta la RPC (:1187-1252); si falla → `failed` (:1257).
5. `/chat/reject`: `pending → rejected` (:1268-1273).
6. Las RPCs de acción reciben `p_actor: 'system'` solo en `update_guest_state` (:1192).

#### Créditos [Confirmado en código salvo nota]
- Antes de responder: `get_lia_credits_status` y corte si `total_available <= 0` (ai.chat.route.js:786-801; ai.write.route.js:67-74).
- Después: `calculateCost(modelo, tokensIn, tokensOut)` → `log_ai_interaction` → `consume_lia_credits(p_invitation_id, p_cost_usd)` (ai.chat.route.js:983-997, 1075-1088; ai.write.route.js:123-133).
- Tokens de Anthropic: incluye caché (escritura 1.25x, lectura 0.1x) — config/ai.config.js:45-51.
- La regla "1 crédito = $0.01, mínimo 1" y el orden gratis→pagado viven en `consume_lia_credits`, cuya definición **no está en el repo** (solo se le hace REVOKE/GRANT en 2026-09-29b:188,192) [Sin confirmar].
- 50 gratis por día de CDMX, saldo pagado heredado de la última fila — 2026-09-29b:31-76 [Confirmado en código].
- No cobran créditos de Lia: `/greeting`, `/guest-chat`, `/pdf-info`, la clasificación de Gemini, y los mensajes bloqueados por "acción en grupo" [Confirmado en código].

#### Guest-chat y sus límites [Confirmado en código]
- Mensaje ≤ 500 chars (413), `invitation_id` UUID, historial ≤ 10 turnos de ≤ 2000 chars, nombre ≤ 60 chars saneado — ai.chat.route.js:1374-1405, 1436-1444.
- 20 preguntas / 10 min por IP en memoria (`crearLimite`), IP de `X-Forwarded-For` — ai.chat.route.js:1382, 1445; helpers/limiteMemoria.js:6-36.
- Solo invitaciones `active` cuyo plan tiene feature `lia` (`plans.features[].icon === 'lia'`) — ai.chat.route.js:1410-1418; config/plans.js:54-57.
- 300 al día por invitación contando `ai_agent_logs` con `tool_called LIKE 'guest_chat%'` desde medianoche **UTC** — ai.chat.route.js:1379, 1420-1431, 1455.
- Haiku sin tools, max_tokens 1024, timeout 45 s, 1 reintento, se corta si el cliente cierra — sonnet.stream.loop.js:13-35; ai.chat.route.js:1475-1493.
- Se registra cada pregunta (también las fallidas) con `p_tool_called: 'guest_chat'` — :1512-1522.


### 4.3 Invitaciones, invitados y mensajería
| Función | Para el usuario | Estado | Evidencia |
|---|---|---|---|
| Registro por correo | Crea la cuenta en Supabase Auth, perfil, evento free (Save the Date) o plantilla de planner | Activo | `controllers/auth.js:374-505`; vite Login/CreateUser/AuthModal [Confirmado en código] |
| Completar cuenta Google/Apple | Perfil + evento free para cuentas nuevas | Activo | `controllers/auth.js:319-372`; vite `SessionBridge.jsx` [Confirmado en código] |
| Login / alta / edición Mongo (JWT `token`) | Login legacy del producto "Lovelink" | **Legacy, sin consumidor activo** | Solo lo referencian `apiLogin` sin importadores y `HeaderApp.tsx` sin importadores [Confirmado en código]; vite no manda header `token` [Confirmado en código] |
| Crear invitación desde la vista previa | Guarda el diseño elegido como invitación sin plan | Activo | `controllers/invitation.js:254-299`; `PreviewMoodPage.jsx:154,172` [Confirmado en código] |
| Editar datos / campos / dueños de la invitación | Editor y header del dashboard | Activo | `router/invitation.js:70-73,111` [Confirmado en código] |
| Admin: créditos manuales | Admin → Eventos | Activo | `router/invitation.js:69`; `catalogoAdminApi.js` [Confirmado en código] |
| Admin: set-plan / update-active / POST save-preview | — | Sin consumidor (candidatas a eliminar) | grep vacío [Confirmado en código] |
| Invitación pública (candado abierto) | El invitado se registra solo con su nombre y acompañantes | Activo | `router/invitationPublic.js:49-152` [Confirmado en código] |
| Save the Date: borrar mensajes | El organizador modera reacciones | Activo | `router/saveTheDate.js` [Confirmado en código] |
| Save the Date sin cuenta: archivos temporales | Adoptar `temp/` al crear cuenta y barrer huérfanos | Activo | `router/storage.js`; `saveTheDateDraft.js` [Confirmado en código] |
| Photo Wall | Invitados suben fotos y dan likes; el organizador borra | Activo; la subida solo acepta ids de `invitations` aunque el borrado soporta Pops | `router/photos.js:32-41` vs `:215-219` [Confirmado en código]; que los Pops no puedan subir por aquí [Inferido] |
| Envío de invitaciones por WhatsApp (individual y masivo) | Guest management y side events / Pops | Activo | `controllers/whatsapp.js`, `services/whatsappBulkWorker.js` [Confirmado en código] |
| Recordatorio manual (plantilla `reminder`) | Botón de recordatorio por invitado | Activo | `controllers/whatsapp.js:103-219`; vite `GuestsPage.jsx:1146` [Confirmado en código] |
| Banco de recordatorios (masivo) | Guest management → Recordatorios; en Pops solo Pops+ | Activo | `controllers/reminderTemplates.js:254-379` [Confirmado en código] |
| Admin: banco de recordatorios | CRUD de plantillas | Activo | `router/adminReminderTemplates.js` [Confirmado en código] |
| Buzón WhatsApp | Respuestas de invitados, texto libre, media | Activo (boda vía RPC `get_conversations_by_invitation` desde el front; Pop vía backend) | `controllers/conversacionesPop.js:3-14` [Confirmado en código] |
| Prospectos de Instagram por WhatsApp | Un vendedor reenvía un link de IG y se crea el prospecto | Activo | `controllers/whatsappWebhook.js:148-221,353-364` [Confirmado en código] |
| Importar invitados desde Excel | Mapeo con IA + confirmación en una transacción | Activo (`/map`, `/existentes`, `/confirm`); `/normalize` legacy | `router/guestImport.js:12-17` [Confirmado en código] |
| Importar desde otro evento | Copiar invitados de otro evento propio | Activo | `controllers/importarDeEvento.js` [Confirmado en código] |
| Correo libre `/api/mail/send-mail` | Usado por el formulario de colaboradores de iattend-next | Activo pero sin auth | `iattend-next/.../colaboradores/route.ts:96` [Confirmado en código] |
| Correo de regalo `/api/mail/send-gift` | — | Sin consumidor (el regalo pagado se manda desde `controllers/supabase.js:493-537`) | [Confirmado en código] |
| Correos transaccionales (helpers) | Bienvenida Weddings (sobre morado), "Tu Pop ya está listo" (azul), evento compartido | Activo | `helpers/clientEvent.js:258-305` [Confirmado en código] |

Plantillas de correo (`controllers/templates/`): `giftEmail.js` (sin escape de HTML, `:92,98,120,131,140`) [Confirmado en código]; `welcomeEnvelope.js` (base con `escapeHtml`, assets en Storage público `assets/emails/welcome`, `:15,36-43`) [Confirmado en código]; `vendorWelcomeEmail.js`, `plannerWelcomeEmail.js`, `eventSharedEmail.js` (usan `welcomeEnvelope`) [Confirmado en código]; `popAccesoEmail.js` lee `emailPopListo.html` y reemplaza `{{correo}}`, `{{password}}`, `{{panel_url}}` con escape, quitando bloques `BLOQUE:PASSWORD*` si no hay contraseña (`:20-40`) [Confirmado en código]. Usadas por `controllers/ventas.js`, `controllers/planner.js`, `controllers/adminUsuarios.js`, `controllers/prospectos.js`, `helpers/clientEvent.js`, `router/planner.js:29-31` (vista previa) [Confirmado en código].

**Plantillas de WhatsApp por nombre**: el backend **no fija** nombres de plantilla en los envíos individuales ni en `/bulk`: reenvía `payload.template.name` del cliente (`controllers/whatsapp.js:22,119,248`) [Confirmado en código]. Nombres que manda vite: `invitation_retry` (`GuestsPage.jsx:947,1516`, `SideEvents.jsx:902,2070`), `invitation_v2` e `invitation_deadline` (solo side events de boda, `SideEvents.jsx:902,2070`), `reminder` (`GuestsPage.jsx:1146`, `SideEvents.jsx:712`) [Confirmado en código]. En el banco de recordatorios el nombre sale de `reminder_templates.meta_name` (`controllers/reminderTemplates.js:234`) [Confirmado en código]; semillas: `reminder` (slug `confirma-asistencia`), `cambio_cuenta_bancaria` → renombrada a `aviso_cambio_cuenta_bancaria` (`migrations/2026-10-27_create_reminder_templates.sql:89-…`, `2026-10-27c_…:7`), `event_day_reminder` (slug `dia-del-evento`, `2026-10-27b_…`) [Confirmado en código]. Default de columna `invitation_reminder_dispatches.template_name = 'reminder'` (`2026-08-19_create_invitation_reminder_dispatches.sql`) [Confirmado en código].

### 4.4 Pagos, ventas y Pops+
| Función | Qué hace para el usuario | Estado | Evidencia |
|---|---|---|---|
| Compra de plan en línea (preview → checkout) | El organizador diseña en PreviewMood, paga y la invitación nace con lo del plan | Activo | payment.js:243-286 → supabase.js:123-127 `createInvitationFromQueue` (borra `data.generals.event.name`, l.47-49; borra la fila de `checkout_queue`, l.80) [Confirmado en código]; consumidores vite [Confirmado en código] |
| Compra de plan para invitación nueva (sin preview) | Crea invitación con plantilla demo fija ("Andrés & Julieta", fotos de Firebase) | Activo | payment.js:155-241 → supabase.js:129-133, 304-437 [Confirmado en código] |
| Activar/subir plan de invitación existente | Free/Paperless/Lite → plan superior; suma créditos, nunca baja side events ni photo wall; nunca baja de plan (`RANGO`) | Activo | supabase.js:446-490 [Confirmado en código] |
| Upgrades con precio diferencia | Lite→PRO, Paperless→Lite, Paperless→PRO, solo desde el plan `desde` | Activo | stripe.products.js:30-37,104-106; payment.js:82-95 [Confirmado en código] |
| Meses sin intereses | `lookupKey` `{plan}_meses` (o viejo `{plan}_msi_N`) → precio "a meses"; `installments.enabled` explícito por producto; red de seguridad que abre ticket + correo si un producto de contado se cobró a meses | Activo | stripe.installments.js:45-53; stripe.catalog.js:85-97; msiPlazo.js:79-100 [Confirmado en código] |
| Créditos (WhatsApp/idiomas) de invitación | Suma a `invitations.credits` con RPC | Activo | supabase.js:148-150, 206-215 [Confirmado en código] |
| Créditos de un Pop | Suma a `side_events.credits` (RPC `increment_side_event_credits`, con respaldo read-modify-write) | Activo | payment.js:44-70; supabase.js:140-143,194-201; helpers/popEvent.js:141-157 [Confirmado en código] |
| Side event suelto | Inserta side event vacío y sube `side_events_included` +1 | Activo | supabase.js:151-153, 220-281 [Confirmado en código] |
| Pop suelto / Buckets 5/10 | Suma Pops gratis a `planner_benefits.free_flash_events` de la cuenta compradora (rama `userId` sin invitación) | Activo [Inferido] (el checkout que manda esos price con `userId` no está en mi área; `create-checkout-plan` los rechaza porque no son de plan) | supabase.js:134-135,167-188; stripe.products.js:99-102 [Confirmado en código] |
| Evento de planner pagado | Webhook delega en `finalizarEventoPlanner` (idempotente vía `reclamarEventoPagado`) | Activo (área planner) | supabase.js:94-98; controllers/planner.js:188-215 [Confirmado en código] |
| Regalo (gift) | Crea cuenta Supabase con el código de 6 dígitos como contraseña si el correo no existe, perfil `role: 'gift'`, manda correo | Activo, pero **no otorga plan ni invitación**; a una cuenta existente le manda un código que no sirve de contraseña [Confirmado en código / Inferido] | supabase.js:492-541 [Confirmado en código] |
| Links propios `/comprar/:clave` | Venta sin Payment Link; la activa un asesor a mano | Activo | router/comprar.js:1-46 [Confirmado en código] |
| Ventas "Ecommerce" automáticas | Cada compra de plan (y Pop de planner) se registra como venta del vendedor `tipo='ecommerce'` con pago `metodo='stripe'`, `referencia = session.id`; solo `livemode` (o `ECOMMERCE_VENTAS_EN_TEST=1`) | Activo | controllers/ventasEcommerce.js:34-127 [Confirmado en código] |
| Comisión de Stripe por pago | Fee del cargo + parte del cargo MSI del día + Stripe Climate; estimado hasta que llega el cargo MSI | Activo | helpers/comisionStripe.js:62-122 [Confirmado en código] |
| Catálogo de planes editable | Admin → Planes (solo dueño), público en `/api/plans`, revalida landing | Activo | controllers/plans.js; config/plans.js [Confirmado en código] |
| Panel de vendedores (`/sales`) | Login por PIN, crear venta (con o sin "enviar después"), abonos y comprobantes, resumen de comisiones | Activo | A.2, A.4, A.5 [Confirmado en código] |
| Admin › Ventas | Ventas, alta manual, vendedores, comprobantes pendientes, panel Stripe (solo lectura) | Activo | A.7 [Confirmado en código] |
| Tablero de prospectos IG | Alta automática desde WhatsApp (link de IG que manda un vendedor), asignación, estados, solicitud de activación por correo, regla: `en_conversacion` > 10 días → `volver_a_contactar` (salvo `nivel_interes=1`) | Activo | controllers/whatsappWebhook.js:177-221; controllers/prospectos.js; helpers/prospectosScheduler.js:3-32; index.js:172-173 [Confirmado en código] |
| Pops+ (suscripción mensual) | Checkout de suscripción, portal, facturas; estado en `pops_suscripciones`; prueba gratis desde Admin; gating por RPC `pop_es_plus` (middleware `soloPopPlus` en guestImport y recordatorios) | Activo | router/popsSuscripcion.js; helpers/popsSuscripcion.js; helpers/popPlus.js; middlewares/solo-pop-plus.js; router/guestImport.js:14-23; router/whatsapp.js:17 [Confirmado en código] |
| `POST /api/payment/create-free` | Alta sin pago de invitación con cualquier plan | **Legacy/muerto y peligroso** (sin consumidor) | payment.js:325-345; vite functions.js:121 comentado [Confirmado en código] |
| `GET /api/admin/stripe/comisiones` | Comisiones por día para "Hoy" | A medias / sin consumidor encontrado | router/adminStripe.js:16-18 [Inferido] |

### 4.5 Pops, planner y Apple Wallet
#### 0. Conceptos (qué es cada cosa)

- **Side event**: fila de `side_events` con invitados en `side_events_guests`. Si tiene `invitation_id`, es un evento secundario de una boda y se gestiona con los permisos de esa invitación (`middlewares/validar-acceso-evento.js:73-79`, `helpers/accesoEvento.js:52-53`) [Confirmado en código].
- **Pop** (antes "Evento Flash") = side event **sin** `invitation_id`, con dueño propio (`user_id`), planner opcional (`planner_id`) y créditos propios (`credits`, `credits_included`) (`helpers/popEvent.js:7-11,79-106`; `migrations/2026-10-10d_eventos_flash.sql:10-16`) [Confirmado en código]. Lo guardado sigue diciendo "flash": `planner_events.kind='flash'` (`controllers/planner.js:346`), lookup key de Stripe `flash_event` (`helpers/popEvent.js:13`), carpetas de Storage `flash-<id>` (`router/storage.route.js:96`), alias `/api/planner/flash/*` (`router/planner.js:35-38`) [Confirmado en código].
- **Link público**: `iattend.events/side-event/<public_code>`; el número solo abre si `legacy_link_enabled` o mientras `SIDE_EVENT_NUMERO_SIEMPRE=1` (`helpers/sideEventClave.js:18-51`; `migrations/2026-11-01b_side_events_public_code.sql:39-48`) [Confirmado en código].
- **Plan de Pops**: Free / Pops Plus. `pop_es_plus` (Pop marcado `pops_plus`, dueño con suscripción Plus, Administración, o side event de boda) (`helpers/popPlus.js:6-13`; `migrations/2026-11-23c_pops_plus_plan.sql:55-97`) [Confirmado en código]. Límites del body en `helpers/planPops.js:11-60` (10 imágenes, 1 foto de portada sin video, 3 estilos de bloque, sin efecto PNG, sin mensaje fijado, sin imagen de link, ≤2 preguntas de formulario) [Confirmado en código]; límites de personas/Pops activos/formularios son triggers en la base (`2026-11-23c_pops_plus_plan.sql:101-189`) [Confirmado en código].

##### Flujo del invitado con código (iattend-events `components/SideEvent/*`)
1. La página carga el Pop (RPC `side_event_publico` con anon key, fuera de este repo) [Inferido por comentario `helpers/sideEventClave.js:9`].
2. Evento privado (`type='closed'`): el invitado escribe su código (= `side_events_guests.password`) y la página manda `x-codigo-invitado` a `GET /api/side-events/:clave/invitado` (`router/sideEventInvitado.js:48-77`) [Confirmado en código].
3. Confirma/rechaza titular y acompañantes con `POST /:clave/respuesta`; solo puede tocar acompañantes con `companion_id = titular.id` (`router/sideEventInvitado.js:83-114`) [Confirmado en código]. Avatar (emoji + color) con `POST /:clave/avatar` (`:117-128`) [Confirmado en código].
4. Evento abierto (`type='open'`): sin código; `POST /:clave/confirmacion-publica` da de alta titular + acompañantes con códigos nuevos de 6 caracteres (`router/sideEventPublic.js:110-181`) [Confirmado en código].
5. Confirmado → puede ver "Asistentes" (si `body.showAttendees`), entrar al chat (si `body.chat.enabled`), llenar el formulario (si `body.form.enabled`), ver el acceso en línea (si `body.modo==='online'`) y bajar su pase de Wallet (`/api/wallet/pase/side/...`) [Confirmado en código].

##### Chat (`router/sideEventChat.js`)
Solo Pops con `showAttendees` + `chat.enabled` (`:49`). Lee/escribe solo invitado con `state==='confirmado'` (`:52-62`; nota: aquí **no** acepta `asistente`). Mensajes ≤500, 20/min por invitado; reacciones fijas `❤️😂🔥👏🎉` (`:25-29`). Tiempo real: broadcast **sin contenido** al canal `side_chat_<id>` vía `channel.httpSend` (`:65-73`); la página vuelve a pedir. Moderación del organizador: lista 100, borra (soft `deleted_at`) y restaura (`:236-311`) [Confirmado en código].

##### Formulario / registro (`router/sideEventForm.js`)
Preguntas del snapshot congelado `body.form.snapshot` (`:46-51`); reglas del Pop: `scope` (persona/grupo), `allowLater`, `accepting`, `folioPrefix` (`:14-18`). Titular confirmado responde por él y (scope persona) por sus acompañantes confirmados (`:148-160`); acompañante con link usa `x-token-registro` (`:140-147`). Validación server-side igual a la página (`:76-116`). Folio `PREFIJO-0001` = máximo+1 (`:237-245`). Consentimiento guarda `consent_at`/`consent_version` (`:246-255`). Aviso sin contenido al canal `side_form_<id>` (`:54-63`). El organizador lee todo para lista/Excel (`:292-331`) [Confirmado en código].

##### Acceso en línea (`router/sideEventAcceso.js`)
Datos privados en tabla `side_event_acceso.data` (`{url, meetingId, passcode, onlyConfirmed, material[]}`), con fallback a la columna vieja `side_events.acceso` si la tabla no existe (`:42-49`). Entrega a cualquiera si `onlyConfirmed===false`; si no, a confirmado/asistente con `x-codigo-invitado` o al organizador con Bearer (`:77-95`). Archivos del bucket privado `pop-material` con URL firmada de 1 h y nombre de descarga (`:60-74`) [Confirmado en código]. Subida/borrado del material: ver Storage.

##### Lector de pases (`router/lectorPop.js`)
`iattend-vite /scanner?pop=<id>` sin sesión; header `x-clave-lector` = 4 caracteres FNV‑1a de `"flash-<id>"` en base 36, misma fórmula que el bundle de vite (`:21-34`). Lista confirmados/asistentes y marca/desmarca llegada (`state` + `arrived_at`) (`:50-84`) [Confirmado en código]. El escáner además llama `POST /api/wallet/bienvenida` (consumidor: `iattend-vite/src/pages/Scanner/ScannerPage.jsx`) [Confirmado en código por grep].

##### Storage de Pops (`router/storage.route.js`)
Base 10 MB, niveles 20 / 30 MB a 5 créditos del Pop por MB de diferencia (`:23,58-83`) → RPC `comprar_storage_pop` (atómico, `FOR UPDATE`, solo service_role; `migrations/2026-11-01_storage_pops.sql:36-87`). Uso = RPC `pop_storage_usage` (suma `user_images/flash-<id>/` menos `/audio/`, más `pop-material/flash-<id>/`; `migrations/2026-11-12b_pops_en_linea.sql:40-57`). Material: el backend valida dueño, Pops Plus, MIME, ≤20 MB y espacio, y devuelve `createSignedUploadUrl` en `flash-<id>/material/` (`:99-127`); borrar solo dentro de esa carpeta (`:130-143`) [Confirmado en código].

##### Apple Wallet
- Pase armado en backend desde Supabase (`services/wallet/datosPase.js`), firmado con `passkit-generator` + certificado .p12 de env (`services/wallet/walletService.js:116-125,179-318`) [Confirmado en código].
- Serie fija `inv-<inv>-<guest>` / `side-<evento>-<guest>` y `auth_token` aleatorio en `wallet_passes` (`datosPase.js:167-196`) [Confirmado en código].
- **Servicio web PassKit** (`router/wallet.js:22-26`, `controllers/walletServicio.js:81-152`): registrar dispositivo (`wallet_devices` + `wallet_registrations`), listar series cambiadas desde `passesUpdatedSince`, baja, devolver último pase (con `Last-Modified`), log. Autoriza con `Authorization: ApplePass <token>` comparado con `timingSafeEqual` (`:84-92`) [Confirmado en código].
- **APNs** (`services/wallet/apns.js`): HTTP/2 a `api.push.apple.com`, cuerpo `{}`, `apns-push-type: background`, prioridad 5, topic = `APPLE_PASS_TYPE_ID`, autenticado con el mismo cert del pase; tokens 410/BadDeviceToken se borran (`:13-67`; `avisos.js:16-27`) [Confirmado en código].
- **Avisos** (`services/wallet/avisos.js`): `avisarPases` escribe `aviso` (campo con `changeMessage '%@'` → notificación) y empuja; `tocarPases` solo actualiza `updated_at` (silencioso) (`:29-45`) [Confirmado en código]. Bienvenida al escanear (`walletServicio.js:158-179`), cuenta regresiva 7/1/0 días entre 10:00–20:00 CDMX cada hora (`helpers/walletScheduler.js:12-63`), actualizar al publicar 1×/min por evento (`walletServicio.js:185-197`) [Confirmado en código].
- **Geocodificación** (`services/wallet/geocodificar.js`): solo del link de Google Maps (sigue redirecciones, 4 s), lee `!3d/!4d`, `@lat,lng`, `/maps/place/<nombre>` o `?q=` de links del iPhone; caché `wallet_geocodes`, vacíos se reintentan a las 6 h; nunca geocodifica por texto (`:20-76`) [Confirmado en código]. Sin coordenadas, `semantics.venueName` = "lugar, ciudad" (`datosPase.js:205-268`) [Confirmado en código].

---
| Función | Qué hace para el usuario | Estado | Evidencia |
|---|---|---|---|
| Crear Pop (Make a Pop) | Planner/cliente crea un Pop "para mí", "a mi cliente" (Pops+) o "enviar después" (Pops+); 30 créditos; correo de acceso | Activo | `controllers/planner.js:310-367`, `helpers/popEvent.js:68-132` [Confirmado en código] |
| Comprar Pop suelto (Stripe) | Checkout → webhook crea el Pop y registra venta Ecommerce | Activo en backend, consumidor no confirmado | `controllers/planner.js:188-240,370-420`; `controllers/supabase.js:96` [Confirmado en código]; consumidor [Sin confirmar] |
| Pops gratis (`free_flash_events`) | Contador que suman Admin y las compras de Pop/Buckets | **A medias / legado**: se sigue sumando (`controllers/supabase.js:163-187`, `config/stripe.products.js:99-102`, `controllers/adminUsuarios.js:127-165`) pero ningún código lo consume ya (RPC `consumir_evento_flash_gratis` sin llamadas; `crearPopGratis` dice "Los Pops son ilimitados", `controllers/planner.js:304-309`) [Confirmado en código] | grep sin usos |
| Eventos de planner (invitación) | Alta gratis (consume `free_events`) o pagada con descuento para clientes; enviar después | Activo | `controllers/planner.js:34-290` [Confirmado en código] |
| Plantilla de planner | Al crear cuenta planner, clona invitación demo (mesas, invitados, side events, STD, notas) con `is_test` | Activo | `helpers/plannerTemplate.js:35-187`; llamado desde `controllers/auth.js:481`, `controllers/adminUsuarios.js:228` [Confirmado en código] |
| Descuento de planner en Checkout | Cupón `planner-<pct>` reutilizable | Activo | `helpers/plannerBenefits.js:34-78`; usado en `controllers/payment.js:57,117,…` [Confirmado en código] |
| Confirmación por código | Invitado confirma/rechaza con acompañantes, avatar | Activo | `router/sideEventInvitado.js` [Confirmado en código] |
| Confirmación pública | Registro libre en Pop abierto | Activo | `router/sideEventPublic.js:110-181` [Confirmado en código] |
| Asistentes | Cuadro público de confirmados | Activo | `sideEventPublic.js:71-106` [Confirmado en código] |
| Chat de asistentes | Chat solo confirmados + moderación | Activo | `router/sideEventChat.js` [Confirmado en código] |
| Formulario / registro | Preguntas, folio, consentimiento, links para acompañantes, Excel | Activo | `router/sideEventForm.js` [Confirmado en código] |
| Pop en línea | Enlace/códigos/material privado | Activo | `router/sideEventAcceso.js`, `storage.route.js:89-143` [Confirmado en código] |
| Guardar Pop por backend | Valida plan Free/Plus al guardar | Activo | `router/sideEventGuardar.js` [Confirmado en código] |
| Archivar / borrar Pop | Mis Pops | Activo; "Duplicar" no existe | `router/sideEventArchivo.js:25` [Confirmado en código] |
| Lector de pases de Pop | Lista + llegadas sin sesión | Activo (clave débil) | `router/lectorPop.js` [Confirmado en código] |
| Buzón WhatsApp de Pop | Conversaciones por teléfono | Activo | `controllers/conversacionesPop.js` [Confirmado en código] |
| Storage de Pops | Ampliar a 20/30 MB con créditos del Pop | Activo | `storage.route.js:58-83` [Confirmado en código] |
| Pase Wallet actualizable | Descarga, actualizaciones, avisos, bienvenida, cuenta regresiva | Activo si `WALLET_WEB_SERVICE_URL` y migración 2026-10-31 | `datosPase.js:13-14,220`; `walletScheduler.js:59` [Confirmado en código] |
| Pase Wallet "por body" (`POST /api/wallet/pass`) | Pase con datos arbitrarios, sin serie fija | **Legado / muerto** (sin consumidor) | grep en events/vite [Confirmado en código] |

### 4.6 Admin y soporte
| Función | Qué hace para el usuario | Estado | Evidencia |
|---|---|---|---|
| Fonts del editor (Admin → Laboratorio) | Instalar fonts de Google, activarlas/desactivarlas, ver en qué invitaciones se usan | Activo | controllers/adminFonts.js; consumido por vite `fontsAdminApi.js` [Confirmado en código]. La lectura pública de `fonts` desde los editores no pasa por el backend [Inferido] |
| Catálogo de invitaciones (Admin → Eventos) | Navegar invitaciones reales/de prueba, abrirlas en iframe, asignar planner, editar datos | Activo | controllers/adminInvitaciones.js; vite `catalogoAdminApi.js`, `EditarInvitacion.jsx` [Confirmado en código] |
| Gastos fijos / meta de ingreso neto | Calculadora mensual de Ventas | Activo | controllers/adminGastosFijos.js; vite `gastosFijosApi.js` [Confirmado en código] |
| Catálogo de marcas de mesa de regalos | Alta/edición de tiendas y bancos con logo y alias; detecta tarjetas sin marca | Activo | controllers/adminGiftBrands.js; vite `giftBrandsAdminApi.js` [Confirmado en código]. La normalización está triplicada (SQL `gift_brand_key`, JS `normalizarClave`, iattend-events `classifyGiftCard.ts`) según el comentario de controllers/adminGiftBrands.js:9-10 |
| Catálogo de elementos/fotos del editor | Subir íconos/ilustraciones/fotos al panel lateral del editor | Activo | controllers/adminEditorCatalog.js; vite `editorCatalogAdminApi.js` [Confirmado en código] |
| Analítica de Storage | Tablero de uso de Supabase Storage | Activo | router/adminStorage.js; vite `AnaliticaStorage.jsx` [Confirmado en código] |
| Ajustes generales (app_settings) | Prender/apagar "Estilos completos" del editor | Activo (1 ajuste) | router/adminSettings.js:14-16 [Confirmado en código] |
| Onboarding wizard | Editar slides de "Conoce I attend" | Activo | controllers/adminOnboarding.js; vite `onboardingAdminApi.js` [Confirmado en código] |
| Usuarios / roles / proveedores | Cambiar nombre y rol; ver cómo inicia sesión cada cuenta | Activo | controllers/adminUsuarios.js:18-95 [Confirmado en código] |
| Alta de planners + beneficios | Crear planner con plantilla y correo; eventos gratis y descuento | Activo | controllers/adminUsuarios.js:100-259 [Confirmado en código] |
| Pops gratis (`free_flash_events`) | Asignar Pops gratis a una cuenta | **A medias / vestigial**: crear un Pop ya no consume ese saldo ("Los Pops son ilimitados: ya no se gasta un Pop gratis ni se paga", controllers/planner.js:304-309) y las RPC `consumir_/devolver_evento_flash_gratis` no se llaman en ningún .js (grep). El admin todavía lo edita y el webhook lo sigue sumando (controllers/supabase.js:164-183) | [Confirmado en código] |
| Créditos de un Pop desde Admin | Agregar/quitar créditos de WhatsApp a un Pop | Activo | controllers/adminUsuarios.js:267-281 [Confirmado en código] |
| Prueba gratis de Pops+ | Dar N días de Pops+ a una cuenta | Activo | router/adminUsuarios.js:22-35 [Confirmado en código] |
| Reportes de soporte | Organizador manda reporte; Admin → Notificaciones los gestiona | Activo | controllers/supportTickets.js [Confirmado en código]. Otros escritores de `support_tickets`: controllers/msiPlazo.js:62,70 y controllers/planner.js:224 |

---

## 5. Conexiones (backend, Supabase, servicios externos)

### 5.1 Con los otros repos de I attend
| Repo | Cómo se conecta | Evidencia |
|---|---|---|
| iattend-vite (iattend.site, beta.iattend.site) | Consume casi todo: Lia, invitaciones, WhatsApp, importar, Pops (guardar, archivar, moderación, formularios), planner, storage, pagos, Pops+, ventas (`/sales`), prospectos, Admin completo, lector `/scanner`, `/api/wallet/bienvenida` y `/actualizar`. Además escribe Supabase directo (p. ej. `invitations.credits` al enviar WhatsApp: iattend-vite `src/modules/GuestManagement/GuestsPage.jsx:1040`) | sección 3 [Confirmado en código] |
| iattend-events (iattend.events) | Pop del invitado (`/api/side-events/:clave/*`), confirmación pública de invitación, Photo Wall, `/api/ai/guest-chat`, y pases de Wallet a través de sus rutas Next (`iattend-events/src/app/api/wallet/pass/route.ts:31`, `side-pass/route.ts:29`). Lee el Pop público con la RPC `side_event_publico` directo con anon key | sección 3.4; `helpers/sideEventClave.js:9` [Confirmado en código] / RPC [Inferido] |
| iattend-next (iattend.mx) | `GET /api/plans` (`iattend-next/src/lib/plans.ts`), `POST /api/mail/send-mail` desde `iattend-next/src/app/api/colaboradores/route.ts:96`; el backend le pide revalidar con `LANDING_REVALIDATE_URL` al editar planes (`controllers/plans.js:92-107`) | [Confirmado en código] |

### 5.2 Supabase — catálogo global
Un solo cliente con `SUPABASE_SERVICE_ROLE_KEY` (`config/supabase.js:3-6`): todo bypassa RLS [Confirmado en código].
Generado con un script que recorre todos los .js (sin node_modules), toma el nombre literal y busca la primera operación encadenada (select → R; insert/update/upsert/delete → W). Incluye los scripts de migrations/. [Confirmado en código]

Nombres dinámicos resueltos a mano:
- controllers/whatsapp.js:153,194 y services/whatsappBulkWorker.js:87,116 `.from(counterTable)` → `side_events_guests` o `guests` (whatsapp.js:149; whatsappBulkWorker.js:85), W(update de contadores).
- controllers/walletServicio.js:166 `.from(tabla)` → `side_events_guests` o `guests` (:163), R.
- services/wallet/datosPase.js:154 `.from(tabla)` → `guests` / `side_events_guests`, R.
- controllers/adminVentas.js:297 `.from(tabla)` → `side_events` o `invitations` (:293-295), R.
- controllers/adminLia.js:35 `.from(tabla)` → `ai_conversations`, `ai_agent_logs`, `ai_daily_usage` (TABLAS, :9-24), R.
- Buckets: controllers/pagos.js:126,183 → `comprobantes-pago` (:6); router/storage.js:23,44,60,105 → `user_images` (:6); controllers/adminEditorCatalog.js:192,195,218,284 → `editor-assets` (:18); scripts: `assets` (2026-09-18 script :31) y `editor-assets` (2026-10-28 script :35).

Supabase Auth (no son tablas): `auth.getUser` / `auth.admin.*` en controllers/adminUsuarios.js, adminVentas.js, auth.js, supabase.js, supportTickets.js, ventas.js; helpers/accesoEvento.js, adminAuth.js, clientEvent.js, plannerBenefits.js; middlewares/validar-acceso-evento.js, validar-acceso-invitacion.js, validar-duenio.js, validarProspectosAuth.js; router/sideEventAcceso.js, sideEventChat.js, sideEventForm.js, storage.route.js.

#### Tablas (nombre: archivo:línea R/W)
- admin_gastos_fijos: controllers/adminGastosFijos.js:89 R · controllers/adminGastosFijos.js:110 R · controllers/adminGastosFijos.js:154 W(upsert)
- ai_agent_logs: router/ai.chat.route.js:1424 R
- ai_conversations: router/ai.chat.route.js:855 W(insert) · router/ai.chat.route.js:956 W(insert) · router/ai.chat.route.js:1020 W(insert) · router/ai.chat.route.js:1052 W(insert) · router/ai.chat.route.js:1293 R
- ai_pending_actions: router/ai.chat.route.js:970 W(insert) · router/ai.chat.route.js:1063 W(insert) · router/ai.chat.route.js:1145 W(update) · router/ai.chat.route.js:1168 W(update) · router/ai.chat.route.js:1180 W(update) · router/ai.chat.route.js:1250 W(update) · router/ai.chat.route.js:1257 W(update) · router/ai.chat.route.js:1269 W(update) · router/ai.chat.route.js:1327 R
- app_settings: router/adminSettings.js:19 R · router/adminSettings.js:28 W(upsert)
- checkout_queue: controllers/supabase.js:15 W(insert) · controllers/supabase.js:32 R · controllers/supabase.js:80 W(delete)
- configuracion_pagos: controllers/configuracionPagos.js:7 R
- editor_assets: controllers/adminEditorCatalog.js:83 R · controllers/adminEditorCatalog.js:161 R · controllers/adminEditorCatalog.js:198 R · controllers/adminEditorCatalog.js:203 W(insert) · controllers/adminEditorCatalog.js:235 W(update) · controllers/adminEditorCatalog.js:250 W(update) · controllers/adminEditorCatalog.js:260 R · controllers/adminEditorCatalog.js:271 R · controllers/adminEditorCatalog.js:278 W(delete) · migrations/2026-10-28_sembrar_editor_catalog.js:79 R · migrations/2026-10-28_sembrar_editor_catalog.js:88 W(insert)
- editor_categories: controllers/adminEditorCatalog.js:82 R · controllers/adminEditorCatalog.js:105 R · controllers/adminEditorCatalog.js:109 W(insert) · controllers/adminEditorCatalog.js:133 W(update) · controllers/adminEditorCatalog.js:149 W(update) · controllers/adminEditorCatalog.js:163 R · controllers/adminEditorCatalog.js:166 W(delete) · controllers/adminEditorCatalog.js:185 R · migrations/2026-10-28_sembrar_editor_catalog.js:68 R · migrations/2026-10-28_sembrar_editor_catalog.js:72 W(insert)
- event_photos: router/photos.js:45 R · router/photos.js:83 W(insert) · router/photos.js:112 R · router/photos.js:140 R · router/photos.js:205 R · router/photos.js:233 W(delete)
- fonts: controllers/adminFonts.js:56 R · controllers/adminFonts.js:131 W(insert) · controllers/adminFonts.js:167 R · controllers/adminFonts.js:191 W(update)
- gift_brands: controllers/adminGiftBrands.js:79 R · controllers/adminGiftBrands.js:134 R · controllers/adminGiftBrands.js:180 W(insert) · controllers/adminGiftBrands.js:230 R · controllers/adminGiftBrands.js:317 W(update) · controllers/adminGiftBrands.js:342 R · controllers/adminGiftBrands.js:360 W(delete) · migrations/2026-09-18_subir_logos_gift_brands.js:64 R · migrations/2026-09-18_subir_logos_gift_brands.js:118 W(update)
- guests: controllers/guestImport.js:321 R · controllers/importarDeEvento.js:48 R · controllers/importarDeEvento.js:122 R · controllers/reminderTemplates.js:298 R · controllers/whatsappWebhook.js:254 R · helpers/plannerTemplate.js:90 R · helpers/plannerTemplate.js:99 W(insert) · helpers/plannerTemplate.js:158 W(delete) · helpers/plannerTemplate.js:159 W(delete) · middlewares/validar-acceso-evento.js:40 R · models/lia.bloques.js:62 R · models/lia.bloques.js:86 R · models/lia.bloques.js:98 R · models/lia.bloques.js:118 R · router/ai.chat.route.js:250 R · router/invitationPublic.js:101 W(insert) · router/invitationPublic.js:110 W(insert) · router/invitationPublic.js:115 W(delete) · services/wallet/datosPase.js:310 R · services/whatsappBulkWorker.js:47 W(update) · services/whatsappBulkWorker.js:54 W(update)
- invitation_message_dispatches: controllers/conversacionesPop.js:36 R · controllers/whatsapp.js:54 W(insert) · controllers/whatsappWebhook.js:84 W(update) · controllers/whatsappWebhook.js:231 R · controllers/whatsappWebhook.js:243 R · controllers/whatsappWebhook.js:264 R · controllers/whatsappWebhook.js:278 R · controllers/whatsappWebhook.js:295 R · controllers/whatsappWebhook.js:376 R · services/whatsappBulkWorker.js:191 W(insert)
- invitation_reminder_dispatches: controllers/reminderTemplates.js:313 R · controllers/whatsapp.js:163 W(insert) · controllers/whatsappWebhook.js:126 W(update) · services/whatsappBulkWorker.js:95 W(insert)
- invitation_send_batch_items: controllers/reminderTemplates.js:358 W(insert) · controllers/whatsapp.js:275 W(insert) · services/whatsappBulkWorker.js:164 R · services/whatsappBulkWorker.js:218 W(update)
- invitation_send_batches: controllers/reminderTemplates.js:342 W(insert) · controllers/reminderTemplates.js:362 W(update) · controllers/whatsapp.js:258 W(insert) · controllers/whatsapp.js:290 W(update) · services/whatsappBulkWorker.js:156 R · services/whatsappBulkWorker.js:228 R · services/whatsappBulkWorker.js:234 W(update) · services/whatsappBulkWorker.js:245 R · services/whatsappBulkWorker.js:252 W(update) · services/whatsappBulkWorker.js:297 R
- invitations: controllers/adminFonts.js:80 R · controllers/adminGiftBrands.js:61 R · controllers/adminInvitaciones.js:40 R · controllers/adminInvitaciones.js:112 R · controllers/adminInvitaciones.js:155 W(update) · controllers/adminInvitaciones.js:269 W(update) · controllers/adminInvitaciones.js:279 R · controllers/adminVentas.js:228 R · controllers/adminVentas.js:229 R · controllers/auth.js:298 R · controllers/auth.js:349 R · controllers/auth.js:457 R · controllers/importarDeEvento.js:29 R · controllers/importarDeEvento.js:112 R · controllers/invitation.js:10 W(update) · controllers/invitation.js:40 W(update) · controllers/invitation.js:70 W(update) · controllers/invitation.js:116 W(update) · controllers/invitation.js:147 R · controllers/invitation.js:171 W(update) · controllers/invitation.js:202 R · controllers/invitation.js:229 W(update) · controllers/invitation.js:289 W(insert) · controllers/invitation.js:312 W(update) · controllers/payment.js:85 R · controllers/payment.js:101 R · controllers/planner.js:255 R · controllers/planner.js:269 W(update) · controllers/plans.js:67 R · controllers/supabase.js:70 W(insert) · controllers/supabase.js:263 R · controllers/supabase.js:274 W(update) · controllers/supabase.js:288 W(insert) · controllers/supabase.js:426 W(insert) · controllers/supabase.js:448 R · controllers/supabase.js:475 W(update) · controllers/supportTickets.js:49 R · controllers/ventas.js:84 R · controllers/ventas.js:187 R · controllers/ventas.js:281 W(insert) · controllers/ventas.js:324 W(delete) · controllers/ventas.js:443 W(delete) · helpers/accesoEvento.js:43 R · helpers/clientEvent.js:183 R · helpers/clientEvent.js:328 W(insert) · helpers/detallesPdf.js:26 R · helpers/plannerTemplate.js:17 R · helpers/plannerTemplate.js:37 R · helpers/plannerTemplate.js:55 W(insert) · helpers/plannerTemplate.js:163 W(delete) · middlewares/validar-acceso-evento.js:90 R · middlewares/validar-acceso-invitacion.js:35 R · models/lia.bloques.js:97 R · models/lia.bloques.js:152 R · router/ai.chat.route.js:405 R · router/ai.chat.route.js:1412 R · router/invitation.js:87 W(insert) · router/invitation.js:118 W(update) · router/invitationPublic.js:67 R · router/invitationPublic.js:140 W(update) · router/photos.js:33 R · router/storage.js:93 R · services/wallet/datosPase.js:309 R · services/whatsappBulkWorker.js:261 R · services/whatsappBulkWorker.js:268 W(update)
- onboarding_slides: controllers/adminOnboarding.js:100 R · controllers/adminOnboarding.js:116 R · controllers/adminOnboarding.js:125 W(insert) · controllers/adminOnboarding.js:144 W(update) · controllers/adminOnboarding.js:159 W(delete) · controllers/adminOnboarding.js:171 W(update)
- pagos: controllers/adminVentas.js:67 R · controllers/pagos.js:44 W(insert) · controllers/pagos.js:111 R · controllers/pagos.js:149 R · controllers/pagos.js:191 W(update) · controllers/ventasEcommerce.js:50 R · controllers/ventasEcommerce.js:112 W(insert) · helpers/comisionStripe.js:93 R · helpers/comisionStripe.js:112 W(update)
- photo_likes: router/photos.js:122 R · router/photos.js:165 R · router/photos.js:172 W(delete) · router/photos.js:174 R · router/photos.js:179 W(insert) · router/photos.js:181 R
- planner_benefits: controllers/adminUsuarios.js:103 R · controllers/adminUsuarios.js:151 W(upsert) · controllers/adminUsuarios.js:216 W(upsert) · controllers/supabase.js:170 R · controllers/supabase.js:178 W(update) · controllers/supabase.js:182 W(insert) · helpers/plannerBenefits.js:12 R
- planner_events: controllers/adminUsuarios.js:104 R · controllers/planner.js:61 W(insert) · controllers/planner.js:117 W(insert) · controllers/planner.js:149 W(update) · controllers/planner.js:169 W(update) · controllers/planner.js:178 R · controllers/planner.js:201 W(update) · controllers/planner.js:223 W(update) · controllers/planner.js:344 W(insert) · controllers/planner.js:380 W(insert) · controllers/planner.js:413 W(update)
- planner_notes: helpers/plannerTemplate.js:136 R · helpers/plannerTemplate.js:139 W(insert) · helpers/plannerTemplate.js:162 W(delete)
- plans: config/plans.js:23 R · controllers/adminOnboarding.js:68 R · controllers/plans.js:204 R · controllers/plans.js:210 W(update)
- pop_events: migrations/2026-07-25_side_pop_events_wallclock_time.js:106 R · migrations/2026-07-25_side_pop_events_wallclock_time.js:140 W(update)
- pops_suscripciones: helpers/popsSuscripcion.js:39 R · helpers/popsSuscripcion.js:60 R · helpers/popsSuscripcion.js:76 W(upsert) · helpers/popsSuscripcion.js:154 W(upsert) · helpers/popsSuscripcion.js:171 W(update)
- profiles: controllers/adminInvitaciones.js:28 R · controllers/adminInvitaciones.js:76 R · controllers/adminInvitaciones.js:140 R · controllers/adminInvitaciones.js:257 R · controllers/adminInvitaciones.js:292 W(update) · controllers/adminUsuarios.js:48 W(update) · controllers/adminUsuarios.js:144 R · controllers/adminUsuarios.js:191 R · controllers/adminUsuarios.js:204 W(upsert) · controllers/adminUsuarios.js:212 W(upsert) · controllers/adminVentas.js:179 R · controllers/adminVentas.js:201 R · controllers/adminVentas.js:420 R · controllers/adminVentas.js:511 W(upsert) · controllers/adminVentas.js:525 W(upsert) · controllers/auth.js:20 R · controllers/auth.js:328 R · controllers/auth.js:335 W(insert) · controllers/auth.js:363 R · controllers/auth.js:435 W(upsert) · controllers/auth.js:477 W(update) · controllers/supabase.js:501 R · controllers/supabase.js:516 W(insert) · controllers/supportTickets.js:60 R · controllers/ventas.js:27 R · controllers/ventas.js:54 R · controllers/ventas.js:55 R · controllers/ventas.js:211 R · controllers/ventas.js:231 R · controllers/ventas.js:265 W(update) · controllers/ventas.js:270 W(delete) · controllers/ventas.js:303 W(delete) · controllers/ventas.js:326 W(delete) · helpers/accesoEvento.js:21 R · helpers/adminAuth.js:19 R · helpers/clientEvent.js:209 R · helpers/clientEvent.js:226 W(upsert) · helpers/clientEvent.js:239 W(update) · helpers/clientEvent.js:247 W(delete) · helpers/clientEvent.js:297 R · helpers/plannerBenefits.js:66 R · helpers/plannerTemplate.js:177 W(update) · middlewares/validar-acceso-evento.js:61 R · middlewares/validar-acceso-invitacion.js:36 R · middlewares/validar-planner.js:14 R · middlewares/validar-planner.js:36 R · middlewares/validarProspectosAuth.js:38 R · router/sideEventAcceso.js:36 R · router/sideEventChat.js:112 R · router/sideEventForm.js:185 R · router/storage.route.js:40 R
- prospectos_ig: controllers/prospectos.js:24 R · controllers/prospectos.js:45 R · controllers/prospectos.js:75 W(update) · controllers/prospectos.js:137 R · controllers/prospectos.js:157 W(update) · controllers/prospectos.js:183 R · controllers/prospectos.js:206 W(update) · controllers/prospectos.js:233 R · controllers/whatsappWebhook.js:197 W(insert) · helpers/prospectosScheduler.js:11 W(update)
- reminder_templates: controllers/reminderTemplates.js:117 R · controllers/reminderTemplates.js:132 R · controllers/reminderTemplates.js:141 W(insert) · controllers/reminderTemplates.js:156 R · controllers/reminderTemplates.js:169 W(update) · controllers/reminderTemplates.js:183 W(delete) · controllers/reminderTemplates.js:195 W(update) · controllers/reminderTemplates.js:268 R
- save_the_date_reactions: router/saveTheDate.js:16 R · router/saveTheDate.js:31 W(delete)
- save_the_dates: helpers/plannerTemplate.js:126 R · helpers/plannerTemplate.js:130 W(insert) · helpers/plannerTemplate.js:161 W(delete)
- side_event_acceso: router/sideEventAcceso.js:43 R
- side_event_form_responses: router/sideEventForm.js:141 R · router/sideEventForm.js:205 R · router/sideEventForm.js:235 R · router/sideEventForm.js:240 R · router/sideEventForm.js:258 W(upsert) · router/sideEventForm.js:275 R · router/sideEventForm.js:279 W(upsert) · router/sideEventForm.js:294 R · services/wallet/datosPase.js:411 R
- side_event_messages: router/sideEventChat.js:133 R · router/sideEventChat.js:191 W(insert) · router/sideEventChat.js:211 R · router/sideEventChat.js:239 R · router/sideEventChat.js:277 W(update) · router/sideEventChat.js:297 W(update)
- side_event_reactions: router/sideEventChat.js:153 R · router/sideEventChat.js:220 R · router/sideEventChat.js:222 W(delete) · router/sideEventChat.js:223 W(insert)
- side_events: controllers/adminVentas.js:188 R · controllers/adminVentas.js:189 R · controllers/adminVentas.js:191 R · controllers/conversacionesPop.js:30 R · controllers/importarDeEvento.js:37 R · controllers/importarDeEvento.js:39 R · controllers/importarDeEvento.js:101 R · controllers/payment.js:49 R · controllers/planner.js:432 R · controllers/planner.js:444 W(update) · controllers/supabase.js:247 W(insert) · helpers/accesoEvento.js:49 R · helpers/plannerTemplate.js:116 R · helpers/plannerTemplate.js:119 W(insert) · helpers/plannerTemplate.js:155 R · helpers/plannerTemplate.js:157 W(delete) · helpers/popEvent.js:80 W(insert) · helpers/popEvent.js:150 R · helpers/popEvent.js:154 W(update) · helpers/sideEventClave.js:32 R · helpers/sideEventClave.js:39 R · helpers/sideEventClave.js:42 R · middlewares/validar-acceso-evento.js:67 R · migrations/2026-07-25_side_pop_events_wallclock_time.js:69 R · migrations/2026-07-25_side_pop_events_wallclock_time.js:95 W(update) · router/adminStorage.js:81 R · router/ai.chat.route.js:261 R · router/lectorPop.js:37 R · router/sideEventAcceso.js:46 R · router/sideEventArchivo.js:39 R · router/sideEventArchivo.js:61 W(update) · router/sideEventArchivo.js:85 W(delete) · router/sideEventChat.js:37 R · router/sideEventForm.js:34 R · router/sideEventGuardar.js:76 W(update) · router/sideEventGuardar.js:99 R · router/storage.route.js:39 R · services/wallet/datosPase.js:384 R
- side_events_guests: controllers/guestImport.js:320 R · controllers/importarDeEvento.js:49 R · controllers/importarDeEvento.js:121 R · controllers/reminderTemplates.js:293 R · controllers/walletServicio.js:62 R · controllers/walletServicio.js:66 R · helpers/plannerTemplate.js:156 W(delete) · middlewares/validar-acceso-evento.js:39 R · router/ai.chat.route.js:272 R · router/ai.chat.route.js:529 R · router/lectorPop.js:52 R · router/lectorPop.js:74 W(update) · router/sideEventAcceso.js:54 R · router/sideEventArchivo.js:80 W(delete) · router/sideEventChat.js:56 R · router/sideEventChat.js:150 R · router/sideEventChat.js:248 R · router/sideEventForm.js:144 R · router/sideEventForm.js:149 R · router/sideEventForm.js:156 R · router/sideEventForm.js:301 R · router/sideEventForm.js:305 R · router/sideEventInvitado.js:41 R · router/sideEventInvitado.js:55 R · router/sideEventInvitado.js:98 W(update) · router/sideEventInvitado.js:106 W(update) · router/sideEventInvitado.js:119 W(update) · router/sideEventPublic.js:80 R · router/sideEventPublic.js:152 W(insert) · router/sideEventPublic.js:165 W(insert) · router/sideEventPublic.js:170 W(delete) · services/wallet/datosPase.js:385 R · services/whatsappBulkWorker.js:66 W(update)
- support_tickets: controllers/msiPlazo.js:62 W(insert) · controllers/msiPlazo.js:70 W(update) · controllers/planner.js:224 W(insert) · controllers/supportTickets.js:110 W(insert) · controllers/supportTickets.js:131 W(update) · controllers/supportTickets.js:143 R · controllers/supportTickets.js:172 W(update)
- tables: helpers/plannerTemplate.js:75 R · helpers/plannerTemplate.js:82 W(insert) · helpers/plannerTemplate.js:160 W(delete) · models/lia.bloques.js:52 R · router/ai.chat.route.js:433 R · router/ai.chat.route.js:491 R · router/ai.chat.route.js:1174 R · services/wallet/datosPase.js:319 R
- vendedores: controllers/adminVentas.js:318 R · controllers/adminVentas.js:406 R · controllers/adminVentas.js:463 W(insert) · controllers/adminVentas.js:562 R · controllers/adminVentas.js:588 W(update) · controllers/prospectos.js:92 R · controllers/prospectos.js:251 R · controllers/vendedores.js:16 R · controllers/ventas.js:172 R · controllers/ventas.js:366 R · controllers/ventasEcommerce.js:22 R · controllers/whatsappWebhook.js:163 R · middlewares/validarProspectosAuth.js:57 R
- vendedores_metricas: controllers/vendedores.js:51 R
- ventas: controllers/adminVentas.js:18 R · controllers/adminVentas.js:152 W(update) · controllers/adminVentas.js:200 R · controllers/adminVentas.js:246 R · controllers/adminVentas.js:309 R · controllers/adminVentas.js:340 W(insert) · controllers/adminVentas.js:371 R · controllers/pagos.js:26 R · controllers/pagos.js:93 R · controllers/vendedores.js:65 R · controllers/vendedores.js:101 R · controllers/ventas.js:311 W(insert) · controllers/ventas.js:387 W(insert) · controllers/ventas.js:419 R · controllers/ventas.js:436 W(update) · controllers/ventasEcommerce.js:77 R · controllers/ventasEcommerce.js:88 W(update) · controllers/ventasEcommerce.js:94 W(insert)
- ventas_comprobante_pendiente: controllers/adminVentas.js:66 R · controllers/adminVentas.js:357 R
- ventas_saldo: controllers/adminVentas.js:65 R · controllers/pagos.js:61 R · controllers/vendedores.js:118 R
- wallet_devices: controllers/walletServicio.js:100 W(upsert) · controllers/walletServicio.js:130 W(delete) · services/wallet/avisos.js:24 W(delete)
- wallet_geocodes: services/wallet/geocodificar.js:64 R · services/wallet/geocodificar.js:73 W(upsert)
- wallet_passes: controllers/walletServicio.js:87 R · controllers/walletServicio.js:114 R · controllers/walletServicio.js:168 R · controllers/walletServicio.js:192 R · helpers/walletScheduler.js:33 R · services/wallet/avisos.js:33 R · services/wallet/avisos.js:36 W(update) · services/wallet/avisos.js:43 W(update) · services/wallet/datosPase.js:169 R · services/wallet/datosPase.js:176 W(update) · services/wallet/datosPase.js:189 W(insert) · services/wallet/datosPase.js:192 R
- wallet_registrations: controllers/walletServicio.js:101 R · controllers/walletServicio.js:104 W(insert) · controllers/walletServicio.js:111 R · controllers/walletServicio.js:126 W(delete) · controllers/walletServicio.js:128 R · services/wallet/avisos.js:18 R
- whatsapp_freetext_dispatches: controllers/conversacionesPop.js:75 R · controllers/whatsapp.js:364 W(insert) · controllers/whatsappWebhook.js:96 W(update)
- whatsapp_incoming_messages: controllers/conversacionesPop.js:53 R · controllers/conversacionesPop.js:55 R · controllers/conversacionesPop.js:134 W(update) · controllers/whatsappWebhook.js:408 W(upsert)

#### RPCs (nombre: archivo:línea; todas son llamadas, la R/W la da la función)
- admin_storage_stats: router/adminStorage.js:49
- assign_guest_table: router/ai.chat.route.js:1199
- bulk_create_guests: controllers/guestImport.js:400
- bulk_set_guest_companions: controllers/guestImport.js:416
- canjear_creditos_lia: router/ai.credits.route.js:30
- comprar_storage_extra: router/storage.route.js:149
- comprar_storage_pop: router/storage.route.js:65
- consume_lia_credits: router/ai.chat.route.js:996 · router/ai.chat.route.js:1087 · router/ai.write.route.js:133
- consumir_evento_gratis: controllers/planner.js:48
- create_table: router/ai.chat.route.js:1217
- delete_table: router/ai.chat.route.js:1230
- devolver_evento_gratis: controllers/planner.js:57
- editor_asset_usage: controllers/adminEditorCatalog.js:66
- get_event_details: router/ai.chat.route.js:309 · router/ai.chat.route.js:1362
- get_event_summary: router/ai.chat.route.js:299 · router/ai.chat.route.js:633 · router/ai.chat.route.js:814 · router/ai.write.route.js:77
- get_failed_dispatches: router/ai.chat.route.js:352
- get_font_usage: controllers/adminFonts.js:64 · controllers/adminFonts.js:175
- get_gift_brand_usage: controllers/adminGiftBrands.js:86 · controllers/adminGiftBrands.js:211
- get_guests_by_status: router/ai.chat.route.js:316
- get_guests_without_table: router/ai.chat.route.js:304
- get_latest_messages: router/ai.chat.route.js:334
- get_lia_credits_status: router/ai.chat.route.js:787 · router/ai.write.route.js:67
- get_or_create_daily_usage: router/ai.chat.route.js:637 · router/ai.credits.route.js:56
- get_recent_state_changes: router/ai.chat.route.js:520 · router/ai.chat.route.js:635
- get_seen_not_replied: router/ai.chat.route.js:347 · router/ai.chat.route.js:521 · router/ai.chat.route.js:636
- get_side_event_guests: router/ai.chat.route.js:561
- get_side_events_summary: models/lia.bloques.js:177 · router/ai.chat.route.js:523 · router/ai.chat.route.js:553
- get_tables_occupancy: router/ai.chat.route.js:357
- get_unread_messages: router/ai.chat.route.js:342 · router/ai.chat.route.js:522 · router/ai.chat.route.js:634
- get_whatsapp_history: router/ai.chat.route.js:329
- importar_invitados: controllers/guestImport.js:384
- increment_invitation_credits: controllers/supabase.js:207
- increment_side_event_credits: helpers/popEvent.js:142
- log_ai_interaction: controllers/guestImport.js:117 · controllers/guestImport.js:132 · controllers/guestImport.js:250 · router/ai.chat.route.js:984 · router/ai.chat.route.js:1075 · router/ai.chat.route.js:1110 · router/ai.chat.route.js:1512 · router/ai.pdf.route.js:128 · router/ai.write.route.js:124
- pop_es_plus: helpers/popPlus.js:7
- pop_storage_usage: router/storage.route.js:109
- pops_plan_de: controllers/planner.js:331
- submit_action_feedback: router/ai.chat.route.js:1335
- submit_message_feedback: router/ai.chat.route.js:1301
- update_event_date: router/ai.chat.route.js:1208
- update_guest_state: router/ai.chat.route.js:1189
- update_side_event_guest_state: router/ai.chat.route.js:1241

#### Buckets de Storage
- assets: migrations/2026-10-28_sembrar_editor_catalog.js:93 R(list) · migrations/2026-10-28_sembrar_editor_catalog.js:97 R(url)(getPublicUrl)
- event-photos: router/photos.js:63 W(upload) · router/photos.js:73 R(url)(getPublicUrl) · router/photos.js:226 W(del)(remove)
- media: controllers/whatsappWebhook.js:56 W(upload) · controllers/whatsappWebhook.js:61 R(url)(getPublicUrl)
- pop-material: router/sideEventAcceso.js:65 R(signed)(createSignedUrl) · router/storage.route.js:120 W(signed upload)(createSignedUploadUrl) · router/storage.route.js:136 W(del)(remove)
- editor-assets: controllers/adminEditorCatalog.js:192 W(upload) · :195 R(getPublicUrl) · :218 W(remove, rollback) · :284 W(remove); scripts 2026-10-28 :108,:110
- user_images: router/storage.js:23,44,60,105 (list ×2, move, remove: limpieza de temporales del Save the Date)
- comprobantes-pago: controllers/pagos.js:126 R(createSignedUrl, 1 h) · :183 W(upload, upsert)

#### Canales Realtime (broadcast sin contenido: `canal.httpSend("cambio", …)` y `removeChannel`, router/sideEventChat.js:65-73 y router/sideEventForm.js:55-63; el backend solo emite, no escucha)
- `side_chat_${eventoId}`: router/sideEventChat.js:67
- `side_form_${eventoId}`: router/sideEventForm.js:57


RPC por tipo [Inferido por nombre y uso]: escritura = assign_guest_table, bulk_create_guests, bulk_set_guest_companions, canjear_creditos_lia, comprar_storage_extra, comprar_storage_pop, consume_lia_credits, consumir_evento_gratis, create_table, delete_table, devolver_evento_gratis, importar_invitados, increment_invitation_credits, increment_side_event_credits, log_ai_interaction, submit_action_feedback, submit_message_feedback, update_event_date, update_guest_state, update_side_event_guest_state, get_or_create_daily_usage (crea fila); el resto es lectura.

**Tablas / RPCs / buckets que no se crean en el repo** (solo existen en la base): ver punto G-18 del área admin en la sección 10 [Confirmado en código].

### 5.3 Servicios externos [Confirmado en código salvo nota]
| Servicio | Uso | Dónde |
|---|---|---|
| Stripe | Checkout (pago y suscripción), webhook, prices/lookup keys, cupones de planner, Billing Portal, balance/charges/payouts/disputes para Admin, comisiones | ver detalle abajo |
| WhatsApp Cloud API (Meta Graph) | `POST graph.facebook.com/v22.0/{WA_PHONE_NUMBER_ID}/messages` (plantillas y texto libre); media con `v19.0`; webhook entrante en `/api/webhook/whatsapp` | `controllers/whatsapp.js:42-49,138-145,331-340`; `services/whatsappBulkWorker.js:126-136`; `controllers/whatsappWebhook.js:34-49,453-463` |
| Anthropic | `claude-sonnet-4-6` (Lia organizador, write, pdf-info), `claude-haiku-4-5` (guest-chat, respaldo import/map) | `config/ai.config.js:13-14` |
| OpenAI | `gpt-4o-mini` responde el intent `ACCION` de Lia | `config/ai.config.js:15`; `models/ai.orchestrator.js:136-205` |
| Google Gemini | `gemini-2.5-flash`: clasificador de intent, responde `CONSULTA_SIMPLE`, importador de Excel | `config/ai.config.js:16`; `models/ai.orchestrator.js:44-76,208-285`; `controllers/guestImport.js:85-92,274-283` |
| Apple Wallet / APNs | Firma con `passkit-generator` y .p12 en Base64; push HTTP/2 a `api.push.apple.com` con el mismo certificado | `services/wallet/walletService.js:116-125`; `services/wallet/apns.js:13-67` |
| Google Maps (sin API key) | Sigue redirecciones del link guardado y parsea coordenadas/nombre | `services/wallet/geocodificar.js:20-76` |
| Google Fonts (endpoint no oficial) | Buscador de Admin → Fonts | `controllers/adminFonts.js:22` |
| Gmail SMTP (nodemailer) | Todos los correos transaccionales | `controllers/mailer.js:6-12` |
| MongoDB | Solo `/api/auth` legacy | `database/config.js:8-12` |
| iattend-next (revalidación) | `fetch(LANDING_REVALIDATE_URL)` con `x-revalidate-secret` | `controllers/plans.js:92-107` |

#### Stripe en detalle
Instancias separadas en index.js:9, payment.js:4, stripe.catalog.js:24, msiPlazo.js:6, comisionStripe.js:16, plans.js:7, adminStripe.js:7, comprar.js:16, popsSuscripcion.js:4 [Confirmado en código].

Llamadas: `checkout.sessions.create` (payment.js:58,118,171,215,262,298; comprar.js:32; popsSuscripcion.js:46), `checkout.sessions.retrieve` (comisionStripe.js:63), `checkout.sessions.list` (adminStripe.js:37), `webhooks.constructEvent` (index.js:68), `prices.list` (payment.js:350; popsSuscripcion.js:26), `prices.retrieve` (stripe.catalog.js:73; plans.js:21,176), `paymentIntents.retrieve` (msiPlazo.js:32), `balanceTransactions.list` (comisionStripe.js:28-30; adminStripe.js:125-127), `charges.list` (comisionStripe.js:45-47; adminStripe.js:35), `balance.retrieve`, `payouts.list`, `disputes.list` (adminStripe.js:33-36), `subscriptions.retrieve` (popsSuscripcion.js:94,116; router/popsSuscripcion.js:107), `customers.retrieve`, `invoices.list`, `paymentMethods.list` (router/popsSuscripcion.js:109-116), `billingPortal.sessions.create` (router/popsSuscripcion.js:74) [Confirmado en código]. Cupones de planner: helpers/plannerBenefits.js (`cuponDePorcentaje`, fuera de mi área) [Confirmado en código].

**Eventos de Stripe manejados** (index.js:59-97 + helpers/popsSuscripcion.js:100-124):
| Evento | Manejo |
|---|---|
| `checkout.session.completed` (mode `subscription` con `metadata.popsSuscripcion='1'`) | `suscripcionPagada` → `subscriptions.retrieve` → upsert `pops_suscripciones` (popsSuscripcion.js:90-97) [Confirmado en código] |
| `checkout.session.completed` (mode `payment`) | `processingPayment(session)` (index.js:90-93; supabase.js:87-161) [Confirmado en código] |
| `customer.subscription.created/updated/deleted` | Solo si `esDePops` (metadata o lookup key) → `sincronizarSuscripcion` (popsSuscripcion.js:104-109) [Confirmado en código] |
| `invoice.paid`, `invoice.payment_failed` | Relee la suscripción (`inv.subscription` o `inv.parent.subscription_details.subscription`) y sincroniza (popsSuscripcion.js:110-120) [Confirmado en código] |
| Cualquier otro (refunds, disputes, `checkout.session.async_payment_*`, `expired`) | Ignorado, responde 200 (index.js:95) [Confirmado en código] |

**Ruteo de `processingPayment` por metadata** (supabase.js:87-161):
1. `plannerEventId` → `revisarPlazoMSI` + `finalizarEventoPlanner` (l.94-98).
2. Sin `priceId` → no hace nada (l.101) — incluye **todos los Payment Links** de Stripe (no llevan esta metadata) [Inferido].
3. `giftType === 'gift'` → `processGiftPayment` (l.103-106).
4. Producto = `PRODUCTS[priceId]` || plan del catálogo por `stripe_price_id` || precio a meses (`installmentByPriceId`) (l.111-116).
5. `revisarPlazoMSI` (l.120).
6. `queueId` + plan → invitación desde queue + venta (l.123-127).
7. `userId` sin `invitationId` → plan: invitación nueva + venta; `pops`: `sumarPopsGratis` (l.129-137).
8. `sideEventId` + credits → créditos de Pop (l.140-143).
9. `invitationId` → credits / side / plan(+venta) (l.147-160).

**Metadata usada**: `invitationId, priceId, sideEventId, userId, userEmail, name, phoneNumber, label, plan, owners (JSON), queueId, aMeses ('1'), lookupKey, msiMonths (sesiones viejas), giftType, giftEmail, senderName, recipientName, giftMessage, plannerEventId, plannerDiscountPct, plannerId, origen ('comprar'), productKey, popsSuscripcion ('1')` + `client_reference_id` y `subscription_data.metadata` en Pops+ (payment.js:31-33,64,131-135,177-188,221-230,268-275,304-312; comprar.js:37; popsSuscripcion.js:53-55; plannerBenefits.js:72; msiPlazo.js:80-83) [Confirmado en código].

**Lookup keys**: `pops_pro_monthly` (Pops+, helpers/popsSuscripcion.js:18), `flash_event` (Pop suelto, helpers/popEvent.js:13). Los `lookupKey` del front `{plan}_meses` / `{plan}_msi_{N}` **no son lookup keys de Stripe**: se resuelven en código contra `PRECIO_A_MESES` (stripe.installments.js:45-53) [Confirmado en código]. Comentario en stripe.products.js:64 menciona un lookup viejo `pro_promo_3999` (solo histórico) [Confirmado en código].

**IDs fijos en código**: price/product IDs en config/stripe.catalog.js:26-48 y config/stripe.products.js:7-73; portal `bpc_1Uf503…` (popsSuscripcion.js:19); Payment Links `buy.stripe.com/…` en migrations/2026-10-03:30-32 [Confirmado en código].

---

## 6. Variables de entorno
No hay accesos con corchetes ni destructuring de `process.env` (grep) [Confirmado en código].

| Variable | Archivo:línea | Para qué |
|---|---|---|
| PORT | index.js:184,185 | Puerto de Express |
| DB_CNN | database/config.js:8 | Conexión Mongo (solo /api/auth) |
| SECRET_JWT_SEED | helpers/jwt.js:9,30,54; middlewares/validar-jwt.js:20; validar-vendedor-jwt.js:19; validar-vendedor-o-admin.js:15; validarProspectosAuth.js:16 | Firma/verificación de JWT propios (usuario 8 h, vendedor 24 h) |
| SUPABASE_URL | config/supabase.js:4 | Cliente Supabase |
| SUPABASE_SERVICE_ROLE_KEY | config/supabase.js:5 | Cliente Supabase con service role |
| ANTHROPIC_API_KEY | config/ai.config.js:6 | Claude (Sonnet 4.6 / Haiku 4.5) |
| OPENAI_API_KEY | config/ai.config.js:7 | gpt-4o-mini (intent ACCION del orquestador, models/ai.orchestrator.js:341) |
| GEMINI_API_KEY | config/ai.config.js:8 | gemini-2.5-flash |
| STRIPE_SECRET_KEY | index.js:9; config/stripe.catalog.js:24; controllers/adminStripe.js:7; msiPlazo.js:6; payment.js:4; planner.js:11; plans.js:7; helpers/comisionStripe.js:16; plannerBenefits.js:5; popEvent.js:5; popsSuscripcion.js:4; router/comprar.js:16 | API de Stripe |
| STRIPE_WEBHOOK_SECRET | index.js:71 | Firma del webhook de Stripe |
| EMAIL_USER | controllers/mailer.js:9,20 | Cuenta Gmail remitente |
| EMAIL_PASS | controllers/mailer.js:10 | Contraseña de app de Gmail |
| SUPPORT_EMAIL | controllers/supportTickets.js:7; controllers/msiPlazo.js:21 | Destino de reportes (default `contacto.iattend@gmail.com`) |
| WA_ACCESS_TOKEN | controllers/whatsapp.js:40,136,314; whatsappWebhook.js:37,45,455,461; services/whatsappBulkWorker.js:125 | Token de WhatsApp Cloud API |
| WA_PHONE_NUMBER_ID | controllers/whatsapp.js:39,135,313; services/whatsappBulkWorker.js:124 | Número emisor de WhatsApp |
| WA_WEBHOOK_VERIFY_TOKEN | controllers/whatsappWebhook.js:17 | Verificación del webhook de Meta |
| APPLE_TEAM_ID | services/wallet/walletService.js:205 | Pase de Wallet |
| APPLE_PASS_TYPE_ID | services/wallet/walletService.js:204; services/wallet/apns.js:29; controllers/walletServicio.js:81 | Pase de Wallet / topic APNs |
| APPLE_WALLET_CERT_PASSWORD | services/wallet/walletService.js:119 | Contraseña del .p12 |
| APPLE_WALLET_P12_BASE64 | services/wallet/walletService.js:117 | Certificado del pase |
| APPLE_WWDR_CERT_BASE64 | services/wallet/walletService.js:118 | Certificado WWDR |
| WALLET_WEB_SERVICE_URL | services/wallet/datosPase.js:31; helpers/walletScheduler.js:59 | URL del servicio web de PassKit (sin ella no hay actualizaciones) |
| WALLET_CUENTA_REGRESIVA | helpers/walletScheduler.js:59 | `off` apaga la cuenta regresiva |
| EVENTS_URL | services/wallet/datosPase.js:30 | Base de links al invitado (default `https://iattend.events`) |
| CLIENT_URL | controllers/planner.js:92,374; router/comprar.js:22; router/popsSuscripcion.js:22 | Origen por omisión de los regresos de Stripe (default `https://www.iattend.site`) |
| LANDING_REVALIDATE_URL | controllers/plans.js:93 | Revalidar la landing (iattend-next) al editar planes |
| LANDING_REVALIDATE_SECRET | controllers/plans.js:94 | Secreto de esa revalidación |
| ECOMMERCE_VENTAS_EN_TEST | controllers/ventasEcommerce.js:43 | `1` registra ventas ecommerce también en modo test |
| SIDE_EVENT_NUMERO_SIEMPRE | helpers/sideEventClave.js:18 | `1` acepta siempre el id numérico como clave de side event |

Nombres presentes en `.env` local (solo nombres): ANTHROPIC_API_KEY, APPLE_* (5), CLIENT_URL, DB_CNN, EMAIL_PASS, EMAIL_USER, GEMINI_API_KEY, LANDING_REVALIDATE_SECRET, LANDING_REVALIDATE_URL, OPENAI_API_KEY, PORT, SECRET_JWT_SEED, STRIPE_PUBLIC_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL, WA_ACCESS_TOKEN, WA_PHONE_NUMBER_ID, WA_WEBHOOK_VERIFY_TOKEN [Confirmado en código].
- `STRIPE_PUBLIC_KEY` está en `.env` y en la documentación pero **ningún .js la lee** [Confirmado en código].
- Usadas en código y ausentes del `.env` local: SUPPORT_EMAIL, WALLET_WEB_SERVICE_URL, WALLET_CUENTA_REGRESIVA, EVENTS_URL, ECOMMERCE_VENTAS_EN_TEST, SIDE_EVENT_NUMERO_SIEMPRE (todas con default o apagado seguro) [Confirmado en código]. Lo que haya en producción (DigitalOcean) [Sin confirmar].

---

## 7. Design system

No aplica: es un backend sin UI. Lo único visual que genera son correos HTML (`controllers/templates/*`, con assets en el bucket público `assets/emails/welcome`, `controllers/templates/welcomeEnvelope.js:15`) y la plantilla del pase de Wallet (`models/wallet/pass.pass/`, ícono con el marino de la marca `#1c3249` según CLAUDE.md) [Confirmado en código / color Sin confirmar].

---

## 8. Código muerto / candidato a eliminar

Todo verificado con grep en el repo completo (sin `node_modules`) y en los fronts locales para "sin consumidor".

| Candidato | Por qué | Evidencia | Marca |
|---|---|---|---|
| Rutas Mongo de `/api/auth` (`new-user`, `login`, `renew`, `GET /`, `user/info`, `edit/:id`) + `models/user.js`, `database/config.js`, `middlewares/validar-jwt.js`, `generarJWT`/`getIdUserByToken`, deps `mongoose`, `bcryptjs` | Ningún front activo las llama; vite no manda el header `token`; `create-user` y `ensure-account` no usan Mongo | `router/auth.js:13-21`; `controllers/auth.js:46-285,374-505` | [Confirmado en código] |
| `POST /api/payment/create-free` | Sin consumidor (vite usa `/api/invitation/create-free`) y sin auth | `controllers/payment.js:325-345`; iattend-vite `components/Payment/functions.js:121` (comentado) | [Confirmado en código] |
| `POST /api/wallet/pass` + `controllers/walletController.js` | Sin consumidor; firmador abierto | `router/wallet.js:8` | [Confirmado en código] |
| `POST /api/mail/send-gift` | Sin consumidor (el regalo se manda desde `controllers/supabase.js:493-537`) | `router/mailer.js:7` | [Confirmado en código] |
| `PATCH /api/invitation/set-plan`, `update-active`, `POST /api/invitation/save-preview` | Sin consumidor | `router/invitation.js:65-109` | [Confirmado en código] |
| `POST /api/guests/import/normalize` | Camino viejo; vite ya no lo llama | `router/guestImport.js:12-14` | [Confirmado en código] |
| Rama sin streaming de `/api/ai/chat` + `orchestrate` + `runSonnetLoop` | vite siempre usa `stream: true` | `router/ai.chat.route.js:1016-1105`; `models/ai.orchestrator.js:84-133,291-371` | [Confirmado en código] para vite / [Inferido] sin otros consumidores |
| Alias `/api/planner/flash/*` | Ningún front los llama | `router/planner.js:35-38` | [Confirmado en código] |
| `GET /api/admin/stripe/comisiones` | Sin consumidor en vite | `router/adminStripe.js:18` | [Inferido] |
| RPCs `consumir_evento_flash_gratis` / `devolver_evento_flash_gratis` y el contador `free_flash_events` | Ya nada consume Pops gratis | `migrations/2026-10-10d_eventos_flash.sql:31-54`; `controllers/planner.js:304-309` | [Confirmado en código] |
| Respaldo `bulk_create_guests` + `bulk_set_guest_companions` en `/confirm` | Sobra si `importar_invitados` ya está en producción | `controllers/guestImport.js:399-427` | [Sin confirmar] |
| Fallback a la columna `side_events.acceso` | La migración `2026-11-12c` borra la columna | `router/sideEventAcceso.js:45-48` | [Inferido] |
| `createPendingInvitation` | Ni exportada ni usada | `controllers/supabase.js:286-299` | [Confirmado en código] |
| Exports sin uso: `gemini`, `MODELS`, `TOKEN_COSTS` (`config/ai.config.js:53-55`); `VARIABLES` (`controllers/reminderTemplates.js:382`); `costoStripeDeSesion`, `normalizePlanId`, `PRICE_IDS`, `LEGACY_PRICE_IDS`, `LOOKUP_KEY`, `POP_CREDITS`, `LIMITES_FREE`, `FUNCIONES_PLUS`, `revisarCuentaRegresiva`, `URL_SERVICIO`, `clonarPlantillaPlanner`, `PLANNER_TEMPLATE_ID` | Sin importadores fuera de su archivo | ver detalle por área en sección 10 | [Confirmado en código] |
| Import `anthropic` sin uso y `console.log` de depuración | — | `router/ai.chat.route.js:5,15` | [Confirmado en código] |
| `alerts: []` siempre vacío en el saludo de Lia | Vestigio de "alertas proactivas" | `router/ai.chat.route.js:732` | [Confirmado en código] |
| Dependencias `mongodb`, `node-fetch`, `undici` | Ningún `require` | `package.json:22,26,32` | [Confirmado en código] |
| Carpeta `images/` | Ningún archivo la referencia | grep | [Confirmado en código] |
| `express.static('public'|'uploads'|'drafts')` | Las carpetas no existen | `index.js:55-57` | [Confirmado en código] |
| `STRIPE_PUBLIC_KEY` | Ningún .js la lee | grep | [Confirmado en código] |
| Estado `mensaje_enviado` de `prospecto_estado` | No está en `ESTADOS_VALIDOS` ni en vite | `migrations/2026-08-02_create_prospectos_ig.sql:7`; `controllers/prospectos.js:9-15` | [Confirmado en código] |
| Entradas de `CATALOGO` sin `priceId` | `/api/comprar/:key` responde 404 para ellas | `config/stripe.catalog.js:43-47` | [Confirmado en código] |
| `services/wallet/README.md` | Describe un estado inicial, no el actual | — | [Confirmado en código] |
| Parámetro `accentColor` de `generateWalletPass` | No se usa | `services/wallet/walletService.js:180,196-197` | [Confirmado en código] |
| Opciones `useNewUrlParser`/`useUnifiedTopology` | Obsoletas en mongoose 8 | `database/config.js:9-10` | [Inferido] |

Los únicos .js que nadie `require` son `index.js` (entrada) y los 3 scripts de `migrations/` que se corren a mano [Confirmado en código].

---

## 9. Contradicciones con la documentación

Documentos revisados: `CLAUDE.md` y `AGENTS.md`. **AGENTS.md es una copia vieja de CLAUDE.md con "Claude" cambiado por "Codex"** (incluye "Codex Sonnet 4.5", `AGENTS.md:19`) y le faltan todos los gotchas recientes [Confirmado en código]. También `services/wallet/README.md` está desfasado.

### 9.1 Transversales
| # | Documento dice | Código dice | Marca |
|---|---|---|---|
| 1 | AGENTS.md:19 "Codex Sonnet 4.5"; CLAUDE.md:19 "Claude Sonnet 4.5, modelo principal de Lia" | `MODELS.anthropic = 'claude-sonnet-4-6'` (config/ai.config.js:13). CLAUDE.md se contradice a sí mismo: su sección "Modelos de Anthropic" (al final) ya dice 4.6. "Codex Sonnet" no existe | [Confirmado en código] |
| 2 | Ambos: Gemini "usado como clasificador de intent" | Gemini también responde el intent CONSULTA_SIMPLE (`runGeminiLoop`, models/ai.orchestrator.js:339) y GPT-4o-mini el intent ACCION (:341); no se documenta el uso de OpenAI | [Confirmado en código] |
| 3 | Ambos (Convenciones): `/api/ai/credits` se monta **antes** de `express.json()`/`urlencoded()` | Se monta después: index.js:105-106 parsers, :111 credits, con comentario ":110 Después de express.json(): /purchase es POST y necesita req.body" | [Confirmado en código] |
| 4 | Ambos: "`validarJWT` es el único middleware que lo valida" / middlewares "validar-jwt.js — único middleware de auth" | Hay 10 middlewares (validar-admin, validar-acceso-evento, validar-acceso-invitacion, validar-duenio, validar-planner, validar-vendedor-jwt, validar-vendedor-o-admin, validarProspectosAuth, solo-pop-plus, validar-jwt). `validarJWT` solo lo usa router/auth.js; casi todo lo demás usa Bearer de Supabase. `SECRET_JWT_SEED` también firma JWT de vendedor de 24 h (helpers/jwt.js:24-43) | [Confirmado en código] |
| 5 | Ambos: "Todo lo que toca Supabase pasa por RPCs para las operaciones de escritura" | Solo es cierto para las acciones confirmadas de Lia (RPCs en router/ai.chat.route.js:1189-1241). El resto escribe con insert/update/upsert/delete directo: todos los controllers admin (sección C), invitation.js, ventas.js, planner.js, sideEvent*, wallet, etc. (catálogo §3). Incluso Lia escribe directo en ai_pending_actions y ai_conversations | [Confirmado en código] |
| 6 | Ambos (Lia): "`invitations.credits` → se descuenta con cada consulta" | Lia cobra de `ai_daily_usage` vía `consume_lia_credits` (router/ai.chat.route.js:996,1087; ai.write.route.js:133). La propia sección "Sistema de créditos" dice que son saldos separados: contradicción interna | [Confirmado en código] |
| 7 | Ambos: `ai_conversations` "nunca se lee"; "Supabase es solo escritura para el agente" | `ai_conversations` se lee en router/ai.chat.route.js:1293 (feedback: validar que el mensaje exista) y en controllers/adminLia.js:9-13 (Analítica). `ai_agent_logs` se lee en ai.chat.route.js:1424 (límite de guest-chat) | [Confirmado en código] |
| 8 | Ambos (env): `CLIENT_URL # … no se referencia en ningún .js`; Pendientes: "CLIENT_URL … no se usa" | Se usa en controllers/planner.js:92,374, router/comprar.js:22, router/popsSuscripcion.js:22 | [Confirmado en código] |
| 9 | Ambos (env) listan `STRIPE_PUBLIC_KEY` | Ningún .js la lee | [Confirmado en código] |
| 10 | Ambos (env) omiten | Usadas en código: SUPPORT_EMAIL, EVENTS_URL, WALLET_WEB_SERVICE_URL, WALLET_CUENTA_REGRESIVA, LANDING_REVALIDATE_URL, LANDING_REVALIDATE_SECRET, ECOMMERCE_VENTAS_EN_TEST, SIDE_EVENT_NUMERO_SIEMPRE (CLAUDE.md menciona las dos de Wallet solo dentro de un gotcha) | [Confirmado en código] |
| 11 | Ambos: certificados de Apple Wallet "están en el repo" | `.gitignore` excluye `certificates/`, `*.p12`, `*.cer`; `git ls-files certificates` no devuelve nada. Solo existen en la copia local | [Confirmado en código] |
| 12 | Ambos: Mongo "Solo queda el modelo user … usado por controllers/auth.js" | Cierto (models/user.js solo lo requiere controllers/auth.js:4; database/config.js solo index.js:4). Pero package.json conserva `mongodb` sin uso | [Confirmado en código] |
| 13 | Ambos: tabla de endpoints con 10 prefijos | Faltan: /api/storage (x2), /api/ai/write, /api/ai/pdf-info, /api/save-the-date, /api/side-events (7 routers), /api/pops/suscripcion, /api/lector, /api/invitations, /api/vendedores, /api/prospectos, /api/ventas, /api/planner, /api/pagos, /api/admin (15 routers), /api/support, /api/plans, /api/comprar, /api/configuracion-pagos. CLAUDE.md menciona algunos solo en gotchas | [Confirmado en código] |
| 14 | Ambos: `/api/ai` → `router/ai.chat.route.js, router/ai.credits.route.js` | /api/ai/credits, /api/ai/write y /api/ai/pdf-info son montajes separados (index.js:111,113,115) | [Confirmado en código] |
| 15 | Ambos: Supabase "Toca invitations, guests, ai_*, checkout_queue, side_events, …, y el bucket de Storage `media`" | 52 tablas (incluida ai_daily_usage, leída por nombre dinámico en controllers/adminLia.js:21) y 7 buckets (media, event-photos, pop-material, editor-assets, user_images, comprobantes-pago; `assets` en scripts) — ver §3 | [Confirmado en código] |
| 16 | Ambos (estructura): helpers "(jwt.js)"; config "(Supabase, IA, Stripe products)"; controllers "(auth, invitation, payment, whatsapp, wallet, mailer)" | helpers/ tiene 19 archivos; config/ también plans.js, stripe.catalog.js, stripe.installments.js; controllers/ tiene 33 archivos | [Confirmado en código] |
| 17 | Ambos: `multer` "(upload de fotos)" | También comprobantes de pago (router/pagos.js:7) y recursos del editor (router/adminEditorCatalog.js:7) | [Confirmado en código] |
| 18 | Ambos: patrón router → controller | router/adminStorage.js, router/adminSettings.js, router/storage*.js, router/sideEvent*.js, router/ai.*.route.js, router/photos.js y otros contienen la lógica sin controller | [Confirmado en código] |
| 19 | CLAUDE.md "Pops gratis de clientes … `free_flash_events`"; "RPC `consumir_/devolver_evento_flash_gratis`" | Crear un Pop ya no consume Pops gratis (controllers/planner.js:304-309) y esas RPC no se llaman desde ningún .js | [Confirmado en código] |
| 20 | CLAUDE.md "Pop en línea: `side_events.acceso` (jsonb privado …)" | migrations/2026-11-12c_acceso_en_tabla.sql:10,33 crea `side_event_acceso` y **borra** la columna; el código lee `side_event_acceso` (router/sideEventAcceso.js:43) | [Confirmado en código] |
| 21 | Ambos: `/api/guests/import` "normaliza con Gemini…" (AGENTS) | AGENTS.md está desfasado frente a CLAUDE.md (/map, /existentes, /confirm con importar_invitados, /eventos, /desde-evento) | [Confirmado en código] |
| 22 | AGENTS.md:383 Lia "Español siempre" vs CLAUDE.md "mismo idioma que el usuario" | Contradicción entre los dos documentos (el prompt real vive en models/lia.prompt.js, fuera de esta área) | [Confirmado en código] / comportamiento real [Sin confirmar] |
| 23 | Ambos: "No hay pipeline de migraciones … hay que correrlo a mano" | Cierto; además hay 3 scripts .js (dry-run por omisión, `--apply`) y el esquema base no está en el repo (ver G-18) | [Confirmado en código] |
| 24 | Ambos (Lia, RPC de escritura): lista 4 RPC | El approve también llama `delete_table` y `update_side_event_guest_state` (router/ai.chat.route.js:1230,1241); lectura usa además get_recent_state_changes, get_side_event_guests, get_side_events_summary | [Confirmado en código] |
| 25 | Ambos: "Fase 2 pendiente: bulk_update_guest_state, bulk_assign_table, bulk_update_by_filter" | Ninguno existe en el código (grep) — consistente con "pendiente" | [Confirmado en código] |
| 26 | Ambos: JWT "expira en 8h, y solo lleva { uid, name }" | Cierto para `generarJWT` (helpers/jwt.js:7-10); `generarVendedorJWT` lleva `{vendedorId, tipo}` y 24 h (:28-31) | [Confirmado en código] |
| 27 | CLAUDE.md storage Pops "10 MB base, niveles 20 y 30, 5 créditos/MB" | Coincide: `POP_STORAGE = { base_mb: 10, mb_cost: 5, levels: [20, 30] }` (router/storage.route.js:23) | [Confirmado en código] |


### 9.2 Adicionales por área (no repetidas arriba)
| # | Documento dice | Código dice | Marca |
|---|---|---|---|
| 28 | CLAUDE.md: Mongo sobrevive porque "iattend-vite todavía depende de `/api/auth/create-user`" y el login legacy "sigue en uso real … vía JWT en el header `token`" | `createUser` usa Supabase Auth + `profiles` y no toca Mongo (`controllers/auth.js:374-505`); ningún archivo de iattend-vite manda el header `token` | [Confirmado en código] |
| 29 | CLAUDE.md: rutas de Supabase "se identifican por `invitation_id`/`guest_id` sin pasar por ese JWT" | `/api/whats`, `/api/save-the-date`, `PATCH /api/invitations/:id/acceso` y otras exigen Bearer de Supabase; `/api/mail` es pública y no se menciona | [Confirmado en código] |
| 30 | CLAUDE.md: "`/api/whats/reminders` envía el template `reminder`" | El backend no fija el nombre: lo manda el front (`controllers/whatsapp.js:119,171`); tampoco documenta `/reminders/bulk`, `/bulk`, `/conversaciones*`, `/media/:mediaId` | [Confirmado en código] |
| 31 | CLAUDE.md: `/api/ai` "todas piden Bearer … salvo `/guest-chat`" | `GET /api/ai/credits/packages/list` es pública (`router/ai.credits.route.js:16`) | [Confirmado en código] |
| 32 | CLAUDE.md: guest-chat "300 al día por invitación" | El día se cuenta desde medianoche UTC, no CDMX (`router/ai.chat.route.js:1421-1422`) | [Confirmado en código] |
| 33 | CLAUDE.md: prompts "en dos bloques … con `cache_control`" | Aplica al organizador (`models/lia.prompt.js:209-212`), no al de invitados (`:256-259`) | [Confirmado en código] |
| 34 | CLAUDE.md: `log_ai_interaction(…, p_conversation_id, …)` | Ninguna llamada manda `p_conversation_id` | [Confirmado en código] |
| 35 | CLAUDE.md: Pendiente "Loop en creación de mesas" | Las heurísticas se quitaron y quedó como regla fija del prompt (`router/ai.chat.route.js:816-819`; `models/lia.prompt.js:135`) | [Inferido] posiblemente resuelto |
| 36 | CLAUDE.md: material de Pop "el organizador pide permiso (tipo, 20 MB, espacio)" | También exige Pops Plus (402 `POPS_PLUS`, `router/storage.route.js:101-103`) | [Confirmado en código] |
| 37 | CLAUDE.md: `/api/payment` = "créditos, planes, side events, preview"; webhook acredita "créditos/planes" | También regalo, créditos de Pop, `create-free`, `prices`; el webhook atiende Pops+ (`customer.subscription.*`, `invoice.*`), Pops/Buckets, regalos y eventos de planner (`index.js:78-93`; `controllers/supabase.js:87-161`) | [Confirmado en código] |
| 38 | CLAUDE.md menciona la lookup key `flash_event` | Falta `pops_pro_monthly` (`helpers/popsSuscripcion.js:18`) | [Confirmado en código] |
| 39 | CLAUDE.md: tabla `/api/invitation` dice que crear con plan o para otra cuenta es solo de Administration | `POST /api/payment/create-free` hace lo mismo sin auth (`controllers/payment.js:325`) | [Confirmado en código] |
| 40 | CLAUDE.md: Pendiente "Timestamp de WhatsApp puede variar por zona horaria" | El webhook guarda UTC ISO (`controllers/whatsappWebhook.js:351`); el problema estaría al mostrarlo | [Inferido] |
| 41 | CLAUDE.md: "1 crédito = $0.01, mínimo 1", "`create_table` … x = MAX(x)+150", "Sonnet 5.5 no acepta tool_choice forzado" | El SQL de `consume_lia_credits` y `create_table` no está en el repo; lo de Sonnet 5.5 no es verificable desde el código | [Sin confirmar] |

---

## 10. Pendientes y riesgos

### 10.1 Prioridad (consolidado)
**Críticos — endpoints públicos que escriben o exponen datos**
1. `POST /api/payment/create-free` sin auth crea invitaciones activas con cualquier plan (PRO y sus créditos) para cualquier `userId` (`controllers/payment.js:325-345` → `controllers/supabase.js:304-437`) [Confirmado en código].
2. `GET /api/auth/` sin auth devuelve todos los usuarios Mongo con su hash bcrypt (`router/auth.js:20`; `controllers/auth.js:125`) [Confirmado en código].
3. `/api/mail/send-mail` es un relay abierto desde la cuenta Gmail de I attend; `/send-gift` es público y mete HTML sin escapar (`router/mailer.js:6-7`; `controllers/templates/giftEmail.js:92-140`) [Confirmado en código].
4. `POST /api/wallet/pass` sin auth firma pases con el certificado de I attend con cualquier contenido y hace fetch a una URL arbitraria (`router/wallet.js:8`; `controllers/walletController.js:3-39`) [Confirmado en código].
5. Webhook de WhatsApp sin verificación de firma `X-Hub-Signature-256`: se pueden falsear estados, mensajes entrantes y prospectos (`router/webhook.js:8`; `controllers/whatsappWebhook.js:417-445`) [Confirmado en código].
6. Créditos de WhatsApp: el backend nunca los descuenta (lo hace vite escribiendo `invitations.credits`), pero el worker reembolsa los envíos fallidos; llamando `/api/whats/bulk` con números inválidos se pueden sumar créditos. Además `to`/`payload` los pone el cliente (`controllers/whatsapp.js:10-19,248,347`; `services/whatsappBulkWorker.js:256-282`) [Confirmado en código] / explotación [Inferido].
7. `POST /api/payment/create-checkout` acepta cualquier `priceId` (precios promo de PRO contra cualquier invitación) y `create-checkout-gift` tampoco valida (`controllers/payment.js:118-140,290-303`) [Confirmado en código].

**Altos**
8. Webhook de Stripe: sin deduplicación por `event.id`, trabajo pesado antes de responder, varios efectos no idempotentes (créditos, side events, invitación por `userId`, regalos), y no maneja `charge.refunded`/disputas (`index.js:59-97`; `controllers/supabase.js:129-215`) [Confirmado en código].
9. `GET /api/wallet/pase/invitacion/:inv/:guest` sin auth entrega el pase con el código del invitado; `guestId` es secuencial (`controllers/walletServicio.js:49`; `services/wallet/datosPase.js:373`) [Confirmado en código]. `/bienvenida` y `/actualizar` también públicas.
10. Login de vendedor por PIN de 6 dígitos sin rate limit; el PIN es también la contraseña de su cuenta y cualquier admin lo ve; el JWT de vendedor no revisa `activo` (`controllers/vendedores.js:5-19`; `controllers/adminVentas.js:407,492-497`; `middlewares/validar-vendedor-jwt.js:15-22`) [Confirmado en código].
11. `validarAdmin` no revisa `profiles.active` (`helpers/adminAuth.js:18-30`) [Confirmado en código].
12. RLS en migraciones: `save_the_dates` con insert/update `using (true)` para anon; dispatches de recordatorios y lotes de envío legibles por anon; `consume_side_event_credits` ejecutable por anon sin chequeo de dueño (`migrations/2026-09-03_create_save_the_dates.sql:37-59`; `2026-08-19_…`, `2026-08-20_…`; `2026-10-10g_planner_events_procesando.sql:32-45`) [Confirmado en código] / estado en producción [Sin confirmar].
13. RPCs `SECURITY DEFINER` de Lia no versionadas: si conservan EXECUTE para anon se pueden llamar saltándose el backend [Sin confirmar].
14. Lector de Pops: clave de 4 caracteres derivada del id con fórmula pública (`router/lectorPop.js:21-34`) [Confirmado en código].
15. `/api/ai/pdf-info` sin chequeo de plan, saldo ni rate limit llama Sonnet con hasta 6 imágenes (`router/ai.pdf.route.js:86-136`) [Confirmado en código].

**Medios / deuda**
16. El esquema no se reconstruye desde el repo (25 RPCs, ~22 tablas, 5 buckets solo en la base) y no hay pipeline de migraciones [Confirmado en código].
17. Fail-open de Pops+: si `pop_es_plus`/`pops_plan_de` fallan, se deja pasar (`helpers/popPlus.js:9`; `router/storage.route.js:101`; `controllers/planner.js:331-334`) [Confirmado en código].
18. Rate limits en memoria basados en `X-Forwarded-For` falsificable y uno sin limpieza (`helpers/limiteMemoria.js`; `router/sideEventPublic.js:27-41`; `router/invitationPublic.js:24-38`) [Confirmado en código].
19. Se cobra por Pops/Buckets que suman `free_flash_events`, que ya no tiene efecto (`config/stripe.products.js:99-102`) [Inferido].
20. Varios endpoints públicos menores: `ensure-account`, `storage/adopt-temp`, subida/likes de Photo Wall sin validar tipo, `/api/whats/media/:id`, `/api/support/tickets` sin rate limit y con atribución por `invitation_id` del body (ver detalle) [Confirmado en código].
21. Schedulers y worker de WhatsApp con guardas en memoria: con más de una instancia se duplican [Inferido].
22. Sin tests automatizados (`package.json:7`) [Confirmado en código]. Sin TODO/FIXME reales (solo "TODO" en español en `migrations/2026-10-29b_flash_chat.sql:5` y `2026-10-29c_flash_registro.sql:9`) [Confirmado en código].

**Pendientes heredados de CLAUDE.md que siguen vigentes:** migrar el login legacy y borrar Mongo; Fase 2 de Lia (acciones en grupo); `CLIENT_URL` ya está cableado (el pendiente de "limpiar" sobra) [Confirmado en código].

### 10.2 Detalle por área — IA / Lia
1. **pdf-info sin plan, sin saldo ni rate limit**: cualquier dueño/planner autenticado (también plan sin Lia) puede llamar Sonnet con hasta 6 imágenes + 15,000 chars, max_tokens 2500, sin límite; el costo solo se registra (ai.pdf.route.js:86-136) [Confirmado en código].
2. **`/normalize` manda toda la lista a Gemini** con body de hasta 5 MB (index.js:102) sin tope de filas en el controller (guestImport.js:68-92); no cobra créditos [Confirmado en código].
3. **Guest-chat**: tope diario contado desde medianoche UTC, no CDMX (ai.chat.route.js:1421-1422) [Confirmado en código]; chequeo-y-luego-registro no atómico: peticiones simultáneas pueden pasar de 300 (:1455 vs log en :1512) [Confirmado en código]; límite por IP en memoria y `X-Forwarded-For` falseable (limiteMemoria.js:1-4, 33-36; comentado en el código) [Confirmado en código].
4. **Créditos sin reserva**: se valida `total_available > 0` y se cobra al final; peticiones concurrentes o una respuesta cara pueden dejar el saldo en negativo o cobrar menos, según lo que haga `consume_lia_credits` (no está en el repo) [Inferido / Sin confirmar].
5. **Streaming cobra de menos al escalar**: si Gemini/GPT responden vacío y se escala a Sonnet, solo se cobra el último intento (ai.chat.route.js:903-911, 983); `orchestrate` sí suma `costoPrevio` (ai.orchestrator.js:354, 364) [Confirmado en código]. Tampoco se resetean `toolsCalled/evidencias/bloques` al escalar en streaming (ai.chat.route.js:867-879), a diferencia de `conTracking()` (ai.orchestrator.js:314-327): tools duplicadas en el log [Confirmado en código].
6. Costo de la clasificación de Gemini nunca se registra ni se cobra (ai.orchestrator.js:44-76) [Confirmado en código].
7. **ai.write**: `current?.trim()` está fuera del try (ai.write.route.js:58); si `current` no es string, lanza en un handler async de Express 4 → petición colgada / rechazo no manejado [Confirmado en código]. `DESTINOS[target]` sobre objeto plano: `target='constructor'`/`'toString'` pasa la validación (:55-56) y arma un prompt con `undefined` [Confirmado en código].
8. Igual patrón de prototipo en `TABLAS[t]` (controllers/adminLia.js:53) → 500 en vez de 400; y en `DESTINOS[input.destino]` (lia.bloques.js:209) [Confirmado en código].
9. `/api/admin/lia/datos` baja **todas** las conversaciones/logs/uso sin rango de fechas (adminLia.js:30-47): crecerá sin límite [Confirmado en código].
10. `/chat/reject` sin try/catch ni validación de `action_id`; siempre responde `success: true` aunque no haya actualizado nada (ai.chat.route.js:1266-1275) [Confirmado en código]. `/chat/feedback` y `/action-feedback` devuelven `err.message` al cliente (:1310, 1343) [Confirmado en código].
11. Acciones pendientes no caducan: una tarjeta vieja se puede aprobar días después (ai.chat.route.js:1144-1151, sin filtro de fecha) [Confirmado en código].
12. Búsqueda de mesa por nombre con `ilike` sin escapar `%`/`_` y `.single()`: un nombre con comodines o varias coincidencias da "no encontré" o la mesa equivocada (ai.chat.route.js:438, 441, 495, 498) [Confirmado en código]. Inconsistencia: `assign_guest_table` compara `number` como número y `delete_table` como `String` (:436 vs :493) [Confirmado en código].
13. `create_table`: `size`, `shape`, `number` vienen del modelo sin validar en Node antes de la RPC (ai.chat.route.js:379-390, 1217-1224) — depende de la RPC [Inferido].
14. RPCs SECURITY DEFINER de Lia (lectura y escritura) no están versionadas; si no se les revocó EXECUTE a `anon`, se podrían llamar desde el navegador con la anon key saltándose este backend (la migración 2026-09-29b:21-24 documenta exactamente ese problema para las de créditos) [Sin confirmar].
15. El mensaje del usuario entra al prompt de Gemini del clasificador (ai.orchestrator.js:56): inyección solo puede cambiar el ruteo de modelo; impacto bajo [Inferido].
16. `GET /api/ai/credits/:invitationId` crea filas (`get_or_create_daily_usage`) en un GET (ai.credits.route.js:56) [Confirmado en código].
17. Precio de `gemini-2.5-flash` en TOKEN_COSTS (0.075/0.30, ai.config.js:24) probablemente desactualizado → costos subestimados en logs y cobro de CONSULTA_SIMPLE [Sin confirmar].
18. `validarAccesoInvitacion` no valida `active` del dueño (solo de Admin/planner) (middleware:46-49) — consistente con el comentario, solo se anota [Confirmado en código].
19. Prompt de invitados sin `cache_control` en el bloque fijo (lia.prompt.js:256-259) — no hay caché para guest-chat [Confirmado en código].

### 10.3 Detalle por área — Invitaciones, mensajería, auth legacy
**Críticos / altos**
1. **`GET /api/auth/` sin auth devuelve todos los usuarios Mongo con su hash bcrypt** (`router/auth.js:20`, `controllers/auth.js:125`, sin proyección) [Confirmado en código]. `GET /user/info` también devuelve el documento completo con `Password` (`:145-160`) [Confirmado en código].
2. **`/api/mail/send-mail` es un relay abierto**: cualquiera manda cualquier HTML a cualquier destinatario desde la cuenta de I attend (`router/mailer.js:6`, `controllers/mailer.js:33-48`) [Confirmado en código]. `send-gift` también es público e **inyecta HTML sin escapar** (`templates/giftEmail.js:92,98,120,131,140`) → phishing con la marca [Confirmado en código].
3. **Créditos de WhatsApp controlados por el cliente y posible generación de créditos**: ni `/api/whats`, ni `/reminders`, ni `/bulk`, ni `/reminders/bulk` descuentan créditos en el backend (comentarios `whatsapp.js:101-102,222-224`, `reminderTemplates.js:252-253`) [Confirmado en código]; el front los descuenta escribiendo `invitations.credits` directo con Supabase (`iattend-vite/src/modules/GuestManagement/GuestsPage.jsx:1040,1558`) [Confirmado en código]. El worker **reembolsa** los fallidos al cerrar el lote (`whatsappBulkWorker.js:256-282`) aunque el backend nunca los cobró: un organizador que llame a `/api/whats/bulk` directo con números inválidos suma créditos a su invitación [Inferido, alto]. El reembolso además es leer-y-escribir no atómico (`:260-270`) [Confirmado en código].
4. **`to` y `payload` libres en los envíos**: `validarAccesoEvento` revisa que `guestId` sea del evento, pero el `payload.to`/`guestPhone` (y en `/freetext` el `to`) los pone el cliente (`whatsapp.js:10-19,44,248,347,359`) [Confirmado en código] → cualquier organizador puede mandar cualquier plantilla aprobada o texto libre a cualquier número con la cuenta de Meta de I attend. Solo `/reminders/bulk` toma el teléfono de la base (`reminderTemplates.js:249-250,328`) [Confirmado en código].
5. **Webhook de WhatsApp sin verificación de firma** (`X-Hub-Signature-256`) (`router/webhook.js:8`, `whatsappWebhook.js:417-445`) [Confirmado en código] → se pueden falsear estados (marcar envíos como entregados/leídos/fallidos), mensajes entrantes en buzones de invitados y prospectos de IG; un link de IG duplicado dispara un WhatsApp de respuesta pagado (`:207-216`) [Confirmado en código].
6. **`PUT /api/auth/edit/:id`**: cualquiera con un JWT legacy válido edita a cualquier usuario, incluido `Role` y `Password` (`controllers/auth.js:231-273`, sin comparar `req.uid`) [Confirmado en código]. `POST /new-user` acepta `Role` del body sin auth (`:177,196-199`) [Confirmado en código]. Bajo impacto real si nada consume Mongo [Inferido].

**Medios**
7. `POST /api/storage/adopt-temp` sin auth: cualquiera puede mover una carpeta `temp/<id>` (si conoce o adivina el id) a la carpeta de **cualquier** invitación del bucket `user_images` (`storage.js:81-117`) [Confirmado en código]. `temp-sweep` es público pero acotado (`:119-126`) [Confirmado en código].
8. `POST /api/auth/ensure-account` sin auth: con un `userId` devuelve `full_name`, `user_email` y `role` de ese perfil (`auth.js:362-368`) y puede insertar un `profiles` para ese id (`:333-345`) [Confirmado en código]. Explotarlo requiere conocer el UUID [Inferido].
9. `GET /api/whats/media/:mediaId` sin auth hace de proxy autenticado con el token de negocio hacia cualquier id de Graph (`whatsappWebhook.js:449-470`) [Confirmado en código]; fija `Content-Disposition` como `.mp4` aunque sea otro tipo (`:466`) [Confirmado en código].
10. Photo Wall: subida pública sin validar el tipo real del archivo (siempre `contentType: 'image/webp'`, `photos.js:64-67`) → hosting de archivos arbitrarios de 3 MB en un bucket público [Confirmado en código]; el límite de 10 es por `guest_name` libre (`:44-56`) → sin límite real [Confirmado en código]; likes falsificables por nombre (`:155-190`) [Confirmado en código]. `expires_at` se guarda (`:79,92`) pero no hay limpieza en el repo (grep) [Confirmado en código].
11. Rate limit de `confirmacion-publica` en memoria y basado en `x-forwarded-for`, que el cliente puede falsear (`invitationPublic.js:27,50`) [Confirmado en código]; no sobrevive reinicios ni varias instancias [Inferido].
12. `importarDeEvento` y `existentes` devuelven nombre + teléfono de hasta 10 000 invitados (`guestImport.js:322`, `importarDeEvento.js:123`) [Confirmado en código]: correcto con la auth actual, pero es exfiltración masiva si se compromete una sesión [Inferido].
13. RLS de migraciones del área: `invitation_reminder_dispatches`, `invitation_send_batches` e `invitation_send_batch_items` tienen `SELECT … TO anon USING (true)` (`2026-08-19_create_invitation_reminder_dispatches.sql`, `2026-08-20_create_invitation_send_batches.sql`) → con la anon key se leen nombres, teléfonos y payloads de todos los eventos [Confirmado en código, salvo que una migración posterior lo cierre: grep no encontró otra]. `save_the_dates` permite `INSERT`/`UPDATE` a anon con `USING (true)` (`2026-09-03_create_save_the_dates.sql`) → cualquiera reescribe el Save the Date de cualquiera [Confirmado en código].
14. `setPlan` convierte cualquier plan distinto de `pro` en `lite` (`controllers/invitation.js:308`) y `createInvitationFromPreview` solo conoce `pro`/`lite` (`:261`), lo que choca con el catálogo `plans` (paperless, free, etc.) [Confirmado en código].
15. `updateInvitationFields` deja cambiar `name` (el slug público) sin revisar que esté libre (`controllers/invitation.js:103`), a diferencia de `urlOcupada` en `clientEvent.js:182-186` [Confirmado en código]; que no haya índice único en la base es [Sin confirmar].
16. `RemoveOwnerByIndex`: si `index` llega como string, la validación pasa y `filter((_, i) => i !== index)` no quita nada (`controllers/invitation.js:217-225`) [Inferido].
17. `getUserLogged` no hace `return` tras el 401 y vuelve a responder → "headers already sent" (`controllers/auth.js:147-161`) [Confirmado en código].
18. Recordatorios masivos de un side event **de boda**: `crearLoteRecordatorio` pone `invitationId = null` cuando hay `sideEventId` (`reminderTemplates.js:257-258`), y el worker reembolsa con `sumarCreditosPop` (`whatsappBulkWorker.js:275-281`), aunque los créditos de un side event de boda están en la invitación [Inferido]. El respaldo de `sumarCreditosPop` no suma si el side event tiene invitación (`helpers/popEvent.js:152`) [Confirmado en código], pero la RPC `increment_side_event_credits` sí podría [Sin confirmar].
19. Worker: el guard `activeBatches` está en memoria (`whatsappBulkWorker.js:27`); con más de una instancia, dos procesos podrían enviar el mismo lote (`resumePendingBatches` en cada arranque, `index.js:180-181`) [Inferido]. No hay "claim" atómico del item (`:163-170`) [Confirmado en código].
20. Webhook: tres `UPDATE` ciegos por `meta_message_id` en cada status (`whatsappWebhook.js:83-128`) [Confirmado en código]; `findWeddingDispatch` con `.single()` + `limit(1)` (ok), y la ventana de 172 h es un número mágico (`:290`) [Confirmado en código].
21. `createUser` reafirma el rol con un `setTimeout` de 3 s por una carrera con el trigger de `auth.users` (`auth.js:476-479`) [Confirmado en código]: frágil. Devuelve la contraseña en la respuesta (`:493`) [Confirmado en código].
22. `ensureAccount` / `createUser` crean el evento free sin transacción con el perfil (best effort) [Confirmado en código].
23. Datos personales hardcodeados: teléfono de un vendedor en `whatsappWebhook.js:155` y correo del dueño en `middlewares/validar-duenio.js:8` [Confirmado en código].
24. `helpers/simpleId.generateSimpleId` (contraseña/código de invitado importado) usa `Math.random` (`simpleId.js:7,11`), mientras `invitationPublic.js:45` usa `crypto` [Confirmado en código]: códigos predecibles en teoría [Inferido].
25. `normalizeGuests` no limita filas (manda toda la lista a Gemini, hasta 5 MB) (`guestImport.js:73-95`, `index.js:102`) [Confirmado en código].
26. CORS deja pasar peticiones sin `Origin` (`index.js:41`) [Confirmado en código]: no protege los endpoints públicos de llamadas server-to-server.

TODO/FIXME: no hay comentarios `TODO`/`FIXME` en los archivos del área [Confirmado en código, grep].

### 10.4 Detalle por área — Pagos, ventas, Pops+
#### G.1 Seguridad / auth (prioridad alta)
1. **`POST /api/payment/create-free` sin autenticación crea invitaciones activas con cualquier plan para cualquier `userId`** (payment.js:325-345 → supabase.js:304-437, `active: true`, `...planEntitlements(plan)`). Cualquiera puede darse un PRO gratis con sus créditos incluidos. Sin consumidor: borrar. [Confirmado en código]
2. **`POST /api/payment/create-checkout` acepta cualquier `priceId`**: solo bloquea upgrades fuera de su `desde` y side events. Un price promocional mapeado a PRO (`PRO_20_OFF` $3,199, `PRO_MSI_PROMO`, stripe.products.js:22-23,96-97) o un plan del catálogo se puede cobrar contra cualquier `invitationId` y `activatePlan` lo sube a PRO (supabase.js:113-116,154-156). [Confirmado en código] que no se valida; [Inferido] que los promos sigan activos en Stripe (stripe.products.js:21 dice "hoy se venden por Payment Link").
3. `create-checkout-gift` no valida `priceId` (payment.js:290-303) [Confirmado en código]; el webhook no mira el producto en la rama gift (supabase.js:103-106) → se puede "regalar" pagando el price más barato [Inferido].
4. **Login de vendedor por PIN de 6 dígitos sin rate limit** (vendedores.js:5-19); cualquier vendedor activo coincide, y el PIN también es la contraseña de su cuenta Supabase (adminVentas.js:492-497). Fuerza bruta viable (10^6). [Confirmado en código]
5. El JWT de vendedor dura 24 h y **no se revisa `activo`** en cada request (validar-vendedor-jwt.js:15-22): desactivar a un vendedor no corta su sesión. Mismo `SECRET_JWT_SEED` que el JWT legacy de usuario (helpers/jwt.js:9,30) [Confirmado en código]; un token legacy sin `vendedorId` pasa el middleware con `req.vendedorId = undefined` y depende de las validaciones de cada controller [Confirmado en código].
6. `GET /api/admin/vendedores` devuelve `codigo_acceso` (= contraseña) a **cualquier** admin, no solo al dueño (adminVentas.js:407; router/adminVentas.js:16) [Confirmado en código].
7. `create-checkout-preview`: `successUrl`/`cancelUrl` libres desde el body → redirección abierta tras pagar [Confirmado en código] (payment.js:276-277); inserta en `checkout_queue` sin auth ni límite (payment.js:255) [Confirmado en código].
8. `GET /api/ventas/check-url` sin auth permite enumerar nombres de invitaciones (router/ventas.js:12) [Confirmado en código] (bajo).
9. Correos fijos en código: notificación de activación (prospectos.js:7), dueño en `validar-duenio.js:8`, `SUPPORT_EMAIL` por omisión (msiPlazo.js:21) [Confirmado en código].

#### G.2 Idempotencia del webhook
- No hay deduplicación por `event.id`. El handler hace todo el trabajo **antes** de responder 200 (index.js:90-95), incluidas llamadas lentas (createUser, correo, `conciliarComisionesStripe` que pagina `balanceTransactions`/`charges`, ventasEcommerce.js:123; comisionStripe.js:35-52). Un timeout dispara reintento de Stripe. [Confirmado en código]/[Inferido]
- Idempotentes: `activatePlan` (sale si ya está activo con ese plan, supabase.js:460) [Confirmado en código]; venta ecommerce (busca `pagos.referencia = session.id` + índice único `pagos_stripe_referencia_unique`, ventasEcommerce.js:49-56; migrations/2026-09-29:18-20) [Confirmado en código]; flujo queue (borra la fila; un reintento no encuentra entry, supabase.js:37-40,80) salvo carrera concurrente [Inferido]; planner (`reclamarEventoPagado`) [Confirmado en código]; Pops+ (upsert por `user_id`) [Confirmado en código].
- **No idempotentes** ante reentrega: `createInvitationWithPlan` por `userId` (invitación duplicada, supabase.js:129-133), `incrementCredits` (l.206-215), `addSideEvent` (l.220-281), `sumarPopsGratis` (l.167-188), `incrementPopCredits` (l.194-201), `processGiftPayment` (nuevo código y otro correo, l.492-541) [Confirmado en código].
- Errores: casi todo traga errores y responde 200 (pago cobrado sin efecto, solo log) [Confirmado en código]. Si algo lanza dentro de `processingPayment` (p. ej. `getPlans` sin caché, config/plans.js:33), Express 4 no captura el rechazo async: la petición queda colgada y solo lo registra `unhandledRejection` (index.js:11-13) → Stripe reintenta [Inferido].
- Read-modify-write no atómicos: `sumarPopsGratis` (supabase.js:169-183), `side_events_included` (l.262-276), `activatePlan` (l.447-485), `precio_acordado` de venta existente (ventasEcommerce.js:87-90) [Confirmado en código].

#### G.3 Bugs / inconsistencias
- **Reembolsos y disputas no revierten nada** (plan, créditos, venta): no se escuchan `charge.refunded` ni `charge.dispute.*` (index.js:90) [Confirmado en código].
- **Payment Links** (`configuracion_pagos.stripe_url`, migrations/2026-10-03) no llevan `metadata.priceId` → `processingPayment` sale en supabase.js:101: no hay revisión MSI ni venta ecommerce; la activación y el registro son manuales [Inferido]. El comentario de router/comprar.js:7-9 dice que la red MSI sí corre para `/comprar` (ahí sí va `priceId`) [Confirmado en código].
- Gift: a un correo ya registrado le manda un "código" que no es su contraseña (supabase.js:496,506-526,529-534); a uno nuevo, contraseña de 6 dígitos por correo; el regalo no da plan ni invitación [Confirmado en código]. Qué hace el rol `gift` en los fronts: [Sin confirmar].
- `createInvitationWithPlan` mete una invitación demo con datos fijos (nombres, fotos de Firebase de otra invitación, tarjeta de prueba `4242…`, fecha `2026-05-20`) (supabase.js:322-420) [Confirmado en código].
- `RANGO` de `activatePlan` hardcodea `free/paperless/lite/pro` (supabase.js:464) y `PLAN_DE_VENTA` (ventasEcommerce.js:15) — planes nuevos del catálogo no se registran como venta y no participan en la regla de no bajar [Confirmado en código].
- `metadata` de Stripe tiene tope de 500 caracteres por valor; `owners` (JSON) y `name` van sin recortar (payment.js:183-187) → checkout 500 con muchos dueños [Inferido].
- `crearVenta` solo acepta PRO/Lite (ventas.js:16) mientras Admin acepta Paperless/Flash (adminVentas.js:8) [Confirmado en código].
- `enviarVenta`: si `crearEventoDeCliente` creó cuenta nueva y luego falla el `update` de la venta, se borra la invitación pero no el usuario (ventas.js:442-445) [Confirmado en código].
- `editarVenta` no valida `plan`, `precio_acordado` ni `vendedor_id` (lo frena solo el check de BD) (adminVentas.js:132-156) [Confirmado en código].
- `listarVentas` concilia comisiones de **todos** los pagos Stripe pendientes en cada carga (adminVentas.js:46) → latencia y llamadas a Stripe por pago con MSI pendiente [Inferido].
- `pagosPendientesComprobante` no muestra nombre de Pops (solo `invitations`) (adminVentas.js:370-386) [Confirmado en código].
- Comentario de router/adminUsuarios.js:21 dice "14 por omisión" pero `DIAS_PRUEBA = 30` (helpers/popsSuscripcion.js:134) [Confirmado en código].
- `popEsPlus` deja pasar todo si falta la RPC (PGRST202/42883) (helpers/popPlus.js:9) y `storage.route.js:101` usa `.catch(() => true)` [Confirmado en código] — fail-open deliberado.
- Pops+: `/checkout` con `past_due` devuelve `YA_PLUS` (VIGENTE incluye `past_due`, popsSuscripcion.js:20; router/popsSuscripcion.js:41) [Confirmado en código] — el usuario debe ir al portal [Inferido].
- El scheduler de prospectos corre en cada instancia del proceso cada hora (prospectosScheduler.js:29-32) [Confirmado en código]; con varias instancias se repite (inofensivo) [Inferido].
- `misVentas` deriva el nombre de la venta "por enviar" partiendo `notas` por el texto `' · Precio personalizado'` (vendedores.js:135) — frágil [Confirmado en código].
- Tablas/vistas `ventas`, `pagos`, `vendedores`, `configuracion_pagos`, `ventas_saldo`, `vendedores_metricas` y RPC `increment_invitation_credits` no tienen migración de creación en el repo [Confirmado en código] (solo ALTERs).

### 10.5 Detalle por área — Pops, planner, Wallet
**Alta**
1. `POST /api/wallet/pass` sin auth firma pases con el certificado de I attend con cualquier contenido (`router/wallet.js:8`, `walletController.js:3-30`) [Confirmado en código]. Phishing con pases "oficiales"; además es CPU (sharp) y fetch de URL arbitraria (`coverImageUrl`, SSRF básico) [Confirmado en código / Inferido].
2. `GET /api/wallet/pase/invitacion/:inv/:guest` sin auth; el pase incluye el **código** del invitado (`datosPase.js:373`) y `guestId` es secuencial. Con el uuid de la invitación se pueden bajar los pases y códigos de todos (`walletServicio.js:49`) [Confirmado en código]; que el uuid sea visible para invitados [Inferido]. El de side events sí pide código (`:55-71`).
3. Lector de Pops: la clave son 4 caracteres derivados del id con una fórmula pública en el bundle (`lectorPop.js:21-34`); quien conozca el número del Pop lee la lista de nombres y marca llegadas. El propio comentario lo reconoce (`:14-15`) [Confirmado en código].
4. RPC `consume_side_event_credits` con `grant execute … to anon, authenticated` y `security definer` sin chequeo de dueño: cualquiera puede vaciar los créditos de cualquier Pop (`migrations/2026-10-10g_planner_events_procesando.sql:32-45`) [Confirmado en código en migración; estado en prod S].
5. `DELETE /api/side-events/:id` borra invitados **antes** del Pop sin transacción; si el borrado del Pop falla (23503 → 409) los invitados ya se perdieron (`sideEventArchivo.js:79-89`) [Confirmado en código]. Storage (`flash-<id>`, `pop-material`) y `wallet_passes` quedan huérfanos (`:19-20`; `wallet_passes` sin FK, `2026-10-31_wallet_actualizaciones.sql:16-33`) [Confirmado en código].

**Media**
6. `POST /api/wallet/bienvenida` y `/actualizar` sin auth (`router/wallet.js:16,19`): cualquiera dispara notificaciones/pushes a pases de un evento (bienvenida una vez por pase; actualizar 1/min por evento, Map en memoria que no se limpia `walletServicio.js:185`) [Confirmado en código].
7. Fail-open de planes: `popEsPlus` devuelve `true` si falta la RPC (`popPlus.js:9`) y en material `.catch(() => true)` (`storage.route.js:101`); `pops_plan_de` con error deja crear Pops "a mi cliente" (`controllers/planner.js:331-334`) [Confirmado en código].
8. Material: el tamaño y MIME que valida el backend son los **declarados** por el cliente; la URL firmada no los ata. El bucket limita a 20 MB/MIME (`2026-11-12b:24-33`), pero el espacio del Pop (10–30 MB) se puede rebasar subiendo un archivo mayor al declarado (`storage.route.js:104-122`) [Inferido].
9. Rate limits en memoria por `x-forwarded-for` (falsificable, multiplicado por instancias): `limiteMemoria.js:1-4,33-36`; `sideEventPublic.js:27-41` usa su propio Map **sin limpieza** (crece sin fin) [Confirmado en código].
10. Folio del formulario = máximo+1 sin unicidad en BD: dos respuestas simultáneas pueden recibir el mismo folio (`sideEventForm.js:240-245`; sin `unique(folio)` en `2026-10-29c_flash_registro.sql:14-29`) [Confirmado en código].
11. `/despues` / token: el acompañante con link registra aunque no esté confirmado (no se revisa `state`, `sideEventForm.js:140-147`) [Confirmado en código].
12. Inconsistencia de estados: chat solo `confirmado` (`sideEventChat.js:61`), acceso y lector aceptan `asistente` (`sideEventAcceso.js:26`, `lectorPop.js:18`). Un invitado escaneado (pasa a `asistente`) pierde el chat y el formulario (`sideEventForm.js:152`) [Confirmado en código].
13. `walletService.js:196-197`: `backgroundColor` y `foregroundColor` salen del mismo `primaryColor` → texto del color del fondo en iOS sin colores automáticos [Confirmado en código].
14. `geocodificar.js:55`: la regex `google\.[a-z.]+\/maps` acepta hosts como `google.dominio-ajeno.com/maps`; el servidor hace fetch a ese host (SSRF limitado a GET con redirecciones) [Confirmado en código].
15. Planner: `crearPopGratis` con `destino` ≠ `mio` fuerza a Free a 402 solo si la RPC responde; `checkoutPop` no revisa Pops+ para "a mi cliente" [Confirmado en código].
16. Comprar Pops/Buckets suma `free_flash_events` que ya nada consume: posible cobro por algo sin efecto (`config/stripe.products.js:99-102`, `controllers/supabase.js:163-187`) [Inferido].
17. `sideEventGuardar` acepta cualquier `body` objeto (solo valida tipo y funciones Plus) — no hay esquema ni tope salvo 5 MB (`sideEventGuardar.js:48-51`; `index.js:104`) [Confirmado en código].
18. `confirmacion-publica` devuelve el error crudo de Postgres (p. ej. trigger de límite de 30 personas) como 500 (`sideEventPublic.js:160,171`) [Confirmado en código / Inferido].
19. Comentarios desfasados: storage dice "15 o 30" y "5 → 15 → 30" pero los niveles son 20/30 (`storage.route.js:20-23,57`); `datosPase.js:15` habla de "diseño clásico" mientras `walletService.js:130-145` describe el diseño nuevo [Confirmado en código].
20. `generateWalletPass` truena si `eventDate` es vacío (`walletService.js:192`); una invitación sin `cover.date.value` responde 500 [Confirmado en código].

### 10.6 Detalle por área — Admin, migraciones y transversal
TODO/FIXME/XXX/HACK: grep global (palabra completa, sin node_modules) solo encuentra la palabra española "TODO" en dos comentarios SQL (migrations/2026-10-29b_flash_chat.sql:5, 2026-10-29c_flash_registro.sql:9). **No hay marcadores TODO/FIXME/XXX/HACK reales** en el código [Confirmado en código].

Seguridad / auth:
1. `validarAdmin` no revisa `profiles.active` (helpers/adminAuth.js:18-30) mientras el resto del backend y SQL sí (helpers/accesoEvento.js:26; es_admin_activo) [Confirmado en código].
2. `POST /api/support/tickets` es público y sin rate limit (router/supportTickets.js:12). Sin sesión, `invitation_id` del body atribuye el ticket al dueño de esa invitación (controllers/supportTickets.js:47-55) y `user_email`/`user_name` del body se aceptan sin verificar (:71-72) → suplantación y spam al correo de soporte [Confirmado en código].
3. SVG del catálogo del editor: saneado con 4 regex (controllers/adminEditorCatalog.js:49-54) y servido desde un bucket público. No cubre, p. ej., `<animate>/<set>` con `javascript:` en `values`/`to`, entidades HTML en `href`, `<style>` con `url()`, ni `href=javascript:` sin comillas. Riesgo bajo (solo admins suben; el origen es el dominio de Supabase), pero no es un saneador robusto [Inferido].
4. Migraciones con exposición a anon: `save_the_dates` con políticas `using (true)` / `with check (true)` para select/insert/update y GRANT a anon (migrations/2026-09-03_create_save_the_dates.sql:37,46-59): cualquiera con la anon key puede crear o modificar el Save the Date de otro [Confirmado en código]. Vista `ventas_comprobante_pendiente` con GRANT a anon (2026-10-13b_ventas_metodo_pago.sql:27) [Confirmado en código]. Las vistas `admin_*_stats` (2026-09-15_admin_stats_views.sql) exponen `user_email` y no tienen GRANT ni `security_invoker`; con los privilegios por omisión de Supabase quedarían legibles por anon [Inferido]. `invitation_storage_usage` y `pop_storage_usage` ejecutables por anon (2026-10-28c:35; 2026-11-01:32; 2026-11-12b:59) [Confirmado en código].
5. Contraseña del planner en la respuesta HTTP si el correo falla (controllers/adminUsuarios.js:252) — por diseño, pero queda en logs de red del navegador del admin [Confirmado en código].

Bugs potenciales:
6. `eliminarCategoria` ignora el error de los dos `count` (controllers/adminEditorCatalog.js:160-164): si la consulta falla, `count` es null y se borra la categoría; según el comentario de :156-157, el cascade borraría sus recursos [Inferido].
7. `ordenarCategorias` / `ordenarAssets` (adminEditorCatalog.js:148-150, 249-251) usan `Promise.all` sobre resultados de supabase-js que no lanzan: un update fallido responde `ok:true` igual (adminOnboarding.js:173 sí revisa `r.error`) [Confirmado en código].
8. `actualizarCategoria` acepta cualquier `parent_id` (adminEditorCatalog.js:128), incluso el propio id → ciclos [Inferido].
9. `crearPlanner` reafirma el perfil con un `setTimeout(…, 3000)` (adminUsuarios.js:211-214) para ganarle a un trigger de auth.users; carrera dependiente de tiempos y se pierde si el proceso reinicia [Confirmado en código].
10. `editarInvitacion` permite cambiar `plan` sin aplicar `planEntitlements()` (créditos/side events), y devuelve `select('*')` con `data` completo (adminInvitaciones.js:268-273). Validación de `uuid` laxa `/^[0-9a-f-]{36}$/` (:233) y `fecha` con `Date.parse` (:230) [Confirmado en código].
11. `invitation_id` / `:id` de varias rutas admin no se validan como UUID → error 22P02 de Postgres devuelto como 500 con el mensaje crudo (p. ej. adminInvitaciones.js:117-119, adminFonts.js:172) [Inferido].
12. `listarProveedores` recorre todas las cuentas de Auth en cada llamada (adminUsuarios.js:80-90): O(N usuarios) [Confirmado en código].
13. Comentario desfasado: router/adminUsuarios.js:21 dice "14 por omisión" para la prueba de Pops+, pero `DIAS_PRUEBA = 30` (helpers/popsSuscripcion.js:134) [Confirmado en código].
14. `listarTickets` corta en 500 sin paginación (supportTickets.js:146) [Confirmado en código].
15. CORS rechaza con `Error` → 500 en vez de omitir headers (index.js:46); `https://iattend.events` / `https://iattend.mx` sin `www` no están en la lista (si algún front se sirve sin www fallaría) [Inferido].
16. `dbConnection()` sin await y con opciones obsoletas `useNewUrlParser`/`useUnifiedTopology` en mongoose 8 (database/config.js:8-12) [Confirmado en código].
17. Convención rota: `router/adminStorage.js`, `router/adminSettings.js` y la ruta `pops-prueba` de router/adminUsuarios.js:22-35 tienen lógica de negocio dentro del router [Confirmado en código].

Inconsistencias de esquema:
18. 25 RPCs que el código llama **no se crean en ninguna migración** (existen solo en la base): assign_guest_table, consume_lia_credits, create_table, delete_table, get_event_details, get_event_summary, get_failed_dispatches, get_font_usage, get_guests_by_status, get_guests_without_table, get_latest_messages, get_recent_state_changes, get_seen_not_replied, get_side_event_guests, get_side_events_summary, get_tables_occupancy, get_unread_messages, get_whatsapp_history, increment_invitation_credits, log_ai_interaction, submit_action_feedback, submit_message_feedback, update_event_date, update_guest_state, update_side_event_guest_state [Confirmado en código]. Igual con 22 tablas usadas sin CREATE en migrations/ (invitations, guests, tables, profiles, side_events, side_events_guests, ai_*, checkout_queue, configuracion_pagos, event_photos, photo_likes, fonts, pagos, ventas, ventas_saldo, vendedores, vendedores_metricas, invitation_message_dispatches, whatsapp_freetext_dispatches, whatsapp_incoming_messages, pop_events) y con los buckets `user_images`, `event-photos`, `media`, `comprobantes-pago`, `assets` (solo `editor-assets` y `pop-material` se crean en migraciones). El repo no permite reconstruir el esquema [Confirmado en código].
19. Política `side_events_guests_gestor` y función `can_manage_side_event` creadas a mano en producción (comentarios de migrations/2026-11-23b:1-2 y 2026-11-11:55-58) [Confirmado en código].
20. migrations/2026-10-10d_eventos_flash.sql (comentario) cita `helpers/flashEvent.js`, que hoy es `helpers/popEvent.js` [Confirmado en código].
