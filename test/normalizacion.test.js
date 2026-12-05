import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    attachDeliveryNotices, attachReceptionReasons, medicationTimesFromText, parseLegacyAmount, splitLegacySurnames
} from '../src/guarderia/normalization.js';

test('los apellidos anteriores se separan sólo cuando son exactamente dos palabras', () => {
    assert.deepEqual(splitLegacySurnames('RODRÍGUEZ  RODRÍGUEZ'), ['RODRÍGUEZ', 'RODRÍGUEZ']);
    assert.deepEqual(splitLegacySurnames('LÓPEZ'), ['LÓPEZ', null]);
    assert.deepEqual(splitLegacySurnames('DE LA CRUZ LÓPEZ'), ['DE LA CRUZ LÓPEZ', null]);
    assert.deepEqual(splitLegacySurnames(''), ['', null]);
});

test('los horarios escritos a mano se vuelven horas separadas, en orden y sin repetir', () => {
    assert.deepEqual(medicationTimesFromText('8:30 Y 14:00'), ['08:30', '14:00']);
    assert.deepEqual(medicationTimesFromText('16:00, 08:00, 16:00'), ['08:00', '16:00']);
    assert.deepEqual(medicationTimesFromText('cada 8 horas'), []);
    assert.deepEqual(medicationTimesFromText(null), []);
});

test('la dosis y la cantidad anteriores en texto se separan en número y unidad', () => {
    assert.deepEqual(parseLegacyAmount('5 ML', 20), { amount: 5, unit: 'ML' });
    assert.deepEqual(parseLegacyAmount('2,5 GOTAS', 20), { amount: 2.5, unit: 'GOTAS' });
    assert.deepEqual(parseLegacyAmount('5', 20), { amount: 5, unit: null });
    assert.deepEqual(parseLegacyAmount('FRASCO', 30), { amount: null, unit: 'FRASCO' });
    assert.deepEqual(parseLegacyAmount('', 30), { amount: null, unit: null });
});

function fakeDb(rows) {
    const calls = [];
    return { calls, query: async (sql, params) => { calls.push({ sql, params }); return [rows]; } };
}

test('los motivos y los avisos se leen de sus tablas hijas en el orden registrado', async () => {
    const reasonsDb = fakeDb([
        { recepcion_id: 2, motivo: 'SIN PERTENENCIAS' }, { recepcion_id: 2, motivo: 'FUERA DE HORARIO' }
    ]);
    const receptions = await attachReceptionReasons(reasonsDb, [{ id: 1 }, { id: 2 }]);
    assert.deepEqual(receptions.map((row) => row.motivos), [[], ['SIN PERTENENCIAS', 'FUERA DE HORARIO']]);
    assert.match(reasonsDb.calls[0].sql, /ORDER BY recepcion_id, orden/);

    const noticesDb = fakeDb([{ entrega_id: 5, clave: 'alimentacion', titulo: 'Alimentación', elementos: '2' }]);
    const [delivery] = await attachDeliveryNotices(noticesDb, [{ id: 5 }]);
    assert.deepEqual(delivery.avisos, [{ clave: 'alimentacion', titulo: 'Alimentación', elementos: 2, comunicado: true }]);

    const emptyDb = fakeDb([]);
    assert.deepEqual(await attachReceptionReasons(emptyDb, []), []);
    assert.equal(emptyDb.calls.length, 0, 'Sin filas no se consulta la base');
});
