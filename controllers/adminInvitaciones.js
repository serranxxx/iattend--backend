const { response } = require('express');
const supabase = require('../config/supabase');
const { ROLES_PLANNER } = require('../helpers/roles');

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;
const TIPOS_VALIDOS = ['reales', 'pruebas'];
// Una invitación es "de prueba" cuando su owner tiene alguno de estos roles o
// cuando está marcada con `is_test` (la invitación de prueba de un planner, que
// es cliente real). Ver migrations/2026-10-10_invitations_is_test.sql.
const ROLES_PRUEBA = ['sales', 'test', 'Administration', 'mkt'];

// Listado paginado para el catálogo de invitaciones del admin.
// No devuelve `data` completo: solo las llaves de portada, extraídas en el select.
// `tipo=reales|pruebas` separa clientes reales de invitaciones internas,
// filtrando en el servidor para que la paginación no las mezcle.
const listarInvitaciones = async (req, res = response) => {
    const parsedLimit = parseInt(req.query.limit, 10);
    const parsedOffset = parseInt(req.query.offset, 10);
    const limit = Math.min(Math.max(Number.isNaN(parsedLimit) ? DEFAULT_LIMIT : parsedLimit, 1), MAX_LIMIT);
    const offset = Math.max(Number.isNaN(parsedOffset) ? 0 : parsedOffset, 0);
    const tipo = TIPOS_VALIDOS.includes(req.query.tipo) ? req.query.tipo : null;

    try {
        let testUserIds = [];
        if (tipo) {
            const { data: perfiles, error: perfilesError } = await supabase
                .from('profiles')
                .select('user_id')
                .in('role', ROLES_PRUEBA);

            if (perfilesError) {
                return res.status(500).json({ ok: false, msg: perfilesError.message });
            }

            testUserIds = (perfiles || []).map(p => p.user_id).filter(Boolean);
        }

        let query = supabase
            .from('invitations')
            .select(
                'id, label, name, plan, active, started, created_at, ' +
                'user_id, user_email, event_date, owners, ' +
                'cover_image:data->cover->image->prod, ' +
                'cover_zoom:data->cover->image->zoom, ' +
                'cover_position:data->cover->image->position',
                { count: 'exact' }
            );

        if (tipo === 'pruebas') {
            query = testUserIds.length
                ? query.or(`is_test.eq.true,user_id.in.(${testUserIds.join(',')})`)
                : query.eq('is_test', true);
        } else if (tipo === 'reales') {
            query = query.eq('is_test', false);
            if (testUserIds.length) {
                // user_id nulo cuenta como real (NOT IN a secas lo excluiría)
                query = query.or(`user_id.is.null,user_id.not.in.(${testUserIds.join(',')})`);
            }
        }

        const { data, error, count } = await query
            .order('created_at', { ascending: false })
            .range(offset, offset + limit - 1);

        if (error) {
            return res.status(500).json({ ok: false, msg: error.message });
        }

        // Nombre del dueño desde profiles, para mostrarlo en la UI del catálogo
        const userIds = [...new Set((data || []).map(inv => inv.user_id).filter(Boolean))];
        let namesByUserId = {};

        if (userIds.length) {
            const { data: duenios, error: dueniosError } = await supabase
                .from('profiles')
                .select('user_id, full_name')
                .in('user_id', userIds);

            if (dueniosError) {
                return res.status(500).json({ ok: false, msg: dueniosError.message });
            }

            namesByUserId = (duenios || []).reduce((acc, d) => { acc[d.user_id] = d.full_name; return acc; }, {});
        }

        const invitations = (data || []).map(({ user_id, ...inv }) => ({
            ...inv,
            owner_name: namesByUserId[user_id] ?? null,
        }));

        return res.status(200).json({
            ok: true,
            total: count ?? 0,
            limit,
            offset,
            invitations,
        });

    } catch (error) {
        return res.status(500).json({ ok: false, msg: error.message || 'Internal Server Error' });
    }
}

// `data` completo de una sola invitación, para mandarlo por postMessage a /host
// al montar el iframe. Read-only: este módulo nunca escribe en `invitations`.
const obtenerInvitacionData = async (req, res = response) => {
    const { invitation_id } = req.params;

    try {
        const { data, error } = await supabase
            .from('invitations')
            .select('id, data')
            .eq('id', invitation_id)
            .single();

        if (error) {
            const status = error.code === 'PGRST116' ? 404 : 500;
            return res.status(status).json({ ok: false, msg: error.message });
        }

        return res.status(200).json({ ok: true, id: data.id, data: data.data });

    } catch (error) {
        return res.status(500).json({ ok: false, msg: error.message || 'Internal Server Error' });
    }
}

// Asigna (o quita, con planner_id null) el planner de una invitación.
// La base ya rechaza a quien no tenga funciones de planner (trigger
// invitations_check_planner); se valida aquí también para responder un 400
// claro en vez del error crudo de Postgres.
const asignarPlanner = async (req, res = response) => {
    const { invitation_id } = req.params;
    const plannerId = req.body?.planner_id || null;

    try {
        if (plannerId) {
            const { data: planner, error: plannerError } = await supabase
                .from('profiles')
                .select('user_id')
                .eq('user_id', plannerId)
                .in('role', ROLES_PLANNER)
                .maybeSingle();

            if (plannerError) {
                return res.status(500).json({ ok: false, msg: plannerError.message });
            }
            if (!planner) {
                return res.status(400).json({ ok: false, msg: 'Ese usuario no tiene rol de planner' });
            }
        }

        const { data, error } = await supabase
            .from('invitations')
            .update({ planner_id: plannerId })
            .eq('id', invitation_id)
            .select('id, planner_id')
            .maybeSingle();

        if (error) {
            return res.status(500).json({ ok: false, msg: error.message });
        }
        if (!data) {
            return res.status(404).json({ ok: false, msg: 'Invitación no encontrada' });
        }

        return res.status(200).json({ ok: true, invitation: data });
    } catch (error) {
        return res.status(500).json({ ok: false, msg: error.message || 'Internal Server Error' });
    }
};

// Editar la información de una invitación desde Admin → Eventos ("Editar
// información"). Solo toca las columnas de esta lista (nunca `data`, que va por
// publish_invitation, ni `id` / `user_id`); valida tipos y el rol del planner.
// `perfil.full_name` actualiza el nombre del dueño en `profiles`.
const PLANES = ['free', 'paperless', 'lite', 'pro'];
const ACCESOS = ['open', 'closed'];
const ETIQUETAS = ['wedding', 'xv', 'bap', 'kids', 'event', 'party'];

const CAMPOS = {
    name: 'texto',
    user_email: 'texto',
    phone_number: 'texto',
    owners: 'lista',
    tags: 'lista',
    type: ACCESOS,
    plan: PLANES,
    label: ETIQUETAS,
    payment_type: 'texto',
    credits: 'numero',
    credits_included: 'entero',
    side_events_included: 'entero',
    tickets: 'entero',
    storage_limit_mb: 'entero',
    photo_wall_included: 'bool',
    active: 'bool',
    started: 'bool',
    is_test: 'bool',
    event_date: 'fecha',
    rsvp_deadline: 'fecha',
    planner_id: 'uuid',
};

const limpiarCampo = (campo, valor) => {
    const regla = CAMPOS[campo];
    if (valor === null || valor === '') {
        if (regla === 'bool' || regla === 'lista') return { error: `${campo} no puede ir vacío` };
        return { valor: null };
    }
    if (Array.isArray(regla)) {
        return regla.includes(valor) ? { valor } : { error: `${campo} no es válido` };
    }
    switch (regla) {
        case 'texto': return { valor: String(valor).trim() || null };
        case 'lista':
            if (!Array.isArray(valor)) return { error: `${campo} debe ser una lista` };
            return { valor: valor.map(v => String(v).trim()).filter(Boolean) };
        case 'numero':
        case 'entero': {
            const n = Number(valor);
            if (!Number.isFinite(n) || n < 0) return { error: `${campo} debe ser un número positivo` };
            return { valor: regla === 'entero' ? Math.round(n) : n };
        }
        case 'bool':
            if (typeof valor !== 'boolean') return { error: `${campo} debe ser verdadero o falso` };
            return { valor };
        case 'fecha':
            if (Number.isNaN(Date.parse(valor))) return { error: `${campo} no es una fecha válida` };
            return { valor };
        case 'uuid':
            return /^[0-9a-f-]{36}$/i.test(valor) ? { valor } : { error: `${campo} no es válido` };
        default:
            return { error: `${campo} no se puede editar` };
    }
};

const editarInvitacion = async (req, res = response) => {
    const { invitation_id } = req.params;
    const body = req.body || {};
    const cambios = {};

    for (const campo of Object.keys(body)) {
        if (campo === 'perfil') continue;
        if (!(campo in CAMPOS)) {
            return res.status(400).json({ ok: false, msg: `${campo} no se puede editar` });
        }
        const { valor, error } = limpiarCampo(campo, body[campo]);
        if (error) return res.status(400).json({ ok: false, msg: error });
        cambios[campo] = valor;
    }

    try {
        if (cambios.planner_id) {
            const { data: planner, error: plannerError } = await supabase
                .from('profiles')
                .select('user_id')
                .eq('user_id', cambios.planner_id)
                .in('role', ROLES_PLANNER)
                .maybeSingle();
            if (plannerError) return res.status(500).json({ ok: false, msg: plannerError.message });
            if (!planner) return res.status(400).json({ ok: false, msg: 'Ese usuario no tiene rol de planner' });
        }

        let invitation = null;
        if (Object.keys(cambios).length) {
            const { data, error } = await supabase
                .from('invitations')
                .update(cambios)
                .eq('id', invitation_id)
                .select('*')
                .maybeSingle();
            if (error) return res.status(500).json({ ok: false, msg: error.message });
            if (!data) return res.status(404).json({ ok: false, msg: 'Invitación no encontrada' });
            invitation = data;
        } else {
            const { data, error } = await supabase
                .from('invitations')
                .select('*')
                .eq('id', invitation_id)
                .maybeSingle();
            if (error) return res.status(500).json({ ok: false, msg: error.message });
            if (!data) return res.status(404).json({ ok: false, msg: 'Invitación no encontrada' });
            invitation = data;
        }

        // Nombre del dueño de la cuenta (profiles.full_name).
        const nombre = body.perfil?.full_name;
        if (typeof nombre === 'string' && invitation.user_id) {
            const { error } = await supabase
                .from('profiles')
                .update({ full_name: nombre.trim() || null })
                .eq('user_id', invitation.user_id);
            if (error) return res.status(500).json({ ok: false, msg: error.message });
        }

        return res.status(200).json({ ok: true, invitation });
    } catch (error) {
        return res.status(500).json({ ok: false, msg: error.message || 'Internal Server Error' });
    }
};

module.exports = {
    listarInvitaciones,
    obtenerInvitacionData,
    asignarPlanner,
    editarInvitacion,
}
