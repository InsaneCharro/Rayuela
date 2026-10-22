import { upperText } from './text.js';

export const AUTHORIZED_ROLES = [
    { key: 'madre', label: 'Mamá', displayColumn: 'madre_autorizada' },
    { key: 'padre', label: 'Papá', displayColumn: 'padre_autorizado' },
    { key: 'tercero', label: 'Tercer familiar', displayColumn: 'tercero_autorizado' }
];

const PERSON_FIELDS = [
    ['nombre', 60],
    ['apellido_paterno', 48],
    ['apellido_materno', 48],
    ['telefono', 30]
];

export const AUTHORIZED_COLUMNS = AUTHORIZED_ROLES.flatMap(({ key, displayColumn }) => [
    displayColumn,
    ...PERSON_FIELDS.map(([field]) => `${key}_${field}`),
    ...(key === 'tercero' ? ['tercero_parentesco'] : [])
]);

export function emptyAuthorizedPeople() {
    return Object.fromEntries(AUTHORIZED_ROLES.flatMap(({ key }) => [
        ...PERSON_FIELDS.map(([field]) => [`${key}_${field}`, '']),
        ...(key === 'tercero' ? [['tercero_parentesco', '']] : []),
        [`${key}_eliminar`, false]
    ]));
}

export function readAuthorizedPeople(body = {}) {
    const values = {};
    for (const { key } of AUTHORIZED_ROLES) {
        for (const [field, max] of PERSON_FIELDS) {
            const value = body[`${key}_${field}`];
            values[`${key}_${field}`] = field === 'telefono'
                ? (typeof value === 'string' ? value.trim() : '')
                : upperText(value, max);
        }
        if (key === 'tercero') {
            values.tercero_parentesco = upperText(body.tercero_parentesco, 100);
        }
        values[`${key}_eliminar`] = body[`${key}_eliminar`] === 'on';
    }
    return values;
}

export function validateAuthorizedPeople(data) {
    for (const { key, label } of AUTHORIZED_ROLES) {
        const entered = PERSON_FIELDS.some(([field]) => data[`${key}_${field}`])
            || (key === 'tercero' && data.tercero_parentesco);
        if (data[`${key}_eliminar`] && entered) {
            return `Para quitar a ${label.toLowerCase()}, deja vacíos sus datos.`;
        }
        if (entered && (!data[`${key}_nombre`] || !data[`${key}_apellido_paterno`])) {
            return `Completa el nombre y apellido paterno de ${label.toLowerCase()}.`;
        }
        if (entered && !/^\d{10}$/.test(data[`${key}_telefono`])) {
            return `El teléfono de ${label.toLowerCase()} debe tener exactamente 10 dígitos.`;
        }
        if (key === 'tercero' && entered && !data.tercero_parentesco) {
            return 'Indica el parentesco del tercer familiar.';
        }
    }
    return null;
}

export function authorizedName(data, key) {
    return [data[`${key}_nombre`], data[`${key}_apellido_paterno`], data[`${key}_apellido_materno`]]
        .filter(Boolean).join(' ');
}

export function authorizedValues(data, existing = null) {
    return AUTHORIZED_ROLES.flatMap(({ key, displayColumn }) => {
        const name = authorizedName(data, key);
        const keepLegacy = !name && !data[`${key}_eliminar`] && !existing?.[`${key}_nombre`];
        return [
            name || (keepLegacy ? upperText(existing?.[displayColumn], 160) || null : null),
            ...PERSON_FIELDS.map(([field]) => data[`${key}_${field}`] || null),
            ...(key === 'tercero' ? [data.tercero_parentesco || null] : [])
        ];
    });
}
