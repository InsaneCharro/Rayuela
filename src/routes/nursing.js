import { Router } from 'express';
import { ageLabel, localOperationTime } from '../guarderia/rules.js';
import { loadActiveEnrollment } from '../guarderia/groups.js';
import { loadActiveRestrictions } from '../guarderia/diets.js';
import { loadAuthorized } from '../guarderia/authorized-people.js';
import { blockedPersonIds, loadRestrictions } from '../guarderia/delivery.js';
import {
    RECENT_MEASUREMENT_DAYS, attentionInput, growthEvolution, isRecentMeasurement,
    loadNursingSummary, measurementInput, monthRange, monthlyStatus, validateAttention, validateMeasurement
} from '../guarderia/nursing.js';
import {
    EvidenceError, normalizeEvidence, receiveFile, uploadNursingEvidence
} from '../guarderia/uploads.js';
import { sendJournalEvidence } from './groups.js';

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function nurseOnly(req, res, next) {
    return req.session.usuario?.rol === 'enfermeria'
        ? next() : res.status(403).send('Se requiere una cuenta de enfermería.');
}

function flash(req, type, message) {
    req.session.flash = { type, message };
}

function sendPrivateFile(res, file, filename) {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    return res.type(file.mime).send(file.contenido);
}

export function sendNursingEvidence(res, file, attentionId) {
    const extension = file.mime === 'application/pdf' ? 'pdf' : 'webp';
    return sendPrivateFile(res, file, `ENFERMERIA_MENOR_${file.menor_id}_${attentionId}.${extension}`);
}

async function isPresentToday(db, childId, date) {
    const [[row]] = await db.execute(`
        SELECT 1 AS presente FROM recepciones r
        WHERE r.menor_id = ? AND r.fecha_operativa = ? AND r.estado = 'aceptado'
          AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.menor_id = r.menor_id AND e.fecha_operativa = r.fecha_operativa) LIMIT 1
    `, [childId, date]);
    return Boolean(row);
}

async function lastMeasurement(db, childId) {
    const [[row]] = await db.execute(`
        SELECT id, peso_kg, talla_cm,
               DATE_FORMAT(medido_at, '%Y-%m-%d') AS fecha,
               DATE_FORMAT(medido_at, '%Y-%m-%d %H:%i') AS medido_at
        FROM mediciones_crecimiento WHERE menor_id = ?
        ORDER BY medido_at DESC, id DESC LIMIT 1
    `, [childId]);
    return row || null;
}

// Reportes de incidente o síntoma marcados "Se informó a enfermería" que aún no tienen atención.
const PENDING_REPORTS_SQL = `
    SELECT j.id, j.menor_id, j.tipo, j.descripcion, j.accion_tomada,
           TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora,
           EXISTS(SELECT 1 FROM jornada_evidencias e WHERE e.registro_id = j.id) AS tiene_evidencia,
           m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
           g.nombre AS grupo_nombre, u.nombre AS responsable_nombre, u.apellido AS responsable_apellido
    FROM jornada_registros j
    JOIN menores m ON m.id = j.menor_id
    JOIN grupos g ON g.id = j.grupo_id
    LEFT JOIN usuarios u ON u.id = j.registrado_por
    WHERE DATE(j.ocurrido_at) = ? AND j.enfermeria_informada = TRUE
      AND j.tipo IN ('incidente', 'sintoma')
      AND NOT EXISTS (SELECT 1 FROM enfermeria_atenciones a WHERE a.jornada_registro_id = j.id)
      AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = j.menor_id
                      AND ent.fecha_operativa = DATE(j.ocurrido_at))
`;

export default function createNursingRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();
    router.use(nurseOnly);

    router.get('/', async (req, res) => {
        try {
            const { date } = localOperationTime(now());
            const { start, end } = monthRange(date);
            const [pendientes] = await pool.execute(`${PENDING_REPORTS_SQL} ORDER BY j.ocurrido_at, j.id`, [date]);
            const [presentes] = await pool.execute(`
                SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
                       DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
                       g.nombre AS grupo_nombre,
                       (SELECT DATE_FORMAT(MAX(mc.medido_at), '%Y-%m-%d') FROM mediciones_crecimiento mc
                        WHERE mc.menor_id = m.id) AS ultima_medicion,
                       (SELECT COUNT(*) FROM mediciones_crecimiento mc
                        WHERE mc.menor_id = m.id AND mc.medido_at >= ? AND mc.medido_at < ?) AS mediciones_mes,
                       (SELECT COUNT(*) FROM enfermeria_atenciones a
                        WHERE a.menor_id = m.id AND DATE(a.atendido_at) = ?) AS atenciones_hoy
                FROM menores m
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                WHERE EXISTS (SELECT 1 FROM recepciones r WHERE r.menor_id = m.id
                              AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                              AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa))
                ORDER BY g.nombre, m.apellidos, m.nombre
            `, [start, end, date, date]);
            const [atencionesHoy] = await pool.execute(`
                SELECT a.id, a.menor_id, TIME_FORMAT(a.atendido_at, '%H:%i') AS hora, a.motivo_tipo, a.motivo,
                       a.decision, a.familiar_avisado, TIME_FORMAT(a.aviso_hora, '%H:%i') AS aviso_hora,
                       m.nombre, m.apellidos
                FROM enfermeria_atenciones a JOIN menores m ON m.id = a.menor_id
                WHERE DATE(a.atendido_at) = ?
                ORDER BY a.atendido_at DESC, a.id DESC
            `, [date]);
            const [resumen, restricciones] = await Promise.all([
                loadNursingSummary(pool, date),
                loadActiveRestrictions(pool, presentes.map((child) => child.id), date)
            ]);
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/enfermeria', {
                title: 'Enfermería', activePage: 'enfermeria', usuarioActual: req.session.usuario,
                pendientes, atencionesHoy, resumen, restricciones, today: date, flash: message,
                presentes: presentes.map((child) => ({
                    ...child, estadoMensual: monthlyStatus(child.ultima_medicion, date)
                })).sort((a, b) => (a.estadoMensual === 'pendiente' ? 0 : 1) - (b.estadoMensual === 'pendiente' ? 0 : 1))
            });
        } catch (error) {
            console.error('Error al cargar el panel de enfermería:', error);
            return res.status(500).send('No fue posible cargar el panel de enfermería.');
        }
    });

    router.get('/menores/:id', async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        try {
            const operationalTime = localOperationTime(now());
            const date = operationalTime.date;
            const [[menor]] = await pool.execute(`
                SELECT id, nombre, apellidos, (foto_mime IS NOT NULL) AS tiene_foto,
                       DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
                FROM menores WHERE id = ? LIMIT 1
            `, [childId]);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const [presente, inscripcion, ultima, restricciones, [reportesHoy], [atenciones], [mediciones],
                autorizados, restriccionesAutorizados] = await Promise.all([
                isPresentToday(pool, childId, date),
                loadActiveEnrollment(pool, childId),
                lastMeasurement(pool, childId),
                loadActiveRestrictions(pool, [childId], date),
                pool.execute(`
                    SELECT j.id, j.tipo, j.descripcion, j.accion_tomada, j.enfermeria_informada,
                           TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora, g.nombre AS grupo_nombre,
                           EXISTS(SELECT 1 FROM jornada_evidencias e WHERE e.registro_id = j.id) AS tiene_evidencia,
                           u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
                           a.id AS atencion_id, a.decision AS atencion_decision
                    FROM jornada_registros j
                    JOIN grupos g ON g.id = j.grupo_id
                    LEFT JOIN usuarios u ON u.id = j.registrado_por
                    LEFT JOIN enfermeria_atenciones a ON a.jornada_registro_id = j.id
                    WHERE j.menor_id = ? AND DATE(j.ocurrido_at) = ? AND j.tipo IN ('incidente', 'sintoma')
                    ORDER BY j.ocurrido_at DESC, j.id DESC
                `, [childId, date]),
                pool.execute(`
                    SELECT a.id, DATE_FORMAT(a.atendido_at, '%Y-%m-%d') AS fecha,
                           TIME_FORMAT(a.atendido_at, '%H:%i') AS hora, a.motivo_tipo, a.motivo, a.atencion,
                           a.medicamento_nombre, a.medicamento_via, a.medicamento_dosis,
                           a.decision, a.familiar_avisado, TIME_FORMAT(a.aviso_hora, '%H:%i') AS aviso_hora,
                           a.jornada_registro_id,
                           EXISTS(SELECT 1 FROM enfermeria_evidencias e WHERE e.atencion_id = a.id) AS tiene_evidencia,
                           mc.peso_kg, mc.talla_cm,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM enfermeria_atenciones a
                    LEFT JOIN mediciones_crecimiento mc ON mc.atencion_id = a.id
                    LEFT JOIN usuarios u ON u.id = a.registrado_por
                    WHERE a.menor_id = ?
                    ORDER BY a.atendido_at DESC, a.id DESC LIMIT 30
                `, [childId]),
                pool.execute(`
                    SELECT mc.id, DATE_FORMAT(mc.medido_at, '%Y-%m-%d %H:%i') AS medido_at,
                           mc.peso_kg, mc.talla_cm, mc.atencion_id,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM mediciones_crecimiento mc
                    LEFT JOIN usuarios u ON u.id = mc.registrado_por
                    WHERE mc.menor_id = ?
                    ORDER BY mc.medido_at, mc.id
                `, [childId]),
                loadAuthorized(pool, childId),
                loadRestrictions(pool, childId, date)
            ]);
            const reportId = positiveId(req.query.reporte);
            const reporteSeleccionado = reportId
                ? reportesHoy.find((entry) => Number(entry.id) === reportId
                    && entry.enfermeria_informada && !entry.atencion_id) || null
                : null;
            const borrador = req.session.formAtencion?.menorId === childId ? req.session.formAtencion.data : null;
            delete req.session.formAtencion;
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/enfermeria-menor', {
                title: `Enfermería · ${menor.nombre} ${menor.apellidos}`, activePage: 'enfermeria',
                usuarioActual: req.session.usuario, menor, presente, inscripcion, ultima,
                autorizados, bloqueados: blockedPersonIds(restriccionesAutorizados),
                restricciones: restricciones.get(String(childId)) || [],
                reportesHoy, reporteSeleccionado, atenciones, borrador,
                evolucion: growthEvolution(mediciones),
                medicionReciente: Boolean(ultima && isRecentMeasurement(ultima.fecha, date)),
                estadoMensual: monthlyStatus(ultima?.fecha, date),
                diasReciente: RECENT_MEASUREMENT_DAYS,
                edadTexto: ageLabel(menor.fecha_nacimiento, date),
                today: date, currentTime: operationalTime.time.slice(0, 5), flash: message
            });
        } catch (error) {
            console.error('Error al cargar la ficha de enfermería:', error);
            return res.status(500).send('No fue posible cargar la ficha de enfermería.');
        }
    });

    router.post('/menores/:id/atenciones', receiveFile(uploadNursingEvidence, 'Evidencia'), requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const reportId = positiveId(req.body.jornada_registro_id);
        const backTo = `/guarderia/enfermeria/menores/${childId}${reportId ? `?reporte=${reportId}` : ''}`;
        const data = attentionInput(req.body);
        const time = typeof req.body.hora === 'string' ? req.body.hora.trim() : '';
        const operationalTime = localOperationTime(now());
        const currentTime = operationalTime.time.slice(0, 5);
        const reject = (message) => {
            req.session.formAtencion = { menorId: childId, data: { ...data, hora: time } };
            flash(req, 'warning', message);
            return res.redirect(backTo);
        };
        if (!TIME_PATTERN.test(time)) return reject('Indica la hora de la atención.');
        if (time > currentTime) return reject('La hora de la atención no puede estar en el futuro.');
        if (data.decision === 'familia_recoge' && TIME_PATTERN.test(data.aviso_hora) && data.aviso_hora > currentTime) {
            return reject('La hora del aviso a la familia no puede estar en el futuro.');
        }
        let evidence = null;
        if (req.file?.buffer?.length) {
            try {
                evidence = await normalizeEvidence(req.file.buffer);
            } catch (error) {
                if (!(error instanceof EvidenceError)) throw error;
                return reject(`La evidencia ${error.message}`);
            }
        }

        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[child]] = await db.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [childId]);
            if (!child) {
                await db.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            if (!await isPresentToday(db, childId, operationalTime.date)) {
                await db.rollback();
                return reject('El menor no tiene una recepción aceptada hoy; no puede registrarse una atención.');
            }
            const last = await lastMeasurement(db, childId);
            const validationError = validateAttention(data, {
                measurementRequired: !isRecentMeasurement(last?.fecha, operationalTime.date)
            });
            if (validationError) {
                await db.rollback();
                return reject(validationError);
            }
            if (reportId) {
                const [[report]] = await db.execute(`
                    SELECT j.id FROM jornada_registros j
                    WHERE j.id = ? AND j.menor_id = ? AND DATE(j.ocurrido_at) = ?
                      AND j.enfermeria_informada = TRUE AND j.tipo IN ('incidente', 'sintoma')
                      AND NOT EXISTS (SELECT 1 FROM enfermeria_atenciones a WHERE a.jornada_registro_id = j.id)
                    FOR UPDATE
                `, [reportId, childId, operationalTime.date]);
                if (!report) {
                    await db.rollback();
                    flash(req, 'warning', 'Ese reporte ya fue atendido o no pertenece al menor.');
                    return res.redirect(`/guarderia/enfermeria/menores/${childId}`);
                }
            }
            const enrollment = await loadActiveEnrollment(db, childId);
            const sendsHome = data.decision === 'familia_recoge';
            const [inserted] = await db.execute(`
                INSERT INTO enfermeria_atenciones
                    (menor_id, grupo_id, jornada_registro_id, atendido_at, motivo_tipo, motivo, atencion,
                     medicamento_nombre, medicamento_via, medicamento_dosis, decision,
                     familiar_avisado, aviso_hora, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                childId, enrollment?.grupo_id || null, reportId, `${operationalTime.date} ${time}:00`,
                data.motivo_tipo, data.motivo, data.atencion,
                data.medicamento_nombre || null, data.medicamento_via || null, data.medicamento_dosis || null,
                data.decision, sendsHome ? data.familiar_avisado : null,
                sendsHome ? `${data.aviso_hora}:00` : null, req.session.usuario.id
            ]);
            if (evidence) {
                await db.execute(
                    'INSERT INTO enfermeria_evidencias (atencion_id, contenido, mime) VALUES (?, ?, ?)',
                    [inserted.insertId, evidence.content, evidence.mime]
                );
            }
            const measured = Boolean(data.medicion.peso && data.medicion.talla);
            if (measured) {
                await db.execute(`
                    INSERT INTO mediciones_crecimiento (menor_id, medido_at, peso_kg, talla_cm, atencion_id, registrado_por)
                    VALUES (?, ?, ?, ?, ?, ?)
                `, [childId, `${operationalTime.date} ${time}:00`, data.medicion.peso, data.medicion.talla,
                    inserted.insertId, req.session.usuario.id]);
            }
            await db.commit();
            flash(req, 'success', sendsHome
                ? `Atención registrada. Se avisó a ${data.familiar_avisado} para que recoja al menor.`
                : `Atención registrada; el menor regresa a su grupo${measured ? ' con peso y talla actualizados' : ''}.`);
            return res.redirect(`/guarderia/enfermeria/menores/${childId}`);
        } catch (error) {
            await db.rollback();
            if (error.code === 'ER_DUP_ENTRY') {
                flash(req, 'warning', 'Ese reporte de la jornada ya tiene una atención registrada.');
                return res.redirect(`/guarderia/enfermeria/menores/${childId}`);
            }
            console.error('Error al registrar la atención de enfermería:', error);
            return reject('No fue posible guardar la atención.');
        } finally {
            db.release();
        }
    });

    router.post('/menores/:id/mediciones', requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const backTo = `/guarderia/enfermeria/menores/${childId}`;
        const data = measurementInput(req.body);
        const validationError = validateMeasurement(data);
        if (validationError) {
            flash(req, 'warning', validationError);
            return res.redirect(`${backTo}#medicion-heading`);
        }
        const operationalTime = localOperationTime(now());
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[child]] = await db.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [childId]);
            if (!child) {
                await db.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            if (!await isPresentToday(db, childId, operationalTime.date)) {
                await db.rollback();
                flash(req, 'warning', 'El menor no tiene una recepción aceptada hoy; mídelo cuando asista.');
                return res.redirect(backTo);
            }
            await db.execute(`
                INSERT INTO mediciones_crecimiento (menor_id, medido_at, peso_kg, talla_cm, registrado_por)
                VALUES (?, ?, ?, ?, ?)
            `, [childId, `${operationalTime.date} ${operationalTime.time}`, data.peso, data.talla, req.session.usuario.id]);
            await db.commit();
            flash(req, 'success', 'Peso y talla registrados.');
        } catch (error) {
            await db.rollback();
            console.error('Error al registrar peso y talla:', error);
            flash(req, 'warning', 'No fue posible guardar la medición.');
        } finally {
            db.release();
        }
        return res.redirect(`${backTo}#evolucion-heading`);
    });

    router.get('/menores/:id/foto', async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Foto no encontrada.');
        try {
            const [[photo]] = await pool.execute(
                'SELECT foto_contenido, foto_mime FROM menores WHERE id = ? LIMIT 1', [childId]);
            if (!photo?.foto_contenido) return res.status(404).send('Foto no encontrada.');
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            return res.type(photo.foto_mime).send(photo.foto_contenido);
        } catch (error) {
            console.error('Error al cargar foto para enfermería:', error);
            return res.status(500).send('No fue posible cargar la foto.');
        }
    });

    router.get('/atenciones/:id/evidencia', async (req, res) => {
        const attentionId = positiveId(req.params.id);
        if (!attentionId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime, a.menor_id FROM enfermeria_evidencias e
                JOIN enfermeria_atenciones a ON a.id = e.atencion_id
                WHERE e.atencion_id = ? LIMIT 1
            `, [attentionId]);
            if (!file) return res.status(404).send('Evidencia no encontrada.');
            return sendNursingEvidence(res, file, attentionId);
        } catch (error) {
            console.error('Error al descargar evidencia de enfermería:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    // Evidencia que adjuntó el responsable en un reporte informado a enfermería.
    router.get('/jornada/:entryId/evidencia', async (req, res) => {
        const entryId = positiveId(req.params.entryId);
        if (!entryId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime, j.menor_id FROM jornada_evidencias e
                JOIN jornada_registros j ON j.id = e.registro_id
                WHERE j.id = ? AND j.enfermeria_informada = TRUE AND j.tipo IN ('incidente', 'sintoma')
                LIMIT 1
            `, [entryId]);
            if (!file) return res.status(404).send('Evidencia no encontrada.');
            return sendJournalEvidence(res, file, entryId);
        } catch (error) {
            console.error('Error al descargar evidencia de jornada para enfermería:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    return router;
}
