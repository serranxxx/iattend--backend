const express = require('express');
require('dotenv').config();
const cors = require('cors');
const nocache = require('nocache');

const Stripe = require("stripe");
const { processingPayment } = require('./controllers/supabase');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Rejection:', reason);
});

process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
    process.exit(1);
});

// Crear el servidor de express
const app = express();
app.use(nocache());


const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:5173',
    'http://localhost:3050',
    'https://www.iattend.mx',
    'https://www.iattend.site',
    'https://beta.iattend.site', // preview de iattend-vite (rama del editor nuevo)
    'https://www.iattend.events',
];

const corsOptions = {
    origin: (origin, callback) => {
        // Permitir solicitudes sin origen (como móviles o curl)
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        } else {
            return callback(new Error('Not allowed by CORS'));
        }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'token', 'vendor-token', 'x-codigo-invitado', 'x-token-registro', 'x-clave-lector'],
};

app.use(cors(corsOptions));

app.post(
    "/api/payment/webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
        const sig = req.headers["stripe-signature"];

        let event;

        try {
            event = stripe.webhooks.constructEvent(
                req.body,
                sig,
                process.env.STRIPE_WEBHOOK_SECRET
            );
        } catch (err) {
            console.log("❌ Error webhook:", err.message);
            return res.status(400).send(`Webhook Error: ${err.message}`);
        }

        // Suscripción de Pops+ (helpers/popsSuscripcion.js): checkout en modo
        // suscripción, cambios de la suscripción y renovaciones. En Stripe el
        // endpoint debe escuchar también customer.subscription.* e invoice.*.
        try {
            if (await require('./helpers/popsSuscripcion').eventoDeSuscripcion(event)) {
                return res.json({ received: true });
            }
        } catch (err) {
            console.error('[pops+] Error en el webhook:', err.message);
            return res.status(500).json({ received: false });
        }

        if (event.type === "checkout.session.completed") {
            const session = event.data.object;
            await processingPayment(session)
        }

        res.json({ received: true });
    }
);


// Webhook de WhatsApp: la firma de Meta (X-Hub-Signature-256) se calcula sobre
// el body crudo, así que se guarda en req.rawBody antes del parser global.
app.use('/api/webhook/whatsapp', express.json({
    verify: (req, res, buf) => { req.rawBody = buf; },
}));
// Importar invitados manda la lista ya revisada (hasta 3,000 filas): más que
// los 100 KB por omisión. Va antes del parser global para ganarle.
app.use('/api/guests/import', express.json({ limit: '5mb' }));
// El body de un Pop (elementos, trazos de Dibujar…) pasa de 100 KB.
app.use('/api/side-events', express.json({ limit: '5mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// Rutas
app.use('/api/auth', require('./router/auth'));
// Después de express.json(): /purchase es POST y necesita req.body.
app.use('/api/ai/credits', require('./router/ai.credits.route'));
app.use('/api/storage', require('./router/storage.route'));
app.use('/api/ai/write', require('./router/ai.write.route'));
// Lia lee la invitación en PDF y saca sus datos (vite → Información del evento).
app.use('/api/ai/pdf-info', require('./router/ai.pdf.route'));
app.use('/api/ai', require('./router/ai.chat.route'));
app.use('/api/mail', require('./router/mailer'));
app.use('/api/whats', require('./router/whatsapp'));
app.use('/api/invitation', require('./router/invitation'));
app.use("/api/payment", require("./controllers/payment"));
app.use('/api/webhook', require('./router/webhook'));
app.use('/api/wallet', require('./router/wallet'));
app.use('/api/photos', require('./router/photos'));
app.use('/api/save-the-date', require('./router/saveTheDate'));
// Confirmación sin código en side events públicos (candado abierto de un Pop)
app.use('/api/side-events', require('./router/sideEventPublic'));
// Chat de asistentes de un Pop (solo confirmados; el organizador modera).
app.use('/api/side-events', require('./router/sideEventChat'));
// Registro de asistentes de un Pop (formulario del organizador; datos sensibles).
app.use('/api/side-events', require('./router/sideEventForm'));
// El invitado con su código: entrar, confirmar / rechazar (con acompañantes) y avatar.
app.use('/api/side-events', require('./router/sideEventInvitado'));
// Pop en línea: enlace, códigos y material (solo confirmados si así lo pide el Pop).
app.use('/api/side-events', require('./router/sideEventAcceso'));
// Guardar desde el editor (name, url_image, body), con la sesión del organizador.
app.use('/api/side-events', require('./router/sideEventGuardar'));
// Pops › Mis Pops: archivar / desarchivar y borrar un Pop (dueño, planner o admin).
app.use('/api/side-events', require('./router/sideEventArchivo'));
app.use('/api/pops/suscripcion', require('./router/popsSuscripcion'));
// Lector de pases de un Pop (vite /scanner?pop=, sin sesión, con su clave).
app.use('/api/lector', require('./router/lectorPop'));
// Confirmación en una invitación pública (candado abierto, invitations.type = 'open').
app.use('/api/invitations', require('./router/invitationPublic'));
// Limpieza de los archivos temporales del Save the Date gratis
app.use('/api/storage', require('./router/storage'));
app.use('/api/guests/import', require('./router/guestImport'));
app.use('/api/vendedores', require('./router/vendedores'));
app.use('/api/prospectos', require('./router/prospectos'));
app.use('/api/ventas', require('./router/ventas'));
app.use('/api/planner', require('./router/planner'));
app.use('/api/pagos', require('./router/pagos'));
app.use('/api/admin', require('./router/adminVentas'));
app.use('/api/admin', require('./router/adminFonts'));
app.use('/api/admin', require('./router/adminInvitaciones'));
app.use('/api/admin', require('./router/adminGastosFijos'));
app.use('/api/admin', require('./router/adminGiftBrands'));
app.use('/api/admin', require('./router/adminEditorCatalog'));
app.use('/api/admin', require('./router/adminStorage'));
app.use('/api/admin', require('./router/adminSettings'));
app.use('/api/admin', require('./router/plans').adminRouter);
app.use('/api/admin', require('./router/adminOnboarding'));
app.use('/api/admin', require('./router/adminReminderTemplates'));
app.use('/api/admin', require('./router/adminUsuarios'));
app.use('/api/admin', require('./router/adminStripe'));
app.use('/api/admin', require('./router/adminLia'));
app.use('/api/admin', require('./router/supportTickets').adminRouter);
app.use('/api/support', require('./router/supportTickets').publicRouter);
app.use('/api/plans', require('./router/plans').publicRouter);
app.use('/api/comprar', require('./router/comprar'));
// Búsqueda de canciones (el secreto de Spotify ya no va en el front).
app.use('/api/spotify', require('./router/spotify'));
app.use('/api/configuracion-pagos', require('./router/configuracionPagos'));

const { iniciarReglaVolverAContactar } = require('./helpers/prospectosScheduler');
iniciarReglaVolverAContactar();

// Cuenta regresiva en los pases de Apple Wallet (7 días, 1 día y el día).
const { iniciarCuentaRegresivaWallet } = require('./helpers/walletScheduler');
iniciarCuentaRegresivaWallet();

// Retomar lotes de envío masivo que hayan quedado a medias por un restart
const { resumePendingBatches } = require('./services/whatsappBulkWorker');
resumePendingBatches();

// Escuchar peticiones
app.listen(process.env.PORT, () => {
    console.log(`Servidor corriendo en puerto ${process.env.PORT}`);
});