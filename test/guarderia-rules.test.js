import test from 'node:test';
import assert from 'node:assert/strict';
import { ageLabel, evaluateReception, localOperationTime, receptionForm, resolveReceptionCarrier, resolvePendingItems, validateReceptionForm } from '../src/guarderia/rules.js';
import { isPdf, photoMime } from '../src/guarderia/uploads.js';

const operationDate = '2026-10-10';
const cleanForm = receptionForm({
    portador_nombre: 'Ana López',
    portador_relacion: 'Tía',
    gafete_invitado: 'INV-1'
});

function decide(overrides = {}) {
    return evaluateReception({
        birthDate: '2024-06-01', operationDate,
        operationTime: '08:30:00', blockingItems: [], acceptedToday: false,
        form: cleanForm, ...overrides
    });
}

test('la hora operativa se calcula en Ciudad de México', () => {
    assert.deepEqual(localOperationTime(new Date('2026-10-10T14:00:00Z')),
        { date: '2026-10-10', time: '08:00:00' });
});

test('admite desde los 30 días y, si cumple cuatro años dentro del ciclo, hasta el 31 de julio (HU 33)', () => {
    assert.equal(decide({ birthDate: '2026-09-10' }).accepted, true);
    assert.match(decide({ birthDate: '2026-09-11' }).reasons.join(' '), /30 días/);
    const newborn = decide({ birthDate: '2026-10-06', operationDate: '2026-10-15' });
    assert.equal(newborn.accepted, false);
    assert.match(newborn.reasons.join(' '), /30 días/);
    // Ciclo del 1 de agosto de 2026 al 31 de julio de 2027: quien cumple cuatro dentro del ciclo permanece.
    assert.equal(decide({ birthDate: '2022-10-10' }).accepted, true);
    assert.equal(decide({ birthDate: '2022-08-01' }).accepted, true);
    assert.match(decide({ birthDate: '2022-07-31' }).reasons.join(' '), /cuatro años.*egreso por edad/);
    assert.equal(decide({ birthDate: '2023-04-10', operationDate: '2027-07-31' }).accepted, true);
    assert.match(decide({ birthDate: '2023-04-10', operationDate: '2027-08-01' }).reasons.join(' '), /ciclo cerró el 2027-07-31/);
});

test('acepta exactamente a las 09:00 y rechaza después', () => {
    assert.equal(decide({ operationTime: '09:00:00' }).accepted, true);
    assert.match(decide({ operationTime: '09:00:01' }).reasons.join(' '), /08:00 a 09:00/);
});

test('el permiso tardío de prueba exige motivo y mantiene las demás reglas', () => {
    const late = receptionForm({ permitir_tarde_prueba: 'on', motivo_atraso: 'Tráfico intenso' });
    assert.equal(decide({ operationTime: '09:30:00', form: late, allowLateForTesting: true }).accepted, true);
    assert.equal(decide({ operationTime: '09:30:00', form: late }).accepted, false);
    assert.equal(decide({ operationTime: '07:59:59', form: late, allowLateForTesting: true }).accepted, false);
    assert.equal(decide({ operationTime: '09:30:00', form: late, allowLateForTesting: true, acceptedToday: true }).accepted, false);
    assert.match(decide({ operationTime: '09:30:00', form: { ...late, motivo_atraso: '' }, allowLateForTesting: true }).reasons.join(' '), /motivo/);
});

test('un pendiente necesario y una entrada previa impiden aceptar otro intento', () => {
    const result = decide({ blockingItems: ['pañales'], acceptedToday: true });
    assert.equal(result.accepted, false);
    assert.match(result.reasons.join(' '), /pañales/);
    assert.match(result.reasons.join(' '), /ya tiene una recepción/);
});

test('materiales entregados en la visita dejan de bloquear y no admiten identificadores ajenos', () => {
    const pending = [
        { id: 7, descripcion: 'Pañales', bloqueante: true },
        { id: 8, descripcion: 'Ropa de cambio', bloqueante: false }
    ];
    const initial = resolvePendingItems(receptionForm(), pending);
    assert.deepEqual(initial.blockingItems, ['Pañales']);

    const delivered = resolvePendingItems(receptionForm({ pendientes_entregados: ['7', '8'] }), pending);
    assert.deepEqual(delivered.deliveredIds, ['7', '8']);
    assert.deepEqual(delivered.blockingItems, []);
    assert.equal(decide({ blockingItems: delivered.blockingItems }).accepted, true);

    assert.match(resolvePendingItems(receptionForm({ pendientes_entregados: '99' }), pending).error, /cambió/);
});

test('un menor enfermo requiere receta vigente y autorización expresa', () => {
    const incomplete = receptionForm({ enfermo: 'on', portador_nombre: 'Ana', portador_relacion: 'Tía' });
    assert.match(decide({ form: incomplete }).reasons.join(' '), /receta médica completa/);

    const complete = receptionForm({
        enfermo: 'on', portador_nombre: 'Ana', portador_relacion: 'Tía',
        medico_nombre: 'Dra. Ruiz', medico_cedula: '123456',
        fecha_revision: '2026-10-10', receta_vigente_hasta: '2026-10-12',
        receta_presentada: 'on', autoriza_convivencia: 'on', tratamiento: 'Hidratación'
    });
    assert.equal(decide({ form: complete }).accepted, true);
    assert.match(decide({ form: { ...complete, autoriza_convivencia: false } }).reasons.join(' '), /convivencia/);
});

test('un medicamento necesita dosis, horario, cantidad, medicamento y dosificador', () => {
    const form = receptionForm({
        portador_nombre: 'Ana', portador_relacion: 'Tía',
        medico_nombre: 'Dra. Ruiz', medico_cedula: '123456',
        fecha_revision: '2026-10-10', receta_vigente_hasta: '2026-10-12',
        receta_presentada: 'on', autoriza_convivencia: 'on', tratamiento: 'Jarabe',
        medicamento_nombre: 'Jarabe', medicamento_via: 'ORAL',
        medicamento_dosis_cantidad: '5', medicamento_dosis_unidad: 'ML',
        medicamento_hora_1_hh: '08', medicamento_hora_1_mm: '30',
        medicamento_hora_2_hh: '14', medicamento_hora_2_mm: '00',
        medicamento_cantidad_numero: '1', medicamento_presentacion: 'FRASCO',
        medicamento_inicio: '2026-10-10', medicamento_fin: '2026-10-12',
        medicamento_entregado: 'on'
    });
    assert.match(decide({ form }).reasons.join(' '), /dosificador/);
    assert.equal(decide({ form: { ...form, dosificador_entregado: true } }).accepted, true);
    assert.equal(form.medicamento_horario, '08:30, 14:00');
    assert.match(validateReceptionForm({ ...form, medicamento_dosis_unidad: 'LITRO' }), /unidad/);
    assert.match(validateReceptionForm({ ...form, medicamento_dosis_cantidad: '-1' }), /dosis/);
    assert.match(validateReceptionForm({ ...form, medicamento_presentacion: 'BOLSA' }), /presentación/);
    assert.match(validateReceptionForm(receptionForm({ portador_nombre: 'Ana', portador_relacion: 'Tía', medicamento_hora_1_hh: '08', medicamento_hora_1_mm: '30', medicamento_hora_2_hh: '08', medicamento_hora_2_mm: '30' })), /sin repetir/);
    assert.match(validateReceptionForm(receptionForm({ portador_nombre: 'Ana', portador_relacion: 'Tía', medicamento_hora_1_hh: '08', medicamento_hora_1_mm: '60' })), /horarios/);
});

test('identifica imágenes y PDF por contenido', () => {
    assert.equal(photoMime(Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
    assert.equal(photoMime(Buffer.from('GIF89a')), null);
    assert.equal(isPdf(Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF')), true);
    assert.equal(isPdf(Buffer.from('%PDF-1.7\n')), false);
    assert.equal(isPdf(Buffer.from('archivo.txt')), false);
});

test('la restricción alimenticia necesita receta y periodo vigente', () => {
    const form = receptionForm({
        portador_nombre: 'Ana', portador_relacion: 'Tía',
        restriccion_alimenticia: 'No dar leche'
    });
    const reasons = decide({ form }).reasons.join(' ');
    assert.match(reasons, /receta médica completa/);
    assert.match(reasons, /periodo válido/);
});

test('el portador registrado se toma de la ficha y no de los datos enviados', () => {
    const authorized = [
        { lugar: 'tutor1', nombre_completo: 'Ana López', relacion: 'MAMÁ' },
        { lugar: 'ayudante1', nombre_completo: 'Elena Ruiz', relacion: 'TÍA' },
        { lugar: 'ayudante3', nombre_completo: 'Rosa Gil', relacion: null }
    ];
    const submitted = receptionForm({
        portador_opcion: 'tutor1', portador_nombre: 'Nombre alterado',
        portador_relacion: 'Desconocida', gafete_invitado: 'INV-1'
    });
    const resolved = resolveReceptionCarrier(submitted, authorized);
    assert.equal(resolved.error, null);
    assert.equal(resolved.form.portador_nombre, 'ANA LÓPEZ');
    assert.equal(resolved.form.portador_relacion, 'MAMÁ');
    assert.equal(resolved.form.gafete_invitado, '');
    assert.equal(resolveReceptionCarrier({ ...submitted, portador_opcion: 'ayudante1' }, authorized).form.portador_relacion, 'TÍA');
    assert.equal(resolveReceptionCarrier({ ...submitted, portador_opcion: 'ayudante3' }, authorized).form.portador_relacion, 'AYUDANTE');
    assert.match(resolveReceptionCarrier({ ...submitted, portador_opcion: 'tutor2' }, authorized).error, /ya no está registrada/);
    assert.match(resolveReceptionCarrier({ ...submitted, portador_opcion: 'madre' }, authorized).error, /Selecciona/);
    assert.equal(resolveReceptionCarrier({ ...submitted, portador_opcion: 'otro' }, authorized).form.portador_nombre, 'NOMBRE ALTERADO');
});

test('la edad se muestra en años y meses, o en días antes del primer mes', () => {
    assert.equal(ageLabel('2024-06-01', '2026-11-08'), '2 años 5 meses');
    assert.equal(ageLabel('2025-11-08', '2026-11-08'), '1 año');
    assert.equal(ageLabel('2026-08-09', '2026-11-08'), '2 meses');
    assert.equal(ageLabel('2026-10-08', '2026-11-08'), '1 mes');
    assert.equal(ageLabel('2026-10-20', '2026-11-08'), '19 días');
    assert.equal(ageLabel('2026-11-07', '2026-11-08'), '1 día');
    assert.equal(ageLabel('2026-12-01', '2026-11-08'), '');
});
