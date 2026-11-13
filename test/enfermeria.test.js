import test from 'node:test';
import assert from 'node:assert/strict';
import {
    attentionInput, formatDelta, growthEvolution, isRecentMeasurement, mentionsInjection,
    monthRange, monthlyStatus, validateAttention, validateMeasurement
} from '../src/guarderia/nursing.js';

const visit = {
    motivo_tipo: 'lesion', motivo: 'Se golpeó la rodilla en el patio',
    atencion: 'Limpieza y compresa fría', decision: 'regresa_grupo',
    peso_kg: '12.4', talla_cm: '88.5'
};

test('la atención registra motivo, atención y decisión; regresa al grupo o avisa a la familia', () => {
    const data = attentionInput(visit);
    assert.equal(data.atencion, 'LIMPIEZA Y COMPRESA FRÍA');
    assert.equal(validateAttention(data, { measurementRequired: true }), null);
    assert.match(validateAttention(attentionInput({ ...visit, motivo_tipo: '' })), /síntoma, una lesión u otro/);
    assert.match(validateAttention(attentionInput({ ...visit, motivo: '' })), /motivo/);
    assert.match(validateAttention(attentionInput({ ...visit, atencion: '' })), /primeros auxilios/);
    assert.match(validateAttention(attentionInput({ ...visit, decision: 'otra' })), /regresa a su grupo/);
    assert.match(validateAttention(attentionInput({ ...visit, decision: 'familia_recoge' })), /a quién se avisó/);
    assert.equal(validateAttention(attentionInput({
        ...visit, decision: 'familia_recoge', familiar_avisado: 'Mamá', aviso_hora: '11:40'
    })), null);
});

test('enfermería nunca aplica medicamento inyectado; sólo oral o tópico, con nombre, vía y dosis', () => {
    const withMedicine = (changes) => validateAttention(attentionInput({
        ...visit, medicamento_nombre: 'Pomada de árnica', medicamento_via: 'TÓPICA', medicamento_dosis: 'Capa delgada', ...changes
    }));
    assert.equal(withMedicine({}), null);
    assert.match(withMedicine({ medicamento_via: 'INTRAMUSCULAR' }), /nunca aplica medicamento inyectado/);
    assert.match(withMedicine({ medicamento_via: 'INYECTADA' }), /nunca aplica medicamento inyectado/);
    assert.match(withMedicine({ atencion: 'Se aplicó una inyección' }), /nunca aplica medicamento inyectado/);
    assert.match(withMedicine({ medicamento_dosis: '' }), /nombre, la vía y la dosis/);
    assert.ok(mentionsInjection('vía intravenosa'));
    assert.ok(!mentionsInjection('Jarabe con jeringa dosificadora oral'));
});

test('en cada visita se pesa y mide salvo que la medición sea reciente', () => {
    const noMeasurement = attentionInput({ ...visit, peso_kg: '', talla_cm: '' });
    assert.match(validateAttention(noMeasurement, { measurementRequired: true }), /Pesa y mide/);
    assert.equal(validateAttention(noMeasurement, { measurementRequired: false }), null);
    assert.match(validateAttention(attentionInput({ ...visit, talla_cm: '' })), /juntos/);
    assert.equal(isRecentMeasurement('2026-11-13', '2026-11-13'), true);
    assert.equal(isRecentMeasurement('2026-11-07 09:30', '2026-11-13'), true, 'Hace 6 días');
    assert.equal(isRecentMeasurement('2026-11-06', '2026-11-13'), false, 'A los 7 días ya toca medir');
    assert.equal(isRecentMeasurement(null, '2026-11-13'), false);
});

test('peso y talla dentro de rangos plausibles para menores de 4 años', () => {
    assert.equal(validateMeasurement({ peso: '9.85', talla: '74.5' }), null);
    assert.match(validateMeasurement({ peso: '0.5', talla: '50' }), /peso/);
    assert.match(validateMeasurement({ peso: '12.345', talla: '80' }), /dos decimales/);
    assert.match(validateMeasurement({ peso: '12', talla: '150' }), /talla/);
    assert.match(validateMeasurement({ peso: '', talla: '' }), /peso y la talla/);
});

test('al menos una medición por mes calendario', () => {
    assert.equal(monthlyStatus('2026-11-02 10:00', '2026-11-13'), 'al_dia');
    assert.equal(monthlyStatus('2026-10-31', '2026-11-01'), 'pendiente');
    assert.equal(monthlyStatus(null, '2026-11-13'), 'pendiente');
    assert.deepEqual(monthRange('2026-11-13'), { start: '2026-11-01', end: '2026-12-01' });
    assert.deepEqual(monthRange('2026-12-31'), { start: '2026-12-01', end: '2027-01-01' });
});

test('la evolución muestra la diferencia con la medición anterior', () => {
    const evolution = growthEvolution([
        { id: 2, medido_at: '2026-10-05 10:00', peso_kg: '11.90', talla_cm: '86.0' },
        { id: 3, medido_at: '2026-11-04 09:00', peso_kg: '12.25', talla_cm: '87.2' },
        { id: 1, medido_at: '2026-09-03 11:00', peso_kg: '12.00', talla_cm: '85.0' }
    ]);
    assert.deepEqual(evolution.map((item) => [item.id, item.deltaPeso, item.deltaTalla]), [
        [3, 0.35, 1.2], [2, -0.1, 1], [1, null, null]
    ]);
    assert.equal(formatDelta(0.35, 'kg', 2), '+0.35 kg');
    assert.equal(formatDelta(-0.1, 'kg', 2), '−0.10 kg');
    assert.equal(formatDelta(null, 'kg', 2), '—');
});
