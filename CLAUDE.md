# CLAUDE.md — iattend--backend

## Qué es este repo
API REST en Node/Express que da servicio a los dos frontends de I attend
(`iattend.site` para el organizador y `iattend.events` para el invitado):
autenticación, invitaciones, invitados, mesas, pagos con Stripe, envío de
WhatsApp/email, generación de Apple Wallet passes, y el agente de IA **Lia**
(wedding planning assistant). El `package.json` conserva el nombre histórico
`lovelink---backend` — el producto se renombró a iAttend pero el repo no.

## Stack técnico
- Framework: Express 4
- Lenguaje: JavaScript (CommonJS, sin TypeScript)
- Estilos: no aplica (backend puro, sin vistas)
- Librería de UI base: no aplica
- Bases de datos: Supabase/Postgres para todo (invitaciones, invitados, Lia,
  WhatsApp, storage). MongoDB se retiró por completo en 2026-12 (ver gotchas)
- IA: `@anthropic-ai/sdk` (Claude Sonnet 4.5, modelo principal de Lia),
  `openai` y `@google/generative-ai` (Gemini, usado como clasificador de
  intent barato en el orquestador)
- Pagos: `stripe`
- Mensajería: WhatsApp Cloud API vía `axios`, email vía `nodemailer`
- Apple Wallet: `passkit-generator`
- Otras dependencias clave: `jsonwebtoken` (solo el token de vendedores,
  header `vendor-token`), `multer` (upload de fotos), `nocache`

## Cómo se conecta con el resto de I attend
- **iattend.site / iattend.events**: consumen esta API por HTTP. Las rutas
  (`/api/invitation`, `/api/ai`, `/api/guests`, `/api/photos`… según el caso)
  se identifican por `invitation_id`/`guest_id` sin pasar por ese JWT.
- **Supabase**: conexión directa vía `config/supabase.js` con la
  `SERVICE_ROLE_KEY` (bypassa RLS — este backend es la única capa de
  autorización para esas tablas). Toca `invitations`, `guests`,
  `ai_conversations`, `ai_agent_logs`, `ai_pending_actions`, `checkout_queue`,
  `side_events`, `invitation_message_dispatches`,
  `whatsapp_freetext_dispatches` (la media entrante de WhatsApp no se guarda:
  queda solo su `media_id`). Además
  llama RPCs de lectura, escritura y billing (catálogo completo en la sección
  **Lia AI — detalle del agente** al final de este archivo).
- **Stripe**: integración directa (no vía un servicio intermedio). El backend
  crea Checkout Sessions y también escucha el webhook de Stripe
  (`/api/payment/webhook`) para acreditar créditos/planes.
- **WhatsApp Cloud API**: este backend envía plantillas y texto libre, y
  recibe el webhook entrante (`/api/webhook/whatsapp`) que persiste los
  mensajes en Supabase.

## Estructura de carpetas clave
```
config/             clientes de servicios externos (Supabase, IA, Stripe products)
controllers/        lógica de negocio por dominio (auth, invitation, payment,
                    whatsapp, wallet, mailer)
  templates/         plantillas de email (HTML armado en JS)
helpers/            utilidades transversales (jwt.js)
middlewares/         validación de sesión de Supabase, admin, planner, vendedor…
models/             módulos del agente Lia
                    (ai.orchestrator.js, sonnet.stream.loop.js)
router/             definición de rutas Express, una por dominio
services/wallet/     generación de Apple Wallet passes (walletService.js)
certificates/        certificados .p12 / WWDR para Apple Wallet (no tocar a mano)
index.js            registro de middlewares, CORS, montaje de rutas, arranque
```

## Convenciones y patrones que hay que respetar
- Cada dominio sigue el patrón `router/*.js` (solo rutas + middleware) →
  `controllers/*.js` (lógica). Excepción: `controllers/payment.js` se exporta
  a sí mismo como router y se monta directo en `index.js`.
- La sesión es la de Supabase (`Authorization: Bearer`). El único JWT propio
  que queda es el de vendedores (header `vendor-token`, `SECRET_JWT_SEED`).
- Todo lo que toca Supabase pasa por RPCs para las operaciones de escritura
  (nunca `update`/`insert` directo desde el agente de Lia). Las acciones que
  modifican datos desde Lia requieren confirmación explícita del usuario vía
  la tabla `ai_pending_actions` antes de ejecutarse.
- El webhook de Stripe (`/api/payment/webhook`) va **antes** de
  `express.json()` en `index.js` y usa `express.raw()` porque necesita el
  body crudo para verificar la firma — si se mueve después del parser JSON,
  se rompe la verificación.
- El endpoint de créditos (`/api/ai/credits`) se monta **antes** de
  `express.json()`/`express.urlencoded()` también; respeta el orden
  existente al agregar rutas nuevas.
- CORS es una allowlist explícita en `index.js` (`allowedOrigins`) — un
  dominio nuevo de frontend hay que agregarlo ahí a mano.
- Costos de IA se calculan en `config/ai.config.js` (`calculateCost`) y se
  registran vía `log_ai_interaction` — cualquier modelo/proveedor nuevo debe
  agregarse a `MODELS`/`TOKEN_COSTS` ahí.
- Los prompts de Lia viven en `models/lia.prompt.js`, en dos bloques: reglas
  fijas (con `cache_control`, Sonnet las cachea junto con las tools) y datos
  del día/evento. No meter texto del usuario ni datos cambiantes en el bloque
  fijo: rompe la caché y abre la puerta a inyección de prompt. La fecha del
  evento es hora "de pared" (`slice(0, 10)`, sin convertir zona); "hoy" se
  calcula en CDMX.
- Personalidad y terminología de Lia (tiers, estados, ids internos vs.
  lenguaje al usuario) están documentadas en la sección dedicada al final de
  este archivo — no exponer nombres de funciones, RPCs ni IDs internos en las
  respuestas del agente.

## Endpoints principales de la API
| Prefijo | Router | Qué hace |
|---|---|---|
| `/api/auth` | `router/auth.js` | solo `create-user` (alta por correo en Supabase Auth + `profiles` + evento free) y `ensure-account` (Google/Apple). Las rutas Mongo (`login`, `new-user`, `edit`, `renew`, `user/info`, `GET /`) se retiraron en 2026-12 |
| `/api/invitation` | `router/invitation.js` | invitaciones actuales sobre Supabase: crear desde preview, planes, créditos, datos del evento. Todas piden `Authorization: Bearer`: las que tocan una invitación (`update-data`, `update-fields`, `add-owner`, `remove-owner`, `save-preview/:id`) validan dueño / planner asignado / Administration con `validarAccesoInvitacionPor(req => req.body.id)`; `update-credits` es solo de admin (el plan lo pone el webhook; `set-plan`, `update-active` y `POST /save-preview` se borraron en 2026-12); `create-from-preview` y `create-free` crean solo para la cuenta de la sesión y sin plan (o `free`, Save the Date): con plan o para otra cuenta, solo Administration |
| `/api/ai` | `router/ai.chat.route.js`, `router/ai.credits.route.js` | Lia (greeting/chat/approve/reject/feedback), consulta de créditos. Todas piden `Authorization: Bearer` y acceso a la invitación (`middlewares/validar-acceso-invitacion.js`), salvo `/guest-chat`: ese es público y se contiene en el propio handler (Haiku, mensaje ≤ 500 caracteres, historial ≤ 10 turnos, 20 preguntas / 10 min por IP, 300 al día por invitación contadas en `ai_agent_logs` con `tool_called` `guest_chat…`, solo invitaciones activas cuyo plan trae la feature `lia`) |
| `/api/mail` | `router/mailer.js` | `send-mail` (formulario de colaboradores de next). El regalo (`send-gift`, `create-checkout-gift`) se retiró en 2026-12 |
| `/api/whats` | `router/whatsapp.js` | envío de plantillas WhatsApp y texto libre. Los créditos los cobra el backend (`helpers/creditosWhatsapp.js`, RPC `consume_whatsapp_credits`, migración `2026-12-06b_consume_whatsapp_credits.sql`) en `/`, `/reminders`, `/bulk` y `/reminders/bulk`: sin saldo → 402 `NO_CREDITS`; el teléfono sale de la base (no de `payload.to`); un envío individual que Meta rechaza y los fallidos de un lote se devuelven; `/api/whats/reminders` envía el template `reminder` (recordatorio manual, registra en `invitation_reminder_dispatches` e incrementa `guests.reminder_count`/`last_reminder_at` del principal) |
| `/api/webhook` | `router/webhook.js` | webhook entrante de WhatsApp (verify + receive) |
| `/api/payment` | `controllers/payment.js` | Stripe Checkout (créditos, planes, side events, preview) |
| `/api/payment/webhook` | montado directo en `index.js` | webhook de Stripe (raw body) |
| `/api/wallet` | `router/wallet.js` | pases de Apple Wallet desde Supabase (`/pase/...`) y servicio web de PassKit. `POST /pass` (pase con datos del cliente) se borró en 2026-12. En un Pop el pase es de Pops+ (`popEsPlus`, 403 `POPS_PLUS`) |
| `/api/photos` | `router/photos.js` | fotos subidas por invitados (upload, likes) sobre Supabase Storage. `DELETE /:photo_id` pide `Authorization: Bearer` y que la sesión gestione el evento de la foto (`helpers/accesoEvento.js`, invitación o side event / Pop); ya no lee `user_id` del body |
| `/api/guests/import` | `router/guestImport.js` | carga masiva de invitados desde Excel. `/map`: la IA (Gemini y, si falla, Haiku) recibe solo encabezados, ≤ 6 filas de muestra y valores distintos de las columnas de categoría, y responde qué columna es cada dato; el front lo aplica a la lista. `/existentes`: nombre y teléfono de los invitados del evento (duplicados). `/confirm`: RPC `importar_invitados` (una transacción, acompañantes por `companion_index`; migración `2026-11-12_importar_invitados.sql`, con respaldo a `bulk_create_guests` + `bulk_set_guest_companions`), máx. 3,000 filas, body hasta 5 MB (`index.js`). `/eventos` y `/desde-evento` (`controllers/importarDeEvento.js`): importar a un Pop desde otro evento del organizador; lista sus invitaciones (dueño o planner), sus side events y sus Pops con su número de invitados, y trae los invitados de uno revisando que ese origen también sea suyo (ni Administración ve eventos ajenos aquí). Un Pop manda solo `side_events_id` (sin `invitation_id`, que `validarAccesoEvento` rechaza junto a un Pop). Gratis, no consume créditos |

## Comandos frecuentes
```bash
# instalar
npm install

# correr en dev (nodemon, puerto definido por PORT en .env)
npm run dev

# build
# no aplica — no hay paso de build, es Node plano

# tests
npm test   # no hay suite configurada (placeholder que falla)
```

## Variables de entorno que necesita
```
PORT
SECRET_JWT_SEED
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
ANTHROPIC_API_KEY
OPENAI_API_KEY
GEMINI_API_KEY
STRIPE_SECRET_KEY
STRIPE_PUBLIC_KEY
STRIPE_WEBHOOK_SECRET
EMAIL_USER
EMAIL_PASS
WA_ACCESS_TOKEN
WA_PHONE_NUMBER_ID
WA_WEBHOOK_VERIFY_TOKEN
WA_APP_SECRET   # App Secret de Meta: firma X-Hub-Signature-256 del webhook (sin él se rechaza todo)
SPOTIFY_CLIENT_ID
SPOTIFY_CLIENT_SECRET   # GET /api/spotify/search (el secreto ya no va en vite)
APPLE_TEAM_ID
APPLE_PASS_TYPE_ID
APPLE_WALLET_CERT_PASSWORD
APPLE_WALLET_P12_BASE64
APPLE_WWDR_CERT_BASE64
CLIENT_URL   # presente en .env pero no se referencia en ningún .js actualmente
```

## Cosas que hay que saber antes de tocar este repo (gotchas)
- **Storage de los Pops** (`router/storage.route.js`, `POP_STORAGE`): 10 MB base (antes 5; `migrations/2026-11-11c_pops_storage_10mb.sql`), niveles 20 y 30 MB a 5 créditos del Pop por MB (la diferencia con el límite actual), mismo precio por MB que la invitación (10 → 30 MB por 100). `POST /api/storage/pop-upgrade { side_event_id, mb }` (organizador del Pop) → RPC `comprar_storage_pop`; uso con `pop_storage_usage`. Migración `migrations/2026-11-01_storage_pops.sql`.
- **Pops por pedido (2026-12-12)**: Pops+ para todos (`PLUS_PARA_TODOS`, `helpers/popsSuscripcion.js`, temporal). El cliente pide un Pop, Admin › Usuarios le asigna Pops gratis (`planner_benefits.free_flash_events`, a cualquier cuenta; a un cliente solo eso, sin eventos gratis ni descuento) y lo crea en "Make a Pop": `POST /api/planner/pop` (`validarCuenta`) gasta uno con la RPC `consumir_evento_flash_gratis` (409 `SIN_POPS_GRATIS` sin ninguno; `devolver_evento_flash_gratis` si falla la creación; Administración no gasta). RPCs en `migrations/2026-12-12_pops_gratis_por_pedido.sql`. El Pop de un cliente es siempre `destino: 'mio'` y nace con `planner_id` vacío (`crearPopEvent(..., { sinPlanner })`). Ya no se venden Pops sueltos ni Buckets: sin productos en `stripe.products.js` / `stripe.catalog.js`, sin `/api/planner/pop/precio` ni `/pop/checkout`, sin rama `pops` en el webhook. Admin › Ventas ya no da de alta ventas Flash; el vendedor vende Paperless, Lite y PRO.
- **Envíos masivos desde Claude** (`scripts/envioMasivo.js`): `plantillas`, `preparar` (no manda nada), `enviar --confirmar` y `reporte --lote`. Usa la misma cola que "Crear envío" (`createWhatsappBulk` → worker: cobra créditos, manda `invitation_retry` con el mismo payload que `GuestsPage.jsx`, pasa titular y acompañantes a "esperando", devuelve créditos de los fallidos); la entrega real sale de `invitation_message_dispatches` (webhook). A diferencia del botón de la app, no se limita a +52 salvo con `--solo-mx`. El worker aparta cada item (`status = 'sending'`) antes de mandarlo para que dos procesos no lo manden dos veces. Reportes fuera del repo (`ENVIOS_DIR` o `~/Documents/iattend/envios-masivos`) para no reiniciar nodemon. Listar plantillas desde Meta pide `WA_WABA_ID`.
- **Pop = el antiguo "Evento Flash"** (renombrado el 2026-11-01 en vite, events y backend). Lo guardado sigue diciendo flash y no se renombra: `planner_events.kind = 'flash'`, `ventas.plan = 'Flash'` (ventas viejas), carpetas de Storage `flash-<id>` y los nombres de las migraciones. Las rutas `/api/planner/pop/*` tienen alias `/api/planner/flash/*` para el editor que siga desplegado con ellas, y el regreso de Stripe de los créditos de un Pop va a `?flash=` (el editor lee `?pop=` y `?flash=`).
- Catálogo de planes: tabla `plans` (`migrations/2026-09-25_create_plans_catalog.sql`), editable desde Admin → Planes (`/api/admin/plans`, `validarAdmin`) y expuesta sin auth en `GET /api/plans` con el precio de Stripe incluido. Toda alta o activación de invitación usa `planEntitlements()` / `getPlan()` de `config/plans.js` (caché de 60 s) y copia `credits`, `credits_included` y `side_events_included` a la invitación — **no** volver a escribir `plan === 'pro' ? 300 : 0`. `activatePlan` suma créditos (no sobrescribe) y nunca baja el tope de side events; comprar un side event suelto sube `side_events_included` en 1 y `/api/payment/create-checkout` lo rechaza (403 `SIDE_EVENTS_NOT_ALLOWED`) si el plan tiene `can_buy_side_events = false`.
- **MongoDB ya no existe** (2026-12): se borraron `database/config.js`, `models/user.js`, `middlewares/validar-jwt.js` y las dependencias `mongoose`, `mongodb` y `bcryptjs`. La tabla `guests` de Supabase es la única lista de invitados. `DB_CNN` ya no se lee.
- `SUPABASE_SERVICE_ROLE_KEY` se usa en todas las llamadas a Supabase — este
  backend bypassa RLS por completo, así que cualquier validación de permisos
  tiene que vivir en el código del controller/RPC, no se puede confiar en
  policies de Supabase.
- El webhook de Stripe necesita el body sin parsear; si algo se reordena en
  `index.js` alrededor de `express.json()` puede romper la verificación de
  firma silenciosamente.
- Los certificados de Apple Wallet (`certificates/apple-wallet/*`) están en
  el repo pero en producción (DigitalOcean App Platform) se decodifican
  desde variables de entorno en Base64 (`APPLE_WALLET_P12_BASE64`,
  `APPLE_WWDR_CERT_BASE64`) — no hardcodear rutas a los archivos del repo
  para el flujo de producción.
- Pases de Wallet que se actualizan (`services/wallet/`, migración
  `2026-10-31_wallet_actualizaciones.sql`): el pase de cada invitado lo arma
  el backend desde Supabase (`datosPase.js`; `GET /api/wallet/pase/invitacion/:inv/:guest`
  y `/pase/side/:evento/:guest`, que iattend-events solo reenvía) con número de
  serie fijo (`inv-…` / `side-…`) y token en `wallet_passes`. Diseño nuevo de
  Wallet (iOS 18+) con QR, acordado con pases de prueba en un iPhone (ver el
  comentario de `generateWalletPass`): foto grande con el QR encima, logo como
  `primaryLogo` (sin `eventLogoText`: con él sale texto), evento en grande,
  a la derecha `semantics.seats[0].seatNumber` solo (invitación: su mesa;
  Pop / side event: el invitado) y abajo `semantics.venueName` (invitación:
  el invitado; Pop: el lugar). Sin asiento Wallet pone en grande
  `attendeeName`, por eso no se manda cuando el invitado va abajo. "Additional
  Ticket Info" = `additionalInfoFields` (invitado, acompañantes, personas,
  mesa / folio / código). El póster de iOS 26 (guía con clima) no admite QR:
  sin QR ni NFC Wallet cae al boleto viejo, así que no se usa. Reverso: "Avisos del
  evento" (`changeMessage` → notificación), cada dirección del itinerario con
  nombre del lugar y link a Maps, itinerario y link a la invitación. Varias
  direcciones: todas en el reverso y en `locations` (máx. 10); el lugar
  "oficial" (`semantics.venue*`) es el que el organizador marcó como principal
  (`itinerary.object[n].principal = true`) o, sin marca, el último con dirección.
  Coordenadas solo del link de Google Maps de la dirección (`geocodificar.js`,
  caché en `wallet_geocodes`); no geocodificar por texto (OSM ubicaba
  Chihuahua en Juárez). Servicio web de PassKit en `router/wallet.js` (`/v1/…`),
  avisos por APNs con el mismo certificado del pase (`apns.js`, cuerpo `{}`,
  `apns-push-type: background`). Avisos: `avisarPases` / `tocarPases`
  (`avisos.js`); bienvenida al escanear (`POST /api/wallet/bienvenida`, la llama
  el lector de vite) y cuenta regresiva 7 / 1 / 0 días (`helpers/walletScheduler.js`).
  Sin `WALLET_WEB_SERVICE_URL` (https, ej. `https://…/api/wallet`) o sin la
  migración, el pase sale como antes, sin actualizaciones. `WALLET_CUENTA_REGRESIVA=off`
  apaga la cuenta regresiva.
  Título y foto del pase: `invitation.data.wallet.title` / `.image` (panel "Pase
  digital" de vite; en side events / Pop `body.wallet`) o los de la portada.
  `wallet.enabled === false` = el organizador apagó Apple Wallet: no se genera
  el pase (404). Logo = el actual de I attend
  (`models/wallet/pass.pass/logo*.png` y `primaryLogo*.png`, de
  `iattend-vite/public/images/logo_cover.png`, 50 pt de alto); un solo logo, sin `secondaryLogo`. El ícono (`icon*.png`,
  notificaciones y pantalla de bloqueo) = la "@" crema sobre el marino de la
  marca (`#1c3249`); ya no se arma con la foto del evento.
  `POST /api/wallet/actualizar { kind, eventoId }` (vite al publicar) refresca en
  silencio los pases registrados de ese evento, una vez por minuto.
- No hay tests automatizados (`npm test` es un placeholder que falla) — los
  cambios se validan manualmente contra los frontends.
- Lia no lee `ai_conversations` como contexto — el historial de conversación
  lo manda el frontend en cada request (`conversation_history`). Esa tabla es
  solo analytics de escritura.

## Pendientes / deuda técnica conocida
- `CLIENT_URL` está definido en `.env` pero no se usa en ningún archivo
  `.js` — limpiar o cablear si tenía un propósito.
- Loop en creación de mesas cuando el nombre es ambiguo (ver lógica en
  `ai.chat.route.js` / `ai.orchestrator.js`).
- Timestamp de mensajes de WhatsApp puede variar por zona horaria.
- Fase 2 del agente Lia pendiente: `bulk_update_guest_state`,
  `bulk_assign_table`, `bulk_update_by_filter`.
- Carga masiva de invitados vía Excel (Fase 3): soporta `guests` y
  `side_events_guests` (verificado contra el esquema real por query
  directa — `side_events_guests` sí tiene `companion_id` bigint, `side`,
  `notes`, `meal`, `has_companion` y `ticket`; solo le falta
  `special_needs`). El selector de a qué `side_event` importar vive en
  `SideEvents.jsx` (variable `current?.id`).

---

## Lia AI — detalle del agente

Esta sección conserva el detalle operativo del agente Lia (créditos, tablas,
RPCs, personalidad, flujo de confirmación) que no encaja en las secciones
genéricas de arriba pero sigue siendo la referencia viva para trabajar sobre
`router/ai.chat.route.js`, `models/ai.orchestrator.js` y
`models/sonnet.stream.loop.js`.

### Sistema de créditos
- Lia tiene su propio saldo, separado de `invitations.credits` (créditos I attend de WhatsApp/idiomas): una fila por invitación y día en `ai_daily_usage` (día de CDMX)
- 1 crédito de Lia = $0.01 USD de modelo, mínimo 1 por mensaje (`consume_lia_credits(p_invitation_id, p_cost_usd)`, se cobra después de responder)
- 50 gratis al día (`free_limit`/`free_used`, se reinician a medianoche) + `paid_balance`, que no caduca: la fila nueva hereda el de la última (`get_or_create_daily_usage`)
- `paid_balance` se llena canjeando créditos I attend: `POST /api/ai/credits/purchase` → RPC `canjear_creditos_lia` (descuento y abono en una transacción). Los paquetes viven solo en `LIA_PACKAGES` (`router/ai.credits.route.js`)
- Sin saldo → 402 `NO_CREDITS`. Estos RPC solo los ejecuta `service_role` (ver `migrations/2026-09-29b_canje_creditos_lia.sql`)

### Cómo funciona Lia — flujo completo
```
Usuario abre /luma?id=uuid   (la URL conserva el nombre "luma"; el bot que
                              corre ahí ya es Lia — ver naming en Pendientes)
  → Frontend genera session_id = crypto.randomUUID() (en memoria)
  → messages = [] en estado React
  → Llama POST /api/ai/greeting → muestra bienvenida personalizada

Usuario escribe mensaje
  → Frontend manda { invitation_id, message, session_id,
                     conversation_history: messages.slice(-6) }
  → Backend usa conversation_history del frontend — NO consulta DB
  → Lia responde usando tools (RPCs de Supabase)
  → Backend guarda en ai_conversations (analytics) pero NO lo lee
  → Frontend actualiza messages[] en memoria

Usuario cierra Lia
  → messages[] se pierde — React desmonta
  → Próxima apertura = sesión limpia sin contexto anterior
```

**Supabase es solo escritura para el agente:**
- `ai_conversations` → se escribe para analytics, nunca se lee para contexto
- `ai_agent_logs` → registro de tokens y costo por llamada
- `ai_pending_actions` → se lee y escribe — es la tabla activa en ejecución
- `invitations.credits` → se descuenta con cada consulta

### Tablas en Supabase

**Modificadas en Fase 1**
- `guests` — ENUMs: guest_state, guest_type, action_actor
  - `state`: creado | esperando | confirmado | rechazado | asistente
  - `type`: female | male | child | undefined
  - `last_action_by`: admin | guest | system
  - `companion_id`: bigint FK → guests.id
  - Campos nuevos: invitation_sent_at, reminder_count, last_reminder_at, special_needs
- `invitations` — campos nuevos: event_date (con trigger auto-sync), rsvp_deadline, credits
- `tables` — sin cambios

**Nuevas en Fase 2**
- `ai_conversations` — historial de mensajes (analytics only, no se lee para contexto)
- `ai_agent_logs` — registro de llamadas al modelo (tokens, costo, duración)
- `ai_pending_actions` — acciones propuestas esperando confirmación del usuario

**Notas importantes**
- `confirmado` y `asistente` son equivalentes — ambos significan que el invitado viene
- `side_events_guests` es tabla paralela a guests — NO recibió cambios de Fase 1
- `last_action_by` en `side_events_guests` sigue siendo boolean (true=admin, false=guest)
- `companion_id` en guests era text, ahora es bigint FK → guests.id

### Funciones RPC en Supabase

**Lectura**
```
get_event_summary(p_invitation_id)
  → resumen completo: conteos por estado, mesas, distribución, créditos

get_guests_by_status(p_invitation_id, p_state, p_tier, p_side, p_tag, p_type)
  → lista filtrada con days_since_sent y days_since_reminder
  → ILIKE en tier, side, tag (case-insensitive)
  → p_type usa el enum guest_type

get_whatsapp_history(p_guest_id)
  → dispatches + incoming_messages cronológicos de un invitado

get_tables_occupancy(p_invitation_id)
  → mesas con capacidad, ocupados, disponibles, lista de invitados
  → ignora mesas con size=0 (pista de baile)

get_guests_without_table(p_invitation_id)
  → invitados con state IN (confirmado, asistente) sin mesa asignada

get_failed_dispatches(p_invitation_id)
  → evalúa ÚLTIMO dispatch por invitado — un fallo anterior no cuenta
    si el último intento fue exitoso

get_unread_messages(p_invitation_id)
  → mensajes WhatsApp sin leer, ligados al invitado
  → normaliza teléfonos: RIGHT(regexp_replace(phone, '[^0-9]','','g'), 10)
  → incluye hours_ago calculado

get_latest_messages(p_invitation_id, p_limit)
  → últimos N mensajes recibidos (leídos o no)
  → normalización de teléfonos incluida

get_event_details(p_invitation_id)
  → extrae del JSON data: itinerario, dresscode, avisos, people,
    destinations, gifts, quote, greeting

get_seen_not_replied(p_invitation_id)
  → invitados que recibieron/leyeron la invitación pero no respondieron
```

**Escritura (requieren confirmación del usuario)**
```
update_guest_state(p_guest_id, p_new_state, p_actor)
  → actualiza state, guarda anterior en last_action

assign_guest_table(p_guest_id, p_table_id)
  → valida disponibilidad antes de asignar

create_table(p_invitation_id, p_name, p_size, p_shape, p_vertical, p_number)
  → shapes válidos: round | square | rectangle | dance
  → dance puede tener size=0
  → coordenadas automáticas: x = MAX(x) + 150, y = 0

update_event_date(p_invitation_id, p_new_date)
  → actualiza event_date Y data->cover->date->value simultáneamente
```

**Billing**
```
get_lia_credits_status(p_invitation_id) / get_or_create_daily_usage(p_invitation_id)
  → saldo de Lia del día (free + paid_balance heredado)
consume_lia_credits(p_invitation_id, p_cost_usd)
  → CEIL(cost/0.01) créditos, primero gratis y luego pagados, FOR UPDATE
canjear_creditos_lia(p_invitation_id, p_ai_credits, p_iattend_cost)
  → descuenta invitations.credits y suma paid_balance, atómico

log_ai_interaction(p_invitation_id, p_model, p_tokens_in, p_tokens_out,
                   p_cost_usd, p_tool_called, p_conversation_id,
                   p_duration_ms, p_success, p_error_message)
```

**Carga masiva de invitados** (feature separada de Lia — no pasa por
`ai_pending_actions`, la revisión/edición ocurre en el wizard del
frontend antes de confirmar; ver `router/guestImport.js`)
```
bulk_create_guests(p_invitation_id, p_side_events_id, p_target_table, p_rows)
  → inserta un batch de invitados normalizados por Gemini
  → p_target_table: 'guests' (usa p_invitation_id, p_side_events_id null)
    o 'side_events_guests' (usa p_side_events_id, p_invitation_id null)
  → side_events_guests no tiene columna special_needs — el backend la
    descarta antes de mandar la fila a esta RPC cuando aplica
  → p_rows es un array jsonb, cada elemento ya viene con password
    generado por helpers/simpleId.js
  → retorna TABLE(id, name) en el mismo orden del array de entrada —
    el backend hace zip índice a índice, no hay columna de correlación

bulk_set_guest_companions(p_target_table, p_pairs)
  → p_target_table: 'guests' o 'side_events_guests', actualiza esa tabla
  → p_pairs: [{ guest_id, companion_id }] ya resueltos por nombre en
    Node (companion_of del Excel se resuelve contra el resultado de
    bulk_create_guests, no dentro de SQL)
  → guest_id = acompañante, companion_id = invitado principal
  → UPDATE companion_id en el acompañante, has_companion=true en el principal
```
SQL completo en `migrations/2026-07-09_bulk_create_guests.sql` — hay que
correrlo a mano en el SQL editor de Supabase, no hay pipeline de
migraciones en este repo.

### Personalidad de Lia
- **Nombre:** Lia
- **Tono:** Cálida y empática, como una amiga experta en bodas
- **Idioma:** Responde en el mismo idioma en el que le escribe el usuario
  (español por defecto si no hay pistas claras del idioma)
- **Proactiva:** Al abrir el chat analiza el evento y dice algo relevante
- **Directa:** Máximo 3-4 líneas por respuesta salvo que se pida más detalle
- **Sin tecnicismos:** Nunca menciona nombres de funciones, IDs internos ni términos de DB

**Terminología interna vs lenguaje al usuario**
| Interno | Al usuario |
|---------|-----------|
| tier A/B/C/D | Prioridad Alta/Media/Baja/Muy Baja |
| table_id | número/nombre de mesa |
| guest_id | nombre del invitado |
| state: confirmado/asistente | confirmado (son equivalentes) |
| action_actor: system | acción de Lia |

### Flujo de confirmación de acciones
```
Lia propone acción
  → executeTool retorna { requires_confirmation: true, payload, preview_text }
  → Backend INSERT ai_pending_actions { status: 'pending' }
  → Respuesta incluye pending_actions con id real de la tabla

Frontend muestra card con preview_text + botones Aprobar/Cancelar

Usuario aprueba → POST /api/ai/chat/approve { action_id, invitation_id }
  → Backend ejecuta RPC correspondiente
  → UPDATE ai_pending_actions SET status = 'executed'
  → Frontend elimina card, agrega mensajes locales "Aprobé..." + "Listo ✓"
  → NO llama al backend de chat después del approve

Usuario cancela → POST /api/ai/chat/reject { action_id }
  → UPDATE ai_pending_actions SET status = 'rejected'
  → Frontend elimina card
```

### Creación de mesas — flujo estricto
Datos obligatorios: nombre, capacidad, forma
- Si falta alguno → preguntar de a uno en este orden: nombre → capacidad → forma
- Si forma = rectangle → preguntar orientación (vertical/horizontal)
- Pista de baile: se crea con name="Pista de Baile", size=0, shape="dance" sin preguntar nada
- Cualquier texto que dé el usuario ES un nombre válido
- Si hay ambigüedad → confirmar antes de proceder, no rechazar

### Fase actual: Fase 1 — Testeo y estabilización
Objetivo: Lia responde correctamente el 90%+ de consultas simples y ejecuta acciones individuales sin errores.
- **Pop en línea**: `side_events.acceso` (jsonb privado: enlace, códigos, material) y bucket privado `pop-material` (migración `2026-11-12b_pops_en_linea.sql`, que también hace que el material cuente en `pop_storage_usage`). `GET /api/side-events/:clave/acceso` (`router/sideEventAcceso.js`): a cualquiera si `onlyConfirmed` es false; si no, al invitado confirmado (`x-codigo-invitado`) o al organizador (Bearer); archivos con link firmado de 1 h. `POST /api/storage/pop-material/subida` y `/borrar` (`router/storage.route.js`): el organizador pide permiso (tipo, 20 MB, espacio) y sube directo con `createSignedUploadUrl`.

- **Modelos de Anthropic** (`config/ai.config.js`): `claude-sonnet-4-5` se retiró el 2026-11-30 y Lia (chat del organizador, "Escribir con Lia", orquestador) respondía 404; `AI_MODELS.SONNET` ahora es `claude-sonnet-4-6` (mismo uso: acepta `tool_choice` forzado, $3/$15). Sonnet 5.5 no acepta `tool_choice` forzado (`ai.write.route.js`, `ai.pdf.route.js`): migrar con cuidado. Lia también lee las invitaciones en PDF: `helpers/detallesPdf.js` (datos capturados para el PDF en lugar del diseño) y `router/ai.pdf.route.js` (`POST /api/ai/pdf-info`, saca los datos del PDF para pre llenar el editor).
- **Lugar del pase de Wallet sin coordenadas** (`services/wallet/geocodificar.js` + `datosPase.js`): los links de Maps compartidos desde el iPhone (`maps.app.goo.gl/…?g_st=ic`) redirigen a `maps.google.com/?q=<lugar, dirección>` sin coordenadas: `leerLugar` guarda ese texto como `nombre` (cache `wallet_geocodes`; las filas vacías de antes se vuelven a resolver a las 6 h). Sin coordenadas, Wallet busca en Mapas el texto de `semantics.venueName`, que en el diseño nuevo es el invitado (`textoPie`): un invitado "Prueba" salía en Puebla. Por eso, sin coordenadas, `textoPie` = el lugar + ciudad (`etiquetaDeLugar`, ej. "Gran María Social Center, Mazatlán") y, sin ningún lugar, no se manda venueName.
