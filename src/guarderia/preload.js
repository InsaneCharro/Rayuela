// Recepción y entrega precargadas (pendiente 2 de AGENTS.md). La recepción propone a quien suele traer al
// menor y ofrece marcar de un clic las pertenencias de siempre; la entrega abre con la persona que avisó el
// tutor, con la que se eligió en la salida o con quien suele recogerlo. Sólo son propuestas: el personal
// confirma a la persona, revisa su identificación y verifica lo que trae.
import { decorateAuthorized, SLOT_KEYS } from './authorized-people.js';
import { upperText } from './text.js';
import { belongingItemsSql } from './normalization.js';

// Cuántas visitas (días con recepción) o entregas recientes se miran para decidir quién «suele» venir.
export const PRELOAD_WINDOW = 10;

function personKey(name) {
    return upperText(name, 160).replace(/\s+/g, ' ');
}

// El más frecuente; si empatan, el que vino más recientemente (la lista llega de la más reciente a la más antigua).
function mostFrequent(keys) {
    const counts = new Map();
    keys.forEach((key, index) => {
        const entry = counts.get(key) || { key, count: 0, first: index };
        entry.count += 1;
        counts.set(key, entry);
    });
    return [...counts.values()].sort((a, b) => b.count - a.count || a.first - b.first)[0] || null;
}

// `visits`: quien lo llevó en cada día reciente, del más reciente al más antiguo. Si coincide con una persona
// vigente de la ficha se propone su lugar; si no, se propone «otra persona» con su nombre y relación.
export function usualCarrier(visits = [], authorized = []) {
    const named = visits.filter((visit) => personKey(visit.portador_nombre));
    const top = mostFrequent(named.map((visit) => personKey(visit.portador_nombre)));
    if (!top) return null;
    const latest = named[top.first];
    const person = authorized.find((item) => personKey(item.nombre_completo) === top.key);
    return {
        lugar: person?.lugar || null,
        nombre: person?.nombre_completo || top.key,
        relacion: upperText(person?.relacion || latest.portador_relacion, 100),
        veces: top.count,
        de: named.length
    };
}

// Campos del formulario de recepción que deja seleccionada la propuesta (nunca el gafete de invitado).
export function carrierPreset(usual) {
    if (!usual) return {};
    return usual.lugar
        ? { portador_opcion: usual.lugar }
        : { portador_opcion: 'otro', portador_nombre: usual.nombre, portador_relacion: usual.relacion };
}

// Lo que la familia trajo la última semana registrada, para ofrecer «Trae lo de siempre».
export function usualBelongings(record) {
    if (!record) return null;
    const articulos = String(record.articulos || '').split(',').filter(Boolean);
    return articulos.length || record.otro ? { semana: record.semana, articulos, otro: record.otro || '' } : null;
}

// Quién puede recoger hoy: tutores sin restricción y el ayudante del último aviso del tutor, si no tiene restricción.
export function pickupCandidates(authorized = [], { blockedIds = new Set(), notice = null } = {}) {
    return authorized.filter((person) => {
        if (blockedIds.has(Number(person.id))) return false;
        if (person.tipo === 'tutor') return true;
        return Boolean(notice) && Number(notice.ayudante_id) === Number(person.id);
    });
}

// Propuesta de la entrega. Primero el ayudante que avisó el tutor; si no, quien más veces lo recogió entre las
// entregas recientes (`recent`: ids de `autorizados_menor`, de la más reciente a la más antigua) y hoy puede.
export function usualReceiver(recent = [], authorized = [], options = {}) {
    const candidates = pickupCandidates(authorized, options);
    const byId = new Map(candidates.map((person) => [Number(person.id), person]));
    if (options.notice) {
        const helper = byId.get(Number(options.notice.ayudante_id));
        if (helper) return { lugar: helper.lugar, nombre: helper.nombre_completo, motivo: 'aviso' };
    }
    const ids = recent.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
    const top = mostFrequent(ids.filter((id) => byId.has(id)));
    if (!top) return null;
    const person = byId.get(top.key);
    return { lugar: person.lugar, nombre: person.nombre_completo, motivo: 'costumbre', veces: top.count, de: ids.length };
}

// La persona elegida en la salida (`?receptor=`) sólo se preselecciona si hoy puede recogerlo.
export function chosenReceiver(value, authorized = [], options = {}) {
    if (typeof value !== 'string' || !SLOT_KEYS.includes(value)) return null;
    const person = pickupCandidates(authorized, options).find((item) => item.lugar === value);
    return person ? { lugar: person.lugar, nombre: person.nombre_completo, motivo: 'salida' } : null;
}

// Un día, una visita: vale el último intento de recepción de cada día.
export async function loadRecentCarriers(db, childId, limit = PRELOAD_WINDOW) {
    const [rows] = await db.execute(`
        SELECT r.portador_nombre, r.portador_relacion
        FROM recepciones r
        JOIN (SELECT MAX(id) AS id FROM recepciones WHERE menor_id = ? GROUP BY fecha_operativa) d ON d.id = r.id
        ORDER BY r.fecha_operativa DESC, r.id DESC
        LIMIT ${Number(limit) || PRELOAD_WINDOW}
    `, [childId]);
    return rows;
}

export async function loadPreviousBelongings(db, childId, week) {
    const [[row]] = await db.execute(`
        SELECT DATE_FORMAT(p.semana, '%Y-%m-%d') AS semana, ${belongingItemsSql('p')}, p.otro
        FROM pertenencias_semana p WHERE p.menor_id = ? AND p.semana < ?
        ORDER BY p.semana DESC LIMIT 1
    `, [childId, week]);
    return row || null;
}

export async function loadRecentReceivers(db, childId, limit = PRELOAD_WINDOW) {
    const [rows] = await db.execute(`
        SELECT autorizado_id FROM entregas WHERE menor_id = ? AND autorizado_id IS NOT NULL
        ORDER BY fecha_operativa DESC, id DESC LIMIT ${Number(limit) || PRELOAD_WINDOW}
    `, [childId]);
    return rows.map((row) => Number(row.autorizado_id));
}

// Para la lista de salida: por menor, las personas que pueden recogerlo hoy (la propuesta primero).
export async function loadPickupOptions(db, childIds = [], date) {
    if (!childIds.length) return new Map();
    const marks = childIds.map(() => '?').join(', ');
    const [[people], [blocked], [notices], [recent]] = await Promise.all([
        db.execute(`
            SELECT id, menor_id, lugar, nombre, nombre_completo, relacion FROM autorizados_menor
            WHERE baja_at IS NULL AND menor_id IN (${marks}) ORDER BY menor_id, lugar
        `, childIds),
        db.execute(`
            SELECT autorizado_id FROM restricciones_autorizado
            WHERE menor_id IN (${marks}) AND revocada_at IS NULL AND fecha_inicio <= ?
              AND (fecha_fin IS NULL OR fecha_fin >= ?)
        `, [...childIds, date, date]),
        db.execute(`
            SELECT n.menor_id, n.ayudante_id FROM avisos_recogida n
            JOIN (SELECT menor_id, MAX(id) AS id FROM avisos_recogida WHERE fecha = ? AND menor_id IN (${marks})
                  GROUP BY menor_id) u ON u.id = n.id
        `, [date, ...childIds]),
        db.execute(`
            SELECT menor_id, autorizado_id FROM (
                SELECT menor_id, autorizado_id,
                       ROW_NUMBER() OVER (PARTITION BY menor_id ORDER BY fecha_operativa DESC, id DESC) AS orden
                FROM entregas WHERE autorizado_id IS NOT NULL AND menor_id IN (${marks})
            ) t WHERE orden <= ${PRELOAD_WINDOW} ORDER BY menor_id, orden
        `, childIds)
    ]);
    const blockedIds = new Set(blocked.map((row) => Number(row.autorizado_id)));
    const group = (rows) => rows.reduce((map, row) => {
        const key = String(row.menor_id);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(row);
        return map;
    }, new Map());
    const peopleByChild = group(people.map(decorateAuthorized));
    const noticeByChild = new Map(notices.map((row) => [String(row.menor_id), row]));
    const recentByChild = group(recent);
    const options = new Map();
    for (const childId of childIds.map(String)) {
        const authorized = peopleByChild.get(childId) || [];
        const context = { blockedIds, notice: noticeByChild.get(childId) || null };
        const propuesta = usualReceiver((recentByChild.get(childId) || []).map((row) => row.autorizado_id), authorized, context);
        const personas = pickupCandidates(authorized, context)
            .map((person) => ({ ...person, propuesta: person.lugar === propuesta?.lugar }))
            .sort((a, b) => Number(b.propuesta) - Number(a.propuesta));
        options.set(childId, { personas, propuesta });
    }
    return options;
}
