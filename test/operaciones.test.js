import test from 'node:test';
import assert from 'node:assert/strict';
import { closingChecklist, groupRoster } from '../src/guarderia/operations.js';

test('la lista de emergencia agrupa a los presentes por grupo con contactos, restricciones y dietas', () => {
    const children = [
        { id: 1, nombre: 'ANA', apellidos: 'RUIZ', grupo_id: 10, grupo_nombre: 'LACTANTES A', sala_nombre: 'SALA 1', banda_edad: 'BEBES', responsable_nombre: 'LUZ', responsable_apellido: 'MORA' },
        { id: 2, nombre: 'LEO', apellidos: 'GIL', grupo_id: 10, grupo_nombre: 'LACTANTES A', sala_nombre: 'SALA 1', banda_edad: 'BEBES', responsable_nombre: 'LUZ', responsable_apellido: 'MORA' },
        { id: 3, nombre: 'EVA', apellidos: 'SOL', grupo_id: null }
    ];
    const people = [
        { menor_id: 1, lugar: 'tutor1', nombre_completo: 'MARTA RUIZ', telefono: '4770000001' },
        { menor_id: 1, lugar: 'ayudante1', nombre_completo: 'TÍO RUIZ', telefono: '4770000002' },
        { menor_id: 2, lugar: 'ayudante1', nombre_completo: 'ABUELA GIL', telefono: '4770000003' }
    ];
    const blocked = [{ menor_id: 1, nombre_completo: 'PEDRO RUIZ' }];
    const diets = new Map([['2', [{ restriccion: 'LACTOSA' }]]]);

    const groups = groupRoster(children, { people, blocked, diets });
    assert.equal(groups.length, 2);
    assert.equal(groups[0].grupo_nombre, 'LACTANTES A');
    assert.equal(groups[0].responsable, 'LUZ MORA');
    const [ana, leo] = groups[0].menores;
    assert.deepEqual(ana.contactos.map((person) => person.lugar), ['tutor1'], 'con tutores sólo se muestran ellos');
    assert.deepEqual(leo.contactos.map((person) => person.lugar), ['ayudante1'], 'sin tutores se muestran los ayudantes');
    assert.deepEqual(ana.noEntregar, ['PEDRO RUIZ']);
    assert.deepEqual(leo.dietas, [{ restriccion: 'LACTOSA' }]);
    assert.equal(groups[1].grupo_nombre, 'Sin grupo');
    assert.equal(groups[1].responsable, null);
});

test('el cierre marca lo pendiente: entregas y reportes bloquean, lo demás se informa', () => {
    const empty = { porEntregar: [], incidentes: [], medicamentoSinDevolver: [], dosisNoAdministradas: [], recogidasTardias: [] };
    assert.ok(closingChecklist(empty).every((check) => check.ok));

    const checks = closingChecklist({
        ...empty,
        porEntregar: [{ id: 1 }],
        incidentes: [
            { enfermeria_informada: 1, atendido: 0 },
            { enfermeria_informada: 1, atendido: 1 },
            { enfermeria_informada: 0, atendido: 0 }
        ],
        recogidasTardias: [{ menor_id: 2 }]
    });
    const byKey = Object.fromEntries(checks.map((check) => [check.key, check]));
    assert.equal(byKey.entregas.ok, false);
    assert.equal(byKey.entregas.bloquea, true);
    assert.equal(byKey.enfermeria.pendientes, 1, 'sólo cuenta lo informado a enfermería y sin atender');
    assert.equal(byKey.tardias.ok, false);
    assert.equal(byKey.tardias.bloquea, false);
    assert.equal(byKey.dosis.ok, true);
});
