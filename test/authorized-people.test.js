import assert from 'node:assert/strict';
import test from 'node:test';
import {
    AUTHORIZED_COLUMNS, authorizedValues, emptyAuthorizedPeople,
    readAuthorizedPeople, validateAuthorizedPeople
} from '../src/guarderia/authorized-people.js';

test('guarda a cada familiar con nombre, apellidos, teléfono y parentesco separados', () => {
    const data = readAuthorizedPeople({
        madre_nombre: ' Ana ', madre_apellido_paterno: ' López ',
        madre_apellido_materno: ' García ', madre_telefono: ' 4771234567 ',
        padre_nombre: 'Luis', padre_apellido_paterno: 'Pérez', padre_telefono: '4772345678',
        tercero_nombre: 'Elena', tercero_apellido_paterno: 'Martínez',
        tercero_telefono: '4773456789', tercero_parentesco: 'Tía'
    });
    assert.equal(validateAuthorizedPeople(data), null);
    const row = Object.fromEntries(AUTHORIZED_COLUMNS.map((column, index) => [
        column, authorizedValues(data)[index]
    ]));
    assert.equal(row.madre_autorizada, 'ANA LÓPEZ GARCÍA');
    assert.equal(row.madre_telefono, '4771234567');
    assert.equal(row.padre_autorizado, 'LUIS PÉREZ');
    assert.equal(row.tercero_autorizado, 'ELENA MARTÍNEZ');
    assert.equal(row.tercero_parentesco, 'TÍA');
});

test('no acepta una persona incompleta ni un tercero sin parentesco', () => {
    const incomplete = { ...emptyAuthorizedPeople(), madre_telefono: '4771234567' };
    assert.match(validateAuthorizedPeople(incomplete), /nombre y apellido paterno/);
    const third = {
        ...emptyAuthorizedPeople(), tercero_nombre: 'ELENA',
        tercero_apellido_paterno: 'RUIZ', tercero_telefono: '4771234567'
    };
    assert.match(validateAuthorizedPeople(third), /parentesco/);
    assert.match(validateAuthorizedPeople({ ...third, tercero_telefono: '47712345' }), /10 dígitos/);
});

test('conserva nombres anteriores sin dividirlos y permite quitarlos explícitamente', () => {
    const existing = { madre_autorizada: 'María del Carmen López Ruiz', madre_nombre: null };
    const data = emptyAuthorizedPeople();
    const kept = Object.fromEntries(AUTHORIZED_COLUMNS.map((column, index) => [
        column, authorizedValues(data, existing)[index]
    ]));
    assert.equal(kept.madre_autorizada, 'MARÍA DEL CARMEN LÓPEZ RUIZ');

    const removed = Object.fromEntries(AUTHORIZED_COLUMNS.map((column, index) => [
        column, authorizedValues({ ...data, madre_eliminar: true }, existing)[index]
    ]));
    assert.equal(removed.madre_autorizada, null);
});
