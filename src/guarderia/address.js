import { upperText } from './text.js';

export const ADDRESS_COLUMNS = [
    'calle', 'numero_exterior', 'numero_interior', 'codigo_postal',
    'colonia', 'municipio', 'estado'
];

export function emptyAddress() {
    return Object.fromEntries(ADDRESS_COLUMNS.map((column) => [column, '']));
}

export function readAddress(body = {}) {
    return {
        calle: upperText(body.calle, 160),
        numero_exterior: upperText(body.numero_exterior, 20),
        numero_interior: upperText(body.numero_interior, 20),
        codigo_postal: typeof body.codigo_postal === 'string' ? body.codigo_postal.trim() : '',
        colonia: upperText(body.colonia, 160),
        municipio: upperText(body.municipio, 160),
        estado: upperText(body.estado, 100)
    };
}

export function validateAddress(data, { required = false } = {}) {
    const entered = ADDRESS_COLUMNS.some((column) => data[column]);
    if (!required && !entered) return null;
    if (!data.calle || !data.numero_exterior || !data.colonia || !data.municipio || !data.estado) {
        return 'Completa calle, número exterior, colonia, municipio y estado del domicilio.';
    }
    if (!/^\d{5}$/.test(data.codigo_postal)) {
        return 'El código postal debe tener exactamente 5 dígitos.';
    }
    return null;
}

// En `menores` el domicilio guarda la calle, los números y la colonia del catálogo (3FN): el código postal,
// el municipio y el estado se leen del catálogo con estas uniones.
export const STORED_ADDRESS_COLUMNS = ['calle', 'numero_exterior', 'numero_interior', 'colonia_id'];

export function addressSelect(alias = 'm') {
    return `${alias}.calle, ${alias}.numero_exterior, ${alias}.numero_interior, dom_col.codigo_postal,
            dom_col.nombre AS colonia, dom_mun.nombre AS municipio, dom_edo.nombre AS estado`;
}

export function addressJoins(alias = 'm') {
    return `LEFT JOIN colonias dom_col ON dom_col.id = ${alias}.colonia_id
            LEFT JOIN codigos_postales dom_cp ON dom_cp.codigo_postal = dom_col.codigo_postal
            LEFT JOIN municipios dom_mun ON dom_mun.id = dom_cp.municipio_id
            LEFT JOIN estados dom_edo ON dom_edo.id = dom_mun.estado_id`;
}

export class AddressError extends Error {}

// Devuelve el id de la colonia del domicilio capturado. Si el código postal ya está en el catálogo, su
// municipio y su estado mandan y deben coincidir con lo capturado; si falta, se agrega con lo capturado.
// Una colonia nueva de un código postal conocido también se agrega. Sin domicilio devuelve null.
export async function resolveColonia(db, data) {
    if (!data.codigo_postal) return null;
    const [[known]] = await db.execute(`
        SELECT m.nombre AS municipio, e.nombre AS estado, (m.nombre = ? AND e.nombre = ?) AS coincide
        FROM codigos_postales cp
        JOIN municipios m ON m.id = cp.municipio_id
        JOIN estados e ON e.id = m.estado_id
        WHERE cp.codigo_postal = ?
    `, [data.municipio, data.estado, data.codigo_postal]);
    if (known && !Number(known.coincide)) {
        throw new AddressError(`El código postal ${data.codigo_postal} corresponde a ${known.municipio}, ${known.estado}.`);
    }
    if (!known) {
        const [state] = await db.execute(
            'INSERT INTO estados (nombre) VALUES (?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)', [data.estado]);
        const [town] = await db.execute(
            'INSERT INTO municipios (estado_id, nombre) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
            [state.insertId, data.municipio]);
        await db.execute('INSERT IGNORE INTO codigos_postales (codigo_postal, municipio_id) VALUES (?, ?)',
            [data.codigo_postal, town.insertId]);
    }
    const [colony] = await db.execute(
        'INSERT INTO colonias (codigo_postal, nombre) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
        [data.codigo_postal, data.colonia]);
    return colony.insertId;
}

// Valores para STORED_ADDRESS_COLUMNS.
export function storedAddressValues(data, coloniaId) {
    return [data.calle || null, data.numero_exterior || null, data.numero_interior || null, coloniaId];
}
