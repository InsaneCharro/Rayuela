import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { activeRestrictions, dietInput, dietStatus, validateDiet } from '../guarderia/diets.js';
import { upperText } from '../guarderia/text.js';
import {
    EvidenceError, normalizeEvidence, receiveFile, uploadDietEvidence
} from '../guarderia/uploads.js';

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Se requiere permiso de administrador.');
}

function flash(req, type, message) {
    req.session.flash = { type, message };
}

// Las cuentas de responsable y enfermería ya están limitadas a sus módulos en el router de guardería;
// aquí sólo llegan administración y operación.
export default function createDietsRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    // Lista para el personal de alimentación: instrucciones activas hoy, dietas programadas e historial.
    router.get('/dietas', async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            const [diets] = await pool.execute(`
                SELECT d.id, d.menor_id, d.categoria, d.restriccion, d.indicacion, d.medico_nombre, d.medico_cedula,
                       DATE_FORMAT(d.fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
                       DATE_FORMAT(d.fecha_fin, '%Y-%m-%d') AS fecha_fin,
                       DATE_FORMAT(d.revocada_at, '%Y-%m-%d %H:%i') AS revocada_at, d.motivo_revocacion,
                       m.nombre, m.apellidos, g.nombre AS grupo_nombre,
                       EXISTS(SELECT 1 FROM recepciones r WHERE r.menor_id = m.id
                              AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                              AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa)) AS presente
                FROM dietas_especiales d
                JOIN menores m ON m.id = d.menor_id
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                ORDER BY g.nombre, m.apellidos, m.nombre, d.id DESC
                LIMIT 500
            `, [today]);
            const [prescriptions] = await pool.execute(`
                SELECT r.menor_id, r.restriccion_alimenticia,
                       DATE_FORMAT(r.restriccion_inicio, '%Y-%m-%d') AS restriccion_inicio,
                       DATE_FORMAT(r.restriccion_fin, '%Y-%m-%d') AS restriccion_fin,
                       m.nombre, m.apellidos, g.nombre AS grupo_nombre,
                       EXISTS(SELECT 1 FROM recepciones a WHERE a.menor_id = m.id
                              AND a.fecha_operativa = ? AND a.estado = 'aceptado'
                              AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = a.menor_id AND ent.fecha_operativa = a.fecha_operativa)) AS presente
                FROM recepciones r
                JOIN menores m ON m.id = r.menor_id
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                WHERE r.estado = 'aceptado' AND r.restriccion_alimenticia IS NOT NULL
                  AND r.restriccion_inicio <= ? AND r.restriccion_fin >= ?
                ORDER BY r.id DESC
            `, [today, today, today]);
            const withStatus = diets.map((diet) => ({ ...diet, estado: dietStatus(diet, today) }));
            // Agrupa por menor para unir la dieta autorizada y la restricción temporal de su receta.
            const children = new Map();
            const childOf = (row) => {
                const key = String(row.menor_id);
                if (!children.has(key)) {
                    children.set(key, {
                        menor_id: row.menor_id, nombre: row.nombre, apellidos: row.apellidos,
                        grupo_nombre: row.grupo_nombre, presente: row.presente, diets: [], prescriptions: []
                    });
                }
                return children.get(key);
            };
            for (const diet of withStatus) childOf(diet).diets.push(diet);
            for (const item of prescriptions) childOf(item).prescriptions.push(item);
            const activas = [...children.values()].flatMap((child) =>
                activeRestrictions(child, today).map((item) => ({ ...item, menor: child })))
                .sort((a, b) => String(a.menor.grupo_nombre || '~').localeCompare(String(b.menor.grupo_nombre || '~'), 'es')
                    || `${a.menor.nombre} ${a.menor.apellidos}`.localeCompare(`${b.menor.nombre} ${b.menor.apellidos}`, 'es'));
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/dietas', {
                title: 'Dietas especiales', activePage: 'dietas', usuarioActual: req.session.usuario,
                activas, today, flash: message,
                programadas: withStatus.filter((diet) => diet.estado === 'programada'),
                historial: withStatus.filter((diet) => diet.estado === 'vencida' || diet.estado === 'revocada').slice(0, 50)
            });
        } catch (error) {
            console.error('Error al consultar dietas especiales:', error);
            return res.status(500).send('No fue posible consultar las dietas especiales.');
        }
    });

    router.post('/menores/:id/dietas', adminOnly, receiveFile(uploadDietEvidence, 'Evidencia'), requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const backTo = `/guarderia/menores/${childId}#dieta-heading`;
        const data = dietInput(req.body);
        const today = localOperationTime(now()).date;
        const file = req.file?.buffer?.length ? req.file : null;
        const reject = (message) => {
            req.session.formDieta = { menorId: childId, data };
            flash(req, 'warning', message);
            return res.redirect(backTo);
        };
        const validationError = validateDiet(data, today, { hasEvidence: Boolean(file) });
        if (validationError) return reject(validationError);
        let evidence;
        try {
            evidence = await normalizeEvidence(file.buffer);
        } catch (error) {
            if (!(error instanceof EvidenceError)) throw error;
            return reject(`La evidencia ${error.message}`);
        }
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[child]] = await db.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [childId]);
            if (!child) {
                await db.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const [inserted] = await db.execute(`
                INSERT INTO dietas_especiales
                    (menor_id, categoria, restriccion, indicacion, medico_nombre, medico_cedula,
                     fecha_inicio, fecha_fin, autorizada_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [childId, data.categoria, data.restriccion, data.indicacion, data.medico_nombre,
                data.medico_cedula, data.fecha_inicio, data.fecha_fin || null, req.session.usuario.id]);
            await db.execute('INSERT INTO dietas_evidencias (dieta_id, contenido, mime) VALUES (?, ?, ?)',
                [inserted.insertId, evidence.content, evidence.mime]);
            await db.commit();
            flash(req, 'success', data.fecha_inicio > today
                ? `Dieta autorizada. Se mostrará como instrucción activa desde el ${data.fecha_inicio}.`
                : 'Dieta autorizada: ya aparece como instrucción activa para el personal de alimentación.');
        } catch (error) {
            await db.rollback();
            console.error('Error al autorizar dieta especial:', error);
            return reject('No fue posible guardar la dieta especial.');
        } finally {
            db.release();
        }
        return res.redirect(backTo);
    });

    router.post('/menores/:id/dietas/:dietaId/revocar', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const dietId = positiveId(req.params.dietaId);
        if (!childId || !dietId) return res.status(404).send('Dieta no encontrada.');
        const reason = upperText(req.body.motivo_revocacion, 255);
        if (!reason) {
            flash(req, 'warning', 'Indica el motivo para revocar la dieta.');
            return res.redirect(`/guarderia/menores/${childId}#dieta-heading`);
        }
        try {
            const { date, time } = localOperationTime(now());
            const [result] = await pool.execute(`
                UPDATE dietas_especiales
                SET revocada_at = ?, revocada_por = ?, motivo_revocacion = ?
                WHERE id = ? AND menor_id = ? AND revocada_at IS NULL
            `, [`${date} ${time}`, req.session.usuario.id, reason, dietId, childId]);
            flash(req, result.affectedRows ? 'success' : 'warning', result.affectedRows
                ? 'Dieta revocada: ya no se muestra como instrucción activa.'
                : 'La dieta ya estaba revocada.');
        } catch (error) {
            console.error('Error al revocar dieta especial:', error);
            flash(req, 'warning', 'No fue posible revocar la dieta.');
        }
        return res.redirect(`/guarderia/menores/${childId}#dieta-heading`);
    });

    router.get('/menores/:id/dietas/:dietaId/evidencia', async (req, res) => {
        const childId = positiveId(req.params.id);
        const dietId = positiveId(req.params.dietaId);
        if (!childId || !dietId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime FROM dietas_evidencias e
                JOIN dietas_especiales d ON d.id = e.dieta_id
                WHERE d.id = ? AND d.menor_id = ? LIMIT 1
            `, [dietId, childId]);
            if (!file) return res.status(404).send('Evidencia no encontrada.');
            const extension = file.mime === 'application/pdf' ? 'pdf' : 'webp';
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `attachment; filename="DIETA_MENOR_${childId}_${dietId}.${extension}"`);
            return res.type(file.mime).send(file.contenido);
        } catch (error) {
            console.error('Error al descargar evidencia de dieta:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    return router;
}
