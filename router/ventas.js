/*
    Rutas de Ventas
    host + /api/ventas
*/

const { Router } = require('express');
const { validarVendedorJWT } = require('../middlewares/validar-vendedor-jwt');
const { checkUrl, checkCliente, buscarClientes, crearVenta, enviarVenta } = require('../controllers/ventas');

const router = Router();

router.get('/check-url', checkUrl);
router.get('/check-cliente', validarVendedorJWT, checkCliente);
router.get('/clientes', validarVendedorJWT, buscarClientes);
router.post('/', validarVendedorJWT, crearVenta);
// Venta "para enviar después": llenar cliente y evento, y mandarle el acceso.
router.post('/:venta_id/enviar', validarVendedorJWT, enviarVenta);

module.exports = router;
