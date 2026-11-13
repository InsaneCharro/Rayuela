import { ageInDays } from './rules.js';
import { selectedChildIds } from './journal.js';
import { upperText } from './text.js';

// HU 20: bitácora de alimentación para informar a quien recoge al menor.

export const FEEDING_TYPES = {
    desayuno: { label: 'Desayuno' },
    colacion: { label: 'Colación' },
    comida: { label: 'Comida' },
    toma: { label: 'Toma de leche o fórmula' }
};

export const CONSUMPTION = {
    nada: { label: 'No comió', color: 'danger' },
    poco: { label: 'Comió poco', color: 'warning' },
    mitad: { label: 'La mitad', color: 'warning' },
    casi_todo: { label: 'Casi todo', color: 'info' },
    todo: { label: 'Terminó su ración', color: 'success' }
};

export const FEEDING_PLACES = {
    cunero: { label: 'Cunero', hint: 'De 0 a 1 año: come en su cunero.' },
    comedor: { label: 'Comedor', hint: 'Desde 1 año: va al comedor con su responsable.' }
};

// Los menores de un año comen en su cunero; desde el primer cumpleaños van al comedor (min 9:12–11:07).
export function feedingPlace(birthDate, date) {
    if (ageInDays(birthDate, date) === null) return null;
    const [year, month, day] = birthDate.split('-').map(Number);
    const firstBirthday = new Date(Date.UTC(year + 1, month - 1, day)).toISOString().slice(0, 10);
    return date < firstBirthday ? 'cunero' : 'comedor';
}

function field(body, key) {
    return typeof body[key] === 'string' ? body[key].trim() : '';
}

// Un mismo alimento o toma para varios menores presentes, con lo que consumió cada uno.
export function validateFeedingBatch(body = {}) {
    const type = field(body, 'tipo');
    const food = upperText(body.alimento, 160);
    const childIds = selectedChildIds(body.menor_ids);
    if (!Object.hasOwn(FEEDING_TYPES, type)) return { error: 'Selecciona desayuno, colación, comida o toma.' };
    if (!food) {
        return { error: type === 'toma' ? 'Indica qué tomó: leche materna, fórmula u otra.' : 'Escribe qué se sirvió.' };
    }
    if (!childIds.length) return { error: 'Marca al menos un menor presente.' };
    const entries = [];
    for (const childId of childIds) {
        const consumption = field(body, `consumo_${childId}`);
        if (!Object.hasOwn(CONSUMPTION, consumption)) return { error: 'Indica cuánto consumió cada menor marcado.' };
        const askedMore = body[`pidio_mas_${childId}`] === 'on';
        if (askedMore && consumption !== 'todo') return { error: 'Sólo puede pedir más quien terminó su ración.' };
        const rawMl = field(body, `ml_${childId}`);
        let ml = null;
        if (rawMl) {
            if (type !== 'toma') return { error: 'Los mililitros sólo se registran en las tomas.' };
            if (!/^[1-9]\d{0,2}$/.test(rawMl) || Number(rawMl) > 500) {
                return { error: 'Los mililitros de la toma deben ser un número entre 1 y 500.' };
            }
            ml = Number(rawMl);
        }
        entries.push({
            childId, consumption, askedMore, ml,
            note: upperText(body[`observacion_${childId}`], 500) || null
        });
    }
    return { batch: { type, food, entries } };
}
