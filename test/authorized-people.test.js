import assert from 'node:assert/strict';
import test from 'node:test';
import {
    AUTHORIZED_SLOTS, HELPER_RELATIONSHIPS, LEGACY_SLOTS, TUTOR_RELATIONS,
    authorizedFormData, emptyAuthorizedPeople, planAuthorizedChanges,
    readAuthorizedPeople, validateAuthorizedPeople
} from '../src/guarderia/authorized-people.js';

const fullBody = {
    tutor1_nombre: ' Ana ', tutor1_apellido_paterno: ' López ', tutor1_apellido_materno: ' García ',
    tutor1_telefono: ' 4771234567 ', tutor1_relacion: 'Mamá',
    tutor2_nombre: 'Luis', tutor2_apellido_paterno: 'Pérez', tutor2_telefono: '4772345678', tutor2_relacion: 'PAPÁ',
    ayudante1_nombre: 'Elena', ayudante1_apellido_paterno: 'Martínez', ayudante1_telefono: '4773456789',
    ayudante1_relacion: 'Tía',
    ayudante2_nombre: 'Rosa', ayudante2_apellido_paterno: 'Gil', ayudante2_telefono: '4774567890',
    ayudante2_relacion: 'VECINA',
    ayudante3_nombre: 'Juan', ayudante3_apellido_paterno: 'Soto', ayudante3_telefono: '4775678901',
    ayudante3_relacion: 'AMIGO DE LA FAMILIA'
};

test('la ficha admite 5 autorizados: 2 tutores con relación y 3 ayudantes con parentesco', () => {
    assert.deepEqual(AUTHORIZED_SLOTS.map((slot) => slot.key), ['tutor1', 'tutor2', 'ayudante1', 'ayudante2', 'ayudante3']);
    assert.ok(TUTOR_RELATIONS.includes('TUTORA LEGAL'));
    assert.ok(HELPER_RELATIONSHIPS.includes('VECINO') && HELPER_RELATIONSHIPS.includes('AMIGA DE LA FAMILIA'));
    const data = readAuthorizedPeople(fullBody);
    assert.equal(validateAuthorizedPeople(data), null);
    assert.equal(data.tutor1_nombre, 'ANA');
    assert.equal(data.tutor1_telefono, '4771234567');
    assert.equal(data.tutor1_relacion, 'MAMÁ');
    assert.equal(data.ayudante1_relacion, 'TÍA');
    const changes = planAuthorizedChanges(data, []);
    assert.equal(changes.length, 5);
    assert.ok(changes.every((change) => change.action === 'insert'));
    assert.equal('nombre_completo' in changes[0].values, false, 'El nombre completo se calcula en la base (3FN)');
    assert.equal(changes[0].values.nombre, 'ANA');
    assert.equal(changes[1].values.apellido_materno, null);
});

test('valida nombre, teléfono, relación de la lista y que nadie ocupe dos lugares', () => {
    const empty = emptyAuthorizedPeople();
    assert.equal(validateAuthorizedPeople(empty), null, 'Ningún autorizado es obligatorio al registrar la ficha');
    assert.match(validateAuthorizedPeople({ ...empty, tutor1_telefono: '4771234567' }), /nombre y apellido paterno de tutor 1/);
    const helper = readAuthorizedPeople({ ayudante2_nombre: 'Rosa', ayudante2_apellido_paterno: 'Gil', ayudante2_telefono: '4774567890' });
    assert.match(validateAuthorizedPeople(helper), /parentesco de ayudante 2/);
    assert.match(validateAuthorizedPeople({ ...helper, ayudante2_relacion: 'MAMÁ' }), /de la lista/);
    assert.match(validateAuthorizedPeople({ ...helper, ayudante2_relacion: 'VECINA', ayudante2_telefono: '477' }), /10 dígitos/);
    const tutor = readAuthorizedPeople({ tutor2_nombre: 'Luis', tutor2_apellido_paterno: 'Pérez', tutor2_telefono: '4772345678' });
    assert.match(validateAuthorizedPeople(tutor), /relación de tutor 2/);
    const duplicate = readAuthorizedPeople({ ...fullBody, ayudante3_nombre: 'Rosa', ayudante3_apellido_paterno: 'Gil' });
    assert.match(validateAuthorizedPeople(duplicate), /misma persona/);
    assert.match(validateAuthorizedPeople({ ...readAuthorizedPeople(fullBody), tutor1_eliminar: true }), /deja vacíos/);
});

test('acepta una relación anterior fuera de la lista mientras no cambie', () => {
    const current = [{ lugar: 'ayudante1', relacion: 'COMADRE', nombre: 'ELENA', nombre_completo: 'ELENA MARTÍNEZ' }];
    const data = readAuthorizedPeople({
        ayudante1_nombre: 'Elena', ayudante1_apellido_paterno: 'Martínez',
        ayudante1_telefono: '4773456789', ayudante1_relacion: 'COMADRE'
    });
    assert.equal(validateAuthorizedPeople(data, current), null);
    assert.match(validateAuthorizedPeople(data, []), /de la lista/);
});

test('la misma persona se actualiza, otra persona reemplaza y vaciar los datos la da de baja', () => {
    const current = [
        { id: 1, lugar: 'tutor1', nombre: 'ANA', apellido_paterno: 'LÓPEZ', apellido_materno: 'GARCÍA',
            nombre_completo: 'ANA LÓPEZ GARCÍA', relacion: 'MAMÁ', telefono: '4771234567' },
        { id: 2, lugar: 'ayudante1', nombre: 'ELENA', apellido_paterno: 'MARTÍNEZ', apellido_materno: null,
            nombre_completo: 'ELENA MARTÍNEZ', relacion: 'TÍA', telefono: '4773456789' },
        { id: 3, lugar: 'ayudante2', nombre: 'ROSA', apellido_paterno: 'GIL', apellido_materno: null,
            nombre_completo: 'ROSA GIL', relacion: 'VECINA', telefono: '4774567890' }
    ];
    const data = readAuthorizedPeople({
        tutor1_nombre: 'Ana', tutor1_apellido_paterno: 'López', tutor1_apellido_materno: 'García',
        tutor1_telefono: '4779999999', tutor1_relacion: 'MAMÁ',
        ayudante1_nombre: 'Rosa María', ayudante1_apellido_paterno: 'Díaz',
        ayudante1_telefono: '4771112222', ayudante1_relacion: 'ABUELA'
    });
    const changes = planAuthorizedChanges(data, current);
    assert.deepEqual(changes.map((change) => [change.slot, change.action]), [
        ['tutor1', 'update'], ['ayudante1', 'replace'], ['ayudante2', 'remove']
    ]);
    assert.equal(changes[0].values.telefono, '4779999999');
    assert.equal(changes[1].row.id, 2, 'La persona anterior se da de baja, no se sobrescribe');
    assert.deepEqual(planAuthorizedChanges(authorizedFormData(current), current), [], 'Sin cambios no hay operaciones');
});

test('un nombre anterior sin apellidos separados se conserva hasta capturar los datos nuevos', () => {
    const legacy = [{ id: 7, lugar: 'tutor2', nombre: null, apellido_paterno: null, apellido_materno: null,
        nombre_completo: 'JOSÉ LUIS PÉREZ RUIZ', relacion: 'PAPÁ', telefono: null }];
    const form = authorizedFormData(legacy);
    assert.equal(form.tutor2_nombre, '');
    assert.equal(form.tutor2_relacion, 'PAPÁ');
    assert.equal(validateAuthorizedPeople(form, legacy), null);
    assert.deepEqual(planAuthorizedChanges(form, legacy), [], 'Guardar sin cambios conserva el nombre anterior');
    assert.deepEqual(planAuthorizedChanges({ ...form, tutor2_eliminar: true }, legacy).map((change) => change.action), ['remove']);
    const split = readAuthorizedPeople({
        tutor2_nombre: 'José Luis', tutor2_apellido_paterno: 'Pérez', tutor2_apellido_materno: 'Ruiz',
        tutor2_telefono: '4772345678', tutor2_relacion: 'PAPÁ'
    });
    const [change] = planAuthorizedChanges(split, legacy);
    assert.equal(change.action, 'update', 'Separar el mismo nombre conserva la fila y su identificación');
    assert.equal(change.values.apellido_paterno, 'PÉREZ');
    assert.equal(change.values.nombre_anterior, null, 'Al separar el nombre, el texto anterior se borra');
});

test('la migración lleva a mamá, papá y tercero a tutor 1, tutor 2 y ayudante 1', () => {
    assert.deepEqual(LEGACY_SLOTS.map(({ legacy, slot }) => [legacy, slot]),
        [['madre', 'tutor1'], ['padre', 'tutor2'], ['tercero', 'ayudante1']]);
    assert.equal(LEGACY_SLOTS[0].relation, 'MAMÁ');
    assert.equal(LEGACY_SLOTS[1].relation, 'PAPÁ');
    assert.equal(LEGACY_SLOTS[2].relationColumn, 'tercero_parentesco');
});
