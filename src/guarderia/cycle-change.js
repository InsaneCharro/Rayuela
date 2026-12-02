// Asistente de cambio de ciclo (segundo audio, min 03:45–04:17 y 28:46–29:10): al empezar el ciclo en agosto,
// administración pasa a cada menor al grupo de su nueva edad. La regla es la misma que revisa la recepción
// (`groupAdmissionIssue`): el rango del grupo debe coincidir con la edad del menor, con la permanencia hasta
// el cierre del ciclo para quien cumple cuatro años. Quien ya no cabe en ningún rango egresa por edad.
import { AGE_BANDS, ageBandFor, bandLabel } from './age-bands.js';
import { addMonths, cycleLabel, cycleStartFor } from './cycle.js';

const BAND_ORDER = new Map(AGE_BANDS.map((band, index) => [band.key, index]));

export function nextCycleStart(today) {
    const start = cycleStartFor(today);
    return start ? addMonths(start, 12) : null;
}

// «hoy» revisa los grupos con la edad de este día y permite aplicar; «proximo» es una vista previa al
// 1 de agosto siguiente. No se aplica por adelantado: el menor dejaría de corresponder a su grupo hoy.
export function cycleReference(choice, today) {
    if (choice === 'proximo') {
        const date = nextCycleStart(today);
        return { key: 'proximo', date, preview: true, cycle: cycleLabel(date) };
    }
    return { key: 'hoy', date: today, preview: false, cycle: cycleLabel(today) };
}

// children: menores inscritos y sin baja, con su grupo actual (grupo_id, grupo_nombre, banda_edad, sala_id).
// groups: grupos activos con responsable, con el cupo de su sala y los lugares ocupados (inscritos más
// vacantes apartadas) de esa sala.
// Los traslados se proponen del rango mayor al menor: así el grupo que se vacía deja lugar al siguiente,
// en el mismo orden en que la ruta los aplica. `releaseExits` (vista previa) cuenta como libres los lugares de
// quienes egresan; hoy siguen ocupados hasta que se registra su egreso.
export function cycleChangeProposals(children, groups, refDate, { releaseExits = false } = {}) {
    const free = new Map();
    for (const group of groups) {
        if (!free.has(group.sala_id)) free.set(group.sala_id, Number(group.cupo) - Number(group.ocupados));
    }
    const moves = [];
    const exits = [];
    for (const child of children) {
        const band = ageBandFor(child.fecha_nacimiento, refDate, { permanence: true });
        if (!band) exits.push(child);
        else if (band !== child.banda_edad) moves.push({ ...child, banda_nueva: band });
    }
    if (releaseExits) {
        for (const exit of exits) if (free.has(exit.sala_id)) free.set(exit.sala_id, free.get(exit.sala_id) + 1);
    }
    moves.sort((a, b) => BAND_ORDER.get(b.banda_nueva) - BAND_ORDER.get(a.banda_nueva)
        || String(a.fecha_nacimiento).localeCompare(String(b.fecha_nacimiento)));
    for (const move of moves) {
        move.opciones = groups.filter((group) => group.banda_edad === move.banda_nueva);
        move.destino = move.opciones.find((group) => free.get(group.sala_id) > 0) || null;
        if (move.destino) {
            free.set(move.destino.sala_id, free.get(move.destino.sala_id) - 1);
            if (free.has(move.sala_id)) free.set(move.sala_id, free.get(move.sala_id) + 1);
        }
    }
    return { moves, exits, bands: bandDemand(moves) };
}

// Por rango: cuántos menores llegan y cuántos se quedan sin lugar. Sin lugar hay que abrir un grupo nuevo
// (min 28:46–29:01: "entre el siguiente agosto se va a hacer un nuevo grupo").
export function bandDemand(moves) {
    return AGE_BANDS.map((band) => {
        const incoming = moves.filter((move) => move.banda_nueva === band.key);
        return {
            key: band.key, label: bandLabel(band.key), llegan: incoming.length,
            sinLugar: incoming.filter((move) => !move.destino).length,
            sinGrupo: incoming.length > 0 && incoming.every((move) => !move.opciones.length)
        };
    }).filter((band) => band.llegan);
}

// Lo que se aplica: sólo menores propuestos, con un destino de sus opciones, en el orden de la propuesta.
export function selectedMoves(moves, body = {}) {
    const chosen = new Set((Array.isArray(body.aplicar) ? body.aplicar : [body.aplicar]).map(String));
    return moves.filter((move) => chosen.has(String(move.id))).map((move) => {
        const groupId = Number(body[`destino_${move.id}`]);
        return { move, group: move.opciones.find((group) => Number(group.id) === groupId) || null };
    });
}

export async function loadCycleChange(db, refDate, operationDate, { releaseExits = false } = {}) {
    const [children] = await db.execute(`
        SELECT m.id, m.nombre, m.apellidos, DATE_FORMAT(m.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
               m.foto_mime IS NOT NULL AS tiene_foto,
               g.id AS grupo_id, g.nombre AS grupo_nombre, g.banda_edad, g.sala_id
        FROM inscripciones_grupo i
        JOIN menores m ON m.id = i.menor_id
        JOIN grupos g ON g.id = i.grupo_id
        WHERE i.fin_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id)
        ORDER BY m.apellidos, m.nombre, m.id
    `);
    const [groups] = await db.execute(`
        SELECT g.id, g.nombre, g.banda_edad, g.sala_id, s.nombre AS sala_nombre, s.cupo,
               u.nombre AS responsable_nombre, u.apellido AS responsable_apellido,
               (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos gx ON gx.id = i.grupo_id
                WHERE gx.sala_id = s.id AND i.fin_at IS NULL)
             + (SELECT COUNT(*) FROM ofertas_vacante o JOIN grupos gy ON gy.id = o.grupo_id
                WHERE gy.sala_id = s.id AND o.resultado = 'pendiente' AND o.vence_el >= ?) AS ocupados
        FROM grupos g JOIN salas s ON s.id = g.sala_id
        JOIN usuarios u ON u.id = g.responsable_id AND u.rol = 'responsable'
        WHERE g.activo = TRUE AND s.activa = TRUE
        ORDER BY g.nombre, g.id
    `, [operationDate]);
    return cycleChangeProposals(children, groups, refDate, { releaseExits });
}
