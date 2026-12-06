/*
    Búsqueda de canciones de Spotify — host + /api/spotify

    El secreto de la app de Spotify vive solo aquí (SPOTIFY_CLIENT_ID /
    SPOTIFY_CLIENT_SECRET): antes iba en el bundle de iattend-vite
    (helpers/services/spotify.js). El navegador pide GET /search?q=&limit= y
    recibe los tracks tal como los da Spotify ({ items }).

    Sin sesión: la usa también /crear-pop. Por eso lleva un límite por IP.
*/

const { Router } = require('express');
const axios = require('axios');
const { crearLimite, ipDe } = require('../helpers/limiteMemoria');

const router = Router();

// Token de client credentials (dura 1 h); se renueva un minuto antes.
let token = null;
async function tokenDeSpotify() {
    if (token && Date.now() < token.vence) return token.valor;
    const id = process.env.SPOTIFY_CLIENT_ID?.trim();
    const secreto = process.env.SPOTIFY_CLIENT_SECRET?.trim();
    if (!id || !secreto) throw new Error('Faltan SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET');

    const { data } = await axios.post(
        'https://accounts.spotify.com/api/token',
        new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
        {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Authorization: `Basic ${Buffer.from(`${id}:${secreto}`).toString('base64')}`,
            },
            timeout: 8000,
        }
    );
    token = { valor: data.access_token, vence: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000 };
    return token.valor;
}

// 60 búsquedas por minuto por IP (helpers/limiteMemoria.js).
const dentroDelLimite = crearLimite({ max: 60, ventanaMs: 60 * 1000 });

router.get('/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 5, 1), 20);
    if (!q) return res.json({ items: [] });

    if (!dentroDelLimite(ipDe(req))) {
        return res.status(429).json({ ok: false, msg: 'Demasiadas búsquedas, intenta en un momento' });
    }

    try {
        const { data } = await axios.get('https://api.spotify.com/v1/search', {
            params: { q, type: 'track', limit },
            headers: { Authorization: `Bearer ${await tokenDeSpotify()}` },
            timeout: 8000,
        });
        return res.json({ items: data?.tracks?.items ?? [] });
    } catch (error) {
        // Token vencido antes de tiempo: se pide otro en la próxima búsqueda.
        if (error.response?.status === 401) token = null;
        console.error('Error buscando en Spotify:', error.response?.status || '', error.message);
        return res.status(502).json({ ok: false, msg: 'No se pudo buscar en Spotify' });
    }
});

module.exports = router;
