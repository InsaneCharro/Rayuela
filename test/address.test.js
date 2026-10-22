import assert from 'node:assert/strict';
import test from 'node:test';
import { readAddress, validateAddress } from '../src/guarderia/address.js';

test('el domicilio conserva el CP de cinco dígitos y convierte texto a mayúsculas', () => {
    const data = readAddress({
        calle: 'Álamos', numero_exterior: '12a', numero_interior: 'b',
        codigo_postal: '37000', colonia: 'Centro', municipio: 'León', estado: 'Guanajuato'
    });
    assert.equal(validateAddress(data, { required: true }), null);
    assert.equal(data.calle, 'ÁLAMOS');
    assert.equal(data.numero_exterior, '12A');
    assert.equal(data.colonia, 'CENTRO');
    assert.equal(data.municipio, 'LEÓN');
    assert.equal(data.estado, 'GUANAJUATO');
});

test('rechaza un domicilio incompleto o un CP que no tenga cinco dígitos', () => {
    assert.match(validateAddress(readAddress({}), { required: true }), /Completa/);
    const data = readAddress({
        calle: 'Álamos', numero_exterior: '12', codigo_postal: '3700',
        colonia: 'Centro', municipio: 'León', estado: 'Guanajuato'
    });
    assert.match(validateAddress(data, { required: true }), /5 dígitos/);
    assert.equal(validateAddress(readAddress({}), { required: false }), null);
});
