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

test('la credencial lleva GDR y el número de ficha, y se lee con o sin guion', async () => {
    const { credentialCode, parseCredentialCode } = await import('../src/guarderia/ui.js');
    assert.equal(credentialCode(17), 'GDR-000017');
    assert.equal(credentialCode(1234567), 'GDR-1234567');
    assert.equal(parseCredentialCode('GDR-000017'), 17);
    assert.equal(parseCredentialCode(' gdr000017 '), 17);
    assert.equal(parseCredentialCode('GDR-17'), 17);
    for (const invalid of ['17', 'GDR-', 'GDR-000000', 'ABC-000017', 'GDR-00001A', '', null]) {
        assert.equal(parseCredentialCode(invalid), null, String(invalid));
    }
});

test('la credencial abre lo que toca hacer con el menor en ese momento', async () => {
    const { credentialDestination } = await import('../src/routes/credentials.js');
    const base = { recibido: false, entregado: false, inscrito: true, dadoDeBaja: false };
    assert.equal(credentialDestination(5, base), '/guarderia/menores/5/recepciones/nueva');
    assert.equal(credentialDestination(5, { ...base, recibido: true }), '/guarderia/menores/5/entrega');
    assert.equal(credentialDestination(5, { ...base, recibido: true, entregado: true }), '/guarderia/menores/5');
    assert.equal(credentialDestination(5, { ...base, inscrito: false }), '/guarderia/menores/5');
    assert.equal(credentialDestination(5, { ...base, dadoDeBaja: true }), '/guarderia/menores/5');
});
