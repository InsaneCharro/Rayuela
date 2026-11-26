import { upperText } from './text.js';
import { AGE_BANDS, ageBandFor } from './age-bands.js';
import { isWithinAgeLimit } from './cycle.js';
import { eligibleWaiting } from './waitlist.js';

export { AGE_BANDS, ageBandFor };

export function groupInput(body = {}) {
    return {
        nombre: upperText(body.nombre, 100),
        banda_edad: typeof body.banda_edad === 'string' ? body.banda_edad.trim() : '',
        sala_id: /^[1-9]\d*$/.test(String(body.sala_id || '')) ? Number(body.sala_id) : null,
        responsable_id: /^[1-9]\d*$/.test(String(body.responsable_id || '')) ? Number(body.responsable_id) : null
    };
}

export function roomInput(body = {}) {
    const cupo = String(body.cupo ?? '').trim();
    return {
        nombre: upperText(body.nombre, 100),
        cupo: /^(?:[1-9]\d{0,2})$/.test(cupo) ? Number(cupo) : null
    };
}

export function validateRoom(data) {
    if (!data.nombre) return 'Escribe el nombre de la sala.';
    if (!data.cupo) return 'El cupo debe ser un número entero entre 1 y 999.';
    return null;
}

export function validateGroup(data) {
    if (!data.nombre) return 'Escribe el nombre del grupo.';
    if (!AGE_BANDS.some((band) => band.key === data.banda_edad)) return 'Selecciona un rango de edad válido.';
    if (!data.sala_id || !data.responsable_id) return 'Selecciona una sala y un responsable.';
    return null;
}

export function groupAdmissionIssue(enrollment, birthDate, operationDate) {
    if (!enrollment) return 'El menor aún no tiene una inscripción activa en un grupo.';
    if (!enrollment.grupo_activo || !enrollment.sala_activa
        || enrollment.responsable_rol !== 'responsable') {
        return 'El grupo asignado no está disponible o no tiene responsable vigente.';
    }
    if (!isWithinAgeLimit(birthDate, operationDate)) {
        return 'El ciclo en que cumplió cuatro años ya cerró: corresponde su egreso por edad.';
    }
    if (ageBandFor(birthDate, operationDate) !== enrollment.banda_edad) {
        return 'La edad del menor ya no corresponde a su grupo; administración debe reasignarlo.';
    }
    return null;
}

export async function loadActiveEnrollment(db, childId) {
    const [rows] = await db.execute(`
        SELECT i.id, i.grupo_id, g.nombre AS grupo_nombre, g.banda_edad,
               g.activo AS grupo_activo, s.activa AS sala_activa,
               s.nombre AS sala_nombre, u.nombre AS responsable_nombre,
               u.apellido AS responsable_apellido, u.rol AS responsable_rol,
               DATE_FORMAT(i.inicio_at, '%Y-%m-%d') AS fecha_inicio
        FROM inscripciones_grupo i
        JOIN grupos g ON g.id = i.grupo_id
        JOIN salas s ON s.id = g.sala_id
        LEFT JOIN usuarios u ON u.id = g.responsable_id
        WHERE i.menor_id = ? AND i.fin_at IS NULL LIMIT 1
    `, [childId]);
    return rows[0] || null;
}

// Lugares ocupados de una sala: inscripciones activas más vacantes vigentes apartadas para la lista de espera.
const OCCUPIED_SQL = `
    (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos gx ON gx.id = i.grupo_id
     WHERE gx.sala_id = s.id AND i.fin_at IS NULL) AS inscritos,
    (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos gy ON gy.id = o.grupo_id
     WHERE gy.sala_id = s.id AND o.resultado = 'pendiente' AND o.vence_el >= ?) AS apartados`;

// `permanence: false` para una inscripción nueva o un reingreso (menos de cuatro años).
export async function loadGroupOptions(db, birthDate, operationDate, { permanence = true } = {}) {
    const band = ageBandFor(birthDate, operationDate, { permanence });
    if (!band) return [];
    const [rows] = await db.execute(`
        SELECT g.id, g.nombre, g.banda_edad, s.nombre AS sala_nombre,
               s.cupo, u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
               ${OCCUPIED_SQL}
        FROM grupos g JOIN salas s ON s.id = g.sala_id
        JOIN usuarios u ON u.id = g.responsable_id AND u.rol = 'responsable'
        WHERE g.activo = TRUE AND s.activa = TRUE AND g.banda_edad = ?
        ORDER BY g.nombre, g.id
    `, [operationDate, band]);
    return rows.map((row) => ({
        ...row,
        ocupados: Number(row.inscritos) + Number(row.apartados),
        disponible: Number(row.inscritos) + Number(row.apartados) < Number(row.cupo)
    }));
}

export class GroupAssignmentError extends Error {
    constructor(message) {
        super(message);
        this.name = 'GroupAssignmentError';
    }
}

// Ocupación de la sala dentro de una transacción; `excludeOfferId` descuenta la vacante que se está usando.
export async function roomOccupancy(db, roomId, date, { excludeOfferId = null } = {}) {
    const [[row]] = await db.execute(`
        SELECT
            (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
             WHERE g.sala_id = ? AND i.fin_at IS NULL) AS inscritos,
            (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos g ON g.id = o.grupo_id
             WHERE g.sala_id = ? AND o.resultado = 'pendiente' AND o.vence_el >= ? AND o.id <> ?) AS apartados
    `, [roomId, roomId, date, excludeOfferId || 0]);
    return Number(row.inscritos) + Number(row.apartados);
}

// Bloquea y valida el grupo destino: activo, con responsable, rango de edad y cupo. Una inscripción nueva
// (o un reingreso) exige menos de cuatro años; un traslado admite la permanencia hasta el cierre del ciclo.
export async function lockTargetGroup(db, groupId, birthDate, date, { newEnrollment, excludeOfferId = null }) {
    const [[target]] = await db.execute(`
        SELECT g.id, g.nombre, g.banda_edad, g.activo, g.responsable_id, s.id AS sala_id, s.cupo,
               s.activa AS sala_activa, u.rol AS responsable_rol
        FROM grupos g JOIN salas s ON s.id = g.sala_id
        LEFT JOIN usuarios u ON u.id = g.responsable_id
        WHERE g.id = ? FOR UPDATE
    `, [groupId]);
    if (!target || !target.activo || !target.sala_activa || target.responsable_rol !== 'responsable') {
        throw new GroupAssignmentError('Selecciona un grupo activo con responsable vigente.');
    }
    const band = ageBandFor(birthDate, date, { permanence: !newEnrollment });
    if (!band || band !== target.banda_edad) {
        throw new GroupAssignmentError(newEnrollment && !band && ageBandFor(birthDate, date)
            ? 'El menor ya cumplió cuatro años: sólo permanece quien ya estaba inscrito; no admite una inscripción nueva ni un reingreso.'
            : 'La edad del menor no corresponde al rango del grupo.');
    }
    if (await roomOccupancy(db, target.sala_id, date, { excludeOfferId }) >= Number(target.cupo)) {
        throw new GroupAssignmentError('La sala ya alcanzó su cupo (cuentan las vacantes apartadas para la lista de espera).');
    }
    return target;
}

// Regla de la fila (HU 30 y HU 31): si alguien de la lista de espera puede ocupar hoy un lugar del grupo,
// la vacante se le ofrece primero; una inscripción directa o un reingreso no se la salta.
export async function assertNoWaitingQueue(db, target, date) {
    const waiting = await eligibleWaiting(db, target, date);
    if (waiting.length) {
        throw new GroupAssignmentError(`Hay ${waiting.length} ${waiting.length === 1 ? 'solicitud' : 'solicitudes'} en la lista de espera de ${target.nombre} que ya puede ocupar el lugar: ofrece primero la vacante desde Lista de espera.`);
    }
}

export async function assignChildToGroup(pool, { childId, groupId, actorId, reason, date }) {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        const [[child]] = await db.execute(`
            SELECT id, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
            FROM menores WHERE id = ? FOR UPDATE
        `, [childId]);
        if (!child) throw new GroupAssignmentError('El menor ya no existe.');
        const [[withdrawn]] = await db.execute(
            'SELECT id FROM bajas_menor WHERE menor_baja_activa = ? LIMIT 1', [childId]);
        if (withdrawn) {
            throw new GroupAssignmentError('El menor está dado de baja: usa Reinscribir en su ficha para dejar constancia del reingreso.');
        }
        const [[current]] = await db.execute(`
            SELECT id, grupo_id FROM inscripciones_grupo
            WHERE menor_id = ? AND fin_at IS NULL FOR UPDATE
        `, [childId]);
        if (Number(current?.grupo_id) === Number(groupId)) {
            throw new GroupAssignmentError('El menor ya está inscrito en ese grupo.');
        }
        if (current && !upperText(reason, 255)) {
            throw new GroupAssignmentError('Indica el motivo del cambio de grupo.');
        }
        const target = await lockTargetGroup(db, groupId, child.fecha_nacimiento, date, { newEnrollment: !current });
        if (!current) await assertNoWaitingQueue(db, target, date);
        if (current) {
            await db.execute(`
                UPDATE inscripciones_grupo SET fin_at = CURRENT_TIMESTAMP, motivo_fin = ?
                WHERE id = ? AND fin_at IS NULL
            `, [upperText(reason, 255), current.id]);
        }
        await db.execute(`
            INSERT INTO inscripciones_grupo (menor_id, grupo_id, asignado_por)
            VALUES (?, ?, ?)
        `, [childId, groupId, actorId]);
        await db.commit();
        return { transferred: Boolean(current) };
    } catch (error) {
        await db.rollback();
        throw error;
    } finally {
        db.release();
    }
}
