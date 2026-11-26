import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { formatDate } from '../guarderia/cycle.js';
import {
    FEE_STATUS, MAX_EXTENSION_DAYS, WEEKLY_FEE, extensionInput, formatMoney, loadFeeSummaries, paymentInput,
    validateExtension, validatePayment
} from '../guarderia/fees.js';
import { upperText } from '../guarderia/text.js';

// Sprint 7 · HU 32: cuotas semanales, pagos y prórrogas. Sólo administrador.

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

async function loadChild(db, childId, { lock = false } = {}) {
    const [[child]] = await db.execute(`
        SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
               EXISTS(SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id) AS dado_de_baja
        FROM menores m WHERE m.id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}
    `, [childId]);
    return child || null;
}

export default function createFeesRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    function locals(req, res, next) {
        res.locals.estadosCuota = FEE_STATUS;
        res.locals.cuotaSemanal = WEEKLY_FEE;
        res.locals.moneda = formatMoney;
        res.locals.fechaLegible = formatDate;
        res.locals.diasMaximosProrroga = MAX_EXTENSION_DAYS;
        next();
    }

    // Estado de cuotas de cada familia: al corriente, con adeudo o con prórroga.
    router.get('/cuotas', adminOnly, locals, async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            const summaries = await loadFeeSummaries(pool, null, today);
            const [children] = await pool.query(`
                SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto, g.nombre AS grupo_nombre,
                       EXISTS(SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id) AS dado_de_baja
                FROM menores m
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                WHERE EXISTS (SELECT 1 FROM inscripciones_grupo ix WHERE ix.menor_id = m.id)
                ORDER BY m.apellidos, m.nombre
            `);
            const rows = children.map((child) => ({ ...child, cuota: summaries.get(String(child.id)) }))
                .filter((child) => child.cuota && (!Number(child.dado_de_baja) || child.cuota.saldo > 0));
            const order = { adeudo: 0, prorroga: 1, al_corriente: 2 };
            rows.sort((a, b) => order[a.cuota.estado] - order[b.cuota.estado] || b.cuota.saldo - a.cuota.saldo);
            const filter = Object.hasOwn(FEE_STATUS, req.query.estado) ? req.query.estado : '';
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/cuotas', {
                title: 'Cuotas', activePage: 'cuotas', usuarioActual: req.session.usuario,
                filas: filter ? rows.filter((row) => row.cuota.estado === filter) : rows, filtro: filter,
                conteos: Object.fromEntries(Object.keys(FEE_STATUS).map((key) => [key, rows.filter((row) => row.cuota.estado === key).length])),
                adeudoTotal: rows.reduce((sum, row) => sum + Math.max(0, row.cuota.saldo), 0),
                today, flash: message
            });
        } catch (error) {
            console.error('Error al cargar las cuotas:', error);
            return res.status(500).send('No fue posible cargar las cuotas.');
        }
    });

    router.get('/menores/:id/cuotas', adminOnly, locals, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        try {
            const today = localOperationTime(now()).date;
            const child = await loadChild(pool, childId);
            if (!child) return res.status(404).send('Menor no encontrado.');
            const [summaries, [payments], [extensions]] = await Promise.all([
                loadFeeSummaries(pool, [childId], today),
                pool.execute(`
                    SELECT p.id, DATE_FORMAT(p.fecha_pago, '%Y-%m-%d') AS fecha_pago, p.importe, p.referencia, p.observacion,
                           DATE_FORMAT(p.created_at, '%Y-%m-%d %H:%i') AS registrado_at,
                           DATE_FORMAT(p.anulado_at, '%Y-%m-%d %H:%i') AS anulado_at, p.motivo_anulacion,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido,
                           ua.nombre AS anulado_nombre, ua.apellido AS anulado_apellido
                    FROM pagos_cuota p
                    LEFT JOIN usuarios u ON u.id = p.registrado_por
                    LEFT JOIN usuarios ua ON ua.id = p.anulado_por
                    WHERE p.menor_id = ? ORDER BY p.fecha_pago DESC, p.id DESC
                `, [childId]),
                pool.execute(`
                    SELECT p.id, p.importe_adeudado, p.semanas_adeudadas, DATE_FORMAT(p.plazo, '%Y-%m-%d') AS plazo,
                           p.motivo, DATE_FORMAT(p.aprobada_at, '%Y-%m-%d %H:%i') AS aprobada_at,
                           u.nombre AS aprobada_nombre, u.apellido AS aprobada_apellido
                    FROM prorrogas_cuota p LEFT JOIN usuarios u ON u.id = p.aprobada_por
                    WHERE p.menor_id = ? ORDER BY p.id DESC
                `, [childId])
            ]);
            const borrador = req.session.formCuota?.menorId === childId ? req.session.formCuota : null;
            delete req.session.formCuota;
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/cuotas-menor', {
                title: `Cuotas · ${child.nombre} ${child.apellidos}`, activePage: 'cuotas',
                usuarioActual: req.session.usuario, menor: child, cuota: summaries.get(String(childId)) || null,
                pagos: payments, prorrogas: extensions, borrador, today, flash: message
            });
        } catch (error) {
            console.error('Error al cargar las cuotas del menor:', error);
            return res.status(500).send('No fue posible cargar las cuotas del menor.');
        }
    });

    router.post('/menores/:id/cuotas/pagos', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const back = `/guarderia/menores/${childId}/cuotas`;
        const data = paymentInput(req.body);
        try {
            const today = localOperationTime(now()).date;
            const error = validatePayment(data, today);
            if (error) {
                req.session.formCuota = { menorId: childId, tipo: 'pago', data };
                flash(req, 'danger', error);
                return res.redirect(back);
            }
            const child = await loadChild(pool, childId);
            if (!child) return res.status(404).send('Menor no encontrado.');
            await pool.execute(`
                INSERT INTO pagos_cuota (menor_id, fecha_pago, importe, referencia, observacion, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?)
            `, [childId, data.fecha_pago, data.importe, data.referencia || null, data.observacion || null, req.session.usuario.id]);
            const summary = (await loadFeeSummaries(pool, [childId], today)).get(String(childId));
            flash(req, 'success', `Pago de ${formatMoney(data.importe)} registrado. ${summary
                ? (summary.saldo > 0 ? `Saldo pendiente: ${formatMoney(summary.saldo)}.` : 'La familia está al corriente.') : ''}`);
            return res.redirect(back);
        } catch (error) {
            console.error('Error al registrar el pago:', error);
            return res.status(500).send('No fue posible registrar el pago.');
        }
    });

    router.post('/menores/:id/cuotas/pagos/:paymentId/anular', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const paymentId = positiveId(req.params.paymentId);
        if (!childId || !paymentId) return res.status(404).send('Pago no encontrado.');
        const back = `/guarderia/menores/${childId}/cuotas`;
        const reason = upperText(req.body.motivo_anulacion, 255);
        if (!reason) {
            flash(req, 'danger', 'Escribe el motivo para anular el pago (por ejemplo, un importe mal capturado).');
            return res.redirect(back);
        }
        try {
            const [result] = await pool.execute(`
                UPDATE pagos_cuota SET anulado_at = CURRENT_TIMESTAMP, anulado_por = ?, motivo_anulacion = ?
                WHERE id = ? AND menor_id = ? AND anulado_at IS NULL
            `, [req.session.usuario.id, reason, paymentId, childId]);
            flash(req, result.affectedRows ? 'success' : 'warning', result.affectedRows
                ? 'Pago anulado; queda en el historial y ya no cuenta para el saldo.' : 'El pago ya estaba anulado.');
            return res.redirect(back);
        } catch (error) {
            console.error('Error al anular el pago:', error);
            return res.status(500).send('No fue posible anular el pago.');
        }
    });

    // Prórroga autorizada: queda quién la aprobó, el plazo y el adeudo de ese momento.
    router.post('/menores/:id/cuotas/prorrogas', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const back = `/guarderia/menores/${childId}/cuotas`;
        const data = extensionInput(req.body);
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const child = await loadChild(db, childId, { lock: true });
            if (!child) {
                await db.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const today = localOperationTime(now()).date;
            const summary = (await loadFeeSummaries(db, [childId], today)).get(String(childId));
            const error = validateExtension(data, today, summary);
            if (error) {
                await db.rollback();
                req.session.formCuota = { menorId: childId, tipo: 'prorroga', data };
                flash(req, 'danger', error);
                return res.redirect(back);
            }
            await db.execute(`
                INSERT INTO prorrogas_cuota (menor_id, importe_adeudado, semanas_adeudadas, plazo, motivo, aprobada_por)
                VALUES (?, ?, ?, ?, ?, ?)
            `, [childId, summary.saldo, summary.semanasAdeudadas, data.plazo, data.motivo, req.session.usuario.id]);
            await db.commit();
            flash(req, 'success', `Prórroga autorizada hasta el ${formatDate(data.plazo)} para pagar ${formatMoney(summary.saldo)}.`);
            return res.redirect(back);
        } catch (error) {
            await db.rollback();
            console.error('Error al autorizar la prórroga:', error);
            return res.status(500).send('No fue posible autorizar la prórroga.');
        } finally {
            db.release();
        }
    });

    return router;
}
