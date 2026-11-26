import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { AGE_BANDS, bandLabel } from '../guarderia/age-bands.js';
import { TUTOR_RELATIONS } from '../guarderia/authorized-people.js';
import { formatDate } from '../guarderia/cycle.js';
import { GroupAssignmentError, roomOccupancy } from '../guarderia/groups.js';
import {
    OFFER_DAYS, REQUEST_STATUS, RESERVATION_MONTHS, SHIFTS, birthInput, earliestReservationDate, expireOffers,
    groupFitError, loadRequest, loadWaitingRequests, nextCandidate, offerDeadline, queuePositions,
    requestEligibility, validateBirth, validateWaitlistRequest, waitlistInput
} from '../guarderia/waitlist.js';
import { upperText } from '../guarderia/text.js';

// Sprint 7 · HU 31: preinscripción y lista de espera. Sólo administrador.

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function flash(req, type, message) {
    req.session.flash = { type, message };
}

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Se requiere permiso de administrador.');
}

function childName(request) {
    return request.menor_nombre
        ? [request.menor_nombre, request.menor_apellido_paterno, request.menor_apellido_materno].filter(Boolean).join(' ')
        : `Bebé por nacer de ${request.contacto_nombre} ${request.contacto_apellido_paterno}`;
}

async function loadActiveGroups(db, today) {
    const [groups] = await db.execute(`
        SELECT g.id, g.nombre, g.banda_edad, s.id AS sala_id, s.nombre AS sala_nombre, s.cupo,
               (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos gx ON gx.id = i.grupo_id
                WHERE gx.sala_id = s.id AND i.fin_at IS NULL) AS inscritos,
               (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos gy ON gy.id = o.grupo_id
                WHERE gy.sala_id = s.id AND o.resultado = 'pendiente' AND o.vence_el >= ?) AS apartados
        FROM grupos g JOIN salas s ON s.id = g.sala_id
        JOIN usuarios u ON u.id = g.responsable_id AND u.rol = 'responsable'
        WHERE g.activo = TRUE AND s.activa = TRUE
        ORDER BY FIELD(g.banda_edad, 'BEBES', 'UNO_DOS', 'DOS_TRES', 'TRES_CUATRO'), g.nombre
    `, [today]);
    return groups.map((group) => ({
        ...group, libres: Math.max(0, Number(group.cupo) - Number(group.inscritos) - Number(group.apartados))
    }));
}

export default function createWaitlistRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    router.use('/lista-espera', adminOnly, (req, res, next) => {
        res.locals.estadosSolicitud = REQUEST_STATUS;
        res.locals.turnos = SHIFTS;
        res.locals.relacionesTutor = TUTOR_RELATIONS;
        res.locals.diasRespuesta = OFFER_DAYS;
        res.locals.mesesReserva = RESERVATION_MONTHS;
        res.locals.nombreSolicitud = childName;
        res.locals.fechaLegible = formatDate;
        res.locals.etiquetaBanda = bandLabel;
        next();
    });

    router.get('/lista-espera', async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            await expireOffers(pool, today);
            const groups = await loadActiveGroups(pool, today);
            const [requests] = await pool.execute(`
                SELECT s.id, s.grupo_id, s.estado, s.nacido, DATE_FORMAT(s.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
                       DATE_FORMAT(s.solicitada_at, '%Y-%m-%d %H:%i:%s') AS solicitada_at,
                       s.menor_nombre, s.menor_apellido_paterno, s.menor_apellido_materno,
                       s.contacto_nombre, s.contacto_apellido_paterno, s.contacto_apellido_materno,
                       s.contacto_relacion, s.contacto_telefono, s.turno, s.observaciones, s.menor_id,
                       s.motivo_cierre, DATE_FORMAT(s.cerrada_at, '%Y-%m-%d %H:%i') AS cerrada_at,
                       g.nombre AS grupo_nombre, g.banda_edad,
                       DATE_FORMAT(o.vence_el, '%Y-%m-%d') AS oferta_vence,
                       DATE_FORMAT(o.ofrecida_at, '%Y-%m-%d %H:%i') AS oferta_fecha,
                       u.nombre AS registrada_nombre, u.apellido AS registrada_apellido
                FROM solicitudes_espera s
                JOIN grupos g ON g.id = s.grupo_id
                LEFT JOIN ofertas_vacante o ON o.solicitud_id = s.id AND o.resultado = 'pendiente'
                LEFT JOIN usuarios u ON u.id = s.registrada_por
                WHERE s.estado IN ('en_espera', 'vacante_ofrecida') OR s.cerrada_at >= DATE_SUB(?, INTERVAL 60 DAY)
                ORDER BY s.solicitada_at, s.id
            `, [today]);
            const positions = queuePositions(requests);
            const open = requests.filter((request) => REQUEST_STATUS[request.estado].open).map((request) => {
                const group = groups.find((item) => Number(item.id) === Number(request.grupo_id))
                    || { id: request.grupo_id, banda_edad: request.banda_edad };
                return {
                    ...request, posicion: positions.get(String(request.id)),
                    impedimento: request.estado === 'en_espera' ? requestEligibility(request, group, today) : null,
                    ajusteGrupo: request.estado === 'en_espera' ? groupFitError(request.fecha_nacimiento, group, today) : null
                };
            });
            const queues = groups.map((group) => ({
                ...group,
                solicitudes: open.filter((request) => Number(request.grupo_id) === Number(group.id)),
                siguiente: nextCandidate(open, group, today)
            }));
            const borrador = req.session.formEspera || null;
            delete req.session.formEspera;
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/lista-espera', {
                title: 'Lista de espera', activePage: 'lista-espera', usuarioActual: req.session.usuario,
                queues, groups, bandas: AGE_BANDS, cerradas: requests.filter((request) => !REQUEST_STATUS[request.estado].open).reverse(),
                sinGrupoActivo: open.filter((request) => !groups.some((group) => Number(group.id) === Number(request.grupo_id))),
                borrador, today, reservaDesde: earliestReservationDate, flash: message
            });
        } catch (error) {
            console.error('Error al cargar la lista de espera:', error);
            return res.status(500).send('No fue posible cargar la lista de espera.');
        }
    });

    // Nueva preinscripción: se forma al final de la fila del grupo solicitado.
    router.post('/lista-espera', requireCsrf, async (req, res) => {
        const data = waitlistInput(req.body);
        try {
            const today = localOperationTime(now()).date;
            const groups = await loadActiveGroups(pool, today);
            const error = validateWaitlistRequest(data, today, groups);
            if (error) {
                req.session.formEspera = data;
                flash(req, 'danger', error);
                return res.redirect('/guarderia/lista-espera#nueva-solicitud');
            }
            await pool.execute(`
                INSERT INTO solicitudes_espera (grupo_id, turno, nacido, fecha_nacimiento, menor_nombre,
                    menor_apellido_paterno, menor_apellido_materno, contacto_nombre, contacto_apellido_paterno,
                    contacto_apellido_materno, contacto_relacion, contacto_telefono, observaciones, registrada_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [data.grupo_id, data.turno, data.nacido, data.fecha_nacimiento, data.menor_nombre || null,
                data.menor_apellido_paterno || null, data.menor_apellido_materno || null, data.contacto_nombre,
                data.contacto_apellido_paterno, data.contacto_apellido_materno || null, data.contacto_relacion,
                data.contacto_telefono, data.observaciones || null, req.session.usuario.id]);
            const group = groups.find((item) => Number(item.id) === data.grupo_id);
            flash(req, 'success', `Solicitud registrada en la fila de ${group.nombre}. Se le ofrecerá una vacante en orden de solicitud cuando pueda ocuparla.`);
            return res.redirect('/guarderia/lista-espera');
        } catch (error) {
            console.error('Error al registrar la solicitud:', error);
            return res.status(500).send('No fue posible registrar la solicitud.');
        }
    });

    // Ofrece la vacante libre del grupo al primero de su fila que puede ocuparla hoy.
    router.post('/lista-espera/grupos/:groupId/ofrecer', requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.groupId);
        if (!groupId) return res.status(404).send('Grupo no encontrado.');
        const today = localOperationTime(now()).date;
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            await expireOffers(db, today);
            const [[group]] = await db.execute(`
                SELECT g.id, g.nombre, g.banda_edad, g.activo, s.id AS sala_id, s.cupo, s.activa AS sala_activa,
                       u.rol AS responsable_rol
                FROM grupos g JOIN salas s ON s.id = g.sala_id LEFT JOIN usuarios u ON u.id = g.responsable_id
                WHERE g.id = ? FOR UPDATE
            `, [groupId]);
            if (!group || !group.activo || !group.sala_activa || group.responsable_rol !== 'responsable') {
                throw new GroupAssignmentError('El grupo no está activo o no tiene responsable vigente.');
            }
            await db.execute('SELECT id FROM salas WHERE id = ? FOR UPDATE', [group.sala_id]);
            if (await roomOccupancy(db, group.sala_id, today) >= Number(group.cupo)) {
                throw new GroupAssignmentError(`${group.nombre} no tiene lugares libres (cuentan las vacantes ya ofrecidas).`);
            }
            const candidate = nextCandidate(await loadWaitingRequests(db, groupId, { lock: true }), group, today);
            if (!candidate) {
                throw new GroupAssignmentError(`Nadie en la fila de ${group.nombre} puede ocupar hoy el lugar (nacimiento sin confirmar, menos de 30 días u otra edad).`);
            }
            const deadline = offerDeadline(today);
            await db.execute(`
                INSERT INTO ofertas_vacante (solicitud_id, grupo_id, vence_el, ofrecida_por) VALUES (?, ?, ?, ?)
            `, [candidate.id, groupId, deadline, req.session.usuario.id]);
            await db.execute(`
                UPDATE solicitudes_espera SET estado = 'vacante_ofrecida' WHERE id = ? AND estado = 'en_espera'
            `, [candidate.id]);
            await db.commit();
            flash(req, 'success', `Vacante de ${group.nombre} ofrecida a ${candidate.contacto_nombre} ${candidate.contacto_apellido_paterno} (${candidate.contacto_relacion}, tel. ${candidate.contacto_telefono}) para ${childName(candidate)}. Tiene hasta el ${formatDate(deadline)} para responder.`);
        } catch (error) {
            await db.rollback();
            if (!(error instanceof GroupAssignmentError)) {
                console.error('Error al ofrecer la vacante:', error);
                return res.status(500).send('No fue posible ofrecer la vacante.');
            }
            flash(req, 'warning', error.message);
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/lista-espera');
    });

    // Cierra la solicitud: rechazó la vacante o la familia la cancela. En ambos casos pierde su turno.
    async function closeRequest(req, res, { status, allowed, reason, offerNote }) {
        const requestId = positiveId(req.params.id);
        if (!requestId) return res.status(404).send('Solicitud no encontrada.');
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const request = await loadRequest(db, requestId, { lock: true });
            if (!request || !allowed.includes(request.estado)) {
                throw new GroupAssignmentError('La solicitud ya no está abierta en ese estado.');
            }
            await db.execute(`
                UPDATE ofertas_vacante SET resultado = 'rechazada', cerrada_at = CURRENT_TIMESTAMP, cerrada_por = ?,
                    observacion = ?
                WHERE solicitud_id = ? AND resultado = 'pendiente'
            `, [req.session.usuario.id, offerNote, requestId]);
            await db.execute(`
                UPDATE solicitudes_espera SET estado = ?, cerrada_at = CURRENT_TIMESTAMP, cerrada_por = ?, motivo_cierre = ?
                WHERE id = ?
            `, [status, req.session.usuario.id, reason.slice(0, 255), requestId]);
            await db.commit();
            flash(req, 'success', status === 'rechazada'
                ? 'Vacante rechazada: la solicitud perdió su turno y el lugar puede ofrecerse al siguiente de la fila.'
                : 'Solicitud cancelada; queda en el historial.');
        } catch (error) {
            await db.rollback();
            if (!(error instanceof GroupAssignmentError)) {
                console.error('Error al cerrar la solicitud:', error);
                return res.status(500).send('No fue posible actualizar la solicitud.');
            }
            flash(req, 'warning', error.message);
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/lista-espera');
    }

    router.post('/lista-espera/:id/rechazar', requireCsrf, (req, res) => closeRequest(req, res, {
        status: 'rechazada', allowed: ['vacante_ofrecida'],
        reason: `RECHAZÓ LA VACANTE${upperText(req.body.motivo, 200) ? `: ${upperText(req.body.motivo, 200)}` : ''}`,
        offerNote: 'LA FAMILIA RECHAZÓ LA VACANTE'
    }));

    router.post('/lista-espera/:id/cancelar', requireCsrf, (req, res) => {
        const reason = upperText(req.body.motivo, 200);
        if (!reason) {
            flash(req, 'danger', 'Escribe el motivo de la cancelación.');
            return res.redirect('/guarderia/lista-espera');
        }
        return closeRequest(req, res, {
            status: 'cancelada', allowed: ['en_espera', 'vacante_ofrecida'],
            reason: `CANCELADA: ${reason}`, offerNote: 'SOLICITUD CANCELADA'
        });
    });

    // Al nacer el bebé se registra su fecha real y su nombre; conserva su lugar en la fila.
    router.post('/lista-espera/:id/nacimiento', requireCsrf, async (req, res) => {
        const requestId = positiveId(req.params.id);
        if (!requestId) return res.status(404).send('Solicitud no encontrada.');
        const data = birthInput(req.body);
        try {
            const today = localOperationTime(now()).date;
            const error = validateBirth(data, today);
            if (error) {
                flash(req, 'danger', error);
                return res.redirect('/guarderia/lista-espera');
            }
            const [result] = await pool.execute(`
                UPDATE solicitudes_espera SET nacido = TRUE, fecha_nacimiento = ?, menor_nombre = ?,
                    menor_apellido_paterno = ?, menor_apellido_materno = ?
                WHERE id = ? AND nacido = FALSE AND estado = 'en_espera'
            `, [data.fecha_nacimiento, data.menor_nombre, data.menor_apellido_paterno,
                data.menor_apellido_materno || null, requestId]);
            flash(req, result.affectedRows ? 'success' : 'warning', result.affectedRows
                ? 'Nacimiento registrado. La solicitud conserva su lugar y podrá recibir una vacante al cumplir 30 días.'
                : 'La solicitud ya tenía el nacimiento registrado o no está en espera.');
            return res.redirect('/guarderia/lista-espera');
        } catch (error) {
            console.error('Error al registrar el nacimiento:', error);
            return res.status(500).send('No fue posible registrar el nacimiento.');
        }
    });

    // Cambia el grupo solicitado cuando el menor ya no corresponde por edad; conserva su fecha de solicitud.
    router.post('/lista-espera/:id/grupo', requireCsrf, async (req, res) => {
        const requestId = positiveId(req.params.id);
        const groupId = positiveId(req.body.grupo_id);
        if (!requestId || !groupId) return res.status(400).send('Solicitud o grupo inválido.');
        try {
            const today = localOperationTime(now()).date;
            const request = await loadRequest(pool, requestId);
            const group = (await loadActiveGroups(pool, today)).find((item) => Number(item.id) === groupId);
            const error = !request || request.estado !== 'en_espera' ? 'Sólo se cambia el grupo de una solicitud en espera.'
                : !group ? 'Selecciona un grupo activo.' : groupFitError(request.fecha_nacimiento, group, today);
            if (error) {
                flash(req, 'danger', error);
                return res.redirect('/guarderia/lista-espera');
            }
            await pool.execute("UPDATE solicitudes_espera SET grupo_id = ? WHERE id = ? AND estado = 'en_espera'",
                [groupId, requestId]);
            flash(req, 'success', `Solicitud movida a la fila de ${group.nombre}; conserva su fecha de solicitud.`);
            return res.redirect('/guarderia/lista-espera');
        } catch (error) {
            console.error('Error al cambiar el grupo solicitado:', error);
            return res.status(500).send('No fue posible cambiar el grupo.');
        }
    });

    return router;
}
