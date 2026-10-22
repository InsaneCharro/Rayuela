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

export function addressValues(data) {
    return ADDRESS_COLUMNS.map((column) => data[column] || null);
}
