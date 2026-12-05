// Tercera forma normal: las listas que antes se guardaban en una sola columna (motivos, avisos, horarios,
// pertenencias) viven en tablas hijas con una fila por valor. Aquí están las lecturas y escrituras de esas
// tablas y las reglas puras que usan las migraciones para convertir los datos anteriores.

const TIME_PATTERN = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;

// Fichas anteriores con los apellidos en un solo texto: con dos palabras se separan en paterno y materno;
// con más (por ejemplo «DE LA CRUZ LÓPEZ») no se adivina y todo queda como apellido paterno.
export function splitLegacySurnames(value) {
    const words = String(value || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 2) return [words[0], words[1]];
    return [words.join(' '), null];
}

// Horarios escritos a mano («8:30 Y 14:00», «08:00, 16:00») → ['08:30', '14:00'], sin repetir y en orden.
export function medicationTimesFromText(value) {
    const times = [...String(value || '').matchAll(TIME_PATTERN)]
        .map(([, hour, minute]) => `${hour.padStart(2, '0')}:${minute}`);
    return [...new Set(times)].sort();
}

// Dosis o cantidad anterior en texto («5 ML», «5», «FRASCO») → número y unidad por separado.
export function parseLegacyAmount(value, unitLength) {
    const text = String(value || '').trim();
    if (!text) return { amount: null, unit: null };
    const match = text.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
    if (!match) return { amount: null, unit: text.slice(0, unitLength) };
    return { amount: Number(match[1].replace(',', '.')), unit: match[2].trim().slice(0, unitLength) || null };
}

// Expresión para leer los horarios de la receta como antes («08:00, 16:00»).
export function medicationScheduleSql(alias) {
    return `(SELECT GROUP_CONCAT(DATE_FORMAT(h.hora, '%H:%i') ORDER BY h.hora SEPARATOR ', ')
             FROM recepcion_medicamento_horarios h WHERE h.recepcion_id = ${alias}.id) AS medicamento_horario`;
}

// Expresión para leer las pertenencias de la semana como antes («cobija,sabana,ropa_cambio»).
export function belongingItemsSql(alias) {
    return `(SELECT GROUP_CONCAT(pa.articulo ORDER BY pa.articulo + 0 SEPARATOR ',')
             FROM pertenencias_articulos pa WHERE pa.pertenencia_id = ${alias}.id) AS articulos`;
}

async function insertRows(db, sql, rows) {
    if (!rows.length) return;
    await db.query(sql, [rows]);
}

export async function saveReceptionReasons(db, receptionId, reasons) {
    await insertRows(db, 'INSERT INTO recepcion_motivos (recepcion_id, orden, motivo) VALUES ?',
        reasons.map((reason, index) => [receptionId, index + 1, reason]));
}

export async function saveMedicationTimes(db, receptionId, times) {
    await insertRows(db, 'INSERT INTO recepcion_medicamento_horarios (recepcion_id, hora) VALUES ?',
        [...new Set(times.filter(Boolean))].map((time) => [receptionId, time]));
}

export async function saveBelongingItems(db, belongingId, items) {
    await insertRows(db, 'INSERT INTO pertenencias_articulos (pertenencia_id, articulo) VALUES ?',
        [...new Set(items)].map((item) => [belongingId, item]));
}

export async function saveDeliveryNotices(db, deliveryId, notices) {
    await insertRows(db, 'INSERT INTO entrega_avisos (entrega_id, orden, clave, titulo, elementos) VALUES ?',
        notices.map((notice, index) => [deliveryId, index + 1, notice.clave, notice.titulo, notice.elementos]));
}

// Agrega a cada recepción sus motivos (en el orden en que se registraron) en `motivos`.
export async function attachReceptionReasons(db, rows) {
    const ids = rows.map((row) => row.id);
    const byReception = new Map(ids.map((id) => [Number(id), []]));
    if (ids.length) {
        const [reasons] = await db.query(
            'SELECT recepcion_id, motivo FROM recepcion_motivos WHERE recepcion_id IN (?) ORDER BY recepcion_id, orden', [ids]);
        for (const reason of reasons) byReception.get(Number(reason.recepcion_id))?.push(reason.motivo);
    }
    return rows.map((row) => ({ ...row, motivos: byReception.get(Number(row.id)) || [] }));
}

// Agrega a cada entrega los avisos que se le comunicaron a quien recogió en `avisos`.
export async function attachDeliveryNotices(db, rows) {
    const ids = rows.map((row) => row.id);
    const byDelivery = new Map(ids.map((id) => [Number(id), []]));
    if (ids.length) {
        const [notices] = await db.query(
            'SELECT entrega_id, clave, titulo, elementos FROM entrega_avisos WHERE entrega_id IN (?) ORDER BY entrega_id, orden', [ids]);
        for (const { entrega_id: id, ...notice } of notices) {
            byDelivery.get(Number(id))?.push({ ...notice, elementos: Number(notice.elementos), comunicado: true });
        }
    }
    return rows.map((row) => ({ ...row, avisos: byDelivery.get(Number(row.id)) || [] }));
}
