import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedChildIds, validateJournalEntry } from '../src/guarderia/journal.js';
import { supplyAlert } from '../src/guarderia/supplies.js';

test('una actividad sólo exige descripción y no admite evidencia ni aviso a enfermería', () => {
    const { entry } = validateJournalEntry({ tipo: 'actividad', descripcion: 'Durmió la siesta', enfermeria_informada: 'si' });
    assert.deepEqual(entry, {
        type: 'actividad', description: 'DURMIÓ LA SIESTA', actionTaken: null, nurseInformed: null
    });
    assert.match(validateJournalEntry({ tipo: 'actividad', descripcion: 'Pintó' }, { hasEvidence: true }).error,
        /sólo se adjunta a incidentes o síntomas/);
});

test('incidentes y síntomas exigen atención inicial y si se informó a enfermería', () => {
    assert.match(validateJournalEntry({ tipo: 'incidente', descripcion: 'Caída' }).error, /atención inicial/);
    assert.match(validateJournalEntry({ tipo: 'sintoma', descripcion: 'Fiebre', accion_tomada: 'Compresas' }).error,
        /enfermería/);
    const { entry } = validateJournalEntry({
        tipo: 'sintoma', descripcion: 'Fiebre 38', accion_tomada: 'Compresas', enfermeria_informada: 'si'
    }, { hasEvidence: true });
    assert.equal(entry.type, 'sintoma');
    assert.equal(entry.nurseInformed, true);
    const informedNo = validateJournalEntry({
        tipo: 'incidente', descripcion: 'Raspón', accion_tomada: 'Limpieza', enfermeria_informada: 'no'
    });
    assert.equal(informedNo.entry.nurseInformed, false);
});

test('rechaza tipos desconocidos y descripciones vacías', () => {
    assert.ok(validateJournalEntry({ tipo: 'otro', descripcion: 'x' }).error);
    assert.ok(validateJournalEntry({ tipo: 'actividad', descripcion: '   ' }).error);
    assert.ok(validateJournalEntry().error);
});

test('los avisos de materiales son progresivos con 3, 2 y 1 días y bloquean en 0', () => {
    const at = (dias, activo = true) => supplyAlert({ tipo: 'panales', dias_restantes: dias, activo });
    assert.equal(at(4), null);
    assert.equal(at(3).level, 1);
    assert.equal(at(2).level, 2);
    assert.equal(at(1).level, 3);
    assert.match(at(1).message, /Último aviso/);
    assert.equal(at(0).level, 4);
    assert.match(at(0).badge, /AGOTADO/);
    assert.equal(at(0, false), null, 'un material sin seguimiento no genera avisos');
    assert.match(supplyAlert({ tipo: 'leche', dias_restantes: '2', activo: 1 }).message, /leche/);
});

test('la selección de una actividad grupal acepta uno o varios ids válidos sin repetir', () => {
    assert.deepEqual(selectedChildIds('7'), [7]);
    assert.deepEqual(selectedChildIds(['7', '8', '7', ' 9 ']), [7, 8, 9]);
    assert.deepEqual(selectedChildIds(['0', '-3', 'abc', '1.5', '']), []);
    assert.deepEqual(selectedChildIds(undefined), []);
    assert.equal(selectedChildIds(Array.from({ length: 80 }, (_, i) => String(i + 1))).length, 60);
});
