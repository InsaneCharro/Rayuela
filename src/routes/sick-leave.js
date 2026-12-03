// Reposo por enfermedad (segundo audio, min 12:21–12:31): avisos de inasistencia de la familia, la cita con la
// familia a partir de la tercera falta sin aviso del ciclo y el justificante médico con que regresó el menor.
import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { loadAuthorized } from '../guarderia/authorized-people.js';
import {
    ABSENCE_CHANNELS, absenceNoticeInput, loadSickLeaveState, meetingInput, validateAbsenceNotice, validateMeeting
} from '../guarderia/sick-leave.js';
import { plural } from '../guarderia/text.js';
import { formatDate } from '../guarderia/cycle.js';

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function receptionStaff(req, res, next) {
    return ['administrador', 'operador'].includes(req.session.usuario?.rol)
        ? next() : res.status(403).send('Sólo recepción y administración registran los avisos de la familia.');
}

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Sólo administración registra la cita con la familia.');
}

export default function createSickLeaveRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();
    const back = (childId) => `/guarderia/menores/${childId}#reposo-heading`;
    const flash = (req, type, message) => { req.session.flash = { type, message }; };

    // Bloquea la ficha y carga el estado del reposo con la hora de la operación.
    async function lockedState(connection, childId) {
        const [[child]] = await connection.execute(
            'SELECT id, nombre FROM menores WHERE id = ? FOR UPDATE', [childId]);
        if (!child) return null;
        const operation = localOperationTime(now());
        const state = await loadSickLeaveState(connection, childId, operation.date, operation.time);
        return { child, operation, state };
    }

    router.post('/menores/:id/avisos-inasistencia', receptionStaff, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = absenceNoticeInput(req.body);
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const locked = await lockedState(connection, childId);
            if (!locked) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const { child, operation, state } = locked;
            const authorized = await loadAuthorized(connection, childId);
            const error = validateAbsenceNotice(data, { leave: state.activo, today: operation.date, authorized });
            if (error) {
                await connection.rollback();
                req.session.formAvisoInasistencia = { menorId: childId, data };
                flash(req, 'warning', error);
                return res.redirect(back(childId));
            }
            const person = authorized.find((item) => item.lugar === data.persona);
            await connection.execute(`
                INSERT INTO avisos_inasistencia (reposo_id, menor_id, persona_lugar, persona_nombre, persona_relacion,
                    medio, desde, hasta, observacion, registrado_por, registrado_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [state.activo.id, childId, person.lugar, person.nombre_completo, person.relacion || null,
                data.medio, data.desde, data.hasta, data.observacion || null, req.session.usuario.id,
                `${operation.date} ${operation.time}`]);
            await connection.commit();
            const range = data.desde === data.hasta
                ? `el ${formatDate(data.desde)}` : `del ${formatDate(data.desde)} al ${formatDate(data.hasta)}`;
            flash(req, 'success', `${child.nombre}: quedó el aviso de ${person.nombre_completo} (${ABSENCE_CHANNELS[data.medio]}) de que no asistirá ${range}.`);
            return res.redirect(back(childId));
        } catch (error) {
            await connection.rollback();
            console.error('Error al registrar el aviso de inasistencia:', error);
            return res.status(500).send('No fue posible registrar el aviso.');
        } finally {
            connection.release();
        }
    });

    router.post('/menores/:id/cita-faltas', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = meetingInput(req.body);
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const locked = await lockedState(connection, childId);
            if (!locked) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const { child, operation, state } = locked;
            const error = state.citaRequerida ? validateMeeting(data, operation.date)
                : 'El menor no tiene faltas sin aviso pendientes de cita.';
            if (error) {
                await connection.rollback();
                req.session.formCitaFaltas = { menorId: childId, data };
                flash(req, 'warning', error);
                return res.redirect(back(childId));
            }
            await connection.execute(`
                INSERT INTO citas_faltas (menor_id, ciclo, faltas, fecha, con_quien, acuerdo, registrada_por, registrada_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [childId, state.ciclo, state.faltasCiclo, data.fecha, data.con_quien, data.acuerdo, req.session.usuario.id,
                `${operation.date} ${operation.time}`]);
            await connection.commit();
            flash(req, 'success', `${child.nombre}: quedó la cita con la familia por ${state.faltasCiclo} ${plural(state.faltasCiclo, 'falta', 'faltas')} sin aviso; la recepción ya puede recibirlo.`);
            return res.redirect(back(childId));
        } catch (error) {
            await connection.rollback();
            console.error('Error al registrar la cita con la familia:', error);
            return res.status(500).send('No fue posible registrar la cita.');
        } finally {
            connection.release();
        }
    });

    // El justificante es un documento médico: sólo administración lo consulta, igual que los documentos de inscripción.
    router.get('/menores/:id/reposos/:reposoId/justificante', adminOnly, async (req, res) => {
        const childId = positiveId(req.params.id);
        const leaveId = positiveId(req.params.reposoId);
        if (!childId || !leaveId) return res.status(404).send('Justificante no encontrado.');
        try {
            const [[row]] = await pool.execute(`
                SELECT justificante_contenido AS contenido, justificante_mime AS mime FROM reposos_enfermedad
                WHERE id = ? AND menor_id = ? AND justificante_contenido IS NOT NULL LIMIT 1
            `, [leaveId, childId]);
            if (!row) return res.status(404).send('Justificante no encontrado.');
            const extension = row.mime === 'application/pdf' ? 'pdf' : 'webp';
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `inline; filename="justificante-${leaveId}.${extension}"`);
            return res.type(row.mime).send(row.contenido);
        } catch (error) {
            console.error('Error al descargar el justificante:', error);
            return res.status(500).send('No fue posible descargar el justificante.');
        }
    });

    return router;
}
