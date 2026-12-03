/*
  POST /api/ai/pdf-info — Lia lee la invitación en PDF y saca sus datos.

  Una invitación en PDF es una imagen: lo que dice (itinerario, familia,
  vestimenta, regalos, hospedaje, avisos…) Lia no lo sabe. Al subir el PDF
  (y desde el botón "Llenar con Lia desde mi PDF" de vite → Información del
  evento) el editor manda el texto que pudo leer del PDF (pdf.js) y las URLs
  de sus primeras páginas, y aquí Lia lo convierte en datos. El editor solo
  llena lo que está vacío (iattend-vite Pdf/reglasInfoEventoPdf.js →
  aplicarDatosDelPdf); nada se guarda desde aquí.

  Body: { invitation_id, texto?, paginas?: [url] }. Sesión del organizador
  (validarAccesoInvitacion). No gasta créditos de Lia (es parte de subir el
  PDF), pero el costo se registra en ai_agent_logs (`pdf_info`).
*/
const express = require('express')
const router = express.Router()
const supabase = require('../config/supabase')
const { anthropic, AI_MODELS, calculateCost, tokensDeEntradaAnthropic } = require('../config/ai.config')
const { validarAccesoInvitacion } = require('../middlewares/validar-acceso-invitacion')

const ZONAS = ['America/Mexico_City', 'America/Mazatlan', 'America/Hermosillo', 'America/Tijuana', 'America/Cancun']
const MAX_TEXTO = 15000
const MAX_PAGINAS = 6
const texto = { type: 'string' }

const HERRAMIENTA = {
  name: 'datos_del_evento',
  description: 'Entrega los datos del evento que aparecen en la invitación. Deja vacío ("" o []) lo que no aparezca.',
  input_schema: {
    type: 'object',
    properties: {
      titulo: { type: 'string', description: 'Nombre del evento como lo dice la invitación, ej. "Irasema & David".' },
      fecha: { type: 'string', description: 'Fecha del evento en formato YYYY-MM-DD, o "".' },
      zona: { type: 'string', enum: [...ZONAS, ''], description: 'Zona horaria según la ciudad / estado del evento: Mazatlán, Sinaloa, Nayarit (menos Bahía de Banderas / Nuevo Vallarta), Los Cabos, La Paz = America/Mazatlan; Sonora = America/Hermosillo; Baja California (Tijuana, Ensenada, Valle de Guadalupe) = America/Tijuana; Quintana Roo (Cancún, Tulum, Playa del Carmen) = America/Cancun; el resto de México = America/Mexico_City. "" si no se sabe la ciudad.' },
      saludo: { type: 'object', properties: { titulo: texto, texto }, description: 'Frase de bienvenida, ej. "¡Nos casamos!" y el párrafo que invita.' },
      momentos: {
        type: 'array',
        description: 'Itinerario en orden: ceremonia, recepción, fiesta…',
        items: {
          type: 'object',
          properties: {
            nombre: { type: 'string', description: 'Ej. Ceremonia religiosa' },
            hora: { type: 'string', description: 'Formato "h:mm am" / "h:mm pm", ej. "12:00 pm".' },
            lugar: { type: 'string', description: 'Nombre del lugar, ej. "Catedral Basílica de la Inmaculada Concepción".' },
            direccion: { type: 'string', description: 'Dirección si viene escrita; si solo viene el nombre del lugar, "".' },
          },
          required: ['nombre'],
        },
      },
      familia: {
        type: 'object',
        properties: {
          titulo: texto,
          personas: { type: 'array', items: { type: 'object', properties: { rol: texto, nombres: texto } } },
        },
        description: 'Padres, padrinos… con su rol, ej. rol "Padres de la novia", nombres "Juan Manuel Kuroda y María Irasema Zamora".',
      },
      vestimenta: { type: 'string', description: 'Código de vestimenta completo, ej. "Formal. Mujeres: vestido largo. Hombres: traje con corbata."' },
      regalos: {
        type: 'object',
        properties: {
          mensaje: texto,
          opciones: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tipo: { type: 'string', enum: ['tienda', 'banco'] },
                tienda: texto, link: texto, banco: texto, titular: texto, cuenta: texto,
              },
            },
          },
        },
      },
      hospedaje: { type: 'array', items: { type: 'object', properties: { nombre: texto, link: texto, detalle: texto } }, description: 'Hoteles sugeridos con su dirección o código en "detalle".' },
      avisos: { type: 'array', items: texto, description: 'Indicaciones para los invitados: no niños, lugares reservados, fecha para confirmar, etc. Una por elemento.' },
      frase: { type: 'string', description: 'Frase o cita (con su autor si viene).' },
    },
    required: ['titulo', 'momentos'],
  },
}

const limpio = (v, max = 400) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

router.post('/', validarAccesoInvitacion, async (req, res) => {
  const { invitation_id } = req.body
  const textoPdf = typeof req.body.texto === 'string' ? req.body.texto.slice(0, MAX_TEXTO) : ''
  const paginas = (Array.isArray(req.body.paginas) ? req.body.paginas : [])
    .filter((u) => typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u))
    .slice(0, MAX_PAGINAS)
  if (!textoPdf.trim() && !paginas.length) {
    return res.status(400).json({ success: false, error: 'Falta el texto o las páginas del PDF' })
  }

  try {
    const contenido = [
      ...paginas.map((url) => ({ type: 'image', source: { type: 'url', url } })),
      {
        type: 'text',
        text: [
          paginas.length ? `Arriba van las primeras ${paginas.length} páginas de la invitación como imagen.` : null,
          textoPdf.trim() ? `Texto que se pudo leer del PDF (puede venir desordenado o incompleto):\n"""\n${textoPdf}\n"""` : 'El PDF no trae texto seleccionable: lee las imágenes.',
          'Saca los datos del evento con la herramienta "datos_del_evento".',
        ].filter(Boolean).join('\n\n'),
      },
    ]

    const response = await anthropic.messages.create({
      model: AI_MODELS.SONNET,
      max_tokens: 2500,
      system: `Eres Lia, de I attend (invitaciones digitales en México). Lees una invitación ya diseñada (PDF) y sacas sus datos tal como vienen escritos.
REGLAS:
- Copia nombres, horarios, lugares y textos tal cual; corrige solo espacios o saltos de línea rotos.
- No inventes nada: lo que no aparezca va vacío.
- Horas en formato "h:mm am" / "h:mm pm" (ej. "12:00 pm", "8:30 pm").
- Fecha en YYYY-MM-DD; si la invitación no dice el año, usa el siguiente año en que caiga esa fecha.
- Los nombres de los novios / festejados van en "titulo", no en "familia".`,
      messages: [{ role: 'user', content: contenido }],
      tools: [HERRAMIENTA],
      tool_choice: { type: 'tool', name: HERRAMIENTA.name },
    })

    const uso = response.usage || {}
    const tokensIn = tokensDeEntradaAnthropic(uso)
    const tokensOut = uso.output_tokens || 0
    const crudo = response.content.find((b) => b.type === 'tool_use')?.input || {}
    await supabase.rpc('log_ai_interaction', {
      p_invitation_id: invitation_id,
      p_model: AI_MODELS.SONNET,
      p_tokens_in: tokensIn,
      p_tokens_out: tokensOut,
      p_cost_usd: calculateCost(AI_MODELS.SONNET, tokensIn, tokensOut),
      p_tool_called: 'pdf_info',
      p_success: true,
    })

    // Solo lo que esperamos, recortado.
    const datos = {
      titulo: limpio(crudo.titulo, 80),
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(crudo.fecha || '') ? crudo.fecha : '',
      zona: ZONAS.includes(crudo.zona) ? crudo.zona : '',
      saludo: { titulo: limpio(crudo.saludo?.titulo, 80), texto: limpio(crudo.saludo?.texto, 600) },
      momentos: (crudo.momentos || []).slice(0, 12).map((m) => ({
        nombre: limpio(m?.nombre, 60), hora: limpio(m?.hora, 20), lugar: limpio(m?.lugar, 120), direccion: limpio(m?.direccion, 200),
      })).filter((m) => m.nombre || m.hora),
      familia: {
        titulo: limpio(crudo.familia?.titulo, 60),
        personas: (crudo.familia?.personas || []).slice(0, 20).map((p) => ({ rol: limpio(p?.rol, 60), nombres: limpio(p?.nombres, 160) })).filter((p) => p.rol || p.nombres),
      },
      vestimenta: limpio(crudo.vestimenta, 600),
      regalos: {
        mensaje: limpio(crudo.regalos?.mensaje, 400),
        opciones: (crudo.regalos?.opciones || []).slice(0, 10).map((o) => ({
          tipo: o?.tipo === 'banco' ? 'banco' : 'tienda',
          tienda: limpio(o?.tienda, 60), link: limpio(o?.link, 300), banco: limpio(o?.banco, 60), titular: limpio(o?.titular, 80), cuenta: limpio(o?.cuenta, 40),
        })).filter((o) => o.tienda || o.banco || o.cuenta || o.link),
      },
      hospedaje: (crudo.hospedaje || []).slice(0, 10).map((h) => ({ nombre: limpio(h?.nombre, 80), link: limpio(h?.link, 300), detalle: limpio(h?.detalle, 200) })).filter((h) => h.nombre),
      avisos: (crudo.avisos || []).map((a) => limpio(a, 400)).filter(Boolean).slice(0, 10),
      frase: limpio(crudo.frase, 300),
    }
    return res.json({ success: true, datos })
  } catch (err) {
    console.error('[ai/pdf-info]', err?.message)
    return res.status(500).json({ success: false, error: 'Lia no pudo leer el PDF' })
  }
})

module.exports = router
