import { ageInDays } from './rules.js';
import { upperText } from './text.js';

// HU 19: dietas especiales sustentadas por indicación médica y autorizadas por administración.

export const DIET_CATEGORIES = {
    alimento: { label: 'Alimento restringido', hint: 'Por ejemplo gluten, lactosa o cacahuate.' },
    condicion: { label: 'Condición médica', hint: 'Por ejemplo diabetes o una intolerancia.' }
};

export const DIET_STATUS = {
    vigente: { label: 'Vigente', color: 'success' },
    programada: { label: 'Programada', color: 'info' },
    vencida: { label: 'Vencida', color: 'secondary' },
    revocada: { label: 'Revocada', color: 'dark' }
};

function validDate(value) {
    return ageInDays(value, value) === 0;
}

export function dietInput(body = {}) {
    return {
        categoria: typeof body.categoria === 'string' ? body.categoria.trim() : '',
        restriccion: upperText(body.restriccion, 160),
        indicacion: upperText(body.indicacion, 2000),
        medico_nombre: upperText(body.medico_nombre, 160),
        medico_cedula: upperText(body.medico_cedula, 80),
        fecha_inicio: upperText(body.fecha_inicio, 10),
        fecha_fin: upperText(body.fecha_fin, 10)
    };
}

// La restricción indica alimento o condición, periodo y evidencia. Sin fecha de fin, es permanente.
export function validateDiet(data, today, { hasEvidence = false } = {}) {
    if (!Object.hasOwn(DIET_CATEGORIES, data.categoria)) {
        return 'Indica si la restricción es un alimento o una condición médica.';
    }
    if (!data.restriccion) return 'Escribe el alimento o la condición que se restringe.';
    if (!data.indicacion) return 'Escribe la indicación para el personal que sirve los alimentos.';
    if (!data.medico_nombre || !data.medico_cedula) {
        return 'Registra el médico y la cédula profesional que sustentan la dieta.';
    }
    if (!validDate(data.fecha_inicio)) return 'Indica una fecha de inicio válida.';
    if (data.fecha_fin && !validDate(data.fecha_fin)) return 'La fecha de fin no es válida.';
    if (data.fecha_fin && data.fecha_fin < data.fecha_inicio) return 'La fecha de fin no puede ser anterior al inicio.';
    if (data.fecha_fin && data.fecha_fin < today) return 'La fecha de fin ya pasó: una dieta vencida no se autoriza.';
    if (!hasEvidence) return 'Adjunta la indicación médica como evidencia (imagen o PDF).';
    return null;
}

export function dietStatus(diet, today) {
    if (diet.revocada_at) return 'revocada';
    if (diet.fecha_inicio > today) return 'programada';
    if (diet.fecha_fin && diet.fecha_fin < today) return 'vencida';
    return 'vigente';
}

// Instrucciones activas hoy: sólo dietas autorizadas vigentes, más las restricciones temporales de una
// receta aceptada en recepción cuyo periodo cubre la fecha. Cada una conserva su origen.
export function activeRestrictions({ diets = [], prescriptions = [] }, today) {
    const fromDiets = diets.filter((diet) => dietStatus(diet, today) === 'vigente').map((diet) => ({
        origen: 'dieta', id: diet.id, categoria: diet.categoria, restriccion: diet.restriccion,
        indicacion: diet.indicacion, hasta: diet.fecha_fin || null
    }));
    const seen = new Set();
    const fromPrescriptions = [];
    for (const item of prescriptions) {
        const text = item.restriccion_alimenticia;
        if (!text || !validDate(item.restriccion_inicio) || !validDate(item.restriccion_fin)) continue;
        if (item.restriccion_inicio > today || item.restriccion_fin < today || seen.has(text)) continue;
        seen.add(text);
        fromPrescriptions.push({
            origen: 'receta', categoria: null, restriccion: text, indicacion: null, hasta: item.restriccion_fin
        });
    }
    return [...fromDiets, ...fromPrescriptions];
}

// Devuelve un Map con la clave del menor (texto) y sus restricciones activas en la fecha.
export async function loadActiveRestrictions(db, childIds, today) {
    const ids = [...new Set(childIds.map(Number))].filter((id) => Number.isSafeInteger(id) && id > 0);
    const byChild = new Map(ids.map((id) => [String(id), { diets: [], prescriptions: [] }]));
    if (!ids.length) return new Map();
    const placeholders = ids.map(() => '?').join(', ');
    const [diets] = await db.execute(`
        SELECT id, menor_id, categoria, restriccion, indicacion, revocada_at,
               DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
               DATE_FORMAT(fecha_fin, '%Y-%m-%d') AS fecha_fin
        FROM dietas_especiales
        WHERE menor_id IN (${placeholders}) AND revocada_at IS NULL
        ORDER BY id
    `, ids);
    const [prescriptions] = await db.execute(`
        SELECT menor_id, restriccion_alimenticia,
               DATE_FORMAT(restriccion_inicio, '%Y-%m-%d') AS restriccion_inicio,
               DATE_FORMAT(restriccion_fin, '%Y-%m-%d') AS restriccion_fin
        FROM recepciones
        WHERE menor_id IN (${placeholders}) AND estado = 'aceptado'
          AND restriccion_alimenticia IS NOT NULL
          AND restriccion_inicio <= ? AND restriccion_fin >= ?
        ORDER BY id DESC
    `, [...ids, today, today]);
    for (const diet of diets) byChild.get(String(diet.menor_id))?.diets.push(diet);
    for (const item of prescriptions) byChild.get(String(item.menor_id))?.prescriptions.push(item);
    return new Map([...byChild.entries()]
        .map(([key, sources]) => [key, activeRestrictions(sources, today)])
        .filter(([, items]) => items.length));
}
