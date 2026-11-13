import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';
import { localOperationTime } from '../src/guarderia/rules.js';

const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000';
const email = `qa-guarderia-${randomBytes(5).toString('hex')}@example.test`;
const staffEmail = `qa-responsable-${randomBytes(5).toString('hex')}@example.test`;
const secondStaffEmail = `qa-responsable-${randomBytes(5).toString('hex')}@example.test`;
const nurseEmail = `qa-enfermeria-${randomBytes(5).toString('hex')}@example.test`;
const password = randomBytes(18).toString('hex');
let cookie = '';
let childId = null;
let secondChildId = null;
let roomId = null;
let groupId = null;
let secondRoomId = null;
let secondGroupId = null;
let babyChildId = null;
let babyRoomId = null;
let babyGroupId = null;

async function request(path, { method = 'GET', fields, files } = {}) {
    const headers = cookie ? { Cookie: cookie } : {};
    let body;
    if (files) {
        body = new FormData();
        for (const [key, value] of Object.entries(fields || {})) body.append(key, value);
        for (const [key, value] of Object.entries(files)) body.append(key, value);
    } else if (fields) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(fields);
    }
    const response = await fetch(`${base}${path}`, {
        method, headers, redirect: 'manual',
        body
    });
    const sessionCookie = response.headers.get('set-cookie');
    if (sessionCookie) cookie = sessionCookie.split(';')[0];
    return { response, html: await response.text() };
}

function csrf(html) {
    const token = html.match(/name="_csrf" value="([a-f0-9]{64})"/i)?.[1];
    assert.ok(token, 'Falta token CSRF en el formulario');
    return token;
}

const database = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3308),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
    database: process.env.DB_NAME || 'ug'
});

try {
    const registration = await request('/crear');
    assert.equal(registration.response.status, 302);
    assert.equal(registration.response.headers.get('location'), '/login');
    const account = await request('/crear', {
        method: 'POST',
        fields: {
            nombre: 'QA', apellido: 'Guardería',
            email, password, terminos: 'on'
        }
    });
    assert.equal(account.response.status, 403);
    await database.execute(
        'INSERT INTO usuarios (nombre, apellido, email, password_hash, rol) VALUES (?, ?, ?, ?, ?)',
        ['QA', 'GUARDERÍA', email, await bcrypt.hash(password, 12), 'operador']
    );
    const [accountRows] = await database.execute('SELECT nombre, apellido FROM usuarios WHERE email = ?', [email]);
    assert.equal(accountRows[0].nombre, 'QA');
    assert.equal(accountRows[0].apellido, 'GUARDERÍA');

    const login = await request('/login');
    const signedIn = await request('/login', {
        method: 'POST',
        fields: { _csrf: csrf(login.html), email, password }
    });
    assert.equal(signedIn.response.status, 302);

    assert.equal((await request('/usuarios')).response.status, 403);
    assert.equal((await request('/usuarios/nuevo')).response.status, 403);
    assert.equal((await request('/base')).response.status, 403);

    const dashboard = await request('/guarderia');
    assert.equal(dashboard.response.status, 200);
    assert.match(dashboard.html, /Recepción de hoy/);

    const registrationForm = await request('/guarderia/menores/nuevo');
    assert.match(registrationForm.html, /name="madre_nombre"/);
    assert.match(registrationForm.html, /name="padre_telefono"/);
    assert.match(registrationForm.html, /name="tercero_parentesco"/);
    assert.match(registrationForm.html, /name="codigo_postal"/);
    assert.match(registrationForm.html, /list="calles-sugeridas"/);
    const invalidStreetSearch = await request('/guarderia/calles?estado=GUANAJUATO&municipio=LE%C3%93N&q=A');
    assert.equal(invalidStreetSearch.response.status, 400);
    const postalResponse = await request('/guarderia/codigos-postales/37000');
    assert.equal(postalResponse.response.status, 200);
    const postalOptions = JSON.parse(postalResponse.html).opciones;
    assert.ok(postalOptions.some((option) => option.colonia === 'CENTRO'
        && option.municipio === 'LEÓN' && option.estado === 'GUANAJUATO'));
    const sharedPostalResponse = await request('/guarderia/codigos-postales/37020');
    assert.equal(sharedPostalResponse.response.status, 200);
    const sharedPostalOptions = JSON.parse(sharedPostalResponse.html).opciones;
    assert.ok(sharedPostalOptions.length > 1, 'Un CP con varias colonias debe ofrecer todas las opciones');
    assert.ok(sharedPostalOptions.every((option) => option.municipio === 'LEÓN'
        && option.estado === 'GUANAJUATO'));
    const invalidPhone = await request('/guarderia/menores', {
        method: 'POST',
        fields: {
            _csrf: csrf(registrationForm.html), nombre: 'Menor QA',
            apellido_paterno: 'Temporal', fecha_nacimiento: '2024-06-01',
            calle: 'Álamos', numero_exterior: '12', codigo_postal: '37000',
            colonia: 'Centro', municipio: 'León', estado: 'Guanajuato',
            madre_nombre: 'Ana', madre_apellido_paterno: 'López', madre_telefono: '47712345'
        }
    });
    assert.equal(invalidPhone.response.status, 400);
    assert.match(invalidPhone.html, /10 dígitos/);
    const child = await request('/guarderia/menores', {
        method: 'POST',
        fields: {
            _csrf: csrf(registrationForm.html), nombre: 'Menor QA',
            apellido_paterno: 'Temporal', apellido_materno: 'Prueba',
            fecha_nacimiento: '2024-06-01',
            calle: 'Av. Álamos', numero_exterior: '12a', numero_interior: 'b',
            codigo_postal: '37000', colonia: 'Centro', municipio: 'León', estado: 'Guanajuato',
            madre_nombre: 'Ana', madre_apellido_paterno: 'López',
            madre_apellido_materno: 'García', madre_telefono: '4771234567',
            padre_nombre: 'Luis', padre_apellido_paterno: 'Pérez',
            padre_apellido_materno: 'Ruiz', padre_telefono: '4772345678',
            tercero_nombre: 'Elena', tercero_apellido_paterno: 'Martínez',
            tercero_apellido_materno: 'Soto', tercero_telefono: '4773456789',
            tercero_parentesco: 'Tía'
        }
    });
    assert.equal(child.response.status, 302);
    childId = Number(child.response.headers.get('location').match(/\/menores\/(\d+)/)?.[1]);
    assert.ok(childId);
    const today = localOperationTime().date;

    const childPage = await request(`/guarderia/menores/${childId}`);
    assert.equal(childPage.response.status, 200);
    assert.match(childPage.html, /MENOR QA TEMPORAL PRUEBA/);
    assert.match(childPage.html, /ANA LÓPEZ GARCÍA/);
    assert.match(childPage.html, /4771234567/);
    assert.match(childPage.html, /ELENA MARTÍNEZ SOTO/);
    assert.match(childPage.html, /AV. ÁLAMOS #12A/);
    const operatorPhoto = await request(`/guarderia/menores/${childId}/foto`, {
        method: 'POST', fields: { _csrf: csrf(childPage.html) },
        files: { foto: new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' }) }
    });
    assert.equal(operatorPhoto.response.status, 403);
    const operatorLate = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST', fields: {
            _csrf: csrf(childPage.html), portador_opcion: 'madre',
            permitir_tarde_prueba: 'on', motivo_atraso: 'Intento sin permiso'
        }
    });
    assert.equal(operatorLate.response.status, 403);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    assert.equal((await request('/usuarios')).response.status, 200);
    const adminChildPage = await request(`/guarderia/menores/${childId}`);
    assert.match(adminChildPage.html, /Subir foto/);
    assert.match(adminChildPage.html, /Identificaciones oficiales/);
    const invalidPhoto = await request(`/guarderia/menores/${childId}/foto`, {
        method: 'POST', fields: { _csrf: csrf(adminChildPage.html) },
        files: { foto: new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' }) }
    });
    assert.equal(invalidPhoto.response.status, 400);
    const validPhoto = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#d8a484' } }).png().toBuffer();
    const photo = await request(`/guarderia/menores/${childId}/foto`, {
        method: 'POST', fields: { _csrf: csrf(adminChildPage.html) },
        files: { foto: new Blob([validPhoto], { type: 'image/png' }) }
    });
    assert.equal(photo.response.status, 302);
    const storedPhoto = await request(`/guarderia/menores/${childId}/foto`);
    assert.equal(storedPhoto.response.status, 200);
    assert.match(storedPhoto.response.headers.get('content-type'), /image\/webp/);
    const childrenWithPhoto = await request('/guarderia');
    assert.match(childrenWithPhoto.html, new RegExp(`src="/guarderia/menores/${childId}/foto"`));
    const photoPage = await request(`/guarderia/menores/${childId}`);
    const pdfBlob = new Blob([Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF')], { type: 'application/pdf' });
    for (const persona of ['madre', 'padre', 'tercero']) {
        const uploadedId = await request(`/guarderia/menores/${childId}/identificaciones/${persona}`, {
            method: 'POST', fields: { _csrf: csrf(photoPage.html) },
            files: { identificacion_pdf: pdfBlob }
        });
        assert.equal(uploadedId.response.status, 302);
        const downloadedId = await request(`/guarderia/menores/${childId}/identificaciones/${persona}`);
        assert.equal(downloadedId.response.status, 200);
    }
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    const restrictedPage = await request(`/guarderia/menores/${childId}`);
    assert.doesNotMatch(restrictedPage.html, /Identificaciones oficiales/);
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/madre`)).response.status, 403);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    const identityPage = await request(`/guarderia/menores/${childId}`);
    assert.match(identityPage.html, /Reemplazar PDF/);
    const deletedId = await request(`/guarderia/menores/${childId}/identificaciones/tercero/eliminar`, {
        method: 'POST', fields: { _csrf: csrf(identityPage.html) }
    });
    assert.equal(deletedId.response.status, 302);
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/tercero`)).response.status, 404);
    const removedPhoto = await request(`/guarderia/menores/${childId}/foto/eliminar`, {
        method: 'POST', fields: { _csrf: csrf(photoPage.html) }
    });
    assert.equal(removedPhoto.response.status, 302);
    const [surnameRows] = await database.execute(
        `SELECT apellidos, apellido_paterno, apellido_materno,
                madre_nombre, madre_apellido_paterno, madre_apellido_materno,
                madre_telefono, tercero_parentesco,
                calle, numero_exterior, numero_interior, codigo_postal,
                colonia, municipio, estado
         FROM menores WHERE id = ?`, [childId]
    );
    assert.equal(surnameRows[0].apellidos, 'TEMPORAL PRUEBA');
    assert.equal(surnameRows[0].apellido_paterno, 'TEMPORAL');
    assert.equal(surnameRows[0].apellido_materno, 'PRUEBA');
    assert.equal(surnameRows[0].madre_nombre, 'ANA');
    assert.equal(surnameRows[0].madre_apellido_paterno, 'LÓPEZ');
    assert.equal(surnameRows[0].madre_apellido_materno, 'GARCÍA');
    assert.equal(surnameRows[0].madre_telefono, '4771234567');
    assert.equal(surnameRows[0].tercero_parentesco, 'TÍA');
    assert.deepEqual([
        surnameRows[0].calle, surnameRows[0].numero_exterior,
        surnameRows[0].numero_interior, surnameRows[0].codigo_postal,
        surnameRows[0].colonia, surnameRows[0].municipio, surnameRows[0].estado
    ], ['AV. ÁLAMOS', '12A', 'B', '37000', 'CENTRO', 'LEÓN', 'GUANAJUATO']);

    const editForm = await request(`/guarderia/menores/${childId}/editar`);
    assert.match(editForm.html, /Apellido paterno/);
    const updated = await request(`/guarderia/menores/${childId}/editar`, {
        method: 'POST',
        fields: {
            _csrf: csrf(editForm.html), nombre: 'Menor QA',
            apellido_paterno: 'Temporal', apellido_materno: 'Revisado',
            fecha_nacimiento: '2024-06-01',
            calle: 'Av. Álamos', numero_exterior: '12a', numero_interior: 'b',
            codigo_postal: '37000', colonia: 'Centro', municipio: 'León', estado: 'Guanajuato',
            madre_nombre: 'Ana', madre_apellido_paterno: 'López',
            madre_apellido_materno: 'García', madre_telefono: '4779999999',
            padre_nombre: 'Luis', padre_apellido_paterno: 'Pérez',
            padre_apellido_materno: 'Ruiz', padre_telefono: '4772345678',
            tercero_nombre: 'Elena', tercero_apellido_paterno: 'Martínez',
            tercero_apellido_materno: 'Soto', tercero_telefono: '4773456789',
            tercero_parentesco: 'Tía'
        }
    });
    assert.equal(updated.response.status, 302);
    const [editedRows] = await database.execute('SELECT apellidos, madre_telefono FROM menores WHERE id = ?', [childId]);
    assert.equal(editedRows[0].apellidos, 'TEMPORAL REVISADO');
    assert.equal(editedRows[0].madre_telefono, '4779999999');

    const beforeEnrollment = await request(`/guarderia/menores/${childId}/simular`);
    const unassigned = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST', fields: {
            _csrf: csrf(beforeEnrollment.html), fecha_simulada: today,
            hora_simulada: '08:30', portador_opcion: 'madre'
        }
    });
    assert.match(unassigned.html, /se rechazaría la recepción/);
    assert.match(unassigned.html, /inscripción activa en un grupo/);

    const staffForm = await request('/usuarios/nuevo');
    const staffCreated = await request('/usuarios', { method: 'POST', fields: {
        _csrf: csrf(staffForm.html), nombre: 'Responsable', apellido: 'QA',
        email: staffEmail, password, rol: 'responsable'
    } });
    assert.equal(staffCreated.response.status, 302);
    const [[staff]] = await database.execute('SELECT id, rol FROM usuarios WHERE email = ?', [staffEmail]);
    assert.equal(staff.rol, 'responsable');
    const staffEdit = await request(`/usuarios/${staff.id}/editar`);
    assert.match(staffEdit.html, /Foto de identificación/);
    const staffPhoto = await sharp({ create: {
        width: 3, height: 3, channels: 3, background: '#6e8f82'
    } }).png().toBuffer();
    const staffPhotoSaved = await request(`/usuarios/${staff.id}/foto`, {
        method: 'POST', fields: { _csrf: csrf(staffEdit.html) },
        files: { foto: new Blob([staffPhoto], { type: 'image/png' }) }
    });
    assert.equal(staffPhotoSaved.response.status, 302);
    assert.equal((await request(`/usuarios/${staff.id}/foto`)).response.status, 200);

    const roomName = `SALA QA ${randomBytes(4).toString('hex')}`.toUpperCase();
    const groupName = `GRUPO QA ${randomBytes(4).toString('hex')}`.toUpperCase();
    const groupsPage = await request('/guarderia/grupos');
    assert.equal(groupsPage.response.status, 200);
    const roomCreated = await request('/guarderia/grupos/salas', { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), nombre: roomName, cupo: '1'
    } });
    assert.equal(roomCreated.response.status, 302);
    const [[room]] = await database.execute('SELECT id FROM salas WHERE nombre = ?', [roomName]);
    roomId = room.id;
    const groupCreated = await request('/guarderia/grupos', { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), nombre: groupName, banda_edad: 'DOS_TRES',
        sala_id: String(roomId), responsable_id: String(staff.id)
    } });
    assert.equal(groupCreated.response.status, 302);
    const [[group]] = await database.execute('SELECT id FROM grupos WHERE nombre = ? AND sala_id = ?', [groupName, roomId]);
    groupId = group.id;
    const assigned = await request(`/guarderia/menores/${childId}/grupo`, { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), grupo_id: String(groupId)
    } });
    assert.equal(assigned.response.status, 302);
    const [[assignment]] = await database.execute(`
        SELECT grupo_id FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL
    `, [childId]);
    assert.equal(Number(assignment.grupo_id), Number(groupId));

    const adminCookie = cookie;
    cookie = '';
    const staffLoginForm = await request('/login');
    const staffLogin = await request('/login', { method: 'POST', fields: {
        _csrf: csrf(staffLoginForm.html), email: staffEmail, password
    } });
    assert.equal(staffLogin.response.status, 302);
    const staffHome = await request('/');
    assert.match(staffHome.html, /Ver mis grupos/);
    assert.doesNotMatch(staffHome.html, /Registrar menor/);
    assert.equal((await request('/guarderia')).response.headers.get('location'), '/guarderia/mis-grupos');
    const staffGroups = await request('/guarderia/mis-grupos');
    assert.equal(staffGroups.response.status, 200);
    assert.match(staffGroups.html, new RegExp(groupName));
    const staffRoster = await request(`/guarderia/mis-grupos/${groupId}`);
    assert.equal(staffRoster.response.status, 200);
    assert.match(staffRoster.html, /MENOR QA TEMPORAL REVISADO/);
    assert.equal((await request(`/guarderia/menores/${childId}`)).response.status, 403);
    assert.equal((await request('/usuarios')).response.status, 403);
    const firstStaffCookie = cookie;
    cookie = adminCookie;

    const [otherChild] = await database.execute(`
        INSERT INTO menores (nombre, apellidos, fecha_nacimiento)
        VALUES ('OTRO QA', 'CUPO', '2024-07-01')
    `);
    secondChildId = otherChild.insertId;
    const fullRoom = await request(`/guarderia/menores/${secondChildId}/grupo`, {
        method: 'POST', fields: { _csrf: csrf(groupsPage.html), grupo_id: String(groupId) }
    });
    assert.equal(fullRoom.response.status, 302);
    const [[fullRoomCount]] = await database.execute(`
        SELECT COUNT(*) AS total FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL
    `, [secondChildId]);
    assert.equal(Number(fullRoomCount.total), 0, 'Una sala llena no admite otra inscripción');

    const secondRoomName = `SALA QA ${randomBytes(4).toString('hex')}`.toUpperCase();
    const secondGroupName = `GRUPO QA ${randomBytes(4).toString('hex')}`.toUpperCase();
    const secondRoomCreated = await request('/guarderia/grupos/salas', { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), nombre: secondRoomName, cupo: '2'
    } });
    assert.equal(secondRoomCreated.response.status, 302);
    const [[secondRoom]] = await database.execute('SELECT id FROM salas WHERE nombre = ?', [secondRoomName]);
    secondRoomId = secondRoom.id;
    const secondGroupCreated = await request('/guarderia/grupos', { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), nombre: secondGroupName, banda_edad: 'DOS_TRES',
        sala_id: String(secondRoomId), responsable_id: String(staff.id)
    } });
    assert.equal(secondGroupCreated.response.status, 302);
    const [[secondGroup]] = await database.execute('SELECT id FROM grupos WHERE nombre = ? AND sala_id = ?',
        [secondGroupName, secondRoomId]);
    secondGroupId = secondGroup.id;
    await request(`/guarderia/menores/${childId}/grupo`, { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), grupo_id: String(secondGroupId)
    } });
    const [[beforeTransfer]] = await database.execute(`
        SELECT grupo_id FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL
    `, [childId]);
    assert.equal(Number(beforeTransfer.grupo_id), Number(groupId), 'El traslado exige motivo');
    const transferred = await request(`/guarderia/menores/${childId}/grupo`, { method: 'POST', fields: {
        _csrf: csrf(groupsPage.html), grupo_id: String(secondGroupId), motivo: 'Cambio de sala QA'
    } });
    assert.equal(transferred.response.status, 302);
    const [enrollmentHistory] = await database.execute(`
        SELECT grupo_id, fin_at, motivo_fin FROM inscripciones_grupo
        WHERE menor_id = ? ORDER BY id
    `, [childId]);
    assert.equal(enrollmentHistory.length, 2);
    assert.equal(Number(enrollmentHistory[1].grupo_id), Number(secondGroupId));
    assert.equal(enrollmentHistory[1].fin_at, null);
    assert.equal(enrollmentHistory[0].motivo_fin, 'CAMBIO DE SALA QA');
    const transferredProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(transferredProfile.html, /Historial de grupos \(2\)/);
    assert.match(transferredProfile.html, /Motivo del cambio: CAMBIO DE SALA QA/);

    const secondStaffForm = await request('/usuarios/nuevo');
    const secondStaffCreated = await request('/usuarios', { method: 'POST', fields: {
        _csrf: csrf(secondStaffForm.html), nombre: 'Segunda', apellido: 'Responsable',
        email: secondStaffEmail, password, rol: 'responsable'
    } });
    assert.equal(secondStaffCreated.response.status, 302);
    const [[secondStaff]] = await database.execute('SELECT id FROM usuarios WHERE email = ?', [secondStaffEmail]);
    const changedResponsible = await request(`/guarderia/grupos/${secondGroupId}/responsable`, {
        method: 'POST', fields: {
            _csrf: csrf(groupsPage.html), responsable_id: String(secondStaff.id)
        }
    });
    assert.equal(changedResponsible.response.status, 302);
    const [[change]] = await database.execute(`
        SELECT responsable_anterior_id, responsable_nuevo_id, cambiado_por
        FROM cambios_responsable_grupo WHERE grupo_id = ? ORDER BY id DESC LIMIT 1
    `, [secondGroupId]);
    assert.equal(Number(change.responsable_anterior_id), Number(staff.id));
    assert.equal(Number(change.responsable_nuevo_id), Number(secondStaff.id));
    assert.ok(change.cambiado_por);
    cookie = firstStaffCookie;
    assert.equal((await request(`/guarderia/mis-grupos/${secondGroupId}`)).response.status, 404);
    cookie = '';
    const secondLoginForm = await request('/login');
    await request('/login', { method: 'POST', fields: {
        _csrf: csrf(secondLoginForm.html), email: secondStaffEmail, password
    } });
    assert.equal((await request(`/guarderia/mis-grupos/${secondGroupId}`)).response.status, 200);

    // Sprint 4 (HU 15, HU 16 y HU 18): un menor sin recepción aceptada hoy aparece como ausente
    // y no admite registros de jornada; sus materiales sí pueden actualizarse.
    const secondStaffCookie = cookie;
    const journalUrl = `/guarderia/mis-grupos/${secondGroupId}/jornada`;
    const absentPage = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(absentPage.html, /Ausentes/);
    assert.match(absentPage.html, /Sin recepción hoy/);
    assert.doesNotMatch(absentPage.html, /value="sintoma"/, 'Un ausente no muestra el formulario de jornada');
    const journalToken = csrf(absentPage.html);
    const journalCount = async () => Number((await database.execute(
        'SELECT COUNT(*) AS total FROM jornada_registros WHERE menor_id = ?', [childId]))[0][0].total);
    await request(journalUrl, { method: 'POST', files: {}, fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'actividad',
        hora: localOperationTime().time.slice(0, 5), descripcion: 'Actividad de ausente QA'
    } });
    assert.equal(await journalCount(), 0, 'No se registra jornada de un menor ausente');

    const suppliesUrl = `/guarderia/mis-grupos/${secondGroupId}/materiales`;
    await request(suppliesUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'panales', dias_restantes: '1', activo: 'on'
    } });
    assert.match((await request(`/guarderia/mis-grupos/${secondGroupId}`)).html, /Último aviso/);
    await request(suppliesUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'panales', dias_restantes: '0', activo: 'on'
    } });
    cookie = adminCookie;
    const exhaustedProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(exhaustedProfile.html, /Pañales: AGOTADO/);
    const exhaustedForm = await request(`/guarderia/menores/${childId}/simular`);
    const exhaustedSimulation = await request(`/guarderia/menores/${childId}/simular`, { method: 'POST', fields: {
        _csrf: csrf(exhaustedForm.html), fecha_simulada: today, hora_simulada: '08:30', portador_opcion: 'madre'
    } });
    assert.match(exhaustedSimulation.html, /se rechazaría la recepción/);
    assert.match(exhaustedSimulation.html, /PAÑALES/);
    cookie = secondStaffCookie;
    await request(suppliesUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'panales', dias_restantes: '5', activo: 'on'
    } });
    cookie = adminCookie;

    const simulationForm = await request(`/guarderia/menores/${childId}/simular`);
    const simulation = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST',
        fields: {
            _csrf: csrf(simulationForm.html), fecha_simulada: today,
            hora_simulada: '08:30', portador_nombre: 'Vecina QA',
            portador_opcion: 'otro', portador_relacion: 'Vecina', gafete_invitado: 'INV-1'
        }
    });
    assert.equal(simulation.response.status, 200);
    assert.match(simulation.html, /se aceptaría la recepción/);
    const [simulatedRows] = await database.execute('SELECT COUNT(*) AS total FROM recepciones WHERE menor_id = ?', [childId]);
    assert.equal(simulatedRows[0].total, 0, 'La simulación no debe guardar recepciones');

    const pending = await request(`/guarderia/menores/${childId}/pendientes`, {
        method: 'POST',
        fields: { _csrf: csrf(childPage.html), descripcion: 'Pañales QA', bloqueante: 'on' }
    });
    assert.equal(pending.response.status, 302);
    const [pendingRows] = await database.execute(
        'SELECT id FROM pendientes_menor WHERE menor_id = ? AND resuelto = FALSE', [childId]
    );
    const pendingId = String(pendingRows[0].id);

    const pendingSimulationForm = await request(`/guarderia/menores/${childId}/simular`);
    const pendingSimulation = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST',
        fields: {
            _csrf: csrf(pendingSimulationForm.html), fecha_simulada: today,
            hora_simulada: '08:30', portador_opcion: 'madre',
            pendientes_entregados: pendingId
        }
    });
    assert.match(pendingSimulation.html, /se aceptaría la recepción/);
    const [pendingAfterSimulation] = await database.execute(
        'SELECT resuelto FROM pendientes_menor WHERE id = ?', [pendingId]
    );
    assert.equal(pendingAfterSimulation[0].resuelto, 0, 'La simulación no resuelve materiales');

    const receptionForm = await request(`/guarderia/menores/${childId}/recepciones/nueva`);
    assert.equal(receptionForm.response.status, 200);
    assert.match(receptionForm.html, /PAÑALES QA/);
    assert.match(receptionForm.html, /Ingreso fuera de horario/);
    assert.match(receptionForm.html, /name="receta_pdf"/);
    assert.match(receptionForm.html, /name="medicamento_dosis_unidad"/);
    assert.match(receptionForm.html, /name="medicamento_presentacion"/);
    assert.match(receptionForm.html, /name="medicamento_hora_1_hh"/);
    assert.match(receptionForm.html, /name="medicamento_hora_1_mm"/);
    assert.match(receptionForm.html, /name="lesion_evidencia"/);
    const reception = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST',
        fields: {
            _csrf: csrf(receptionForm.html),
            portador_opcion: 'otro', portador_nombre: 'Vecina QA', portador_relacion: 'Vecina',
            gafete_invitado: 'INV-1', lesion: 'on',
            lesion_descripcion: 'Raspadura en rodilla', lesion_origen: 'Caída en casa'
        },
        files: { lesion_evidencia: new Blob([validPhoto], { type: 'image/png' }) }
    });
    assert.equal(reception.response.status, 302);
    assert.equal(reception.response.headers.get('location'), '/guarderia', 'Tras recibir se vuelve a la lista del día');
    const listAfterRejection = await request('/guarderia');
    assert.match(listAfterRejection.html, /MENOR QA TEMPORAL REVISADO[^<]*: recepción rechazada/);
    assert.match(listAfterRejection.html, /id="buscar-menor"/);
    assert.match(listAfterRejection.html, new RegExp(`data-estado="rechazado" data-search="[^"]* ${childId}"`));
    assert.match(listAfterRejection.html, /rechazado hoy/);
    const history = await request(`/guarderia/menores/${childId}`);
    assert.match(history.html, /PAÑALES QA/);
    assert.match(history.html, /VECINA QA/);
    assert.match(history.html, /Descargar evidencia de lesión/);
    const [injuryRows] = await database.execute(`
        SELECT r.id, a.mime FROM recepciones r
        JOIN recepcion_lesiones_archivos a ON a.recepcion_id = r.id
        WHERE r.menor_id = ? ORDER BY r.id DESC LIMIT 1
    `, [childId]);
    assert.equal(injuryRows[0].mime, 'image/webp');
    assert.equal((await request(`/guarderia/menores/${childId}/recepciones/${injuryRows[0].id}/lesion`)).response.status, 200);

    const retryForm = await request(`/guarderia/menores/${childId}/recepciones/nueva`);
    const lateNow = localOperationTime().time > '09:00:00';
    const delivered = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST', fields: {
            _csrf: csrf(retryForm.html), portador_opcion: 'madre',
            pendientes_entregados: pendingId,
            ...(lateNow ? { permitir_tarde_prueba: 'on', motivo_atraso: 'Tráfico de prueba' } : {})
        }
    });
    assert.equal(delivered.response.status, 302);
    const [pendingAfterReception] = await database.execute(
        'SELECT resuelto FROM pendientes_menor WHERE id = ?', [pendingId]
    );
    assert.equal(pendingAfterReception[0].resuelto, 1, 'El material entregado debe quedar resuelto');
    const [deliveredAttempt] = await database.execute(
        'SELECT motivos_json, estado, llegada_tardia, motivo_atraso FROM recepciones WHERE menor_id = ? ORDER BY id DESC LIMIT 1', [childId]
    );
    assert.doesNotMatch(JSON.stringify(deliveredAttempt[0].motivos_json), /PAÑALES QA/);
    if (lateNow) {
        assert.equal(deliveredAttempt[0].estado, 'aceptado');
        assert.equal(deliveredAttempt[0].llegada_tardia, 1);
        assert.equal(deliveredAttempt[0].motivo_atraso, 'TRÁFICO DE PRUEBA');
        const lateHistory = await request(`/guarderia/menores/${childId}`);
        assert.match(lateHistory.html, /ATRASO · PRUEBA/);
    }
    const [[diapers]] = await database.execute(
        "SELECT dias_restantes FROM materiales_menor WHERE menor_id = ? AND tipo = 'panales'", [childId]);
    assert.equal(Number(diapers.dias_restantes), deliveredAttempt[0].estado === 'aceptado' ? 4 : 5,
        'Cada recepción aceptada descuenta un día de material');
    if (deliveredAttempt[0].estado === 'aceptado') {
        const listAfterAcceptance = await request('/guarderia');
        assert.match(listAfterAcceptance.html, new RegExp(`data-estado="recibido" data-search="[^"]* ${childId}"`));
        const home = await request('/');
        assert.match(home.html, /Resumen del día/);
        assert.match(home.html, /recibidos? hoy/);
    }

    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 2);
    const validTo = end.toISOString().slice(0, 10);
    const medicalForm = await request(`/guarderia/menores/${childId}/recepciones/nueva`);
    const medicalAttempt = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST',
        fields: {
            _csrf: csrf(medicalForm.html),
            portador_opcion: 'tercero', portador_nombre: 'Nombre alterado',
            portador_relacion: 'Otra relación', gafete_invitado: 'INV-2',
            enfermo: 'on', receta_presentada: 'on',
            medico_nombre: 'Dra. QA', medico_cedula: '123456',
            fecha_revision: today, receta_vigente_hasta: validTo,
            autoriza_convivencia: 'on', tratamiento: 'Jarabe QA',
            medicamento_nombre: 'Jarabe QA', medicamento_via: 'ORAL',
            medicamento_dosis_cantidad: '5', medicamento_dosis_unidad: 'ML',
            medicamento_hora_1_hh: '08', medicamento_hora_1_mm: '30',
            medicamento_hora_2_hh: '14', medicamento_hora_2_mm: '00',
            medicamento_cantidad_numero: '1', medicamento_presentacion: 'FRASCO',
            medicamento_inicio: today, medicamento_fin: validTo,
            medicamento_entregado: 'on', dosificador_entregado: 'on'
        },
        files: { receta_pdf: pdfBlob }
    });
    assert.equal(medicalAttempt.response.status, 302);
    const medicalHistory = await request(`/guarderia/menores/${childId}`);
    assert.match(medicalHistory.html, /DRA\. QA/);
    assert.match(medicalHistory.html, /5 ML/);
    assert.match(medicalHistory.html, /presentada sí/);
    assert.match(medicalHistory.html, /Descargar receta médica/);
    const [documentRows] = await database.execute(`
        SELECT r.id, r.medicamento_dosis_cantidad, r.medicamento_dosis_unidad,
               r.medicamento_cantidad_numero, r.medicamento_presentacion, r.medicamento_horario,
               EXISTS(SELECT 1 FROM recepcion_recetas_pdf p WHERE p.recepcion_id = r.id) AS pdf
        FROM recepciones r WHERE r.menor_id = ? ORDER BY r.id DESC LIMIT 1
    `, [childId]);
    assert.equal(Number(documentRows[0].medicamento_dosis_cantidad), 5);
    assert.equal(documentRows[0].medicamento_dosis_unidad, 'ML');
    assert.equal(Number(documentRows[0].medicamento_cantidad_numero), 1);
    assert.equal(documentRows[0].medicamento_presentacion, 'FRASCO');
    assert.equal(documentRows[0].medicamento_horario, '08:30, 14:00');
    assert.equal(documentRows[0].pdf, 1);
    const pdf = await request(`/guarderia/menores/${childId}/recepciones/${documentRows[0].id}/receta`);
    assert.equal(pdf.response.status, 200);
    assert.match(pdf.response.headers.get('content-type'), /application\/pdf/);
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    const operatorPdf = await request(`/guarderia/menores/${childId}/recepciones/${documentRows[0].id}/receta`);
    assert.equal(operatorPdf.response.status, 200);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    const [carrierRows] = await database.execute(`
        SELECT portador_nombre, portador_relacion, gafete_invitado
        FROM recepciones WHERE menor_id = ? ORDER BY id DESC LIMIT 1
    `, [childId]);
    assert.equal(carrierRows[0].portador_nombre, 'ELENA MARTÍNEZ SOTO');
    assert.equal(carrierRows[0].portador_relacion, 'TÍA');
    assert.equal(carrierRows[0].gafete_invitado, null);

    const filler = Array.from({ length: 20 }, () => [
        childId, today, '08:45:00', 'rechazado', 'Persona QA', 'Prueba', '["Intento de prueba"]'
    ]);
    await database.execute(`
        INSERT INTO recepciones
            (menor_id, fecha_operativa, hora_operativa, estado,
             portador_nombre, portador_relacion, motivos_json)
        VALUES ${filler.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}
    `, filler.flat());
    const secondPage = await request(`/guarderia/menores/${childId}?pagina=2`);
    assert.equal(secondPage.response.status, 200);
    assert.match(secondPage.html, /Página 2 de 2/);

    // HU 17: el responsable registra una dosis indicada y no puede asentarla dos veces.
    const [doseReception] = await database.execute(`
        INSERT INTO recepciones
            (menor_id, fecha_operativa, hora_operativa, estado, portador_nombre, portador_relacion, motivos_json,
             medicamento_nombre, medicamento_via, medicamento_dosis_cantidad, medicamento_dosis_unidad,
             medicamento_horario, medicamento_inicio, medicamento_fin, medicamento_entregado, dosificador_entregado)
        VALUES (?, ?, '08:10:00', 'aceptado', 'PERSONA QA', 'PRUEBA', '[]',
                'PARACETAMOL QA', 'ORAL', 2, 'ML', '00:00', ?, ?, TRUE, TRUE)
    `, [childId, today, today, today]);
    // Foto de identificación visible para la responsable del grupo, no para otra.
    await database.execute("UPDATE menores SET foto_contenido = ?, foto_mime = 'image/png' WHERE id = ?", [validPhoto, childId]);
    cookie = secondStaffCookie;
    const childPhotoUrl = `/guarderia/mis-grupos/${secondGroupId}/menores/${childId}/foto`;
    // Sprint 4 con el menor ya presente: actividad, validaciones, síntoma con evidencia y fecha fija de hoy.
    const journalPage = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(journalPage.html, new RegExp(`src="${childPhotoUrl}"`));
    assert.equal((await request(childPhotoUrl)).response.status, 200);
    cookie = firstStaffCookie;
    assert.equal((await request(childPhotoUrl)).response.status, 404, 'Otra responsable no ve la foto');
    cookie = secondStaffCookie;
    assert.match(journalPage.html, /Presentes hoy/);
    assert.match(journalPage.html, /value="sintoma"/);
    assert.match(journalPage.html, /name="enfermeria_informada"/);
    assert.doesNotMatch(journalPage.html, /name="fecha"/, 'La jornada no pide fecha: siempre es hoy');
    const journalTime = localOperationTime().time.slice(0, 5);
    const activity = await request(journalUrl, { method: 'POST', files: {}, fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'actividad',
        fecha: '2000-01-01', hora: journalTime, descripcion: 'Pintura con dedos QA'
    } });
    assert.equal(activity.response.status, 302);
    assert.equal(await journalCount(), 1, 'Una actividad no exige acción tomada');
    await request(journalUrl, { method: 'POST', files: {}, fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'incidente',
        hora: journalTime, descripcion: 'Caída QA', accion_tomada: 'Revisión QA'
    } });
    assert.equal(await journalCount(), 1, 'Un incidente exige indicar si se informó a enfermería');
    await request(journalUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'actividad',
        hora: journalTime, descripcion: 'Juego QA'
    }, files: { evidencia: new Blob([validPhoto], { type: 'image/png' }) } });
    assert.equal(await journalCount(), 1, 'Una actividad no admite evidencia');
    const symptom = await request(journalUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'sintoma',
        hora: journalTime, descripcion: 'Fiebre QA',
        accion_tomada: 'Compresas QA', enfermeria_informada: 'si'
    }, files: { evidencia: new Blob([validPhoto], { type: 'image/png' }) } });
    assert.equal(symptom.response.status, 302);
    const [[symptomRow]] = await database.execute(`
        SELECT j.id, j.tipo, j.enfermeria_informada, e.mime
        FROM jornada_registros j LEFT JOIN jornada_evidencias e ON e.registro_id = j.id
        WHERE j.menor_id = ? ORDER BY j.id DESC LIMIT 1
    `, [childId]);
    assert.equal(symptomRow.tipo, 'sintoma');
    assert.equal(symptomRow.enfermeria_informada, 1);
    assert.equal(symptomRow.mime, 'image/webp');
    // Actividad grupal: un registro por menor marcado; si alguno no es elegible no se guarda ninguno.
    const groupActivityUrl = `/guarderia/mis-grupos/${secondGroupId}/jornada-grupal`;
    const beforeGroup = await journalCount();
    await request(groupActivityUrl, { method: 'POST', fields: new URLSearchParams([
        ['_csrf', journalToken], ['menor_ids', String(childId)], ['menor_ids', String(secondChildId)],
        ['hora', journalTime], ['descripcion', 'Siesta grupal QA']
    ]) });
    assert.equal(await journalCount(), beforeGroup, 'Una actividad grupal con un menor ajeno no se guarda');
    const groupActivity = await request(groupActivityUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_ids: String(childId), hora: journalTime, descripcion: 'Siesta grupal QA'
    } });
    assert.equal(groupActivity.response.status, 302);
    assert.equal(await journalCount(), beforeGroup + 1);
    const [[groupRow]] = await database.execute(
        'SELECT registro_grupal, descripcion FROM jornada_registros WHERE menor_id = ? ORDER BY id DESC LIMIT 1', [childId]);
    assert.equal(groupRow.registro_grupal, 1);
    assert.equal(groupRow.descripcion, 'SIESTA GRUPAL QA');
    const journalAfter = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(journalAfter.html, /Registrar actividad grupal/);
    assert.match(journalAfter.html, />Grupal</);
    assert.match(journalAfter.html, /Enfermería informada/);
    assert.match(journalAfter.html, /Descargar evidencia/);
    const journalEvidenceUrl = `${journalUrl}/${symptomRow.id}/evidencia`;
    const journalEvidence = await request(journalEvidenceUrl);
    assert.equal(journalEvidence.response.status, 200);
    assert.match(journalEvidence.response.headers.get('content-type'), /image\/webp/);
    cookie = firstStaffCookie;
    assert.equal((await request(journalEvidenceUrl)).response.status, 404, 'Otro responsable no ve la evidencia');
    const [[entryDate]] = await database.execute("SELECT DATE_FORMAT(MIN(ocurrido_at), '%Y-%m-%d') AS fecha FROM jornada_registros WHERE menor_id = ?", [childId]);
    assert.equal(entryDate.fecha, today, 'Los registros de jornada quedan con la fecha de hoy');
    cookie = adminCookie;
    const journalProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(journalProfile.html, /FIEBRE QA/);
    assert.equal((await request(`/guarderia/menores/${childId}/jornada/${symptomRow.id}/evidencia`)).response.status, 200);
    cookie = secondStaffCookie;
    const dosePage = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(dosePage.html, /PARACETAMOL QA/);
    assert.match(dosePage.html, /Dosis de hoy/);
    assert.match(dosePage.html, /Atrasada|Toca ahora/, 'Una dosis de las 00:00 sin registrar aparece pendiente');
    assert.match(dosePage.html, new RegExp(`href="#dosis-${childId}"`));
    const doseUrl = `/guarderia/mis-grupos/${secondGroupId}/medicamentos/${doseReception.insertId}`;
    const doseFields = {
        _csrf: csrf(dosePage.html), horario_programado: '00:00', administrado: 'si',
        hora_administracion: localOperationTime().time.slice(0, 5), observacion: 'Sin reacción QA'
    };
    assert.equal((await request(doseUrl, { method: 'POST', fields: doseFields })).response.status, 302);
    await request(doseUrl, { method: 'POST', fields: doseFields });
    const [doseRows] = await database.execute(
        'SELECT administrado, observacion FROM administraciones_medicamento WHERE recepcion_id = ?',
        [doseReception.insertId]);
    assert.equal(doseRows.length, 1, 'Una dosis ya asentada no se registra dos veces');
    assert.equal(doseRows[0].administrado, 1);
    assert.equal(doseRows[0].observacion, 'SIN REACCIÓN QA');
    const doseAfter = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(doseAfter.html, /Registrada a las/);
    assert.doesNotMatch(doseAfter.html, new RegExp(`href="#dosis-${childId}"`), 'Una dosis registrada ya no pide acción');
    cookie = adminCookie;

    // Sprint 5 · HU 19: dieta especial autorizada por administración, con evidencia, junto a la restricción temporal de receta.
    const shiftDate = (days) => {
        const shifted = new Date(`${today}T00:00:00Z`);
        shifted.setUTCDate(shifted.getUTCDate() + days);
        return shifted.toISOString().slice(0, 10);
    };
    const nowTime = () => localOperationTime().time.slice(0, 5);
    const countRows = async (table, id = childId) => Number((await database.execute(
        `SELECT COUNT(*) AS total FROM ${table} WHERE menor_id = ?`, [id]))[0][0].total);
    const dietProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(dietProfile.html, /Dieta especial/);
    assert.match(dietProfile.html, /Registrar dieta autorizada/);
    const dietUrl = `/guarderia/menores/${childId}/dietas`;
    const dietFields = {
        _csrf: csrf(dietProfile.html), categoria: 'alimento', restriccion: 'Gluten QA',
        indicacion: 'Sin pan ni pasta de trigo QA', medico_nombre: 'Dra. Dieta QA', medico_cedula: '7654321',
        fecha_inicio: today, fecha_fin: ''
    };
    await request(dietUrl, { method: 'POST', fields: dietFields, files: {} });
    assert.equal(await countRows('dietas_especiales'), 0, 'Una dieta sin indicación médica adjunta no se autoriza');
    const authorizedDiet = await request(dietUrl, { method: 'POST', fields: dietFields,
        files: { evidencia: new Blob([validPhoto], { type: 'image/png' }) } });
    assert.equal(authorizedDiet.response.status, 302);
    const [[dietRow]] = await database.execute(`
        SELECT d.id, d.restriccion, d.fecha_fin, d.autorizada_por, e.mime FROM dietas_especiales d
        JOIN dietas_evidencias e ON e.dieta_id = d.id WHERE d.menor_id = ? ORDER BY d.id DESC LIMIT 1
    `, [childId]);
    assert.equal(dietRow.restriccion, 'GLUTEN QA');
    assert.equal(dietRow.fecha_fin, null, 'Sin fecha de fin la dieta es permanente');
    assert.equal(dietRow.mime, 'image/webp');
    assert.ok(dietRow.autorizada_por);
    await request(dietUrl, { method: 'POST', fields: {
        ...dietFields, restriccion: 'Cacahuate QA', fecha_inicio: shiftDate(2), fecha_fin: shiftDate(5)
    }, files: { evidencia: pdfBlob } });
    assert.equal(await countRows('dietas_especiales'), 2);
    await database.execute(`
        UPDATE recepciones SET restriccion_alimenticia = 'DIETA BLANDA QA', restriccion_inicio = ?, restriccion_fin = ?
        WHERE id = ?
    `, [today, shiftDate(2), doseReception.insertId]);
    const dietsPage = await request('/guarderia/dietas');
    assert.equal(dietsPage.response.status, 200);
    assert.match(dietsPage.html, /diet-badge">GLUTEN QA/);
    assert.match(dietsPage.html, /diet-badge">DIETA BLANDA QA/, 'La restricción temporal de la receta convive con la dieta');
    assert.match(dietsPage.html, /Temporal por receta/);
    assert.doesNotMatch(dietsPage.html, /diet-badge">CACAHUATE QA/, 'Una dieta programada todavía no es instrucción activa');
    assert.match(dietsPage.html, /Programadas[\s\S]*CACAHUATE QA/);
    assert.equal((await request(`/guarderia/menores/${childId}/dietas/${dietRow.id}/evidencia`)).response.status, 200);
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    assert.equal((await request('/guarderia/dietas')).response.status, 200, 'Operación consulta las dietas');
    const operatorDiet = await request(dietUrl, { method: 'POST', fields: dietFields, files: { evidencia: pdfBlob } });
    assert.equal(operatorDiet.response.status, 403, 'Sólo administración autoriza dietas');
    assert.doesNotMatch((await request(`/guarderia/menores/${childId}`)).html, /Registrar dieta autorizada/);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);

    // HU 20: el responsable anota cuánto comió cada menor presente; cunero y comedor se distinguen por edad.
    cookie = secondStaffCookie;
    const feedingPage = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(feedingPage.html, /Registrar alimentación/);
    assert.match(feedingPage.html, /Dietas vigentes hoy/);
    assert.match(feedingPage.html, /GLUTEN QA/);
    assert.match(feedingPage.html, /DIETA BLANDA QA/);
    assert.match(feedingPage.html, new RegExp(`name="consumo_${childId}"`));
    assert.match(feedingPage.html, /Comedor/);
    const feedingUrl = `/guarderia/mis-grupos/${secondGroupId}/alimentacion`;
    const feedingToken = csrf(feedingPage.html);
    await request(feedingUrl, { method: 'POST', fields: {
        _csrf: feedingToken, tipo: 'comida', alimento: 'Sopa QA', hora: nowTime(), menor_ids: String(childId),
        [`consumo_${childId}`]: 'mitad', [`pidio_mas_${childId}`]: 'on'
    } });
    assert.equal(await countRows('alimentacion_registros'), 0, 'Sólo pide más quien terminó su ración');
    await request(feedingUrl, { method: 'POST', fields: new URLSearchParams([
        ['_csrf', feedingToken], ['tipo', 'comida'], ['alimento', 'Sopa QA'], ['hora', nowTime()],
        ['menor_ids', String(childId)], ['menor_ids', String(secondChildId)],
        [`consumo_${childId}`, 'todo'], [`consumo_${secondChildId}`, 'todo']
    ]) });
    assert.equal(await countRows('alimentacion_registros'), 0, 'Un menor ajeno o ausente invalida el registro completo');
    const meal = await request(feedingUrl, { method: 'POST', fields: {
        _csrf: feedingToken, tipo: 'comida', alimento: 'Sopa QA', hora: nowTime(), menor_ids: String(childId),
        [`consumo_${childId}`]: 'todo', [`pidio_mas_${childId}`]: 'on', [`observacion_${childId}`]: 'Repitió QA'
    } });
    assert.equal(meal.response.status, 302);
    const [[mealRow]] = await database.execute(`
        SELECT tipo, alimento, consumo, pidio_mas, lugar, cantidad_ml, observacion, registrado_por
        FROM alimentacion_registros WHERE menor_id = ? ORDER BY id DESC LIMIT 1
    `, [childId]);
    assert.deepEqual([mealRow.tipo, mealRow.alimento, mealRow.consumo, mealRow.pidio_mas, mealRow.lugar, mealRow.cantidad_ml],
        ['comida', 'SOPA QA', 'todo', 1, 'comedor', null]);
    assert.equal(mealRow.observacion, 'REPITIÓ QA');
    assert.equal(Number(mealRow.registrado_por), Number(secondStaff.id), 'La bitácora guarda quién registró');
    const afterMeal = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(afterMeal.html, /Terminó su ración/);
    assert.match(afterMeal.html, /Pidió más/);
    cookie = firstStaffCookie;
    const firstStaffToken = csrf((await request('/guarderia/mis-grupos')).html);
    const foreignMeal = await request(feedingUrl, { method: 'POST', fields: {
        _csrf: firstStaffToken, tipo: 'comida', alimento: 'Ajeno QA', hora: nowTime(), menor_ids: String(childId),
        [`consumo_${childId}`]: 'todo'
    } });
    assert.equal(foreignMeal.response.status, 404, 'Otro responsable no registra alimentación en un grupo ajeno');
    // Un bebé de seis meses come en su cunero y su toma admite mililitros.
    const [babyRoom] = await database.execute('INSERT INTO salas (nombre, cupo) VALUES (?, 5)',
        [`SALA QA ${randomBytes(4).toString('hex')}`.toUpperCase()]);
    babyRoomId = babyRoom.insertId;
    const [babyGroup] = await database.execute(`
        INSERT INTO grupos (nombre, banda_edad, sala_id, responsable_id) VALUES (?, 'BEBES', ?, ?)
    `, [`GRUPO QA ${randomBytes(4).toString('hex')}`.toUpperCase(), babyRoomId, secondStaff.id]);
    babyGroupId = babyGroup.insertId;
    const [baby] = await database.execute(`
        INSERT INTO menores (nombre, apellidos, fecha_nacimiento) VALUES ('BEBÉ QA', 'CUNERO', ?)
    `, [shiftDate(-180)]);
    babyChildId = baby.insertId;
    await database.execute('INSERT INTO inscripciones_grupo (menor_id, grupo_id) VALUES (?, ?)', [babyChildId, babyGroupId]);
    await database.execute(`
        INSERT INTO recepciones (menor_id, fecha_operativa, hora_operativa, estado, portador_nombre, portador_relacion, motivos_json)
        VALUES (?, ?, '08:15:00', 'aceptado', 'PERSONA QA', 'PRUEBA', '[]')
    `, [babyChildId, today]);
    cookie = secondStaffCookie;
    const babyPage = await request(`/guarderia/mis-grupos/${babyGroupId}`);
    assert.match(babyPage.html, /Cunero/);
    assert.match(babyPage.html, /<option value="toma" selected>/, 'En un grupo de cunero se sugiere la toma');
    await request(`/guarderia/mis-grupos/${babyGroupId}/alimentacion`, { method: 'POST', fields: {
        _csrf: csrf(babyPage.html), tipo: 'toma', alimento: 'Fórmula QA', hora: nowTime(),
        menor_ids: String(babyChildId), [`consumo_${babyChildId}`]: 'casi_todo', [`ml_${babyChildId}`]: '120'
    } });
    const [[babyMeal]] = await database.execute(
        'SELECT tipo, lugar, cantidad_ml FROM alimentacion_registros WHERE menor_id = ?', [babyChildId]);
    assert.deepEqual([babyMeal.tipo, babyMeal.lugar, babyMeal.cantidad_ml], ['toma', 'cunero', 120]);
    cookie = adminCookie;
    const feedingProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(feedingProfile.html, /Alimentación de hoy/);
    assert.match(feedingProfile.html, /SOPA QA/);

    // HU 21: el rol de enfermería sólo entra a su módulo, atiende reportes y nunca registra medicamento inyectado.
    const nurseForm = await request('/usuarios/nuevo');
    assert.match(nurseForm.html, /value="enfermeria"/);
    const nurseCreated = await request('/usuarios', { method: 'POST', fields: {
        _csrf: csrf(nurseForm.html), nombre: 'Enfermera', apellido: 'QA', email: nurseEmail, password, rol: 'enfermeria'
    } });
    assert.equal(nurseCreated.response.status, 302);
    const [[nurse]] = await database.execute('SELECT id, rol FROM usuarios WHERE email = ?', [nurseEmail]);
    assert.equal(nurse.rol, 'enfermeria');
    cookie = '';
    const nurseLoginForm = await request('/login');
    const nurseLogin = await request('/login', { method: 'POST', fields: {
        _csrf: csrf(nurseLoginForm.html), email: nurseEmail, password
    } });
    assert.equal(nurseLogin.response.status, 302);
    const nurseHome = await request('/');
    assert.match(nurseHome.html, /Ir a enfermería/);
    assert.doesNotMatch(nurseHome.html, /Registrar menor/);
    assert.equal((await request('/guarderia')).response.headers.get('location'), '/guarderia/enfermeria');
    for (const path of [`/guarderia/menores/${childId}`, '/guarderia/mis-grupos', '/guarderia/dietas', '/usuarios']) {
        assert.equal((await request(path)).response.status, 403, `Enfermería no entra a ${path}`);
    }
    const nursePanel = await request('/guarderia/enfermeria');
    assert.equal(nursePanel.response.status, 200);
    assert.match(nursePanel.html, /Reportes por atender/);
    assert.match(nursePanel.html, /FIEBRE QA/);
    assert.match(nursePanel.html, new RegExp(`reporte=${symptomRow.id}`), 'El síntoma informado a enfermería aparece pendiente');
    const nurseChildUrl = `/guarderia/enfermeria/menores/${childId}`;
    const reportPage = await request(`${nurseChildUrl}?reporte=${symptomRow.id}`);
    assert.match(reportPage.html, /Atendiendo el reporte/);
    assert.match(reportPage.html, new RegExp(`name="jornada_registro_id" value="${symptomRow.id}"`));
    assert.match(reportPage.html, /GLUTEN QA/);
    assert.match(reportPage.html, /4779999999/, 'Enfermería ve el teléfono para avisar a la familia');
    assert.match(reportPage.html, /Obligatorio: no tiene una medición/);
    const nurseToken = csrf(reportPage.html);
    const attentionUrl = `${nurseChildUrl}/atenciones`;
    const attentionFields = () => ({
        _csrf: nurseToken, jornada_registro_id: String(symptomRow.id), hora: nowTime(),
        motivo_tipo: 'sintoma', motivo: 'Fiebre QA', atencion: 'Compresas tibias QA', decision: 'regresa_grupo'
    });
    await request(attentionUrl, { method: 'POST', fields: attentionFields(), files: {} });
    assert.equal(await countRows('enfermeria_atenciones'), 0, 'Sin medición reciente, la visita exige peso y talla');
    await request(attentionUrl, { method: 'POST', fields: {
        ...attentionFields(), peso_kg: '12.4', talla_cm: '88.5',
        medicamento_nombre: 'Antipirético QA', medicamento_via: 'INTRAMUSCULAR', medicamento_dosis: '1 ML'
    }, files: {} });
    assert.equal(await countRows('enfermeria_atenciones'), 0, 'Nunca se registra medicamento inyectado');
    await request(attentionUrl, { method: 'POST', fields: {
        ...attentionFields(), peso_kg: '12.4', talla_cm: '88.5', atencion: 'Se aplicó una inyección QA'
    }, files: {} });
    assert.equal(await countRows('enfermeria_atenciones'), 0, 'La atención no puede describir una inyección');
    const attended = await request(attentionUrl, { method: 'POST', fields: {
        ...attentionFields(), peso_kg: '12.4', talla_cm: '88.5',
        medicamento_nombre: 'Paracetamol QA', medicamento_via: 'ORAL', medicamento_dosis: '2 ML'
    }, files: { evidencia: new Blob([validPhoto], { type: 'image/png' }) } });
    assert.equal(attended.response.status, 302);
    const [[attentionRow]] = await database.execute(`
        SELECT a.id, a.jornada_registro_id, a.decision, a.medicamento_via, a.registrado_por, e.mime, m.peso_kg, m.talla_cm
        FROM enfermeria_atenciones a
        LEFT JOIN enfermeria_evidencias e ON e.atencion_id = a.id
        LEFT JOIN mediciones_crecimiento m ON m.atencion_id = a.id
        WHERE a.menor_id = ? ORDER BY a.id DESC LIMIT 1
    `, [childId]);
    assert.equal(Number(attentionRow.jornada_registro_id), Number(symptomRow.id));
    assert.equal(attentionRow.decision, 'regresa_grupo');
    assert.equal(attentionRow.medicamento_via, 'ORAL');
    assert.equal(Number(attentionRow.registrado_por), Number(nurse.id));
    assert.equal(attentionRow.mime, 'image/webp');
    assert.deepEqual([Number(attentionRow.peso_kg), Number(attentionRow.talla_cm)], [12.4, 88.5]);
    await request(attentionUrl, { method: 'POST', fields: { ...attentionFields(), peso_kg: '12.4', talla_cm: '88.5' }, files: {} });
    assert.equal(await countRows('enfermeria_atenciones'), 1, 'Un reporte se atiende una sola vez');
    assert.doesNotMatch((await request('/guarderia/enfermeria')).html, new RegExp(`reporte=${symptomRow.id}`),
        'El reporte atendido sale de pendientes');
    const recentPage = await request(nurseChildUrl);
    assert.match(recentPage.html, /Medición reciente del/);
    const homeFields = {
        _csrf: nurseToken, hora: nowTime(), motivo_tipo: 'lesion', motivo: 'Golpe en la frente QA',
        atencion: 'Compresa fría QA', decision: 'familia_recoge'
    };
    await request(attentionUrl, { method: 'POST', fields: homeFields, files: {} });
    assert.equal(await countRows('enfermeria_atenciones'), 1, 'Avisar a la familia exige a quién y a qué hora');
    const sentHome = await request(attentionUrl, { method: 'POST', fields: {
        ...homeFields, familiar_avisado: 'Ana López García', aviso_hora: nowTime()
    }, files: {} });
    assert.equal(sentHome.response.status, 302);
    assert.equal(await countRows('enfermeria_atenciones'), 2, 'Con medición reciente no hace falta volver a pesar y medir');
    const [[homeRow]] = await database.execute(`
        SELECT familiar_avisado, jornada_registro_id FROM enfermeria_atenciones WHERE menor_id = ? ORDER BY id DESC LIMIT 1
    `, [childId]);
    assert.equal(homeRow.familiar_avisado, 'ANA LÓPEZ GARCÍA');
    assert.equal(homeRow.jornada_registro_id, null);
    await request(`/guarderia/enfermeria/menores/${secondChildId}/atenciones`, { method: 'POST', fields: {
        ...homeFields, decision: 'regresa_grupo', peso_kg: '11', talla_cm: '80'
    }, files: {} });
    assert.equal(await countRows('enfermeria_atenciones', secondChildId), 0, 'No se atiende a un menor sin recepción aceptada hoy');
    assert.equal((await request(`/guarderia/enfermeria/atenciones/${attentionRow.id}/evidencia`)).response.status, 200);

    // HU 22: peso y talla de control, evolución con diferencias y estado de la medición mensual.
    const measurementUrl = `${nurseChildUrl}/mediciones`;
    await request(measurementUrl, { method: 'POST', fields: { _csrf: nurseToken, peso_kg: '0.5', talla_cm: '88' } });
    assert.equal(await countRows('mediciones_crecimiento'), 1, 'Un peso fuera de rango no se guarda');
    await request(measurementUrl, { method: 'POST', fields: { _csrf: nurseToken, peso_kg: '12.6', talla_cm: '88.9' } });
    assert.equal(await countRows('mediciones_crecimiento'), 2);
    await request(`/guarderia/enfermeria/menores/${secondChildId}/mediciones`, { method: 'POST', fields: {
        _csrf: nurseToken, peso_kg: '11', talla_cm: '80'
    } });
    assert.equal(await countRows('mediciones_crecimiento', secondChildId), 0, 'Sólo se mide a menores presentes');
    const growthPage = await request(nurseChildUrl);
    assert.match(growthPage.html, /Evolución de peso y talla/);
    assert.match(growthPage.html, /12\.60 kg/);
    assert.match(growthPage.html, /\+0\.20 kg/);
    assert.match(growthPage.html, /\+0\.4 cm/);
    assert.match(growthPage.html, /Medido este mes/);
    assert.match(growthPage.html, /Visita a enfermería/);
    const panelAfter = await request('/guarderia/enfermeria');
    assert.match(panelAfter.html, /Se avisó a la familia para recogerlo/);
    cookie = secondStaffCookie;
    const staffAfterNurse = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(staffAfterNurse.html, /Atendido en enfermería/);
    assert.match(staffAfterNurse.html, /Enfermería \d{2}:\d{2}:<\/strong> se avisó a la familia/);
    assert.equal((await request(`/guarderia/menores/${childId}/enfermeria/${attentionRow.id}/evidencia`)).response.status, 403);
    cookie = adminCookie;
    assert.match((await request('/guarderia')).html, /Enfermería pidió que lo recojan/);
    const nurseProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(nurseProfile.html, /COMPRESAS TIBIAS QA/);
    assert.match(nurseProfile.html, /12\.60 kg/);
    assert.equal((await request(`/guarderia/menores/${childId}/enfermeria/${attentionRow.id}/evidencia`)).response.status, 200);

    // HU 19: al revocarla, la dieta deja de ser instrucción activa y queda en el historial.
    const revokeUrl = `/guarderia/menores/${childId}/dietas/${dietRow.id}/revocar`;
    const revokeToken = csrf(nurseProfile.html);
    await request(revokeUrl, { method: 'POST', fields: { _csrf: revokeToken } });
    assert.equal((await database.execute('SELECT revocada_at FROM dietas_especiales WHERE id = ?', [dietRow.id]))[0][0].revocada_at,
        null, 'Revocar exige motivo');
    await request(revokeUrl, { method: 'POST', fields: { _csrf: revokeToken, motivo_revocacion: 'Alta médica QA' } });
    const [[revoked]] = await database.execute('SELECT revocada_at, motivo_revocacion FROM dietas_especiales WHERE id = ?', [dietRow.id]);
    assert.ok(revoked.revocada_at);
    assert.equal(revoked.motivo_revocacion, 'ALTA MÉDICA QA');
    const dietsAfterRevoke = await request('/guarderia/dietas');
    assert.doesNotMatch(dietsAfterRevoke.html, /diet-badge">GLUTEN QA/, 'Una dieta revocada deja de ser instrucción activa');
    assert.match(dietsAfterRevoke.html, /Revocada/);

    console.log('Smoke OK: recepción, fotos, grupos, cupo, traslado, permisos del responsable, jornada, materiales, dosis, receta, historial, dietas, alimentación, enfermería y peso y talla.');
} finally {
    // Sprint 5: primero lo que depende de menores y grupos sin borrado en cascada.
    for (const id of [childId, secondChildId, babyChildId].filter(Boolean)) {
        await database.execute('DELETE FROM mediciones_crecimiento WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM enfermeria_atenciones WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM alimentacion_registros WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM dietas_especiales WHERE menor_id = ?', [id]);
    }
    if (babyChildId) await database.execute('DELETE FROM inscripciones_grupo WHERE menor_id = ?', [babyChildId]);
    if (babyChildId) await database.execute('DELETE FROM menores WHERE id = ?', [babyChildId]);
    if (babyGroupId) await database.execute('DELETE FROM grupos WHERE id = ?', [babyGroupId]);
    if (babyRoomId) await database.execute('DELETE FROM salas WHERE id = ?', [babyRoomId]);
    if (childId) await database.execute('DELETE FROM administraciones_medicamento WHERE menor_id = ?', [childId]);
    if (childId) await database.execute('DELETE FROM jornada_registros WHERE menor_id = ?', [childId]);
    if (childId) await database.execute('DELETE FROM inscripciones_grupo WHERE menor_id = ?', [childId]);
    if (secondChildId) await database.execute('DELETE FROM inscripciones_grupo WHERE menor_id = ?', [secondChildId]);
    if (childId) await database.execute('DELETE FROM menores WHERE id = ?', [childId]);
    if (secondChildId) await database.execute('DELETE FROM menores WHERE id = ?', [secondChildId]);
    if (secondGroupId) await database.execute('DELETE FROM cambios_responsable_grupo WHERE grupo_id = ?', [secondGroupId]);
    if (secondGroupId) await database.execute('DELETE FROM grupos WHERE id = ?', [secondGroupId]);
    if (groupId) await database.execute('DELETE FROM grupos WHERE id = ?', [groupId]);
    if (secondRoomId) await database.execute('DELETE FROM salas WHERE id = ?', [secondRoomId]);
    if (roomId) await database.execute('DELETE FROM salas WHERE id = ?', [roomId]);
    await database.execute('DELETE FROM usuarios WHERE email = ?', [staffEmail]);
    await database.execute('DELETE FROM usuarios WHERE email = ?', [secondStaffEmail]);
    await database.execute('DELETE FROM usuarios WHERE email = ?', [nurseEmail]);
    await database.execute('DELETE FROM usuarios WHERE email = ?', [email]);
    await database.end();
}
