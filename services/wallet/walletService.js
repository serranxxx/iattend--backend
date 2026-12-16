const forge = require('node-forge');

// Patch node-forge to handle EC certificates (e.g., Apple WWDR G4+).
// forge only supports RSA; EC certs throw "OID is not RSA" during parsing.
// Strategy: store the raw ASN.1 in a stub on parse failure, return it as-is on serialize.
(function patchForgeForEC() {
    const origFromPem = forge.pki.certificateFromPem.bind(forge.pki);
    const origFromAsn1 = forge.pki.certificateFromAsn1.bind(forge.pki);
    const origToAsn1 = forge.pki.certificateToAsn1.bind(forge.pki);

    forge.pki.certificateFromAsn1 = function (obj, computeHash) {
        try {
            return origFromAsn1(obj, computeHash);
        } catch (e) {
            if (e.message && e.message.includes('OID is not RSA')) {
                return { _isECStub: true, _rawAsn1: obj };
            }
            throw e;
        }
    };

    forge.pki.certificateFromPem = function (pem, computeHash, strict) {
        try {
            return origFromPem(pem, computeHash, strict);
        } catch (e) {
            if (e.message && e.message.includes('OID is not RSA')) {
                const der = forge.pem.decode(pem)[0].body;
                const asn1Obj = forge.asn1.fromDer(der);
                return { _isECStub: true, _rawAsn1: asn1Obj };
            }
            throw e;
        }
    };

    // When forge serializes the certificate chain in PKCS7, return raw ASN.1 for EC stubs.
    forge.pki.certificateToAsn1 = function (cert) {
        if (cert && cert._isECStub) return cert._rawAsn1;
        return origToAsn1(cert);
    };
}());

const { PKPass } = require('passkit-generator');
const sharp = require('sharp');
const path = require('path');

const MODEL_PATH = path.join(__dirname, '..', '..', 'models', 'wallet', 'pass.pass');

// Extracts PEM-encoded cert and unencrypted private key from a P12 buffer
function extractFromP12(p12Buffer, passphrase) {
    const p12Asn1 = forge.asn1.fromDer(p12Buffer.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, passphrase);

    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const certList = certBags[forge.pki.oids.certBag] || [];
    if (!certList.length) throw new Error('No certificate found in P12');
    const signerCert = Buffer.from(forge.pki.certificateToPem(certList[0].cert), 'utf-8');

    let key;
    const shroudedBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
    const shroudedList = shroudedBags[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
    if (shroudedList.length) {
        key = shroudedList[0].key;
    } else {
        const keyBags = p12.getBags({ bagType: forge.pki.oids.keyBag });
        const keyList = keyBags[forge.pki.oids.keyBag] || [];
        if (!keyList.length) throw new Error('No private key found in P12');
        key = keyList[0].key;
    }
    const signerKey = Buffer.from(forge.pki.privateKeyToPem(key), 'utf-8');

    return { signerCert, signerKey };
}

// Converts a DER or PEM buffer to PEM using raw base64 wrap (works for EC certs too).
function toPem(buffer) {
    const str = buffer.toString('utf-8');
    if (str.trimStart().startsWith('-----BEGIN')) return buffer;
    const b64 = buffer.toString('base64');
    const lines = b64.match(/.{1,64}/g).join('\n');
    return Buffer.from(`-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, 'utf-8');
}

// Normalizes any CSS color string to the "rgb(r, g, b)" format Apple Wallet expects.
function toWalletColor(color, fallback = 'rgb(10, 10, 10)') {
    if (!color) return fallback;
    const s = color.trim();
    const rgbMatch = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgbMatch) return `rgb(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]})`;
    const hexMatch = s.match(/^#([0-9a-f]{3,8})$/i);
    if (hexMatch) {
        let hex = hexMatch[1];
        if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return `rgb(${r}, ${g}, ${b})`;
    }
    return fallback;
}

// Downloads a remote image and returns it as a Buffer.
// Aborts after 8 s to avoid hanging the pass generation request.
async function fetchImageBuffer(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`Failed to fetch image (${res.status}): ${url}`);
        return Buffer.from(await res.arrayBuffer());
    } finally {
        clearTimeout(timeout);
    }
}

// Certificado del tipo de pase (firma los pases y autentica los avisos a APNs).
function credencialesApple() {
    const p12B64 = process.env.APPLE_WALLET_P12_BASE64;
    const wwdrB64 = process.env.APPLE_WWDR_CERT_BASE64;
    const passphrase = process.env.APPLE_WALLET_CERT_PASSWORD;

    const missing = [!p12B64 && 'APPLE_WALLET_P12_BASE64', !wwdrB64 && 'APPLE_WWDR_CERT_BASE64', !passphrase && 'APPLE_WALLET_CERT_PASSWORD'].filter(Boolean);
    if (missing.length) throw new Error(`Missing required env vars: ${missing.join(', ')}`);

    return { p12Buffer: Buffer.from(p12B64, 'base64'), wwdrBuffer: Buffer.from(wwdrB64, 'base64'), passphrase };
}

/**
 * Pase de Apple Wallet de un invitado (.pkpass).
 *
 * Diseño nuevo de Wallet (iOS 18+), acordado con pases de prueba en un iPhone:
 *   [logo I attend (primaryLogo)]                 [fecha / hora]
 *   [foto grande y nítida (background) con el QR encima]
 *   NOMBRE DEL EVENTO (grande)                    Asiento N (semantics.seats)
 *   renglón de abajo (semantics.venueName)
 * Reglas que salieron de las pruebas:
 *   · Sin QR (o NFC) Wallet cae al diseño viejo: el QR se queda.
 *   · Con `eventLogoText` sale texto en vez del logo; el logo es `primaryLogo`.
 *   · Con asiento, el texto grande es el nombre del evento; sin asiento, el
 *     del invitado (attendeeName). Del asiento solo va `seatNumber`: sección,
 *     descripción o tipo tapan el nombre.
 *   · "Additional Ticket Info" = additionalInfoFields.
 * En iOS viejo sale el boleto clásico (campos primary/secondary/auxiliary).
 *
 * Invitación: asiento = su mesa (si tiene) y abajo el invitado.
 * Side event / Pop: asiento = el invitado y abajo el lugar.
 *
 * @param {object} data
 * @param {string|number} data.guestId
 * @param {string} data.guestName
 * @param {string} data.eventName
 * @param {string} data.eventDate       ISO date string (e.g. "2026-12-01T00:00:00")
 * @param {string} [data.eventTime]
 * @param {string|number} [data.tableNumber]
 * @param {string} [data.coverImageUrl]  URL of the event cover image
 * @param {string} [data.primaryColor]   CSS color used as pass background (legacy fallback)
 * @param {string} [data.accentColor]    CSS color used for text (legacy fallback)
 * @param {{label: string, value: string|number}[]} [data.auxFields]
 *        Side events / Pop: replace the "Mesa" field (e.g. Personas, Folio).
 *        Omitted for invitations, which keep the table field.
 *
 * Pases que se actualizan (services/wallet/datosPase.js); todos opcionales,
 * sin ellos el pase sale como siempre:
 * @param {string} [data.serialNumber]        Fijo por invitado (para actualizarlo).
 * @param {string} [data.authenticationToken] Token del pase (≥ 16 caracteres).
 * @param {string} [data.webServiceURL]       Base del servicio web (https).
 * @param {object[]} [data.backFields]        Reverso: { key, label, value, attributedValue?, changeMessage? }.
 * @param {{startDate: string, endDate?: string}[]} [data.relevantDates]
 * @param {{latitude: number, longitude: number, relevantText?: string}[]} [data.locations] Máx. 10.
 * @param {string} [data.expirationDate]      ISO: después de esa fecha el pase sale vencido.
 * @param {string} [data.groupingIdentifier]  Agrupa los pases del mismo evento.
 * @param {string} [data.eventStartDate]      ISO, para semantics.
 * @param {string} [data.eventEndDate]        ISO (hora de fin), para semantics.
 * @param {string} [data.eventTimeZone]       Zona IANA del evento: la hora se ve igual en cualquier iPhone.
 * @param {{name?: string, latitude?: number, longitude?: number, region?: string}} [data.venue]
 * @param {string|number} [data.asiento]     Columna de la derecha ("Seat"/"Asiento"; la etiqueta la pone Apple).
 * @param {string} [data.textoPie]           Renglón de abajo (semantics.venueName); sin él, el lugar.
 * @param {{label: string, value: string|number}[]} [data.infoAdicional]  "Additional Ticket Info".
 * @returns {Promise<Buffer>}
 */
async function generateWalletPass({
    guestId, guestName, eventName, eventDate, eventTime, tableNumber, coverImageUrl, primaryColor, accentColor, auxFields,
    serialNumber, authenticationToken, webServiceURL, backFields, relevantDates, locations, expirationDate, groupingIdentifier, eventStartDate, eventEndDate, eventTimeZone, venue,
    asiento, textoPie, infoAdicional,
}) {
    const { p12Buffer, wwdrBuffer, passphrase } = credencialesApple();

    if (p12Buffer.length === 0) throw new Error('APPLE_WALLET_P12_BASE64 decoded to empty buffer — check the value in DigitalOcean');
    if (wwdrBuffer.length === 0) throw new Error('APPLE_WWDR_CERT_BASE64 decoded to empty buffer — check the value in DigitalOcean');

    const { signerCert, signerKey } = extractFromP12(p12Buffer, passphrase);
    const wwdr = toPem(wwdrBuffer);

    const [, month, day] = eventDate.split('T')[0].split('-');
    const months = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
    const shortDate = `${months[Number(month) - 1]} ${Number(day)}`;

    const bgColor = toWalletColor(primaryColor, 'rgb(255, 255, 255)');
    const fgColor = toWalletColor(primaryColor, 'rgb(255, 255, 255)');
    const tableLabel = tableNumber != null ? String(tableNumber) : 'Pendiente';

    const pass = await PKPass.from({
        model: MODEL_PATH,
        certificates: { wwdr, signerCert, signerKey, signerKeyPassphrase: passphrase },
    }, {
        passTypeIdentifier: process.env.APPLE_PASS_TYPE_ID,
        teamIdentifier: process.env.APPLE_TEAM_ID,
        serialNumber: serialNumber || `iattend-${guestId}-${Date.now()}`,
        description: eventName,
        // Título de las notificaciones del pase (avisos): el nombre del evento.
        organizationName: eventName,
        ...(groupingIdentifier ? { groupingIdentifier } : {}),
        // Solo con los dos el pase se registra para recibir actualizaciones.
        ...(webServiceURL && authenticationToken ? { webServiceURL, authenticationToken } : {}),

        // Colors — used on older iOS; iOS 18+ auto-derives them from the cover image
        backgroundColor: bgColor,
        foregroundColor: fgColor,
        labelColor: fgColor,

        // iOS 18+: derive text colors automatically from the background image
        useAutomaticColors: true,

        // Sin eventLogoText: con él Wallet pone texto en vez del logo
        // (primaryLogo, en el modelo).

        // Structured data for Siri / Spotlight / Wallet search
        semantics: {
            eventName,
            eventType: 'PKEventTypeSocialGathering',
            // Sin asiento, Wallet pone en grande attendeeName: si el invitado
            // ya va abajo (textoPie), no se manda y arriba queda el evento.
            ...(textoPie ? {} : { attendeeName: guestName }),
            silenceRequested: false,
            ...(eventStartDate ? { eventStartDate } : {}),
            // Hora absoluta: con solo eventStartDate cada iPhone la convierte a
            // su zona (12:00 en Mazatlán salía 1:00 en CDMX). iOS 18+ usa
            // eventStartDateInfo y la pinta en la zona del evento.
            ...(eventStartDate && eventTimeZone ? { eventStartDateInfo: { date: eventStartDate, timeZone: eventTimeZone } } : {}),
            ...(eventEndDate ? { eventEndDate } : {}),
            // Renglón de abajo del diseño nuevo.
            ...(textoPie || venue?.name ? { venueName: String(textoPie || venue.name) } : {}),
            ...(venue?.region ? { venueRegionName: venue.region, venueRoom: 'Acceso general' } : {}),
            ...(asiento != null && asiento !== '' ? { seats: [{ seatNumber: String(asiento) }] } : {}),
            ...(venue?.latitude != null && venue?.longitude != null
                ? { venueLocation: { latitude: venue.latitude, longitude: venue.longitude } }
                : {}),
        },
    });

    // preferredStyleSchemes is already set in pass.json template;
    // the setter would require the type to be resolved first, so we rely on the template.

    // ── Field layout ──────────────────────────────────────────────────────────
    // Header top-right: date stacked above time
    pass.headerFields.push(
        { key: 'date', label: shortDate, value: eventTime, textAlignment: 'PKTextAlignmentRight' }
        
    );

    // Primary: event name — large, center-bottom in posterEventTicket
    pass.primaryFields.push({ key: 'event', label: '', value: eventName });

    // Secondary: guest name
    pass.secondaryFields.push({ key: 'guest', label: 'Nombre', value: guestName });

    // Auxiliary: table number (invitations) or the side event's own fields
    if (Array.isArray(auxFields) && auxFields.length) {
        auxFields.slice(0, 3).forEach((f, i) => {
            pass.auxiliaryFields.push({ key: `aux${i}`, label: String(f?.label ?? ''), value: String(f?.value ?? '') });
        });
    } else {
        pass.auxiliaryFields.push({ key: 'table', label: 'Mesa', value: tableLabel });
    }

    // QR encodes guestId for scanner verification (side events send "side:<id>")
    pass.setBarcodes(String(guestId));

    // "Additional Ticket Info" del diseño nuevo.
    if (Array.isArray(infoAdicional)) {
        infoAdicional.forEach((f, i) => {
            if (f && f.value != null && f.value !== '') pass.additionalInfoFields.push({ key: `info${i}`, label: String(f.label ?? ''), value: String(f.value) });
        });
    }

    // Reverso del pase (botón ⓘ): avisos, direcciones, itinerario, links.
    if (Array.isArray(backFields)) {
        backFields.forEach((f) => { if (f && f.key && f.value != null && f.value !== '') pass.backFields.push(f); });
    }

    // Pantalla de bloqueo: a la hora del evento y cerca de sus direcciones.
    if (Array.isArray(relevantDates) && relevantDates.length) pass.setRelevantDates(relevantDates);
    if (Array.isArray(locations) && locations.length) pass.setLocations(...locations.slice(0, 10));
    if (expirationDate) pass.setExpirationDate(new Date(expirationDate));

    // ── Images ────────────────────────────────────────────────────────────────
    // Boleto clásico: la portada de fondo (Wallet la desenfoca) y la misma
    // como miniatura a la derecha. Wallet no usa la banda (strip) si hay
    // fondo, así que no va. Cada imagen a su tamaño (fondo 180 × 220 pt,
    // miniatura hasta 90 × 90 pt; @2x y @3x) y PNG con paleta: antes iba la
    // portada completa nueve veces (~1 MB) y el pase se vuelve a descargar
    // en cada actualización.
    if (coverImageUrl) {
        try {
            const imgBuffer = await fetchImageBuffer(coverImageUrl);
            const png = (img) => img.png({ palette: true, quality: 85, compressionLevel: 9 }).toBuffer();
            const escalas = [1, 2, 3];
            const fondos = await Promise.all(escalas.map((x) => png(sharp(imgBuffer).rotate()
                .resize({ width: 180 * x, height: 220 * x, fit: 'cover', position: 'attention' }))));
            const miniaturas = await Promise.all(escalas.map((x) => png(sharp(imgBuffer).rotate()
                .resize({ width: 90 * x, height: 90 * x, fit: 'inside' }))));
            // El ícono (notificaciones y pantalla de bloqueo) es el de
            // I attend, del modelo; no lleva secondaryLogo (un solo logo).
            ['', '@2x', '@3x'].forEach((sufijo, i) => {
                pass.addBuffer(`background${sufijo}.png`, fondos[i]);
                pass.addBuffer(`thumbnail${sufijo}.png`, miniaturas[i]);
            });
        } catch (err) {
            console.warn('Could not fetch cover image for pass:', err.message);
        }
    }

    return pass.getAsBuffer();
}

module.exports = { generateWalletPass, credencialesApple, extractFromP12 };
