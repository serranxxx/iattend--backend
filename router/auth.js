/*
    Rutas de Usuarios / Auth
    host + /api/auth

    Solo quedan las altas sobre Supabase. El login legacy de Mongo (login,
    new-user, edit, renew, user/info y GET /) se retiró en 2026-12.
*/

const { Router } = require('express');
const { createUser, ensureAccount } = require('../controllers/auth');


const router = Router();

router.post('/create-user', createUser);
// Alta con Google/Apple: completa perfil y evento free (idempotente)
router.post('/ensure-account', ensureAccount);

module.exports = router;
