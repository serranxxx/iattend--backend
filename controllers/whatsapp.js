const express = require('express');
const axios = require('axios');
const supabase = require('../config/supabase');
const { processBatch } = require('../services/whatsappBulkWorker');
const { cobrarWhatsapp, devolverWhatsapp, telefonoDelInvitado, esReintentoGratis, responderSinCreditos, SinCreditosError } = require('../helpers/creditosWhatsapp');
const { conPlantillaUtility } = require('../helpers/plantillaUtility');

// Envío individual (invitación o recordatorio): teléfono de la base, cobra 1
// crédito antes de mandar y lo devuelve si Meta rechaza el envío. Con
// `reintentoGratis` (solo la invitación) no cobra si el último envío a ese
// invitado falló. Devuelve { telefono, nombre, cobrado } o responde el error y
// devuelve null.
const prepararEnvioIndividual = async (res, { invitationId, sideEventId, guestId, payload, reintentoGratis = false }) => {
  const invitado = await telefonoDelInvitado({ invitationId, sideEventId, guestId });
  if (!invitado) {
    res.status(400).json({ ok: false, msg: 'El invitado no es de este evento o no tiene teléfono', data: null });
    return null;
  }
  payload.to = invitado.telefono;
  if (reintentoGratis && await esReintentoGratis({ invitationId, sideEventId, guestId })) {
    return { ...invitado, cobrado: 0 };
  }
  try {
    await cobrarWhatsapp({ invitationId, sideEventId, cantidad: 1 });
  } catch (error) {
    if (error instanceof SinCreditosError) responderSinCreditos(res);
    else res.status(500).json({ ok: false, msg: error.message, data: null });
    return null;
  }
  return { ...invitado, cobrado: 1 };
};


const sendWhatsappTemplate = async (req, res = express.response) => {
  try {

    const {
      invitationId,
      guestId,
      guestName,
      guestPhone,
      // side events: id del side event. Un Pop no tiene invitación
      // y llega solo con sideEventId (migración 2026-10-10f_whatsapp_flash.sql).
      sideEventId,
      ...payload
    } = req.body;

    // validación mínima para evitar mandar basura
    if (!payload?.to || !payload?.template?.name || !payload?.template?.language?.code) {
      return res.status(400).json({
        ok: false,
        msg: 'Invalid payload. Required: to, template.name, template.language.code',
        data: null
      });
    }

    if ((!invitationId && !sideEventId) || !guestId) {
      return res.status(400).json({
        ok: false,
        msg: 'Missing required fields: invitationId (or sideEventId), guestId',
        data: null
      });
    }


    const invitado = await prepararEnvioIndividual(res, { invitationId, sideEventId, guestId, payload, reintentoGratis: true });
    if (!invitado) return;
    const telefono = invitado.telefono;

    const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
    const token = process.env.WA_ACCESS_TOKEN;

    const url = `https://graph.facebook.com/v22.0/${phoneNumberId}/messages`;

    let data;
    try {
      ({ data } = await axios.post(url, conPlantillaUtility(payload, telefono), {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        }
      }));
    } catch (error) {
      // No salió: se devuelve el crédito.
      await devolverWhatsapp({ invitationId, sideEventId, cantidad: invitado.cobrado });
      throw error;
    }

    const metaMessageId = data?.messages?.[0]?.id || null;

    const { data: dispatch, error: dispatchError } = await supabase
      .from('invitation_message_dispatches')
      .insert({
        invitation_id: invitationId || null,
        side_event_id: sideEventId ?? null,
        guest_id: guestId,
        guest_name: guestName || null,
        guest_phone: telefono,
        meta_message_id: metaMessageId,
        status: 'processing',
        raw_send_response: data
      })
      .select()
      .single();

    if (dispatchError) {
      console.error('Error saving dispatch in Supabase:', dispatchError);

      return res.status(500).json({
        ok: false,
        msg: 'WhatsApp message sent but failed to save dispatch in Supabase',
        error: dispatchError.message,
        data
      });
    }

    return res.status(200).json({
      ok: true,
      msg: 'WhatsApp template sent',
      data,
      dispatch
    });

  } catch (error) {
    console.error('Error sending WhatsApp template:', error?.response?.data || error.message);

    return res.status(500).json({
      ok: false,
      msg: 'Error sending WhatsApp template',
      error: error?.response?.data || error.message
    });
  }
};

// Recordatorio manual (template `reminder`) — flujo separado del envío inicial
// a propósito: registra en invitation_reminder_dispatches (tabla propia, para
// que get_failed_dispatches no confunda un recordatorio fallido con una
// invitación inicial fallida) y actualiza el contador cacheado en guests.
// El crédito lo cobra el backend antes de mandar (prepararEnvioIndividual) y
// lo devuelve si Meta rechaza el envío; el front ya no toca los créditos.
const sendWhatsappReminder = async (req, res = express.response) => {
  try {

    const {
      invitationId,
      guestId,
      guestName,
      guestPhone,
      // side events: cuando viene sideEventId, guestId es el id de
      // side_events_guests (mismo patrón de ids mixto que usa
      // invitation_message_dispatches con los envíos de side events) y los
      // contadores se escriben en side_events_guests, no en guests.
      sideEventId,
      ...payload
    } = req.body;

    if (!payload?.to || !payload?.template?.name || !payload?.template?.language?.code) {
      return res.status(400).json({
        ok: false,
        msg: 'Invalid payload. Required: to, template.name, template.language.code',
        data: null
      });
    }

    if ((!invitationId && !sideEventId) || !guestId) {
      return res.status(400).json({
        ok: false,
        msg: 'Missing required fields: invitationId (or sideEventId), guestId',
        data: null
      });
    }

    const invitado = await prepararEnvioIndividual(res, { invitationId, sideEventId, guestId, payload });
    if (!invitado) return;
    const telefono = invitado.telefono;

    const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
    const token = process.env.WA_ACCESS_TOKEN;

    const url = `https://graph.facebook.com/v22.0/${phoneNumberId}/messages`;

    let data;
    try {
      ({ data } = await axios.post(url, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        }
      }));
    } catch (error) {
      // No salió: se devuelve el crédito.
      await devolverWhatsapp({ invitationId, sideEventId, cantidad: invitado.cobrado });
      throw error;
    }

    const metaMessageId = data?.messages?.[0]?.id || null;

    const counterTable = sideEventId ? 'side_events_guests' : 'guests';

    // reminder_count puede ser NULL en registros viejos → tratar como 0
    const { data: guestRow, error: guestReadError } = await supabase
      .from(counterTable)
      .select('reminder_count')
      .eq('id', guestId)
      .maybeSingle();

    if (guestReadError) console.error('Error reading guest reminder_count:', guestReadError);

    const reminderNumber = (guestRow?.reminder_count ?? 0) + 1;

    const { data: dispatch, error: dispatchError } = await supabase
      .from('invitation_reminder_dispatches')
      .insert({
        invitation_id: invitationId || null,
        guest_id: guestId,
        side_event_id: sideEventId ?? null,
        guest_name: guestName || null,
        guest_phone: telefono,
        meta_message_id: metaMessageId,
        template_name: payload.template.name,
        reminder_number: reminderNumber,
        trigger_source: 'manual',
        credit_charged: true,
        status: 'processing',
        raw_send_response: data
      })
      .select()
      .single();

    if (dispatchError) {
      console.error('Error saving reminder dispatch in Supabase:', dispatchError);

      return res.status(500).json({
        ok: false,
        msg: 'WhatsApp reminder sent but failed to save dispatch in Supabase',
        error: dispatchError.message,
        data
      });
    }

    // Contador solo en el principal (destinatario real) — nunca en acompañantes
    const { error: counterError } = await supabase
      .from(counterTable)
      .update({
        reminder_count: reminderNumber,
        last_reminder_at: new Date().toISOString()
      })
      .eq('id', guestId);

    if (counterError) console.error('Error updating guest reminder counter:', counterError);

    return res.status(200).json({
      ok: true,
      msg: 'WhatsApp reminder sent',
      data,
      dispatch
    });

  } catch (error) {
    console.error('Error sending WhatsApp reminder:', error?.response?.data || error.message);

    return res.status(500).json({
      ok: false,
      msg: 'Error sending WhatsApp reminder',
      error: error?.response?.data || error.message
    });
  }
};

// Envío masivo: crea el lote + items en Supabase y responde 202 de inmediato
// (sin timeouts por diseño). El worker procesa la cola en segundo plano.
// Los N créditos se cobran aquí, antes de aceptar el lote (402 NO_CREDITS si
// no alcanzan); el worker devuelve los fallidos al cerrarlo. El teléfono de
// cada invitado sale de la base, no del cliente.
const createWhatsappBulk = async (req, res = express.response) => {
  try {
    // sideEventId opcional: lote de un side event — los guestId de los items
    // son ids de side_events_guests y el worker marca en esa tabla. Un Evento
    // Pop manda solo sideEventId (sin invitación).
    const { invitationId, sideEventId, items } = req.body;

    if ((!invitationId && !sideEventId) || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        ok: false,
        msg: 'Missing required fields: invitationId (or sideEventId), items[]',
        data: null
      });
    }

    if (items.length > 500) {
      return res.status(400).json({
        ok: false,
        msg: 'Batch too large (max 500 items)',
        data: null
      });
    }

    const invalid = items.find((i) => !i?.guestId || !i?.payload?.template?.name);
    if (invalid) {
      return res.status(400).json({
        ok: false,
        msg: 'Every item requires guestId and a valid payload (template.name)',
        data: null
      });
    }

    // Teléfonos de la base: solo invitados de este evento, con número.
    const ids = [...new Set(items.map((i) => Number(i.guestId)))];
    const { data: invitados, error: invitadosError } = sideEventId
      ? await supabase.from('side_events_guests').select('id, phone_number').eq('side_events_id', sideEventId).in('id', ids)
      : await supabase.from('guests').select('id, phone_number').eq('invitation_id', invitationId).in('id', ids);
    if (invitadosError) {
      return res.status(500).json({ ok: false, msg: 'Error reading guests', error: invitadosError.message });
    }
    const telefonos = new Map((invitados || [])
      .map((g) => [Number(g.id), String(g.phone_number ?? '').replace(/[^\d]/g, '')])
      .filter(([, tel]) => tel));
    const vistos = new Set();
    const aceptados = items.filter((i) => {
      const id = Number(i.guestId);
      if (!telefonos.has(id) || vistos.has(id)) return false;
      vistos.add(id);
      return true;
    });
    if (!aceptados.length) {
      return res.status(400).json({ ok: false, msg: 'Ninguno de los invitados es de este evento con teléfono', data: null });
    }

    try {
      await cobrarWhatsapp({ invitationId, sideEventId, cantidad: aceptados.length });
    } catch (error) {
      if (error instanceof SinCreditosError) return responderSinCreditos(res);
      throw error;
    }

    const { data: batch, error: batchError } = await supabase
      .from('invitation_send_batches')
      .insert({
        invitation_id: invitationId || null,
        side_event_id: sideEventId ?? null,
        total: aceptados.length,
        status: 'processing',
        credits_reserved: aceptados.length
      })
      .select()
      .single();

    if (batchError) {
      console.error('Error creating send batch:', batchError);
      await devolverWhatsapp({ invitationId, sideEventId, cantidad: aceptados.length });
      return res.status(500).json({ ok: false, msg: 'Error creating send batch', error: batchError.message });
    }

    const { error: itemsError } = await supabase
      .from('invitation_send_batch_items')
      .insert(aceptados.map((i) => {
        const telefono = telefonos.get(Number(i.guestId));
        return {
          batch_id: batch.id,
          invitation_id: invitationId || null,
          side_event_id: sideEventId ?? null,
          guest_id: i.guestId,
          guest_name: i.guestName || null,
          guest_phone: telefono,
          payload: conPlantillaUtility({ ...i.payload, to: telefono }, telefono),
          status: 'queued'
        };
      }));

    if (itemsError) {
      console.error('Error creating batch items:', itemsError);
      // sin items no hay nada que procesar — cerrar el lote como fallido
      await supabase.from('invitation_send_batches')
        .update({ status: 'completed', completed_at: new Date().toISOString() })
        .eq('id', batch.id);
      await devolverWhatsapp({ invitationId, sideEventId, cantidad: aceptados.length });
      return res.status(500).json({ ok: false, msg: 'Error creating batch items', error: itemsError.message });
    }

    // fire-and-forget: el request no espera a que termine el lote
    processBatch(batch.id).catch((e) => console.error('[bulk] processBatch error:', e.message));

    return res.status(202).json({
      ok: true,
      msg: 'Batch accepted',
      data: { batchId: batch.id, total: aceptados.length, skipped: items.length - aceptados.length }
    });

  } catch (error) {
    console.error('Error creating bulk send:', error.message);
    return res.status(500).json({ ok: false, msg: 'Error creating bulk send', error: error.message });
  }
};

// Bloque Graph API reutilizable (webhook de prospectos IG lo usa directo, sin pasar por el dispatch de abajo)
const sendWhatsappFreeTextMessage = async (to, text) => {
  const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
  const token = process.env.WA_ACCESS_TOKEN;

  const normalizedPhone = to.startsWith('521') && to.length === 13
    ? to.replace('521', '52')
    : to;

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normalizedPhone,
    type: 'text',
    text: {
      preview_url: false,
      body: text,
    },
  };

  const { data } = await axios.post(
    `https://graph.facebook.com/v22.0/${phoneNumberId}/messages`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  );

  return { data, normalizedPhone };
};

const sendWhatsappFreeText = async (req, res) => {
  try {
     const { to, text, invitation_id } = req.body;
    // Un Pop no tiene invitación: la respuesta queda ligada a su side event
    // (migración 2026-11-12d_whatsapp_freetext_pop.sql).
    const sideEventId = invitation_id ? null : (req.body.sideEventId ?? null);

    if (!to || !text || (!invitation_id && !sideEventId))  {
      return res.status(400).json({
        ok: false,
        msg: 'Missing required fields: to, text',
      });
    }

    const { data, normalizedPhone } = await sendWhatsappFreeTextMessage(to, text);

    const metaMessageId = data?.messages?.[0]?.id || null;

    const { data: dispatch, error: dispatchError } = await supabase
      .from('whatsapp_freetext_dispatches')
      .insert({
        meta_message_id: metaMessageId,
        to_phone: normalizedPhone,
        message_body: text,
        status: 'processing',
        invitation_id: invitation_id || null,
        ...(sideEventId && { side_event_id: sideEventId }),
        raw_send_response: data,
      })
      .select()
      .single();

    if (dispatchError) {
      console.error('Error saving freetext dispatch:', dispatchError);
      return res.status(500).json({
        ok: false,
        msg: 'WhatsApp message sent but failed to save in Supabase',
        error: dispatchError.message,
        data,
      });
    }

    return res.status(200).json({
      ok: true,
      msg: 'WhatsApp free text sent',
      data,
      dispatch,
    });

  } catch (error) {
    console.error('Error sending WhatsApp free text:', error?.response?.data || error.message);
    return res.status(500).json({
      ok: false,
      msg: 'Error sending WhatsApp free text',
      error: error?.response?.data || error.message,
    });
  }
};

module.exports = { sendWhatsappTemplate, sendWhatsappReminder, createWhatsappBulk, sendWhatsappFreeText, sendWhatsappFreeTextMessage };
