import { Router } from 'express';
import { ageLabel, localOperationTime } from '../guarderia/rules.js';
import { loadAuthorized } from '../guarderia/authorized-people.js';
import {
    LATE_OPPORTUNITIES_PER_YEAR, NOTICE_CHANNELS, PICKUP_END, PICKUP_START, PICKUP_WINDOWS, RESTRICTION_STATUS,
    blockedPersonIds, buildDaySummary, classifyLatePickup, deliveryInput, evaluateDelivery, lateInput,
    loadDeliveryToday, loadNoticesToday, loadRestrictions, noticeInput, pickupWindow, restrictionInput,
    usedLateOpportunities, validateLatePickup, validateNotice, validateRestriction
} from '../guarderia/delivery.js';
import { loadActiveEnrollment } from '../guarderia/groups.js';
import { chosenReceiver, loadPickupOptions, loadRecentReceivers, usualReceiver } from '../guarderia/preload.js';
import { formatLongDate } from '../guarderia/today.js';
import {
    EvidenceError, normalizeEvidence, receiveFile, uploadRestrictionDocument
} from '../guarderia/uploads.js';

// Sprint 6 · entrega del menor (HU 23 a HU 28). Operador y administrador; la restricción, sólo administrador.

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function flash(req, type, message) {
    req.session.flash = { type, message };
}

async function loadChildBasics(db, childId, { lock = false } = {}) {
    const [[child]] = await db.execute(`
        SELECT id, nombre, apellidos, (foto_mime IS NOT NULL) AS tiene_foto,
               DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
        FROM menores WHERE id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}
    `, [childId]);
    return child || null;
}

// Lo ocurrido hoy con este menor, para el resumen que se comunica a quien recoge (HU 25).
async function loadDaySummaryData(db, childId, date) {
    const [[attentions], [journal], [feeding], [doses], [supplies], [pending], [measurements]] = await Promise.all([
        db.execute(`
            SELECT TIME_FORMAT(atendido_at, '%H:%i') AS hora, motivo, atencion, medicamento_nombre,
                   medicamento_via, medicamento_dosis, decision, familiar_avisado,
                   TIME_FORMAT(aviso_hora, '%H:%i') AS aviso_hora
            FROM enfermeria_atenciones WHERE menor_id = ? AND DATE(atendido_at) = ?
            ORDER BY atendido_at, id
        `, [childId, date]),
        db.execute(`
            SELECT tipo, descripcion, accion_tomada, TIME_FORMAT(ocurrido_at, '%H:%i') AS hora
            FROM jornada_registros WHERE menor_id = ? AND DATE(ocurrido_at) = ?
            ORDER BY ocurrido_at, id
        `, [childId, date]),
        db.execute(`
            SELECT tipo, alimento, consumo, cantidad_ml, pidio_mas, TIME_FORMAT(ocurrido_at, '%H:%i') AS hora
            FROM alimentacion_registros WHERE menor_id = ? AND DATE(ocurrido_at) = ?
            ORDER BY ocurrido_at, id
        `, [childId, date]),
        db.execute(`
            SELECT r.medicamento_nombre, r.medicamento_dosis,
                   TIME_FORMAT(a.horario_programado, '%H:%i') AS horario_programado,
                   TIME_FORMAT(a.hora_administracion, '%H:%i') AS hora_administracion,
                   a.administrado, a.observacion
            FROM administraciones_medicamento a JOIN recepciones r ON r.id = a.recepcion_id
            WHERE a.menor_id = ? AND DATE(a.hora_administracion) = ?
            ORDER BY a.hora_administracion, a.id
        `, [childId, date]),
        db.execute('SELECT tipo, dias_restantes, activo FROM materiales_menor WHERE menor_id = ? ORDER BY tipo', [childId]),
        db.execute(`
            SELECT descripcion, bloqueante FROM pendientes_menor
            WHERE menor_id = ? AND resuelto = FALSE ORDER BY bloqueante DESC, id
        `, [childId]),
        db.execute(`
            SELECT TIME_FORMAT(mc.medido_at, '%H:%i') AS hora, mc.peso_kg, mc.talla_cm,
                   (SELECT p.peso_kg FROM mediciones_crecimiento p WHERE p.menor_id = mc.menor_id
                      AND (p.medido_at < mc.medido_at OR (p.medido_at = mc.medido_at AND p.id < mc.id))
                    ORDER BY p.medido_at DESC, p.id DESC LIMIT 1) AS peso_anterior,
                   (SELECT p.talla_cm FROM mediciones_crecimiento p WHERE p.menor_id = mc.menor_id
                      AND (p.medido_at < mc.medido_at OR (p.medido_at = mc.medido_at AND p.id < mc.id))
                    ORDER BY p.medido_at DESC, p.id DESC LIMIT 1) AS talla_anterior
            FROM mediciones_crecimiento mc
            WHERE mc.menor_id = ? AND DATE(mc.medido_at) = ?
            ORDER BY mc.medido_at, mc.id
        `, [childId, date])
    ]);
    return { attentions, journal, feeding, doses, supplies, pending, measurements };
}

async function loadDeliveryContext(db, childId, operation) {
    const [salida, autorizados, restricciones, avisos, datosDia, usadas] = await Promise.all([
        loadDeliveryToday(db, childId, operation.date),
        loadAuthorized(db, childId),
        loadRestrictions(db, childId, operation.date),
        loadNoticesToday(db, childId, operation.date),
        loadDaySummaryData(db, childId, operation.date),
        usedLateOpportunities(db, childId, operation.date)
    ]);
    const bloqueados = blockedPersonIds(restricciones);
    // Vale el último aviso del día, siempre que ese ayudante siga en la ficha.
    const avisoVigente = avisos[0] && !avisos[0].ayudante_baja ? avisos[0] : null;
    return {
        salida, autorizados, bloqueados, avisos, avisoVigente,
        restriccionesVigentes: restricciones.filter((item) => item.estado === 'vigente' && !Number(item.persona_de_baja)),
        resumen: buildDaySummary(datosDia),
        enfermeriaPideRecoger: datosDia.attentions.filter((item) => item.decision === 'familia_recoge'),
        oportunidadesUsadas: usadas,
        ventana: pickupWindow(operation.time, { lateRecorded: Boolean(salida.late) })
    };
}

export default function createDeliveryRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();
    const testLateEnabled = process.env.NODE_ENV !== 'production';

    router.use((req, res, next) => {
        res.locals.ventanasSalida = PICKUP_WINDOWS;
        res.locals.mediosAviso = NOTICE_CHANNELS;
        res.locals.estadosRestriccion = RESTRICTION_STATUS;
        res.locals.oportunidadesPorAnio = LATE_OPPORTUNITIES_PER_YEAR;
        res.locals.horarioSalida = { inicio: PICKUP_START.slice(0, 5), fin: PICKUP_END.slice(0, 5) };
        res.locals.puedeRecogidaTardiaPrueba = testLateEnabled && req.session.usuario?.rol === 'administrador';
        next();
    });

    function requireAdmin(req, res, next) {
        return req.session.usuario?.rol === 'administrador'
            ? next() : res.status(403).send('Se requiere permiso de administrador.');
    }

    // Lista de salida del día: presentes por entregar y entregados (HU 27).
    router.get('/salida', async (req, res) => {
        try {
            const operation = localOperationTime(now());
            const date = operation.date;
            const [rows] = await pool.execute(`
                SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
                       g.nombre AS grupo_nombre, g.banda_edad, rr.recepcion_id, rr.hora_recibido, rr.medicamento_entregado,
                       e.id AS entrega_id, TIME_FORMAT(e.hora_entrega, '%H:%i') AS hora_entrega,
                       e.receptor_nombre, e.receptor_relacion, e.receptor_tipo, e.horario,
                       t.id AS tardia_id, t.oportunidad_numero, t.canalizar_dif,
                       EXISTS(SELECT 1 FROM enfermeria_atenciones a WHERE a.menor_id = m.id
                              AND DATE(a.atendido_at) = ? AND a.decision = 'familia_recoge') AS enfermeria_recoger,
                       (SELECT h.nombre_completo FROM avisos_recogida n
                        JOIN autorizados_menor h ON h.id = n.ayudante_id AND h.baja_at IS NULL
                        WHERE n.menor_id = m.id AND n.fecha = ? ORDER BY n.id DESC LIMIT 1) AS aviso_ayudante,
                       EXISTS(SELECT 1 FROM restricciones_autorizado ra
                              JOIN autorizados_menor aa ON aa.id = ra.autorizado_id AND aa.baja_at IS NULL
                              WHERE ra.menor_id = m.id AND ra.revocada_at IS NULL AND ra.fecha_inicio <= ?
                                AND (ra.fecha_fin IS NULL OR ra.fecha_fin >= ?)) AS restriccion_vigente
                FROM (SELECT menor_id, MIN(id) AS recepcion_id,
                             TIME_FORMAT(MIN(hora_operativa), '%H:%i') AS hora_recibido,
                             MAX(medicamento_entregado OR dosificador_entregado) AS medicamento_entregado
                      FROM recepciones WHERE fecha_operativa = ? AND estado = 'aceptado'
                      GROUP BY menor_id) rr
                JOIN menores m ON m.id = rr.menor_id
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                LEFT JOIN entregas e ON e.menor_id = m.id AND e.fecha_operativa = ?
                LEFT JOIN recogidas_tardias t ON t.menor_id = m.id AND t.fecha = ?
                ORDER BY m.apellidos, m.nombre
            `, [date, date, date, date, date, date, date]);
            const message = req.session.flash || null;
            delete req.session.flash;
            // Precarga: cada menor por entregar abre la entrega con la persona elegida (la propuesta primero).
            const pending = rows.filter((row) => !row.entrega_id);
            const pickup = await loadPickupOptions(pool, pending.map((row) => row.id), date);
            return res.render('guarderia/salida', {
                title: 'Salida de hoy', activePage: 'salida', usuarioActual: req.session.usuario,
                porEntregar: pending.map((row) => ({ ...row, recoger: pickup.get(String(row.id)) || { personas: [], propuesta: null } })),
                entregados: rows.filter((row) => row.entrega_id)
                    .sort((a, b) => b.hora_entrega.localeCompare(a.hora_entrega)),
                ventanaActual: pickupWindow(operation.time),
                horaActual: operation.time.slice(0, 5),
                fechaLarga: formatLongDate(date), flash: message
            });
        } catch (error) {
            console.error('Error al cargar la salida:', error);
            return res.status(500).send('No fue posible cargar la salida de hoy.');
        }
    });

    // `elegido`: el lugar de la persona elegida en la salida (`?receptor=`). Sin datos enviados, la entrega abre
    // precargada con esa persona, con el ayudante que avisó el tutor o con quien suele recogerlo.
    async function renderDelivery(req, res, childId, { status = 200, datos = null, errores = [], elegido = null } = {}) {
        const operation = localOperationTime(now());
        const menor = await loadChildBasics(pool, childId);
        if (!menor) return res.status(404).send('Menor no encontrado.');
        const [context, inscripcion, recientes] = await Promise.all([
            loadDeliveryContext(pool, childId, operation),
            loadActiveEnrollment(pool, childId),
            datos ? [] : loadRecentReceivers(pool, childId)
        ]);
        const pickupContext = { blockedIds: context.bloqueados, notice: context.avisoVigente };
        const propuestaEntrega = datos || context.salida.delivery ? null
            : chosenReceiver(elegido, context.autorizados, pickupContext)
                || usualReceiver(recientes, context.autorizados, pickupContext);
        const borradorTardia = req.session.formTardia?.menorId === childId ? req.session.formTardia.data : null;
        delete req.session.formTardia;
        const message = req.session.flash || null;
        delete req.session.flash;
        return res.status(status).render('guarderia/entrega', {
            title: `Entrega · ${menor.nombre} ${menor.apellidos}`, activePage: 'salida',
            usuarioActual: req.session.usuario, menor, inscripcion, ...context,
            datos: datos || { ...deliveryInput(), receptor: propuestaEntrega?.lugar || '' }, errores, borradorTardia,
            propuestaEntrega,
            operacion: { date: operation.date, time: operation.time.slice(0, 5) },
            edadTexto: ageLabel(menor.fecha_nacimiento, operation.date), flash: message
        });
    }

    // Reporte de un día ya entregado: quién recogió al menor y lo que se le comunicó. El detalle se arma con los
    // registros de ese día; las categorías marcadas son las que se confirmaron al entregar.
    router.get('/menores/:id/entregas/:fecha', async (req, res) => {
        const childId = positiveId(req.params.id);
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.params.fecha) ? req.params.fecha : null;
        if (!childId || !fecha) return res.status(404).send('Reporte no encontrado.');
        try {
            const child = await loadChildBasics(pool, childId);
            if (!child) return res.status(404).send('Menor no encontrado.');
            const [salida, datosDia] = await Promise.all([
                loadDeliveryToday(pool, childId, fecha),
                loadDaySummaryData(pool, childId, fecha)
            ]);
            if (!salida.delivery) return res.status(404).send('Ese día no hay una entrega registrada para este menor.');
            // Materiales y pendientes reflejan el estado actual, no el de ese día: no se incluyen en el reporte.
            const resumen = buildDaySummary(datosDia).filter((categoria) => categoria.key !== 'materiales');
            return res.render('guarderia/entrega-dia', {
                title: `Entrega del ${fecha} · ${child.nombre} ${child.apellidos}`, activePage: 'guarderia',
                usuarioActual: req.session.usuario, menor: child, fecha, fechaLarga: formatLongDate(fecha),
                salida, resumen, comunicados: new Set(salida.delivery.avisos.map((aviso) => aviso.clave)),
                oportunidadesPorAnio: LATE_OPPORTUNITIES_PER_YEAR
            });
        } catch (error) {
            console.error('Error al cargar el reporte de entrega:', error);
            return res.status(500).send('No fue posible cargar el reporte de entrega.');
        }
    });

    router.get('/menores/:id/entrega', async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        try {
            return await renderDelivery(req, res, childId, { elegido: req.query.receptor });
        } catch (error) {
            console.error('Error al preparar la entrega:', error);
            return res.status(500).send('No fue posible preparar la entrega.');
        }
    });

    // HU 23: un tutor avisa qué ayudante recogerá hoy al menor. Vale el último aviso del día.
    router.post('/menores/:id/entrega/aviso', requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const back = `/guarderia/menores/${childId}/entrega#aviso-heading`;
        try {
            const operation = localOperationTime(now());
            const { salida, autorizados, bloqueados } = await loadDeliveryContext(pool, childId, operation);
            if (!salida.reception || salida.delivery) {
                flash(req, 'warning', salida.delivery ? 'El menor ya se entregó hoy.' : 'El menor no tiene una recepción aceptada hoy.');
                return res.redirect(back);
            }
            const data = noticeInput(req.body);
            const { error, helper, tutor } = validateNotice(data, autorizados, bloqueados);
            if (error) {
                flash(req, 'danger', error);
                return res.redirect(back);
            }
            if (bloqueados.has(Number(helper.id))) {
                flash(req, 'danger', `${helper.nombre_completo} tiene una restricción vigente: no se le puede entregar al menor.`);
                return res.redirect(back);
            }
            await pool.execute(`
                INSERT INTO avisos_recogida (menor_id, fecha, ayudante_id, tutor_id, medio, hora_aviso, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `, [childId, operation.date, helper.id, tutor.id, data.medio, `${data.hora}:00`, req.session.usuario.id]);
            flash(req, 'success', `Aviso registrado: ${tutor.nombre_completo} indicó que hoy recoge ${helper.nombre_completo}. A nadie más se le entrega.`);
            return res.redirect(back);
        } catch (error) {
            console.error('Error al registrar el aviso del tutor:', error);
            return res.status(500).send('No fue posible registrar el aviso.');
        }
    });

    // HU 28: recogida después de las 16:00. Se documenta antes de entregar al menor.
    router.post('/menores/:id/recogida-tardia', requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const back = `/guarderia/menores/${childId}/entrega#tardia-heading`;
        const data = lateInput(req.body);
        if (data.prueba && !(testLateEnabled && req.session.usuario.rol === 'administrador')) {
            return res.status(403).send('La recogida tardía de prueba requiere permiso de administrador.');
        }
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const menor = await loadChildBasics(connection, childId, { lock: true });
            if (!menor) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const operation = localOperationTime(now());
            const salida = await loadDeliveryToday(connection, childId, operation.date);
            let error = null;
            if (!salida.reception) error = 'El menor no tiene una recepción aceptada hoy.';
            else if (salida.delivery) error = 'El menor ya se entregó hoy.';
            else if (salida.late) error = 'La recogida tardía de hoy ya está documentada.';
            else if (operation.time <= PICKUP_END && !data.prueba) {
                error = `La recogida tardía se documenta después de las ${PICKUP_END.slice(0, 5)}.`;
            }
            const used = await usedLateOpportunities(connection, childId, operation.date);
            error ||= validateLatePickup(data, used);
            if (error) {
                await connection.rollback();
                req.session.formTardia = { menorId: childId, data };
                flash(req, 'danger', error);
                return res.redirect(back);
            }
            const { opportunity } = classifyLatePickup(data, used);
            await connection.execute(`
                INSERT INTO recogidas_tardias (menor_id, recepcion_id, fecha, aviso_familia, aviso_por, aviso_hora,
                    justificacion, justificada, oportunidad_numero, reporte_descripcion, reporte_hora,
                    canalizar_dif, prueba, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                childId, salida.reception.id, operation.date, data.aviso_familia, data.aviso_por || null,
                data.aviso_hora ? `${data.aviso_hora}:00` : null, data.justificacion || null,
                data.aviso_familia && data.justificada, opportunity, data.reporte_descripcion || null,
                data.reporte_hora ? `${data.reporte_hora}:00` : null, !opportunity && data.canalizar_dif,
                data.prueba, req.session.usuario.id
            ]);
            await connection.commit();
            const year = operation.date.slice(0, 4);
            flash(req, opportunity ? 'warning' : 'danger', opportunity
                ? `Retraso avisado y justificado: se usó la oportunidad ${opportunity} de ${LATE_OPPORTUNITIES_PER_YEAR} de ${year}. Espera a la familia y registra la entrega.`
                : `Reporte registrado${data.canalizar_dif ? ' y caso canalizado al DIF' : ''}. Si llega una persona autorizada antes, la entrega se registra con el reporte.`);
            return res.redirect(back);
        } catch (error) {
            await connection.rollback();
            console.error('Error al documentar la recogida tardía:', error);
            return res.status(500).send('No fue posible documentar la recogida tardía.');
        } finally {
            connection.release();
        }
    });

    // HU 23, 25, 26 y 27: entrega a una persona autorizada, con avisos, devolución de medicamento y acuse.
    router.post('/menores/:id/entrega', requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        if (!childId) return res.status(404).send('Menor no encontrado.');
        const data = deliveryInput(req.body);
        const connection = await pool.getConnection();
        let reasons = [];
        try {
            await connection.beginTransaction();
            // Bloquea la ficha: dos salidas simultáneas del mismo menor se serializan.
            const menor = await loadChildBasics(connection, childId, { lock: true });
            if (!menor) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const operation = localOperationTime(now());
            const context = await loadDeliveryContext(connection, childId, operation);
            const { salida } = context;
            if (!salida.reception) reasons = ['El menor no tiene una recepción aceptada hoy; no hay jornada que cerrar.'];
            else if (salida.delivery) reasons = [`El menor ya se entregó hoy a las ${salida.delivery.hora_entrega}.`];
            let person = null;
            if (!reasons.length) {
                ({ reasons, person } = evaluateDelivery({
                    data, authorized: context.autorizados, blockedIds: context.bloqueados,
                    notice: context.avisoVigente, window: context.ventana, lateRecord: salida.late,
                    summaryKeys: context.resumen.map((category) => category.key), medication: salida.reception
                }));
            }
            if (reasons.length) {
                await connection.rollback();
                return await renderDelivery(req, res, childId, { status: 400, datos: data, errores: reasons });
            }
            const toDif = data.receptor === 'dif';
            const medication = salida.reception;
            await connection.execute(`
                INSERT INTO entregas (menor_id, recepcion_id, fecha_operativa, hora_entrega, horario, motivo_anticipada,
                    receptor_tipo, autorizado_id, receptor_nombre, receptor_relacion, identidad_verificada,
                    identificacion_en_expediente, aviso_recogida_id, recogida_tardia_id, dif_folio, avisos_json,
                    medicamento_devuelto, dosificador_devuelto, devolucion_observacion, acuse_recibido, entregado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                childId, medication.id, operation.date, operation.time, context.ventana,
                context.ventana === 'anticipada' ? data.motivo_anticipada : null,
                toDif ? 'dif' : person.tipo, toDif ? null : person.id,
                toDif ? data.dif_funcionario : person.nombre_completo,
                toDif ? 'DIF' : (person.relacion || person.etiqueta.toUpperCase()),
                data.identidad_verificada, toDif ? false : Boolean(Number(person.tiene_identificacion)),
                !toDif && person.tipo === 'ayudante' ? context.avisoVigente.id : null,
                salida.late?.id || null, toDif ? data.dif_folio : null,
                JSON.stringify(context.resumen.map((category) => ({
                    clave: category.key, titulo: category.title, elementos: category.items.length, comunicado: true
                }))),
                medication.medicamento_entregado ? data.medicamento_devuelto : null,
                medication.dosificador_entregado ? data.dosificador_devuelto : null,
                data.devolucion_observacion || null, data.acuse_recibido, req.session.usuario.id
            ]);
            await connection.commit();
            const receptor = toDif ? `${data.dif_funcionario} (DIF)` : person.nombre_completo;
            flash(req, 'success', `${menor.nombre} ${menor.apellidos}: entregado a ${receptor} a las ${operation.time.slice(0, 5)}. Su jornada quedó cerrada.`);
            return res.redirect('/guarderia/salida');
        } catch (error) {
            await connection.rollback();
            if (error?.code === 'ER_DUP_ENTRY') {
                flash(req, 'warning', 'El menor ya se entregó hoy; no se registra una segunda salida.');
                return res.redirect('/guarderia/salida');
            }
            console.error('Error al registrar la entrega:', error);
            return res.status(500).send('No fue posible registrar la entrega.');
        } finally {
            connection.release();
        }
    });

    // HU 24: restricción documentada (por ejemplo, una orden judicial) para una persona autorizada.
    router.post('/menores/:id/restricciones', requireAdmin, receiveFile(uploadRestrictionDocument, 'Documento'),
        requireCsrf, async (req, res) => {
            const childId = positiveId(req.params.id);
            if (!childId) return res.status(404).send('Menor no encontrado.');
            const back = `/guarderia/menores/${childId}#autorizados-heading`;
            const data = restrictionInput(req.body);
            try {
                const today = localOperationTime(now()).date;
                const autorizados = await loadAuthorized(pool, childId);
                let document = null;
                let error = null;
                if (req.file) {
                    try {
                        document = await normalizeEvidence(req.file.buffer);
                    } catch (uploadError) {
                        if (!(uploadError instanceof EvidenceError)) throw uploadError;
                        error = `El documento ${uploadError.message}`;
                    }
                }
                error ||= validateRestriction(data, today, {
                    hasDocument: Boolean(document), personIds: autorizados.map((person) => person.id)
                });
                if (error) {
                    req.session.formRestriccion = { menorId: childId, data };
                    flash(req, 'danger', error);
                    return res.redirect(back);
                }
                const connection = await pool.getConnection();
                try {
                    await connection.beginTransaction();
                    const [inserted] = await connection.execute(`
                        INSERT INTO restricciones_autorizado (menor_id, autorizado_id, motivo, documento,
                            fecha_inicio, fecha_fin, registrada_por)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `, [childId, Number(data.autorizado_id), data.motivo, data.documento, data.fecha_inicio,
                        data.fecha_fin || null, req.session.usuario.id]);
                    await connection.execute(
                        'INSERT INTO restricciones_documentos (restriccion_id, contenido, mime) VALUES (?, ?, ?)',
                        [inserted.insertId, document.content, document.mime]
                    );
                    await connection.commit();
                } catch (dbError) {
                    await connection.rollback();
                    throw dbError;
                } finally {
                    connection.release();
                }
                const person = autorizados.find((item) => Number(item.id) === Number(data.autorizado_id));
                flash(req, 'success', `Restricción registrada: no se entregará el menor a ${person.nombre_completo} mientras esté vigente.`);
                return res.redirect(back);
            } catch (error) {
                console.error('Error al registrar la restricción:', error);
                return res.status(500).send('No fue posible registrar la restricción.');
            }
        });

    router.post('/menores/:id/restricciones/:restrictionId/revocar', requireAdmin, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const restrictionId = positiveId(req.params.restrictionId);
        if (!childId || !restrictionId) return res.status(404).send('Restricción no encontrada.');
        const back = `/guarderia/menores/${childId}#autorizados-heading`;
        const reason = typeof req.body.motivo_revocacion === 'string'
            ? req.body.motivo_revocacion.trim().toLocaleUpperCase('es-MX').slice(0, 255) : '';
        if (!reason) {
            flash(req, 'danger', 'Escribe el motivo para revocar la restricción (por ejemplo, una nueva resolución).');
            return res.redirect(back);
        }
        try {
            const [result] = await pool.execute(`
                UPDATE restricciones_autorizado
                SET revocada_at = CURRENT_TIMESTAMP, revocada_por = ?, motivo_revocacion = ?
                WHERE id = ? AND menor_id = ? AND revocada_at IS NULL
            `, [req.session.usuario.id, reason, restrictionId, childId]);
            flash(req, result.affectedRows ? 'success' : 'warning',
                result.affectedRows ? 'Restricción revocada; queda en el historial.' : 'La restricción ya no estaba activa.');
            return res.redirect(back);
        } catch (error) {
            console.error('Error al revocar la restricción:', error);
            return res.status(500).send('No fue posible revocar la restricción.');
        }
    });

    router.get('/menores/:id/restricciones/:restrictionId/documento', requireAdmin, async (req, res) => {
        const childId = positiveId(req.params.id);
        const restrictionId = positiveId(req.params.restrictionId);
        if (!childId || !restrictionId) return res.status(404).send('Documento no encontrado.');
        try {
            const [[file]] = await pool.execute(`
                SELECT d.contenido, d.mime FROM restricciones_documentos d
                JOIN restricciones_autorizado r ON r.id = d.restriccion_id
                WHERE r.id = ? AND r.menor_id = ? LIMIT 1
            `, [restrictionId, childId]);
            if (!file) return res.status(404).send('Documento no encontrado.');
            const extension = file.mime === 'application/pdf' ? 'pdf' : 'webp';
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `attachment; filename="RESTRICCION_MENOR_${childId}_${restrictionId}.${extension}"`);
            return res.type(file.mime).send(file.contenido);
        } catch (error) {
            console.error('Error al descargar el documento de la restricción:', error);
            return res.status(500).send('No fue posible descargar el documento.');
        }
    });

    return router;
}
