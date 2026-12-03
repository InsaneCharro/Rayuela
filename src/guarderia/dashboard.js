// Tableros del inicio por rol (Rayuela): lo que cada rol necesita ver al abrir la aplicación.
import { ageExit } from './cycle.js';
import { loadFeeSummaries } from './fees.js';
import { loadActiveRestrictions } from './diets.js';
import { PENDING_REPORTS_SQL, monthRange } from './nursing.js';
import { loadSickLeaveAlerts } from './sick-leave.js';
import { loadDueBelongings } from './belongings.js';

const ACCEPTED_TODAY = `EXISTS (SELECT 1 FROM recepciones ra WHERE ra.menor_id = m.id
    AND ra.fecha_operativa = ? AND ra.estado = 'aceptado')`;
const DELIVERED_TODAY = 'EXISTS (SELECT 1 FROM entregas en WHERE en.menor_id = m.id AND en.fecha_operativa = ?)';

// Casillas de ocupación de una sala: una por lugar, inscrito, apartado por la lista de espera o libre.
export function occupancyCells({ cupo, inscritos, apartados }) {
    const total = Math.max(Number(cupo) || 0, 0);
    const enrolled = Math.min(Math.max(Number(inscritos) || 0, 0), total);
    const held = Math.min(Math.max(Number(apartados) || 0, 0), total - enrolled);
    return [
        ...Array(enrolled).fill('inscrito'),
        ...Array(held).fill('apartado'),
        ...Array(total - enrolled - held).fill('libre')
    ];
}

// Cuotas para el tablero: familias con adeudo, con prórroga y saldo total por cobrar (igual que Cuotas).
export function summarizeFees(summaries) {
    const result = { adeudo: 0, prorroga: 0, porCobrar: 0 };
    for (const summary of summaries.values()) {
        if (summary.estado === 'adeudo') result.adeudo += 1;
        if (summary.estado === 'prorroga') result.prorroga += 1;
        result.porCobrar += Math.max(0, summary.saldo);
    }
    return result;
}

// Egresos por edad del ciclo entre los inscritos: cumplen cuatro, en permanencia o con egreso pendiente.
export function summarizeAgeExits(children, date) {
    const counts = { cumple_en_ciclo: 0, permanencia: 0, egreso_pendiente: 0 };
    for (const child of children) {
        const exit = ageExit(child.fecha_nacimiento, date);
        if (exit) counts[exit.status] += 1;
    }
    return counts;
}

// Quién falta por llegar: inscritos en un grupo activo sin recepción aceptada hoy (los rechazados al final).
export async function loadPendingArrivals(db, date, limit = 8) {
    const [rows] = await db.query(`
        SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
               g.nombre AS grupo_nombre, g.banda_edad,
               (SELECT COUNT(*) FROM recepciones r WHERE r.menor_id = m.id
                AND r.fecha_operativa = ? AND r.estado = 'rechazado') AS rechazos_hoy
        FROM inscripciones_grupo i
        JOIN grupos g ON g.id = i.grupo_id AND g.activo = TRUE
        JOIN menores m ON m.id = i.menor_id
        WHERE i.fin_at IS NULL AND NOT ${ACCEPTED_TODAY}
        ORDER BY rechazos_hoy > 0, m.apellidos, m.nombre
        LIMIT ?
    `, [date, date, limit]);
    return rows;
}

// Las últimas recepciones del día, aceptadas o rechazadas.
export async function loadTodayArrivals(db, date, limit = 6) {
    const [rows] = await db.query(`
        SELECT r.id, r.menor_id, r.estado, TIME_FORMAT(r.hora_operativa, '%H:%i') AS hora,
               r.portador_nombre, r.portador_relacion, m.nombre, m.apellidos,
               (m.foto_mime IS NOT NULL) AS tiene_foto, g.banda_edad
        FROM recepciones r
        JOIN menores m ON m.id = r.menor_id
        LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
        LEFT JOIN grupos g ON g.id = i.grupo_id
        WHERE r.fecha_operativa = ?
        ORDER BY r.hora_operativa DESC, r.id DESC
        LIMIT ?
    `, [date, limit]);
    return rows;
}

// Presentes por grupo: cuántos de sus inscritos están hoy en la guardería (recibidos y sin entregar).
export async function loadGroupPresence(db, date) {
    const [rows] = await db.query(`
        SELECT g.id, g.nombre, g.banda_edad, COUNT(m.id) AS inscritos,
               COALESCE(SUM(${ACCEPTED_TODAY} AND NOT ${DELIVERED_TODAY}), 0) AS presentes
        FROM grupos g
        LEFT JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.fin_at IS NULL
        LEFT JOIN menores m ON m.id = i.menor_id
        WHERE g.activo = TRUE
        GROUP BY g.id
        ORDER BY g.nombre
    `, [date, date]);
    return rows.map((row) => ({ ...row, inscritos: Number(row.inscritos), presentes: Number(row.presentes) }));
}

// Avisos del día para recepción: recogidas que pidió enfermería, dietas de los presentes y fichas sin grupo.
export async function loadDayAlerts(db, date, time = '00:00:00') {
    const [[row]] = await db.query(`
        SELECT
            (SELECT COUNT(DISTINCT a.menor_id) FROM enfermeria_atenciones a
             WHERE DATE(a.atendido_at) = ? AND a.decision = 'familia_recoge'
               AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.menor_id = a.menor_id AND e.fecha_operativa = ?)) AS recoger,
            (SELECT COUNT(*) FROM menores m
             WHERE NOT EXISTS (SELECT 1 FROM inscripciones_grupo i WHERE i.menor_id = m.id AND i.fin_at IS NULL)
               AND NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id)) AS sin_grupo
    `, [date, date]);
    const [present] = await db.query(`
        SELECT DISTINCT r.menor_id AS id FROM recepciones r
        WHERE r.fecha_operativa = ? AND r.estado = 'aceptado'
          AND NOT EXISTS (SELECT 1 FROM entregas e WHERE e.menor_id = r.menor_id AND e.fecha_operativa = r.fecha_operativa)
    `, [date]);
    const restrictions = await loadActiveRestrictions(db, present.map((child) => child.id), date);
    const [sickLeave, belongings] = await Promise.all([loadSickLeaveAlerts(db, date, time), loadDueBelongings(db, date)]);
    return {
        recoger: Number(row.recoger), sinGrupo: Number(row.sin_grupo), dietas: restrictions.size,
        reposo: sickLeave.enReposo, faltasHoy: sickLeave.faltasHoy.length, citas: sickLeave.citas,
        pertenencias: new Set(belongings.map((item) => String(item.menor_id))).size
    };
}

// Panorama de administración: ocupación de cada sala, lista de espera, cuotas y egresos por edad.
export async function loadAdminOverview(db, date) {
    const [rooms] = await db.query(`
        SELECT s.id, s.nombre, s.cupo, g.id AS grupo_id, g.nombre AS grupo_nombre, g.banda_edad,
               (SELECT COUNT(*) FROM inscripciones_grupo i WHERE i.grupo_id = g.id AND i.fin_at IS NULL) AS inscritos,
               (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos gy ON gy.id = o.grupo_id
                WHERE gy.sala_id = s.id AND o.resultado = 'pendiente' AND o.vence_el >= ?) AS apartados
        FROM salas s LEFT JOIN grupos g ON g.sala_id = s.id AND g.activo = TRUE
        WHERE s.activa = TRUE
        ORDER BY s.nombre
    `, [date]);
    const [[waiting]] = await db.query(`
        SELECT (SELECT COUNT(*) FROM solicitudes_espera WHERE estado = 'en_espera') AS en_espera,
               (SELECT COUNT(*) FROM ofertas_vacante WHERE resultado = 'pendiente' AND vence_el >= ?) AS ofertas
    `, [date]);
    const [enrolled] = await db.query(`
        SELECT DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
        FROM inscripciones_grupo i JOIN menores m ON m.id = i.menor_id
        WHERE i.fin_at IS NULL
    `);
    const [queue] = await db.query(`
        SELECT s.id, s.menor_nombre, s.menor_apellido_paterno, s.nacido,
               DATE_FORMAT(s.solicitada_at, '%Y-%m-%d') AS solicitada, g.nombre AS grupo_nombre, g.banda_edad
        FROM solicitudes_espera s JOIN grupos g ON g.id = s.grupo_id
        WHERE s.estado = 'en_espera'
        ORDER BY s.solicitada_at, s.id
        LIMIT 4
    `);
    const fees = await loadFeeSummaries(db, null, date);
    return {
        salas: rooms.map((room) => {
            const sala = { ...room, cupo: Number(room.cupo), inscritos: Number(room.inscritos), apartados: Number(room.apartados) };
            return { ...sala, casillas: occupancyCells(sala), libres: Math.max(sala.cupo - sala.inscritos - sala.apartados, 0) };
        }),
        espera: { enEspera: Number(waiting.en_espera), ofertas: Number(waiting.ofertas), primeros: queue },
        cuotas: summarizeFees(fees),
        egresos: summarizeAgeExits(enrolled, date)
    };
}

// Inicio de la persona responsable: sus grupos con quién está presente hoy y los avisos sin leer.
export async function loadResponsibleOverview(db, userId, date) {
    const [groups] = await db.query(`
        SELECT g.id, g.nombre, g.banda_edad, s.nombre AS sala_nombre, s.cupo,
               COUNT(m.id) AS inscritos,
               COALESCE(SUM(${ACCEPTED_TODAY} AND NOT ${DELIVERED_TODAY}), 0) AS presentes
        FROM grupos g
        JOIN salas s ON s.id = g.sala_id
        LEFT JOIN inscripciones_grupo i ON i.grupo_id = g.id AND i.fin_at IS NULL
        LEFT JOIN menores m ON m.id = i.menor_id
        WHERE g.responsable_id = ? AND g.activo = TRUE
        GROUP BY g.id
        ORDER BY g.nombre
    `, [date, date, userId]);
    const [notices] = await db.query(`
        SELECT a.id, a.tipo, a.mensaje, DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS creado
        FROM avisos_responsable a
        WHERE a.responsable_id = ? AND a.leido_at IS NULL
        ORDER BY a.id DESC
    `, [userId]);
    return {
        grupos: groups.map((group) => ({ ...group, inscritos: Number(group.inscritos), presentes: Number(group.presentes), cupo: Number(group.cupo) })),
        avisos: notices.slice(0, 4),
        avisosTotal: notices.length
    };
}

// Inicio de enfermería: reportes por atender, atenciones de hoy y presentes sin peso y talla este mes.
export async function loadNursingOverview(db, date) {
    const { start, end } = monthRange(date);
    const [pending] = await db.query(`${PENDING_REPORTS_SQL} ORDER BY j.ocurrido_at, j.id LIMIT 5`, [date]);
    const [attentions] = await db.query(`
        SELECT a.id, a.menor_id, TIME_FORMAT(a.atendido_at, '%H:%i') AS hora, a.motivo, a.decision,
               m.nombre, m.apellidos
        FROM enfermeria_atenciones a JOIN menores m ON m.id = a.menor_id
        WHERE DATE(a.atendido_at) = ?
        ORDER BY a.atendido_at DESC, a.id DESC
        LIMIT 5
    `, [date]);
    const [unmeasured] = await db.query(`
        SELECT m.id, m.nombre, m.apellidos, (m.foto_mime IS NOT NULL) AS tiene_foto,
               g.nombre AS grupo_nombre, g.banda_edad
        FROM menores m
        LEFT JOIN inscripciones_grupo i ON i.menor_id = m.id AND i.fin_at IS NULL
        LEFT JOIN grupos g ON g.id = i.grupo_id
        WHERE ${ACCEPTED_TODAY} AND NOT ${DELIVERED_TODAY}
          AND NOT EXISTS (SELECT 1 FROM mediciones_crecimiento mc WHERE mc.menor_id = m.id
                          AND mc.medido_at >= ? AND mc.medido_at < ?)
        ORDER BY g.nombre, m.apellidos, m.nombre
        LIMIT 6
    `, [date, date, start, end]);
    return { pendientes: pending, atenciones: attentions, sinMedicion: unmeasured };
}
