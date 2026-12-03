import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { AGE_EXIT_STATUS, addDays, ageExit, cycleEndFor, cycleLabel, formatDate } from '../guarderia/cycle.js';
import {
    NOTICE_TYPES, SCHEDULE_DEFAULT_DAYS, SCHEDULE_MAX_DAYS, WITHDRAWAL_REASONS, WITHDRAWAL_TYPES, cancelScheduledWithdrawal, isFlowError, loadActiveSchedules,
    reasonLabel, reenterChild, reentryInput, registerWithdrawal, scheduleInput, scheduleStatus, scheduleWithdrawal,
    withdrawalInput
} from '../guarderia/withdrawals.js';
import { eligibleWaiting } from '../guarderia/waitlist.js';

// Sprint 7 · HU 29 (baja), HU 30 (reingreso) y HU 33 (egreso por edad). Sólo administrador; el responsable
// del grupo recibe el aviso y lo marca como enterado.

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

function responsibleOnly(req, res, next) {
    return req.session.usuario?.rol === 'responsable'
        ? next() : res.status(403).send('Se requiere una cuenta responsable de grupo.');
}

export default function createWithdrawalsRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    router.use((req, res, next) => {
        res.locals.motivosBaja = WITHDRAWAL_REASONS;
        res.locals.tiposBaja = WITHDRAWAL_TYPES;
        res.locals.tiposAvisoResponsable = NOTICE_TYPES;
        res.locals.estadosEgreso = AGE_EXIT_STATUS;
        res.locals.fechaLegible = formatDate;
        res.locals.motivoBaja = reasonLabel;
        // Fechas del formulario de baja programada: desde mañana y hasta 90 días; se sugiere el aviso de 15 días.
        const today = localOperationTime(now()).date;
        res.locals.fechaMinimaBaja = addDays(today, 1);
        res.locals.fechaMaximaBaja = addDays(today, SCHEDULE_MAX_DAYS);
        res.locals.fechaSugeridaBaja = addDays(today, SCHEDULE_DEFAULT_DAYS);
        next();
    });

    // Bajas y egresos registrados, y menores que egresan por edad al cierre del ciclo (HU 29 y HU 33).
    router.get('/bajas', adminOnly, async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            const [candidates] = await pool.execute(`
                SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
                       DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
                       g.nombre AS grupo_nombre
                FROM menores m
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                WHERE NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id)
                  AND DATE_ADD(m.fecha_nacimiento, INTERVAL 4 YEAR) <= ?
                ORDER BY m.fecha_nacimiento, m.apellidos, m.nombre
            `, [cycleEndFor(today)]);
            const [withdrawals] = await pool.query(`
                SELECT b.id, b.menor_id, b.tipo, b.motivo, b.detalle, DATE_FORMAT(b.fecha_baja, '%Y-%m-%d') AS fecha_baja,
                       b.acuse_nombre, b.ciclo, DATE_FORMAT(b.reingreso_at, '%Y-%m-%d') AS reingreso_at,
                       m.nombre, m.apellidos, g.nombre AS grupo_nombre,
                       u.nombre AS registrada_nombre, u.apellido AS registrada_apellido
                FROM bajas_menor b
                JOIN menores m ON m.id = b.menor_id
                LEFT JOIN grupos g ON g.id = b.grupo_id
                LEFT JOIN usuarios u ON u.id = b.registrada_por
                ORDER BY (b.reingreso_at IS NULL) DESC, b.fecha_baja DESC, b.id DESC
                LIMIT 300
            `);
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/bajas', {
                title: 'Bajas y egresos', activePage: 'bajas', usuarioActual: req.session.usuario,
                egresos: candidates.map((child) => ({ ...child, egreso: ageExit(child.fecha_nacimiento, today) }))
                    .filter((child) => child.egreso),
                abiertas: withdrawals.filter((row) => !row.reingreso_at),
                cerradas: withdrawals.filter((row) => row.reingreso_at),
                programadas: (await loadActiveSchedules(pool)).map((row) => ({ ...row, estado: scheduleStatus(row, today) })),
                ciclo: cycleLabel(today), cierreCiclo: cycleEndFor(today), today, flash: message
            });
        } catch (error) {
            console.error('Error al cargar bajas y egresos:', error);
            return res.status(500).send('No fue posible cargar las bajas y egresos.');
        }
    });

    async function withdraw(req, res, type) {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = withdrawalInput(req.body);
        const back = `/guarderia/menores/${childId}#continuidad-heading`;
        const operation = localOperationTime(now());
        const date = operation.date;
        try {
            const { child, group } = await registerWithdrawal(pool, {
                childId, type, data, actorId: req.session.usuario.id, date, at: `${date} ${operation.time}`
            });
            let vacancy = '';
            if (group) {
                const waiting = await eligibleWaiting(pool, group, date);
                vacancy = waiting.length
                    ? ` Se liberó un lugar en ${group.nombre} y hay ${waiting.length} ${waiting.length === 1 ? 'solicitud' : 'solicitudes'} en espera que ya puede ocuparlo: ofrece la vacante desde Lista de espera.`
                    : ` Se avisó al responsable de ${group.nombre}.`;
            }
            flash(req, 'success', `${child.nombre} ${child.apellidos}: ${type === 'egreso_edad' ? 'egreso por edad registrado' : 'baja registrada'} el ${date}. Ya no puede recibirse; su expediente se conserva.${vacancy}`);
        } catch (error) {
            if (!isFlowError(error)) {
                console.error('Error al registrar la baja:', error);
                return res.status(500).send('No fue posible registrar la baja.');
            }
            req.session.formBaja = { menorId: childId, tipo: type, data };
            flash(req, 'danger', error.message);
        }
        return res.redirect(back);
    }

    router.post('/menores/:id/baja', adminOnly, requireCsrf, (req, res) => withdraw(req, res, 'baja'));
    router.post('/menores/:id/egreso', adminOnly, requireCsrf, (req, res) => withdraw(req, res, 'egreso_edad'));

    // Baja programada con aviso previo: el menor sigue asistiendo hasta la fecha y su responsable recibe el aviso.
    router.post('/menores/:id/baja-programada', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = scheduleInput(req.body);
        try {
            const { child, fecha } = await scheduleWithdrawal(pool, {
                childId, data, actorId: req.session.usuario.id, date: localOperationTime(now()).date
            });
            flash(req, 'success', `Baja programada: ${child.nombre} ${child.apellidos} asistirá hasta el día anterior al ${fecha}. Se avisó a su responsable.`);
        } catch (error) {
            if (!isFlowError(error)) {
                console.error('Error al programar la baja:', error);
                return res.status(500).send('No fue posible programar la baja.');
            }
            req.session.formBajaProgramada = { menorId: childId, data };
            flash(req, 'danger', error.message);
        }
        return res.redirect(`/guarderia/menores/${childId}#continuidad-heading`);
    });

    router.post('/menores/:id/baja-programada/cancelar', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        try {
            const { child, fecha } = await cancelScheduledWithdrawal(pool, {
                childId, reason: req.body.motivo_cancelacion, actorId: req.session.usuario.id
            });
            flash(req, 'success', `Se canceló la baja programada del ${fecha}: ${child.nombre} ${child.apellidos} sigue asistiendo. Se avisó a su responsable.`);
        } catch (error) {
            if (!isFlowError(error)) {
                console.error('Error al cancelar la baja programada:', error);
                return res.status(500).send('No fue posible cancelar la baja programada.');
            }
            flash(req, 'danger', error.message);
        }
        return res.redirect(`/guarderia/menores/${childId}#continuidad-heading`);
    });

    router.post('/menores/:id/reingreso', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = reentryInput(req.body);
        try {
            const { child, group } = await reenterChild(pool, {
                childId, data, actorId: req.session.usuario.id, date: localOperationTime(now()).date
            });
            flash(req, 'success', `${child.nombre} ${child.apellidos} se reinscribió en ${group.nombre}. Su expediente anterior se conserva y se avisó a su responsable.`);
        } catch (error) {
            if (!isFlowError(error)) {
                console.error('Error al registrar el reingreso:', error);
                return res.status(500).send('No fue posible registrar el reingreso.');
            }
            req.session.formReingreso = { menorId: childId, data };
            flash(req, 'danger', error.message);
        }
        return res.redirect(`/guarderia/menores/${childId}#continuidad-heading`);
    });

    // El responsable marca como enterado un aviso de baja, egreso o reingreso de su grupo.
    router.post('/mis-grupos/avisos/:id/enterado', responsibleOnly, requireCsrf, async (req, res) => {
        const noticeId = positiveId(req.params.id);
        if (!noticeId) return res.status(404).send('Aviso no encontrado.');
        try {
            await pool.execute(`
                UPDATE avisos_responsable SET leido_at = CURRENT_TIMESTAMP
                WHERE id = ? AND responsable_id = ? AND leido_at IS NULL
            `, [noticeId, req.session.usuario.id]);
            return res.redirect('/guarderia/mis-grupos');
        } catch (error) {
            console.error('Error al marcar el aviso:', error);
            return res.status(500).send('No fue posible marcar el aviso.');
        }
    });

    return router;
}
