import test from 'node:test';
import assert from 'node:assert/strict';
import { feedingPlace, validateFeedingBatch } from '../src/guarderia/feeding.js';

test('los menores de un año comen en cunero y desde el primer cumpleaños en el comedor', () => {
    assert.equal(feedingPlace('2026-03-01', '2026-11-13'), 'cunero');
    assert.equal(feedingPlace('2025-11-14', '2026-11-13'), 'cunero', 'Un día antes de cumplir un año');
    assert.equal(feedingPlace('2025-11-13', '2026-11-13'), 'comedor', 'El día que cumple un año');
    assert.equal(feedingPlace('2023-05-20', '2026-11-13'), 'comedor');
    assert.equal(feedingPlace('2026-02-31', '2026-11-13'), null);
});

test('la bitácora indica alimento o toma, cantidad consumida, si terminó o pidió más', () => {
    const { batch } = validateFeedingBatch({
        tipo: 'comida', alimento: 'Sopa de verduras', menor_ids: ['5', '7'],
        consumo_5: 'todo', pidio_mas_5: 'on', observacion_5: 'Repitió la sopa',
        consumo_7: 'poco'
    });
    assert.equal(batch.type, 'comida');
    assert.equal(batch.food, 'SOPA DE VERDURAS');
    assert.deepEqual(batch.entries, [
        { childId: 5, consumption: 'todo', askedMore: true, ml: null, note: 'REPITIÓ LA SOPA' },
        { childId: 7, consumption: 'poco', askedMore: false, ml: null, note: null }
    ]);
});

test('una toma admite mililitros; los alimentos no', () => {
    const { batch } = validateFeedingBatch({
        tipo: 'toma', alimento: 'Fórmula', menor_ids: '3', consumo_3: 'casi_todo', ml_3: '150'
    });
    assert.equal(batch.entries[0].ml, 150);
    assert.match(validateFeedingBatch({
        tipo: 'desayuno', alimento: 'Avena', menor_ids: '3', consumo_3: 'todo', ml_3: '150'
    }).error, /sólo se registran en las tomas/);
    assert.match(validateFeedingBatch({
        tipo: 'toma', alimento: 'Fórmula', menor_ids: '3', consumo_3: 'todo', ml_3: '900'
    }).error, /entre 1 y 500/);
});

test('rechaza datos incompletos o incoherentes', () => {
    assert.match(validateFeedingBatch({ tipo: 'cena', alimento: 'Pan', menor_ids: '1', consumo_1: 'todo' }).error,
        /desayuno, colación, comida o toma/);
    assert.match(validateFeedingBatch({ tipo: 'comida', menor_ids: '1', consumo_1: 'todo' }).error, /qué se sirvió/);
    assert.match(validateFeedingBatch({ tipo: 'toma', menor_ids: '1', consumo_1: 'todo' }).error, /qué tomó/);
    assert.match(validateFeedingBatch({ tipo: 'comida', alimento: 'Arroz' }).error, /al menos un menor/);
    assert.match(validateFeedingBatch({ tipo: 'comida', alimento: 'Arroz', menor_ids: '1' }).error,
        /cuánto consumió/);
    assert.match(validateFeedingBatch({
        tipo: 'comida', alimento: 'Arroz', menor_ids: '1', consumo_1: 'mitad', pidio_mas_1: 'on'
    }).error, /terminó su ración/);
});
