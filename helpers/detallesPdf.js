const supabase = require('../config/supabase');

/*
  Datos del evento de una invitación en PDF para Lia (organizador e invitados).

  La RPC get_event_details lee los campos del diseño de I attend (itinerario,
  familia, regalos, hospedaje, avisos, frase). Una invitación en PDF no los
  usa: lo que dice su PDF lo captura el organizador en vite → riel → Gestión →
  "Información del evento" (Pdf/InfoEventoPdf.jsx) y se guarda aparte, para no
  mezclarlo con el diseño (ni con los datos de ejemplo de la plantilla):

    wallet.momentos   itinerario [{ nombre, hora, lugar, direccion, url }]
    pdfInfo.familia   { title, personas: [{ title, description }] }
    pdfInfo.regalos   [{ kind: store|bank, brand, url, bank, name, number }]
    pdfInfo.hospedaje [{ name, url, description }]
    pdfInfo.avisos    [texto]
    pdfInfo.frase     texto

  Saludo, código de vestimenta y el mensaje de la mesa de regalos siguen
  saliendo de los campos del diseño (el panel los edita ahí).
  Con `detalles` de la RPC, devuelve los mismos campos con lo del PDF.
*/
async function conDatosPdf(invitationId, detalles) {
    if (!detalles || typeof detalles !== 'object') return detalles;
    const { data: inv, error } = await supabase
        .from('invitations')
        .select('formato:data->>formato, pdfInfo:data->pdfInfo, momentos:data->wallet->momentos')
        .eq('id', invitationId)
        .maybeSingle();
    if (error || inv?.formato !== 'pdf') return detalles;

    const info = inv.pdfInfo && typeof inv.pdfInfo === 'object' ? inv.pdfInfo : {};
    const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const lista = (v) => (Array.isArray(v) ? v : []);

    return {
        ...detalles,
        itinerary: lista(inv.momentos)
            .filter((m) => texto(m?.nombre) || texto(m?.hora))
            .map((m) => ({
                name: texto(m.nombre),
                time: texto(m.hora),
                venue: texto(m.lugar),
                address: {
                    street: texto(m.direccion), number: null, neighborhood: null, city: null,
                    state: null, zip: null, country: null, url: texto(m.url),
                },
                moments: null,
            })),
        people: {
            title: texto(info.familia?.title),
            personas: lista(info.familia?.personas)
                .filter((p) => texto(p?.title) || texto(p?.description))
                .map((p) => ({ title: texto(p.title), description: texto(p.description) })),
        },
        gifts: {
            ...(detalles.gifts || {}),
            cards: lista(info.regalos).map((c) => ({
                kind: c?.kind === 'bank' ? 'bank' : 'store',
                brand: texto(c?.brand), url: texto(c?.url),
                bank: texto(c?.bank), name: texto(c?.name), number: texto(c?.number),
            })),
        },
        destinations: lista(info.hospedaje)
            .filter((h) => texto(h?.name))
            .map((h) => ({ name: texto(h.name), type: 'hotel', description: texto(h.description), url: texto(h.url) })),
        notices: lista(info.avisos).map(texto).filter(Boolean),
        quote: texto(info.frase),
    };
}

module.exports = { conDatosPdf };
