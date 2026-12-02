import test from 'node:test';
import assert from 'node:assert/strict';
import { daysBetween, scheduleNotice, scheduleStatus, validateSchedule } from '../src/guarderia/withdrawals.js';
import { withdrawalReason } from '../src/guarderia/rules.js';

const today = '2026-12-02';

test('la baja programada es para una fecha futura, con motivo y hasta 90 días de aviso', () => {
    const data = { fecha_efectiva: '2026-12-17', motivo: 'expulsion', detalle: '' };
    assert.equal(validateSchedule(data, today), null);
    assert.match(validateSchedule({ ...data, fecha_efectiva: today }, today), /fecha futura/);
    assert.match(validateSchedule({ ...data, fecha_efectiva: '2027-03-15' }, today), /máximo de 90 días/);
    assert.match(validateSchedule({ ...data, fecha_efectiva: '' }, today), /Indica la fecha/);
    assert.match(validateSchedule({ ...data, motivo: '' }, today), /motivo/);
    assert.match(validateSchedule({ ...data, motivo: 'otro' }, today), /Describe el motivo/);
    assert.equal(validateSchedule({ ...data, motivo: 'otro', detalle: 'CAMBIO DE TURNO LABORAL' }, today), null);
});

test('la baja programada cuenta los días que faltan y vence en su fecha', () => {
    assert.equal(daysBetween('2026-12-02', '2026-12-17'), 15);
    assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
    assert.deepEqual(scheduleStatus({ fecha_efectiva: '2026-12-17' }, today), { diasRestantes: 15, vencida: false });
    assert.deepEqual(scheduleStatus({ fecha_efectiva: today }, today), { diasRestantes: 0, vencida: true });
    assert.deepEqual(scheduleStatus({ fecha_efectiva: '2026-11-30' }, today), { diasRestantes: 0, vencida: true });
    assert.equal(scheduleStatus(null, today), null);
});

test('el aviso al responsable no incluye el motivo y la recepción explica la baja vencida', () => {
    const notice = scheduleNotice({ nombre: 'LEO', apellidos: 'GIL' }, 'MATERNAL 2', '2026-12-17');
    assert.equal(notice, 'LEO GIL dejará de asistir a MATERNAL 2 a partir del 2026-12-17: baja programada.');
    assert.doesNotMatch(notice, /expuls/i);
    assert.match(withdrawalReason({ tipo: 'baja', programada: true, fecha_baja: '2026-12-17' }), /baja programada que tuvo efecto el 2026-12-17/);
});
