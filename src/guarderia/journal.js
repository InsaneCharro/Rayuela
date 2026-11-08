import { upperText } from './text.js';

export const JOURNAL_TYPES = {
    actividad: { label: 'Actividad', color: 'info' },
    incidente: { label: 'Incidente', color: 'warning' },
    sintoma: { label: 'Síntoma', color: 'danger' }
};

// Los incidentes y síntomas exigen atención inicial y saber si se informó a enfermería (HU 16).
export function requiresFollowUp(type) {
    return type === 'incidente' || type === 'sintoma';
}

export const MAX_GROUP_SELECTION = 60;

// Normaliza los menores marcados en una actividad grupal: ids positivos, sin repetir y con un tope.
export function selectedChildIds(value) {
    const values = Array.isArray(value) ? value : (value === undefined ? [] : [value]);
    const ids = new Set();
    for (const item of values) {
        if (/^[1-9]\d{0,15}$/.test(String(item).trim()) && Number.isSafeInteger(Number(item))) ids.add(Number(item));
    }
    return [...ids].slice(0, MAX_GROUP_SELECTION);
}

export function validateJournalEntry(body = {}, { hasEvidence = false } = {}) {
    const type = typeof body.tipo === 'string' ? body.tipo.trim() : '';
    const description = upperText(body.descripcion, 2000);
    const actionTaken = upperText(body.accion_tomada, 2000);
    const nurseInformed = body.enfermeria_informada === 'si' ? true
        : body.enfermeria_informada === 'no' ? false : null;

    if (!Object.hasOwn(JOURNAL_TYPES, type)) return { error: 'Selecciona si es actividad, incidente o síntoma.' };
    if (!description) return { error: 'Describe la actividad o lo ocurrido.' };
    if (requiresFollowUp(type)) {
        if (!actionTaken) return { error: 'En incidentes y síntomas registra la atención inicial.' };
        if (nurseInformed === null) return { error: 'Indica si se informó a enfermería.' };
    } else if (hasEvidence) {
        return { error: 'La evidencia sólo se adjunta a incidentes o síntomas.' };
    }
    return {
        entry: {
            type,
            description,
            actionTaken: actionTaken || null,
            nurseInformed: requiresFollowUp(type) ? nurseInformed : null
        }
    };
}
