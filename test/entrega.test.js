import assert from 'node:assert/strict';
import test from 'node:test';
import {
    LATE_OPPORTUNITIES_PER_YEAR, blockedPersonIds, buildDaySummary, classifyLatePickup, deliveryInput,
    evaluateDelivery, lateInput, pickupWindow, restrictionInput, restrictionStatus, validateLatePickup,
    validateNotice, validateRestriction
} from '../src/guarderia/delivery.js';

const tutor = { id: 1, lugar: 'tutor1', tipo: 'tutor', nombre_completo: 'ANA LÓPEZ', relacion: 'MAMÁ', tiene_identificacion: 1 };
const father = { id: 2, lugar: 'tutor2', tipo: 'tutor', nombre_completo: 'LUIS PÉREZ', relacion: 'PAPÁ', tiene_identificacion: 0 };
const grandma = { id: 3, lugar: 'ayudante1', tipo: 'ayudante', nombre_completo: 'ROSA DÍAZ', relacion: 'ABUELA' };
const uncle = { id: 4, lugar: 'ayudante2', tipo: 'ayudante', nombre_completo: 'JUAN SOTO', relacion: 'TÍO' };
const authorized = [tutor, father, grandma, uncle];

function complete(overrides = {}) {
    return deliveryInput({
        receptor: 'tutor1', identidad_verificada: 'on', acuse_recibido: 'on',
        avisos_comunicados: ['alimentacion', 'incidentes'], ...overrides
    });
}

function decide({ data = complete(), ...context } = {}) {
    return evaluateDelivery({
        data, authorized, blockedIds: new Set(), notice: null, window: 'ordinaria',
        lateRecord: null, summaryKeys: ['alimentacion', 'incidentes'], medication: null, ...context
    }).reasons;
}

test('la salida es anticipada antes de las 15:00, ordinaria hasta las 16:00 y tardía después', () => {
    assert.equal(pickupWindow('14:59:59'), 'anticipada');
    assert.equal(pickupWindow('15:00:00'), 'ordinaria');
    assert.equal(pickupWindow('16:00:00'), 'ordinaria');
    assert.equal(pickupWindow('16:00:01'), 'tardia');
    assert.equal(pickupWindow('10:00:00', { lateRecorded: true }), 'tardia', 'Una recogida tardía de prueba cuenta como tardía');
});

test('HU 23: sólo se entrega a una persona autorizada con su identificación revisada', () => {
    assert.deepEqual(decide(), []);
    assert.match(decide({ data: complete({ receptor: 'madre' }) }).join(' '), /personas autorizadas/);
    assert.match(decide({ data: complete({ receptor: 'ayudante3' }) }).join(' '), /personas autorizadas/);
    assert.match(decide({ data: complete({ identidad_verificada: undefined }) }).join(' '), /identificación oficial/);
});

test('HU 23: un ayudante sólo recoge con el aviso del tutor de hoy, y sólo el ayudante avisado', () => {
    assert.match(decide({ data: complete({ receptor: 'ayudante1' }) }).join(' '), /tutor avisó hoy/);
    const notice = { id: 9, ayudante_id: 4, ayudante_nombre: 'JUAN SOTO' };
    assert.match(decide({ data: complete({ receptor: 'ayudante1' }), notice }).join(' '), /lo recoge JUAN SOTO; a nadie más/);
    assert.deepEqual(decide({ data: complete({ receptor: 'ayudante2' }), notice }), []);
    assert.deepEqual(decide({ data: complete({ receptor: 'tutor2' }) }), [], 'Un tutor no necesita aviso');
});

test('HU 23: el aviso exige un ayudante, un tutor sin restricción, el medio y la hora', () => {
    const body = { ayudante: 'ayudante1', tutor: 'tutor1', medio: 'llamada', hora: '13:40' };
    assert.equal(validateNotice(body, authorized).helper.id, 3);
    assert.match(validateNotice({ ...body, ayudante: 'tutor2' }, authorized).error, /ayudante/);
    assert.match(validateNotice({ ...body, tutor: 'ayudante2' }, authorized).error, /tutor/);
    assert.match(validateNotice({ ...body, medio: 'correo' }, authorized).error, /cómo avisó/);
    assert.match(validateNotice({ ...body, hora: '25:00' }, authorized).error, /hora/);
    assert.match(validateNotice(body, authorized, new Set([1])).error, /restricción vigente/);
});

test('HU 24: una restricción vigente bloquea a esa persona; programada, vencida o revocada no', () => {
    const today = '2026-11-18';
    const base = { autorizado_id: 2, fecha_inicio: '2026-11-01', fecha_fin: null, revocada_at: null };
    assert.equal(restrictionStatus(base, today), 'vigente');
    assert.equal(restrictionStatus({ ...base, fecha_inicio: '2026-11-20' }, today), 'programada');
    assert.equal(restrictionStatus({ ...base, fecha_fin: '2026-11-17' }, today), 'vencida');
    assert.equal(restrictionStatus({ ...base, revocada_at: '2026-11-10 09:00' }, today), 'revocada');
    const blocked = blockedPersonIds([{ ...base, estado: 'vigente' }, { autorizado_id: 3, estado: 'revocada' }]);
    assert.deepEqual([...blocked], [2]);
    assert.match(decide({ data: complete({ receptor: 'tutor2' }), blockedIds: blocked }).join(' '), /LUIS PÉREZ tiene una restricción vigente/);
});

test('HU 24: la restricción exige persona registrada, motivo, documento, periodo válido y archivo', () => {
    const today = '2026-11-18';
    const data = restrictionInput({
        autorizado_id: '2', motivo: 'Orden de un juez', documento: 'Orden judicial exp. 123/2026',
        fecha_inicio: today, fecha_fin: ''
    });
    const options = { hasDocument: true, personIds: [1, 2] };
    assert.equal(data.motivo, 'ORDEN DE UN JUEZ');
    assert.equal(validateRestriction(data, today, options), null);
    assert.match(validateRestriction({ ...data, autorizado_id: '7' }, today, options), /persona autorizada/);
    assert.match(validateRestriction({ ...data, motivo: '' }, today, options), /motivo/);
    assert.match(validateRestriction({ ...data, documento: '' }, today, options), /documento/);
    assert.match(validateRestriction({ ...data, fecha_fin: '2026-11-10' }, today, options), /anterior al inicio/);
    assert.match(validateRestriction(data, today, { ...options, hasDocument: false }), /Adjunta/);
});

test('HU 25: el resumen reúne enfermería, incidentes, actividades, alimentación, dosis y materiales', () => {
    const summary = buildDaySummary({
        attentions: [{ hora: '11:05', motivo: 'GOLPE EN LA RODILLA', atencion: 'COMPRESA FRÍA', decision: 'familia_recoge' }],
        journal: [
            { hora: '10:00', tipo: 'actividad', descripcion: 'PINTURA CON DEDOS' },
            { hora: '10:50', tipo: 'incidente', descripcion: 'SE CAYÓ EN EL PATIO', accion_tomada: 'SE LIMPIÓ' }
        ],
        feeding: [{ hora: '12:30', tipo: 'comida', alimento: 'SOPA', consumo: 'todo', pidio_mas: 1 }],
        doses: [{ hora_administracion: '14:00', medicamento_nombre: 'JARABE', medicamento_dosis: '5 ML',
            horario_programado: '14:00', administrado: 1, observacion: 'SIN NOVEDAD' }],
        supplies: [{ tipo: 'panales', dias_restantes: 1, activo: 1 }, { tipo: 'leche', dias_restantes: 9, activo: 1 }],
        pending: [{ descripcion: 'CAMBIO DE ROPA', bloqueante: 0 }]
    });
    assert.deepEqual(summary.map((category) => category.key),
        ['enfermeria', 'incidentes', 'actividades', 'alimentacion', 'medicamento', 'materiales']);
    assert.equal(summary[0].important, true, 'Si enfermería pidió recogerlo, el aviso es prioritario');
    assert.match(summary[3].items[0].text, /Comida: SOPA · Terminó su ración · pidió más/);
    assert.match(summary[4].items[0].text, /JARABE 5 ML \(horario 14:00\): administrado/);
    assert.equal(summary[5].items.length, 2, 'Sólo los materiales con aviso y los pendientes');
    assert.deepEqual(buildDaySummary({}), []);
});

test('el resumen de la entrega incluye el peso y la talla medidos ese día', () => {
    const [first, second] = buildDaySummary({ measurements: [{ hora: '10:15', peso_kg: '12.40', talla_cm: '88.0', peso_anterior: null, talla_anterior: null }] })
        .concat(buildDaySummary({ measurements: [{ hora: '11:00', peso_kg: '12.70', talla_cm: '89.5', peso_anterior: '12.40', talla_anterior: '88.0' }] }));
    assert.equal(first.key, 'medicion');
    assert.equal(first.items[0].text, 'Pesó 12.40 kg y midió 88.0 cm (primera medición registrada).');
    assert.equal(second.items[0].text, 'Pesó 12.70 kg y midió 89.5 cm (+0.30 kg y +1.5 cm desde la medición anterior).');
    assert.deepEqual(buildDaySummary({ attentions: [{ hora: '09:00', motivo: 'FIEBRE', atencion: 'REVISIÓN', decision: 'regresa_grupo' }],
        measurements: [{ hora: '09:05', peso_kg: 12, talla_cm: 88, peso_anterior: null }] }).map((category) => category.key), ['enfermeria', 'medicion']);
});

test('HU 25: cada aviso del día debe marcarse como comunicado', () => {
    assert.match(decide({ data: complete({ avisos_comunicados: ['alimentacion'] }) }).join(' '), /comunicado/);
    assert.deepEqual(decide({ data: complete({ avisos_comunicados: 'alimentacion' }), summaryKeys: ['alimentacion'] }), []);
});

test('HU 26: el medicamento y el dosificador recibidos se devuelven, con acuse de recibido', () => {
    const medication = { medicamento_entregado: 1, dosificador_entregado: 1 };
    const reasons = decide({ medication }).join(' ');
    assert.match(reasons, /devolución del medicamento/);
    assert.match(reasons, /devolución del dosificador/);
    assert.deepEqual(decide({ medication, data: complete({ medicamento_devuelto: 'on', dosificador_devuelto: 'on' }) }), []);
    assert.match(decide({ data: complete({ acuse_recibido: undefined }) }).join(' '), /acuse de recibido/);
});

test('HU 27: la salida anticipada pide motivo y la tardía exige documentarla antes', () => {
    assert.match(decide({ window: 'anticipada' }).join(' '), /motivo/);
    assert.deepEqual(decide({ window: 'anticipada', data: complete({ motivo_anticipada: 'Cita médica' }) }), []);
    assert.match(decide({ window: 'tardia' }).join(' '), /documenta primero la recogida tardía/);
    assert.deepEqual(decide({ window: 'tardia', lateRecord: { id: 1 } }), []);
});

test('HU 28: sólo un retraso avisado y justificado usa una de las 3 oportunidades del año', () => {
    const notified = lateInput({ aviso_familia: 'si', aviso_por: 'Ana López', aviso_hora_familia: '15:50',
        justificacion: 'Tráfico', justificada: 'on' });
    assert.equal(LATE_OPPORTUNITIES_PER_YEAR, 3);
    assert.deepEqual(classifyLatePickup(notified, 0), { opportunity: 1, requiresReport: false });
    assert.deepEqual(classifyLatePickup(notified, 2), { opportunity: 3, requiresReport: false });
    assert.deepEqual(classifyLatePickup(notified, 3), { opportunity: null, requiresReport: true });
    assert.equal(validateLatePickup(notified, 0), null);
    assert.match(validateLatePickup(notified, 3), /Ya se usaron las 3 oportunidades/);
    const silent = lateInput({ aviso_familia: 'no' });
    assert.deepEqual(classifyLatePickup(silent, 0), { opportunity: null, requiresReport: true });
    assert.match(validateLatePickup(silent, 0), /no avisó/);
    const rejected = { ...notified, justificada: false };
    assert.match(validateLatePickup(rejected, 0), /no se aceptó/);
});

test('HU 28: el orden es aviso → justificación → reporte → DIF', () => {
    const silent = lateInput({ aviso_familia: 'no', justificacion: 'Se le olvidó' });
    assert.match(validateLatePickup(silent, 0), /primero va el aviso/);
    const incomplete = lateInput({ aviso_familia: 'si', aviso_por: '' });
    assert.match(validateLatePickup(incomplete, 0), /quién avisó/);
    const covered = lateInput({ aviso_familia: 'si', aviso_por: 'Ana', aviso_hora_familia: '15:50',
        justificacion: 'Tráfico', justificada: 'on', canalizar_dif: 'on' });
    assert.match(validateLatePickup(covered, 1), /oportunidad 2 de 3; no lleva reporte ni DIF/);
    const reported = lateInput({ aviso_familia: 'no', reporte_descripcion: 'Nadie contestó', reporte_hora: '16:40',
        canalizar_dif: 'on' });
    assert.equal(validateLatePickup(reported, 0), null);
    assert.equal(reported.canalizar_dif, true);
});

test('HU 28: al DIF sólo se entrega con el caso canalizado, quien recibe y folio', () => {
    const toDif = complete({ receptor: 'dif', dif_funcionario: 'Lic. Mora', dif_folio: 'DIF-77' });
    assert.match(decide({ data: toDif, window: 'tardia', lateRecord: { id: 1, canalizar_dif: 0 } }).join(' '), /canalización/);
    assert.deepEqual(decide({ data: toDif, window: 'tardia', lateRecord: { id: 1, canalizar_dif: 1 } }), []);
    assert.match(decide({ data: { ...toDif, dif_folio: '' }, window: 'tardia', lateRecord: { id: 1, canalizar_dif: 1 } }).join(' '), /folio/);
});
