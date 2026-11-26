import test from 'node:test';
import assert from 'node:assert/strict';
import {
    addMonths, ageExit, cycleEndFor, cycleLabel, cycleStartFor, fourthBirthday, formatDate, isWithinAgeLimit
} from '../src/guarderia/cycle.js';
import { evaluateReception, receptionForm, withdrawalReason } from '../src/guarderia/rules.js';
import {
    reentryInput, responsibleNotice, validateReentry, validateWithdrawal, withdrawalInput
} from '../src/guarderia/withdrawals.js';
import {
    childDraftFromRequest, earliestReservationDate, nextCandidate, offerDeadline, queuePositions,
    requestEligibility, validateBirth, validateWaitlistRequest, waitlistInput
} from '../src/guarderia/waitlist.js';
import {
    dueWeeks, feeSummary, mondayOf, validateExtension, validatePayment
} from '../src/guarderia/fees.js';

// HU 33 · ciclo de agosto a julio y permanencia por edad.
test('el ciclo va del 1 de agosto al 31 de julio y se nombra con sus dos años', () => {
    assert.equal(cycleStartFor('2026-11-26'), '2026-08-01');
    assert.equal(cycleEndFor('2026-11-26'), '2027-07-31');
    assert.equal(cycleStartFor('2027-07-31'), '2026-08-01');
    assert.equal(cycleStartFor('2027-08-01'), '2027-08-01');
    assert.equal(cycleLabel('2027-03-10'), '2026-2027');
    assert.equal(fourthBirthday('2023-04-10'), '2027-04-10');
    assert.equal(formatDate('2027-07-31'), '31 de julio de 2027');
});

test('quien cumple cuatro años dentro del ciclo se recibe hasta el 31 de julio y egresa el 1 de agosto', () => {
    assert.equal(isWithinAgeLimit('2023-04-10', '2027-04-10'), true);
    assert.equal(isWithinAgeLimit('2023-04-10', '2027-07-31'), true);
    assert.equal(isWithinAgeLimit('2023-04-10', '2027-08-01'), false);
    // Cumplió cuatro el 31 de julio: ese mismo día cierra su ciclo.
    assert.equal(isWithinAgeLimit('2022-07-31', '2026-07-31'), true);
    assert.equal(isWithinAgeLimit('2022-07-31', '2026-08-01'), false);
    assert.deepEqual(ageExit('2023-04-10', '2026-11-26'), {
        status: 'cumple_en_ciclo', fourthBirthday: '2027-04-10', lastDay: '2027-07-31', exitDate: '2027-08-01', cycle: '2026-2027'
    });
    assert.equal(ageExit('2023-04-10', '2027-05-01').status, 'permanencia');
    assert.equal(ageExit('2023-04-10', '2027-08-15').status, 'egreso_pendiente');
    assert.equal(ageExit('2024-06-01', '2026-11-26'), null);
});

test('la recepción rechaza a un menor dado de baja o egresado con el motivo', () => {
    const form = receptionForm({ portador_nombre: 'Ana', portador_relacion: 'Tía' });
    const base = { birthDate: '2024-06-01', operationDate: '2026-11-26', operationTime: '08:30:00', form };
    assert.equal(evaluateReception(base).accepted, true);
    const withdrawn = evaluateReception({ ...base, withdrawal: { tipo: 'baja', fecha_baja: '2026-11-20' } });
    assert.equal(withdrawn.accepted, false);
    assert.match(withdrawn.reasons[0], /dado de baja desde el 2026-11-20/);
    assert.match(withdrawalReason({ tipo: 'egreso_edad', fecha_baja: '2027-08-01' }), /egresó por edad/);
});

// HU 29 y HU 30 · baja con acuse y reingreso con constancia.
test('la baja exige motivo, un tutor sin restricción, el acuse y que el menor no esté presente', () => {
    const tutors = [
        { id: 1, lugar: 'tutor1', tipo: 'tutor', nombre_completo: 'ANA LÓPEZ' },
        { id: 2, lugar: 'tutor2', tipo: 'tutor', nombre_completo: 'LUIS PÉREZ' }
    ];
    const data = withdrawalInput({ motivo_baja: 'preescolar', acuse_persona: 'tutor1', acuse_baja: 'on' });
    assert.equal(validateWithdrawal(data, { type: 'baja', tutors }), null);
    assert.match(validateWithdrawal(data, { type: 'baja', tutors, present: true }), /entrega de hoy/);
    assert.match(validateWithdrawal({ ...data, motivo: '' }, { type: 'baja', tutors }), /motivo/);
    assert.match(validateWithdrawal({ ...data, motivo: 'otro' }, { type: 'baja', tutors }), /Describe/);
    assert.match(validateWithdrawal({ ...data, acuse_aceptado: false }, { type: 'baja', tutors }), /acuse/);
    assert.match(validateWithdrawal({ ...data, acuse_persona: 'ayudante1' }, { type: 'baja', tutors }), /tutor/);
    assert.match(validateWithdrawal(data, { type: 'baja', tutors, blockedIds: new Set([1]) }), /restricción vigente/);
    assert.match(validateWithdrawal(data, { type: 'baja', tutors: [] }), /Registra a un tutor/);
    // El egreso por edad sólo procede si cumple cuatro en este ciclo o antes.
    assert.match(validateWithdrawal(data, { type: 'egreso_edad', tutors, exit: null }), /cuatro años/);
    assert.equal(validateWithdrawal(data, { type: 'egreso_edad', tutors, exit: { status: 'permanencia' } }), null);
});

test('el aviso al responsable no revela el motivo y el reingreso pide grupo y motivo', () => {
    const child = { nombre: 'JUAN', apellidos: 'PÉREZ' };
    assert.equal(responsibleNotice('baja', child, 'MARIPOSAS', '2026-11-26'), 'JUAN PÉREZ ya no asistirá a MARIPOSAS: causó baja el 2026-11-26.');
    assert.match(responsibleNotice('reingreso', child, 'MARIPOSAS', '2026-12-01'), /se reincorpora/);
    assert.match(validateReentry(reentryInput({ observacion_reingreso: 'vuelve' })), /grupo/);
    assert.match(validateReentry(reentryInput({ grupo_id: '3' })), /motivo/);
    assert.equal(validateReentry(reentryInput({ grupo_id: '3', observacion_reingreso: 'La familia regresó' })), null);
});

// HU 31 · preinscripción y lista de espera.
const groups = [{ id: 1, banda_edad: 'BEBES', nombre: 'BEBÉS' }, { id: 2, banda_edad: 'UNO_DOS', nombre: 'UNO' }];

test('la reserva se admite desde cuatro meses antes del nacimiento previsto y en el grupo de su edad', () => {
    const today = '2026-11-26';
    const unborn = waitlistInput({
        nacido: 'no', fecha_nacimiento: '2027-03-20', contacto_nombre: 'Ana', contacto_apellido_paterno: 'López',
        contacto_relacion: 'MAMÁ', contacto_telefono: '477 123 4567', grupo_id: '1', turno: 'matutino'
    });
    assert.equal(unborn.contacto_telefono, '4771234567');
    assert.equal(earliestReservationDate('2027-03-20'), '2026-11-20');
    assert.equal(validateWaitlistRequest(unborn, today, groups), null);
    assert.match(validateWaitlistRequest({ ...unborn, fecha_nacimiento: '2027-04-10' }, today, groups), /cuatro meses.*2026-12-10/);
    assert.match(validateWaitlistRequest({ ...unborn, grupo_id: 2 }, today, groups), /le corresponde un grupo del rango "De 30 días/);
    assert.match(validateWaitlistRequest({ ...unborn, turno: 'vespertino' }, today, groups), /turno/);
    assert.match(validateWaitlistRequest({ ...unborn, contacto_telefono: '12345' }, today, groups), /10 dígitos/);
    assert.match(validateWaitlistRequest({ ...unborn, fecha_nacimiento: '2026-11-01' }, today, groups), /Ya nació/);
    const born = { ...unborn, nacido: true, fecha_nacimiento: '2025-09-01', menor_nombre: 'LUZ', menor_apellido_paterno: 'LÓPEZ', grupo_id: 2 };
    assert.equal(validateWaitlistRequest(born, today, groups), null);
    assert.match(validateWaitlistRequest({ ...born, menor_nombre: '' }, today, groups), /nombre/);
    assert.match(validateWaitlistRequest({ ...born, fecha_nacimiento: '2022-09-01' }, today, groups), /cuatro años/);
    assert.equal(addMonths('2027-03-31', -1), '2027-02-28');
});

test('la vacante se ofrece al primero de la fila que puede ocuparla hoy; los demás conservan su lugar', () => {
    const today = '2026-11-26';
    const group = groups[0];
    const requests = [
        { id: 4, grupo_id: 1, estado: 'en_espera', nacido: 0, fecha_nacimiento: '2027-01-10', solicitada_at: '2026-09-01 10:00:00' },
        { id: 5, grupo_id: 1, estado: 'en_espera', nacido: 1, fecha_nacimiento: '2026-11-10', solicitada_at: '2026-09-02 10:00:00' },
        { id: 6, grupo_id: 1, estado: 'en_espera', nacido: 1, fecha_nacimiento: '2026-06-10', solicitada_at: '2026-09-03 10:00:00' },
        { id: 7, grupo_id: 1, estado: 'en_espera', nacido: 1, fecha_nacimiento: '2026-05-10', solicitada_at: '2026-09-04 10:00:00' },
        { id: 8, grupo_id: 2, estado: 'en_espera', nacido: 1, fecha_nacimiento: '2025-05-10', solicitada_at: '2026-08-01 10:00:00' }
    ];
    assert.equal(requestEligibility(requests[0], group, today), 'Nacimiento sin confirmar');
    assert.equal(requestEligibility(requests[1], group, today), 'Cumple 30 días el 2026-12-10');
    assert.equal(requestEligibility(requests[2], group, today), null);
    assert.equal(nextCandidate(requests, group, today).id, 6);
    assert.equal(nextCandidate(requests, group, '2026-12-10').id, 5);
    assert.equal(nextCandidate(requests.filter((item) => item.id !== 6 && item.id !== 7 && item.id !== 5), group, today), null);
    const positions = queuePositions([...requests, { id: 9, grupo_id: 1, estado: 'rechazada', solicitada_at: '2026-08-01' }]);
    assert.equal(positions.get('4'), 1);
    assert.equal(positions.get('7'), 4);
    assert.equal(positions.get('8'), 1);
    assert.equal(positions.has('9'), false);
    assert.equal(offerDeadline(today), '2026-11-29');
});

test('al nacer se confirma la fecha real y la ficha se precarga con la solicitud', () => {
    assert.match(validateBirth({ fecha_nacimiento: '2026-12-01', menor_nombre: 'A', menor_apellido_paterno: 'B' }, '2026-11-26'), /futura/);
    assert.equal(validateBirth({ fecha_nacimiento: '2026-11-20', menor_nombre: 'A', menor_apellido_paterno: 'B' }, '2026-11-26'), null);
    const draft = childDraftFromRequest({
        menor_nombre: 'LUZ', menor_apellido_paterno: 'LÓPEZ', fecha_nacimiento: '2026-09-01',
        contacto_nombre: 'ANA', contacto_apellido_paterno: 'LÓPEZ', contacto_telefono: '4771234567', contacto_relacion: 'MAMÁ'
    });
    assert.equal(draft.tutor1_nombre, 'ANA');
    assert.equal(draft.tutor1_relacion, 'MAMÁ');
    assert.equal(draft.fecha_nacimiento, '2026-09-01');
});

// HU 32 · cuotas semanales.
test('se cobra cada semana con inscripción activa algún día hábil, hasta la semana en curso', () => {
    assert.equal(mondayOf('2026-11-26'), '2026-11-23');
    assert.equal(mondayOf('2026-11-29'), '2026-11-23');
    assert.deepEqual(dueWeeks([{ inicio: '2026-11-04', fin: null }], '2026-11-26'), ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']);
    // Una inscripción que empieza en sábado se cobra desde la semana siguiente; un traslado no duplica semanas.
    assert.deepEqual(dueWeeks([{ inicio: '2026-11-14', fin: '2026-11-18' }, { inicio: '2026-11-18', fin: null }], '2026-11-26'),
        ['2026-11-16', '2026-11-23']);
    // Durante la baja no se cobra.
    assert.deepEqual(dueWeeks([{ inicio: '2026-10-05', fin: '2026-10-07' }, { inicio: '2026-11-23', fin: null }], '2026-11-26'),
        ['2026-10-05', '2026-11-23']);
});

test('el resumen muestra semanas cubiertas, pagado, saldo, fecha y la prórroga vigente', () => {
    const periods = [{ inicio: '2026-11-02', fin: null }];
    const today = '2026-11-26';
    const owing = feeSummary({ periods, paid: 750, lastPayment: '2026-11-10', today });
    assert.equal(owing.semanas, 4);
    assert.equal(owing.adeudoTotal, 2000);
    assert.equal(owing.saldo, 1250);
    assert.equal(owing.semanasCubiertas, 1);
    assert.equal(owing.semanasAdeudadas, 3);
    assert.equal(owing.cubiertoHasta, '2026-11-06');
    assert.equal(owing.estado, 'adeudo');
    assert.equal(feeSummary({ periods, paid: 750, extension: { plazo: '2026-12-05' }, today }).estado, 'prorroga');
    const expired = feeSummary({ periods, paid: 750, extension: { plazo: '2026-11-20' }, today });
    assert.equal(expired.estado, 'adeudo');
    assert.equal(expired.prorrogaVencida, true);
    const ahead = feeSummary({ periods, paid: 3000, today });
    assert.equal(ahead.estado, 'al_corriente');
    assert.equal(ahead.saldo, -1000);
    assert.equal(ahead.cubiertoHasta, '2026-12-11');
});

test('un pago es positivo y no futuro; la prórroga necesita adeudo, plazo y motivo', () => {
    assert.equal(validatePayment({ importe: '500', fecha_pago: '2026-11-26' }, '2026-11-26'), null);
    assert.equal(validatePayment({ importe: '250.50', fecha_pago: '2026-11-20' }, '2026-11-26'), null);
    assert.match(validatePayment({ importe: '0', fecha_pago: '2026-11-26' }, '2026-11-26'), /importe/);
    assert.match(validatePayment({ importe: '12.345', fecha_pago: '2026-11-26' }, '2026-11-26'), /importe/);
    assert.match(validatePayment({ importe: '500', fecha_pago: '2026-11-27' }, '2026-11-26'), /futura/);
    const owing = { saldo: 1000, prorroga: null };
    assert.equal(validateExtension({ plazo: '2026-12-10', motivo: 'PAGA EN DOS PARTES' }, '2026-11-26', owing), null);
    assert.match(validateExtension({ plazo: '2026-12-10', motivo: 'X' }, '2026-11-26', { saldo: 0 }), /al corriente/);
    assert.match(validateExtension({ plazo: '2026-12-10', motivo: 'X' }, '2026-11-26', { saldo: 500, prorroga: { plazo: '2026-12-01' } }), /vigente/);
    assert.match(validateExtension({ plazo: '2026-11-26', motivo: 'X' }, '2026-11-26', owing), /posterior/);
    assert.match(validateExtension({ plazo: '2027-03-01', motivo: 'X' }, '2026-11-26', owing), /90 días/);
    assert.match(validateExtension({ plazo: '2026-12-10', motivo: '' }, '2026-11-26', owing), /motivo/);
});
