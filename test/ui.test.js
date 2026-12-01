import test from 'node:test';
import assert from 'node:assert/strict';
import { BRAND, initials, bandSquare } from '../src/guarderia/ui.js';

test('las iniciales del avatar toman el nombre y el primer apellido', () => {
    assert.equal(initials('VALENTINA', 'RUIZ OCHOA'), 'VR');
    assert.equal(initials(' ángel ', 'núñez'), 'ÁN');
    assert.equal(initials('MATEO', ''), 'M');
    assert.equal(initials(null, undefined), '?');
});

test('cada rango de edad ocupa una casilla de la rayuela', () => {
    assert.equal(bandSquare('BEBES'), 1);
    assert.equal(bandSquare('UNO_DOS'), 2);
    assert.equal(bandSquare('DOS_TRES'), 3);
    assert.equal(bandSquare('TRES_CUATRO'), 4);
    assert.equal(bandSquare(null), null);
    assert.equal(bandSquare('OTRO'), null);
});

test('la marca se define en un solo lugar', () => {
    assert.equal(BRAND.nombre, 'Rayuela');
    assert.ok(Object.isFrozen(BRAND));
});
