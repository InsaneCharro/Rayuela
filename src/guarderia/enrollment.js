import { ageInDays } from './rules.js';
import { GroupAssignmentError, lockTargetGroup } from './groups.js';
import { loadPendingOffer, loadRequest, requestEligibility } from './waitlist.js';

// Sprint 7 · HU 31: cuando la familia acepta la vacante, se completa la ficha del menor y en la misma
// transacción se inscribe en el grupo ofrecido. Sólo procede con 30 días cumplidos, la edad del grupo y la
// vacante vigente (que ya tenía su lugar apartado).

async function loadGroup(db, groupId) {
    const [[group]] = await db.execute(`
        SELECT g.id, g.nombre, g.banda_edad FROM grupos g WHERE g.id = ? LIMIT 1
    `, [groupId]);
    return group || null;
}

// Solicitud con vacante vigente lista para completar la ficha. Lanza GroupAssignmentError si no procede.
export async function loadAcceptedRequest(db, requestId, today) {
    const request = await loadRequest(db, requestId);
    if (!request) throw new GroupAssignmentError('La solicitud ya no existe.');
    if (request.estado !== 'vacante_ofrecida') {
        throw new GroupAssignmentError('La solicitud no tiene una vacante ofrecida vigente.');
    }
    const offer = await loadPendingOffer(db, requestId, today);
    if (!offer) throw new GroupAssignmentError('La vacante ya venció: la solicitud perdió su turno.');
    const group = await loadGroup(db, offer.grupo_id);
    const issue = requestEligibility(request, group, today);
    if (issue) throw new GroupAssignmentError(`Todavía no puede inscribirse: ${issue.toLowerCase()}.`);
    return { request, offer, group };
}

export async function enrollFromWaitlist(db, { requestId, childId, birthDate, actorId, date }) {
    const request = await loadRequest(db, requestId, { lock: true });
    if (!request || request.estado !== 'vacante_ofrecida') {
        throw new GroupAssignmentError('La solicitud ya no tiene una vacante ofrecida.');
    }
    const offer = await loadPendingOffer(db, requestId, date, { lock: true });
    if (!offer) throw new GroupAssignmentError('La vacante ya venció: la solicitud perdió su turno.');
    const days = ageInDays(birthDate, date);
    if (days === null || days < 30) {
        throw new GroupAssignmentError('El menor todavía no cumple 30 días: sólo se inscribe al cumplir la edad de admisión.');
    }
    const target = await lockTargetGroup(db, offer.grupo_id, birthDate, date, {
        newEnrollment: true, excludeOfferId: offer.id
    });
    await db.execute('INSERT INTO inscripciones_grupo (menor_id, grupo_id, asignado_por) VALUES (?, ?, ?)',
        [childId, target.id, actorId]);
    await db.execute(`
        UPDATE ofertas_vacante SET resultado = 'aceptada', cerrada_at = CURRENT_TIMESTAMP, cerrada_por = ?
        WHERE id = ? AND resultado = 'pendiente'
    `, [actorId, offer.id]);
    await db.execute(`
        UPDATE solicitudes_espera SET estado = 'inscrita', menor_id = ?, cerrada_at = CURRENT_TIMESTAMP,
            cerrada_por = ?, motivo_cierre = ?
        WHERE id = ? AND estado = 'vacante_ofrecida'
    `, [childId, actorId, `INSCRITO EN ${target.nombre}`.slice(0, 255), requestId]);
    return target;
}

// Resumen para el aviso del formulario de la ficha.
export async function waitlistFormContext(db, requestId, today) {
    const { request, offer, group } = await loadAcceptedRequest(db, requestId, today);
    return {
        id: request.id, grupo_nombre: group.nombre, vence_el: offer.vence_el,
        contacto: `${request.contacto_nombre} ${request.contacto_apellido_paterno}`.trim()
    };
}
