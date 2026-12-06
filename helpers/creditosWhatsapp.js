const supabase = require('../config/supabase');
const { sumarCreditosPop } = require('./popEvent');

// Créditos de WhatsApp: los cobra el backend (2026-12). Antes el navegador
// leía, restaba y escribía invitations.credits después del 200, así que se
// podía mandar sin saldo o saltarse el cobro.
//
// De dónde salen (igual en el cobro y en el reembolso):
//   - Pop (side event sin invitación): side_events.credits.
//   - Side event de boda: invitations.credits de esa boda.
//   - Invitación: invitations.credits.
//
// El cobro es la RPC consume_whatsapp_credits (solo service_role): resta solo
// si alcanza, en una transacción, o lanza NO_CREDITS.

class SinCreditosError extends Error {
    constructor() {
        super('No tienes créditos suficientes para enviar por WhatsApp');
        this.code = 'NO_CREDITS';
        this.status = 402;
    }
}

/**
 * Cobra `cantidad` créditos. Devuelve el saldo que queda.
 * Lanza SinCreditosError si no alcanza.
 */
async function cobrarWhatsapp({ invitationId = null, sideEventId = null, cantidad = 1 }) {
    const { data, error } = await supabase.rpc('consume_whatsapp_credits', {
        p_invitation_id: sideEventId ? null : invitationId,
        p_side_event_id: sideEventId ? Number(sideEventId) : null,
        p_amount: cantidad,
    });
    if (error) {
        if (/NO_CREDITS/.test(error.message || '')) throw new SinCreditosError();
        throw new Error(`No se pudieron cobrar los créditos: ${error.message}`);
    }
    return Number(data);
}

/**
 * Devuelve `cantidad` créditos a donde se cobraron. Nunca lanza: un reembolso
 * que falla se registra en el log (el envío ya se resolvió).
 */
async function devolverWhatsapp({ invitationId = null, sideEventId = null, cantidad }) {
    if (!(cantidad > 0)) return;
    try {
        let destino = sideEventId ? null : invitationId;
        if (sideEventId) {
            const { data: evento, error } = await supabase
                .from('side_events').select('invitation_id').eq('id', sideEventId).maybeSingle();
            if (error) throw error;
            if (!evento) throw new Error(`side event ${sideEventId} no encontrado`);
            destino = evento.invitation_id;
            if (!destino) {
                await sumarCreditosPop(sideEventId, cantidad);
                return;
            }
        }
        if (!destino) return;
        const { error } = await supabase.rpc('increment_invitation_credits', { invitation_id: destino, amount: cantidad });
        if (error) throw error;
    } catch (error) {
        console.error('[whatsapp] no se pudieron devolver créditos:', { invitationId, sideEventId, cantidad }, error.message);
    }
}

/**
 * Teléfono del invitado según la base (no el que manda el cliente), sin "+",
 * como lo espera la Cloud API. null si no es de ese evento o no tiene número.
 */
async function telefonoDelInvitado({ invitationId = null, sideEventId = null, guestId }) {
    const consulta = sideEventId
        ? supabase.from('side_events_guests').select('id, name, phone_number').eq('side_events_id', sideEventId)
        : supabase.from('guests').select('id, name, phone_number').eq('invitation_id', invitationId);
    const { data, error } = await consulta.eq('id', guestId).maybeSingle();
    if (error) throw new Error(error.message);
    const telefono = String(data?.phone_number ?? '').replace(/[^\d]/g, '');
    return telefono ? { telefono, nombre: data.name ?? null } : null;
}

/**
 * ¿Es un reintento gratis? Regla de siempre (antes la aplicaba el front con
 * `retry`): reenviar la invitación a un invitado cuyo último envío falló no
 * cobra. Se decide con la base, no con lo que diga el cliente: el último
 * registro de invitation_message_dispatches de ese invitado en ese evento
 * tiene status 'failed'.
 */
async function esReintentoGratis({ invitationId = null, sideEventId = null, guestId }) {
    let consulta = supabase
        .from('invitation_message_dispatches')
        .select('status')
        .eq('guest_id', guestId);
    consulta = sideEventId ? consulta.eq('side_event_id', sideEventId) : consulta.eq('invitation_id', invitationId);
    const { data, error } = await consulta.order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) {
        console.error('[whatsapp] no se pudo revisar el último envío:', error.message);
        return false;
    }
    return data?.status === 'failed';
}

/** Respuesta 402 uniforme para el front. */
const responderSinCreditos = (res) =>
    res.status(402).json({ ok: false, code: 'NO_CREDITS', msg: 'No tienes créditos suficientes para enviar por WhatsApp' });

module.exports = { cobrarWhatsapp, devolverWhatsapp, telefonoDelInvitado, esReintentoGratis, responderSinCreditos, SinCreditosError };
