import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ageBandFor, groupAdmissionIssue, groupInput, roomInput,
    validateGroup, validateRoom
} from '../src/guarderia/groups.js';

test('cada cumpleaños cambia de banda; sin permanencia ninguna banda admite antes de 30 días ni desde los cuatro años', () => {
    assert.equal(ageBandFor('2026-10-01', '2026-10-30'), null);
    assert.equal(ageBandFor('2026-10-01', '2026-10-31'), 'BEBES');
    assert.equal(ageBandFor('2025-10-26', '2026-10-25'), 'BEBES');
    assert.equal(ageBandFor('2025-10-26', '2026-10-26'), 'UNO_DOS');
    assert.equal(ageBandFor('2024-10-26', '2026-10-26'), 'DOS_TRES');
    assert.equal(ageBandFor('2023-10-26', '2026-10-26'), 'TRES_CUATRO');
    assert.equal(ageBandFor('2022-10-26', '2026-10-26', { permanence: false }), null);
    // HU 33: con permanencia, quien cumplió cuatro dentro del ciclo sigue en el último rango hasta el 31 de julio.
    assert.equal(ageBandFor('2022-10-26', '2026-10-26'), 'TRES_CUATRO');
    assert.equal(ageBandFor('2022-10-26', '2027-07-31'), 'TRES_CUATRO');
    assert.equal(ageBandFor('2022-10-26', '2027-08-01'), null);
    assert.equal(ageBandFor('2022-07-31', '2026-10-26'), null);
});

test('el cupo es configurable y los datos de sala y grupo se validan antes de guardar', () => {
    const room = roomInput({ nombre: 'Sala bebés a', cupo: '17' });
    assert.deepEqual(room, { nombre: 'SALA BEBÉS A', cupo: 17 });
    assert.equal(validateRoom(room), null);
    assert.match(validateRoom(roomInput({ nombre: 'Sala', cupo: '0' })), /cupo/);
    assert.match(validateGroup(groupInput({ nombre: 'Grupo', banda_edad: 'OTRA', sala_id: '1', responsable_id: '2' })), /rango/);
});

test('una inscripción sólo permite recibir en su grupo activo y compatible con la edad', () => {
    const current = {
        grupo_activo: 1, sala_activa: 1, responsable_rol: 'responsable', banda_edad: 'DOS_TRES'
    };
    assert.match(groupAdmissionIssue(null, '2024-06-01', '2026-10-26'), /inscripción activa/);
    assert.equal(groupAdmissionIssue(current, '2024-06-01', '2026-10-26'), null);
    assert.match(groupAdmissionIssue({ ...current, banda_edad: 'UNO_DOS' }, '2024-06-01', '2026-10-26'), /edad/);
    assert.match(groupAdmissionIssue({ ...current, responsable_rol: 'operador' }, '2024-06-01', '2026-10-26'), /responsable/);
});
