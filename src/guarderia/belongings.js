// Pertenencias semanales (segundo audio, min 27:40–27:55; reglas confirmadas por el usuario el 3 dic 2026).
// Cada lunes, o el primer día que asiste en la semana, la familia trae cobija, sábana y ropa de cambio limpias:
// recepción registra qué trajo y quién, y sin ellas la recepción se rechaza. El viernes (o el siguiente día que
// asista, si faltó) la persona responsable las devuelve y registra a quién. La baja exige la devolución.
import { upperText } from './text.js';
import { addDays } from './cycle.js';
import { belongingItemsSql, saveBelongingItems } from './normalization.js';

export const BELONGING_ITEMS = Object.freeze({
    cobija: 'Cobija',
    sabana: 'Sábana',
    ropa_cambio: 'Ropa de cambio'
});
export const REQUIRED_BELONGINGS = Object.freeze(Object.keys(BELONGING_ITEMS));

// Lunes de la semana de la fecha (la misma regla que las cuotas, sin importar el módulo de cuotas).
export function mondayOf(date) {
    const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
    return addDays(date, day === 0 ? -6 : 1 - day);
}

export function fridayOf(date) {
    return addDays(mondayOf(date), 4);
}

function list(value) {
    return Array.isArray(value) ? value : (value === undefined ? [] : [value]);
}

export function belongingsInput(body = {}) {
    const selected = list(body.pertenencias).map(String).filter((key) => Object.hasOwn(BELONGING_ITEMS, key));
    return { articulos: [...new Set(selected)], otro: upperText(body.pertenencias_otro, 200) };
}

export function missingBelongings(input) {
    return REQUIRED_BELONGINGS.filter((key) => !input?.articulos?.includes(key)).map((key) => BELONGING_ITEMS[key]);
}

export function belongingsReason(missing = []) {
    return missing.length
        ? `Faltan las pertenencias de la semana: ${missing.join(', ')}. El primer día que asiste en la semana la familia trae cobija, sábana y ropa de cambio limpias.`
        : null;
}

export function itemsLabel(articulos = [], otro = '') {
    const items = (typeof articulos === 'string' ? articulos.split(',') : articulos)
        .filter(Boolean).map((key) => BELONGING_ITEMS[key] || key);
    if (otro) items.push(otro);
    return items.join(', ');
}

// Toca devolverlas el viernes de su semana o, si faltó ese día, cualquier día siguiente.
export function returnDue(week, today) {
    return week <= lastDueWeek(today);
}

export function returnInput(body = {}) {
    return {
        persona: typeof body.devuelto_persona === 'string' ? body.devuelto_persona.trim().slice(0, 20) : '',
        observacion: upperText(body.devolucion_observacion, 500)
    };
}

export function validateReturn(data, { authorized = [], pending = [] }) {
    if (!pending.length) return 'El menor no tiene pertenencias por devolver.';
    if (!authorized.some((person) => person.lugar === data.persona)) {
        return 'Selecciona al tutor o ayudante que recibió las pertenencias.';
    }
    return null;
}

const COLUMNS = `
    p.id, p.menor_id, DATE_FORMAT(p.semana, '%Y-%m-%d') AS semana, ${belongingItemsSql('p')}, p.otro,
    p.traido_por, p.traido_relacion, DATE_FORMAT(p.recibido_at, '%Y-%m-%d %H:%i') AS recibido_at,
    DATE_FORMAT(p.devuelto_at, '%Y-%m-%d %H:%i') AS devuelto_at, p.devuelto_a, p.devuelto_relacion,
    p.devuelto_en, p.devolucion_observacion,
    ur.nombre AS recibido_nombre, ur.apellido AS recibido_apellido,
    ud.nombre AS devuelto_nombre, ud.apellido AS devuelto_apellido`;
const JOINS = `
    LEFT JOIN usuarios ur ON ur.id = p.recibido_por
    LEFT JOIN usuarios ud ON ud.id = p.devuelto_por`;

export async function loadWeekBelongings(db, childId, week) {
    const [[row]] = await db.execute(`SELECT ${COLUMNS} FROM pertenencias_semana p ${JOINS}
        WHERE p.menor_id = ? AND p.semana = ? LIMIT 1`, [childId, week]);
    return row || null;
}

export async function loadPendingBelongings(db, childIds = []) {
    if (!childIds.length) return new Map();
    const [rows] = await db.execute(`SELECT ${COLUMNS} FROM pertenencias_semana p ${JOINS}
        WHERE p.devuelto_at IS NULL AND p.menor_id IN (${childIds.map(() => '?').join(', ')})
        ORDER BY p.semana`, childIds);
    const byChild = new Map();
    for (const row of rows) {
        const key = String(row.menor_id);
        if (!byChild.has(key)) byChild.set(key, []);
        byChild.get(key).push(row);
    }
    return byChild;
}

export async function loadBelongingsHistory(db, childId, limit = 8) {
    const [rows] = await db.execute(`SELECT ${COLUMNS} FROM pertenencias_semana p ${JOINS}
        WHERE p.menor_id = ? ORDER BY p.semana DESC LIMIT ${Number(limit) || 8}`, [childId]);
    return rows;
}

// Trazabilidad para administración: cada menor activo con lo de la semana y lo que quedó sin devolver antes.
export async function loadBelongingsOverview(db, week) {
    const [children] = await db.execute(`
        SELECT m.id, m.nombre, m.apellidos, g.nombre AS grupo_nombre
        FROM inscripciones_grupo i JOIN menores m ON m.id = i.menor_id JOIN grupos g ON g.id = i.grupo_id
        WHERE i.fin_at IS NULL AND NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id)
        ORDER BY g.nombre, m.apellidos, m.nombre
    `);
    const [rows] = await db.execute(`SELECT ${COLUMNS} FROM pertenencias_semana p ${JOINS}
        WHERE p.semana = ? OR (p.semana < ? AND p.devuelto_at IS NULL) ORDER BY p.semana`, [week, week]);
    const ofWeek = new Map(rows.filter((row) => row.semana === week).map((row) => [String(row.menor_id), row]));
    const earlier = rows.filter((row) => row.semana < week);
    const names = new Map(children.map((child) => [String(child.id), child]));
    return {
        menores: children.map((child) => ({ ...child, registro: ofWeek.get(String(child.id)) || null })),
        anteriores: earlier.map((row) => ({ ...row, menor: names.get(String(row.menor_id)) || null }))
    };
}

// `at`: fecha y hora de la guardería (como la recepción), para que la bitácora no muestre la hora del servidor.
export async function saveBelongingsReceipt(db, { childId, week, receptionId, input, carrier, actorId, at = null }) {
    const [inserted] = await db.execute(`
        INSERT INTO pertenencias_semana (menor_id, semana, recepcion_id, otro, traido_por, traido_relacion, recibido_por, recibido_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
    `, [childId, week, receptionId, input.otro || null, carrier.nombre, carrier.relacion, actorId, at]);
    await saveBelongingItems(db, inserted.insertId, input.articulos);
}

// Última semana cuya devolución ya toca en la fecha (la del viernes ya pasado o de hoy).
export function lastDueWeek(today) {
    return addDays(today, -4);
}

// Devuelve lo pendiente del menor (`via`: 'semana' o 'baja'). En la semana sólo se cierra lo que ya toca
// devolver (`today`); la baja lo cierra todo. Devuelve cuántas semanas se cerraron.
export async function returnBelongings(db, { childId, person, observation, actorId, via, today = null, at = null }) {
    const params = [at, person.nombre_completo, person.relacion || null, actorId, via, observation || null, childId];
    if (today) params.push(lastDueWeek(today));
    const [result] = await db.execute(`
        UPDATE pertenencias_semana
        SET devuelto_at = COALESCE(?, CURRENT_TIMESTAMP), devuelto_a = ?, devuelto_relacion = ?, devuelto_por = ?,
            devuelto_en = ?, devolucion_observacion = ?
        WHERE menor_id = ? AND devuelto_at IS NULL${today ? ' AND semana <= ?' : ''}
    `, params);
    return result.affectedRows;
}

// Pertenencias que al terminar el día ya debían estar devueltas (semanas cuyo viernes ya llegó) y seguían en la
// guardería. Para un día pasado cuenta lo que se devolvió después de ese día.
export async function loadDueBelongings(db, date) {
    const [rows] = await db.execute(`
        SELECT p.menor_id, DATE_FORMAT(p.semana, '%Y-%m-%d') AS semana, ${belongingItemsSql('p')}, p.otro,
               m.nombre, m.apellidos, g.nombre AS grupo_nombre
        FROM pertenencias_semana p
        JOIN menores m ON m.id = p.menor_id
        LEFT JOIN inscripciones_grupo i ON i.menor_id = p.menor_id AND i.fin_at IS NULL
        LEFT JOIN grupos g ON g.id = i.grupo_id
        WHERE p.semana <= ? AND DATE(p.recibido_at) <= ?
          AND (p.devuelto_at IS NULL OR DATE(p.devuelto_at) > ?)
        ORDER BY m.apellidos, m.nombre, p.semana
    `, [lastDueWeek(date), date, date]);
    return rows;
}
