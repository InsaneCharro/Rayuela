import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleChangeProposals, cycleReference, nextCycleStart, selectedMoves } from '../src/guarderia/cycle-change.js';

const today = '2026-12-02';

const groups = [
    { id: 1, nombre: 'MATERNAL 1', banda_edad: 'UNO_DOS', sala_id: 10, sala_nombre: 'SALA LUNA', cupo: 10, ocupados: 10 },
    { id: 2, nombre: 'MATERNAL 2', banda_edad: 'DOS_TRES', sala_id: 20, sala_nombre: 'SALA SOL', cupo: 5, ocupados: 5 },
    { id: 3, nombre: 'PREESCOLAR', banda_edad: 'TRES_CUATRO', sala_id: 30, sala_nombre: 'SALA MAR', cupo: 5, ocupados: 4 }
];

// Menores ficticios: la fecha de nacimiento decide el rango que les toca.
const children = [
    { id: 1, nombre: 'ANA', apellidos: 'RUIZ', fecha_nacimiento: '2025-03-10', grupo_id: 1, grupo_nombre: 'MATERNAL 1', banda_edad: 'UNO_DOS', sala_id: 10 },
    { id: 2, nombre: 'BETO', apellidos: 'SOTO', fecha_nacimiento: '2024-11-20', grupo_id: 1, grupo_nombre: 'MATERNAL 1', banda_edad: 'UNO_DOS', sala_id: 10 },
    { id: 3, nombre: 'CARLA', apellidos: 'VEGA', fecha_nacimiento: '2022-10-05', grupo_id: 3, grupo_nombre: 'PREESCOLAR', banda_edad: 'TRES_CUATRO', sala_id: 30 },
    { id: 4, nombre: 'DANI', apellidos: 'LUNA', fecha_nacimiento: '2022-05-01', grupo_id: 3, grupo_nombre: 'PREESCOLAR', banda_edad: 'TRES_CUATRO', sala_id: 30 },
    { id: 5, nombre: 'EVA', apellidos: 'MORA', fecha_nacimiento: '2023-11-01', grupo_id: 2, grupo_nombre: 'MATERNAL 2', banda_edad: 'DOS_TRES', sala_id: 20 }
];

test('el ciclo siguiente empieza el 1 de agosto y la vista previa no se aplica', () => {
    assert.equal(nextCycleStart(today), '2027-08-01');
    assert.equal(nextCycleStart('2027-07-31'), '2027-08-01');
    assert.equal(nextCycleStart('2027-08-01'), '2028-08-01');
    assert.deepEqual(cycleReference('proximo', today), { key: 'proximo', date: '2027-08-01', preview: true, cycle: '2027-2028' });
    assert.deepEqual(cycleReference(undefined, today), { key: 'hoy', date: today, preview: false, cycle: '2026-2027' });
});

test('el cambio de ciclo propone el grupo de la nueva edad, del rango mayor al menor', () => {
    const { moves, exits, bands } = cycleChangeProposals(children, groups, today);
    // EVA cumplió tres años y BETO dos: se quedan ANA (1 año) y CARLA (cumple cuatro en este ciclo: permanencia).
    assert.deepEqual(moves.map((move) => [move.id, move.banda_nueva]), [[5, 'TRES_CUATRO'], [2, 'DOS_TRES']]);
    // MATERNAL 2 está lleno, pero EVA deja su lugar al pasar a PREESCOLAR y BETO lo ocupa.
    assert.deepEqual(moves.map((move) => move.destino?.id), [3, 2]);
    // DANI cumplió cuatro años en el ciclo pasado: egresa.
    assert.deepEqual(exits.map((child) => child.id), [4]);
    assert.deepEqual(bands.map((band) => [band.key, band.llegan, band.sinLugar]), [['DOS_TRES', 1, 0], ['TRES_CUATRO', 1, 0]]);
});

test('la vista previa de agosto egresa a quien cumple cuatro años en el ciclo y avisa si falta lugar', () => {
    const { moves, exits, bands } = cycleChangeProposals(children, groups, '2027-08-01');
    assert.deepEqual(exits.map((child) => child.id), [3, 4]);
    assert.deepEqual(moves.map((move) => move.id), [5, 2, 1]);
    // EVA libera un lugar de MATERNAL 2 que toma BETO (el mayor); ANA ya no alcanza lugar.
    assert.deepEqual(moves.map((move) => move.destino?.id ?? null), [3, 2, null]);
    assert.deepEqual(bands.find((band) => band.key === 'DOS_TRES'), {
        key: 'DOS_TRES', label: 'De 2 a menos de 3 años', llegan: 2, sinLugar: 1, sinGrupo: false
    });
});

test('sin lugar o sin grupo del rango, el menor queda sin destino y no libera su sala', () => {
    const full = groups.map((group) => (group.id === 3 ? { ...group, ocupados: 5 } : group));
    const { moves } = cycleChangeProposals(children, full, today);
    assert.deepEqual(moves.map((move) => move.destino), [null, null]);
    const noPreschool = cycleChangeProposals(children, groups.filter((group) => group.id !== 3), today);
    assert.equal(noPreschool.moves[0].opciones.length, 0);
    assert.equal(noPreschool.bands.find((band) => band.key === 'TRES_CUATRO').sinGrupo, true);
});

test('la vista previa cuenta como libres los lugares de quienes egresan', () => {
    const full = groups.map((group) => (group.id === 3 ? { ...group, ocupados: 5 } : group));
    const before = cycleChangeProposals(children, full, '2027-08-01');
    assert.deepEqual(before.moves.map((move) => move.destino?.id ?? null), [null, null, null]);
    // CARLA y DANI egresan de PREESCOLAR: EVA ocupa uno de esos lugares y deja el suyo a BETO.
    const after = cycleChangeProposals(children, full, '2027-08-01', { releaseExits: true });
    assert.deepEqual(after.moves.map((move) => [move.id, move.destino?.id ?? null]), [[5, 3], [2, 2], [1, null]]);
});

test('sólo se aplican los menores propuestos y un grupo de sus opciones', () => {
    const { moves } = cycleChangeProposals(children, groups, today);
    const picked = selectedMoves(moves, { aplicar: ['2', '5', '1', 'x'], destino_5: '3', destino_2: '99' });
    assert.deepEqual(picked.map(({ move, group }) => [move.id, group?.id ?? null]), [[5, 3], [2, null]]);
    assert.deepEqual(selectedMoves(moves, { aplicar: '2', destino_2: '2' }).map(({ group }) => group.id), [2]);
    assert.deepEqual(selectedMoves(moves, {}), []);
});
