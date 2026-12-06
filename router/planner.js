/*
    Rutas del wedding planner — beneficios y alta de eventos de sus clientes
    host + /api/planner
*/

const { Router } = require('express');
const { validarPlanner, validarCuenta } = require('../middlewares/validar-planner');
const {
    beneficios, crearEventoGratis, checkoutEvento, asignarCliente,
    crearPopGratis, asignarClientePop,
} = require('../controllers/planner');

const router = Router();

// Beneficios y crear un Pop: también los clientes (cualquier cuenta activa).
router.get('/beneficios', validarCuenta, beneficios);
router.post('/eventos', validarPlanner, crearEventoGratis);
router.post('/eventos/checkout', validarPlanner, checkoutEvento);
router.post('/eventos/:id/cliente', validarPlanner, asignarCliente);

// Pops (side events sin invitación). El Pop suelto ya no se vende (2026-12):
// solo quedan Pops Free y Pops+, así que no hay /pop/precio ni /pop/checkout.
router.post('/pop', validarCuenta, crearPopGratis);
router.post('/pop/:id/cliente', validarPlanner, asignarClientePop);
// Vista previa del correo de acceso de un Pop (ventana "Enviar" de Make a Pop):
// el mismo template que se manda, con el correo escrito y la contraseña oculta.
router.get('/pop/correo-preview', validarCuenta, (req, res) => {
    const { popAccesoEmailTemplate } = require('../controllers/templates/popAccesoEmail');
    const correo = String(req.query.correo || '').slice(0, 200) || 'cliente@correo.com';
    res.json({ ok: true, html: popAccesoEmailTemplate({ correo, password: '********' }) });
});
// Rutas de antes del cambio de nombre (Flash → Pop), para el editor que
// todavía esté desplegado con ellas.
router.post('/flash', validarCuenta, crearPopGratis);
router.post('/flash/:id/cliente', validarPlanner, asignarClientePop);

module.exports = router;
