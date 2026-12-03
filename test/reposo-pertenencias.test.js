import test from 'node:test';
import assert from 'node:assert/strict';
import {
    absenceNoticeInput, cycleUnexcused, meetingInput, meetingRequired, noticeCovering, sickLeaveReasons,
    unexcusedAbsences, validateAbsenceNotice, validateMeeting
} from '../src/guarderia/sick-leave.js';
import {
    belongingsInput, belongingsReason, fridayOf, itemsLabel, lastDueWeek, missingBelongings, mondayOf,
    returnDue, returnInput, validateReturn
} from '../src/guarderia/belongings.js';
import { evaluateReception, receptionForm } from '../src/guarderia/rules.js';
import { validateWithdrawal, withdrawalInput } from '../src/guarderia/withdrawals.js';
import { closingChecklist } from '../src/guarderia/operations.js';
import { belongingsStatus } from '../src/routes/belongings.js';

// Datos ficticios. El 30 de noviembre de 2026 es lunes: la semana va del lunes 30 al viernes 4 de diciembre.
const leave = { id: 7, inicio: '2026-11-30', fin: null };
const authorized = [
    { id: 1, lugar: 'tutor1', tipo: 'tutor', nombre_completo: 'ANA LÓPEZ', relacion: 'MAMÁ' },
    { id: 3, lugar: 'ayudante1', tipo: 'ayudante', nombre_completo: 'ROSA LÓPEZ', relacion: 'ABUELA' }
];

test('el aviso de inasistencia dice quién avisó, por qué medio y qué días posteriores a la salida', () => {
    const data = absenceNoticeInput({
        aviso_persona: 'ayudante1', aviso_medio: 'telefono', aviso_desde: '2026-12-01', aviso_hasta: '2026-12-04',
        aviso_observacion: 'sigue con fiebre'
    });
    assert.equal(data.observacion, 'SIGUE CON FIEBRE');
    const context = { leave, today: '2026-12-01', authorized };
    assert.equal(validateAbsenceNotice(data, context), null);
    assert.match(validateAbsenceNotice(data, { ...context, leave: null }), /no está en reposo/);
    assert.match(validateAbsenceNotice({ ...data, persona: 'tutor2' }, context), /quién|tutor o ayudante/);
    assert.match(validateAbsenceNotice({ ...data, medio: 'paloma' }, context), /medio/);
    assert.match(validateAbsenceNotice({ ...data, desde: '2026-11-30' }, context), /posteriores/);
    assert.match(validateAbsenceNotice(data, { ...context, today: '2026-12-02' }), /ya pasó/);
    assert.match(validateAbsenceNotice({ ...data, hasta: '2026-11-31' }, context), /desde y hasta/);
    assert.match(validateAbsenceNotice({ ...data, desde: '2026-12-03', hasta: '2026-12-02' }, { ...context, today: '2026-12-02' }), /anterior/);
    assert.match(validateAbsenceNotice({ ...data, hasta: '2026-12-31' }, context), /30 días/);
    assert.equal(validateAbsenceNotice({ ...data, hasta: '2026-12-30' }, context), null);
});

test('las faltas sin aviso son días hábiles sin aviso ni intento de recepción, y hoy cuenta después de las 09:00', () => {
    // Lunes 7 de diciembre a las 08:30: del martes 1 al viernes 4 (el fin de semana no cuenta).
    const base = { leave, today: '2026-12-07', time: '08:30:00' };
    assert.deepEqual(unexcusedAbsences(base), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    assert.deepEqual(unexcusedAbsences({ ...base, time: '09:30:00' }).at(-1), '2026-12-07');
    const notices = [{ desde: '2026-12-01', hasta: '2026-12-02' }];
    assert.deepEqual(unexcusedAbsences({ ...base, notices }), ['2026-12-03', '2026-12-04']);
    // La familia lo llevó el jueves (recepción rechazada sin justificante): ese día no es falta.
    assert.deepEqual(unexcusedAbsences({ ...base, notices, attempts: ['2026-12-03'] }), ['2026-12-04']);
    // Un reposo cerrado termina el día en que regresó (exclusivo).
    assert.deepEqual(unexcusedAbsences({ ...base, leave: { ...leave, fin: '2026-12-02' } }), ['2026-12-01']);
    assert.deepEqual(noticeCovering(notices, '2026-12-02'), notices[0]);
    assert.equal(noticeCovering(notices, '2026-12-03'), null);
});

test('las faltas del ciclo sólo cuentan días desde el 1 de agosto y la cita se pide a la tercera', () => {
    const july = { id: 1, inicio: '2026-07-30', fin: '2026-08-05' };
    const december = { id: 2, inicio: '2026-11-30', fin: null };
    const noticesByLeave = new Map([['2', [{ desde: '2026-12-01', hasta: '2026-12-02' }]]]);
    const days = cycleUnexcused({ leaves: [july, december], noticesByLeave, today: '2026-12-07', time: '08:30:00' });
    // El viernes 31 de julio es del ciclo anterior; cuentan el 3 y 4 de agosto y el 3 y 4 de diciembre.
    assert.deepEqual(days, ['2026-08-03', '2026-08-04', '2026-12-03', '2026-12-04']);
    assert.equal(meetingRequired(2, 0), false);
    assert.equal(meetingRequired(3, 0), true);
    assert.equal(meetingRequired(3, 3), false);
    assert.equal(meetingRequired(4, 3), true);
});

test('el regreso tras salir enfermo pide el justificante y, con tres faltas sin aviso, la cita', () => {
    assert.match(sickLeaveReasons({ leave })[0], /30 de noviembre de 2026.*justificante médico o el alta/);
    assert.deepEqual(sickLeaveReasons({ leave, certificate: true }), []);
    assert.match(sickLeaveReasons({ leave, certificate: true, meeting: { faltas: 3 } })[0], /3 faltas sin aviso/);
    const meeting = meetingInput({ cita_fecha: '2026-12-03', cita_con_quien: 'ana lópez', cita_acuerdo: 'avisará por teléfono' });
    assert.equal(meeting.con_quien, 'ANA LÓPEZ');
    assert.equal(validateMeeting(meeting, '2026-12-03'), null);
    assert.match(validateMeeting(meeting, '2026-12-02'), /fecha/);
    assert.match(validateMeeting({ ...meeting, con_quien: '' }, '2026-12-03'), /con quién/);
    assert.match(validateMeeting({ ...meeting, acuerdo: '' }, '2026-12-03'), /acuerdo/);
});

test('las pertenencias de la semana son cobija, sábana y ropa de cambio', () => {
    const input = belongingsInput({ pertenencias: ['cobija', 'sabana', 'juguete', 'cobija'], pertenencias_otro: 'peluche' });
    assert.deepEqual(input, { articulos: ['cobija', 'sabana'], otro: 'PELUCHE' });
    assert.deepEqual(belongingsInput({ pertenencias: 'ropa_cambio' }).articulos, ['ropa_cambio']);
    assert.deepEqual(missingBelongings(input), ['Ropa de cambio']);
    assert.equal(belongingsReason([]), null);
    assert.match(belongingsReason(missingBelongings(belongingsInput())), /Cobija, Sábana, Ropa de cambio/);
    assert.equal(itemsLabel('cobija,sabana', 'PELUCHE'), 'Cobija, Sábana, PELUCHE');
});

test('la semana empieza el lunes y la devolución toca desde el viernes', () => {
    assert.equal(mondayOf('2026-12-03'), '2026-11-30');
    assert.equal(mondayOf('2026-12-06'), '2026-11-30');
    assert.equal(mondayOf('2026-11-30'), '2026-11-30');
    assert.equal(fridayOf('2026-12-01'), '2026-12-04');
    assert.equal(lastDueWeek('2026-12-04'), '2026-11-30');
    assert.equal(returnDue('2026-11-30', '2026-12-03'), false);
    assert.equal(returnDue('2026-11-30', '2026-12-04'), true);
    assert.equal(returnDue('2026-11-30', '2026-12-08'), true);
    assert.equal(returnDue('2026-12-07', '2026-12-08'), false);
    const pending = [{ semana: '2026-11-30' }];
    const data = returnInput({ devuelto_persona: 'ayudante1', devolucion_observacion: 'sábana manchada' });
    assert.equal(data.observacion, 'SÁBANA MANCHADA');
    assert.equal(validateReturn(data, { authorized, pending }), null);
    assert.match(validateReturn(data, { authorized, pending: [] }), /no tiene pertenencias/);
    assert.match(validateReturn({ ...data, persona: 'tutor2' }, { authorized, pending }), /recibió/);
    assert.equal(belongingsStatus(null, '2026-12-03'), 'sin-registro');
    assert.equal(belongingsStatus({ semana: '2026-11-30' }, '2026-12-03'), 'recibidas');
    assert.equal(belongingsStatus({ semana: '2026-11-30' }, '2026-12-04'), 'por-devolver');
    assert.equal(belongingsStatus({ semana: '2026-11-30', devuelto_at: '2026-12-04 15:00' }, '2026-12-04'), 'devueltas');
});

test('la recepción se rechaza sin pertenencias el primer día de la semana o sin justificante tras enfermedad', () => {
    const all = { pertenencias: ['cobija', 'sabana', 'ropa_cambio'] };
    const form = receptionForm({ portador_nombre: 'Ana', portador_relacion: 'Mamá', ...all });
    const base = { birthDate: '2024-06-01', operationDate: '2026-12-01', operationTime: '08:30:00', form };
    const belongings = (datos, required = true) => ({ required, missing: missingBelongings(datos.pertenencias) });
    assert.equal(evaluateReception({ ...base, belongings: belongings(form) }).accepted, true);
    const bare = receptionForm({ portador_nombre: 'Ana', portador_relacion: 'Mamá' });
    const rejected = evaluateReception({ ...base, form: bare, belongings: belongings(bare) });
    assert.equal(rejected.accepted, false);
    assert.match(rejected.reasons[0], /Faltan las pertenencias de la semana/);
    // Si ya las trajo esta semana, no se piden otra vez.
    assert.equal(evaluateReception({ ...base, form: bare, belongings: belongings(bare, false) }).accepted, true);
    assert.equal(evaluateReception({ ...base, sickLeave: { leave } }).accepted, false);
    assert.equal(evaluateReception({ ...base, sickLeave: { leave, certificate: true } }).accepted, true);
    assert.match(evaluateReception({ ...base, sickLeave: { meeting: { faltas: 3 } } }).reasons[0], /cita con la familia/);
    assert.equal(receptionForm({ justificante_presentado: 'on' }).justificante_presentado, true);
});

test('la baja exige marcar la devolución de las pertenencias que quedaban', () => {
    const tutors = authorized.filter((person) => person.tipo === 'tutor');
    const data = withdrawalInput({ motivo_baja: 'preescolar', acuse_persona: 'tutor1', acuse_baja: 'on' });
    assert.equal(validateWithdrawal(data, { type: 'baja', tutors, pendingBelongings: 0 }), null);
    assert.match(validateWithdrawal(data, { type: 'baja', tutors, pendingBelongings: 1 }), /pertenencias/);
    const returned = withdrawalInput({ motivo_baja: 'preescolar', acuse_persona: 'tutor1', acuse_baja: 'on', pertenencias_devueltas: 'on' });
    assert.equal(validateWithdrawal(returned, { type: 'baja', tutors, pendingBelongings: 2 }), null);
});

test('el cierre del día avisa las pertenencias por devolver sin bloquear', () => {
    const empty = {
        porEntregar: [], incidentes: [], medicamentoSinDevolver: [], dosisNoAdministradas: [], recogidasTardias: []
    };
    const check = closingChecklist({ ...empty, pertenenciasPorDevolver: [{ menor_id: 1 }] }).find((item) => item.key === 'pertenencias');
    assert.deepEqual([check.ok, check.bloquea, check.pendientes], [false, false, 1]);
});
