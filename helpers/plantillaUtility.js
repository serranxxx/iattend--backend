// Todo envío fuera de México va con la plantilla de utilidad: las de marketing
// WhatsApp las frena casi siempre en esos números (error 131049).
//
// Los side events de boda mandan invitation_v2 / invitation_deadline
// (marketing). Aquí se cambian por invitation_retry: mismo encabezado y mismo
// botón, y en el cuerpo solo {{1}} (el nombre del evento). La boda, los Pops y
// los recordatorios ya usan plantillas de utilidad.

const PLANTILLA_UTILITY = 'invitation_retry';
const PLANTILLAS_MARKETING = new Set(['invitation_v2', 'invitation_deadline']);

const esInternacional = (telefono) => !String(telefono ?? '').replace(/\D/g, '').startsWith('52');

const conPlantillaUtility = (payload, telefono) => {
    const plantilla = payload?.template;
    if (!esInternacional(telefono) || !PLANTILLAS_MARKETING.has(plantilla?.name)) return payload;
    return {
        ...payload,
        template: {
            ...plantilla,
            name: PLANTILLA_UTILITY,
            components: (plantilla.components ?? []).map((c) => (
                c.type === 'body' ? { ...c, parameters: (c.parameters ?? []).slice(0, 1) } : c
            )),
        },
    };
};

module.exports = { conPlantillaUtility };
