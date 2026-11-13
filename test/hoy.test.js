import test from 'node:test';
import assert from 'node:assert/strict';
import { sortByTodayStatus, todayStatus } from '../src/guarderia/today.js';

test('el estado de hoy distingue recibido, rechazado, por recibir y sin grupo', () => {
    assert.equal(todayStatus({ grupo_nombre: 'A', hora_recibido: '08:20', rechazos_hoy: 2 }), 'recibido');
    assert.equal(todayStatus({ grupo_nombre: 'A', hora_recibido: null, rechazos_hoy: 1 }), 'rechazado');
    assert.equal(todayStatus({ grupo_nombre: 'A', hora_recibido: null, rechazos_hoy: 0 }), 'pendiente');
    assert.equal(todayStatus({ grupo_nombre: null, hora_recibido: null, rechazos_hoy: 0 }), 'sin_grupo');
});

test('un menor entregado deja de estar recibido y va después de los presentes', () => {
    assert.equal(todayStatus({ grupo_nombre: 'A', hora_recibido: '08:20', rechazos_hoy: 0, hora_entregado: '15:30' }), 'entregado');
    const sorted = sortByTodayStatus([
        { nombre: 'ANA', apellidos: 'A', estadoHoy: 'entregado' },
        { nombre: 'BETO', apellidos: 'B', estadoHoy: 'recibido' },
        { nombre: 'CARLA', apellidos: 'C', estadoHoy: 'sin_grupo' }
    ]);
    assert.deepEqual(sorted.map((child) => child.nombre), ['BETO', 'ANA', 'CARLA']);
});

test('la lista de recepción muestra primero lo que falta atender y luego por nombre', () => {
    const sorted = sortByTodayStatus([
        { nombre: 'ZOE', apellidos: 'A', estadoHoy: 'recibido' },
        { nombre: 'ANA', apellidos: 'B', estadoHoy: 'sin_grupo' },
        { nombre: 'LUIS', apellidos: 'C', estadoHoy: 'pendiente' },
        { nombre: 'ÁNGEL', apellidos: 'D', estadoHoy: 'pendiente' },
        { nombre: 'EVA', apellidos: 'E', estadoHoy: 'rechazado' }
    ]);
    assert.deepEqual(sorted.map((child) => child.nombre), ['ÁNGEL', 'LUIS', 'EVA', 'ZOE', 'ANA']);
});
