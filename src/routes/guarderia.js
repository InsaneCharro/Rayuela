import { Router } from 'express';
import sharp from 'sharp';
import {
    ageInDays,
    ageLabel,
    evaluateReception,
    MEDICATION_HOURS,
    MEDICATION_MINUTES,
    MEDICATION_PRESENTATIONS,
    MEDICATION_ROUTES,
    MEDICATION_UNITS,
    localOperationTime,
    receptionForm,
    resolveReceptionCarrier,
    resolvePendingItems,
    validateReceptionForm
} from '../guarderia/rules.js';
import {
    AUTHORIZED_SLOTS, HELPER_RELATIONSHIPS, SLOT_KEYS, TUTOR_RELATIONS, applyAuthorizedChanges,
    authorizedFormData, emptyAuthorizedPeople, loadAuthorized, planAuthorizedChanges,
    readAuthorizedPeople, validateAuthorizedPeople
} from '../guarderia/authorized-people.js';
import createDeliveryRouter from './delivery.js';
import createCredentialsRouter from './credentials.js';
import createOperationsRouter from './operations.js';
import createDocumentsRouter from './documents.js';
import createCycleRouter from './cycle.js';
import { loadChildDocuments } from '../guarderia/documents.js';
import { loadDeliveryHistory, loadDeliveryToday, loadRestrictions } from '../guarderia/delivery.js';
import {
    AddressError, STORED_ADDRESS_COLUMNS, addressJoins, addressSelect, emptyAddress, readAddress, resolveColonia,
    storedAddressValues, validateAddress
} from '../guarderia/address.js';
import {
    attachReceptionReasons, medicationScheduleSql, saveMedicationTimes, saveReceptionReasons
} from '../guarderia/normalization.js';
import { plural, upperText } from '../guarderia/text.js';
import { createStreetCatalog } from '../guarderia/streets.js';
import {
    EvidenceError, isPdf, normalizeEvidence, photoMime, receiveFile,
    uploadOfficialId, uploadPhoto, uploadReceptionEvidence
} from '../guarderia/uploads.js';
import { groupAdmissionIssue, loadActiveEnrollment, loadGroupOptions } from '../guarderia/groups.js';
import createGroupsRouter, { sendJournalEvidence } from './groups.js';
import createNursingRouter, { sendNursingEvidence } from './nursing.js';
import createDietsRouter from './diets.js';
import { JOURNAL_TYPES } from '../guarderia/journal.js';
import { supplyAlert } from '../guarderia/supplies.js';
import { DIET_CATEGORIES, DIET_STATUS, dietStatus, loadActiveRestrictions } from '../guarderia/diets.js';
import { CONSUMPTION, FEEDING_PLACES, FEEDING_TYPES } from '../guarderia/feeding.js';
import {
    ATTENTION_DECISIONS, ATTENTION_REASONS, MONTHLY_STATUS, formatDelta, growthEvolution, monthlyStatus
} from '../guarderia/nursing.js';
import {
    TODAY_STATUS, formatLongDate, loadTodaySummary, sortByTodayStatus, todayStatus
} from '../guarderia/today.js';
import createWithdrawalsRouter from './withdrawals.js';
import createWaitlistRouter from './waitlist.js';
import createFeesRouter from './fees.js';
import {
    loadActiveSchedule, loadActiveWithdrawal, loadBlockingWithdrawal, loadWithdrawalHistory, scheduleStatus
} from '../guarderia/withdrawals.js';
import { FEE_STATUS, formatMoney, loadFeeSummaries } from '../guarderia/fees.js';
import { ageExit, formatDate } from '../guarderia/cycle.js';
import { GroupAssignmentError } from '../guarderia/groups.js';
import { enrollFromWaitlist, loadAcceptedRequest, waitlistFormContext } from '../guarderia/enrollment.js';
import { childDraftFromRequest } from '../guarderia/waitlist.js';
import createSickLeaveRouter from './sick-leave.js';
import createBelongingsRouter from './belongings.js';
import { ABSENCE_CHANNELS, closeSickLeave, loadActiveSickLeaves, loadSickLeaveState } from '../guarderia/sick-leave.js';
import {
    BELONGING_ITEMS, itemsLabel, loadBelongingsHistory, loadPendingBelongings, loadWeekBelongings,
    missingBelongings, mondayOf, returnDue, saveBelongingsReceipt
} from '../guarderia/belongings.js';
import {
    carrierPreset, loadPreviousBelongings, loadRecentCarriers, usualBelongings, usualCarrier
} from '../guarderia/preload.js';

const EMPTY_CHILD = {
    nombre: '', apellido_paterno: '', apellido_materno: '', fecha_nacimiento: '',
    ...emptyAuthorizedPeople(), ...emptyAddress()
};
// `apellidos` es una columna calculada y el domicilio se guarda como llave a la colonia del catálogo.
const CHILD_COLUMNS = [
    'nombre', 'apellido_paterno', 'apellido_materno', 'fecha_nacimiento',
    ...STORED_ADDRESS_COLUMNS
];

function parseId(value) {
    return /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0
        ? Number(value) : null;
}

function readText(value, max) {
    return upperText(value, max);
}

function emptyToNull(value) {
    return value || null;
}

function childForm(body = {}) {
    return {
        nombre: readText(body.nombre, 120),
        apellido_paterno: readText(body.apellido_paterno, 100),
        apellido_materno: readText(body.apellido_materno, 100),
        fecha_nacimiento: readText(body.fecha_nacimiento, 10),
        ...readAuthorizedPeople(body),
        ...readAddress(body)
    };
}

function validateChildForm(datos, today, { requireAddress = true, currentAuthorized = [] } = {}) {
    if (!datos.nombre || !datos.apellido_paterno || !datos.fecha_nacimiento) {
        return 'Completa nombre, apellido paterno y fecha de nacimiento.';
    }
    const personError = validateAuthorizedPeople(datos, currentAuthorized);
    if (personError) return personError;
    const addressError = validateAddress(datos, { required: requireAddress });
    if (addressError) return addressError;
    const age = ageInDays(datos.fecha_nacimiento, today);
    return age === null || age < 0
        ? 'Ingresa una fecha de nacimiento válida que no sea futura.' : null;
}

async function childValues(db, datos) {
    const coloniaId = await resolveColonia(db, datos);
    return [
        datos.nombre, datos.apellido_paterno, emptyToNull(datos.apellido_materno), datos.fecha_nacimiento,
        ...storedAddressValues(datos, coloniaId)
    ];
}

async function loadChild(db, id) {
    const [rows] = await db.execute(`
        SELECT m.id, m.nombre, m.apellidos, m.apellido_paterno, m.apellido_materno,
               DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
               ${addressSelect('m')},
               (m.foto_mime IS NOT NULL) AS tiene_foto, m.created_at
        FROM menores m
        ${addressJoins('m')}
        WHERE m.id = ? LIMIT 1
    `, [id]);
    return rows[0] || null;
}

async function loadPending(db, id) {
    const [rows] = await db.execute(`
        SELECT id, descripcion, bloqueante, created_at
        FROM pendientes_menor
        WHERE menor_id = ? AND resuelto = FALSE
        ORDER BY bloqueante DESC, id DESC
    `, [id]);
    return rows;
}

async function loadSupplies(db, id) {
    const [rows] = await db.execute(`
        SELECT tipo, dias_restantes, activo,
               DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i') AS actualizado
        FROM materiales_menor WHERE menor_id = ? ORDER BY tipo
    `, [id]);
    return rows;
}

function exhaustedSupplyItems(supplies = []) {
    return supplies.filter((item) => item.activo && Number(item.dias_restantes) === 0)
        .map((item) => item.tipo === 'panales' ? 'PAÑALES' : 'LECHE');
}

async function loadHistory(db, id, requestedPage = 1) {
    const pageSize = 20;
    const [counts] = await db.execute('SELECT COUNT(*) AS total FROM recepciones WHERE menor_id = ?', [id]);
    const totalPages = Math.max(1, Math.ceil(counts[0].total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const [rows] = await db.execute(`
        SELECT id, DATE_FORMAT(fecha_operativa, '%Y-%m-%d') AS fecha_operativa,
               TIME_FORMAT(hora_operativa, '%H:%i') AS hora_operativa,
               estado, portador_nombre, portador_relacion, gafete_invitado,
               lesion, lesion_descripcion, lesion_origen, enfermo, receta_presentada,
               medico_nombre, medico_cedula,
               DATE_FORMAT(fecha_revision, '%Y-%m-%d') AS fecha_revision,
               DATE_FORMAT(receta_vigente_hasta, '%Y-%m-%d') AS receta_vigente_hasta,
               autoriza_convivencia, tratamiento, medicamento_nombre, medicamento_via,
               medicamento_dosis, ${medicationScheduleSql('recepciones')}, medicamento_cantidad,
               medicamento_dosis_cantidad, medicamento_dosis_unidad,
               medicamento_cantidad_numero, medicamento_presentacion,
               DATE_FORMAT(medicamento_inicio, '%Y-%m-%d') AS medicamento_inicio,
               DATE_FORMAT(medicamento_fin, '%Y-%m-%d') AS medicamento_fin,
               medicamento_entregado, dosificador_entregado,
               restriccion_alimenticia,
               DATE_FORMAT(restriccion_inicio, '%Y-%m-%d') AS restriccion_inicio,
               DATE_FORMAT(restriccion_fin, '%Y-%m-%d') AS restriccion_fin,
               llegada_tardia, motivo_atraso,
               (SELECT COUNT(*) FROM recepcion_recetas_pdf p WHERE p.recepcion_id = recepciones.id) AS tiene_pdf,
               (SELECT COUNT(*) FROM recepcion_lesiones_archivos a WHERE a.recepcion_id = recepciones.id) AS tiene_lesion_archivo
        FROM recepciones WHERE menor_id = ? ORDER BY id DESC LIMIT ? OFFSET ?
    `, [id, pageSize, (page - 1) * pageSize]);
    return {
        items: await attachReceptionReasons(db, rows),
        page, totalPages, total: counts[0].total
    };
}

async function loadLastInjury(db, id) {
    const [rows] = await db.execute(`
        SELECT DATE_FORMAT(fecha_operativa, '%Y-%m-%d') AS fecha_operativa,
               lesion_descripcion, lesion_origen
        FROM recepciones
        WHERE menor_id = ? AND lesion = TRUE
        ORDER BY id DESC LIMIT 1
    `, [id]);
    return rows[0] || null;
}

async function loadRecentPrescription(db, id, date) {
    const [rows] = await db.execute(`
        SELECT medico_nombre, medico_cedula,
               DATE_FORMAT(fecha_revision, '%Y-%m-%d') AS fecha_revision,
               DATE_FORMAT(receta_vigente_hasta, '%Y-%m-%d') AS receta_vigente_hasta,
               tratamiento, medicamento_nombre, medicamento_via, medicamento_dosis,
               medicamento_dosis_cantidad, medicamento_dosis_unidad,
               ${medicationScheduleSql('recepciones')}, medicamento_cantidad,
               medicamento_cantidad_numero, medicamento_presentacion,
               DATE_FORMAT(medicamento_inicio, '%Y-%m-%d') AS medicamento_inicio,
               DATE_FORMAT(medicamento_fin, '%Y-%m-%d') AS medicamento_fin,
               restriccion_alimenticia,
               DATE_FORMAT(restriccion_inicio, '%Y-%m-%d') AS restriccion_inicio,
               DATE_FORMAT(restriccion_fin, '%Y-%m-%d') AS restriccion_fin
        FROM recepciones
        WHERE menor_id = ? AND estado = 'aceptado' AND receta_presentada = TRUE
          AND receta_vigente_hasta >= ?
        ORDER BY id DESC LIMIT 1
    `, [id, date]);
    return rows[0] || null;
}

// Sprint 7: la recepción también muestra si el menor está dado de baja, si su familia debe cuotas (sólo el
// aviso, sin montos) y si está en permanencia por edad hasta el cierre del ciclo.
// Reposo por enfermedad y pertenencias (3 dic 2026): el regreso tras salir enfermo pide el justificante, y el
// primer día que asiste en la semana la familia trae las pertenencias.
async function loadReceptionContext(db, id, date, time = '00:00:00') {
    const semana = mondayOf(date);
    const [pendientes, ultimaLesion, recetaPrevia, inscripcion, suministros, autorizados, baja, cuotas, [[nacimiento]],
        reposo, registroSemana, pendientesPertenencias, visitas, semanaAnterior] = await Promise.all([
        loadPending(db, id), loadLastInjury(db, id), loadRecentPrescription(db, id, date),
        loadActiveEnrollment(db, id), loadSupplies(db, id), loadAuthorized(db, id),
        loadBlockingWithdrawal(db, id, date), loadFeeSummaries(db, [id], date),
        db.execute("SELECT DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha FROM menores WHERE id = ?", [id]),
        loadSickLeaveState(db, id, date, time), loadWeekBelongings(db, id, semana), loadPendingBelongings(db, [id]),
        loadRecentCarriers(db, id), loadPreviousBelongings(db, id, semana)
    ]);
    return {
        pendientes, ultimaLesion, recetaPrevia, inscripcion, suministros, autorizados, baja,
        adeudoCuotas: cuotas.get(String(id))?.estado === 'adeudo',
        egresoEdad: nacimiento ? ageExit(nacimiento.fecha, date) : null,
        reposo,
        pertenencias: {
            semana, registro: registroSemana,
            anteriores: (pendientesPertenencias.get(String(id)) || []).filter((row) => row.semana < semana)
        },
        articulosPertenencia: BELONGING_ITEMS,
        // Precarga: quien suele traerlo y, si toca traerlas, las pertenencias de la última semana registrada.
        propuestaPortador: usualCarrier(visitas, autorizados),
        pertenenciasHabituales: registroSemana ? null : usualBelongings(semanaAnterior)
    };
}

// Formulario nuevo de recepción con quien suele traer al menor ya seleccionado.
function preloadedReceptionForm(context) {
    return { ...receptionForm(), ...carrierPreset(context.propuestaPortador) };
}

// Lo que la regla de recepción necesita del reposo y de las pertenencias de la semana.
function receptionExtras(datos, reposo, registroSemana, certificate) {
    return {
        sickLeave: { leave: reposo.activo, certificate, meeting: reposo.citaRequerida },
        belongings: { required: !registroSemana, missing: missingBelongings(datos.pertenencias) }
    };
}

// Datos para el formulario de la ficha: los 5 lugares y las listas de relación de tutores y ayudantes.
function childFormLocals(autorizados = []) {
    return {
        lugaresAutorizados: AUTHORIZED_SLOTS,
        relacionesTutor: TUTOR_RELATIONS,
        parentescosAyudante: HELPER_RELATIONSHIPS,
        autorizadosActuales: new Map(autorizados.map((person) => [person.lugar, person]))
    };
}

export default function createGuarderiaRouter(pool, requireCsrf, { now = () => new Date() } = {}) {
    const router = Router();
    const streets = createStreetCatalog(pool);
    const testLateEntryEnabled = process.env.NODE_ENV !== 'production';
    router.use((req, res, next) => {
        res.locals.medicamentoUnidades = MEDICATION_UNITS;
        res.locals.medicamentoPresentaciones = MEDICATION_PRESENTATIONS;
        res.locals.medicamentoVias = MEDICATION_ROUTES;
        res.locals.medicamentoHoras = MEDICATION_HOURS;
        res.locals.medicamentoMinutos = MEDICATION_MINUTES;
        res.locals.tiposJornada = JOURNAL_TYPES;
        res.locals.avisoMaterial = supplyAlert;
        res.locals.plural = plural;
        res.locals.categoriasDieta = DIET_CATEGORIES;
        res.locals.estadosDieta = DIET_STATUS;
        res.locals.tiposAlimentacion = FEEDING_TYPES;
        res.locals.consumos = CONSUMPTION;
        res.locals.lugaresAlimentacion = FEEDING_PLACES;
        res.locals.motivosEnfermeria = ATTENTION_REASONS;
        res.locals.decisionesEnfermeria = ATTENTION_DECISIONS;
        res.locals.estadosMedicion = MONTHLY_STATUS;
        res.locals.formatearDiferencia = formatDelta;
        res.locals.puedeEntradaTardiaPrueba = testLateEntryEnabled
            && req.usuario?.rol === 'administrador';
        res.locals.fechaLegible = formatDate;
        res.locals.estadosCuota = FEE_STATUS;
        res.locals.moneda = formatMoney;
        res.locals.etiquetaPertenencias = itemsLabel;
        next();
    });

    function requireAdmin(req, res, next) {
        return req.usuario?.rol === 'administrador'
            ? next() : res.status(403).send('Se requiere permiso de administrador.');
    }

    // Cada rol operativo queda limitado a su módulo: el responsable a sus grupos y enfermería a su panel.
    router.use((req, res, next) => {
        const rol = req.usuario?.rol;
        // La lista de emergencia es para todo el personal; la ruta filtra lo que ve cada rol.
        if (req.path === '/emergencia') return next();
        if (rol === 'responsable') {
            if (req.path === '/') return res.redirect('/guarderia/mis-grupos');
            return req.path === '/mis-grupos' || req.path.startsWith('/mis-grupos/')
                ? next() : res.status(403).send('Esta cuenta sólo puede consultar sus grupos asignados.');
        }
        if (rol === 'enfermeria') {
            if (req.path === '/') return res.redirect('/guarderia/enfermeria');
            return req.path === '/enfermeria' || req.path.startsWith('/enfermeria/')
                ? next() : res.status(403).send('Esta cuenta sólo puede usar el módulo de enfermería.');
        }
        return next();
    });
    router.use(createGroupsRouter(pool, requireCsrf, now));
    router.use('/enfermeria', createNursingRouter(pool, requireCsrf, now));
    router.use(createDietsRouter(pool, requireCsrf, now));
    router.use(createDeliveryRouter(pool, requireCsrf, now));
    router.use(createWithdrawalsRouter(pool, requireCsrf, now));
    router.use(createWaitlistRouter(pool, requireCsrf, now));
    router.use(createFeesRouter(pool, requireCsrf, now));
    router.use(createCredentialsRouter(pool, now));
    router.use(createOperationsRouter(pool, now));
    router.use(createDocumentsRouter(pool, requireCsrf, now));
    router.use(createSickLeaveRouter(pool, requireCsrf, now));
    router.use(createBelongingsRouter(pool, now));
    router.use(createCycleRouter(pool, requireCsrf, now));

    router.get('/', async (req, res) => {
        try {
            const fechaActual = localOperationTime(now()).date;
            const [menores] = await pool.execute(`
                SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
                       DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
                       g.nombre AS grupo_nombre, g.banda_edad, g.activo AS grupo_activo,
                       s.activa AS sala_activa, u.rol AS responsable_rol,
                       (SELECT TIME_FORMAT(MIN(r.hora_operativa), '%H:%i') FROM recepciones r
                        WHERE r.menor_id = m.id AND r.fecha_operativa = ? AND r.estado = 'aceptado') AS hora_recibido,
                       (SELECT COUNT(*) FROM recepciones r
                        WHERE r.menor_id = m.id AND r.fecha_operativa = ? AND r.estado = 'rechazado') AS rechazos_hoy,
                       EXISTS(SELECT 1 FROM enfermeria_atenciones a WHERE a.menor_id = m.id
                              AND DATE(a.atendido_at) = ? AND a.decision = 'familia_recoge') AS enfermeria_recoger,
                       (SELECT TIME_FORMAT(e.hora_entrega, '%H:%i') FROM entregas e
                        WHERE e.menor_id = m.id AND e.fecha_operativa = ? LIMIT 1) AS hora_entregado,
                       (SELECT DATE_FORMAT(bp.fecha_efectiva, '%Y-%m-%d') FROM bajas_programadas bp
                        WHERE bp.menor_id = m.id AND bp.cancelada_at IS NULL AND bp.baja_id IS NULL LIMIT 1) AS baja_programada
                FROM menores m
                LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
                LEFT JOIN grupos g ON g.id = i.grupo_id
                LEFT JOIN salas s ON s.id = g.sala_id
                LEFT JOIN usuarios u ON u.id = g.responsable_id
                WHERE NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id)
                ORDER BY m.apellidos, m.nombre LIMIT 500
            `, [fechaActual, fechaActual, fechaActual, fechaActual]);
            const resumenHoy = await loadTodaySummary(pool, fechaActual);
            // Sprint 7: los dados de baja salen de la lista del día; el adeudo de cuotas sólo se señala.
            const [cuotas, [[bajas]], reposos] = await Promise.all([
                loadFeeSummaries(pool, menores.map((menor) => menor.id), fechaActual),
                pool.query('SELECT COUNT(*) AS total FROM bajas_menor WHERE reingreso_at IS NULL'),
                loadActiveSickLeaves(pool, fechaActual)
            ]);
            const [recientes] = await pool.query(`
                SELECT r.id, r.menor_id, r.estado,
                       DATE_FORMAT(r.fecha_operativa, '%Y-%m-%d') AS fecha_operativa,
                       TIME_FORMAT(r.hora_operativa, '%H:%i') AS hora_operativa,
                       r.portador_nombre, m.nombre, m.apellidos
                FROM recepciones r JOIN menores m ON m.id = r.menor_id
                ORDER BY r.id DESC LIMIT 10
            `);
            const flash = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/index', {
                title: 'Recepción de guardería', activePage: 'guarderia',
                menores: sortByTodayStatus(menores.map((menor) => ({
                    ...menor,
                    estadoHoy: todayStatus(menor),
                    problemaGrupo: groupAdmissionIssue(menor.grupo_nombre ? menor : null,
                        menor.fecha_nacimiento, fechaActual),
                    adeudoCuotas: cuotas.get(String(menor.id))?.estado === 'adeudo',
                    egresoEdad: ageExit(menor.fecha_nacimiento, fechaActual),
                    reposo: reposos.get(String(menor.id)) || null
                }))),
                dadosDeBaja: Number(bajas.total),
                estadosHoy: TODAY_STATUS, resumenHoy, fechaLarga: formatLongDate(fechaActual),
                recientes, flash, usuarioActual: req.usuario, fechaActual
            });
        } catch (error) {
            console.error('Error al cargar guardería:', error);
            return res.status(500).send('No fue posible cargar la recepción.');
        }
    });

    router.get('/codigos-postales/:codigo', async (req, res) => {
        const codigo = req.params.codigo;
        if (!/^\d{5}$/.test(codigo)) {
            return res.status(400).json({ error: 'El código postal debe tener 5 dígitos.' });
        }
        try {
            const [rows] = await pool.execute(`
                SELECT c.nombre AS colonia, m.nombre AS municipio, e.nombre AS estado
                FROM colonias c
                JOIN codigos_postales cp ON cp.codigo_postal = c.codigo_postal
                JOIN municipios m ON m.id = cp.municipio_id
                JOIN estados e ON e.id = m.estado_id
                WHERE c.codigo_postal = ?
                ORDER BY c.nombre
            `, [codigo]);
            return res.json({ codigoPostal: codigo, opciones: rows });
        } catch (error) {
            console.error('Error al consultar código postal:', error);
            return res.status(500).json({ error: 'No fue posible consultar el código postal.' });
        }
    });

    router.get('/calles', async (req, res) => {
        const { estado, municipio, q } = req.query;
        if (typeof estado !== 'string' || typeof municipio !== 'string' || typeof q !== 'string'
            || estado.length > 100 || municipio.length > 160 || q.length > 100
            || !estado.trim() || !municipio.trim() || q.trim().length < 2) {
            return res.status(400).json({ error: 'Indica estado, municipio y al menos 2 letras de la calle.' });
        }
        try {
            const opciones = await streets.suggest(estado, municipio, q);
            return opciones === null
                ? res.status(404).json({ error: 'Municipio sin coincidencia en el catálogo de vialidades.' })
                : res.json({ opciones });
        } catch (error) {
            console.error('Error al consultar vialidades de INEGI:', error);
            return res.status(503).json({ error: 'Las sugerencias de calles no están disponibles.' });
        }
    });

    // Sprint 7 · HU 31: con `?solicitud=ID` la ficha se precarga con la solicitud que aceptó la vacante.
    router.get('/menores/nuevo', async (req, res) => {
        const fechaActual = localOperationTime(now()).date;
        const requestId = parseId(req.query.solicitud);
        let datos = EMPTY_CHILD;
        let solicitud = null;
        if (requestId) {
            if (req.usuario.rol !== 'administrador') return res.status(403).send('Se requiere permiso de administrador.');
            try {
                const { request } = await loadAcceptedRequest(pool, requestId, fechaActual);
                datos = { ...EMPTY_CHILD, ...childDraftFromRequest(request) };
                solicitud = await waitlistFormContext(pool, requestId, fechaActual);
            } catch (error) {
                if (!(error instanceof GroupAssignmentError)) {
                    console.error('Error al preparar la ficha desde la lista de espera:', error);
                    return res.status(500).send('No fue posible preparar la ficha.');
                }
                req.session.flash = { type: 'warning', message: error.message };
                return res.redirect('/guarderia/lista-espera');
            }
        }
        return res.render('guarderia/menor-form', {
            title: 'Registrar menor', activePage: 'guarderia',
            usuarioActual: req.usuario, datos, error: null, solicitud,
            modoEdicion: false, menor: null, fechaActual, ...childFormLocals()
        });
    });

    router.post('/menores', requireCsrf, async (req, res) => {
        const datos = childForm(req.body);
        const today = localOperationTime(now()).date;
        const requestId = parseId(req.body.solicitud_id);
        if (requestId && req.usuario.rol !== 'administrador') {
            return res.status(403).send('Se requiere permiso de administrador.');
        }
        const renderError = async (status, message) => {
            let solicitud = null;
            if (requestId) solicitud = await waitlistFormContext(pool, requestId, today).catch(() => null);
            return res.status(status).render('guarderia/menor-form', {
                title: 'Registrar menor', activePage: 'guarderia',
                usuarioActual: req.usuario, datos, error: message, solicitud,
                modoEdicion: false, menor: null, fechaActual: today, ...childFormLocals()
            });
        };
        const error = validateChildForm(datos, today);
        if (error) return renderError(400, error);
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const [result] = await connection.execute(`
                INSERT INTO menores (${CHILD_COLUMNS.join(', ')})
                VALUES (${CHILD_COLUMNS.map(() => '?').join(', ')})
            `, await childValues(connection, datos));
            await applyAuthorizedChanges(connection, result.insertId,
                planAuthorizedChanges(datos, []), req.usuario.id);
            const grupoEspera = requestId ? await enrollFromWaitlist(connection, {
                requestId, childId: result.insertId, birthDate: datos.fecha_nacimiento,
                actorId: req.usuario.id, date: today
            }) : null;
            await connection.commit();
            req.session.flash = { type: 'success', message: grupoEspera
                ? `Ficha guardada e inscrito en ${grupoEspera.nombre} con la vacante de la lista de espera.`
                : 'Ficha guardada. Inscríbelo en un grupo antes de registrar su recepción; la edad y el horario se validarán en cada intento.' };
            return res.redirect(`/guarderia/menores/${result.insertId}`);
        } catch (dbError) {
            await connection.rollback();
            if (dbError instanceof GroupAssignmentError || dbError instanceof AddressError) return renderError(400, dbError.message);
            console.error('Error al registrar menor:', dbError);
            return renderError(500, 'No fue posible registrar al menor.');
        } finally {
            connection.release();
        }
    });

    router.get('/menores/:id/editar', async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const autorizados = await loadAuthorized(pool, id);
            return res.render('guarderia/menor-form', {
                title: 'Editar ficha', activePage: 'guarderia',
                usuarioActual: req.usuario, datos: { ...menor, ...authorizedFormData(autorizados) }, menor,
                error: null, modoEdicion: true, fechaActual: localOperationTime(now()).date,
                ...childFormLocals(autorizados)
            });
        } catch (error) {
            console.error('Error al consultar ficha para edición:', error);
            return res.status(500).send('No fue posible consultar la ficha.');
        }
    });

    router.post('/menores/:id/editar', requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        const datos = childForm(req.body);
        const fechaActual = localOperationTime(now()).date;
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            // Bloquea la ficha y sus autorizados vigentes para que dos ediciones no se pisen.
            const [lockedRows] = await connection.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [id]);
            if (!lockedRows.length) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const menor = await loadChild(connection, id);
            const autorizados = await loadAuthorized(connection, id, { lock: true });
            const validationError = validateChildForm(datos, fechaActual, {
                requireAddress: Boolean(menor.codigo_postal), currentAuthorized: autorizados
            });
            if (validationError) {
                await connection.rollback();
                return res.status(400).render('guarderia/menor-form', {
                    title: 'Editar ficha', activePage: 'guarderia',
                    usuarioActual: req.usuario, datos, menor,
                    error: validationError, modoEdicion: true, fechaActual, ...childFormLocals(autorizados)
                });
            }
            await connection.execute(`
                UPDATE menores SET ${CHILD_COLUMNS.map((column) => `${column} = ?`).join(', ')}
                WHERE id = ?
            `, [...await childValues(connection, datos), id]);
            // Quien deja la ficha o es reemplazado queda dado de baja y su identificación se elimina.
            await applyAuthorizedChanges(connection, id, planAuthorizedChanges(datos, autorizados), req.usuario.id);
            await connection.commit();
            req.session.flash = { type: 'success', message: 'Ficha del menor actualizada.' };
            return res.redirect(`/guarderia/menores/${id}`);
        } catch (error) {
            await connection.rollback();
            if (error instanceof AddressError) {
                const autorizados = await loadAuthorized(pool, id);
                return res.status(400).render('guarderia/menor-form', {
                    title: 'Editar ficha', activePage: 'guarderia',
                    usuarioActual: req.usuario, datos, menor: await loadChild(pool, id),
                    error: error.message, modoEdicion: true, fechaActual, ...childFormLocals(autorizados)
                });
            }
            console.error('Error al actualizar ficha:', error);
            return res.status(500).send('No fue posible actualizar la ficha.');
        } finally {
            connection.release();
        }
    });

    router.get('/menores/:id/foto', async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Foto no encontrada.');
        try {
            const [rows] = await pool.execute(
                'SELECT foto_contenido, foto_mime FROM menores WHERE id = ? LIMIT 1', [id]
            );
            if (!rows[0]?.foto_contenido) return res.status(404).send('Foto no encontrada.');
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, max-age=120, must-revalidate');
            return res.type(rows[0].foto_mime).send(rows[0].foto_contenido);
        } catch (error) {
            console.error('Error al cargar foto:', error);
            return res.status(500).send('No fue posible cargar la foto.');
        }
    });

    router.post('/menores/:id/foto', requireAdmin, receiveFile(uploadPhoto, 'Foto'), requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        const mime = photoMime(req.file?.buffer);
        if (!mime) return res.status(400).send('Selecciona una imagen JPG, PNG o WebP válida (máximo 3 MB).');
        let normalized;
        try {
            normalized = await sharp(req.file.buffer, { limitInputPixels: 25_000_000 })
                .rotate()
                .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 82 })
                .toBuffer();
        } catch {
            return res.status(400).send('La imagen no se pudo abrir. Selecciona una foto JPG, PNG o WebP válida.');
        }
        try {
            const [result] = await pool.execute(
                'UPDATE menores SET foto_contenido = ?, foto_mime = ? WHERE id = ?',
                [normalized, 'image/webp', id]
            );
            if (!result.affectedRows) return res.status(404).send('Menor no encontrado.');
            req.session.flash = { type: 'success', message: 'Foto del menor actualizada.' };
            return res.redirect(`/guarderia/menores/${id}`);
        } catch (error) {
            console.error('Error al guardar foto:', error);
            return res.status(500).send('No fue posible guardar la foto.');
        }
    });

    router.post('/menores/:id/foto/eliminar', requireAdmin, requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const [result] = await pool.execute(
                'UPDATE menores SET foto_contenido = NULL, foto_mime = NULL WHERE id = ?', [id]
            );
            if (!result.affectedRows) return res.status(404).send('Menor no encontrado.');
            req.session.flash = { type: 'success', message: 'Foto del menor eliminada.' };
            return res.redirect(`/guarderia/menores/${id}`);
        } catch (error) {
            console.error('Error al eliminar foto:', error);
            return res.status(500).send('No fue posible eliminar la foto.');
        }
    });

    // Identificación oficial de una persona autorizada vigente (tutor1 … ayudante3). Sólo administrador.
    router.get('/menores/:id/identificaciones/:persona', requireAdmin, async (req, res) => {
        const id = parseId(req.params.id);
        const persona = req.params.persona;
        if (!id || !SLOT_KEYS.includes(persona)) return res.status(404).send('Identificación no encontrada.');
        try {
            const [rows] = await pool.execute(`
                SELECT i.contenido FROM autorizados_identificaciones i
                JOIN autorizados_menor a ON a.id = i.autorizado_id
                WHERE a.menor_id = ? AND a.lugar = ? AND a.baja_at IS NULL
                LIMIT 1
            `, [id, persona]);
            if (!rows.length) return res.status(404).send('Identificación no encontrada.');
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `attachment; filename="IDENTIFICACION_${persona.toUpperCase()}_${id}.pdf"`);
            return res.type('application/pdf').send(rows[0].contenido);
        } catch (error) {
            console.error('Error al descargar identificación:', error);
            return res.status(500).send('No fue posible descargar la identificación.');
        }
    });

    router.post('/menores/:id/identificaciones/:persona', requireAdmin,
        receiveFile(uploadOfficialId, 'Identificación PDF'), requireCsrf, async (req, res) => {
            const id = parseId(req.params.id);
            const persona = req.params.persona;
            if (!id || !SLOT_KEYS.includes(persona)) return res.status(404).send('Persona no encontrada.');
            if (!isPdf(req.file?.buffer)) return res.status(400).send('Selecciona una identificación en PDF válida (máximo 5 MB).');
            try {
                const person = (await loadAuthorized(pool, id)).find((item) => item.lugar === persona);
                if (!person) return res.status(404).send('Persona no registrada en la ficha.');
                await pool.execute(`
                    INSERT INTO autorizados_identificaciones (autorizado_id, contenido, registrado_por)
                    VALUES (?, ?, ?)
                    ON DUPLICATE KEY UPDATE contenido = VALUES(contenido),
                        registrado_por = VALUES(registrado_por), updated_at = CURRENT_TIMESTAMP
                `, [person.id, req.file.buffer, req.usuario.id]);
                req.session.flash = { type: 'success', message: 'Identificación oficial guardada.' };
                return res.redirect(`/guarderia/menores/${id}#autorizados-heading`);
            } catch (error) {
                console.error('Error al guardar identificación:', error);
                return res.status(500).send('No fue posible guardar la identificación.');
            }
        });

    router.post('/menores/:id/identificaciones/:persona/eliminar', requireAdmin, requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        const persona = req.params.persona;
        if (!id || !SLOT_KEYS.includes(persona)) return res.status(404).send('Identificación no encontrada.');
        try {
            await pool.execute(`
                DELETE i FROM autorizados_identificaciones i
                JOIN autorizados_menor a ON a.id = i.autorizado_id
                WHERE a.menor_id = ? AND a.lugar = ? AND a.baja_at IS NULL
            `, [id, persona]);
            req.session.flash = { type: 'success', message: 'Identificación oficial eliminada.' };
            return res.redirect(`/guarderia/menores/${id}#autorizados-heading`);
        } catch (error) {
            console.error('Error al eliminar identificación:', error);
            return res.status(500).send('No fue posible eliminar la identificación.');
        }
    });

    router.get('/menores/:id/recepciones/:receptionId/lesion', async (req, res) => {
        const id = parseId(req.params.id);
        const receptionId = parseId(req.params.receptionId);
        if (!id || !receptionId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [rows] = await pool.execute(`
                SELECT a.contenido, a.mime FROM recepcion_lesiones_archivos a
                JOIN recepciones r ON r.id = a.recepcion_id
                WHERE r.menor_id = ? AND r.id = ? LIMIT 1
            `, [id, receptionId]);
            if (!rows.length) return res.status(404).send('Evidencia no encontrada.');
            const extension = rows[0].mime === 'application/pdf' ? 'pdf' : 'webp';
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `attachment; filename="LESION_MENOR_${id}_${receptionId}.${extension}"`);
            return res.type(rows[0].mime).send(rows[0].contenido);
        } catch (error) {
            console.error('Error al descargar evidencia de lesión:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    router.get('/menores/:id/jornada/:entryId/evidencia', async (req, res) => {
        const id = parseId(req.params.id);
        const entryId = parseId(req.params.entryId);
        if (!id || !entryId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime, j.menor_id FROM jornada_evidencias e
                JOIN jornada_registros j ON j.id = e.registro_id
                WHERE j.menor_id = ? AND j.id = ? LIMIT 1
            `, [id, entryId]);
            if (!file) return res.status(404).send('Evidencia no encontrada.');
            return sendJournalEvidence(res, file, entryId);
        } catch (error) {
            console.error('Error al descargar evidencia de jornada:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    router.get('/menores/:id/enfermeria/:atencionId/evidencia', async (req, res) => {
        const id = parseId(req.params.id);
        const attentionId = parseId(req.params.atencionId);
        if (!id || !attentionId) return res.status(404).send('Evidencia no encontrada.');
        try {
            const [[file]] = await pool.execute(`
                SELECT e.contenido, e.mime, a.menor_id FROM enfermeria_evidencias e
                JOIN enfermeria_atenciones a ON a.id = e.atencion_id
                WHERE a.menor_id = ? AND a.id = ? LIMIT 1
            `, [id, attentionId]);
            if (!file) return res.status(404).send('Evidencia no encontrada.');
            return sendNursingEvidence(res, file, attentionId);
        } catch (error) {
            console.error('Error al descargar evidencia de enfermería:', error);
            return res.status(500).send('No fue posible descargar la evidencia.');
        }
    });

    router.get('/menores/:id/recepciones/:receptionId/receta', async (req, res) => {
        const id = parseId(req.params.id);
        const receptionId = parseId(req.params.receptionId);
        if (!id || !receptionId) return res.status(404).send('Receta no encontrada.');
        try {
            const [rows] = await pool.execute(`
                SELECT p.contenido FROM recepcion_recetas_pdf p
                JOIN recepciones r ON r.id = p.recepcion_id
                WHERE r.menor_id = ? AND r.id = ? LIMIT 1
            `, [id, receptionId]);
            if (!rows.length) return res.status(404).send('Receta no encontrada.');
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `attachment; filename="RECETA_MENOR_${id}_${receptionId}.pdf"`);
            return res.type('application/pdf').send(rows[0].contenido);
        } catch (error) {
            console.error('Error al descargar receta:', error);
            return res.status(500).send('No fue posible descargar la receta.');
        }
    });

    router.get('/menores/:id', async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const operacionHoy = localOperationTime(now());
            const today = operacionHoy.date;
            const [pendientes, history, autorizados, restriccionesAutorizados, salidaHoy, inscripcion, gruposDisponibles,
                [historialGrupos], [jornadaHoy], suministros, [administracionesHoy],
                [dietas], restricciones, [alimentacionHoy], [atenciones], [mediciones],
                baja, historialBajas, cuotas, historialEntregas, documentos, bajaProgramada,
                reposo, historialPertenencias] = await Promise.all([
                loadPending(pool, id),
                loadHistory(pool, id, parseId(req.query.pagina) || 1),
                loadAuthorized(pool, id),
                loadRestrictions(pool, id, today),
                loadDeliveryToday(pool, id, today),
                loadActiveEnrollment(pool, id),
                // Un traslado admite la permanencia por edad; una inscripción nueva o un reingreso, no (HU 33).
                req.usuario.rol === 'administrador'
                    ? loadActiveEnrollment(pool, id).then((current) => loadGroupOptions(pool, menor.fecha_nacimiento, today,
                        { permanence: Boolean(current) }))
                    : Promise.resolve([]),
                pool.execute(`
                    SELECT g.nombre AS grupo_nombre, s.nombre AS sala_nombre,
                           DATE_FORMAT(i.inicio_at, '%Y-%m-%d %H:%i') AS inicio,
                           DATE_FORMAT(i.fin_at, '%Y-%m-%d %H:%i') AS fin,
                           i.motivo_fin, u.nombre AS asignado_nombre, u.apellido AS asignado_apellido
                    FROM inscripciones_grupo i
                    JOIN grupos g ON g.id = i.grupo_id
                    JOIN salas s ON s.id = g.sala_id
                    LEFT JOIN usuarios u ON u.id = i.asignado_por
                    WHERE i.menor_id = ? ORDER BY i.id DESC
                `, [id]),
                pool.execute(`
                    SELECT j.id, j.tipo, j.descripcion, j.accion_tomada, j.enfermeria_informada, j.registro_grupal,
                           EXISTS(SELECT 1 FROM jornada_evidencias e WHERE e.registro_id = j.id) AS tiene_evidencia,
                           DATE_FORMAT(j.ocurrido_at, '%Y-%m-%d') AS fecha,
                           TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora,
                           g.nombre AS grupo_nombre,
                           u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
                           a.decision AS atencion_decision
                    FROM jornada_registros j
                    JOIN grupos g ON g.id = j.grupo_id
                    LEFT JOIN usuarios u ON u.id = j.registrado_por
                    LEFT JOIN enfermeria_atenciones a ON a.jornada_registro_id = j.id
                    WHERE j.menor_id = ? AND DATE(j.ocurrido_at) = ?
                    ORDER BY j.ocurrido_at DESC, j.id DESC
                `, [id, today]),
                loadSupplies(pool, id),
                pool.execute(`
                    SELECT r.medicamento_nombre, r.medicamento_via, r.medicamento_dosis,
                           TIME_FORMAT(a.horario_programado, '%H:%i') AS horario_programado,
                           TIME_FORMAT(a.hora_administracion, '%H:%i') AS hora_administracion,
                           a.administrado, a.observacion,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM administraciones_medicamento a
                    JOIN recepciones r ON r.id = a.recepcion_id
                    LEFT JOIN usuarios u ON u.id = a.registrado_por
                    WHERE a.menor_id = ? AND DATE(a.hora_administracion) = ?
                    ORDER BY a.hora_administracion DESC, a.id DESC
                `, [id, today]),
                pool.execute(`
                    SELECT d.id, d.categoria, d.restriccion, d.indicacion, d.medico_nombre, d.medico_cedula,
                           DATE_FORMAT(d.fecha_inicio, '%Y-%m-%d') AS fecha_inicio,
                           DATE_FORMAT(d.fecha_fin, '%Y-%m-%d') AS fecha_fin,
                           DATE_FORMAT(d.autorizada_at, '%Y-%m-%d') AS autorizada_at,
                           DATE_FORMAT(d.revocada_at, '%Y-%m-%d %H:%i') AS revocada_at, d.motivo_revocacion,
                           EXISTS(SELECT 1 FROM dietas_evidencias e WHERE e.dieta_id = d.id) AS tiene_evidencia,
                           ua.nombre AS autorizada_nombre, ua.apellido AS autorizada_apellido
                    FROM dietas_especiales d
                    LEFT JOIN usuarios ua ON ua.id = d.autorizada_por
                    WHERE d.menor_id = ? ORDER BY d.id DESC
                `, [id]),
                loadActiveRestrictions(pool, [id], today),
                pool.execute(`
                    SELECT f.id, f.tipo, f.alimento, f.consumo, f.cantidad_ml, f.pidio_mas, f.lugar, f.observacion,
                           TIME_FORMAT(f.ocurrido_at, '%H:%i') AS hora,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM alimentacion_registros f
                    LEFT JOIN usuarios u ON u.id = f.registrado_por
                    WHERE f.menor_id = ? AND DATE(f.ocurrido_at) = ?
                    ORDER BY f.ocurrido_at, f.id
                `, [id, today]),
                pool.execute(`
                    SELECT a.id, DATE_FORMAT(a.atendido_at, '%Y-%m-%d') AS fecha,
                           TIME_FORMAT(a.atendido_at, '%H:%i') AS hora, a.motivo_tipo, a.motivo, a.atencion,
                           a.medicamento_nombre, a.medicamento_via, a.medicamento_dosis,
                           a.decision, a.familiar_avisado, TIME_FORMAT(a.aviso_hora, '%H:%i') AS aviso_hora,
                           EXISTS(SELECT 1 FROM enfermeria_evidencias e WHERE e.atencion_id = a.id) AS tiene_evidencia,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM enfermeria_atenciones a
                    LEFT JOIN usuarios u ON u.id = a.registrado_por
                    WHERE a.menor_id = ?
                    ORDER BY a.atendido_at DESC, a.id DESC LIMIT 10
                `, [id]),
                pool.execute(`
                    SELECT mc.id, DATE_FORMAT(mc.medido_at, '%Y-%m-%d %H:%i') AS medido_at,
                           mc.peso_kg, mc.talla_cm, mc.atencion_id,
                           u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
                    FROM mediciones_crecimiento mc
                    LEFT JOIN usuarios u ON u.id = mc.registrado_por
                    WHERE mc.menor_id = ? ORDER BY mc.medido_at, mc.id
                `, [id]),
                loadActiveWithdrawal(pool, id),
                loadWithdrawalHistory(pool, id),
                loadFeeSummaries(pool, [id], today),
                loadDeliveryHistory(pool, id, parseId(req.query.pagina_entregas) || 1),
                loadChildDocuments(pool, id),
                loadActiveSchedule(pool, id),
                loadSickLeaveState(pool, id, today, operacionHoy.time),
                loadBelongingsHistory(pool, id)
            ]);
            const borradorAviso = req.session.formAvisoInasistencia?.menorId === id ? req.session.formAvisoInasistencia.data : null;
            delete req.session.formAvisoInasistencia;
            const borradorCita = req.session.formCitaFaltas?.menorId === id ? req.session.formCitaFaltas.data : null;
            delete req.session.formCitaFaltas;
            const semanaActual = mondayOf(today);
            const borradorBajaProgramada = req.session.formBajaProgramada?.menorId === id ? req.session.formBajaProgramada.data : null;
            delete req.session.formBajaProgramada;
            const evolucion = growthEvolution(mediciones);
            const borradorBaja = req.session.formBaja?.menorId === id ? req.session.formBaja : null;
            delete req.session.formBaja;
            const borradorReingreso = req.session.formReingreso?.menorId === id ? req.session.formReingreso.data : null;
            delete req.session.formReingreso;
            const borradorDieta = req.session.formDieta?.menorId === id ? req.session.formDieta.data : null;
            delete req.session.formDieta;
            const borradorRestriccion = req.session.formRestriccion?.menorId === id ? req.session.formRestriccion.data : null;
            delete req.session.formRestriccion;
            const flash = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/menor', {
                title: `${menor.nombre} ${menor.apellidos}`, activePage: 'guarderia',
                usuarioActual: req.usuario, menor, pendientes, inscripcion, gruposDisponibles,
                historialGrupos, jornadaHoy, suministros, administracionesHoy,
                dietas: dietas.map((dieta) => ({ ...dieta, estado: dietStatus(dieta, today) })),
                restricciones: restricciones.get(String(id)) || [], borradorDieta, today,
                alimentacionHoy, atenciones, evolucion,
                estadoMensual: monthlyStatus(evolucion[0]?.medido_at, today),
                problemaGrupo: groupAdmissionIssue(inscripcion, menor.fecha_nacimiento, today),
                autorizados, restriccionesAutorizados, salidaHoy, borradorRestriccion,
                baja, historialBajas, borradorBaja, borradorReingreso,
                cuota: cuotas.get(String(id)) || null, egresoEdad: ageExit(menor.fecha_nacimiento, today),
                historial: history.items, historiaPaginacion: history, flash,
                entregas: historialEntregas.items, entregasPaginacion: historialEntregas, documentos,
                bajaProgramada, estadoBajaProgramada: scheduleStatus(bajaProgramada, today), borradorBajaProgramada,
                edadDias: ageInDays(menor.fecha_nacimiento, today),
                edadTexto: ageLabel(menor.fecha_nacimiento, today),
                reposo, borradorAviso, borradorCita, mediosAviso: ABSENCE_CHANNELS,
                pertenencias: {
                    semana: semanaActual,
                    actual: historialPertenencias.find((row) => row.semana === semanaActual) || null,
                    pendientes: historialPertenencias.filter((row) => !row.devuelto_at),
                    historial: historialPertenencias
                },
                etiquetaPertenencias: itemsLabel, devolucionPendiente: (row) => returnDue(row.semana, today)
            });
        } catch (error) {
            console.error('Error al consultar menor:', error);
            return res.status(500).send('No fue posible consultar al menor.');
        }
    });

    router.post('/menores/:id/pendientes', requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        const descripcion = readText(req.body.descripcion, 255);
        if (!descripcion) return res.status(400).send('Describe el material pendiente.');
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            await pool.execute(`
                INSERT INTO pendientes_menor (menor_id, descripcion, bloqueante)
                VALUES (?, ?, ?)
            `, [id, descripcion, req.body.bloqueante === 'on']);
            req.session.flash = { type: 'success', message: 'Pendiente agregado al menor.' };
            return res.redirect(`/guarderia/menores/${id}#pendientes-heading`);
        } catch (error) {
            console.error('Error al guardar pendiente:', error);
            return res.status(500).send('No fue posible guardar el pendiente.');
        }
    });

    router.post('/menores/:id/pendientes/:pendingId/resolver', requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        const pendingId = parseId(req.params.pendingId);
        if (!id || !pendingId) return res.status(404).send('Pendiente no encontrado.');
        try {
            const [result] = await pool.execute(`
                UPDATE pendientes_menor SET resuelto = TRUE, resolved_at = CURRENT_TIMESTAMP
                WHERE id = ? AND menor_id = ? AND resuelto = FALSE
            `, [pendingId, id]);
            req.session.flash = result.affectedRows
                ? { type: 'success', message: 'Pendiente resuelto.' }
                : { type: 'warning', message: 'El pendiente ya no estaba activo.' };
            return res.redirect(`/guarderia/menores/${id}#pendientes-heading`);
        } catch (error) {
            console.error('Error al resolver pendiente:', error);
            return res.status(500).send('No fue posible resolver el pendiente.');
        }
    });

    router.get('/menores/:id/recepciones/nueva', async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const operacion = localOperationTime(now());
            const context = await loadReceptionContext(pool, id, operacion.date, operacion.time);
            return res.render('guarderia/recepcion-form', {
                title: 'Nueva recepción', activePage: 'guarderia',
                usuarioActual: req.usuario, menor, ...context,
                operacion, datos: preloadedReceptionForm(context), error: null,
                modoSimulacion: false, resultado: null
            });
        } catch (error) {
            console.error('Error al preparar recepción:', error);
            return res.status(500).send('No fue posible preparar la recepción.');
        }
    });

    router.get('/menores/:id/simular', async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const operacion = { ...localOperationTime(now()), time: '08:30:00' };
            const context = await loadReceptionContext(pool, id, operacion.date, operacion.time);
            return res.render('guarderia/recepcion-form', {
                title: 'Simular recepción', activePage: 'guarderia',
                usuarioActual: req.usuario, menor, ...context,
                operacion, datos: preloadedReceptionForm(context), error: null,
                modoSimulacion: true, resultado: null
            });
        } catch (error) {
            console.error('Error al preparar simulación:', error);
            return res.status(500).send('No fue posible preparar la simulación.');
        }
    });

    router.post('/menores/:id/simular', requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        let datos = receptionForm(req.body);
        const date = readText(req.body.fecha_simulada, 10);
        const clockTime = readText(req.body.hora_simulada, 5);
        const operacion = { date, time: `${clockTime}:00` };
        const validDateTime = ageInDays(date, date) !== null
            && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clockTime);
        try {
            const menor = await loadChild(pool, id);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const context = validDateTime
                ? await loadReceptionContext(pool, id, date, operacion.time)
                : await loadReceptionContext(pool, id, localOperationTime(now()).date);
            const resolved = resolveReceptionCarrier(datos, context.autorizados);
            datos = resolved.form;
            const materialSelection = resolvePendingItems(datos, context.pendientes);
            let error = resolved.error || validateReceptionForm(datos) || materialSelection.error;
            if (!error && !validDateTime) {
                error = 'Indica una fecha y hora válidas para la simulación.';
            }
            let resultado = null;
            if (!error) {
                const [acceptedRows] = await pool.execute(`
                    SELECT id FROM recepciones
                    WHERE menor_id = ? AND fecha_operativa = ? AND estado = 'aceptado'
                    LIMIT 1
                `, [id, date]);
                resultado = evaluateReception({
                    birthDate: menor.fecha_nacimiento,
                    operationDate: date,
                    operationTime: operacion.time,
                    blockingItems: [...materialSelection.blockingItems, ...exhaustedSupplyItems(context.suministros)],
                    acceptedToday: acceptedRows.length > 0,
                    form: datos,
                    withdrawal: context.baja,
                    ...receptionExtras(datos, context.reposo, context.pertenencias.registro, datos.justificante_presentado)
                });
                const groupIssue = !context.baja && groupAdmissionIssue(context.inscripcion, menor.fecha_nacimiento, date);
                if (groupIssue) {
                    resultado.accepted = false;
                    resultado.reasons.push(groupIssue);
                }
            }
            return res.status(error ? 400 : 200).render('guarderia/recepcion-form', {
                title: 'Simular recepción', activePage: 'guarderia',
                usuarioActual: req.usuario, menor, ...context,
                operacion, datos, error, modoSimulacion: true, resultado
            });
        } catch (dbError) {
            console.error('Error al simular recepción:', dbError);
            return res.status(500).send('No fue posible simular la recepción.');
        }
    });

    router.post('/menores/:id/recepciones', receiveFile(uploadReceptionEvidence, 'Evidencia'), requireCsrf, async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        const prescriptionFile = req.files?.receta_pdf?.[0];
        const injuryFile = req.files?.lesion_evidencia?.[0];
        const certificateFile = req.files?.justificante_medico?.[0];
        if (prescriptionFile && !isPdf(prescriptionFile.buffer)) {
            return res.status(400).send('La receta debe ser un archivo PDF válido (máximo 5 MB).');
        }
        const submitted = receptionForm(req.body);
        if (injuryFile && !submitted.lesion) {
            return res.status(400).send('Marca la lesión antes de adjuntar su evidencia.');
        }
        let injuryEvidence = null;
        if (injuryFile) {
            try {
                injuryEvidence = await normalizeEvidence(injuryFile.buffer);
            } catch (error) {
                if (!(error instanceof EvidenceError)) throw error;
                return res.status(400).send(`La evidencia de lesión ${error.message}`);
            }
        }
        let certificate = null;
        if (certificateFile) {
            try {
                certificate = await normalizeEvidence(certificateFile.buffer);
            } catch (error) {
                if (!(error instanceof EvidenceError)) throw error;
                return res.status(400).send(`El justificante médico ${error.message}`);
            }
        }
        if (submitted.permitir_tarde_prueba && (!testLateEntryEnabled || req.usuario.rol !== 'administrador')) {
            return res.status(403).send('El ingreso tardío de prueba requiere permiso de administrador.');
        }
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            // Bloquea la ficha antes de leer los nombres registrados.
            const [lockedRows] = await connection.execute('SELECT id FROM menores WHERE id = ? FOR UPDATE', [id]);
            if (!lockedRows.length) {
                await connection.rollback();
                return res.status(404).send('Menor no encontrado.');
            }
            const menor = await loadChild(connection, id);
            const resolved = resolveReceptionCarrier(submitted, await loadAuthorized(connection, id));
            const datos = resolved.form;
            const [pendingRows] = await connection.execute(`
                SELECT id, descripcion, bloqueante FROM pendientes_menor
                WHERE menor_id = ? AND resuelto = FALSE FOR UPDATE
            `, [id]);
            const materialSelection = resolvePendingItems(datos, pendingRows);
            const [supplyRows] = await connection.execute(`
                SELECT tipo, dias_restantes, activo FROM materiales_menor
                WHERE menor_id = ? FOR UPDATE
            `, [id]);
            const formError = resolved.error || validateReceptionForm(datos) || materialSelection.error;
            if (formError) {
                await connection.rollback();
                const operacion = localOperationTime(now());
                const context = await loadReceptionContext(pool, id, operacion.date, operacion.time);
                return res.status(400).render('guarderia/recepcion-form', {
                    title: 'Nueva recepción', activePage: 'guarderia',
                    usuarioActual: req.usuario, menor, ...context,
                    operacion, datos, error: formError,
                    modoSimulacion: false, resultado: null
                });
            }
            // Serializa los intentos de un mismo menor para evitar dos entradas aceptadas el mismo día.
            const operacion = localOperationTime(now());
            const [acceptedRows] = await connection.execute(`
                SELECT id FROM recepciones
                WHERE menor_id = ? AND fecha_operativa = ? AND estado = 'aceptado'
                LIMIT 1
            `, [id, operacion.date]);
            // HU 29: un menor dado de baja (o egresado) no se recibe; el intento queda rechazado con el motivo.
            const withdrawal = await loadBlockingWithdrawal(connection, id, operacion.date);
            const semana = mondayOf(operacion.date);
            const [reposo, registroSemana] = await Promise.all([
                loadSickLeaveState(connection, id, operacion.date, operacion.time),
                loadWeekBelongings(connection, id, semana)
            ]);
            const decision = evaluateReception({
                birthDate: menor.fecha_nacimiento,
                operationDate: operacion.date,
                operationTime: operacion.time,
                blockingItems: [...materialSelection.blockingItems, ...exhaustedSupplyItems(supplyRows)],
                acceptedToday: acceptedRows.length > 0,
                form: datos,
                allowLateForTesting: submitted.permitir_tarde_prueba && testLateEntryEnabled,
                withdrawal,
                ...receptionExtras(datos, reposo, registroSemana, Boolean(certificate))
            });
            const inscripcion = await loadActiveEnrollment(connection, id);
            const groupIssue = !withdrawal && groupAdmissionIssue(inscripcion, menor.fecha_nacimiento, operacion.date);
            if (groupIssue) {
                decision.accepted = false;
                decision.reasons.push(groupIssue);
            }

            const llegadaTardia = decision.accepted && operacion.time > '09:00:00'
                && submitted.permitir_tarde_prueba;
            const [inserted] = await connection.execute(`
                INSERT INTO recepciones (
                    menor_id, fecha_operativa, hora_operativa, estado,
                    portador_nombre, portador_relacion, gafete_invitado,
                    lesion, lesion_descripcion, lesion_origen, enfermo, receta_presentada,
                    medico_nombre, medico_cedula, fecha_revision, receta_vigente_hasta,
                    autoriza_convivencia, tratamiento, medicamento_nombre, medicamento_via,
                    medicamento_dosis_cantidad, medicamento_dosis_unidad,
                    medicamento_cantidad_numero, medicamento_presentacion,
                    medicamento_inicio, medicamento_fin, medicamento_entregado,
                    dosificador_entregado, restriccion_alimenticia, restriccion_inicio,
                    restriccion_fin, registrado_por,
                    llegada_tardia, motivo_atraso
                ) VALUES (${Array(34).fill('?').join(', ')})
            `, [
                id, operacion.date, operacion.time,
                decision.accepted ? 'aceptado' : 'rechazado',
                datos.portador_nombre, datos.portador_relacion, emptyToNull(datos.gafete_invitado),
                datos.lesion, emptyToNull(datos.lesion_descripcion), emptyToNull(datos.lesion_origen),
                datos.enfermo, datos.receta_presentada,
                emptyToNull(datos.medico_nombre), emptyToNull(datos.medico_cedula),
                emptyToNull(datos.fecha_revision), emptyToNull(datos.receta_vigente_hasta),
                datos.autoriza_convivencia, emptyToNull(datos.tratamiento),
                emptyToNull(datos.medicamento_nombre),
                emptyToNull(datos.medicamento_via),
                emptyToNull(datos.medicamento_dosis_cantidad), emptyToNull(datos.medicamento_dosis_unidad),
                emptyToNull(datos.medicamento_cantidad_numero), emptyToNull(datos.medicamento_presentacion),
                emptyToNull(datos.medicamento_inicio), emptyToNull(datos.medicamento_fin),
                datos.medicamento_entregado, datos.dosificador_entregado,
                emptyToNull(datos.restriccion_alimenticia),
                emptyToNull(datos.restriccion_inicio), emptyToNull(datos.restriccion_fin),
                req.usuario.id,
                llegadaTardia, llegadaTardia ? datos.motivo_atraso : null
            ]);
            await saveReceptionReasons(connection, inserted.insertId, decision.reasons.map((reason) => upperText(reason)));
            await saveMedicationTimes(connection, inserted.insertId, datos.medicamento_horarios || []);
            if (prescriptionFile) {
                await connection.execute(
                    'INSERT INTO recepcion_recetas_pdf (recepcion_id, contenido) VALUES (?, ?)',
                    [inserted.insertId, prescriptionFile.buffer]
                );
            }
            if (injuryEvidence) {
                await connection.execute(
                    'INSERT INTO recepcion_lesiones_archivos (recepcion_id, contenido, mime) VALUES (?, ?, ?)',
                    [inserted.insertId, injuryEvidence.content, injuryEvidence.mime]
                );
            }
            if (materialSelection.deliveredIds.length) {
                const [updated] = await connection.execute(`
                    UPDATE pendientes_menor SET resuelto = TRUE, resolved_at = CURRENT_TIMESTAMP
                    WHERE menor_id = ? AND resuelto = FALSE
                      AND id IN (${materialSelection.deliveredIds.map(() => '?').join(', ')})
                `, [id, ...materialSelection.deliveredIds]);
                if (updated.affectedRows !== materialSelection.deliveredIds.length) {
                    throw new Error('Los materiales pendientes cambiaron durante la recepción.');
                }
            }
            if (decision.accepted && reposo.activo) {
                await closeSickLeave(connection, {
                    leaveId: reposo.activo.id, date: operacion.date, closure: 'alta',
                    receptionId: inserted.insertId, certificate, actorId: req.usuario.id,
                    at: `${operacion.date} ${operacion.time}`
                });
            }
            if (decision.accepted && !registroSemana) {
                await saveBelongingsReceipt(connection, {
                    childId: id, week: semana, receptionId: inserted.insertId, input: datos.pertenencias,
                    carrier: { nombre: datos.portador_nombre, relacion: datos.portador_relacion },
                    actorId: req.usuario.id, at: `${operacion.date} ${operacion.time}`
                });
            }
            if (decision.accepted) {
                await connection.execute(`
                    UPDATE materiales_menor
                    SET dias_restantes = dias_restantes - 1
                    WHERE menor_id = ? AND activo = TRUE AND dias_restantes > 0
                `, [id]);
            }
            await connection.commit();
            // Vuelve a la lista del día para recibir al siguiente menor; el aviso nombra a quien se atendió.
            const childName = `${menor.nombre} ${menor.apellidos}`.trim();
            req.session.flash = decision.accepted
                ? { type: 'success', message: llegadaTardia
                    ? `${childName}: recepción aceptada con etiqueta de atraso de prueba y motivo registrado.`
                    : `${childName}: recepción aceptada y registrada.` }
                : { type: 'warning', message: `${childName}: recepción rechazada. ${decision.reasons.join(' ')}` };
            return res.redirect('/guarderia');
        } catch (error) {
            await connection.rollback();
            console.error('Error al guardar recepción:', error);
            return res.status(500).send('No fue posible guardar la recepción.');
        } finally {
            connection.release();
        }
    });

    return router;
}
