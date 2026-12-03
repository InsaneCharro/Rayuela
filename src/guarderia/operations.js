// Operación del día para el dueño: la lista de emergencia (quién está dentro ahora) y el cierre del día.
import { loadActiveRestrictions } from './diets.js';
import { loadTodaySummary } from './today.js';
import { SUPPLY_LABELS } from './supplies.js';
import { loadUnexcusedOn } from './sick-leave.js';
import { itemsLabel, loadDueBelongings } from './belongings.js';

const TUTOR_PLACES = ['tutor1', 'tutor2'];

function firstReason(value) {
    try {
        const parsed = Array.isArray(value) ? value : JSON.parse(value || '[]');
        return Array.isArray(parsed) && parsed.length ? String(parsed[0]) : '';
    } catch {
        return '';
    }
}

// Agrupa a los presentes por sala y grupo y les pega lo necesario para evacuar y entregarlos: tutores con
// teléfono (o los ayudantes si no hay tutores), a quién no se le entrega y sus dietas.
export function groupRoster(children, { people = [], blocked = [], diets = new Map() } = {}) {
    const groups = new Map();
    for (const child of children) {
        const key = child.grupo_id ? String(child.grupo_id) : 'sin-grupo';
        if (!groups.has(key)) {
            groups.set(key, {
                key,
                grupo_nombre: child.grupo_nombre || 'Sin grupo',
                sala_nombre: child.sala_nombre || '',
                banda_edad: child.banda_edad || null,
                responsable: child.responsable_nombre
                    ? `${child.responsable_nombre} ${child.responsable_apellido || ''}`.trim() : null,
                menores: []
            });
        }
        const own = people.filter((person) => Number(person.menor_id) === Number(child.id));
        const tutors = own.filter((person) => TUTOR_PLACES.includes(person.lugar));
        groups.get(key).menores.push({
            ...child,
            contactos: tutors.length ? tutors : own,
            noEntregar: blocked.filter((item) => Number(item.menor_id) === Number(child.id)).map((item) => item.nombre_completo),
            dietas: diets.get(String(child.id)) || []
        });
    }
    return [...groups.values()];
}

// Presentes ahora mismo: recepción aceptada hoy y sin entrega. La persona responsable sólo ve sus grupos.
export async function loadEmergencyRoster(db, date, { responsibleId = null } = {}) {
    const params = [date, date];
    if (responsibleId) params.push(responsibleId);
    const [children] = await db.query(`
        SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
               g.id AS grupo_id, g.nombre AS grupo_nombre, g.banda_edad, s.nombre AS sala_nombre,
               u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
               TIME_FORMAT(r.hora, '%H:%i') AS hora_recibido, r.medicamento
        FROM (SELECT menor_id, MIN(hora_operativa) AS hora, MAX(medicamento_entregado) AS medicamento
              FROM recepciones WHERE fecha_operativa = ? AND estado = 'aceptado' GROUP BY menor_id) r
        JOIN menores m ON m.id = r.menor_id
        LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
        LEFT JOIN grupos g ON g.id = i.grupo_id
        LEFT JOIN salas s ON s.id = g.sala_id
        LEFT JOIN usuarios u ON u.id = g.responsable_id
        WHERE NOT EXISTS (SELECT 1 FROM entregas e WHERE e.menor_id = m.id AND e.fecha_operativa = ?)
              ${responsibleId ? 'AND g.responsable_id = ?' : ''}
        ORDER BY s.nombre, g.nombre, m.apellidos, m.nombre
    `, params);
    if (!children.length) return [];
    const ids = children.map((child) => child.id);
    const marks = ids.map(() => '?').join(', ');
    const [[people], [blocked], diets] = await Promise.all([
        db.query(`
            SELECT menor_id, lugar, nombre_completo, relacion, telefono
            FROM autorizados_menor WHERE menor_id IN (${marks}) AND baja_at IS NULL
            ORDER BY menor_id, lugar
        `, ids),
        db.query(`
            SELECT r.menor_id, a.nombre_completo
            FROM restricciones_autorizado r JOIN autorizados_menor a ON a.id = r.autorizado_id
            WHERE r.menor_id IN (${marks}) AND r.revocada_at IS NULL
              AND r.fecha_inicio <= ? AND (r.fecha_fin IS NULL OR r.fecha_fin >= ?)
        `, [...ids, date, date]),
        loadActiveRestrictions(db, ids, date)
    ]);
    return groupRoster(children, { people, blocked, diets });
}

// Lista de verificación del cierre: lo que debe quedar en cero antes de cerrar y lo que sólo se informa.
export function closingChecklist(data) {
    const unattended = data.incidentes.filter((item) => Number(item.enfermeria_informada) && !Number(item.atendido));
    return [
        { key: 'entregas', label: 'Todos los menores entregados', pendientes: data.porEntregar.length, bloquea: true },
        { key: 'enfermeria', label: 'Reportes atendidos por enfermería', pendientes: unattended.length, bloquea: true },
        { key: 'medicamento', label: 'Medicamento y dosificador devueltos', pendientes: data.medicamentoSinDevolver.length, bloquea: false },
        { key: 'dosis', label: 'Dosis administradas', pendientes: data.dosisNoAdministradas.length, bloquea: false },
        { key: 'tardias', label: 'Sin recogidas tardías', pendientes: data.recogidasTardias.length, bloquea: false },
        { key: 'pertenencias', label: 'Pertenencias de la semana devueltas', pendientes: (data.pertenenciasPorDevolver || []).length, bloquea: false }
    ].map((check) => ({ ...check, ok: check.pendientes === 0 }));
}

// Bitácora del día: asistencia, pendientes de cierre, incidentes, enfermería, salidas, materiales y pagos.
// `today` y `time` deciden si el día de hoy ya cuenta como falta sin aviso (después del cierre de la recepción).
export async function loadDayClosing(db, date, { today = date, time = '23:59:59' } = {}) {
    const [
        resumen, [porEntregar], [recogidasTardias], [salidasAnticipadas], [rechazos], [incidentes],
        [atenciones], [dosisNoAdministradas], [medicamentoSinDevolver], [materiales], [pagos]
    ] = await Promise.all([
        loadTodaySummary(db, date),
        db.query(`
            SELECT m.id, m.nombre, m.apellidos, g.nombre AS grupo_nombre, g.banda_edad,
                   TIME_FORMAT(MIN(r.hora_operativa), '%H:%i') AS hora_recibido
            FROM recepciones r JOIN menores m ON m.id = r.menor_id
            LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
            LEFT JOIN grupos g ON g.id = i.grupo_id
            WHERE r.fecha_operativa = ? AND r.estado = 'aceptado'
              AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.menor_id = r.menor_id AND e.fecha_operativa = r.fecha_operativa)
            GROUP BY m.id, g.id ORDER BY m.apellidos, m.nombre
        `, [date]),
        db.query(`
            SELECT t.menor_id, m.nombre, m.apellidos, t.aviso_familia, t.aviso_por, t.justificada,
                   t.oportunidad_numero, t.canalizar_dif, t.prueba
            FROM recogidas_tardias t JOIN menores m ON m.id = t.menor_id
            WHERE t.fecha = ? ORDER BY t.id
        `, [date]),
        db.query(`
            SELECT e.menor_id, m.nombre, m.apellidos, TIME_FORMAT(e.hora_entrega, '%H:%i') AS hora,
                   e.receptor_nombre, e.motivo_anticipada
            FROM entregas e JOIN menores m ON m.id = e.menor_id
            WHERE e.fecha_operativa = ? AND e.horario = 'anticipada' ORDER BY e.hora_entrega
        `, [date]),
        db.query(`
            SELECT r.menor_id, m.nombre, m.apellidos, TIME_FORMAT(r.hora_operativa, '%H:%i') AS hora,
                   r.portador_nombre, r.motivos_json
            FROM recepciones r JOIN menores m ON m.id = r.menor_id
            WHERE r.fecha_operativa = ? AND r.estado = 'rechazado'
            ORDER BY r.hora_operativa, r.id
        `, [date]),
        db.query(`
            SELECT j.id, j.menor_id, m.nombre, m.apellidos, j.tipo, j.descripcion, j.enfermeria_informada,
                   TIME_FORMAT(j.ocurrido_at, '%H:%i') AS hora, g.nombre AS grupo_nombre,
                   EXISTS(SELECT 1 FROM enfermeria_atenciones a WHERE a.jornada_registro_id = j.id) AS atendido
            FROM jornada_registros j JOIN menores m ON m.id = j.menor_id JOIN grupos g ON g.id = j.grupo_id
            WHERE DATE(j.ocurrido_at) = ? AND j.tipo IN ('incidente', 'sintoma')
            ORDER BY j.ocurrido_at, j.id
        `, [date]),
        db.query(`
            SELECT a.menor_id, m.nombre, m.apellidos, TIME_FORMAT(a.atendido_at, '%H:%i') AS hora,
                   a.motivo, a.decision, a.familiar_avisado
            FROM enfermeria_atenciones a JOIN menores m ON m.id = a.menor_id
            WHERE DATE(a.atendido_at) = ? ORDER BY a.atendido_at, a.id
        `, [date]),
        db.query(`
            SELECT a.menor_id, m.nombre, m.apellidos, r.medicamento_nombre,
                   TIME_FORMAT(a.horario_programado, '%H:%i') AS horario, a.observacion
            FROM administraciones_medicamento a
            JOIN menores m ON m.id = a.menor_id JOIN recepciones r ON r.id = a.recepcion_id
            WHERE DATE(a.hora_administracion) = ? AND a.administrado = FALSE
            ORDER BY a.horario_programado
        `, [date]),
        db.query(`
            SELECT e.menor_id, m.nombre, m.apellidos, e.medicamento_devuelto, e.dosificador_devuelto,
                   e.devolucion_observacion
            FROM entregas e JOIN menores m ON m.id = e.menor_id
            WHERE e.fecha_operativa = ? AND (e.medicamento_devuelto = FALSE OR e.dosificador_devuelto = FALSE)
        `, [date]),
        db.query(`
            SELECT x.menor_id, m.nombre, m.apellidos, x.tipo, x.dias_restantes
            FROM materiales_menor x JOIN menores m ON m.id = x.menor_id
            JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
            WHERE x.activo = TRUE AND x.dias_restantes <= 1
            ORDER BY x.dias_restantes, m.apellidos
        `),
        db.query(`
            SELECT p.menor_id, m.nombre, m.apellidos, p.importe, p.referencia
            FROM pagos_cuota p JOIN menores m ON m.id = p.menor_id
            WHERE p.fecha_pago = ? AND p.anulado_at IS NULL ORDER BY p.id
        `, [date])
    ]);
    // Reposo por enfermedad y pertenencias semanales (3 dic 2026).
    const [faltasSinAviso, pertenencias] = await Promise.all([
        loadUnexcusedOn(db, date, today, time), loadDueBelongings(db, date)
    ]);
    const data = {
        faltasSinAviso,
        pertenenciasPorDevolver: pertenencias.map((row) => ({ ...row, etiqueta: itemsLabel(row.articulos, row.otro) })),
        resumen, porEntregar, recogidasTardias, salidasAnticipadas, incidentes, atenciones,
        dosisNoAdministradas, medicamentoSinDevolver,
        rechazos: rechazos.map((row) => ({ ...row, motivo: firstReason(row.motivos_json) })),
        materiales: materiales.map((row) => ({ ...row, etiqueta: SUPPLY_LABELS[row.tipo] || 'Material' })),
        pagos: { lista: pagos, total: pagos.reduce((sum, row) => sum + Number(row.importe), 0) }
    };
    return { ...data, checklist: closingChecklist(data) };
}
