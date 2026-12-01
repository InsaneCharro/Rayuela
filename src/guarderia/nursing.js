import { ageInDays } from './rules.js';
import { upperText } from './text.js';

// HU 21 y HU 22: atención de enfermería, peso y talla.

// Una medición dentro de esta ventana evita repetirla en una visita (el profesor: "ayer lo pesé, hoy no").
export const RECENT_MEASUREMENT_DAYS = 7;

export const ATTENTION_REASONS = {
    sintoma: 'Síntoma',
    lesion: 'Lesión o golpe',
    otro: 'Otro motivo'
};

export const ATTENTION_DECISIONS = {
    regresa_grupo: { label: 'Regresó a su grupo', color: 'success' },
    familia_recoge: { label: 'Se avisó a la familia para recogerlo', color: 'danger' }
};

// Enfermería sólo aplica medicamento por vía oral o tópica; nunca inyectado (min 11:13–12:40).
export const NURSE_MEDICATION_ROUTES = ['ORAL', 'TÓPICA'];
const INJECTION_PATTERN = /INYEC|INTRAMUSCULAR|INTRAVENOS|SUBCUT[AÁ]NE|VENOCLISIS/;

export const MONTHLY_STATUS = {
    al_dia: { label: 'Medido este mes', color: 'success' },
    pendiente: { label: 'Falta la medición del mes', color: 'warning' }
};

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function mentionsInjection(...texts) {
    return texts.some((text) => INJECTION_PATTERN.test(upperText(text)));
}

function decimal(value) {
    return typeof value === 'string' ? value.trim().replace(',', '.') : '';
}

export function measurementInput(body = {}) {
    return { peso: decimal(body.peso_kg), talla: decimal(body.talla_cm) };
}

export function validateMeasurement({ peso, talla }) {
    if (!peso && !talla) return 'Registra el peso y la talla.';
    if (!peso || !talla) return 'Registra el peso y la talla juntos.';
    if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(peso) || Number(peso) < 1 || Number(peso) > 40) {
        return 'El peso debe estar entre 1 y 40 kg, con hasta dos decimales.';
    }
    if (!/^\d{2,3}(?:\.\d)?$/.test(talla) || Number(talla) < 40 || Number(talla) > 130) {
        return 'La talla debe estar entre 40 y 130 cm, con un decimal como máximo.';
    }
    return null;
}

export function attentionInput(body = {}) {
    const text = (key, max) => upperText(body[key], max);
    return {
        motivo_tipo: typeof body.motivo_tipo === 'string' ? body.motivo_tipo.trim() : '',
        motivo: text('motivo', 2000),
        atencion: text('atencion', 2000),
        medicamento_nombre: text('medicamento_nombre', 160),
        medicamento_via: text('medicamento_via', 20),
        medicamento_dosis: text('medicamento_dosis', 100),
        decision: typeof body.decision === 'string' ? body.decision.trim() : '',
        familiar_avisado: text('familiar_avisado', 160),
        aviso_hora: text('aviso_hora', 5),
        medicion: measurementInput(body)
    };
}

// Fecha, motivo, atención y decisión. Peso y talla son obligatorios salvo que haya una medición reciente.
export function validateAttention(data, { measurementRequired = false } = {}) {
    if (!Object.hasOwn(ATTENTION_REASONS, data.motivo_tipo)) return 'Selecciona si el motivo es un síntoma, una lesión u otro.';
    if (!data.motivo) return 'Describe el motivo de la visita a enfermería.';
    if (!data.atencion) return 'Describe la atención o los primeros auxilios brindados.';
    if (mentionsInjection(data.atencion, data.medicamento_nombre, data.medicamento_dosis, data.medicamento_via)
        || (data.medicamento_via && !NURSE_MEDICATION_ROUTES.includes(data.medicamento_via))) {
        return 'Enfermería nunca aplica medicamento inyectado, sólo por vía oral o tópica. Si el menor lo necesita, avisa a la familia para que lo recoja.';
    }
    if ((data.medicamento_nombre || data.medicamento_via || data.medicamento_dosis)
        && (!data.medicamento_nombre || !data.medicamento_via || !data.medicamento_dosis)) {
        return 'Si aplicaste un medicamento, registra su nombre, la vía y la dosis.';
    }
    if (!Object.hasOwn(ATTENTION_DECISIONS, data.decision)) {
        return 'Indica si el menor regresa a su grupo o si se avisa a la familia para recogerlo.';
    }
    if (data.decision === 'familia_recoge' && (!data.familiar_avisado || !TIME_PATTERN.test(data.aviso_hora))) {
        return 'Registra a quién se avisó y a qué hora para que recojan al menor.';
    }
    if (data.medicion.peso || data.medicion.talla) return validateMeasurement(data.medicion);
    if (measurementRequired) {
        return `Pesa y mide al menor: no tiene una medición en los últimos ${RECENT_MEASUREMENT_DAYS} días.`;
    }
    return null;
}

// Reciente: medido hoy o en los 6 días anteriores. A los 7 días ya toca volver a medir en la visita.
export function isRecentMeasurement(lastDate, today, days = RECENT_MEASUREMENT_DAYS) {
    const elapsed = ageInDays(String(lastDate || '').slice(0, 10), today);
    return elapsed !== null && elapsed >= 0 && elapsed < days;
}

// Al menos una medición por mes calendario.
export function monthlyStatus(lastDate, today) {
    return lastDate && String(lastDate).slice(0, 7) === String(today).slice(0, 7) ? 'al_dia' : 'pendiente';
}

export function monthRange(today) {
    const [year, month] = String(today).split('-').map(Number);
    const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    return { start: `${String(today).slice(0, 7)}-01`, end: next };
}

function rounded(value, decimals) {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
}

// Evolución del crecimiento: de la medición más reciente a la más antigua, con la diferencia respecto a la anterior.
export function growthEvolution(measurements = []) {
    const sorted = [...measurements].sort((a, b) =>
        String(a.medido_at).localeCompare(String(b.medido_at)) || Number(a.id) - Number(b.id));
    return sorted.map((item, index) => {
        const previous = sorted[index - 1];
        return {
            ...item,
            peso: Number(item.peso_kg),
            talla: Number(item.talla_cm),
            deltaPeso: previous ? rounded(Number(item.peso_kg) - Number(previous.peso_kg), 2) : null,
            deltaTalla: previous ? rounded(Number(item.talla_cm) - Number(previous.talla_cm), 1) : null
        };
    }).reverse();
}

export function formatDelta(value, unit, decimals) {
    if (value === null || value === undefined) return '—';
    const sign = value > 0 ? '+' : value < 0 ? '−' : '±';
    return `${sign}${Math.abs(value).toFixed(decimals)} ${unit}`;
}

// Reportes de la jornada que esperan a enfermería (incidentes o síntomas informados, sin atender ni entregar).
export const PENDING_REPORTS_SQL = `
    SELECT j.id, j.menor_id, j.tipo, j.descripcion, j.accion_tomada,
           TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora,
           EXISTS(SELECT 1 FROM jornada_evidencias e WHERE e.registro_id = j.id) AS tiene_evidencia,
           m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
           g.nombre AS grupo_nombre, u.nombre AS responsable_nombre, u.apellido AS responsable_apellido
    FROM jornada_registros j
    JOIN menores m ON m.id = j.menor_id
    JOIN grupos g ON g.id = j.grupo_id
    LEFT JOIN usuarios u ON u.id = j.registrado_por
    WHERE DATE(j.ocurrido_at) = ? AND j.enfermeria_informada = TRUE
      AND j.tipo IN ('incidente', 'sintoma')
      AND NOT EXISTS (SELECT 1 FROM enfermeria_atenciones a WHERE a.jornada_registro_id = j.id)
      AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = j.menor_id
                      AND ent.fecha_operativa = DATE(j.ocurrido_at))
`;

export async function loadNursingSummary(db, today) {
    const { start, end } = monthRange(today);
    const [[row]] = await db.execute(`
        SELECT
            (SELECT COUNT(*) FROM jornada_registros j
             WHERE DATE(j.ocurrido_at) = ? AND j.enfermeria_informada = TRUE
               AND j.tipo IN ('incidente', 'sintoma')
               AND NOT EXISTS (SELECT 1 FROM enfermeria_atenciones a WHERE a.jornada_registro_id = j.id)
               AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = j.menor_id
                               AND ent.fecha_operativa = DATE(j.ocurrido_at))) AS pendientes,
            (SELECT COUNT(DISTINCT r.menor_id) FROM recepciones r
             WHERE r.fecha_operativa = ? AND r.estado = 'aceptado'
               AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa)) AS presentes,
            (SELECT COUNT(*) FROM enfermeria_atenciones a WHERE DATE(a.atendido_at) = ?) AS atenciones,
            (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
             WHERE i.fin_at IS NULL AND g.activo = TRUE) AS inscritos,
            (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
             WHERE i.fin_at IS NULL AND g.activo = TRUE
               AND NOT EXISTS (SELECT 1 FROM mediciones_crecimiento m WHERE m.menor_id = i.menor_id
                               AND m.medido_at >= ? AND m.medido_at < ?)) AS sin_medicion
    `, [today, today, today, start, end]);
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
}
