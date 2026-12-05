import { upperText } from './text.js';

// Personas autorizadas para recoger al menor: 2 tutores y 3 ayudantes (en total 5), una fila por persona
// en `autorizados_menor`. Quitar o reemplazar a alguien lo da de baja: la fila se conserva para el
// historial de entregas y restricciones, y su identificación oficial se elimina.
export const AUTHORIZED_SLOTS = [
    { key: 'tutor1', tipo: 'tutor', label: 'Tutor 1' },
    { key: 'tutor2', tipo: 'tutor', label: 'Tutor 2' },
    { key: 'ayudante1', tipo: 'ayudante', label: 'Ayudante 1' },
    { key: 'ayudante2', tipo: 'ayudante', label: 'Ayudante 2' },
    { key: 'ayudante3', tipo: 'ayudante', label: 'Ayudante 3' }
];
export const SLOT_KEYS = AUTHORIZED_SLOTS.map(({ key }) => key);

// Los tutores son mamá, papá o un tutor legal (por ejemplo, cuando un juez restringe a uno de los padres).
export const TUTOR_RELATIONS = ['MAMÁ', 'PAPÁ', 'TUTORA LEGAL', 'TUTOR LEGAL'];
export const HELPER_RELATIONSHIPS = [
    'ABUELA', 'ABUELO', 'TÍA', 'TÍO', 'HERMANA', 'HERMANO', 'PRIMA', 'PRIMO', 'MADRINA', 'PADRINO',
    'OTRO FAMILIAR', 'VECINA', 'VECINO', 'AMIGA DE LA FAMILIA', 'AMIGO DE LA FAMILIA'
];

// Migración de la ficha de 3 personas: mamá → tutor 1, papá → tutor 2 y tercer familiar → ayudante 1.
export const LEGACY_SLOTS = [
    { legacy: 'madre', slot: 'tutor1', displayColumn: 'madre_autorizada', relation: 'MAMÁ' },
    { legacy: 'padre', slot: 'tutor2', displayColumn: 'padre_autorizado', relation: 'PAPÁ' },
    { legacy: 'tercero', slot: 'ayudante1', displayColumn: 'tercero_autorizado', relationColumn: 'tercero_parentesco' }
];

const PERSON_FIELDS = [
    ['nombre', 60],
    ['apellido_paterno', 48],
    ['apellido_materno', 48],
    ['telefono', 30]
];

export function slotInfo(key) {
    return AUTHORIZED_SLOTS.find((slot) => slot.key === key) || null;
}

export function isTutorSlot(key) {
    return slotInfo(key)?.tipo === 'tutor';
}

export function relationOptions(key) {
    return isTutorSlot(key) ? TUTOR_RELATIONS : HELPER_RELATIONSHIPS;
}

export function emptyAuthorizedPeople() {
    return Object.fromEntries(AUTHORIZED_SLOTS.flatMap(({ key }) => [
        ...PERSON_FIELDS.map(([field]) => [`${key}_${field}`, '']),
        [`${key}_relacion`, ''],
        [`${key}_eliminar`, false]
    ]));
}

export function readAuthorizedPeople(body = {}) {
    const values = {};
    for (const { key } of AUTHORIZED_SLOTS) {
        for (const [field, max] of PERSON_FIELDS) {
            const value = body[`${key}_${field}`];
            values[`${key}_${field}`] = field === 'telefono'
                ? (typeof value === 'string' ? value.trim() : '')
                : upperText(value, max);
        }
        values[`${key}_relacion`] = upperText(body[`${key}_relacion`], 100);
        values[`${key}_eliminar`] = body[`${key}_eliminar`] === 'on';
    }
    return values;
}

function hasPersonData(data, key) {
    return PERSON_FIELDS.some(([field]) => data[`${key}_${field}`]);
}

export function authorizedName(data, key) {
    return [data[`${key}_nombre`], data[`${key}_apellido_paterno`], data[`${key}_apellido_materno`]]
        .filter(Boolean).join(' ');
}

// `currentRows` son las filas vigentes: una relación capturada antes de la lista actual se acepta
// mientras no cambie.
export function validateAuthorizedPeople(data, currentRows = []) {
    const current = new Map(currentRows.map((row) => [row.lugar, row]));
    const names = new Map();
    for (const { key, label, tipo } of AUTHORIZED_SLOTS) {
        const lower = label.toLowerCase();
        const entered = hasPersonData(data, key);
        if (data[`${key}_eliminar`] && entered) {
            return `Para quitar a ${lower}, deja vacíos sus datos.`;
        }
        if (!entered) continue;
        if (!data[`${key}_nombre`] || !data[`${key}_apellido_paterno`]) {
            return `Completa el nombre y apellido paterno de ${lower}.`;
        }
        if (!/^\d{10}$/.test(data[`${key}_telefono`])) {
            return `El teléfono de ${lower} debe tener exactamente 10 dígitos.`;
        }
        const relation = data[`${key}_relacion`];
        if (!relation) {
            return tipo === 'tutor'
                ? `Indica la relación de ${lower} con el menor.`
                : `Indica el parentesco de ${lower}.`;
        }
        if (!relationOptions(key).includes(relation) && relation !== current.get(key)?.relacion) {
            return `Selecciona ${tipo === 'tutor' ? 'la relación' : 'el parentesco'} de ${lower} de la lista.`;
        }
        const name = authorizedName(data, key);
        if (names.has(name)) {
            return `${names.get(name)} y ${lower} son la misma persona; cada autorizado ocupa un solo lugar.`;
        }
        names.set(name, label);
    }
    return null;
}

// Valores del formulario de edición a partir de las filas vigentes. Una fila anterior sin nombre separado
// sólo muestra su nombre completo como referencia y se conserva mientras no se capturen datos nuevos.
export function authorizedFormData(rows = []) {
    const data = emptyAuthorizedPeople();
    for (const row of rows) {
        if (!SLOT_KEYS.includes(row.lugar)) continue;
        data[`${row.lugar}_nombre`] = row.nombre || '';
        data[`${row.lugar}_apellido_paterno`] = row.nombre ? row.apellido_paterno || '' : '';
        data[`${row.lugar}_apellido_materno`] = row.nombre ? row.apellido_materno || '' : '';
        data[`${row.lugar}_telefono`] = row.nombre ? row.telefono || '' : '';
        data[`${row.lugar}_relacion`] = row.relacion || '';
    }
    return data;
}

// Decide, por lugar, si la persona se conserva, se actualiza, se reemplaza, se agrega o se da de baja.
// La misma persona (mismo nombre completo) se actualiza en su fila; un nombre distinto es otra persona.
export function planAuthorizedChanges(data, currentRows = []) {
    const current = new Map(currentRows.map((row) => [row.lugar, row]));
    const changes = [];
    for (const { key } of AUTHORIZED_SLOTS) {
        const row = current.get(key) || null;
        const name = authorizedName(data, key);
        if (data[`${key}_eliminar`]) {
            if (row) changes.push({ action: 'remove', slot: key, row, motivo: 'QUITADO DE LA FICHA' });
            continue;
        }
        if (name) {
            const values = {
                nombre: data[`${key}_nombre`],
                apellido_paterno: data[`${key}_apellido_paterno`],
                apellido_materno: data[`${key}_apellido_materno`] || null,
                // `nombre_completo` se calcula en la base; al separar un nombre anterior, su texto ya no hace falta.
                nombre_anterior: null,
                relacion: data[`${key}_relacion`],
                telefono: data[`${key}_telefono`]
            };
            if (!row) {
                changes.push({ action: 'insert', slot: key, values });
            } else if (upperText(row.nombre_completo) !== name) {
                changes.push({ action: 'replace', slot: key, row, values, motivo: 'REEMPLAZADO POR OTRA PERSONA' });
            } else if (Object.entries(values).some(([field, value]) => (row[field] || null) !== (value || null))) {
                changes.push({ action: 'update', slot: key, row, values });
            }
            continue;
        }
        if (!row) continue;
        if (row.nombre) {
            // Vaciar los datos de una persona registrada con campos separados la quita de la ficha.
            changes.push({ action: 'remove', slot: key, row, motivo: 'QUITADO DE LA FICHA' });
        } else if (data[`${key}_relacion`] && data[`${key}_relacion`] !== row.relacion) {
            changes.push({ action: 'update', slot: key, row, values: { relacion: data[`${key}_relacion`] } });
        }
    }
    return changes;
}

export function decorateAuthorized(row) {
    const slot = slotInfo(row.lugar);
    return { ...row, tipo: slot?.tipo || 'ayudante', etiqueta: slot?.label || row.lugar };
}

export async function loadAuthorized(db, childId, { lock = false } = {}) {
    const [rows] = await db.execute(`
        SELECT a.id, a.lugar, a.nombre, a.apellido_paterno, a.apellido_materno, a.nombre_anterior, a.nombre_completo,
               a.relacion, a.telefono, DATE_FORMAT(a.alta_at, '%Y-%m-%d') AS alta,
               EXISTS(SELECT 1 FROM autorizados_identificaciones i WHERE i.autorizado_id = a.id) AS tiene_identificacion
        FROM autorizados_menor a
        WHERE a.menor_id = ? AND a.baja_at IS NULL
        ORDER BY a.lugar${lock ? ' FOR UPDATE' : ''}
    `, [childId]);
    return rows.map(decorateAuthorized);
}

export async function applyAuthorizedChanges(connection, childId, changes, userId) {
    for (const change of changes) {
        if (change.action === 'remove' || change.action === 'replace') {
            await connection.execute(`
                UPDATE autorizados_menor SET baja_at = CURRENT_TIMESTAMP, baja_motivo = ?, baja_por = ?
                WHERE id = ? AND menor_id = ? AND baja_at IS NULL
            `, [change.motivo, userId, change.row.id, childId]);
            await connection.execute('DELETE FROM autorizados_identificaciones WHERE autorizado_id = ?', [change.row.id]);
        }
        if (change.action === 'insert' || change.action === 'replace') {
            const v = change.values;
            await connection.execute(`
                INSERT INTO autorizados_menor (menor_id, lugar, nombre, apellido_paterno, apellido_materno,
                    relacion, telefono, registrado_por)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [childId, change.slot, v.nombre, v.apellido_paterno, v.apellido_materno,
                v.relacion, v.telefono, userId]);
        }
        if (change.action === 'update') {
            const fields = Object.keys(change.values);
            await connection.execute(`
                UPDATE autorizados_menor SET ${fields.map((field) => `${field} = ?`).join(', ')}
                WHERE id = ? AND menor_id = ? AND baja_at IS NULL
            `, [...fields.map((field) => change.values[field]), change.row.id, childId]);
        }
    }
}
