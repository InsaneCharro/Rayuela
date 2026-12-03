import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import {
    AGE_BANDS, GroupAssignmentError, assignChildToGroup,
    groupInput, roomInput, validateGroup, validateRoom
} from '../guarderia/groups.js';
import { upperText } from '../guarderia/text.js';
import { selectedChildIds, validateJournalEntry } from '../guarderia/journal.js';
import { DOSE_STATUS, doseStatus, sortDoses } from '../guarderia/medication.js';
import { loadActiveRestrictions } from '../guarderia/diets.js';
import { feedingPlace, validateFeedingBatch } from '../guarderia/feeding.js';
import { NOTICE_TYPES } from '../guarderia/withdrawals.js';
import { loadAuthorized } from '../guarderia/authorized-people.js';
import {
    itemsLabel, loadPendingBelongings, returnBelongings, returnDue, returnInput, validateReturn
} from '../guarderia/belongings.js';
import {
    EvidenceError, normalizeEvidence, receiveFile, uploadJournalEvidence
} from '../guarderia/uploads.js';

export function sendJournalEvidence(res, file, entryId) {
    const extension = file.mime === 'application/pdf' ? 'pdf' : 'webp';
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Disposition',
        `attachment; filename="JORNADA_MENOR_${file.menor_id}_${entryId}.${extension}"`);
    return res.type(file.mime).send(file.contenido);
}

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value))
        ? Number(value) : null;
}

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Se requiere permiso de administrador.');
}

function responsibleOnly(req, res, next) {
    return req.session.usuario?.rol === 'responsable'
        ? next() : res.status(403).send('Se requiere una cuenta responsable de grupo.');
}

function flash(req, type, message) {
    req.session.flash = { type, message };
}

function validDateTime(date, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return false;
    const [year, month, day] = date.split('-').map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day;
}

function medicationTimes(value) {
    return String(value || '').split(',').map((time) => time.trim())
        .filter((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time));
}

export default function createGroupsRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    router.get('/grupos', adminOnly, async (req, res) => {
        try {
            // Sprint 7: una vacante ofrecida a la lista de espera aparta un lugar mientras está vigente.
            const [salas] = await pool.execute(`
                SELECT s.id, s.nombre, s.cupo, s.activa,
                       COUNT(i.id) AS inscritos,
                       (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos gy ON gy.id = o.grupo_id
                        WHERE gy.sala_id = s.id AND o.resultado = 'pendiente' AND o.vence_el >= ?) AS apartados
                FROM salas s LEFT JOIN grupos g ON g.sala_id = s.id
                LEFT JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.fin_at IS NULL
                GROUP BY s.id ORDER BY s.nombre
            `, [localOperationTime(now()).date]);
            const [grupos] = await pool.query(`
                SELECT g.id, g.nombre, g.banda_edad, g.sala_id, g.responsable_id,
                       g.activo, s.nombre AS sala_nombre, s.cupo,
                       u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
                       (u.foto_mime IS NOT NULL) AS responsable_tiene_foto,
                       COUNT(i.id) AS inscritos
                FROM grupos g JOIN salas s ON s.id = g.sala_id
                LEFT JOIN usuarios u ON u.id = g.responsable_id
                LEFT JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.fin_at IS NULL
                GROUP BY g.id ORDER BY g.activo DESC, g.nombre
            `);
            const [responsables] = await pool.query(`
                SELECT id, nombre, apellido FROM usuarios WHERE rol = 'responsable'
                ORDER BY nombre, apellido
            `);
            const [enrolled] = await pool.query(`
                SELECT i.grupo_id, m.id, m.nombre, m.apellidos
                FROM inscripciones_grupo i JOIN menores m ON m.id = i.menor_id
                WHERE i.fin_at IS NULL ORDER BY m.apellidos, m.nombre
            `);
            const roster = new Map();
            for (const child of enrolled) {
                if (!roster.has(child.grupo_id)) roster.set(child.grupo_id, []);
                roster.get(child.grupo_id).push(child);
            }
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/grupos', {
                title: 'Salas y grupos', activePage: 'grupos', usuarioActual: req.session.usuario,
                salas, grupos, responsables, roster, bandas: AGE_BANDS, flash: message
            });
        } catch (error) {
            console.error('Error al consultar grupos:', error);
            return res.status(500).send('No fue posible consultar los grupos.');
        }
    });

    router.post('/grupos/salas', adminOnly, requireCsrf, async (req, res) => {
        const data = roomInput(req.body);
        const error = validateRoom(data);
        if (error) {
            flash(req, 'warning', error);
            return res.redirect('/guarderia/grupos');
        }
        try {
            await pool.execute('INSERT INTO salas (nombre, cupo, creada_por) VALUES (?, ?, ?)',
                [data.nombre, data.cupo, req.session.usuario.id]);
            flash(req, 'success', 'Sala creada. Ahora puedes formar un grupo en ella.');
        } catch (dbError) {
            flash(req, 'warning', dbError.code === 'ER_DUP_ENTRY'
                ? 'Ya existe una sala con ese nombre.' : 'No fue posible crear la sala.');
        }
        return res.redirect('/guarderia/grupos');
    });

    router.post('/grupos/salas/:id/editar', adminOnly, requireCsrf, async (req, res) => {
        const roomId = positiveId(req.params.id);
        if (!roomId) return res.status(404).send('Sala no encontrada.');
        const data = roomInput(req.body);
        const error = validateRoom(data);
        if (error) {
            flash(req, 'warning', error);
            return res.redirect('/guarderia/grupos');
        }
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[room]] = await db.execute('SELECT id FROM salas WHERE id = ? FOR UPDATE', [roomId]);
            if (!room) throw new GroupAssignmentError('La sala ya no existe.');
            const [[count]] = await db.execute(`
                SELECT COUNT(*) AS total FROM inscripciones_grupo i
                JOIN grupos g ON g.id = i.grupo_id
                WHERE g.sala_id = ? AND i.fin_at IS NULL
            `, [roomId]);
            if (data.cupo < Number(count.total)) {
                throw new GroupAssignmentError('El cupo no puede ser menor que los menores ya inscritos.');
            }
            await db.execute('UPDATE salas SET nombre = ?, cupo = ? WHERE id = ?',
                [data.nombre, data.cupo, roomId]);
            await db.commit();
            flash(req, 'success', 'Sala actualizada.');
        } catch (dbError) {
            await db.rollback();
            flash(req, 'warning', dbError.code === 'ER_DUP_ENTRY'
                ? 'Ya existe una sala con ese nombre.'
                : dbError instanceof GroupAssignmentError ? dbError.message : 'No fue posible actualizar la sala.');
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/grupos');
    });

    router.post('/grupos', adminOnly, requireCsrf, async (req, res) => {
        const data = groupInput(req.body);
        const error = validateGroup(data);
        if (error) {
            flash(req, 'warning', error);
            return res.redirect('/guarderia/grupos');
        }
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[room]] = await db.execute('SELECT id FROM salas WHERE id = ? AND activa = TRUE FOR UPDATE',
                [data.sala_id]);
            if (!room) throw new GroupAssignmentError('Selecciona una sala activa.');
            const [[occupied]] = await db.execute(`
                SELECT id FROM grupos WHERE sala_id = ? AND activo = TRUE LIMIT 1
            `, [data.sala_id]);
            if (occupied) throw new GroupAssignmentError('Esa sala ya tiene un grupo activo.');
            const [[staff]] = await db.execute(`
                SELECT id FROM usuarios WHERE id = ? AND rol = 'responsable' LIMIT 1
            `, [data.responsable_id]);
            if (!staff) throw new GroupAssignmentError('Selecciona una cuenta con rol responsable.');
            await db.execute(`
                INSERT INTO grupos (nombre, banda_edad, sala_id, responsable_id, creado_por)
                VALUES (?, ?, ?, ?, ?)
            `, [data.nombre, data.banda_edad, data.sala_id, data.responsable_id, req.session.usuario.id]);
            await db.commit();
            flash(req, 'success', 'Grupo creado y responsable asignado.');
        } catch (dbError) {
            await db.rollback();
            flash(req, 'warning', dbError instanceof GroupAssignmentError
                ? dbError.message : 'No fue posible crear el grupo.');
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/grupos');
    });

    router.post('/grupos/:id/responsable', adminOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const staffId = positiveId(req.body.responsable_id);
        if (!groupId || !staffId) return res.status(400).send('Grupo o responsable inválido.');
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[group]] = await db.execute(`
                SELECT id, responsable_id FROM grupos WHERE id = ? AND activo = TRUE FOR UPDATE
            `, [groupId]);
            if (!group) throw new GroupAssignmentError('El grupo ya no está activo.');
            const [[staff]] = await db.execute(`
                SELECT id FROM usuarios WHERE id = ? AND rol = 'responsable' LIMIT 1
            `, [staffId]);
            if (!staff) throw new GroupAssignmentError('Selecciona una cuenta responsable vigente.');
            if (Number(group.responsable_id) !== staffId) {
                await db.execute('UPDATE grupos SET responsable_id = ? WHERE id = ?', [staffId, groupId]);
                await db.execute(`
                    INSERT INTO cambios_responsable_grupo
                    (grupo_id, responsable_anterior_id, responsable_nuevo_id, cambiado_por)
                    VALUES (?, ?, ?, ?)
                `, [groupId, group.responsable_id, staffId, req.session.usuario.id]);
            }
            await db.commit();
            flash(req, 'success', 'Responsable actualizado.');
        } catch (dbError) {
            await db.rollback();
            flash(req, 'warning', dbError instanceof GroupAssignmentError
                ? dbError.message : 'No fue posible cambiar al responsable.');
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/grupos');
    });

    router.post('/grupos/:id/desactivar', adminOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        if (!groupId) return res.status(404).send('Grupo no encontrado.');
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[group]] = await db.execute('SELECT id FROM grupos WHERE id = ? AND activo = TRUE FOR UPDATE', [groupId]);
            if (!group) throw new GroupAssignmentError('El grupo ya no está activo.');
            const [[count]] = await db.execute(`
                SELECT COUNT(*) AS total FROM inscripciones_grupo WHERE grupo_id = ? AND fin_at IS NULL
            `, [groupId]);
            if (Number(count.total)) throw new GroupAssignmentError('Traslada a los menores antes de cerrar el grupo.');
            await db.execute('UPDATE grupos SET activo = FALSE WHERE id = ?', [groupId]);
            await db.commit();
            flash(req, 'success', 'Grupo desactivado. Su sala queda disponible para otro grupo.');
        } catch (dbError) {
            await db.rollback();
            flash(req, 'warning', dbError instanceof GroupAssignmentError
                ? dbError.message : 'No fue posible desactivar el grupo.');
        } finally {
            db.release();
        }
        return res.redirect('/guarderia/grupos');
    });

    router.post('/menores/:id/grupo', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const groupId = positiveId(req.body.grupo_id);
        if (!childId || !groupId) return res.status(400).send('Selecciona un menor y un grupo válidos.');
        try {
            const result = await assignChildToGroup(pool, {
                childId, groupId, actorId: req.session.usuario.id,
                reason: upperText(req.body.motivo, 255), date: localOperationTime(now()).date
            });
            flash(req, 'success', result.transferred ? 'Cambio de grupo registrado.' : 'Menor inscrito en el grupo.');
        } catch (error) {
            if (!(error instanceof GroupAssignmentError)) console.error('Error al asignar grupo:', error);
            flash(req, 'warning', error instanceof GroupAssignmentError
                ? error.message : 'No fue posible guardar la asignación.');
        }
        return res.redirect(`/guarderia/menores/${childId}`);
    });

    router.get('/mis-grupos', responsibleOnly, async (req, res) => {
        try {
            const [groups] = await pool.execute(`
                SELECT g.id, g.nombre, g.banda_edad, s.nombre AS sala_nombre, s.cupo,
                       COUNT(i.id) AS inscritos
                FROM grupos g JOIN salas s ON s.id = g.sala_id
                LEFT JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.fin_at IS NULL
                WHERE g.responsable_id = ? AND g.activo = TRUE
                GROUP BY g.id ORDER BY g.nombre
            `, [req.session.usuario.id]);
            // Sprint 7 · HU 29: avisos automáticos de baja, egreso o reingreso de menores de sus grupos.
            const [notices] = await pool.execute(`
                SELECT a.id, a.tipo, a.mensaje, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS creado
                FROM avisos_responsable a
                WHERE a.responsable_id = ? AND a.leido_at IS NULL
                ORDER BY a.id DESC
            `, [req.session.usuario.id]);
            return res.render('guarderia/mis-grupos', {
                title: 'Mis grupos', activePage: 'mis-grupos', usuarioActual: req.session.usuario,
                groups, bandLabels: Object.fromEntries(AGE_BANDS.map((item) => [item.key, item.label])),
                avisos: notices, tiposAviso: NOTICE_TYPES
            });
        } catch (error) {
            console.error('Error al consultar grupos asignados:', error);
            return res.status(500).send('No fue posible consultar tus grupos.');
        }
    });

    router.get('/mis-grupos/:id', responsibleOnly, async (req, res) => {
        const groupId = positiveId(req.params.id);
        if (!groupId) return res.status(404).send('Grupo no encontrado.');
        try {
            const [[group]] = await pool.execute(`
                SELECT g.id, g.nombre, g.banda_edad, s.nombre AS sala_nombre, s.cupo
                FROM grupos g JOIN salas s ON s.id = g.sala_id
                WHERE g.id = ? AND g.responsable_id = ? AND g.activo = TRUE AND s.activa = TRUE LIMIT 1
            `, [groupId, req.session.usuario.id]);
            if (!group) return res.status(404).send('Grupo no encontrado entre tus asignaciones.');
            const operationalTime = localOperationTime(now());
            // Un menor está presente cuando tiene una recepción aceptada hoy y todavía no se entrega (Sprint 6).
            const [children] = await pool.execute(`
                SELECT m.id, m.nombre, m.apellidos,
                       DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
                       (m.foto_mime IS NOT NULL) AS tiene_foto,
                       EXISTS(SELECT 1 FROM recepciones r WHERE r.menor_id = m.id
                              AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                              AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa)) AS presente,
                       (SELECT TIME_FORMAT(e.hora_entrega, '%H:%i') FROM entregas e
                        WHERE e.menor_id = m.id AND e.fecha_operativa = ? LIMIT 1) AS entregado_hora
                FROM inscripciones_grupo i JOIN menores m ON m.id = i.menor_id
                WHERE i.grupo_id = ? AND i.fin_at IS NULL
                ORDER BY m.apellidos, m.nombre
            `, [operationalTime.date, operationalTime.date, groupId]);
            const [supplyRows] = await pool.execute(`
                SELECT sm.menor_id, sm.tipo, sm.dias_restantes, sm.activo,
                       DATE_FORMAT(sm.updated_at, '%Y-%m-%d %H:%i') AS actualizado
                FROM materiales_menor sm
                JOIN inscripciones_grupo i ON i.menor_id = sm.menor_id AND i.fin_at IS NULL
                WHERE i.grupo_id = ? ORDER BY sm.tipo
            `, [groupId]);
            const suppliesByChild = new Map();
            for (const supply of supplyRows) {
                const key = String(supply.menor_id);
                if (!suppliesByChild.has(key)) suppliesByChild.set(key, {});
                suppliesByChild.get(key)[supply.tipo] = supply;
            }
            const [prescriptions] = await pool.execute(`
                SELECT r.id AS recepcion_id, r.menor_id, r.medicamento_nombre,
                       r.medicamento_via, r.medicamento_dosis_cantidad, r.medicamento_dosis_unidad,
                       r.medicamento_horario
                FROM recepciones r
                JOIN inscripciones_grupo i ON i.menor_id = r.menor_id AND i.fin_at IS NULL
                WHERE i.grupo_id = ? AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                  AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa)
                  AND r.medicamento_nombre IS NOT NULL AND r.medicamento_entregado = TRUE
                  AND r.dosificador_entregado = TRUE AND r.medicamento_inicio <= ? AND r.medicamento_fin >= ?
                ORDER BY r.id DESC
            `, [groupId, operationalTime.date, operationalTime.date, operationalTime.date]);
            const schedulesByChild = new Map();
            if (prescriptions.length) {
                const [administrations] = await pool.execute(`
                    SELECT a.recepcion_id, TIME_FORMAT(a.horario_programado, '%H:%i') AS horario_programado,
                           a.administrado, TIME_FORMAT(a.hora_administracion, '%H:%i') AS hora_administracion,
                           a.observacion, u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM administraciones_medicamento a
                    LEFT JOIN usuarios u ON u.id = a.registrado_por
                    WHERE a.recepcion_id IN (${prescriptions.map(() => '?').join(', ')})
                `, prescriptions.map((item) => item.recepcion_id));
                const administrationBySchedule = new Map(administrations.map((item) =>
                    [`${item.recepcion_id}:${item.horario_programado}`, item]));
                for (const prescription of prescriptions) {
                    const childKey = String(prescription.menor_id);
                    if (!schedulesByChild.has(childKey)) schedulesByChild.set(childKey, []);
                    for (const scheduledTime of medicationTimes(prescription.medicamento_horario)) {
                        const administration = administrationBySchedule.get(`${prescription.recepcion_id}:${scheduledTime}`) || null;
                        schedulesByChild.get(childKey).push({
                            ...prescription, horario_programado: scheduledTime, administration,
                            estado: doseStatus(scheduledTime, administration, operationalTime.time.slice(0, 5))
                        });
                    }
                }
            }
            const [entries] = await pool.execute(`
                SELECT j.id, j.menor_id, j.tipo, j.descripcion, j.accion_tomada, j.enfermeria_informada, j.registro_grupal,
                       EXISTS(SELECT 1 FROM jornada_evidencias e WHERE e.registro_id = j.id) AS tiene_evidencia,
                       DATE_FORMAT(j.ocurrido_at, '%Y-%m-%d') AS fecha,
                       TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora,
                       u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
                       a.decision AS atencion_decision
                FROM jornada_registros j
                LEFT JOIN usuarios u ON u.id = j.registrado_por
                LEFT JOIN enfermeria_atenciones a ON a.jornada_registro_id = j.id
                WHERE j.grupo_id = ? AND DATE(j.ocurrido_at) = ?
                ORDER BY j.ocurrido_at DESC, j.id DESC
            `, [groupId, operationalTime.date]);
            const entriesByChild = new Map();
            for (const entry of entries) {
                const key = String(entry.menor_id);
                if (!entriesByChild.has(key)) entriesByChild.set(key, []);
                entriesByChild.get(key).push(entry);
            }
            // Sprint 5: dietas vigentes, alimentación de hoy y lo que decidió enfermería, por menor.
            const presentIds = children.filter((child) => Number(child.presente) === 1).map((child) => child.id);
            const restrictionsByChild = await loadActiveRestrictions(pool, presentIds, operationalTime.date);
            const [feedingRows] = await pool.execute(`
                SELECT f.id, f.menor_id, f.tipo, f.alimento, f.consumo, f.cantidad_ml, f.pidio_mas, f.lugar,
                       f.observacion, TIME_FORMAT(f.ocurrido_at, '%H:%i') AS hora,
                       u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                FROM alimentacion_registros f
                LEFT JOIN usuarios u ON u.id = f.registrado_por
                WHERE f.grupo_id = ? AND DATE(f.ocurrido_at) = ?
                ORDER BY f.ocurrido_at, f.id
            `, [groupId, operationalTime.date]);
            const [attentionRows] = await pool.execute(`
                SELECT a.id, a.menor_id, TIME_FORMAT(a.atendido_at, '%H:%i') AS hora, a.motivo_tipo, a.motivo,
                       a.decision, a.familiar_avisado, TIME_FORMAT(a.aviso_hora, '%H:%i') AS aviso_hora
                FROM enfermeria_atenciones a
                JOIN inscripciones_grupo i ON i.menor_id = a.menor_id AND i.fin_at IS NULL
                WHERE i.grupo_id = ? AND DATE(a.atendido_at) = ?
                ORDER BY a.atendido_at, a.id
            `, [groupId, operationalTime.date]);
            const byChild = (rows) => {
                const map = new Map();
                for (const row of rows) {
                    const key = String(row.menor_id);
                    if (!map.has(key)) map.set(key, []);
                    map.get(key).push(row);
                }
                return map;
            };
            const feedingByChild = byChild(feedingRows);
            const attentionsByChild = byChild(attentionRows);
            for (const child of children) child.lugar = feedingPlace(child.fecha_nacimiento, operationalTime.date);
            // Panel "Dosis de hoy": todas las dosis de los presentes, con lo atrasado primero.
            const childNames = new Map(children.map((child) => [String(child.id), `${child.nombre} ${child.apellidos}`]));
            const dosesToday = sortDoses([...schedulesByChild.entries()].flatMap(([childKey, doses]) =>
                doses.map((dose) => ({ ...dose, menor_nombre: childNames.get(childKey) || '' }))));
            // Pertenencias semanales (3 dic 2026): el viernes, o el siguiente día que asiste, se devuelven a la familia.
            const pendingBelongings = await loadPendingBelongings(pool, children.map((child) => child.id));
            const belongingsByChild = new Map();
            for (const [key, rows] of pendingBelongings) {
                const due = rows.filter((row) => returnDue(row.semana, operationalTime.date));
                if (due.length) belongingsByChild.set(key, { due, authorized: await loadAuthorized(pool, Number(key)) });
            }
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/mi-grupo', {
                title: group.nombre, activePage: 'mis-grupos', usuarioActual: req.session.usuario,
                group, children, entriesByChild, suppliesByChild, schedulesByChild, dosesToday,
                restrictionsByChild, feedingByChild, attentionsByChild, belongingsByChild, itemsLabel,
                estadosDosis: DOSE_STATUS,
                today: operationalTime.date, currentTime: operationalTime.time.slice(0, 5),
                bandLabel: AGE_BANDS.find((item) => item.key === group.banda_edad)?.label,
                flash: message
            });
        } catch (error) {
            console.error('Error al consultar menores asignados:', error);
            return res.status(500).send('No fue posible consultar los menores del grupo.');
        }
    });

    // La persona responsable devuelve las pertenencias de la semana (y las que quedaron de antes) a un tutor o
    // ayudante de la ficha. Sólo cuando ya toca: el viernes o, si faltó, el siguiente día que asiste.
    router.post('/mis-grupos/:id/pertenencias/:menorId/devolver', responsibleOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const childId = positiveId(req.params.menorId);
        if (!groupId || !childId) return res.status(404).send('Menor no encontrado.');
        const back = `/guarderia/mis-grupos/${groupId}#pertenencias-${childId}`;
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const [[child]] = await connection.execute(`
                SELECT m.id, m.nombre, m.apellidos FROM menores m
                JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                JOIN grupos g ON g.id = i.grupo_id
                WHERE m.id = ? AND g.id = ? AND g.responsable_id = ? AND g.activo = TRUE
                FOR UPDATE
            `, [childId, groupId, req.session.usuario.id]);
            if (!child) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado entre tus grupos.');
            }
            const operation = localOperationTime(now());
            const today = operation.date;
            const pending = ((await loadPendingBelongings(connection, [childId])).get(String(childId)) || [])
                .filter((row) => returnDue(row.semana, today));
            const authorized = await loadAuthorized(connection, childId);
            const data = returnInput(req.body);
            const error = validateReturn(data, { authorized, pending });
            if (error) {
                await connection.rollback();
                flash(req, 'warning', error);
                return res.redirect(back);
            }
            const person = authorized.find((item) => item.lugar === data.persona);
            await returnBelongings(connection, {
                childId, person, observation: data.observacion, actorId: req.session.usuario.id, via: 'semana', today,
                at: `${operation.date} ${operation.time}`
            });
            await connection.commit();
            flash(req, 'success', `${child.nombre}: se devolvieron sus pertenencias a ${person.nombre_completo}.`);
            return res.redirect(back);
        } catch (error) {
            await connection.rollback();
            console.error('Error al devolver las pertenencias:', error);
            return res.status(500).send('No fue posible registrar la devolución.');
        } finally {
            connection.release();
        }
    });

    router.post('/mis-grupos/:id/jornada', responsibleOnly,
        receiveFile(uploadJournalEvidence, 'Evidencia'), requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const childId = positiveId(req.body.menor_id);
        const time = typeof req.body.hora === 'string' ? req.body.hora.trim() : '';
        const backTo = groupId ? `/guarderia/mis-grupos/${groupId}` : '/guarderia/mis-grupos';
        const evidenceFile = req.file?.buffer?.length ? req.file : null;
        const { entry, error: entryError } = validateJournalEntry(req.body, { hasEvidence: Boolean(evidenceFile) });
        // La bitácora es de la jornada en curso: la fecha siempre es la operativa de hoy.
        const operationalTime = localOperationTime(now());
        const date = operationalTime.date;
        if (!groupId || !childId || !validDateTime(date, time) || entryError) {
            flash(req, 'warning', entryError || 'Indica la hora del registro.');
            return res.redirect(backTo);
        }
        if (time > operationalTime.time.slice(0, 5)) {
            flash(req, 'warning', 'La hora del registro no puede estar en el futuro.');
            return res.redirect(backTo);
        }
        let evidence = null;
        if (evidenceFile) {
            try {
                evidence = await normalizeEvidence(evidenceFile.buffer);
            } catch (error) {
                if (!(error instanceof EvidenceError)) throw error;
                flash(req, 'warning', `La evidencia ${error.message}`);
                return res.redirect(backTo);
            }
        }

        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[assignment]] = await db.execute(`
                SELECT g.id
                FROM grupos g JOIN salas s ON s.id = g.sala_id
                JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.menor_id = ? AND i.fin_at IS NULL
                WHERE g.id = ? AND g.responsable_id = ? AND g.activo = TRUE AND s.activa = TRUE
                FOR UPDATE
            `, [childId, groupId, req.session.usuario.id]);
            if (!assignment) {
                await db.rollback();
                return res.status(404).send('El menor ya no pertenece a uno de tus grupos activos.');
            }
            const [[present]] = await db.execute(`
                SELECT 1 AS presente FROM recepciones r
                WHERE r.menor_id = ? AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                  AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa) LIMIT 1
            `, [childId, date]);
            if (!present) {
                await db.rollback();
                flash(req, 'warning', 'El menor no tiene una recepción aceptada hoy; no se puede registrar su jornada.');
                return res.redirect(backTo);
            }
            const [inserted] = await db.execute(`
                INSERT INTO jornada_registros
                    (grupo_id, menor_id, tipo, ocurrido_at, descripcion, accion_tomada,
                     enfermeria_informada, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [groupId, childId, entry.type, `${date} ${time}:00`, entry.description, entry.actionTaken,
                entry.nurseInformed, req.session.usuario.id]);
            if (evidence) {
                await db.execute(
                    'INSERT INTO jornada_evidencias (registro_id, contenido, mime) VALUES (?, ?, ?)',
                    [inserted.insertId, evidence.content, evidence.mime]
                );
            }
            await db.commit();
            flash(req, 'success', {
                actividad: 'Actividad registrada en la jornada.',
                incidente: 'Incidente registrado en la jornada.',
                sintoma: 'Síntoma registrado en la jornada.'
            }[entry.type]);
        } catch (error) {
            await db.rollback();
            console.error('Error al registrar en la jornada:', error);
            flash(req, 'warning', 'No fue posible guardar el registro.');
        } finally {
            db.release();
        }
        return res.redirect(`/guarderia/mis-grupos/${groupId}`);
    });

    // Actividad grupal (HU 15): una misma actividad para varios menores presentes, un registro por menor.
    router.post('/mis-grupos/:id/jornada-grupal', responsibleOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const backTo = groupId ? `/guarderia/mis-grupos/${groupId}` : '/guarderia/mis-grupos';
        const childIds = selectedChildIds(req.body.menor_ids);
        const time = typeof req.body.hora === 'string' ? req.body.hora.trim() : '';
        const { entry, error: entryError } = validateJournalEntry({
            tipo: 'actividad', descripcion: req.body.descripcion, accion_tomada: req.body.accion_tomada
        });
        const operationalTime = localOperationTime(now());
        const date = operationalTime.date;
        if (!groupId || entryError || !validDateTime(date, time)) {
            flash(req, 'warning', entryError || 'Indica la hora de la actividad.');
            return res.redirect(backTo);
        }
        if (!childIds.length) {
            flash(req, 'warning', 'Marca al menos un menor presente para la actividad grupal.');
            return res.redirect(backTo);
        }
        if (time > operationalTime.time.slice(0, 5)) {
            flash(req, 'warning', 'La hora del registro no puede estar en el futuro.');
            return res.redirect(backTo);
        }

        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[group]] = await db.execute(`
                SELECT g.id FROM grupos g JOIN salas s ON s.id = g.sala_id
                WHERE g.id = ? AND g.responsable_id = ? AND g.activo = TRUE AND s.activa = TRUE
                FOR UPDATE
            `, [groupId, req.session.usuario.id]);
            if (!group) {
                await db.rollback();
                return res.status(404).send('Grupo no encontrado entre tus asignaciones.');
            }
            const placeholders = childIds.map(() => '?').join(', ');
            const [eligible] = await db.execute(`
                SELECT i.menor_id FROM inscripciones_grupo i
                WHERE i.grupo_id = ? AND i.fin_at IS NULL AND i.menor_id IN (${placeholders})
                  AND EXISTS(SELECT 1 FROM recepciones r WHERE r.menor_id = i.menor_id
                             AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                             AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa))
            `, [groupId, ...childIds, date]);
            if (eligible.length !== childIds.length) {
                await db.rollback();
                flash(req, 'warning', 'Algún menor marcado ya no está presente o no pertenece al grupo. Recarga la página y vuelve a intentarlo.');
                return res.redirect(backTo);
            }
            const occurredAt = `${date} ${time}:00`;
            await db.execute(`
                INSERT INTO jornada_registros
                    (grupo_id, menor_id, tipo, ocurrido_at, descripcion, accion_tomada,
                     enfermeria_informada, registro_grupal, registrado_por)
                VALUES ${childIds.map(() => '(?, ?, ?, ?, ?, ?, NULL, TRUE, ?)').join(', ')}
            `, childIds.flatMap((childId) => [
                groupId, childId, 'actividad', occurredAt, entry.description, entry.actionTaken, req.session.usuario.id
            ]));
            await db.commit();
            flash(req, 'success', `Actividad grupal registrada para ${childIds.length} ${childIds.length === 1 ? 'menor' : 'menores'}.`);
        } catch (error) {
            await db.rollback();
            console.error('Error al registrar actividad grupal:', error);
            flash(req, 'warning', 'No fue posible guardar la actividad grupal.');
        } finally {
            db.release();
        }
        return res.redirect(backTo);
    });

    // HU 20: un mismo alimento o toma para varios menores presentes, con lo que consumió cada uno.
    router.post('/mis-grupos/:id/alimentacion', responsibleOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const backTo = groupId ? `/guarderia/mis-grupos/${groupId}` : '/guarderia/mis-grupos';
        const time = typeof req.body.hora === 'string' ? req.body.hora.trim() : '';
        const { batch, error: batchError } = validateFeedingBatch(req.body);
        const operationalTime = localOperationTime(now());
        const date = operationalTime.date;
        if (!groupId || batchError || !validDateTime(date, time)) {
            flash(req, 'warning', batchError || 'Indica la hora de la comida o toma.');
            return res.redirect(`${backTo}#alimentacion`);
        }
        if (time > operationalTime.time.slice(0, 5)) {
            flash(req, 'warning', 'La hora del registro no puede estar en el futuro.');
            return res.redirect(`${backTo}#alimentacion`);
        }
        const childIds = batch.entries.map((item) => item.childId);
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[group]] = await db.execute(`
                SELECT g.id FROM grupos g JOIN salas s ON s.id = g.sala_id
                WHERE g.id = ? AND g.responsable_id = ? AND g.activo = TRUE AND s.activa = TRUE
                FOR UPDATE
            `, [groupId, req.session.usuario.id]);
            if (!group) {
                await db.rollback();
                return res.status(404).send('Grupo no encontrado entre tus asignaciones.');
            }
            const [eligible] = await db.execute(`
                SELECT i.menor_id, DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
                FROM inscripciones_grupo i JOIN menores m ON m.id = i.menor_id
                WHERE i.grupo_id = ? AND i.fin_at IS NULL AND i.menor_id IN (${childIds.map(() => '?').join(', ')})
                  AND EXISTS(SELECT 1 FROM recepciones r WHERE r.menor_id = i.menor_id
                             AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                             AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa))
            `, [groupId, ...childIds, date]);
            if (eligible.length !== childIds.length) {
                await db.rollback();
                flash(req, 'warning', 'Algún menor marcado ya no está presente o no pertenece al grupo. Recarga la página y vuelve a intentarlo.');
                return res.redirect(`${backTo}#alimentacion`);
            }
            const birthDates = new Map(eligible.map((row) => [Number(row.menor_id), row.fecha_nacimiento]));
            const occurredAt = `${date} ${time}:00`;
            await db.execute(`
                INSERT INTO alimentacion_registros
                    (grupo_id, menor_id, ocurrido_at, tipo, alimento, consumo, cantidad_ml, pidio_mas,
                     lugar, observacion, registrado_por)
                VALUES ${batch.entries.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}
            `, batch.entries.flatMap((item) => [
                groupId, item.childId, occurredAt, batch.type, batch.food, item.consumption, item.ml,
                item.askedMore, feedingPlace(birthDates.get(item.childId), date), item.note, req.session.usuario.id
            ]));
            await db.commit();
            flash(req, 'success', `Alimentación registrada para ${childIds.length} ${childIds.length === 1 ? 'menor' : 'menores'}.`);
        } catch (error) {
            await db.rollback();
            console.error('Error al registrar alimentación:', error);
            flash(req, 'warning', 'No fue posible guardar la alimentación.');
        } finally {
            db.release();
        }
        return res.redirect(`${backTo}#alimentacion`);
    });

    // Foto de identificación del menor para su responsable: sólo de menores inscritos actualmente en sus grupos.
    router.get('/mis-grupos/:id/menores/:menorId/foto', responsibleOnly, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const childId = positiveId(req.params.menorId);
        if (!groupId || !childId) return res.status(404).send('Foto no encontrada.');
        try {
            const [[photo]] = await pool.execute(`
                SELECT m.foto_contenido, m.foto_mime
                FROM menores m
                JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                JOIN grupos g ON g.id = i.grupo_id
                WHERE m.id = ? AND g.id = ? AND g.responsable_id = ? AND g.activo = TRUE
                LIMIT 1
            `, [childId, groupId, req.session.usuario.id]);
            if (!photo?.foto_contenido) return res.status(404).send('Foto no encontrada.');
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, max-age=120, must-revalidate');
            return res.type(photo.foto_mime).send(photo.foto_contenido);
        } catch (error) {
            console.error('Error al cargar foto del menor para su responsable:', error);
            return res.status(500).send('No fue posible cargar la foto.');
        }
    });

    router.get('/mis-grupos/:id/jornada/:registroId/evidencia', responsibleOnly, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const entryId = positiveId(req.params.registroId);
        if (!groupId || !entryId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime, j.menor_id
                FROM jornada_evidencias e
                JOIN jornada_registros j ON j.id = e.registro_id
                JOIN grupos g ON g.id = j.grupo_id
                WHERE e.registro_id = ? AND j.grupo_id = ? AND g.responsable_id = ? AND g.activo = TRUE
                LIMIT 1
            `, [entryId, groupId, req.session.usuario.id]);
            if (!file) return res.status(404).send('Evidencia no encontrada entre tus grupos.');
            return sendJournalEvidence(res, file, entryId);
        } catch (error) {
            console.error('Error al descargar evidencia de jornada:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    router.post('/mis-grupos/:id/materiales', responsibleOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const childId = positiveId(req.body.menor_id);
        const type = typeof req.body.tipo === 'string' ? req.body.tipo.trim() : '';
        const remaining = typeof req.body.dias_restantes === 'string' ? req.body.dias_restantes.trim() : '';
        const active = req.body.activo === 'on';
        if (!groupId || !childId || !['panales', 'leche'].includes(type)
            || !/^(?:0|[1-9]\d{0,2})$/.test(remaining) || Number(remaining) > 365) {
            flash(req, 'warning', 'Indica un material y los días restantes entre 0 y 365.');
            return res.redirect(groupId ? `/guarderia/mis-grupos/${groupId}` : '/guarderia/mis-grupos');
        }
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[child]] = await db.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [childId]);
            if (!child) {
                await db.rollback();
                return res.status(404).send('El menor ya no existe.');
            }
            const [[assignment]] = await db.execute(`
                SELECT g.id FROM grupos g JOIN salas s ON s.id = g.sala_id
                JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.menor_id = ? AND i.fin_at IS NULL
                WHERE g.id = ? AND g.responsable_id = ? AND g.activo = TRUE AND s.activa = TRUE
                FOR UPDATE
            `, [childId, groupId, req.session.usuario.id]);
            if (!assignment) {
                await db.rollback();
                return res.status(404).send('El menor ya no pertenece a uno de tus grupos activos.');
            }
            await db.execute(`
                INSERT INTO materiales_menor (menor_id, tipo, dias_restantes, activo, actualizado_por)
                VALUES (?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE dias_restantes = VALUES(dias_restantes),
                    activo = VALUES(activo), actualizado_por = VALUES(actualizado_por)
            `, [childId, type, Number(remaining), active, req.session.usuario.id]);
            await db.commit();
            flash(req, 'success', active
                ? 'Existencia estimada de material actualizada.' : 'Se desactivó el seguimiento de ese material.');
        } catch (error) {
            await db.rollback();
            console.error('Error al actualizar materiales del menor:', error);
            flash(req, 'warning', 'No fue posible actualizar el control de materiales.');
        } finally {
            db.release();
        }
        return res.redirect(`/guarderia/mis-grupos/${groupId}`);
    });

    router.post('/mis-grupos/:id/medicamentos/:recepcionId', responsibleOnly, requireCsrf, async (req, res) => {
        const groupId = positiveId(req.params.id);
        const receptionId = positiveId(req.params.recepcionId);
        const scheduledTime = typeof req.body.horario_programado === 'string'
            ? req.body.horario_programado.trim() : '';
        const administrationTime = typeof req.body.hora_administracion === 'string'
            ? req.body.hora_administracion.trim() : '';
        const administered = req.body.administrado === 'si' ? 1 : req.body.administrado === 'no' ? 0 : null;
        const observation = upperText(req.body.observacion, 2000);
        if (!groupId || !receptionId || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(scheduledTime)
            || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(administrationTime)
            || administered === null || !observation) {
            flash(req, 'warning', 'Completa el horario, el resultado, la hora real y la observación.');
            return res.redirect(groupId ? `/guarderia/mis-grupos/${groupId}` : '/guarderia/mis-grupos');
        }
        const operationalTime = localOperationTime(now());
        if (administrationTime > operationalTime.time.slice(0, 5)) {
            flash(req, 'warning', 'La hora real de administración no puede estar en el futuro.');
            return res.redirect(`/guarderia/mis-grupos/${groupId}`);
        }
        const db = await pool.getConnection();
        try {
            await db.beginTransaction();
            const [[prescription]] = await db.execute(`
                SELECT r.id, r.menor_id, r.medicamento_horario, r.medicamento_via,
                       r.medicamento_inicio, r.medicamento_fin
                FROM recepciones r
                JOIN grupos g ON g.id = ? AND g.responsable_id = ? AND g.activo = TRUE
                JOIN salas s ON s.id = g.sala_id AND s.activa = TRUE
                JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.menor_id = r.menor_id AND i.fin_at IS NULL
                WHERE r.id = ? AND r.fecha_operativa = ? AND r.estado = 'aceptado'
                  AND NOT EXISTS (SELECT 1 FROM entregas ent WHERE ent.menor_id = r.menor_id AND ent.fecha_operativa = r.fecha_operativa)
                  AND r.medicamento_nombre IS NOT NULL AND r.medicamento_entregado = TRUE
                  AND r.dosificador_entregado = TRUE AND r.medicamento_inicio <= ? AND r.medicamento_fin >= ?
                FOR UPDATE
            `, [groupId, req.session.usuario.id, receptionId,
                operationalTime.date, operationalTime.date, operationalTime.date]);
            if (!prescription) {
                await db.rollback();
                return res.status(404).send('No hay una receta vigente para este menor en tu grupo.');
            }
            if (!['ORAL', 'TÓPICA'].includes(prescription.medicamento_via)) {
                await db.rollback();
                return res.status(409).send('La receta no tiene una vía de administración permitida y confirmada.');
            }
            if (!medicationTimes(prescription.medicamento_horario).includes(scheduledTime)) {
                await db.rollback();
                return res.status(400).send('Ese horario no forma parte de la indicación médica registrada.');
            }
            if (administrationTime < scheduledTime) {
                await db.rollback();
                return res.status(400).send('No registres una dosis antes del horario indicado.');
            }
            await db.execute(`
                INSERT INTO administraciones_medicamento
                    (recepcion_id, grupo_id, menor_id, horario_programado, administrado,
                     hora_administracion, observacion, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [receptionId, groupId, prescription.menor_id, `${scheduledTime}:00`, administered,
                `${operationalTime.date} ${administrationTime}:00`, observation, req.session.usuario.id]);
            await db.commit();
            flash(req, 'success', administered
                ? 'Dosis administrada registrada.' : 'Dosis no administrada registrada con observación.');
        } catch (error) {
            await db.rollback();
            if (error.code === 'ER_DUP_ENTRY') {
                flash(req, 'warning', 'Ese horario de administración ya quedó registrado.');
            } else {
                console.error('Error al registrar administración de medicamento:', error);
                flash(req, 'warning', 'No fue posible guardar el registro de dosis.');
            }
        } finally {
            db.release();
        }
        return res.redirect(`/guarderia/mis-grupos/${groupId}`);
    });

    return router;
}
