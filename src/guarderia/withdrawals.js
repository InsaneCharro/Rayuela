import { upperText } from './text.js';
import { ageExit, cycleLabel } from './cycle.js';
import { loadAuthorized } from './authorized-people.js';
import { blockedPersonIds, loadDeliveryToday, loadRestrictions } from './delivery.js';
import { GroupAssignmentError, assertNoWaitingQueue, lockTargetGroup } from './groups.js';

// Sprint 7 · HU 29 (baja), HU 30 (reingreso) y HU 33 (egreso por edad).
// La baja tiene efecto el mismo día, termina la inscripción, bloquea nuevas recepciones y conserva todo el
// expediente. Se documenta con un acuse (casilla en lugar de firma) en el que un tutor acepta que el menor
// se entregó en buenas condiciones. Si el menor está en la guardería, primero se registra su entrega del día.
// El responsable del grupo recibe un aviso sin el motivo ("Juanito ya no va a venir").

export const WITHDRAWAL_REASONS = {
    voluntaria: 'Decisión de la familia',
    preescolar: 'Cambio a preescolar (kínder)',
    domicilio: 'Cambio de domicilio',
    expulsion: 'Expulsión (decisión de administración)',
    otro: 'Otro motivo'
};

export const WITHDRAWAL_TYPES = {
    baja: { label: 'Baja', color: 'danger' },
    egreso_edad: { label: 'Egreso por edad', color: 'secondary' }
};

export const NOTICE_TYPES = {
    baja: { label: 'Baja', icon: 'person-dash' },
    egreso_edad: { label: 'Egreso por edad', icon: 'mortarboard' },
    reingreso: { label: 'Reingreso', icon: 'person-plus' }
};

function text(body, key) {
    return typeof body[key] === 'string' ? body[key].trim() : '';
}

export function withdrawalInput(body = {}) {
    return {
        motivo: text(body, 'motivo_baja'),
        detalle: upperText(body.detalle_baja, 1000),
        acuse_persona: text(body, 'acuse_persona'),
        acuse_aceptado: body.acuse_baja === 'on'
    };
}

export function reasonLabel(withdrawal) {
    return withdrawal.tipo === 'egreso_edad' ? 'Egreso por edad' : (WITHDRAWAL_REASONS[withdrawal.motivo] || withdrawal.motivo);
}

// Devuelve el error o null. `tutors` son los tutores vigentes de la ficha; `blockedIds` las personas con una
// restricción vigente; `exit` es la situación de edad (HU 33) para el egreso.
export function validateWithdrawal(data, { type, tutors = [], blockedIds = new Set(), present = false, exit = null }) {
    if (present) return 'El menor está en la guardería: registra primero su entrega de hoy y después la baja.';
    if (type === 'baja') {
        if (!Object.hasOwn(WITHDRAWAL_REASONS, data.motivo)) return 'Selecciona el motivo de la baja.';
        if (data.motivo === 'otro' && !data.detalle) return 'Describe el motivo de la baja.';
    } else if (!exit) {
        return 'El egreso por edad es para quien cumple cuatro años en este ciclo o ya los cumplió.';
    }
    const person = tutors.find((item) => item.lugar === data.acuse_persona && item.tipo === 'tutor');
    if (!person) {
        return tutors.length ? 'Selecciona al tutor que acepta el acuse.'
            : 'Registra a un tutor en la ficha: el acuse lo acepta un tutor.';
    }
    if (blockedIds.has(Number(person.id))) {
        return `${person.nombre_completo} tiene una restricción vigente: el acuse lo acepta otro tutor.`;
    }
    if (!data.acuse_aceptado) {
        return 'Falta el acuse: marca la casilla con la que la familia acepta que el menor se entregó en buenas condiciones.';
    }
    return null;
}

export function reentryInput(body = {}) {
    return {
        grupo_id: /^[1-9]\d*$/.test(text(body, 'grupo_id')) ? Number(body.grupo_id) : null,
        observacion: upperText(body.observacion_reingreso, 500)
    };
}

export function validateReentry(data) {
    if (!data.grupo_id) return 'Selecciona el grupo del reingreso.';
    if (!data.observacion) return 'Escribe el motivo del reingreso: queda como constancia de la nueva inscripción.';
    return null;
}

// Aviso para el responsable del grupo. La baja no incluye el motivo.
export function responsibleNotice(type, child, groupName, date) {
    const name = `${child.nombre} ${child.apellidos}`.trim();
    if (type === 'reingreso') return `${name} se reincorpora a ${groupName} desde el ${date}.`;
    if (type === 'egreso_edad') return `${name} egresó de ${groupName} por edad el ${date}; ya no asistirá.`;
    return `${name} ya no asistirá a ${groupName}: causó baja el ${date}.`;
}

const WITHDRAWAL_COLUMNS = `
    b.id, b.menor_id, b.tipo, b.motivo, b.detalle, DATE_FORMAT(b.fecha_baja, '%Y-%m-%d') AS fecha_baja,
    b.acuse_aceptado, b.acuse_nombre, b.acuse_relacion, b.ciclo, b.grupo_id, g.nombre AS grupo_nombre,
    DATE_FORMAT(b.reingreso_at, '%Y-%m-%d %H:%i') AS reingreso_at, b.reingreso_observacion,
    gr.nombre AS reingreso_grupo_nombre,
    ur.nombre AS registrada_nombre, ur.apellido AS registrada_apellido,
    ui.nombre AS reingreso_nombre, ui.apellido AS reingreso_apellido`;

const WITHDRAWAL_JOINS = `
    LEFT JOIN grupos g ON g.id = b.grupo_id
    LEFT JOIN inscripciones_grupo ir ON ir.id = b.reingreso_inscripcion_id
    LEFT JOIN grupos gr ON gr.id = ir.grupo_id
    LEFT JOIN usuarios ur ON ur.id = b.registrada_por
    LEFT JOIN usuarios ui ON ui.id = b.reingreso_por`;

// Baja o egreso abierto (sin reingreso) del menor; null si está activo.
export async function loadActiveWithdrawal(db, childId) {
    const [[row]] = await db.execute(`
        SELECT ${WITHDRAWAL_COLUMNS} FROM bajas_menor b ${WITHDRAWAL_JOINS}
        WHERE b.menor_baja_activa = ? LIMIT 1
    `, [childId]);
    return row || null;
}

export async function loadWithdrawalHistory(db, childId) {
    const [rows] = await db.execute(`
        SELECT ${WITHDRAWAL_COLUMNS} FROM bajas_menor b ${WITHDRAWAL_JOINS}
        WHERE b.menor_id = ? ORDER BY b.id DESC
    `, [childId]);
    return rows;
}

export async function notifyResponsible(db, { responsibleId, childId, groupId, type, message }) {
    if (!responsibleId) return;
    await db.execute(`
        INSERT INTO avisos_responsable (responsable_id, menor_id, grupo_id, tipo, mensaje)
        VALUES (?, ?, ?, ?, ?)
    `, [responsibleId, childId, groupId, type, message.slice(0, 255)]);
}

export class WithdrawalError extends Error {
    constructor(message) {
        super(message);
        this.name = 'WithdrawalError';
    }
}

// Registra la baja o el egreso por edad en una transacción. Devuelve el grupo que deja (para avisar de la
// vacante a la lista de espera).
export async function registerWithdrawal(pool, { childId, type, data, actorId, date }) {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        const [[child]] = await db.execute(`
            SELECT id, nombre, apellidos, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
            FROM menores WHERE id = ? FOR UPDATE
        `, [childId]);
        if (!child) throw new WithdrawalError('El menor ya no existe.');
        const [[open]] = await db.execute('SELECT id FROM bajas_menor WHERE menor_baja_activa = ? LIMIT 1', [childId]);
        if (open) throw new WithdrawalError('El menor ya está dado de baja.');
        const [today, tutors, restrictions] = await Promise.all([
            loadDeliveryToday(db, childId, date),
            loadAuthorized(db, childId).then((rows) => rows.filter((person) => person.tipo === 'tutor')),
            loadRestrictions(db, childId, date)
        ]);
        const exit = ageExit(child.fecha_nacimiento, date);
        const error = validateWithdrawal(data, {
            type, tutors, blockedIds: blockedPersonIds(restrictions),
            present: Boolean(today.reception && !today.delivery), exit
        });
        if (error) throw new WithdrawalError(error);
        const person = tutors.find((item) => item.lugar === data.acuse_persona);
        const [[enrollment]] = await db.execute(`
            SELECT i.id, i.grupo_id, g.nombre AS grupo_nombre, g.banda_edad, g.responsable_id
            FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
            WHERE i.menor_id = ? AND i.fin_at IS NULL FOR UPDATE
        `, [childId]);
        const motivo = type === 'egreso_edad' ? 'edad' : data.motivo;
        if (enrollment) {
            await db.execute(`
                UPDATE inscripciones_grupo SET fin_at = CURRENT_TIMESTAMP, motivo_fin = ?
                WHERE id = ? AND fin_at IS NULL
            `, [type === 'egreso_edad' ? 'EGRESO POR EDAD' : `BAJA: ${upperText(WITHDRAWAL_REASONS[motivo])}`, enrollment.id]);
        }
        const detail = type === 'egreso_edad'
            ? (data.detalle || `CUMPLIÓ CUATRO AÑOS EL ${exit.fourthBirthday}; CICLO ${exit.cycle}`)
            : (data.detalle || null);
        const [inserted] = await db.execute(`
            INSERT INTO bajas_menor (menor_id, tipo, motivo, detalle, fecha_baja, acuse_aceptado,
                acuse_autorizado_id, acuse_nombre, acuse_relacion, inscripcion_id, grupo_id, ciclo, registrada_por)
            VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?)
        `, [childId, type, motivo, detail, date, person.id, person.nombre_completo, person.relacion || 'TUTOR',
            enrollment?.id || null, enrollment?.grupo_id || null,
            type === 'egreso_edad' ? exit.cycle : cycleLabel(date), actorId]);
        if (enrollment) {
            await notifyResponsible(db, {
                responsibleId: enrollment.responsable_id, childId, groupId: enrollment.grupo_id, type,
                message: responsibleNotice(type, child, enrollment.grupo_nombre, date)
            });
        }
        await db.commit();
        return {
            id: inserted.insertId, child,
            group: enrollment ? { id: enrollment.grupo_id, nombre: enrollment.grupo_nombre, banda_edad: enrollment.banda_edad } : null
        };
    } catch (error) {
        await db.rollback();
        throw error;
    } finally {
        db.release();
    }
}

// HU 30: reingreso de un menor dado de baja. Comprueba edad (menos de cuatro años), grupo, cupo y la fila de
// la lista de espera; conserva la baja anterior y deja constancia de la nueva inscripción.
export async function reenterChild(pool, { childId, data, actorId, date }) {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        const [[child]] = await db.execute(`
            SELECT id, nombre, apellidos, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
            FROM menores WHERE id = ? FOR UPDATE
        `, [childId]);
        if (!child) throw new WithdrawalError('El menor ya no existe.');
        const [[open]] = await db.execute(
            'SELECT id FROM bajas_menor WHERE menor_baja_activa = ? LIMIT 1 FOR UPDATE', [childId]);
        if (!open) throw new WithdrawalError('El menor no está dado de baja.');
        const error = validateReentry(data);
        if (error) throw new WithdrawalError(error);
        const target = await lockTargetGroup(db, data.grupo_id, child.fecha_nacimiento, date, { newEnrollment: true });
        await assertNoWaitingQueue(db, target, date);
        const [inserted] = await db.execute(
            'INSERT INTO inscripciones_grupo (menor_id, grupo_id, asignado_por) VALUES (?, ?, ?)',
            [childId, target.id, actorId]);
        await db.execute(`
            UPDATE bajas_menor SET reingreso_at = CURRENT_TIMESTAMP, reingreso_por = ?,
                reingreso_inscripcion_id = ?, reingreso_observacion = ?
            WHERE id = ? AND reingreso_at IS NULL
        `, [actorId, inserted.insertId, data.observacion, open.id]);
        await notifyResponsible(db, {
            responsibleId: target.responsable_id, childId, groupId: target.id, type: 'reingreso',
            message: responsibleNotice('reingreso', child, target.nombre, date)
        });
        await db.commit();
        return { child, group: target };
    } catch (error) {
        await db.rollback();
        throw error;
    } finally {
        db.release();
    }
}

export function isFlowError(error) {
    return error instanceof WithdrawalError || error instanceof GroupAssignmentError;
}
