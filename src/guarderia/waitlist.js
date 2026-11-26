import { ageInDays } from './rules.js';
import { addDays, addMonths } from './cycle.js';
import { ageBandFor, bandLabel } from './age-bands.js';
import { TUTOR_RELATIONS } from './authorized-people.js';
import { upperText } from './text.js';

// Sprint 7 · HU 31: preinscripción y lista de espera.
// La reserva se admite desde cuatro meses antes del nacimiento previsto. Cada solicitud pide un grupo y se
// forma en su fila por fecha de solicitud. Una vacante se ofrece al primero de la fila que puede ocupar hoy
// el lugar (nacimiento confirmado, 30 días cumplidos y edad del grupo); a quien todavía no puede se le salta
// sin perder su lugar. La familia tiene 3 días para responder: si rechaza o no contesta, la solicitud pierde
// su turno (decisión del usuario). La vacante ofrecida aparta el cupo mientras está vigente.

export const RESERVATION_MONTHS = 4;
export const OFFER_DAYS = 3;
export const SHIFTS = { matutino: 'MATUTINO (08:00 A 16:00)' };

export const REQUEST_STATUS = {
    en_espera: { label: 'En espera', color: 'warning', open: true },
    vacante_ofrecida: { label: 'Vacante ofrecida', color: 'info', open: true },
    inscrita: { label: 'Inscrita', color: 'success', open: false },
    rechazada: { label: 'Rechazó la vacante', color: 'secondary', open: false },
    vencida: { label: 'No respondió a tiempo', color: 'secondary', open: false },
    cancelada: { label: 'Cancelada', color: 'dark', open: false }
};

function text(body, key) {
    return typeof body[key] === 'string' ? body[key].trim() : '';
}

function validDate(value) {
    return ageInDays(value, value) === 0;
}

export function waitlistInput(body = {}) {
    return {
        nacido: body.nacido === 'si',
        menor_nombre: upperText(body.menor_nombre, 120),
        menor_apellido_paterno: upperText(body.menor_apellido_paterno, 100),
        menor_apellido_materno: upperText(body.menor_apellido_materno, 100),
        fecha_nacimiento: text(body, 'fecha_nacimiento').slice(0, 10),
        contacto_nombre: upperText(body.contacto_nombre, 60),
        contacto_apellido_paterno: upperText(body.contacto_apellido_paterno, 48),
        contacto_apellido_materno: upperText(body.contacto_apellido_materno, 48),
        contacto_relacion: upperText(body.contacto_relacion, 20),
        contacto_telefono: text(body, 'contacto_telefono').replace(/[\s-]/g, '').slice(0, 20),
        grupo_id: /^[1-9]\d*$/.test(text(body, 'grupo_id')) ? Number(body.grupo_id) : null,
        turno: text(body, 'turno'),
        observaciones: upperText(body.observaciones, 500)
    };
}

// Fecha en que el menor podría ingresar: hoy o el día en que cumple 30 días, lo que ocurra después.
export function admissionDate(birthDate, today) {
    const thirtyDays = addDays(birthDate, 30);
    return thirtyDays > today ? thirtyDays : today;
}

export function earliestReservationDate(expectedBirth) {
    return addMonths(expectedBirth, -RESERVATION_MONTHS);
}

// Grupo que corresponde por edad al ingresar, con la regla de inscripción nueva (menos de cuatro años).
export function expectedBand(birthDate, today) {
    return ageBandFor(birthDate, admissionDate(birthDate, today), { permanence: false });
}

export function validateWaitlistRequest(data, today, groups = []) {
    if (!data.contacto_nombre || !data.contacto_apellido_paterno) {
        return 'Escribe el nombre y el apellido paterno de quien solicita el lugar.';
    }
    if (!TUTOR_RELATIONS.includes(data.contacto_relacion)) return 'Selecciona la relación del contacto con el menor.';
    if (!/^\d{10}$/.test(data.contacto_telefono)) return 'El teléfono de contacto debe tener 10 dígitos.';
    if (!validDate(data.fecha_nacimiento)) {
        return data.nacido ? 'Indica la fecha de nacimiento del menor.' : 'Indica la fecha prevista de nacimiento.';
    }
    if (data.nacido) {
        if (data.fecha_nacimiento > today) return 'Un menor que ya nació no puede tener fecha de nacimiento futura.';
        if (!data.menor_nombre || !data.menor_apellido_paterno) return 'Escribe el nombre y el apellido paterno del menor.';
    } else {
        if (data.fecha_nacimiento <= today) {
            return 'Si el menor ya nació, marca "Ya nació" y registra su fecha real de nacimiento.';
        }
        const earliest = earliestReservationDate(data.fecha_nacimiento);
        if (today < earliest) {
            return `La reserva se admite desde cuatro meses antes del nacimiento previsto: a partir del ${earliest}.`;
        }
    }
    if (!Object.hasOwn(SHIFTS, data.turno)) return 'Selecciona el turno.';
    const group = groups.find((item) => Number(item.id) === Number(data.grupo_id));
    if (!group) return 'Selecciona el grupo solicitado.';
    return groupFitError(data.fecha_nacimiento, group, today);
}

export function groupFitError(birthDate, group, today) {
    const band = expectedBand(birthDate, today);
    if (!band) return 'El menor ya cumplió cuatro años: no está en edad de una inscripción nueva.';
    if (band !== group.banda_edad) return `Por su edad al ingresar le corresponde un grupo del rango "${bandLabel(band)}".`;
    return null;
}

// Motivo por el que la solicitud no puede ocupar hoy una vacante del grupo; null si puede.
export function requestEligibility(request, group, date) {
    if (!Number(request.nacido)) return 'Nacimiento sin confirmar';
    const days = ageInDays(request.fecha_nacimiento, date);
    if (days === null || days < 30) return `Cumple 30 días el ${addDays(request.fecha_nacimiento, 30)}`;
    const band = ageBandFor(request.fecha_nacimiento, date, { permanence: false });
    if (!band) return 'Ya cumplió cuatro años';
    if (band !== group.banda_edad) return 'Su edad ya no corresponde a este grupo';
    return null;
}

function byRequestOrder(a, b) {
    return String(a.solicitada_at).localeCompare(String(b.solicitada_at)) || Number(a.id) - Number(b.id);
}

// Primera solicitud en espera del grupo, en orden de solicitud, que puede ocupar hoy la vacante.
export function nextCandidate(requests, group, date) {
    return requests
        .filter((request) => request.estado === 'en_espera' && Number(request.grupo_id) === Number(group.id))
        .sort(byRequestOrder)
        .find((request) => !requestEligibility(request, group, date)) || null;
}

// Posición en la fila de su grupo (1 = primero), contando sólo solicitudes abiertas.
export function queuePositions(requests) {
    const positions = new Map();
    const counters = new Map();
    for (const request of [...requests].filter((item) => REQUEST_STATUS[item.estado]?.open).sort(byRequestOrder)) {
        const key = String(request.grupo_id);
        counters.set(key, (counters.get(key) || 0) + 1);
        positions.set(String(request.id), counters.get(key));
    }
    return positions;
}

export function offerDeadline(today) {
    return addDays(today, OFFER_DAYS);
}

export function birthInput(body = {}) {
    return {
        fecha_nacimiento: text(body, 'fecha_nacimiento').slice(0, 10),
        menor_nombre: upperText(body.menor_nombre, 120),
        menor_apellido_paterno: upperText(body.menor_apellido_paterno, 100),
        menor_apellido_materno: upperText(body.menor_apellido_materno, 100)
    };
}

export function validateBirth(data, today) {
    if (!validDate(data.fecha_nacimiento) || data.fecha_nacimiento > today) {
        return 'Indica la fecha real de nacimiento (no puede ser futura).';
    }
    if (!data.menor_nombre || !data.menor_apellido_paterno) return 'Escribe el nombre y el apellido paterno del menor.';
    return null;
}

// Datos para precargar la ficha del menor cuando la familia acepta la vacante.
export function childDraftFromRequest(request) {
    return {
        nombre: request.menor_nombre || '',
        apellido_paterno: request.menor_apellido_paterno || '',
        apellido_materno: request.menor_apellido_materno || '',
        fecha_nacimiento: request.fecha_nacimiento,
        tutor1_nombre: request.contacto_nombre,
        tutor1_apellido_paterno: request.contacto_apellido_paterno,
        tutor1_apellido_materno: request.contacto_apellido_materno || '',
        tutor1_telefono: request.contacto_telefono,
        tutor1_relacion: request.contacto_relacion
    };
}

// Consultas compartidas con grupos, bajas y la ficha del menor.

const REQUEST_COLUMNS = `
    s.id, s.grupo_id, s.estado, s.nacido, DATE_FORMAT(s.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
    DATE_FORMAT(s.solicitada_at, '%Y-%m-%d %H:%i:%s') AS solicitada_at,
    s.menor_nombre, s.menor_apellido_paterno, s.menor_apellido_materno,
    s.contacto_nombre, s.contacto_apellido_paterno, s.contacto_apellido_materno,
    s.contacto_relacion, s.contacto_telefono, s.turno, s.observaciones, s.menor_id, s.motivo_cierre,
    DATE_FORMAT(s.cerrada_at, '%Y-%m-%d %H:%i') AS cerrada_at`;

export async function loadRequest(db, requestId, { lock = false } = {}) {
    const [[row]] = await db.execute(`
        SELECT ${REQUEST_COLUMNS} FROM solicitudes_espera s WHERE s.id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}
    `, [requestId]);
    return row || null;
}

export async function loadWaitingRequests(db, groupId, { lock = false } = {}) {
    const [rows] = await db.execute(`
        SELECT ${REQUEST_COLUMNS} FROM solicitudes_espera s
        WHERE s.grupo_id = ? AND s.estado = 'en_espera'
        ORDER BY s.solicitada_at, s.id${lock ? ' FOR UPDATE' : ''}
    `, [groupId]);
    return rows;
}

// Solicitudes que podrían ocupar hoy un lugar del grupo: con ellas, un reingreso o una inscripción directa
// tiene que esperar (la vacante se ofrece primero a la fila).
export async function eligibleWaiting(db, group, date) {
    const rows = await loadWaitingRequests(db, group.id);
    return rows.filter((request) => !requestEligibility(request, group, date));
}

// Vacantes no respondidas a tiempo: la oferta vence y la solicitud pierde su turno.
export async function expireOffers(db, today) {
    const [expired] = await db.execute(`
        SELECT o.id, o.solicitud_id FROM ofertas_vacante o
        WHERE o.resultado = 'pendiente' AND o.vence_el < ?
    `, [today]);
    for (const offer of expired) {
        await db.execute(`
            UPDATE ofertas_vacante SET resultado = 'vencida', cerrada_at = CURRENT_TIMESTAMP,
                observacion = 'LA FAMILIA NO RESPONDIÓ EN EL PLAZO'
            WHERE id = ? AND resultado = 'pendiente'
        `, [offer.id]);
        await db.execute(`
            UPDATE solicitudes_espera SET estado = 'vencida', cerrada_at = CURRENT_TIMESTAMP,
                motivo_cierre = 'NO RESPONDIÓ A LA VACANTE EN EL PLAZO'
            WHERE id = ? AND estado = 'vacante_ofrecida'
        `, [offer.solicitud_id]);
    }
    return expired.length;
}

export async function loadPendingOffer(db, requestId, today, { lock = false } = {}) {
    const [[offer]] = await db.execute(`
        SELECT o.id, o.grupo_id, DATE_FORMAT(o.vence_el, '%Y-%m-%d') AS vence_el,
               DATE_FORMAT(o.ofrecida_at, '%Y-%m-%d %H:%i') AS ofrecida_at
        FROM ofertas_vacante o
        WHERE o.solicitud_id = ? AND o.resultado = 'pendiente' AND o.vence_el >= ?
        LIMIT 1${lock ? ' FOR UPDATE' : ''}
    `, [requestId, today]);
    return offer || null;
}
