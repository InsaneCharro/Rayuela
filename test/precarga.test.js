import test from 'node:test';
import assert from 'node:assert/strict';
import {
    carrierPreset, chosenReceiver, pickupCandidates, usualBelongings, usualCarrier, usualReceiver
} from '../src/guarderia/preload.js';
import { decorateAuthorized } from '../src/guarderia/authorized-people.js';

// Datos ficticios.
const authorized = [
    { id: 11, lugar: 'tutor1', nombre: 'ANA', nombre_completo: 'ANA LÓPEZ GARCÍA', relacion: 'MAMÁ' },
    { id: 12, lugar: 'tutor2', nombre: 'LUIS', nombre_completo: 'LUIS PÉREZ RUIZ', relacion: 'PAPÁ' },
    { id: 13, lugar: 'ayudante1', nombre: 'ROSA', nombre_completo: 'ROSA LÓPEZ', relacion: 'ABUELA' }
].map(decorateAuthorized);

test('la recepción propone a quien más veces trajo al menor en las últimas visitas', () => {
    const visits = [
        { portador_nombre: 'ROSA LÓPEZ', portador_relacion: 'ABUELA' },
        { portador_nombre: 'ana  lópez garcía', portador_relacion: 'MAMÁ' },
        { portador_nombre: 'ANA LÓPEZ GARCÍA', portador_relacion: 'MAMÁ' },
        { portador_nombre: 'ROSA LÓPEZ', portador_relacion: 'ABUELA' },
        { portador_nombre: 'ANA LÓPEZ GARCÍA', portador_relacion: 'MAMÁ' }
    ];
    assert.deepEqual(usualCarrier(visits, authorized),
        { lugar: 'tutor1', nombre: 'ANA LÓPEZ GARCÍA', relacion: 'MAMÁ', veces: 3, de: 5 });
    assert.deepEqual(carrierPreset(usualCarrier(visits, authorized)), { portador_opcion: 'tutor1' });
    // Empate: gana quien vino más recientemente.
    assert.equal(usualCarrier(visits.slice(0, 4), authorized).lugar, 'ayudante1');
    assert.equal(usualCarrier([], authorized), null);
    assert.deepEqual(carrierPreset(null), {});
});

test('si quien suele traerlo no está en la ficha se propone como otra persona, sin gafete', () => {
    const visits = [
        { portador_nombre: 'MARTA VECINA', portador_relacion: 'vecina' },
        { portador_nombre: 'MARTA VECINA', portador_relacion: 'VECINA' },
        { portador_nombre: 'ANA LÓPEZ GARCÍA', portador_relacion: 'MAMÁ' }
    ];
    const usual = usualCarrier(visits, authorized);
    assert.deepEqual(usual, { lugar: null, nombre: 'MARTA VECINA', relacion: 'VECINA', veces: 2, de: 3 });
    assert.deepEqual(carrierPreset(usual),
        { portador_opcion: 'otro', portador_nombre: 'MARTA VECINA', portador_relacion: 'VECINA' });
});

test('las pertenencias de siempre son las de la última semana registrada', () => {
    assert.deepEqual(usualBelongings({ semana: '2026-11-23', articulos: 'cobija,sabana,ropa_cambio', otro: 'PELUCHE' }),
        { semana: '2026-11-23', articulos: ['cobija', 'sabana', 'ropa_cambio'], otro: 'PELUCHE' });
    assert.deepEqual(usualBelongings({ semana: '2026-11-23', articulos: 'cobija', otro: null }).otro, '');
    assert.equal(usualBelongings(null), null);
    assert.equal(usualBelongings({ semana: '2026-11-23', articulos: '', otro: null }), null);
});

test('la entrega propone primero al ayudante que avisó el tutor y luego a quien suele recogerlo', () => {
    const notice = { ayudante_id: 13 };
    assert.deepEqual(pickupCandidates(authorized).map((p) => p.lugar), ['tutor1', 'tutor2']);
    assert.deepEqual(pickupCandidates(authorized, { notice }).map((p) => p.lugar), ['tutor1', 'tutor2', 'ayudante1']);
    assert.deepEqual(usualReceiver([12, 12, 11], authorized, { notice }),
        { lugar: 'ayudante1', nombre: 'ROSA LÓPEZ', motivo: 'aviso' });
    assert.deepEqual(usualReceiver([11, 12, 12, 11, 12], authorized),
        { lugar: 'tutor2', nombre: 'LUIS PÉREZ RUIZ', motivo: 'costumbre', veces: 3, de: 5 });
    // Con una restricción vigente no se propone, aunque haya sido quien más lo recogió.
    const blockedIds = new Set([12]);
    assert.equal(usualReceiver([12, 12, 11], authorized, { blockedIds }).lugar, 'tutor1');
    assert.equal(usualReceiver([12, 12, 11], authorized, { blockedIds, notice: { ayudante_id: 12 } }).lugar, 'tutor1');
    // Un ayudante sin aviso hoy o una persona que ya no está en la ficha no se proponen.
    assert.equal(usualReceiver([13, 13, 99], authorized), null);
    assert.equal(usualReceiver([], authorized), null);
});

test('la persona elegida en la salida se preselecciona sólo si hoy puede recogerlo', () => {
    assert.deepEqual(chosenReceiver('tutor2', authorized), { lugar: 'tutor2', nombre: 'LUIS PÉREZ RUIZ', motivo: 'salida' });
    assert.equal(chosenReceiver('tutor2', authorized, { blockedIds: new Set([12]) }), null);
    assert.equal(chosenReceiver('ayudante1', authorized), null);
    assert.equal(chosenReceiver('ayudante1', authorized, { notice: { ayudante_id: 13 } }).lugar, 'ayudante1');
    assert.equal(chosenReceiver('dif', authorized), null);
    assert.equal(chosenReceiver(['tutor1'], authorized), null);
});
