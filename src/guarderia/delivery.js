import { ageInDays } from './rules.js';
import { upperText } from './text.js';
import { SLOT_KEYS } from './authorized-people.js';
import { CONSUMPTION, FEEDING_TYPES } from './feeding.js';
import { JOURNAL_TYPES } from './journal.js';
import { ATTENTION_DECISIONS, formatDelta } from './nursing.js';
import { supplyAlert } from './supplies.js';

// Sprint 6 · entrega del menor (HU 23 a HU 28).

// La entrega ordinaria es de 15:00 a 16:00 (primer audio, 03:57–04:10). Antes es salida anticipada.
export const PICKUP_START = '15:00:00';
export const PICKUP_END = '16:00:00';
export const LATE_OPPORTUNITIES_PER_YEAR = 3;

export const PICKUP_WINDOWS = {
    anticipada: { label: 'Salida anticipada', color: 'info' },
    ordinaria: { label: 'Entrega en horario', color: 'success' },
    tardia: { label: 'Recogida tardía', color: 'danger' }
};

export const NOTICE_CHANNELS = {
    llamada: 'Llamada telefónica',
    mensaje: 'Mensaje',
    presencial: 'En persona'
};

export const RESTRICTION_STATUS = {
    vigente: { label: 'Vigente: no se le entrega', color: 'danger' },
    programada: { label: 'Programada', color: 'warning' },
    vencida: { label: 'Vencida', color: 'secondary' },
    revocada: { label: 'Revocada', color: 'dark' }
};

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function text(body, key) {
    return typeof body[key] === 'string' ? body[key].trim() : '';
}

function validDate(value) {
    return ageInDays(value, value) === 0;
}

// Ventana de la salida según la hora. Una recogida tardía documentada (incluida la de prueba) es tardía.
export function pickupWindow(time, { lateRecorded = false } = {}) {
    if (lateRecorded || time > PICKUP_END) return 'tardia';
    return time < PICKUP_START ? 'anticipada' : 'ordinaria';
}

// HU 24 · restricción documentada para una persona autorizada.
export function restrictionInput(body = {}) {
    return {
        autorizado_id: text(body, 'autorizado_id'),
        motivo: upperText(body.motivo, 1000),
        documento: upperText(body.documento, 160),
        fecha_inicio: upperText(body.fecha_inicio, 10),
        fecha_fin: upperText(body.fecha_fin, 10)
    };
}

export function validateRestriction(data, today, { hasDocument = false, personIds = [] } = {}) {
    if (!personIds.map(String).includes(String(data.autorizado_id))) {
        return 'Selecciona a una persona autorizada registrada en la ficha.';
    }
    if (!data.motivo) return 'Escribe el motivo del impedimento para recoger al menor.';
    if (!data.documento) return 'Indica el documento que acredita el impedimento (por ejemplo, la orden judicial y su número).';
    if (!validDate(data.fecha_inicio)) return 'Indica una fecha de inicio válida.';
    if (data.fecha_fin && !validDate(data.fecha_fin)) return 'La fecha de fin no es válida.';
    if (data.fecha_fin && data.fecha_fin < data.fecha_inicio) return 'La fecha de fin no puede ser anterior al inicio.';
    if (data.fecha_fin && data.fecha_fin < today) return 'La fecha de fin ya pasó: una restricción vencida no se registra.';
    if (!hasDocument) return 'Adjunta el documento de respaldo (imagen o PDF).';
    return null;
}

export function restrictionStatus(restriction, today) {
    if (restriction.revocada_at) return 'revocada';
    if (restriction.fecha_inicio > today) return 'programada';
    if (restriction.fecha_fin && restriction.fecha_fin < today) return 'vencida';
    return 'vigente';
}

// HU 23 · aviso del tutor: qué ayudante recoge hoy. Vale el último aviso registrado en el día.
export function noticeInput(body = {}) {
    return {
        ayudante: text(body, 'aviso_ayudante'),
        tutor: text(body, 'aviso_tutor'),
        medio: text(body, 'aviso_medio'),
        hora: text(body, 'aviso_hora')
    };
}

export function validateNotice(data, authorized = [], blockedIds = new Set()) {
    const helper = authorized.find((person) => person.lugar === data.ayudante && person.tipo === 'ayudante');
    const tutor = authorized.find((person) => person.lugar === data.tutor && person.tipo === 'tutor');
    if (!helper) return { error: 'Selecciona al ayudante que recogerá hoy al menor.' };
    if (!tutor) return { error: 'Selecciona al tutor que dio el aviso.' };
    if (blockedIds.has(Number(tutor.id))) {
        return { error: `${tutor.nombre_completo} tiene una restricción vigente: su aviso no autoriza a un ayudante.` };
    }
    if (!Object.hasOwn(NOTICE_CHANNELS, data.medio)) return { error: 'Indica cómo avisó el tutor.' };
    if (!TIME_PATTERN.test(data.hora)) return { error: 'Indica la hora del aviso (HH:MM).' };
    return { helper, tutor };
}

// HU 28 · recogida tardía: aviso → justificación → reporte → DIF, en ese orden.
export function lateInput(body = {}) {
    return {
        aviso_familia: body.aviso_familia === 'si',
        aviso_por: upperText(body.aviso_por, 160),
        aviso_hora: text(body, 'aviso_hora_familia'),
        justificacion: upperText(body.justificacion, 1000),
        justificada: body.justificada === 'on',
        reporte_descripcion: upperText(body.reporte_descripcion, 1000),
        reporte_hora: text(body, 'reporte_hora'),
        canalizar_dif: body.canalizar_dif === 'on',
        prueba: body.recogida_tardia_prueba === 'on'
    };
}

// Sólo un retraso avisado y justificado usa una oportunidad, si quedan. En cualquier otro caso hay reporte.
export function classifyLatePickup(data, usedOpportunities) {
    const opportunity = data.aviso_familia && data.justificada && data.justificacion
        && usedOpportunities < LATE_OPPORTUNITIES_PER_YEAR ? usedOpportunities + 1 : null;
    return { opportunity, requiresReport: opportunity === null };
}

export function validateLatePickup(data, usedOpportunities) {
    if (data.aviso_familia && (!data.aviso_por || !TIME_PATTERN.test(data.aviso_hora))) {
        return 'Registra quién avisó del retraso y a qué hora.';
    }
    if (!data.aviso_familia && (data.aviso_por || data.aviso_hora || data.justificacion || data.justificada)) {
        return 'Sin aviso de la familia no se registra una justificación: primero va el aviso.';
    }
    if (data.justificada && !data.justificacion) return 'Escribe la justificación que dio la familia.';
    const { opportunity, requiresReport } = classifyLatePickup(data, usedOpportunities);
    if (!requiresReport && (data.reporte_descripcion || data.reporte_hora || data.canalizar_dif)) {
        return `El retraso queda cubierto por la oportunidad ${opportunity} de ${LATE_OPPORTUNITIES_PER_YEAR}; no lleva reporte ni DIF.`;
    }
    if (requiresReport && (!data.reporte_descripcion || !TIME_PATTERN.test(data.reporte_hora))) {
        const reason = !data.aviso_familia ? 'La familia no avisó del retraso'
            : !data.justificada ? 'La justificación no se aceptó'
                : `Ya se usaron las ${LATE_OPPORTUNITIES_PER_YEAR} oportunidades de este año`;
        return `${reason}: registra el reporte con su hora y descripción.`;
    }
    return null;
}

// HU 25 · avisos del día para quien recoge. Sólo datos de este menor; cada categoría se marca comunicada.
export function buildDaySummary({ attentions = [], journal = [], feeding = [], doses = [], supplies = [], pending = [], measurements = [] } = {}) {
    const categories = [];
    if (attentions.length) {
        categories.push({
            key: 'enfermeria', title: 'Atención de enfermería', icon: 'bandaid',
            important: attentions.some((item) => item.decision === 'familia_recoge'),
            hint: 'Si la atención fue compleja, enfermería la explica en persona a quien recoge.',
            items: attentions.map((item) => ({
                time: item.hora,
                text: `${item.motivo}. Atención: ${item.atencion}${item.medicamento_nombre
                    ? `. Medicamento: ${item.medicamento_nombre} (${item.medicamento_via}, ${item.medicamento_dosis})` : ''}. ${ATTENTION_DECISIONS[item.decision]?.label || ''}.`
            }))
        });
    }
    // Peso y talla medidos ese día, para el informe a quien recoge (segundo audio, min 13:56–14:01).
    if (measurements.length) {
        categories.push({
            key: 'medicion', title: 'Peso y talla', icon: 'rulers', important: false,
            hint: 'Enfermería lo midió hoy: compártelo con quien recoge.',
            items: measurements.map((item) => {
                const weight = Number(item.peso_kg);
                const height = Number(item.talla_cm);
                const hasPrevious = item.peso_anterior !== null && item.peso_anterior !== undefined;
                const change = hasPrevious
                    ? ` (${formatDelta(weight - Number(item.peso_anterior), 'kg', 2)} y ${formatDelta(height - Number(item.talla_anterior), 'cm', 1)} desde la medición anterior)`
                    : ' (primera medición registrada)';
                return { time: item.hora, text: `Pesó ${weight.toFixed(2)} kg y midió ${height.toFixed(1)} cm${change}.` };
            })
        });
    }
    const incidents = journal.filter((item) => item.tipo === 'incidente' || item.tipo === 'sintoma');
    if (incidents.length) {
        categories.push({
            key: 'incidentes', title: 'Incidentes y síntomas', icon: 'exclamation-triangle', important: true,
            items: incidents.map((item) => ({
                time: item.hora,
                text: `${JOURNAL_TYPES[item.tipo].label}: ${item.descripcion}${item.accion_tomada ? `. Atención inicial: ${item.accion_tomada}` : ''}.`
            }))
        });
    }
    const activities = journal.filter((item) => item.tipo === 'actividad');
    if (activities.length) {
        categories.push({
            key: 'actividades', title: 'Actividades', icon: 'balloon', important: false,
            items: activities.map((item) => ({ time: item.hora, text: item.descripcion }))
        });
    }
    if (feeding.length) {
        categories.push({
            key: 'alimentacion', title: 'Alimentación', icon: 'cup-hot', important: false,
            items: feeding.map((item) => ({
                time: item.hora,
                text: `${FEEDING_TYPES[item.tipo]?.label || item.tipo}: ${item.alimento}${item.cantidad_ml ? ` (${item.cantidad_ml} ml)` : ''} · ${CONSUMPTION[item.consumo]?.label || item.consumo}${item.pidio_mas ? ' · pidió más' : ''}.`
            }))
        });
    }
    if (doses.length) {
        categories.push({
            key: 'medicamento', title: 'Medicamento', icon: 'capsule', important: false,
            items: doses.map((item) => ({
                time: item.hora_administracion,
                text: `${item.medicamento_nombre} ${item.medicamento_dosis || ''} (horario ${item.horario_programado}): ${item.administrado ? 'administrado' : 'no administrado'}. ${item.observacion}`.replace(/\s+/g, ' ').trim()
            }))
        });
    }
    const supplyItems = supplies.map(supplyAlert).filter(Boolean).map((alert) => ({ time: '', text: alert.message }));
    const pendingItems = pending.map((item) => ({
        time: '', text: `Pendiente de entregar: ${item.descripcion}${item.bloqueante ? ' (necesario para recibirlo)' : ''}.`
    }));
    if (supplyItems.length || pendingItems.length) {
        categories.push({
            key: 'materiales', title: 'Materiales que debe traer la familia', icon: 'basket2', important: false,
            items: [...supplyItems, ...pendingItems]
        });
    }
    return categories;
}

// HU 23 a HU 27 · datos de la entrega.
export function deliveryInput(body = {}) {
    const communicated = body.avisos_comunicados === undefined ? []
        : (Array.isArray(body.avisos_comunicados) ? body.avisos_comunicados : [body.avisos_comunicados]);
    return {
        receptor: text(body, 'receptor'),
        identidad_verificada: body.identidad_verificada === 'on',
        motivo_anticipada: upperText(body.motivo_anticipada, 500),
        avisos_comunicados: [...new Set(communicated.filter((key) => typeof key === 'string'))],
        medicamento_devuelto: body.medicamento_devuelto === 'on',
        dosificador_devuelto: body.dosificador_devuelto === 'on',
        devolucion_observacion: upperText(body.devolucion_observacion, 500),
        acuse_recibido: body.acuse_recibido === 'on',
        dif_funcionario: upperText(body.dif_funcionario, 160),
        dif_folio: upperText(body.dif_folio, 80)
    };
}

// Devuelve los motivos por los que no se puede entregar; vacío significa que la entrega procede.
export function evaluateDelivery({
    data, authorized = [], blockedIds = new Set(), notice = null, window,
    lateRecord = null, summaryKeys = [], medication = null
}) {
    const reasons = [];
    const toDif = data.receptor === 'dif';
    const person = toDif ? null : authorized.find((item) => item.lugar === data.receptor) || null;
    if (toDif) {
        if (!lateRecord?.canalizar_dif) {
            reasons.push('Sólo se entrega al DIF cuando la recogida tardía se documentó con reporte y canalización.');
        }
        if (!data.dif_funcionario || !data.dif_folio) {
            reasons.push('Registra el nombre de quien recibe por el DIF y el folio del reporte.');
        }
    } else if (!SLOT_KEYS.includes(data.receptor) || !person) {
        reasons.push('Selecciona a una de las personas autorizadas para recoger al menor.');
    } else {
        if (blockedIds.has(Number(person.id))) {
            reasons.push(`${person.nombre_completo} tiene una restricción vigente: no se le puede entregar al menor.`);
        }
        if (person.tipo === 'ayudante') {
            if (!notice) {
                reasons.push('Un ayudante sólo puede recogerlo si un tutor avisó hoy que irá él. Registra primero el aviso del tutor.');
            } else if (Number(notice.ayudante_id) !== Number(person.id)) {
                reasons.push(`El aviso de hoy indica que lo recoge ${notice.ayudante_nombre}; a nadie más se le entrega.`);
            }
        }
    }
    if (!data.identidad_verificada) {
        reasons.push(toDif ? 'Confirma que revisaste la credencial de quien recibe por el DIF.'
            : 'Confirma que revisaste la identificación oficial de quien recoge.');
    }
    if (window === 'anticipada' && !data.motivo_anticipada) {
        reasons.push('Antes de las 15:00 es una salida anticipada: escribe el motivo.');
    }
    if (window === 'tardia' && !lateRecord) {
        reasons.push('Después de las 16:00 documenta primero la recogida tardía (aviso, justificación, reporte y DIF).');
    }
    if (summaryKeys.some((key) => !data.avisos_comunicados.includes(key))) {
        reasons.push('Marca cada aviso del día como comunicado: el menor se entrega con todos sus avisos.');
    }
    if (medication?.medicamento_entregado && !data.medicamento_devuelto) {
        reasons.push('Registra la devolución del medicamento: no se queda en la guardería.');
    }
    if (medication?.dosificador_entregado && !data.dosificador_devuelto) {
        reasons.push('Registra la devolución del dosificador.');
    }
    if (!data.acuse_recibido) {
        reasons.push('Falta el acuse de recibido de quien recoge (sustituye la firma o la huella).');
    }
    return { reasons, person };
}

// Consultas compartidas por la ficha, la salida y enfermería.

export async function loadRestrictions(db, childId, today) {
    const [rows] = await db.execute(`
        SELECT r.id, r.autorizado_id, r.motivo, r.documento,
               DATE_FORMAT(r.fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
               DATE_FORMAT(r.fecha_fin, '%Y-%m-%d') AS fecha_fin,
               DATE_FORMAT(r.registrada_at, '%Y-%m-%d') AS registrada_at,
               DATE_FORMAT(r.revocada_at, '%Y-%m-%d %H:%i') AS revocada_at, r.motivo_revocacion,
               a.nombre_completo, a.lugar, a.relacion, (a.baja_at IS NOT NULL) AS persona_de_baja,
               EXISTS(SELECT 1 FROM restricciones_documentos d WHERE d.restriccion_id = r.id) AS tiene_documento,
               u.nombre AS registrada_nombre, u.apellido AS registrada_apellido
        FROM restricciones_autorizado r
        JOIN autorizados_menor a ON a.id = r.autorizado_id
        LEFT JOIN usuarios u ON u.id = r.registrada_por
        WHERE r.menor_id = ? ORDER BY r.id DESC
    `, [childId]);
    return rows.map((row) => ({ ...row, estado: restrictionStatus(row, today) }));
}

// Personas (por id de `autorizados_menor`) con una restricción vigente hoy.
export function blockedPersonIds(restrictions = []) {
    return new Set(restrictions.filter((item) => item.estado === 'vigente').map((item) => Number(item.autorizado_id)));
}

// Recepción aceptada de hoy, su entrega (si ya existe) y su recogida tardía documentada. La entrega y la
// recogida tardía son una por menor y por día. Si hubiera más de una recepción aceptada, se toma la que
// trajo medicamento para exigir su devolución.
export async function loadDeliveryToday(db, childId, date) {
    const [[reception]] = await db.execute(`
        SELECT r.id, TIME_FORMAT(r.hora_operativa, '%H:%i') AS hora_recepcion, r.portador_nombre,
               r.medicamento_nombre, r.medicamento_cantidad, r.medicamento_entregado, r.dosificador_entregado
        FROM recepciones r
        WHERE r.menor_id = ? AND r.fecha_operativa = ? AND r.estado = 'aceptado'
        ORDER BY (r.medicamento_entregado OR r.dosificador_entregado) DESC, r.id LIMIT 1
    `, [childId, date]);
    if (!reception) return { reception: null, delivery: null, late: null };
    const [[delivery]] = await db.execute(`
        SELECT e.id, TIME_FORMAT(e.hora_entrega, '%H:%i') AS hora_entrega, e.horario, e.motivo_anticipada,
               e.receptor_tipo, e.receptor_nombre, e.receptor_relacion, e.identidad_verificada,
               e.identificacion_en_expediente, e.dif_folio, e.avisos_json, e.medicamento_devuelto,
               e.dosificador_devuelto, e.devolucion_observacion, e.acuse_recibido,
               u.nombre AS entregado_nombre, u.apellido AS entregado_apellido
        FROM entregas e LEFT JOIN usuarios u ON u.id = e.entregado_por
        WHERE e.menor_id = ? AND e.fecha_operativa = ? LIMIT 1
    `, [childId, date]);
    const [[late]] = await db.execute(`
        SELECT id, aviso_familia, aviso_por, TIME_FORMAT(aviso_hora, '%H:%i') AS aviso_hora, justificacion,
               justificada, oportunidad_numero, reporte_descripcion, TIME_FORMAT(reporte_hora, '%H:%i') AS reporte_hora,
               canalizar_dif, prueba
        FROM recogidas_tardias WHERE menor_id = ? AND fecha = ? LIMIT 1
    `, [childId, date]);
    return { reception, delivery: delivery ? { ...delivery, avisos: parseNotices(delivery.avisos_json) } : null, late: late || null };
}

// Historial de entregas de un menor, de la más reciente a la más antigua: quién lo recogió cada día y qué
// avisos se le comunicaron (segundo audio, min 23:50–24:30: "tal día vino el tío y le dijimos que no comió bien").
export async function loadDeliveryHistory(db, childId, requestedPage = 1, pageSize = 10) {
    const [[{ total }]] = await db.execute('SELECT COUNT(*) AS total FROM entregas WHERE menor_id = ?', [childId]);
    const totalPages = Math.max(1, Math.ceil(Number(total) / pageSize));
    const page = Math.min(Math.max(1, Number(requestedPage) || 1), totalPages);
    const [rows] = await db.query(`
        SELECT e.id, DATE_FORMAT(e.fecha_operativa, '%Y-%m-%d') AS fecha, TIME_FORMAT(e.hora_entrega, '%H:%i') AS hora,
               e.horario, e.motivo_anticipada, e.receptor_tipo, e.receptor_nombre, e.receptor_relacion,
               e.identidad_verificada, e.dif_folio, e.avisos_json, e.medicamento_devuelto, e.dosificador_devuelto,
               e.acuse_recibido, u.nombre AS entregado_nombre, u.apellido AS entregado_apellido,
               t.oportunidad_numero, t.canalizar_dif
        FROM entregas e
        LEFT JOIN usuarios u ON u.id = e.entregado_por
        LEFT JOIN recogidas_tardias t ON t.id = e.recogida_tardia_id
        WHERE e.menor_id = ?
        ORDER BY e.fecha_operativa DESC, e.id DESC
        LIMIT ? OFFSET ?
    `, [childId, pageSize, (page - 1) * pageSize]);
    return {
        items: rows.map((row) => ({ ...row, avisos: parseNotices(row.avisos_json) })),
        page, totalPages, total: Number(total)
    };
}

function parseNotices(value) {
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// Avisos del tutor registrados hoy; el primero es el último (el que vale).
export async function loadNoticesToday(db, childId, date) {
    const [rows] = await db.execute(`
        SELECT n.id, n.ayudante_id, n.tutor_id, n.medio, TIME_FORMAT(n.hora_aviso, '%H:%i') AS hora_aviso,
               h.nombre_completo AS ayudante_nombre, h.lugar AS ayudante_lugar, h.baja_at AS ayudante_baja,
               t.nombre_completo AS tutor_nombre, u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
        FROM avisos_recogida n
        JOIN autorizados_menor h ON h.id = n.ayudante_id
        JOIN autorizados_menor t ON t.id = n.tutor_id
        LEFT JOIN usuarios u ON u.id = n.registrado_por
        WHERE n.menor_id = ? AND n.fecha = ?
        ORDER BY n.id DESC
    `, [childId, date]);
    return rows;
}

// Oportunidades de retraso usadas por el menor en el año calendario de `date`.
export async function usedLateOpportunities(db, childId, date) {
    const [[row]] = await db.execute(`
        SELECT COUNT(*) AS usadas FROM recogidas_tardias
        WHERE menor_id = ? AND YEAR(fecha) = YEAR(?) AND oportunidad_numero IS NOT NULL
    `, [childId, date]);
    return Number(row.usadas);
}
