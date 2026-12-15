/*
    Envíos masivos de WhatsApp desde Claude (fuera de la plataforma).

    Usa la misma cola que "Crear envío" de la app (POST /api/whats/bulk →
    invitation_send_batches / _items → services/whatsappBulkWorker.js): cobra
    los créditos de la invitación, manda la plantilla, guarda cada envío en
    invitation_message_dispatches, pasa al titular y a sus acompañantes a
    "esperando" y devuelve los créditos de los que fallan. La entrega real
    (enviado / entregado / leído / fallido) la escribe el webhook de WhatsApp
    en invitation_message_dispatches, y de ahí sale el reporte.

    Comandos (desde la carpeta del backend, con el .env de producción):

      node scripts/envioMasivo.js plantillas [--waba <id>]
      node scripts/envioMasivo.js preparar --invitacion <uuid> [opciones]
      node scripts/envioMasivo.js enviar   --invitacion <uuid> [opciones] --confirmar
      node scripts/envioMasivo.js reporte  --lote <uuid>[,<uuid>…]
      node scripts/envioMasivo.js prueba   --invitacion <uuid> --telefono 52614…[,52656…]
      node scripts/envioMasivo.js estatus  --telefono 52614…[,…] [--invitacion <uuid>]

    prueba: manda la plantilla a esos números sin cobrar créditos ni cambiar
    el estado de nadie, pero deja registro para seguir la entrega. Si el número
    es de un invitado del evento, va con su propio link y queda en
    invitation_message_dispatches (guest_id es obligatorio ahí); si no, va con
    el link del primer invitado y queda en whatsapp_freetext_dispatches (sale
    en el chat de Admin como mensaje enviado). El webhook actualiza las dos.

    Opciones de preparar / enviar:
      --plantilla invitation_retry   (la única de invitación que usa la app hoy)
      --idioma es|en|…               idioma con el que abre el link (?lang=)
      --solo-mx                      solo números +52, como el botón de la app
      --solo-extranjeros             solo números que no son +52
      --con-fecha                    "Título - fecha" como la app (por defecto, solo el título)
      --invitados 12,34              solo esos titulares (ids de guests)

    Sin --confirmar, "enviar" se comporta como "preparar": no manda nada.
    Los reportes se guardan fuera del repo (ENVIOS_DIR o
    ~/Documents/iattend/envios-masivos) para no reiniciar nodemon.
*/

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const supabase = require('../config/supabase');
const { createWhatsappBulk } = require('../controllers/whatsapp');

const GRAPH = 'https://graph.facebook.com/v22.0';
const MAX_LOTE = 500; // tope de POST /api/whats/bulk
// invitation_retry (utility): {{1}} = título. invitation_v2 (marketing):
// {{1}} = título y {{2}} = nombre del invitado. Mismo encabezado y botón.
const PLANTILLAS_DE_INVITACION = ['invitation_retry', 'invitation_v2'];
const DIR = process.env.ENVIOS_DIR || path.join(os.homedir(), 'Documents', 'iattend', 'envios-masivos');

// ── Argumentos ──────────────────────────────────────────────────────────
const [, , comando, ...resto] = process.argv;
const args = {};
for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (!a.startsWith('--')) continue;
    const siguiente = resto[i + 1];
    if (siguiente == null || siguiente.startsWith('--')) args[a.slice(2)] = true;
    else { args[a.slice(2)] = siguiente; i++; }
}

const salir = (msg) => { console.error(`\n✖ ${msg}\n`); process.exit(1); };

// ── Lo mismo que arma GuestsPage.jsx (iattend-vite) ─────────────────────
const MESES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fechaAbsoluta = (iso) => {
    const d = new Date(iso);
    return `${d.getUTCDate()} ${MESES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
// {{1}} de invitation_retry, sin saltos de línea. Por pedido de Alberto
// (2026-12-14) aquí va solo el título; con --con-fecha queda "Título - fecha"
// como en la app.
const textoPlantilla = (data) => {
    const titulo = String(data?.cover?.title?.text?.value ?? '').trim();
    const fecha = args['con-fecha'] && data?.cover?.date?.value ? fechaAbsoluta(data.cover.date.value) : '';
    return [titulo, fecha].filter(Boolean).join(' - ').replace(/[\n\r\t]+/g, ' ').replace(/ {2,}/g, ' ');
};
const esVideo = (u) => typeof u === 'string' && /\/video\/|\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(u);
const esWebp = (u) => typeof u === 'string' && /\.webp(\?|#|$)/i.test(u);
const huella = (t) => crypto.createHash('sha1').update(t).digest('hex').slice(0, 16);
const urlPublica = (ruta) => `${process.env.SUPABASE_URL}/storage/v1/object/public/user_images/${ruta}`;

// Imagen del encabezado: la del link (linkImage, 1ª página del PDF o
// url_image) o la primera de la portada. Si es video o WebP, la app ya subió
// su JPG a user_images/<id>/link/ al abrir Invitados; aquí solo se busca.
const imagenEncabezado = async (inv) => {
    const data = inv.data || {};
    let fuente = null;
    if (typeof data.linkImage === 'string' && data.linkImage.trim()) fuente = data.linkImage.trim();
    else if (data.formato === 'pdf' && data.pdf?.pages?.[0]?.url) fuente = data.pdf.pages[0].url;
    else if (inv.url_image) fuente = inv.url_image;
    else {
        const prod = data.cover?.image?.prod;
        fuente = (Array.isArray(prod) ? prod.find(Boolean) : prod) || null;
    }
    if (!fuente) return { url: null, problema: 'La invitación no tiene imagen de portada ni imagen del link' };
    if (!esVideo(fuente) && !esWebp(fuente)) return { url: fuente, fuente };
    const ruta = `${inv.id}/link/${esVideo(fuente) ? 'primer-cuadro' : 'jpg'}-${huella(fuente)}.jpg`;
    const url = urlPublica(ruta);
    const existe = await axios.head(url).then(() => true).catch(() => false);
    if (!existe) return { url: null, fuente, problema: 'La portada es video o WebP y todavía no existe su JPG: abre una vez Invitados de este evento en la app para que se genere' };
    return { url, fuente };
};

// El nombre va codificado (dinorah&humberto → dinorah%26humberto): iattend.events
// lo decodifica igual, y un "&" suelto en la ruta puede confundir al navegador
// de WhatsApp. La app todavía lo manda sin codificar.
const payloadInvitacion = (inv, invitado, imagen, idioma, plantilla = args.plantilla || 'invitation_retry') => ({
    messaging_product: 'whatsapp',
    to: String(invitado.phone_number).replace(/^\+/, ''),
    type: 'template',
    template: {
        name: plantilla,
        language: { code: 'es_MX' },
        components: [
            { type: 'header', parameters: [{ type: 'image', image: { link: imagen } }] },
            {
                type: 'body',
                parameters: [
                    { type: 'text', text: textoPlantilla(inv.data) },
                    ...(plantilla === 'invitation_v2' ? [{ type: 'text', text: String(invitado.name || '').trim() }] : []),
                ],
            },
            {
                type: 'button', sub_type: 'url', index: '0',
                parameters: [{ type: 'text', text: `${inv.data?.generals?.event?.label}/${encodeURIComponent(inv.name)}?password=${invitado.password}${idioma && idioma !== 'es' ? `&lang=${idioma}` : ''}` }],
            },
        ],
    },
});

const lada = (tel) => {
    const t = String(tel || '');
    if (t.startsWith('+52')) return '+52';
    if (t.startsWith('+1')) return '+1';
    // Ladas de 3 dígitos: las que empiezan con 2 (salvo 20 y 27) y los
    // bloques 35x-38x, 42x, 50x, 59x, 67x-69x, 85x, 87x, 88x, 96x-99x.
    const d = t.replace(/\D/g, '');
    if (!t.startsWith('+') || d.length < 3) return 'sin lada';
    const tres = /^(2[1-689]|3[5-8]|42|50|59|6[7-9]|8[578]|9[6-9])/.test(d);
    return `+${d.slice(0, tres ? 3 : 2)}`;
};

const guardar = (nombre, contenido) => {
    fs.mkdirSync(DIR, { recursive: true });
    const archivo = path.join(DIR, nombre);
    fs.writeFileSync(archivo, typeof contenido === 'string' ? contenido : JSON.stringify(contenido, null, 2));
    return archivo;
};
const sello = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const csv = (filas) => filas.map((f) => f.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');

// ── Plantillas ──────────────────────────────────────────────────────────
async function plantillas() {
    const waba = args.waba || process.env.WA_WABA_ID;
    if (waba) {
        const { data } = await axios.get(`${GRAPH}/${waba}/message_templates`, {
            headers: { Authorization: `Bearer ${process.env.WA_ACCESS_TOKEN}` },
            params: { limit: 200, fields: 'name,status,category,language,components' },
        });
        console.log('\nPlantillas en Meta:\n');
        for (const t of data.data) {
            const cuerpo = t.components.find((c) => c.type === 'BODY')?.text?.replace(/\s+/g, ' ').slice(0, 90) || '';
            console.log(`${t.status.padEnd(9)} ${t.category.padEnd(14)} ${t.language.padEnd(6)} ${t.name}\n          ${cuerpo}`);
        }
        return;
    }
    console.log('\nSin WA_WABA_ID (id de la cuenta de WhatsApp Business) no se puede pedir la lista a Meta.');
    console.log('Estas son las plantillas que la app ya usa:\n');
    console.log('Invitación:  invitation_retry (es_MX) · portada + "Título - fecha" + botón al link del invitado');
    const { data: recs } = await supabase.from('reminder_templates').select('meta_name, language_code, name, is_active').order('sort_order');
    for (const r of recs || []) console.log(`Recordatorio: ${r.meta_name} (${r.language_code}) · ${r.name}${r.is_active ? '' : ' [inactiva]'}`);
}

// ── Preparar (no manda nada) ────────────────────────────────────────────
async function preparar() {
    const invitationId = args.invitacion;
    if (!invitationId) salir('Falta --invitacion <uuid>');
    const plantilla = args.plantilla || 'invitation_retry';
    if (!PLANTILLAS_DE_INVITACION.includes(plantilla)) salir(`La plantilla "${plantilla}" todavía no está soportada para el envío de invitaciones (solo: ${PLANTILLAS_DE_INVITACION.join(', ')})`);

    const { data: inv, error } = await supabase
        .from('invitations')
        .select('id, name, label, phone_number, owners, credits, url_image, plan, active, data')
        .eq('id', invitationId)
        .maybeSingle();
    if (error) throw error;
    if (!inv) salir('No encontré esa invitación');

    const problemas = [];
    // Las mismas condiciones que pide la app antes de enviar (hasPendingInfo).
    if (!inv.name) problemas.push('La invitación no tiene nombre de link (invitations.name)');
    if (!inv.owners?.length) problemas.push('La invitación no tiene dueños');
    if (!inv.label) problemas.push('Falta el nombre del organizador (invitations.label)');
    if (!inv.phone_number) problemas.push('Falta el teléfono del organizador');
    if (!inv.data?.cover?.title?.text?.value?.trim()) problemas.push('La invitación no tiene título');
    if (!inv.data?.generals?.event?.label) problemas.push('Falta el tipo de evento del link (generals.event.label)');
    const imagen = await imagenEncabezado(inv);
    if (!imagen.url) problemas.push(imagen.problema);

    // Por invitar = titulares en "creado". Los acompañantes no reciben
    // mensaje: pasan a "esperando" junto con su titular.
    const { data: invitados, error: gErr } = await supabase
        .from('guests')
        .select('id, name, phone_number, password, state, companion_id')
        .eq('invitation_id', invitationId)
        .is('companion_id', null)
        .eq('state', 'creado')
        .order('id');
    if (gErr) throw gErr;

    const soloIds = args.invitados ? new Set(String(args.invitados).split(',').map(Number)) : null;
    const elegibles = [];
    const fuera = [];
    for (const g of invitados) {
        if (soloIds && !soloIds.has(g.id)) continue;
        const tel = String(g.phone_number || '').trim();
        if (!tel || tel.replace(/\D/g, '').length < 8) fuera.push({ ...g, motivo: 'sin teléfono' });
        else if (!tel.startsWith('+')) fuera.push({ ...g, motivo: 'teléfono sin lada' });
        else if (args['solo-mx'] && !tel.startsWith('+52')) fuera.push({ ...g, motivo: 'no es +52 (--solo-mx)' });
        else if (args['solo-extranjeros'] && tel.startsWith('+52')) fuera.push({ ...g, motivo: 'es +52 (--solo-extranjeros)' });
        else if (!g.password) fuera.push({ ...g, motivo: 'sin contraseña de invitado' });
        else elegibles.push(g);
    }

    // Mismo teléfono en dos titulares: solo sale el primero (si no, esa
    // persona recibe dos mensajes y se cobran dos créditos).
    const vistos = new Map();
    const unicos = [];
    for (const g of elegibles) {
        const clave = String(g.phone_number).replace(/\D/g, '');
        if (vistos.has(clave)) fuera.push({ ...g, motivo: `mismo teléfono que ${vistos.get(clave).name} (#${vistos.get(clave).id})` });
        else { vistos.set(clave, g); unicos.push(g); }
    }
    elegibles.length = 0; elegibles.push(...unicos);

    const { count: acompanantes } = await supabase
        .from('guests').select('id', { count: 'exact', head: true })
        .eq('invitation_id', invitationId).eq('state', 'creado')
        .in('companion_id', elegibles.map((g) => g.id).length ? elegibles.map((g) => g.id) : [0]);

    if (elegibles.length > (inv.credits ?? 0)) problemas.push(`Créditos insuficientes: hay ${inv.credits ?? 0} y se necesitan ${elegibles.length}`);

    const porLada = {};
    elegibles.forEach((g) => { const l = lada(g.phone_number); porLada[l] = (porLada[l] || 0) + 1; });
    const ejemplo = elegibles[0] ? payloadInvitacion(inv, elegibles[0], imagen.url, args.idioma) : null;

    const plan = {
        invitacion: { id: inv.id, titulo: inv.data?.cover?.title?.text?.value, plan: inv.plan, activa: inv.active, creditos: inv.credits },
        plantilla,
        idioma: args.idioma || 'es',
        imagen: imagen.url,
        texto: textoPlantilla(inv.data),
        link_ejemplo: ejemplo ? `https://www.iattend.events/${ejemplo.template.components[2].parameters[0].text}` : null,
        a_enviar: elegibles.length,
        acompanantes_que_pasan_a_esperando: acompanantes ?? 0,
        por_lada: porLada,
        fuera: fuera.map((g) => ({ id: g.id, nombre: g.name, telefono: g.phone_number, motivo: g.motivo })),
        problemas,
    };

    console.log(`\nInvitación: ${plan.invitacion.titulo} (${inv.id}) · plan ${inv.plan}${inv.active ? '' : ' · INACTIVA'}`);
    console.log(`Plantilla:  ${plantilla} · texto "${plan.texto}"`);
    console.log(`Imagen:     ${plan.imagen || '—'}`);
    console.log(`Link:       ${plan.link_ejemplo || '—'}`);
    console.log(`A enviar:   ${elegibles.length} titulares (${plan.acompanantes_que_pasan_a_esperando} acompañantes pasan a "esperando" con ellos)`);
    console.log(`Por lada:   ${Object.entries(porLada).map(([l, n]) => `${l} ${n}`).join(' · ') || '—'}`);
    console.log(`Créditos:   ${inv.credits ?? 0} disponibles, se usan ${elegibles.length}`);
    if (fuera.length) console.log(`Fuera:      ${fuera.length} (${[...new Set(fuera.map((f) => f.motivo))].join(', ')})`);
    if (problemas.length) console.log(`\nNo se puede enviar:\n  · ${problemas.join('\n  · ')}`);
    console.log(`\nPlan guardado en ${guardar(`plan-${inv.id}-${sello()}.json`, plan)}\n`);

    return { inv, imagen: imagen.url, elegibles, problemas, plan };
}

// ── Enviar ──────────────────────────────────────────────────────────────
// Llama al mismo controller que POST /api/whats/bulk (cobro, lote, worker).
const llamarBulk = (body) => new Promise((resolve) => {
    const res = {
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        json(b) { resolve({ status: this.statusCode, body: b }); return this; },
    };
    createWhatsappBulk({ body }, res);
});

async function esperarLote(batchId) {
    let ultimo = '';
    for (;;) {
        const { data } = await supabase.from('invitation_send_batches')
            .select('total, sent_count, failed_count, status').eq('id', batchId).maybeSingle();
        const linea = `  lote ${batchId.slice(0, 8)}: ${data.sent_count + data.failed_count}/${data.total} (${data.failed_count} fallidos)`;
        if (linea !== ultimo) { console.log(linea); ultimo = linea; }
        // El worker marca 'completed' y luego devuelve los créditos de los
        // fallidos: se le da un momento antes de seguir (o de salir).
        if (data.status === 'completed') { await new Promise((r) => setTimeout(r, 5000)); return data; }
        await new Promise((r) => setTimeout(r, 3000));
    }
}

async function enviar() {
    const { inv, imagen, elegibles, problemas } = await preparar();
    if (!args.confirmar) { console.log('Sin --confirmar no se manda nada.\n'); return; }
    if (problemas.length) salir('Corrige lo de arriba antes de enviar');
    if (!elegibles.length) salir('No hay a quién enviar');

    const lotes = [];
    for (let i = 0; i < elegibles.length; i += MAX_LOTE) {
        const items = elegibles.slice(i, i + MAX_LOTE).map((g) => ({
            guestId: g.id,
            guestName: g.name,
            payload: payloadInvitacion(inv, g, imagen, args.idioma),
        }));
        const r = await llamarBulk({ invitationId: inv.id, items });
        if (!r.body?.ok) salir(`El lote no se creó (${r.status}): ${r.body?.msg || r.body?.message || JSON.stringify(r.body)}`);
        console.log(`Lote creado: ${r.body.data.batchId} · ${r.body.data.total} envíos${r.body.data.skipped ? ` · ${r.body.data.skipped} omitidos` : ''}`);
        lotes.push(r.body.data.batchId);
        await esperarLote(r.body.data.batchId);
    }
    console.log('\nEnvío terminado. Meta tarda unos minutos en confirmar las entregas.');
    console.log(`Reporte: node scripts/envioMasivo.js reporte --lote ${lotes.join(',')}\n`);
    await reporte(lotes);
}

// ── Reporte ─────────────────────────────────────────────────────────────
const ESTADO = { read: 'leído', delivered: 'entregado', sent: 'enviado (sin confirmar entrega)', processing: 'enviado (sin confirmar entrega)', failed: 'fallido' };

async function reporte(lotesArg) {
    const lotes = lotesArg || String(args.lote || '').split(',').filter(Boolean);
    if (!lotes.length) salir('Falta --lote <uuid>');
    const filas = [];
    let invitationId = null;
    for (const batchId of lotes) {
        const { data: batch } = await supabase.from('invitation_send_batches').select('*').eq('id', batchId).maybeSingle();
        if (!batch) salir(`No encontré el lote ${batchId}`);
        invitationId = batch.invitation_id;
        const { data: items } = await supabase.from('invitation_send_batch_items')
            .select('guest_id, guest_name, guest_phone, status, error_detail').eq('batch_id', batchId);
        const { data: envios } = await supabase.from('invitation_message_dispatches')
            .select('guest_id, status, raw_webhook, created_at')
            .eq('invitation_id', batch.invitation_id)
            .gte('created_at', batch.created_at)
            .in('guest_id', items.map((i) => i.guest_id))
            .order('created_at', { ascending: true });
        const ultimo = new Map((envios || []).map((d) => [d.guest_id, d]));
        for (const it of items) {
            const d = ultimo.get(it.guest_id);
            let estado; let detalle = '';
            if (it.status === 'failed') {
                estado = 'fallido';
                try { const e = JSON.parse(it.error_detail); detalle = e.error_data?.details || e.message || it.error_detail; } catch { detalle = it.error_detail; }
            } else if (it.status !== 'sent') {
                estado = it.status === 'queued' ? 'pendiente' : 'sin terminar';
            } else {
                estado = ESTADO[d?.status] || d?.status || 'enviado (sin confirmar entrega)';
                if (d?.status === 'failed') {
                    const err = d.raw_webhook?.errors?.[0];
                    detalle = err ? `${err.code} ${err.title || ''} ${err.error_data?.details || ''}`.trim() : '';
                }
            }
            filas.push({ lote: batchId, guest_id: it.guest_id, nombre: it.guest_name, telefono: `+${it.guest_phone}`, estado, detalle });
        }
    }

    const cuenta = {};
    filas.forEach((f) => { cuenta[f.estado] = (cuenta[f.estado] || 0) + 1; });
    const llegaron = filas.filter((f) => f.estado === 'leído' || f.estado === 'entregado').length;
    console.log(`\nReporte · ${filas.length} envíos · llegaron ${llegaron}`);
    Object.entries(cuenta).forEach(([e, n]) => console.log(`  ${e}: ${n}`));
    const malos = filas.filter((f) => f.estado === 'fallido');
    if (malos.length) {
        console.log('\nNo llegaron:');
        malos.forEach((f) => console.log(`  · ${f.nombre} (${f.telefono}) ${f.detalle}`));
    }
    const base = `reporte-${invitationId}-${sello()}`;
    guardar(`${base}.json`, { lotes, resumen: cuenta, llegaron, filas });
    const archivo = guardar(`${base}.csv`, csv([['nombre', 'telefono', 'estado', 'detalle', 'guest_id', 'lote'], ...filas.map((f) => [f.nombre, f.telefono, f.estado, f.detalle, f.guest_id, f.lote])]));
    console.log(`\nGuardado en ${archivo}\n`);
}

// ── Prueba (no cobra ni cambia estados, pero deja registro) ─────────────
const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
const ultimos10 = (t) => soloDigitos(t).slice(-10);

async function prueba() {
    const telefonos = String(args.telefono || '').split(',').map(soloDigitos).filter(Boolean);
    if (!telefonos.length) salir('Falta --telefono 52614…');
    const { inv, imagen, problemas, elegibles } = await preparar();
    const graves = problemas.filter((p) => !p.startsWith('Créditos insuficientes'));
    if (graves.length) salir('Corrige lo de arriba antes de mandar la prueba');

    const { data: invitados } = await supabase.from('guests')
        .select('id, name, phone_number, password').eq('invitation_id', inv.id).not('phone_number', 'is', null);
    const porTelefono = new Map((invitados || []).filter((g) => ultimos10(g.phone_number).length === 10).map((g) => [ultimos10(g.phone_number), g]));
    const deRelleno = elegibles[0] || (invitados || []).find((g) => g.password);

    for (const tel of telefonos) {
        const to = tel.length === 10 ? `52${tel}` : tel;
        const invitado = porTelefono.get(ultimos10(to));
        const payload = payloadInvitacion(inv, { ...(invitado || deRelleno), phone_number: `+${to}` }, imagen, args.idioma);
        let data;
        try {
            ({ data } = await axios.post(`${GRAPH}/${process.env.WA_PHONE_NUMBER_ID}/messages`, payload, {
                headers: { Authorization: `Bearer ${process.env.WA_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
            }));
        } catch (e) {
            console.log(`✖ +${to}: ${JSON.stringify(e?.response?.data?.error || e.message)}`);
            continue;
        }
        const metaId = data?.messages?.[0]?.id || null;
        const { error } = invitado
            ? await supabase.from('invitation_message_dispatches').insert({
                invitation_id: inv.id, guest_id: invitado.id, guest_name: invitado.name,
                guest_phone: to, meta_message_id: metaId, status: 'processing', raw_send_response: data,
            })
            : await supabase.from('whatsapp_freetext_dispatches').insert({
                invitation_id: inv.id, to_phone: to, meta_message_id: metaId, status: 'processing', raw_send_response: data,
                message_body: `[Prueba] invitación ${payload.template.name}: ${textoPlantilla(inv.data)}`,
            });
        console.log(`✔ +${to}${invitado ? ` (${invitado.name})` : ' (no es invitado)'} · ${metaId}${error ? ` · NO se guardó el registro: ${error.message}` : ''}`);
    }
    console.log(`\nEstatus en unos minutos: node scripts/envioMasivo.js estatus --telefono ${telefonos.join(',')}\n`);
}

// ── Estatus por teléfono (envíos individuales, de lote o de prueba) ──────
async function estatus() {
    const telefonos = String(args.telefono || '').split(',').map(ultimos10).filter(Boolean);
    if (!telefonos.length) salir('Falta --telefono');
    for (const t of telefonos) {
        let q1 = supabase.from('invitation_message_dispatches')
            .select('guest_name, guest_phone, status, created_at, delivered_at, raw_webhook').like('guest_phone', `%${t}`)
            .order('created_at', { ascending: false }).limit(5);
        let q2 = supabase.from('whatsapp_freetext_dispatches')
            .select('to_phone, status, created_at, delivered_at, read_at, message_body, raw_webhook').like('to_phone', `%${t}`)
            .order('created_at', { ascending: false }).limit(5);
        if (args.invitacion) { q1 = q1.eq('invitation_id', args.invitacion); q2 = q2.eq('invitation_id', args.invitacion); }
        const [{ data: a }, { data: b }] = await Promise.all([q1, q2]);
        const filas = [
            ...(a || []).map((d) => ({ cuando: d.created_at, quien: d.guest_name, estado: d.status, err: d.raw_webhook?.errors?.[0] })),
            ...(b || []).map((d) => ({ cuando: d.created_at, quien: d.message_body?.startsWith('[Prueba]') ? 'prueba' : 'texto libre', estado: d.status, err: d.raw_webhook?.errors?.[0] })),
        ].sort((x, y) => y.cuando.localeCompare(x.cuando));
        console.log(`\n${t}:`);
        if (!filas.length) console.log('  sin registros');
        filas.forEach((f) => console.log(`  ${f.cuando.slice(0, 16)} · ${f.quien || ''} · ${ESTADO[f.estado] || f.estado}${f.err ? ` · ${f.err.code} ${f.err.title || ''}` : ''}`));
    }
    console.log('');
}

const comandos = { plantillas, preparar, enviar, reporte, prueba, estatus };
if (!comandos[comando]) {
    console.log('Uso: node scripts/envioMasivo.js <plantillas|preparar|enviar|reporte> [opciones] (ver el encabezado del archivo)');
    process.exit(comando ? 1 : 0);
}
comandos[comando]().then(() => process.exit(0)).catch((e) => salir(e?.response?.data?.error?.message || e.message));
