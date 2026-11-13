import test from 'node:test';
import assert from 'node:assert/strict';
import { activeRestrictions, dietInput, dietStatus, validateDiet } from '../src/guarderia/diets.js';

const today = '2026-11-13';
const complete = {
    categoria: 'alimento', restriccion: 'gluten', indicacion: 'Sin pan ni pasta de trigo',
    medico_nombre: 'Dra. Ejemplo', medico_cedula: '1234567', fecha_inicio: '2026-11-01', fecha_fin: ''
};

test('la dieta indica alimento o condición, periodo, médico y evidencia', () => {
    const data = dietInput(complete);
    assert.equal(data.restriccion, 'GLUTEN');
    assert.equal(data.indicacion, 'SIN PAN NI PASTA DE TRIGO');
    assert.equal(validateDiet(data, today, { hasEvidence: true }), null, 'Sin fecha de fin es permanente');
    assert.match(validateDiet(data, today), /evidencia/);
    assert.match(validateDiet(dietInput({ ...complete, categoria: 'otra' }), today, { hasEvidence: true }),
        /alimento o una condición/);
    assert.match(validateDiet(dietInput({ ...complete, restriccion: '' }), today, { hasEvidence: true }),
        /alimento o la condición/);
    assert.match(validateDiet(dietInput({ ...complete, medico_cedula: '' }), today, { hasEvidence: true }),
        /cédula/);
});

test('el periodo debe ser válido y no estar vencido al autorizarse', () => {
    const check = (changes) => validateDiet(dietInput({ ...complete, ...changes }), today, { hasEvidence: true });
    assert.match(check({ fecha_inicio: '2026-02-30' }), /inicio válida/);
    assert.match(check({ fecha_fin: '2026-10-31' }), /anterior al inicio/);
    assert.match(check({ fecha_fin: '2026-11-12' }), /ya pasó/);
    assert.equal(check({ fecha_fin: '2026-11-13' }), null, 'Puede terminar hoy');
    assert.equal(check({ fecha_inicio: '2026-12-01', fecha_fin: '2026-12-31' }), null, 'Puede programarse a futuro');
});

test('sólo una autorización vigente es instrucción activa', () => {
    const base = { fecha_inicio: '2026-11-01', fecha_fin: null, revocada_at: null };
    assert.equal(dietStatus(base, today), 'vigente');
    assert.equal(dietStatus({ ...base, fecha_fin: '2026-11-13' }, today), 'vigente');
    assert.equal(dietStatus({ ...base, fecha_fin: '2026-11-12' }, today), 'vencida');
    assert.equal(dietStatus({ ...base, fecha_inicio: '2026-11-14' }, today), 'programada');
    assert.equal(dietStatus({ ...base, revocada_at: '2026-11-10 10:00:00' }, today), 'revocada');
    const active = activeRestrictions({ diets: [
        { ...base, id: 1, categoria: 'alimento', restriccion: 'GLUTEN', indicacion: 'SIN TRIGO' },
        { ...base, id: 2, categoria: 'condicion', restriccion: 'DIABETES', indicacion: 'BAJO EN AZÚCAR', fecha_fin: '2026-11-01' },
        { ...base, id: 3, categoria: 'alimento', restriccion: 'LACTOSA', indicacion: 'FÓRMULA DE LA FAMILIA', revocada_at: '2026-11-02' }
    ] }, today);
    assert.deepEqual(active.map((item) => item.restriccion), ['GLUTEN']);
    assert.equal(active[0].hasta, null);
});

test('la restricción temporal de una receta convive con la dieta permanente mientras cubra la fecha', () => {
    const active = activeRestrictions({
        diets: [{ id: 1, categoria: 'alimento', restriccion: 'GLUTEN', indicacion: 'SIN TRIGO', fecha_inicio: '2026-01-01', fecha_fin: null }],
        prescriptions: [
            { restriccion_alimenticia: 'DIETA BLANDA', restriccion_inicio: '2026-11-12', restriccion_fin: '2026-11-15' },
            { restriccion_alimenticia: 'DIETA BLANDA', restriccion_inicio: '2026-11-10', restriccion_fin: '2026-11-14' },
            { restriccion_alimenticia: 'SIN CÍTRICOS', restriccion_inicio: '2026-11-01', restriccion_fin: '2026-11-12' }
        ]
    }, today);
    assert.deepEqual(active.map((item) => [item.origen, item.restriccion, item.hasta]), [
        ['dieta', 'GLUTEN', null],
        ['receta', 'DIETA BLANDA', '2026-11-15']
    ]);
});
