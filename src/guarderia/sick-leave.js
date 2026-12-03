// Reposo por enfermedad (segundo audio, min 12:21–12:31; reglas confirmadas por el usuario el 3 dic 2026).
// Cuando enfermería pide que la familia lo recoja, el menor queda en reposo: la familia avisa los días que no
// asistirá (quién, por qué medio y qué días) y para regresar presenta obligatoriamente el justificante médico o
// el alta. Un día hábil sin asistir y sin aviso es una falta sin aviso: a la tercera del ciclo, administración
// registra una cita con la familia antes de volver a recibirlo.
import { upperText } from './text.js';
import { addDays, cycleEndFor, cycleLabel, cycleStartFor, formatDate } from './cycle.js';

export const ABSENCE_CHANNELS = Object.freeze({
    telefono: 'Llamada telefónica',
    mensaje: 'Mensaje de texto o WhatsApp',
    en_persona: 'En persona',
    correo: 'Correo electrónico'
});
export const UNEXCUSED_LIMIT = 3;
export const MAX_NOTICE_DAYS = 30;
// Hasta el cierre de la recepción el menor todavía puede llegar: el día cuenta como falta después de las 09:00.
const RECEPTION_CLOSE = '09:00:00';

function isDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isWeekday(date) {
    const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
    return day >= 1 && day <= 5;
}

function text(body, key, max = 40) {
    return typeof body[key] === 'string' ? body[key].trim().slice(0, max) : '';
}

export function absenceNoticeInput(body = {}) {
    return {
        persona: text(body, 'aviso_persona', 20),
        medio: text(body, 'aviso_medio', 20),
        desde: text(body, 'aviso_desde', 10),
        hasta: text(body, 'aviso_hasta', 10),
        observacion: upperText(body.aviso_observacion, 500)
    };
}

// `authorized`: tutores y ayudantes vigentes de la ficha. El aviso cubre días posteriores a la salida por
// enfermedad y se registra el día que llama la familia: no borra una falta de un día que ya pasó.
export function validateAbsenceNotice(data, { leave, today, authorized = [] }) {
    if (!leave) return 'El menor no está en reposo por enfermedad.';
    if (!authorized.some((person) => person.lugar === data.persona)) return 'Selecciona al tutor o ayudante que avisó.';
    if (!Object.hasOwn(ABSENCE_CHANNELS, data.medio)) return 'Selecciona por qué medio avisó la familia.';
    if (!isDate(data.desde) || !isDate(data.hasta)) return 'Indica desde y hasta qué día no asistirá.';
    if (data.desde <= leave.inicio) return 'El aviso es para los días posteriores a la salida por enfermedad.';
    if (data.desde < today) return 'El aviso se registra el día que avisa la familia: no puede empezar en un día que ya pasó.';
    if (data.hasta < data.desde) return 'La fecha final del aviso no puede ser anterior a la inicial.';
    if (data.hasta > addDays(data.desde, MAX_NOTICE_DAYS - 1)) {
        return `Un aviso cubre como máximo ${MAX_NOTICE_DAYS} días; si el reposo se prolonga, registra otro.`;
    }
    return null;
}

// Días hábiles de un reposo en que el menor no asistió, nadie avisó y nadie lo llevó (un intento de recepción
// rechazado significa que la familia sí se presentó). `leave.fin` es el día en que terminó (exclusivo).
export function unexcusedAbsences({ leave, notices = [], attempts = [], today, time = '00:00:00', range = null }) {
    if (!leave?.inicio) return [];
    const end = leave.fin || (time > RECEPTION_CLOSE ? addDays(today, 1) : today);
    const attempted = new Set(attempts);
    const days = [];
    for (let day = addDays(leave.inicio, 1); day < end; day = addDays(day, 1)) {
        if (range && (day < range.from || day > range.to)) continue;
        if (!isWeekday(day) || attempted.has(day)) continue;
        if (notices.some((notice) => notice.desde <= day && day <= notice.hasta)) continue;
        days.push(day);
    }
    return days;
}

// Faltas sin aviso de todos los reposos del ciclo en curso.
export function cycleUnexcused({ leaves = [], noticesByLeave = new Map(), attempts = [], today, time }) {
    const range = { from: cycleStartFor(today), to: cycleEndFor(today) };
    return leaves.flatMap((leave) => unexcusedAbsences({
        leave, notices: noticesByLeave.get(String(leave.id)) || [], attempts, today, time, range
    }));
}

// A partir de la tercera falta sin aviso del ciclo, cada falta nueva pide otra cita con la familia.
export function meetingRequired(unexcusedCount, lastMeetingCount = 0) {
    return unexcusedCount >= UNEXCUSED_LIMIT && Number(lastMeetingCount) < unexcusedCount;
}

export function sickLeaveReasons({ leave = null, certificate = false, meeting = null } = {}) {
    const reasons = [];
    if (leave && !certificate) {
        reasons.push(`El menor salió por enfermedad el ${formatDate(leave.inicio)}: para regresar debe presentar el justificante médico o el alta.`);
    }
    if (meeting) {
        reasons.push(`El menor acumula ${meeting.faltas} faltas sin aviso en el ciclo: administración debe registrar la cita con la familia antes de recibirlo.`);
    }
    return reasons;
}

export function meetingInput(body = {}) {
    return {
        fecha: text(body, 'cita_fecha', 10),
        con_quien: upperText(body.cita_con_quien, 160),
        acuerdo: upperText(body.cita_acuerdo, 1000)
    };
}

export function validateMeeting(data, today) {
    if (!isDate(data.fecha) || data.fecha > today) return 'Indica la fecha de la cita (hoy o un día anterior).';
    if (!data.con_quien) return 'Escribe con quién de la familia se habló.';
    if (!data.acuerdo) return 'Escribe el acuerdo de la cita.';
    return null;
}

// Aviso que cubre el día, para la lista y la ficha.
export function noticeCovering(notices = [], day) {
    return notices.find((notice) => notice.desde <= day && day <= notice.hasta) || null;
}

const LEAVE_COLUMNS = `
    r.id, r.menor_id, r.atencion_id, DATE_FORMAT(r.inicio, '%Y-%m-%d') AS inicio,
    DATE_FORMAT(r.fin, '%Y-%m-%d') AS fin, r.cierre, r.justificante_mime,
    a.motivo AS atencion_motivo, a.familiar_avisado`;

// Estado del reposo de un menor: el activo (si hay), sus avisos, sus faltas y las del ciclo, y si hace falta
// la cita con la familia.
export async function loadSickLeaveState(db, childId, today, time) {
    const cycleStart = cycleStartFor(today);
    const [leaves] = await db.execute(`
        SELECT ${LEAVE_COLUMNS}
        FROM reposos_enfermedad r LEFT JOIN enfermeria_atenciones a ON a.id = r.atencion_id
        WHERE r.menor_id = ? AND (r.fin IS NULL OR r.fin >= ?)
        ORDER BY r.inicio, r.id
    `, [childId, cycleStart]);
    const [[meeting]] = await db.execute(`
        SELECT c.faltas, DATE_FORMAT(c.fecha, '%Y-%m-%d') AS fecha, c.con_quien, c.acuerdo,
               u.nombre AS registrada_nombre, u.apellido AS registrada_apellido
        FROM citas_faltas c LEFT JOIN usuarios u ON u.id = c.registrada_por
        WHERE c.menor_id = ? AND c.ciclo = ? ORDER BY c.id DESC LIMIT 1
    `, [childId, cycleLabel(today)]);
    let notices = [];
    let attempts = [];
    if (leaves.length) {
        const [noticeRows] = await db.execute(`
            SELECT n.id, n.reposo_id, n.persona_nombre, n.persona_relacion, n.medio,
                   DATE_FORMAT(n.desde, '%Y-%m-%d') AS desde, DATE_FORMAT(n.hasta, '%Y-%m-%d') AS hasta,
                   n.observacion, DATE_FORMAT(n.registrado_at, '%Y-%m-%d %H:%i') AS registrado_at,
                   u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
            FROM avisos_inasistencia n LEFT JOIN usuarios u ON u.id = n.registrado_por
            WHERE n.reposo_id IN (${leaves.map(() => '?').join(', ')})
            ORDER BY n.desde, n.id
        `, leaves.map((leave) => leave.id));
        notices = noticeRows;
        const [attemptRows] = await db.execute(`
            SELECT DISTINCT DATE_FORMAT(fecha_operativa, '%Y-%m-%d') AS fecha FROM recepciones
            WHERE menor_id = ? AND fecha_operativa >= ?
        `, [childId, leaves[0].inicio < cycleStart ? leaves[0].inicio : cycleStart]);
        attempts = attemptRows.map((row) => row.fecha);
    }
    const noticesByLeave = new Map();
    for (const notice of notices) {
        const key = String(notice.reposo_id);
        if (!noticesByLeave.has(key)) noticesByLeave.set(key, []);
        noticesByLeave.get(key).push(notice);
    }
    const active = leaves.find((leave) => !leave.fin) || null;
    const activeNotices = active ? noticesByLeave.get(String(active.id)) || [] : [];
    const faltasCiclo = cycleUnexcused({ leaves, noticesByLeave, attempts, today, time }).length;
    return {
        activo: active,
        reposos: leaves,
        avisos: activeNotices,
        avisoHoy: noticeCovering(activeNotices, today),
        avisadoHasta: activeNotices.reduce((max, notice) => (notice.hasta > max ? notice.hasta : max), ''),
        faltas: active ? unexcusedAbsences({ leave: active, notices: activeNotices, attempts, today, time }) : [],
        faltasCiclo,
        ultimaCita: meeting || null,
        citaRequerida: meetingRequired(faltasCiclo, meeting?.faltas || 0) ? { faltas: faltasCiclo } : null,
        ciclo: cycleLabel(today)
    };
}

// Reposos activos de todos los menores, para la lista del día: desde cuándo y si hay aviso que cubra hoy.
export async function loadActiveSickLeaves(db, today) {
    const [rows] = await db.execute(`
        SELECT r.menor_id, DATE_FORMAT(r.inicio, '%Y-%m-%d') AS inicio,
               (SELECT DATE_FORMAT(MAX(n.hasta), '%Y-%m-%d') FROM avisos_inasistencia n WHERE n.reposo_id = r.id) AS avisado_hasta,
               EXISTS(SELECT 1 FROM avisos_inasistencia n WHERE n.reposo_id = r.id AND n.desde <= ? AND n.hasta >= ?) AS aviso_hoy
        FROM reposos_enfermedad r WHERE r.fin IS NULL
    `, [today, today]);
    return new Map(rows.map((row) => [String(row.menor_id), row]));
}

// Faltas sin aviso de un día (para el cierre): reposos que lo abarcan, sin aviso y sin intento de recepción.
export async function loadUnexcusedOn(db, date, today, time) {
    const [rows] = await db.execute(`
        SELECT r.id, r.menor_id, DATE_FORMAT(r.inicio, '%Y-%m-%d') AS inicio, DATE_FORMAT(r.fin, '%Y-%m-%d') AS fin,
               m.nombre, m.apellidos, g.nombre AS grupo_nombre
        FROM reposos_enfermedad r
        JOIN menores m ON m.id = r.menor_id
        LEFT JOIN inscripciones_grupo i ON i.menor_id = r.menor_id AND i.fin_at IS NULL
        LEFT JOIN grupos g ON g.id = i.grupo_id
        WHERE r.inicio < ? AND (r.fin IS NULL OR r.fin > ?)
          AND NOT EXISTS (SELECT 1 FROM avisos_inasistencia n WHERE n.reposo_id = r.id AND n.desde <= ? AND n.hasta >= ?)
          AND NOT EXISTS (SELECT 1 FROM recepciones x WHERE x.menor_id = r.menor_id AND x.fecha_operativa = ?)
        ORDER BY m.apellidos, m.nombre
    `, [date, date, date, date, date]);
    return rows.filter((leave) => unexcusedAbsences({
        leave, today, time, range: { from: date, to: date }
    }).length);
}

// Se abre al registrar la decisión de enfermería «se avisa a la familia para recogerlo».
export async function openSickLeave(db, { childId, attentionId, date, actorId }) {
    await db.execute(`
        INSERT INTO reposos_enfermedad (menor_id, atencion_id, inicio, registrado_por)
        SELECT ?, ?, ?, ? FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM reposos_enfermedad WHERE menor_id = ? AND fin IS NULL)
    `, [childId, attentionId, date, actorId, childId]);
}

// Termina con la recepción aceptada que trae el justificante, o con la baja del menor.
export async function closeSickLeave(db, { leaveId, date, closure, receptionId = null, certificate = null, actorId, at = null }) {
    await db.execute(`
        UPDATE reposos_enfermedad
        SET fin = ?, cierre = ?, alta_recepcion_id = ?, justificante_contenido = ?, justificante_mime = ?,
            cerrado_por = ?, cerrado_at = COALESCE(?, CURRENT_TIMESTAMP)
        WHERE id = ? AND fin IS NULL
    `, [date, closure, receptionId, certificate?.content || null, certificate?.mime || null, actorId, at, leaveId]);
}

// La baja o el egreso del menor terminan el reposo abierto, sin justificante.
export async function closeOpenSickLeave(db, { childId, date, actorId, at = null }) {
    await db.execute(`
        UPDATE reposos_enfermedad SET fin = GREATEST(inicio, ?), cierre = 'baja', cerrado_por = ?, cerrado_at = COALESCE(?, CURRENT_TIMESTAMP)
        WHERE menor_id = ? AND fin IS NULL
    `, [date, actorId, at, childId]);
}

// Avisos del inicio de recepción y administración: quién sigue en reposo, las faltas sin aviso de hoy y quién
// necesita la cita con la familia para volver a recibirse.
export async function loadSickLeaveAlerts(db, today, time) {
    const [[active]] = await db.execute('SELECT COUNT(*) AS total FROM reposos_enfermedad WHERE fin IS NULL');
    const [children] = await db.execute(`
        SELECT DISTINCT r.menor_id, m.nombre, m.apellidos FROM reposos_enfermedad r JOIN menores m ON m.id = r.menor_id
        WHERE (r.fin IS NULL OR r.fin >= ?)
          AND NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = r.menor_id)
    `, [cycleStartFor(today)]);
    const meetings = [];
    for (const child of children) {
        const state = await loadSickLeaveState(db, child.menor_id, today, time);
        if (state.citaRequerida) meetings.push({ ...child, faltas: state.citaRequerida.faltas });
    }
    return {
        enReposo: Number(active.total),
        faltasHoy: await loadUnexcusedOn(db, today, today, time),
        citas: meetings
    };
}
