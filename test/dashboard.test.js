import test from 'node:test';
import assert from 'node:assert/strict';
import { occupancyCells, summarizeAgeExits, summarizeFees } from '../src/guarderia/dashboard.js';

test('la ocupación de una sala se dibuja con una casilla por lugar', () => {
    assert.deepEqual(occupancyCells({ cupo: 5, inscritos: 2, apartados: 1 }), ['inscrito', 'inscrito', 'apartado', 'libre', 'libre']);
    // Nunca hay más casillas que lugares, aunque los datos excedan el cupo.
    assert.deepEqual(occupancyCells({ cupo: 3, inscritos: 2, apartados: 4 }), ['inscrito', 'inscrito', 'apartado']);
    assert.deepEqual(occupancyCells({ cupo: 2, inscritos: 5, apartados: 0 }), ['inscrito', 'inscrito']);
    assert.deepEqual(occupancyCells({ cupo: 0, inscritos: 0, apartados: 0 }), []);
});

test('el tablero cuenta familias con adeudo, con prórroga y el saldo por cobrar', () => {
    const summaries = new Map([
        ['1', { estado: 'adeudo', saldo: 1000 }],
        ['2', { estado: 'al_corriente', saldo: -500 }],
        ['3', { estado: 'prorroga', saldo: 1500 }],
        ['4', { estado: 'adeudo', saldo: 500 }]
    ]);
    assert.deepEqual(summarizeFees(summaries), { adeudo: 2, prorroga: 1, porCobrar: 3000 });
});

test('los egresos por edad se agrupan por su estado en el ciclo', () => {
    const today = '2026-11-27';
    const children = [
        { fecha_nacimiento: '2023-03-10' }, // cumple 4 el 10 mar 2027: dentro del ciclo
        { fecha_nacimiento: '2022-09-01' }, // cumplió 4 el 1 sep 2026: permanencia hasta el 31 jul
        { fecha_nacimiento: '2022-05-01' }, // cumplió 4 en el ciclo anterior: egreso pendiente
        { fecha_nacimiento: '2025-01-15' } // todavía no le toca
    ];
    assert.deepEqual(summarizeAgeExits(children, today), { cumple_en_ciclo: 1, permanencia: 1, egreso_pendiente: 1 });
});
