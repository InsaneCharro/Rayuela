import test from 'node:test';
import assert from 'node:assert/strict';
import { doseStatus, sortDoses } from '../src/guarderia/medication.js';

test('una dosis sin registrar es próxima, toca ahora dentro de 30 minutos y luego queda atrasada', () => {
    assert.equal(doseStatus('10:00', null, '09:59'), 'proxima');
    assert.equal(doseStatus('10:00', null, '10:00'), 'ahora');
    assert.equal(doseStatus('10:00', null, '10:30'), 'ahora');
    assert.equal(doseStatus('10:00', null, '10:31'), 'atrasada');
});

test('una dosis registrada conserva su resultado sin importar la hora', () => {
    assert.equal(doseStatus('10:00', { administrado: 1 }, '15:00'), 'administrada');
    assert.equal(doseStatus('10:00', { administrado: 0 }, '15:00'), 'no_administrada');
});

test('el panel muestra primero lo atrasado y después por hora', () => {
    const sorted = sortDoses([
        { horario_programado: '08:00', estado: 'administrada' },
        { horario_programado: '13:00', estado: 'proxima' },
        { horario_programado: '11:00', estado: 'ahora' },
        { horario_programado: '09:30', estado: 'atrasada' },
        { horario_programado: '09:00', estado: 'atrasada' }
    ]);
    assert.deepEqual(sorted.map((dose) => `${dose.estado} ${dose.horario_programado}`), [
        'atrasada 09:00', 'atrasada 09:30', 'ahora 11:00', 'proxima 13:00', 'administrada 08:00'
    ]);
});
