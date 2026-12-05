import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';
import { localOperationTime } from '../src/guarderia/rules.js';
import { migrateAuthorizedPeople } from '../src/guarderia/schema.js';
import { addDays, addMonths, cycleEndFor, cycleLabel, cycleStartFor } from '../src/guarderia/cycle.js';
import { mondayOf } from '../src/guarderia/fees.js';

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
let waitlistChildId = null;
let ageChildId = null;
let ageRoomId = null;
let ageGroupId = null;
let cycleRoomId = null;
let cycleGroupId = null;
// Pertenencias de la semana (cobija, sábana y ropa de cambio): el primer día que asiste sin ellas no se recibe.
const BELONGINGS = { pertenencias: ['cobija', 'sabana', 'ropa_cambio'] };

// Campos de formulario como objeto o pares; un arreglo en el objeto se envía como casillas repetidas.
function formEntries(fields) {
    const pairs = Array.isArray(fields) ? fields : Object.entries(fields || {});
    return pairs.flatMap(([key, value]) => (Array.isArray(value) ? value.map((item) => [key, item]) : [[key, value]]));
}

// Guarda todas las cookies que manda el servidor (la sesión y el JWT) y quita las que el servidor borra.
function mergeCookies(current, response) {
    const jar = new Map((current ? current.split('; ') : []).map((pair) => [pair.slice(0, pair.indexOf('=')), pair]));
    for (const header of response.headers.getSetCookie()) {
        const pair = header.split(';')[0];
        const name = pair.slice(0, pair.indexOf('='));
        if (pair.endsWith('=') || /expires=Thu, 01 Jan 1970/i.test(header)) jar.delete(name);
        else jar.set(name, pair);
    }
    return [...jar.values()].join('; ');
}

async function request(path, { method = 'GET', fields, files } = {}) {
    const headers = cookie ? { Cookie: cookie } : {};
    let body;
    if (files) {
        body = new FormData();
        for (const [key, value] of formEntries(fields)) body.append(key, value);
        for (const [key, value] of Object.entries(files)) body.append(key, value);
    } else if (fields) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(formEntries(fields));
    }
    const response = await fetch(`${base}${path}`, {
        method, headers, redirect: 'manual',
        body
    });
    cookie = mergeCookies(cookie, response);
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

// Pertenencias completas de una semana: la fila de la semana y una fila por artículo (3FN).
async function insertWeekBelongings(childId, week, receivedBy) {
    const [inserted] = await database.execute(`INSERT INTO pertenencias_semana (menor_id, semana, traido_por, traido_relacion, recibido_por)
        VALUES (?, ?, 'TUTOR QA', 'MAMÁ', ?)`, [childId, week, receivedBy]);
    await database.query('INSERT INTO pertenencias_articulos (pertenencia_id, articulo) VALUES ?',
        [['cobija', 'sabana', 'ropa_cambio'].map((item) => [inserted.insertId, item])]);
}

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
    // Acceso con JWT: el inicio de sesión entrega un token httpOnly firmado con HS256 que sólo lleva el id y el rol.
    const tokenHeader = signedIn.response.headers.getSetCookie().find((header) => header.startsWith('rayuela_token='));
    assert.ok(tokenHeader, 'El inicio de sesión debe entregar el JWT');
    assert.match(tokenHeader, /HttpOnly/i);
    assert.match(tokenHeader, /SameSite=Lax/i);
    const accessToken = tokenHeader.split(';')[0].slice('rayuela_token='.length);
    const [tokenHead, tokenBody] = accessToken.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
    assert.equal(tokenHead.alg, 'HS256');
    assert.equal(tokenBody.rol, 'operador');
    assert.equal(tokenBody.email, undefined, 'El JWT no lleva datos personales');
    // La sesión sola ya no da acceso: sin el JWT, o con uno alterado para subir de rol, se vuelve al inicio de sesión.
    const sessionOnly = cookie.split('; ').filter((pair) => !pair.startsWith('rayuela_token=')).join('; ');
    assert.ok(sessionOnly.includes('mysql_node_session='), 'La sesión sigue guardando avisos y el token CSRF');
    const withoutToken = await fetch(`${base}/guarderia`, { headers: { Cookie: sessionOnly }, redirect: 'manual' });
    assert.equal(withoutToken.status, 302);
    assert.equal(withoutToken.headers.get('location'), '/login');
    const forgedBody = Buffer.from(JSON.stringify({ ...tokenBody, rol: 'administrador' })).toString('base64url');
    const forgedToken = accessToken.split('.').map((part, index) => (index === 1 ? forgedBody : part)).join('.');
    const forgedAccess = await fetch(`${base}/usuarios`, { headers: { Cookie: `${sessionOnly}; rayuela_token=${forgedToken}` }, redirect: 'manual' });
    assert.equal(forgedAccess.status, 302);
    assert.equal(forgedAccess.headers.get('location'), '/login');

    assert.equal((await request('/usuarios')).response.status, 403);
    assert.equal((await request('/usuarios/nuevo')).response.status, 403);
    assert.equal((await request('/base')).response.status, 403);

    const dashboard = await request('/guarderia');
    assert.equal(dashboard.response.status, 200);
    assert.match(dashboard.html, /Recepción de hoy/);

    const registrationForm = await request('/guarderia/menores/nuevo');
    // Preparación del Sprint 6: 2 tutores y 3 ayudantes.
    for (const field of ['tutor1_nombre', 'tutor2_telefono', 'tutor1_relacion', 'ayudante1_relacion', 'ayudante3_nombre']) {
        assert.match(registrationForm.html, new RegExp(`name="${field}"`));
    }
    assert.match(registrationForm.html, /TUTORA LEGAL/);
    assert.match(registrationForm.html, /AMIGO DE LA FAMILIA/);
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
            tutor1_nombre: 'Ana', tutor1_apellido_paterno: 'López', tutor1_telefono: '47712345', tutor1_relacion: 'MAMÁ'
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
            tutor1_nombre: 'Ana', tutor1_apellido_paterno: 'López',
            tutor1_apellido_materno: 'García', tutor1_telefono: '4771234567', tutor1_relacion: 'MAMÁ',
            tutor2_nombre: 'Luis', tutor2_apellido_paterno: 'Pérez',
            tutor2_apellido_materno: 'Ruiz', tutor2_telefono: '4772345678', tutor2_relacion: 'PAPÁ',
            ayudante1_nombre: 'Elena', ayudante1_apellido_paterno: 'Martínez',
            ayudante1_apellido_materno: 'Soto', ayudante1_telefono: '4773456789', ayudante1_relacion: 'Tía',
            ayudante2_nombre: 'Rosa', ayudante2_apellido_paterno: 'Díaz',
            ayudante2_telefono: '4774567890', ayudante2_relacion: 'ABUELA',
            ayudante3_nombre: 'Juan', ayudante3_apellido_paterno: 'Soto',
            ayudante3_telefono: '4775678901', ayudante3_relacion: 'VECINO'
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
    assert.match(childPage.html, /ROSA DÍAZ/);
    assert.match(childPage.html, /JUAN SOTO/);
    assert.match(childPage.html, /Ayudante 3/);
    assert.match(childPage.html, /AV. ÁLAMOS #12A/);
    const operatorPhoto = await request(`/guarderia/menores/${childId}/foto`, {
        method: 'POST', fields: { _csrf: csrf(childPage.html) },
        files: { foto: new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' }) }
    });
    assert.equal(operatorPhoto.response.status, 403);
    const operatorLate = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST', fields: {
            _csrf: csrf(childPage.html), portador_opcion: 'tutor1',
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
    for (const persona of ['tutor1', 'tutor2', 'ayudante1', 'ayudante3']) {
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
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/tutor1`)).response.status, 403);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    const identityPage = await request(`/guarderia/menores/${childId}`);
    assert.match(identityPage.html, /Reemplazar PDF/);
    const deletedId = await request(`/guarderia/menores/${childId}/identificaciones/ayudante1/eliminar`, {
        method: 'POST', fields: { _csrf: csrf(identityPage.html) }
    });
    assert.equal(deletedId.response.status, 302);
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/ayudante1`)).response.status, 404);
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/madre`)).response.status, 404,
        'Las rutas de la ficha de 3 personas ya no existen');
    const removedPhoto = await request(`/guarderia/menores/${childId}/foto/eliminar`, {
        method: 'POST', fields: { _csrf: csrf(photoPage.html) }
    });
    assert.equal(removedPhoto.response.status, 302);
    const [surnameRows] = await database.execute(
        `SELECT m.apellidos, m.apellido_paterno, m.apellido_materno,
                m.calle, m.numero_exterior, m.numero_interior, c.codigo_postal,
                c.nombre AS colonia, mu.nombre AS municipio, e.nombre AS estado
         FROM menores m
         JOIN colonias c ON c.id = m.colonia_id
         JOIN codigos_postales cp ON cp.codigo_postal = c.codigo_postal
         JOIN municipios mu ON mu.id = cp.municipio_id
         JOIN estados e ON e.id = mu.estado_id
         WHERE m.id = ?`, [childId]
    );
    const [peopleRows] = await database.execute(`
        SELECT id, lugar, nombre, apellido_paterno, apellido_materno, nombre_completo, relacion, telefono
        FROM autorizados_menor WHERE menor_id = ? AND baja_at IS NULL ORDER BY lugar
    `, [childId]);
    const people = Object.fromEntries(peopleRows.map((row) => [row.lugar, row]));
    assert.deepEqual(Object.keys(people), ['tutor1', 'tutor2', 'ayudante1', 'ayudante2', 'ayudante3']);
    assert.equal(surnameRows[0].apellidos, 'TEMPORAL PRUEBA');
    assert.equal(surnameRows[0].apellido_paterno, 'TEMPORAL');
    assert.equal(surnameRows[0].apellido_materno, 'PRUEBA');
    assert.equal(people.tutor1.nombre, 'ANA');
    assert.equal(people.tutor1.apellido_paterno, 'LÓPEZ');
    assert.equal(people.tutor1.apellido_materno, 'GARCÍA');
    assert.equal(people.tutor1.nombre_completo, 'ANA LÓPEZ GARCÍA');
    assert.equal(people.tutor1.telefono, '4771234567');
    assert.equal(people.tutor1.relacion, 'MAMÁ');
    assert.equal(people.ayudante1.relacion, 'TÍA');
    assert.equal(people.ayudante3.relacion, 'VECINO');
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
            tutor1_nombre: 'Ana', tutor1_apellido_paterno: 'López',
            tutor1_apellido_materno: 'García', tutor1_telefono: '4779999999', tutor1_relacion: 'MAMÁ',
            tutor2_nombre: 'Luis', tutor2_apellido_paterno: 'Pérez',
            tutor2_apellido_materno: 'Ruiz', tutor2_telefono: '4772345678', tutor2_relacion: 'PAPÁ',
            ayudante1_nombre: 'Elena', ayudante1_apellido_paterno: 'Martínez',
            ayudante1_apellido_materno: 'Soto', ayudante1_telefono: '4773456789', ayudante1_relacion: 'Tía',
            ayudante2_nombre: 'Rosa', ayudante2_apellido_paterno: 'Díaz',
            ayudante2_telefono: '4774567890', ayudante2_relacion: 'ABUELA',
            ayudante3_nombre: 'Pedro', ayudante3_apellido_paterno: 'Gil',
            ayudante3_telefono: '4776789012', ayudante3_relacion: 'VECINO'
        }
    });
    assert.equal(updated.response.status, 302);
    const [editedRows] = await database.execute('SELECT apellidos FROM menores WHERE id = ?', [childId]);
    assert.equal(editedRows[0].apellidos, 'TEMPORAL REVISADO');
    // La misma persona se actualiza en su fila; otra persona en el mismo lugar da de baja a la anterior.
    const [[editedTutor]] = await database.execute('SELECT id, telefono FROM autorizados_menor WHERE id = ?', [people.tutor1.id]);
    assert.equal(editedTutor.telefono, '4779999999');
    const [[replacedHelper]] = await database.execute('SELECT baja_at, baja_motivo FROM autorizados_menor WHERE id = ?', [people.ayudante3.id]);
    assert.ok(replacedHelper.baja_at, 'El ayudante reemplazado queda dado de baja, no se borra');
    assert.equal(replacedHelper.baja_motivo, 'REEMPLAZADO POR OTRA PERSONA');
    const [[newHelper]] = await database.execute(
        "SELECT nombre_completo FROM autorizados_menor WHERE menor_id = ? AND lugar = 'ayudante3' AND baja_at IS NULL", [childId]);
    assert.equal(newHelper.nombre_completo, 'PEDRO GIL');
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/ayudante3`)).response.status, 404,
        'La identificación de quien deja la ficha se elimina');
    assert.equal((await request(`/guarderia/menores/${childId}/identificaciones/tutor1`)).response.status, 200,
        'Actualizar el teléfono conserva la identificación de la misma persona');
    const duplicated = await request(`/guarderia/menores/${childId}/editar`, { method: 'POST', fields: {
        _csrf: csrf(editForm.html), nombre: 'Menor QA', apellido_paterno: 'Temporal', fecha_nacimiento: '2024-06-01',
        calle: 'Av. Álamos', numero_exterior: '12a', codigo_postal: '37000', colonia: 'Centro', municipio: 'León', estado: 'Guanajuato',
        tutor1_nombre: 'Ana', tutor1_apellido_paterno: 'López', tutor1_telefono: '4771234567', tutor1_relacion: 'MAMÁ',
        ayudante2_nombre: 'Ana', ayudante2_apellido_paterno: 'López', ayudante2_telefono: '4771234567', ayudante2_relacion: 'OTRO FAMILIAR'
    } });
    assert.equal(duplicated.response.status, 400);
    assert.match(duplicated.html, /misma persona/);
    // La migración de 3 a 5 autorizados ya está aplicada y no se repite al volver a arrancar.
    const migrationPool = mysql.createPool({
        host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3308),
        user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
        database: process.env.DB_NAME || 'ug', connectionLimit: 1
    });
    try {
        assert.equal((await migrateAuthorizedPeople(migrationPool)).applied, false);
    } finally {
        await migrationPool.end();
    }
    const [[migrationMark]] = await database.execute(
        "SELECT detalle FROM schema_migraciones WHERE nombre = 'autorizados_5_personas'");
    assert.match(migrationMark.detalle, /personas/);

    const beforeEnrollment = await request(`/guarderia/menores/${childId}/simular`);
    const unassigned = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST', fields: {
            _csrf: csrf(beforeEnrollment.html), fecha_simulada: today,
            hora_simulada: '08:30', portador_opcion: 'tutor1'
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
        INSERT INTO menores (nombre, apellido_paterno, fecha_nacimiento)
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
        _csrf: csrf(exhaustedForm.html), fecha_simulada: today, hora_simulada: '08:30', portador_opcion: 'tutor1'
    } });
    assert.match(exhaustedSimulation.html, /se rechazaría la recepción/);
    assert.match(exhaustedSimulation.html, /PAÑALES/);
    cookie = secondStaffCookie;
    await request(suppliesUrl, { method: 'POST', fields: {
        _csrf: journalToken, menor_id: String(childId), tipo: 'panales', dias_restantes: '5', activo: 'on'
    } });
    cookie = adminCookie;

    const simulationForm = await request(`/guarderia/menores/${childId}/simular`);
    // Pertenencias semanales: el primer día que asiste en la semana sin cobija, sábana y ropa de cambio no se recibe.
    assert.match(simulationForm.html, /data-recepcion-pertenencias="por-recibir"/);
    assert.match(simulationForm.html, /name="pertenencias" type="checkbox" value="ropa_cambio"/);
    const simulationFields = {
        _csrf: csrf(simulationForm.html), fecha_simulada: today,
        hora_simulada: '08:30', portador_nombre: 'Vecina QA',
        portador_opcion: 'otro', portador_relacion: 'Vecina', gafete_invitado: 'INV-1'
    };
    const noBelongings = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST', fields: { ...simulationFields, pertenencias: ['cobija', 'sabana'] }
    });
    assert.match(noBelongings.html, /se rechazaría la recepción/);
    assert.match(noBelongings.html, /Faltan las pertenencias de la semana: Ropa de cambio\./);
    const simulation = await request(`/guarderia/menores/${childId}/simular`, {
        method: 'POST',
        fields: { ...simulationFields, ...BELONGINGS }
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
            hora_simulada: '08:30', portador_opcion: 'tutor1',
            pendientes_entregados: pendingId, ...BELONGINGS
        }
    });
    assert.match(pendingSimulation.html, /se aceptaría la recepción/);
    const [pendingAfterSimulation] = await database.execute(
        'SELECT resuelto FROM pendientes_menor WHERE id = ?', [pendingId]
    );
    assert.equal(pendingAfterSimulation[0].resuelto, 0, 'La simulación no resuelve materiales');

    // Reposo por enfermedad: salió enfermo el día hábil anterior; para regresar la recepción exige el justificante.
    let previousWeekday = addDays(today, -1);
    while ([0, 6].includes(new Date(`${previousWeekday}T00:00:00Z`).getUTCDay())) previousWeekday = addDays(previousWeekday, -1);
    const [firstLeave] = await database.execute(
        'INSERT INTO reposos_enfermedad (menor_id, inicio) VALUES (?, ?)', [childId, previousWeekday]);
    const receptionForm = await request(`/guarderia/menores/${childId}/recepciones/nueva`);
    assert.equal(receptionForm.response.status, 200);
    assert.match(receptionForm.html, /data-recepcion-reposo/);
    assert.match(receptionForm.html, /name="justificante_medico"/);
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
    // Los motivos viven en recepcion_motivos, una fila por motivo y en el orden en que se registraron (3FN).
    const reasonsOf = async (receptionId) => (await database.execute(
        'SELECT motivo FROM recepcion_motivos WHERE recepcion_id = ? ORDER BY orden', [receptionId]))[0].map((row) => row.motivo);
    const [[rejectedWithoutCertificate]] = await database.execute(
        'SELECT id FROM recepciones WHERE menor_id = ? ORDER BY id DESC LIMIT 1', [childId]);
    const rejectedReasons = await reasonsOf(rejectedWithoutCertificate.id);
    assert.ok(rejectedReasons.some((reason) => /JUSTIFICANTE MÉDICO O EL ALTA/.test(reason)));
    assert.ok(rejectedReasons.some((reason) => /FALTAN LAS PERTENENCIAS DE LA SEMANA/.test(reason)));
    const delivered = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST', fields: {
            _csrf: csrf(retryForm.html), portador_opcion: 'tutor1',
            pendientes_entregados: pendingId, ...BELONGINGS, pertenencias_otro: 'Peluche QA',
            ...(lateNow ? { permitir_tarde_prueba: 'on', motivo_atraso: 'Tráfico de prueba' } : {})
        },
        files: { justificante_medico: new Blob([validPhoto], { type: 'image/png' }) }
    });
    assert.equal(delivered.response.status, 302);
    const [pendingAfterReception] = await database.execute(
        'SELECT resuelto FROM pendientes_menor WHERE id = ?', [pendingId]
    );
    assert.equal(pendingAfterReception[0].resuelto, 1, 'El material entregado debe quedar resuelto');
    const [deliveredAttempt] = await database.execute(
        'SELECT id, estado, llegada_tardia, motivo_atraso FROM recepciones WHERE menor_id = ? ORDER BY id DESC LIMIT 1', [childId]
    );
    assert.doesNotMatch((await reasonsOf(deliveredAttempt[0].id)).join(' | '), /PAÑALES QA/);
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
    const firstReceptionAccepted = deliveredAttempt[0].estado === 'aceptado';
    if (firstReceptionAccepted) {
        // Con el justificante termina el reposo y quedan registradas las pertenencias con quien lo llevó.
        const [[acceptedReception]] = await database.execute(
            "SELECT id, portador_nombre FROM recepciones WHERE menor_id = ? AND estado = 'aceptado' ORDER BY id DESC LIMIT 1", [childId]);
        const [[closedFirstLeave]] = await database.execute(`
            SELECT DATE_FORMAT(fin, '%Y-%m-%d') AS fin, cierre, justificante_mime, alta_recepcion_id
            FROM reposos_enfermedad WHERE id = ?`, [firstLeave.insertId]);
        assert.deepEqual([closedFirstLeave.fin, closedFirstLeave.cierre, closedFirstLeave.justificante_mime, Number(closedFirstLeave.alta_recepcion_id)],
            [today, 'alta', 'image/webp', Number(acceptedReception.id)]);
        const certificateUrl = `/guarderia/menores/${childId}/reposos/${firstLeave.insertId}/justificante`;
        const certificate = await request(certificateUrl);
        assert.equal(certificate.response.status, 200);
        assert.match(certificate.response.headers.get('content-type'), /image\/webp/);
        await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
        assert.equal((await request(certificateUrl)).response.status, 403, 'Sólo administración consulta el justificante');
        await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
        const [[weekBelongings]] = await database.execute(`
            SELECT DATE_FORMAT(p.semana, '%Y-%m-%d') AS semana, p.recepcion_id, p.otro, p.traido_por, p.devuelto_at,
                   (SELECT GROUP_CONCAT(pa.articulo ORDER BY pa.articulo + 0) FROM pertenencias_articulos pa
                    WHERE pa.pertenencia_id = p.id) AS articulos
            FROM pertenencias_semana p WHERE p.menor_id = ?`, [childId]);
        assert.deepEqual([weekBelongings.semana, Number(weekBelongings.recepcion_id), weekBelongings.articulos, weekBelongings.otro, weekBelongings.traido_por, weekBelongings.devuelto_at],
            [mondayOf(today), Number(acceptedReception.id), 'cobija,sabana,ropa_cambio', 'PELUCHE QA', acceptedReception.portador_nombre, null]);
        const belongingsProfile = await request(`/guarderia/menores/${childId}`);
        assert.match(belongingsProfile.html, /data-pertenencias-ficha="recibidas"/);
        assert.match(belongingsProfile.html, /Cobija, Sábana, Ropa de cambio, PELUCHE QA/);
        assert.doesNotMatch(belongingsProfile.html, /data-reposo="activo"/);
    }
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
    if (firstReceptionAccepted) assert.match(medicalForm.html, /data-recepcion-pertenencias="recibidas"/, 'Las pertenencias se piden una vez por semana');
    // Recepción precargada: propone (y deja seleccionada) a quien lo trajo en las visitas recientes.
    assert.match(medicalForm.html, /data-recepcion-propuesta="tutor1"/);
    assert.match(medicalForm.html, /id="portador_tutor1" value="tutor1" checked/);
    assert.match(medicalForm.html, /La última vez lo trajo <strong>ANA LÓPEZ GARCÍA<\/strong>/);
    if (firstReceptionAccepted) {
        // La semana siguiente ofrece marcar de un clic las pertenencias de siempre, sin marcarlas solas.
        const nextWeek = await request(`/guarderia/menores/${childId}/simular`, { method: 'POST', fields: {
            _csrf: csrf(medicalForm.html), fecha_simulada: addDays(today, 7), hora_simulada: '08:30', portador_opcion: 'tutor1'
        } });
        assert.match(nextWeek.html, new RegExp(`data-pertenencias-habituales="${mondayOf(today)}"`));
        assert.match(nextWeek.html, /data-articulos="cobija,sabana,ropa_cambio" data-otro="PELUCHE QA"/);
        assert.doesNotMatch(nextWeek.html, /id="pertenencia_cobija" name="pertenencias" type="checkbox" value="cobija" checked/);
    }
    const medicalAttempt = await request(`/guarderia/menores/${childId}/recepciones`, {
        method: 'POST',
        fields: {
            _csrf: csrf(medicalForm.html),
            portador_opcion: 'ayudante1', portador_nombre: 'Nombre alterado',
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
               r.medicamento_cantidad_numero, r.medicamento_presentacion, r.medicamento_dosis, r.medicamento_cantidad,
               (SELECT GROUP_CONCAT(DATE_FORMAT(h.hora, '%H:%i') ORDER BY h.hora SEPARATOR ', ')
                FROM recepcion_medicamento_horarios h WHERE h.recepcion_id = r.id) AS medicamento_horario,
               EXISTS(SELECT 1 FROM recepcion_recetas_pdf p WHERE p.recepcion_id = r.id) AS pdf
        FROM recepciones r WHERE r.menor_id = ? ORDER BY r.id DESC LIMIT 1
    `, [childId]);
    assert.equal(Number(documentRows[0].medicamento_dosis_cantidad), 5);
    assert.equal(documentRows[0].medicamento_dosis_unidad, 'ML');
    assert.equal(Number(documentRows[0].medicamento_cantidad_numero), 1);
    assert.equal(documentRows[0].medicamento_presentacion, 'FRASCO');
    assert.equal(documentRows[0].medicamento_horario, '08:30, 14:00');
    assert.equal(documentRows[0].medicamento_dosis, '5 ML', 'La dosis en texto se deriva del número y la unidad');
    assert.equal(documentRows[0].medicamento_cantidad, '1 FRASCO');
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
        childId, today, '08:45:00', 'rechazado', 'Persona QA', 'Prueba'
    ]);
    const [fillerInsert] = await database.execute(`
        INSERT INTO recepciones
            (menor_id, fecha_operativa, hora_operativa, estado,
             portador_nombre, portador_relacion)
        VALUES ${filler.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
    `, filler.flat());
    await database.query('INSERT INTO recepcion_motivos (recepcion_id, orden, motivo) VALUES ?',
        [filler.map((row, index) => [fillerInsert.insertId + index, 1, 'Intento de prueba'])]);
    const secondPage = await request(`/guarderia/menores/${childId}?pagina=2`);
    assert.equal(secondPage.response.status, 200);
    assert.match(secondPage.html, /Página 2 de 2/);

    // HU 17: el responsable registra una dosis indicada y no puede asentarla dos veces.
    const [doseReception] = await database.execute(`
        INSERT INTO recepciones
            (menor_id, fecha_operativa, hora_operativa, estado, portador_nombre, portador_relacion,
             medicamento_nombre, medicamento_via, medicamento_dosis_cantidad, medicamento_dosis_unidad,
             medicamento_inicio, medicamento_fin, medicamento_entregado, dosificador_entregado)
        VALUES (?, ?, '08:10:00', 'aceptado', 'PERSONA QA', 'PRUEBA',
                'PARACETAMOL QA', 'ORAL', 2, 'ML', ?, ?, TRUE, TRUE)
    `, [childId, today, today, today]);
    await database.execute("INSERT INTO recepcion_medicamento_horarios (recepcion_id, hora) VALUES (?, '00:00')",
        [doseReception.insertId]);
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
        INSERT INTO menores (nombre, apellido_paterno, fecha_nacimiento) VALUES ('BEBÉ QA', 'CUNERO', ?)
    `, [shiftDate(-180)]);
    babyChildId = baby.insertId;
    await database.execute('INSERT INTO inscripciones_grupo (menor_id, grupo_id) VALUES (?, ?)', [babyChildId, babyGroupId]);
    await database.execute(`
        INSERT INTO recepciones (menor_id, fecha_operativa, hora_operativa, estado, portador_nombre, portador_relacion)
        VALUES (?, ?, '08:15:00', 'aceptado', 'PERSONA QA', 'PRUEBA')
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
    const nurseCookie = cookie;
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

    // Reposo por enfermedad (segundo audio, min 12:21–12:31): la familia lo recogió enfermo. Avisa quién, por qué
    // medio y qué días no vendrá; cada día hábil sin aviso es una falta y a la tercera del ciclo se cita a la familia.
    const [[homeAttention]] = await database.execute(
        "SELECT id FROM enfermeria_atenciones WHERE menor_id = ? AND decision = 'familia_recoge' ORDER BY id DESC LIMIT 1", [childId]);
    const [[sickLeave]] = await database.execute(
        "SELECT id, atencion_id, DATE_FORMAT(inicio, '%Y-%m-%d') AS inicio FROM reposos_enfermedad WHERE menor_id = ? AND fin IS NULL", [childId]);
    assert.ok(sickLeave, 'Si la familia lo recoge enfermo, queda en reposo');
    if (firstReceptionAccepted) assert.equal(Number(sickLeave.atencion_id), Number(homeAttention.id));
    assert.match(nurseProfile.html, /data-reposo="activo"/);
    assert.match(nurseProfile.html, /data-chip-reposo/);
    const absenceNoticeUrl = `/guarderia/menores/${childId}/avisos-inasistencia`;
    const leaveToken = csrf(nurseProfile.html);
    const absenceFields = { _csrf: leaveToken, aviso_persona: 'tutor1', aviso_medio: 'telefono', aviso_desde: addDays(today, 1), aviso_hasta: addDays(today, 2) };
    await request(absenceNoticeUrl, { method: 'POST', fields: { ...absenceFields, aviso_desde: sickLeave.inicio } });
    assert.equal(await countRows('avisos_inasistencia'), 0, 'El aviso es para los días posteriores a la salida');
    await request(absenceNoticeUrl, { method: 'POST', fields: { ...absenceFields, aviso_medio: '' } });
    assert.equal(await countRows('avisos_inasistencia'), 0, 'El aviso dice por qué medio avisó la familia');
    const absenceSaved = await request(absenceNoticeUrl, { method: 'POST', fields: { ...absenceFields, aviso_observacion: 'Sigue con fiebre QA' } });
    assert.equal(absenceSaved.response.status, 302);
    const [[absenceRow]] = await database.execute(
        "SELECT persona_lugar, medio, observacion, DATE_FORMAT(desde, '%Y-%m-%d') AS desde FROM avisos_inasistencia WHERE menor_id = ?", [childId]);
    assert.deepEqual([absenceRow.persona_lugar, absenceRow.medio, absenceRow.observacion, absenceRow.desde],
        ['tutor1', 'telefono', 'SIGUE CON FIEBRE QA', addDays(today, 1)]);
    cookie = secondStaffCookie;
    assert.equal((await request(absenceNoticeUrl, { method: 'POST', fields: absenceFields })).response.status, 403, 'El responsable no registra avisos de la familia');
    cookie = adminCookie;
    const leaveSimulation = (extra) => request(`/guarderia/menores/${childId}/simular`, { method: 'POST', fields: {
        _csrf: leaveToken, fecha_simulada: addDays(today, 1), hora_simulada: '08:30', portador_opcion: 'tutor1', ...BELONGINGS, ...extra
    } });
    assert.match((await leaveSimulation({})).html, /para regresar debe presentar el justificante médico o el alta/);
    assert.doesNotMatch((await leaveSimulation({ justificante_presentado: 'on' })).html, /para regresar debe presentar el justificante/);
    // Dos semanas de reposo sin aviso suman más de tres faltas: la recepción pide la cita con la familia.
    await database.execute('UPDATE reposos_enfermedad SET inicio = ? WHERE id = ?', [addDays(today, -14), sickLeave.id]);
    let leaveProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(leaveProfile.html, /data-reposo-faltas>/);
    assert.match(leaveProfile.html, /data-reposo-cita-requerida/);
    assert.match(leaveProfile.html, /data-chip-cita-faltas/);
    assert.match(leaveProfile.html, /data-reposo-aviso="[0-9]+"/);
    assert.match((await leaveSimulation({ justificante_presentado: 'on' })).html, /faltas sin aviso en el ciclo: administración debe registrar la cita/);
    // En el inicio, el aviso nombra al menor (o cuenta cuántos, si hay más de uno con la cita pendiente).
    assert.match((await request('/')).html, /(acumula \d+|menores acumulan tres o más) faltas sin aviso: no se reciben? hasta registrar la cita/);
    const absenceClosing = await request(`/guarderia/cierre?fecha=${previousWeekday}`);
    assert.match(absenceClosing.html, /data-cierre-seccion="faltas-sin-aviso"/);
    const meetingUrl = `/guarderia/menores/${childId}/cita-faltas`;
    const meetingFields = { _csrf: csrf(leaveProfile.html), cita_fecha: today, cita_con_quien: 'Ana López QA', cita_acuerdo: 'Avisará cada falta por teléfono QA' };
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    assert.equal((await request(meetingUrl, { method: 'POST', fields: meetingFields })).response.status, 403, 'Sólo administración registra la cita');
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    await request(meetingUrl, { method: 'POST', fields: { ...meetingFields, cita_acuerdo: '' } });
    assert.equal(await countRows('citas_faltas'), 0, 'La cita exige el acuerdo');
    assert.equal((await request(meetingUrl, { method: 'POST', fields: meetingFields })).response.status, 302);
    const [[meetingRow]] = await database.execute('SELECT faltas, ciclo, con_quien, acuerdo FROM citas_faltas WHERE menor_id = ?', [childId]);
    assert.ok(Number(meetingRow.faltas) >= 3);
    assert.deepEqual([meetingRow.ciclo, meetingRow.con_quien, meetingRow.acuerdo], [cycleLabel(today), 'ANA LÓPEZ QA', 'AVISARÁ CADA FALTA POR TELÉFONO QA']);
    leaveProfile = await request(`/guarderia/menores/${childId}`);
    assert.doesNotMatch(leaveProfile.html, /data-reposo-cita-requerida/);
    assert.match(leaveProfile.html, /data-reposo-ultima-cita/);
    assert.doesNotMatch((await leaveSimulation({ justificante_presentado: 'on' })).html, /administración debe registrar la cita/);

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

    // Sprint 6 · entrega del menor (HU 23 a HU 28). El menor sigue presente con medicamento y aviso de enfermería.
    const deliveryTime = localOperationTime().time;
    const afterHours = deliveryTime > '16:00:00';
    const earlyPickup = deliveryTime < '15:00:00';
    // Varias casillas con el mismo nombre (avisos comunicados) se envían como pares repetidos.
    const formPairs = (fields) => Object.entries(fields)
        .flatMap(([key, value]) => (Array.isArray(value) ? value.map((item) => [key, item]) : [[key, value]]));
    cookie = adminCookie;
    const exitList = await request('/guarderia/salida');
    assert.equal(exitList.response.status, 200);
    assert.match(exitList.html, /Salida de hoy/);
    assert.match(exitList.html, new RegExp(`data-salida="${childId}"`));
    assert.match(exitList.html, new RegExp(`data-salida="${babyChildId}"`));
    assert.match(exitList.html, /Enfermería pidió que lo recojan/);
    assert.match(exitList.html, /Devolver medicamento/);
    // Entrega precargada: un botón por cada persona que hoy puede recogerlo (un ayudante sólo con aviso del tutor).
    assert.match(exitList.html, new RegExp(`href="/guarderia/menores/${childId}/entrega\\?receptor=tutor1" data-entregar-a="tutor1"`));
    assert.doesNotMatch(exitList.html, new RegExp(`/guarderia/menores/${childId}/entrega\\?receptor=ayudante3"`));
    // Lista de emergencia: los presentes con su grupo para todo el personal; cada responsable ve sólo sus grupos.
    const emergencyList = await request('/guarderia/emergencia');
    assert.equal(emergencyList.response.status, 200);
    assert.match(emergencyList.html, new RegExp(`data-emergencia-menor="${childId}"`));
    // Cierre del día: con menores sin entregar, la casilla de entregas queda pendiente y bloquea.
    const closingBefore = await request('/guarderia/cierre');
    assert.equal(closingBefore.response.status, 200);
    assert.match(closingBefore.html, /data-cierre-check="entregas" data-estado="bloquea"/);
    assert.match(closingBefore.html, /data-cierre-seccion="por-entregar"/);
    cookie = secondStaffCookie;
    assert.equal((await request('/guarderia/salida')).response.status, 403, 'El responsable no entrega menores');
    assert.match((await request('/guarderia/emergencia')).html, new RegExp(`data-emergencia-menor="${childId}"`), 'El responsable ve a los presentes de su grupo');
    assert.equal((await request('/guarderia/cierre')).response.status, 403, 'El responsable no cierra el día');
    cookie = firstStaffCookie;
    assert.doesNotMatch((await request('/guarderia/emergencia')).html, new RegExp(`data-emergencia-menor="${childId}"`), 'Otro responsable no ve grupos ajenos');
    cookie = nurseCookie;
    assert.equal((await request(`/guarderia/menores/${childId}/entrega`)).response.status, 403, 'Enfermería no entrega menores');
    assert.match((await request('/guarderia/emergencia')).html, new RegExp(`data-emergencia-menor="${childId}"`), 'Enfermería ve la lista completa');
    cookie = adminCookie;

    // HU 24: restricción documentada para el tutor 2; sin documento de respaldo no se registra.
    const [[fatherRow]] = await database.execute(
        "SELECT id FROM autorizados_menor WHERE menor_id = ? AND lugar = 'tutor2' AND baja_at IS NULL", [childId]);
    const restrictionUrl = `/guarderia/menores/${childId}/restricciones`;
    const restrictionProfile = await request(`/guarderia/menores/${childId}`);
    assert.match(restrictionProfile.html, /Registrar restricción documentada/);
    const restrictionFields = {
        _csrf: csrf(restrictionProfile.html), autorizado_id: String(fatherRow.id),
        motivo: 'Orden judicial QA', documento: 'Expediente QA 123/2026', fecha_inicio: today
    };
    await request(restrictionUrl, { method: 'POST', fields: restrictionFields, files: {} });
    assert.equal(await countRows('restricciones_autorizado'), 0, 'Sin documento de respaldo no hay restricción');
    await request(restrictionUrl, { method: 'POST', fields: restrictionFields, files: { documento_archivo: pdfBlob } });
    const [[restrictionRow]] = await database.execute(`
        SELECT r.id, r.motivo, d.mime FROM restricciones_autorizado r
        JOIN restricciones_documentos d ON d.restriccion_id = r.id WHERE r.menor_id = ?
    `, [childId]);
    assert.equal(restrictionRow.motivo, 'ORDEN JUDICIAL QA');
    assert.equal(restrictionRow.mime, 'application/pdf');
    assert.equal((await request(`${restrictionUrl}/${restrictionRow.id}/documento`)).response.status, 200);

    // El personal de salida (operador) ve la restricción, pero no la registra ni descarga su documento.
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    const operatorRestriction = await request(`/guarderia/menores/${childId}`);
    assert.match(operatorRestriction.html, /Restricción vigente/);
    assert.doesNotMatch(operatorRestriction.html, /Registrar restricción documentada/);
    assert.equal((await request(`${restrictionUrl}/${restrictionRow.id}/documento`)).response.status, 403);
    assert.equal((await request(restrictionUrl, { method: 'POST', fields: restrictionFields,
        files: { documento_archivo: pdfBlob } })).response.status, 403);

    // HU 25: avisos del día del menor, sin datos de otros menores.
    const deliveryUrl = `/guarderia/menores/${childId}/entrega`;
    let deliveryPage = await request(deliveryUrl);
    assert.equal(deliveryPage.response.status, 200);
    assert.match(deliveryPage.html, /Avisos del día/);
    assert.match(deliveryPage.html, /Enfermería pidió que lo recojan/);
    assert.match(deliveryPage.html, /No se entrega a <strong>LUIS PÉREZ RUIZ<\/strong>/);
    assert.match(deliveryPage.html, /PARACETAMOL QA/);
    assert.doesNotMatch(deliveryPage.html, /BEBÉ QA|OTRO QA/, 'El resumen de salida no revela a otros menores');
    const noticeKeys = [...deliveryPage.html.matchAll(/data-aviso="([a-z]+)"/g)].map((match) => match[1]);
    for (const key of ['enfermeria', 'medicion', 'incidentes', 'actividades', 'alimentacion', 'medicamento']) {
        assert.ok(noticeKeys.includes(key), `El resumen de salida incluye ${key}`);
    }
    // Peso y talla medidos hoy, con la diferencia respecto a la medición anterior (segundo audio, min 13:56–14:01).
    assert.match(deliveryPage.html, /Pesó 12\.60 kg y midió 88\.9 cm \(\+0\.20 kg y \+0\.4 cm desde la medición anterior\)/);
    // Entrega precargada: sin entregas anteriores ni aviso no propone a nadie; la persona elegida en la salida queda
    // seleccionada, salvo que tenga una restricción vigente.
    assert.doesNotMatch(deliveryPage.html, /data-entrega-propuesta=/);
    const chosenPage = await request(`${deliveryUrl}?receptor=tutor1`);
    assert.match(chosenPage.html, /data-entrega-propuesta="tutor1" data-motivo="salida"/);
    assert.match(chosenPage.html, /id="receptor_tutor1" value="tutor1" checked/);
    assert.match(chosenPage.html, /Elegiste en la salida a <strong>ANA LÓPEZ GARCÍA<\/strong>/);
    const restrictedChoice = await request(`${deliveryUrl}?receptor=tutor2`);
    assert.doesNotMatch(restrictedChoice.html, /data-entrega-propuesta=/);
    assert.doesNotMatch(restrictedChoice.html, /id="receptor_tutor2" value="tutor2" checked/);

    // HU 28: después de las 16:00 se documenta primero el retraso; avisado y justificado usa 1 de 3 oportunidades.
    if (afterHours) {
        const lateDelivery = await request(`/guarderia/menores/${childId}/recogida-tardia`, { method: 'POST', fields: {
            _csrf: csrf(deliveryPage.html), aviso_familia: 'si', aviso_por: 'Ana López García',
            aviso_hora_familia: '15:45', justificacion: 'Tráfico QA', justificada: 'on'
        } });
        assert.equal(lateDelivery.response.status, 302);
        const [[lateRow]] = await database.execute('SELECT oportunidad_numero FROM recogidas_tardias WHERE menor_id = ?', [childId]);
        assert.equal(lateRow.oportunidad_numero, 1);
        deliveryPage = await request(deliveryUrl);
    }

    // HU 23: sólo a una persona autorizada, sin restricción y, si es ayudante, con aviso del tutor.
    const deliveryToken = csrf(deliveryPage.html);
    const fullDelivery = {
        _csrf: deliveryToken, identidad_verificada: 'on', acuse_recibido: 'on',
        medicamento_devuelto: 'on', dosificador_devuelto: 'on',
        motivo_anticipada: 'Enfermería pidió que lo recojan', avisos_comunicados: noticeKeys
    };
    const deliver = (fields) => request(deliveryUrl, { method: 'POST', fields: formPairs({ ...fullDelivery, ...fields }) });
    const restrictedPickup = await deliver({ receptor: 'tutor2' });
    assert.equal(restrictedPickup.response.status, 400);
    assert.match(restrictedPickup.html, /LUIS PÉREZ RUIZ tiene una restricción vigente/);
    assert.match((await deliver({ receptor: 'madre' })).html, /personas autorizadas/);
    assert.match((await deliver({ receptor: 'ayudante2' })).html, /tutor avisó hoy/);
    const noticeUrl = `${deliveryUrl}/aviso`;
    const noticeFields = { _csrf: deliveryToken, aviso_ayudante: 'ayudante3', aviso_medio: 'llamada', aviso_hora: '13:30' };
    await request(noticeUrl, { method: 'POST', fields: { ...noticeFields, aviso_tutor: 'tutor2' } });
    assert.equal(await countRows('avisos_recogida'), 0, 'Un tutor con restricción no autoriza a un ayudante');
    await request(noticeUrl, { method: 'POST', fields: { ...noticeFields, aviso_tutor: 'tutor1' } });
    assert.equal(await countRows('avisos_recogida'), 1);
    const noticedPage = await request(deliveryUrl);
    assert.match(noticedPage.html, /Hoy recoge: PEDRO GIL/);
    // Con el aviso del tutor, la entrega abre con ese ayudante y la salida lo ofrece primero.
    assert.match(noticedPage.html, /data-entrega-propuesta="ayudante3" data-motivo="aviso"/);
    assert.match(noticedPage.html, /id="receptor_ayudante3" value="ayudante3" checked/);
    const noticedExit = await request('/guarderia/salida');
    assert.match(noticedExit.html, new RegExp(`/guarderia/menores/${childId}/entrega\\?receptor=ayudante3" data-entregar-a="ayudante3" data-propuesta`));
    assert.doesNotMatch(noticedExit.html, new RegExp(`/guarderia/menores/${childId}/entrega\\?receptor=tutor2"`), 'Con restricción vigente no se ofrece');
    assert.match((await deliver({ receptor: 'ayudante2' })).html, /lo recoge PEDRO GIL; a nadie más se le entrega/);

    // HU 25 y 26: sin avisos comunicados, devolución de medicamento y acuse no se entrega.
    const incompleteDelivery = await deliver({
        receptor: 'ayudante3', avisos_comunicados: [], medicamento_devuelto: '', acuse_recibido: '', identidad_verificada: ''
    });
    assert.equal(incompleteDelivery.response.status, 400);
    assert.match(incompleteDelivery.html, /Marca cada aviso del día/);
    assert.match(incompleteDelivery.html, /devolución del medicamento/);
    assert.match(incompleteDelivery.html, /acuse de recibido/);
    assert.match(incompleteDelivery.html, /identificación oficial/);
    if (earlyPickup) {
        assert.match((await deliver({ receptor: 'ayudante3', motivo_anticipada: '' })).html, /salida anticipada/);
    }
    assert.equal(await countRows('entregas'), 0);

    // HU 27: la entrega registra hora, persona, personal y cierra la jornada; no admite una segunda salida.
    const deliveredChild = await deliver({ receptor: 'ayudante3' });
    assert.equal(deliveredChild.response.status, 302);
    assert.equal(deliveredChild.response.headers.get('location'), '/guarderia/salida');
    const [[deliveryRow]] = await database.execute(`
        SELECT receptor_tipo, receptor_nombre, receptor_relacion, horario, motivo_anticipada, aviso_recogida_id,
               medicamento_devuelto, dosificador_devuelto, acuse_recibido, identidad_verificada,
               identificacion_en_expediente, entregado_por, recogida_tardia_id, id
        FROM entregas WHERE menor_id = ?
    `, [childId]);
    assert.equal(deliveryRow.receptor_tipo, 'ayudante');
    assert.equal(deliveryRow.receptor_nombre, 'PEDRO GIL');
    assert.equal(deliveryRow.receptor_relacion, 'VECINO');
    assert.equal(deliveryRow.horario, afterHours ? 'tardia' : (earlyPickup ? 'anticipada' : 'ordinaria'));
    assert.equal(deliveryRow.motivo_anticipada, earlyPickup && !afterHours ? 'ENFERMERÍA PIDIÓ QUE LO RECOJAN' : null);
    assert.ok(deliveryRow.aviso_recogida_id, 'La entrega a un ayudante enlaza el aviso del tutor');
    assert.equal(Boolean(deliveryRow.recogida_tardia_id), afterHours);
    assert.deepEqual([deliveryRow.medicamento_devuelto, deliveryRow.dosificador_devuelto,
        deliveryRow.acuse_recibido, deliveryRow.identidad_verificada], [1, 1, 1, 1]);
    assert.equal(deliveryRow.identificacion_en_expediente, 0, 'El ayudante nuevo aún no tiene identificación en expediente');
    assert.ok(deliveryRow.entregado_por);
    // Los avisos comunicados viven en entrega_avisos, una fila por aviso (3FN).
    const [savedNotices] = await database.execute(
        'SELECT clave, elementos FROM entrega_avisos WHERE entrega_id = ? ORDER BY orden', [deliveryRow.id]);
    assert.deepEqual(savedNotices.map((item) => item.clave).sort(), [...noticeKeys].sort());
    assert.ok(savedNotices.every((item) => Number(item.elementos) > 0), 'Cada aviso guarda cuántos elementos se comunicaron');
    const secondExit = await deliver({ receptor: 'tutor1' });
    assert.equal(secondExit.response.status, 400);
    assert.match(secondExit.html, /ya se entregó hoy/);
    assert.equal(await countRows('entregas'), 1);

    // Al entregarlo deja de estar presente: recepción, salida, ficha, responsable y enfermería lo reflejan.
    const exitAfter = await request('/guarderia/salida');
    assert.match(exitAfter.html, /Entregados hoy/);
    assert.match(exitAfter.html, /PEDRO GIL/);
    assert.doesNotMatch(exitAfter.html, new RegExp(`data-salida="${childId}"`));
    assert.match((await request('/guarderia')).html, new RegExp(`data-estado="entregado" data-search="[^"]* ${childId}"`));
    const profileAfterExit = await request(`/guarderia/menores/${childId}`);
    assert.match(profileAfterExit.html, /Lo recogió <strong>PEDRO GIL<\/strong>/);
    // Historial de entregas (segundo audio): queda en la ficha y su reporte muestra quién recogió.
    assert.match(profileAfterExit.html, /data-entrega-historial/);
    assert.match(profileAfterExit.html, new RegExp(`data-entrega="${today}"`));
    const deliveryReport = await request(`/guarderia/menores/${childId}/entregas/${today}`);
    assert.equal(deliveryReport.response.status, 200);
    assert.match(deliveryReport.html, /data-entrega-receptor><strong>PEDRO GIL<\/strong>/);
    assert.equal((await request(`/guarderia/menores/${childId}/entregas/2000-01-01`)).response.status, 404);
    // Credencial con QR (primer audio): ya entregado hoy, la credencial abre su ficha; un código ajeno vuelve a la lista.
    const code = `GDR-${String(childId).padStart(6, '0')}`;
    const credentialPage = await request(`/guarderia/menores/${childId}/credencial`);
    assert.equal(credentialPage.response.status, 200);
    assert.match(credentialPage.html, new RegExp(`data-credencial="${code}"`));
    assert.match(credentialPage.html, /<svg[^>]*viewBox/);
    const scanned = await request(`/guarderia/credencial?codigo=${code}`);
    assert.equal(scanned.response.status, 302);
    assert.equal(scanned.response.headers.get('location'), `/guarderia/menores/${childId}`);
    assert.equal((await request('/guarderia/credencial?codigo=XYZ-1')).response.headers.get('location'), '/guarderia');
    cookie = secondStaffCookie;
    assert.equal((await request(`/guarderia/menores/${childId}/credencial`)).response.status, 403, 'El responsable no imprime credenciales');
    const groupAfterExit = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(groupAfterExit.html, /Entregado · \d{2}:\d{2}/);
    const journalBeforeExit = await countRows('jornada_registros');
    await request(journalUrl, { method: 'POST', files: {}, fields: {
        _csrf: csrf(groupAfterExit.html), menor_id: String(childId), tipo: 'actividad',
        hora: nowTime(), descripcion: 'Después de la salida QA'
    } });
    assert.equal(await countRows('jornada_registros'), journalBeforeExit, 'Un menor entregado ya no admite registros de jornada');
    cookie = nurseCookie;
    assert.match((await request(nurseChildUrl)).html, /ya se entregó/);
    cookie = adminCookie;

    // HU 28: sin aviso de la familia se exige el reporte; el caso canalizado se entrega al DIF con folio.
    const babyDeliveryUrl = `/guarderia/menores/${babyChildId}/entrega`;
    let babyDelivery = await request(babyDeliveryUrl);
    assert.match(babyDelivery.html, /La ficha no tiene personas autorizadas/);
    const lateUrl = `/guarderia/menores/${babyChildId}/recogida-tardia`;
    const lateFields = {
        _csrf: csrf(babyDelivery.html), aviso_familia: 'no',
        reporte_descripcion: 'Nadie contestó QA', reporte_hora: '16:30', canalizar_dif: 'on'
    };
    if (!afterHours) {
        const operatorLateTest = await request(lateUrl, { method: 'POST', fields: { ...lateFields, recogida_tardia_prueba: 'on' } });
        assert.equal(operatorLateTest.response.status, 403, 'La recogida tardía de prueba es sólo del administrador');
        await request(lateUrl, { method: 'POST', fields: lateFields });
        assert.equal(await countRows('recogidas_tardias', babyChildId), 0, 'Antes de las 16:00 no hay recogida tardía real');
    }
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    const lateTestFlag = afterHours ? {} : { recogida_tardia_prueba: 'on' };
    await request(lateUrl, { method: 'POST', fields: { ...lateFields, ...lateTestFlag, justificacion: 'Sin aviso QA' } });
    assert.equal(await countRows('recogidas_tardias', babyChildId), 0, 'Sin aviso no hay justificación: primero va el aviso');
    await request(lateUrl, { method: 'POST', fields: { ...lateFields, ...lateTestFlag, reporte_descripcion: '' } });
    assert.equal(await countRows('recogidas_tardias', babyChildId), 0, 'Sin aviso se exige el reporte');
    await request(lateUrl, { method: 'POST', fields: { ...lateFields, ...lateTestFlag } });
    const [[babyLate]] = await database.execute(
        'SELECT oportunidad_numero, canalizar_dif, prueba FROM recogidas_tardias WHERE menor_id = ?', [babyChildId]);
    assert.deepEqual([babyLate.oportunidad_numero, babyLate.canalizar_dif, babyLate.prueba], [null, 1, afterHours ? 0 : 1]);
    babyDelivery = await request(babyDeliveryUrl);
    assert.match(babyDelivery.html, /caso canalizado/);
    const babyKeys = [...babyDelivery.html.matchAll(/data-aviso="([a-z]+)"/g)].map((match) => match[1]);
    assert.ok(babyKeys.includes('alimentacion'), 'La toma del cunero se comunica al entregar');
    const difDelivery = await request(babyDeliveryUrl, { method: 'POST', fields: formPairs({
        _csrf: csrf(babyDelivery.html), receptor: 'dif', dif_funcionario: 'Lic. QA Mora', dif_folio: 'DIF-QA-1',
        identidad_verificada: 'on', acuse_recibido: 'on', avisos_comunicados: babyKeys
    }) });
    assert.equal(difDelivery.response.status, 302);
    const [[difRow]] = await database.execute(
        'SELECT receptor_tipo, receptor_nombre, horario, dif_folio, recogida_tardia_id FROM entregas WHERE menor_id = ?', [babyChildId]);
    assert.deepEqual([difRow.receptor_tipo, difRow.receptor_nombre, difRow.horario, difRow.dif_folio],
        ['dif', 'LIC. QA MORA', 'tardia', 'DIF-QA-1']);
    assert.ok(difRow.recogida_tardia_id);

    // HU 24: al revocarla con motivo, la restricción queda en el historial.
    const revokeRestrictionProfile = await request(`/guarderia/menores/${childId}`);
    const revokeRestrictionUrl = `${restrictionUrl}/${restrictionRow.id}/revocar`;
    await request(revokeRestrictionUrl, { method: 'POST', fields: { _csrf: csrf(revokeRestrictionProfile.html) } });
    assert.equal((await database.execute('SELECT revocada_at FROM restricciones_autorizado WHERE id = ?', [restrictionRow.id]))[0][0].revocada_at,
        null, 'Revocar una restricción exige motivo');
    await request(revokeRestrictionUrl, { method: 'POST', fields: {
        _csrf: csrf(revokeRestrictionProfile.html), motivo_revocacion: 'Nueva resolución QA'
    } });
    const [[revokedRestriction]] = await database.execute(
        'SELECT revocada_at, motivo_revocacion FROM restricciones_autorizado WHERE id = ?', [restrictionRow.id]);
    assert.ok(revokedRestriction.revocada_at);
    assert.equal(revokedRestriction.motivo_revocacion, 'NUEVA RESOLUCIÓN QA');
    assert.match((await request(`/guarderia/menores/${childId}`)).html, /data-restriccion="revocada"/);

    // Una ficha migrada con el nombre anterior sin separar lo conserva al guardar sin capturar datos nuevos.
    await database.execute(`
        INSERT INTO autorizados_menor (menor_id, lugar, nombre_completo, relacion, origen)
        VALUES (?, 'tutor1', 'NOMBRE ANTERIOR QA', 'MAMÁ', 'madre')
    `, [secondChildId]);
    const legacyEdit = await request(`/guarderia/menores/${secondChildId}/editar`);
    assert.match(legacyEdit.html, /Nombre guardado en la ficha anterior: <strong>NOMBRE ANTERIOR QA<\/strong>/);
    const legacySaved = await request(`/guarderia/menores/${secondChildId}/editar`, { method: 'POST', fields: {
        _csrf: csrf(legacyEdit.html), nombre: 'Otro QA', apellido_paterno: 'Cupo', fecha_nacimiento: '2024-07-01',
        tutor1_relacion: 'MAMÁ'
    } });
    assert.equal(legacySaved.response.status, 302);
    const [[legacyRow]] = await database.execute(
        "SELECT nombre_completo FROM autorizados_menor WHERE menor_id = ? AND lugar = 'tutor1' AND baja_at IS NULL", [secondChildId]);
    assert.equal(legacyRow.nombre_completo, 'NOMBRE ANTERIOR QA');

    // Sprint 7 · HU 29 a HU 33: cuotas, baja con acuse, lista de espera, reingreso y egreso por edad.
    cookie = adminCookie;
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);
    const [[adminUser]] = await database.execute('SELECT id FROM usuarios WHERE email = ?', [email]);
    const profileUrl = `/guarderia/menores/${childId}`;
    const feesUrl = `/guarderia/menores/${childId}/cuotas`;
    // Su inscripción vigente empezó tres semanas antes de esta: se cobran 4 semanas de 500 pesos.
    await database.execute('UPDATE inscripciones_grupo SET inicio_at = ? WHERE menor_id = ? AND fin_at IS NULL',
        [`${addDays(mondayOf(today), -21)} 08:00:00`, childId]);
    let profile7 = await request(profileUrl);
    assert.match(profile7.html, /Continuidad del servicio/);
    assert.match(profile7.html, /data-form-baja="baja"/);
    assert.match(profile7.html, /data-cuota-estado="adeudo"/);
    const paymentsTotal = async () => Number((await database.execute(
        'SELECT COALESCE(SUM(importe), 0) AS total FROM pagos_cuota WHERE menor_id = ? AND anulado_at IS NULL', [childId]))[0][0].total);

    // Documentos de inscripción (segundo audio, min 35:04–35:24): administración los sube y el operador sólo ve si faltan.
    const documentCount = async () => Number((await database.execute(
        'SELECT COUNT(*) AS n FROM documentos_menor WHERE menor_id = ?', [childId]))[0][0].n);
    assert.match(profile7.html, /data-documentos/);
    assert.match(profile7.html, /data-documento="acta_nacimiento" data-estado="pendiente"/);
    assert.match(profile7.html, /data-expediente="incompleto"/);
    assert.match(profile7.html, /Expediente incompleto: 5 documentos/);
    const documentUrl = `${profileUrl}/documentos/acta_nacimiento`;
    await request(documentUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html) },
        files: { documento: new Blob([Buffer.from('no es un documento')], { type: 'text/plain' }) } });
    assert.equal(await documentCount(), 0, 'Sólo se aceptan imágenes o PDF');
    await request(documentUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html) }, files: { documento: pdfBlob } });
    await request(`${profileUrl}/documentos/curp`, { method: 'POST', fields: { _csrf: csrf(profile7.html) },
        files: { documento: new Blob([validPhoto], { type: 'image/png' }) } });
    const [[documentRow]] = await database.execute(`
        SELECT mime, DATE_FORMAT(entregado_el, '%Y-%m-%d') AS entregado_el, registrado_por
        FROM documentos_menor WHERE menor_id = ? AND tipo = 'acta_nacimiento'
    `, [childId]);
    assert.deepEqual([documentRow.mime, documentRow.entregado_el], ['application/pdf', today]);
    assert.equal(await documentCount(), 2);
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-documento="acta_nacimiento" data-estado="entregado"/);
    assert.match(profile7.html, /data-documento="curp" data-estado="entregado"/);
    assert.match(profile7.html, /Expediente incompleto: 3 documentos/);
    const documentFile = await request(documentUrl);
    assert.equal(documentFile.response.status, 200);
    assert.match(documentFile.response.headers.get('content-type'), /application\/pdf/);
    assert.equal(documentFile.response.headers.get('cache-control'), 'private, no-store');
    assert.equal((await request(`${profileUrl}/documentos/pasaporte`)).response.status, 404, 'Sólo los documentos del catálogo');
    await request(`${profileUrl}/documentos/curp/eliminar`, { method: 'POST', fields: { _csrf: csrf(profile7.html) } });
    assert.equal(await documentCount(), 1);
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-documento="curp" data-estado="pendiente"/);

    // HU 32: el operador ve sólo el aviso, sin montos, y no entra al control de cuotas.
    await database.execute("UPDATE usuarios SET rol = 'operador' WHERE email = ?", [email]);
    const operatorProfile = await request(profileUrl);
    assert.match(operatorProfile.html, /Adeudo de cuotas: pasar a administración/);
    assert.doesNotMatch(operatorProfile.html, /Pagos y prórrogas/);
    assert.match(operatorProfile.html, /data-documento="acta_nacimiento" data-estado="entregado"/, 'El operador ve qué documentos faltan');
    assert.doesNotMatch(operatorProfile.html, /\/documentos\/acta_nacimiento"/, 'El operador no abre ni sube documentos');
    assert.equal((await request(documentUrl)).response.status, 403, 'Los documentos son sólo de administración');
    assert.doesNotMatch(operatorProfile.html, /data-form-baja-programada/);
    for (const url of ['/guarderia/cuotas', feesUrl, '/guarderia/bajas', '/guarderia/lista-espera', '/guarderia/cambio-ciclo']) {
        assert.equal((await request(url)).response.status, 403, `${url} es sólo del administrador`);
    }
    assert.equal((await request(`${profileUrl}/baja`, { method: 'POST', fields: { _csrf: csrf(operatorProfile.html) } })).response.status, 403);
    await database.execute("UPDATE usuarios SET rol = 'administrador' WHERE email = ?", [email]);

    let feesPage = await request(feesUrl);
    assert.equal(feesPage.response.status, 200);
    assert.match(feesPage.html, /data-semanas-cubiertas>0 \/ 4/);
    await request(`${feesUrl}/pagos`, { method: 'POST', fields: { _csrf: csrf(feesPage.html), importe: 'abc', fecha_pago: today } });
    assert.equal(await paymentsTotal(), 0, 'Un importe inválido no se registra');
    await request(`${feesUrl}/pagos`, { method: 'POST', fields: { _csrf: csrf(feesPage.html), importe: '1500', fecha_pago: today, referencia: 'Recibo QA 1' } });
    assert.equal(await paymentsTotal(), 1500);
    feesPage = await request(feesUrl);
    assert.match(feesPage.html, /data-semanas-cubiertas>3 \/ 4/);
    assert.match(feesPage.html, /data-cuota-estado="adeudo"/);
    const extensionUrl = `${feesUrl}/prorrogas`;
    await request(extensionUrl, { method: 'POST', fields: { _csrf: csrf(feesPage.html), plazo: addDays(today, 7), motivo_prorroga: '' } });
    assert.equal(await countRows('prorrogas_cuota'), 0, 'La prórroga exige motivo');
    await request(extensionUrl, { method: 'POST', fields: { _csrf: csrf(feesPage.html), plazo: addDays(today, 7), motivo_prorroga: 'Paga el resto la próxima semana QA' } });
    const [[extensionRow]] = await database.execute(
        "SELECT importe_adeudado, semanas_adeudadas, DATE_FORMAT(plazo, '%Y-%m-%d') AS plazo, aprobada_por FROM prorrogas_cuota WHERE menor_id = ?", [childId]);
    assert.deepEqual([Number(extensionRow.importe_adeudado), extensionRow.semanas_adeudadas, extensionRow.plazo, Number(extensionRow.aprobada_por)],
        [500, 1, addDays(today, 7), Number(adminUser.id)]);
    await request(extensionUrl, { method: 'POST', fields: { _csrf: csrf(feesPage.html), plazo: addDays(today, 9), motivo_prorroga: 'Otra QA' } });
    assert.equal(await countRows('prorrogas_cuota'), 1, 'No se apila una segunda prórroga vigente');
    assert.match((await request(feesUrl)).html, /data-cuota-estado="prorroga"/);
    await request(`${feesUrl}/pagos`, { method: 'POST', fields: { _csrf: csrf(feesPage.html), importe: '500', fecha_pago: today } });
    assert.match((await request(feesUrl)).html, /data-cuota-estado="al_corriente"/);
    const [[lastPayment]] = await database.execute('SELECT id FROM pagos_cuota WHERE menor_id = ? ORDER BY id DESC LIMIT 1', [childId]);
    await request(`${feesUrl}/pagos/${lastPayment.id}/anular`, { method: 'POST', fields: { _csrf: csrf(feesPage.html) } });
    assert.equal(await paymentsTotal(), 2000, 'Anular un pago exige motivo');
    await request(`${feesUrl}/pagos/${lastPayment.id}/anular`, { method: 'POST', fields: { _csrf: csrf(feesPage.html), motivo_anulacion: 'Importe duplicado QA' } });
    assert.equal(await paymentsTotal(), 1500);
    feesPage = await request(feesUrl);
    assert.match(feesPage.html, /Anulado el .*IMPORTE DUPLICADO QA/);
    assert.match(feesPage.html, /data-cuota-estado="prorroga"/, 'Con la prórroga vigente no aparece como adeudo');
    assert.match((await request('/guarderia/cuotas')).html, new RegExp(`data-cuota-menor="${childId}" data-cuota-estado="prorroga"`));

    // Baja programada con aviso previo (segundo audio, min 28:02–28:39: expulsión con 15 días): sigue asistiendo hasta la fecha.
    const scheduleUrl = `${profileUrl}/baja-programada`;
    const activeSchedules = async () => Number((await database.execute(
        'SELECT COUNT(*) AS n FROM bajas_programadas WHERE menor_id = ? AND cancelada_at IS NULL AND baja_id IS NULL', [childId]))[0][0].n);
    const [[noticeMark]] = await database.execute('SELECT COALESCE(MAX(id), 0) AS id FROM avisos_responsable');
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-form-baja-programada/);
    const scheduleToken = csrf(profile7.html);
    await request(scheduleUrl, { method: 'POST', fields: { _csrf: scheduleToken, fecha_efectiva: today, motivo_baja: 'expulsion' } });
    assert.equal(await activeSchedules(), 0, 'La baja programada exige una fecha futura');
    await request(scheduleUrl, { method: 'POST', fields: {
        _csrf: scheduleToken, fecha_efectiva: addDays(today, 15), motivo_baja: 'expulsion', detalle_baja: 'Conducta QA'
    } });
    assert.equal(await activeSchedules(), 1);
    await request(scheduleUrl, { method: 'POST', fields: { _csrf: scheduleToken, fecha_efectiva: addDays(today, 20), motivo_baja: 'voluntaria' } });
    assert.equal(await activeSchedules(), 1, 'No hay dos bajas programadas vigentes');
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-baja-programada="vigente"/);
    assert.match(profile7.html, /data-chip-baja-programada/);
    assert.doesNotMatch(profile7.html, /data-baja-activa/, 'Hasta la fecha sigue inscrito');
    assert.match((await request('/guarderia/bajas')).html, new RegExp(`data-baja-programada-menor="${childId}"`));
    assert.match((await request('/guarderia')).html, /data-lista-baja-programada/);
    const [[scheduleNoticeRow]] = await database.execute(
        "SELECT responsable_id, mensaje FROM avisos_responsable WHERE menor_id = ? AND tipo = 'baja' AND id > ? ORDER BY id DESC LIMIT 1", [childId, noticeMark.id]);
    assert.equal(Number(scheduleNoticeRow.responsable_id), Number(secondStaff.id));
    assert.match(scheduleNoticeRow.mensaje, /dejará de asistir .* baja programada/);
    assert.doesNotMatch(scheduleNoticeRow.mensaje, /EXPULS|CONDUCTA/, 'El aviso al responsable no lleva el motivo');
    await request(`${scheduleUrl}/cancelar`, { method: 'POST', fields: { _csrf: scheduleToken } });
    assert.equal(await activeSchedules(), 1, 'Cancelar exige el motivo');
    await request(`${scheduleUrl}/cancelar`, { method: 'POST', fields: { _csrf: scheduleToken, motivo_cancelacion: 'La familia habló con dirección QA' } });
    assert.equal(await activeSchedules(), 0);
    assert.doesNotMatch((await request(profileUrl)).html, /data-baja-programada="vigente"/);
    // Al llegar la fecha, la recepción la rechaza hasta registrar la baja con el acuse, que cierra la programada.
    await request(scheduleUrl, { method: 'POST', fields: {
        _csrf: scheduleToken, fecha_efectiva: addDays(today, 15), motivo_baja: 'expulsion', detalle_baja: 'Conducta QA'
    } });
    await database.execute('UPDATE bajas_programadas SET fecha_efectiva = ? WHERE menor_id = ? AND cancelada_at IS NULL AND baja_id IS NULL', [today, childId]);
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-baja-programada="vencida"/);
    const dueSimulation = await request(`${profileUrl}/simular`, { method: 'POST', fields: {
        _csrf: csrf(profile7.html), fecha_simulada: today, hora_simulada: '08:30', portador_opcion: 'tutor1'
    } });
    assert.match(dueSimulation.html, /se rechazaría la recepción/);
    assert.match(dueSimulation.html, /baja programada que tuvo efecto el/);
    // Los avisos de la baja programada ya se revisaron: se quitan para que HU 29 y HU 30 cuenten sólo los suyos.
    await database.execute('DELETE FROM avisos_responsable WHERE menor_id = ? AND id > ?', [childId, noticeMark.id]);

    // Pertenencias semanales (min 27:40–27:55): se devuelven el viernes, o el siguiente día que asiste, desde Mis
    // grupos; administración ve la trazabilidad de la semana. Las de la semana pasada ya debían devolverse.
    const pendingBelongings = async () => Number((await database.execute(
        'SELECT COUNT(*) AS n FROM pertenencias_semana WHERE menor_id = ? AND devuelto_at IS NULL', [childId]))[0][0].n);
    const lastWeek = addDays(mondayOf(today), -7);
    const [movedBelongings] = await database.execute(
        'UPDATE pertenencias_semana SET semana = ? WHERE menor_id = ? AND devuelto_at IS NULL', [lastWeek, childId]);
    if (!movedBelongings.affectedRows) {
        await insertWeekBelongings(childId, lastWeek, adminUser.id);
    }
    const belongingsOverview = await request(`/guarderia/pertenencias?semana=${today}`);
    assert.equal(belongingsOverview.response.status, 200);
    assert.match(belongingsOverview.html, new RegExp(`data-pertenencias-anterior="${childId}"`));
    assert.match(belongingsOverview.html, new RegExp(`data-pertenencias-menor="${childId}" data-estado="sin-registro"`));
    assert.match((await request(`/guarderia/pertenencias?semana=${lastWeek}`)).html, new RegExp(`data-pertenencias-menor="${childId}" data-estado="por-devolver"`));
    assert.match((await request('/guarderia/cierre')).html, /data-cierre-check="pertenencias" data-estado="aviso"/);
    cookie = secondStaffCookie;
    assert.equal((await request('/guarderia/pertenencias')).response.status, 403, 'El responsable devuelve desde Mis grupos');
    const returnPage = await request(`/guarderia/mis-grupos/${secondGroupId}`);
    assert.match(returnPage.html, new RegExp(`data-devolver-pertenencias="${childId}"`));
    const returnUrl = `/guarderia/mis-grupos/${secondGroupId}/pertenencias/${childId}/devolver`;
    await request(returnUrl, { method: 'POST', fields: { _csrf: csrf(returnPage.html), devuelto_persona: 'tutor9' } });
    assert.equal(await pendingBelongings(), 1, 'La devolución dice a quién se entregaron');
    const returned = await request(returnUrl, { method: 'POST', fields: {
        _csrf: csrf(returnPage.html), devuelto_persona: 'tutor1', devolucion_observacion: 'Sábana manchada QA'
    } });
    assert.equal(returned.response.status, 302);
    assert.equal(await pendingBelongings(), 0);
    const [[returnedRow]] = await database.execute(
        'SELECT devuelto_en, devuelto_a, devolucion_observacion, devuelto_por FROM pertenencias_semana WHERE menor_id = ? AND semana = ?', [childId, lastWeek]);
    assert.deepEqual([returnedRow.devuelto_en, returnedRow.devolucion_observacion, Number(returnedRow.devuelto_por)],
        ['semana', 'SÁBANA MANCHADA QA', Number(secondStaff.id)]);
    assert.ok(returnedRow.devuelto_a);
    assert.doesNotMatch((await request(`/guarderia/mis-grupos/${secondGroupId}`)).html, new RegExp(`data-devolver-pertenencias="${childId}"`));
    cookie = adminCookie;
    // Las de esta semana siguen en la guardería: la baja exige marcarlas como devueltas al tutor del acuse.
    await insertWeekBelongings(childId, mondayOf(today), adminUser.id);

    // HU 29: baja con motivo y acuse; termina la inscripción, avisa al responsable sin el motivo y bloquea la recepción.
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-baja-pertenencias/);
    const withdrawUrl = `${profileUrl}/baja`;
    const withdrawalCount = async (id = childId) => Number((await database.execute(
        'SELECT COUNT(*) AS total FROM bajas_menor WHERE menor_id = ?', [id]))[0][0].total);
    await request(withdrawUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), motivo_baja: 'preescolar', acuse_persona: 'tutor1' } });
    assert.equal(await withdrawalCount(), 0, 'Sin el acuse no hay baja');
    await request(withdrawUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), motivo_baja: 'otro', acuse_persona: 'tutor1', acuse_baja: 'on' } });
    assert.equal(await withdrawalCount(), 0, 'Otro motivo exige el detalle');
    const withdrawalFields = { _csrf: csrf(profile7.html), motivo_baja: 'preescolar', detalle_baja: 'Entra al kínder QA', acuse_persona: 'tutor1', acuse_baja: 'on' };
    await request(withdrawUrl, { method: 'POST', fields: withdrawalFields });
    assert.equal(await withdrawalCount(), 0, 'La baja exige devolver las pertenencias que quedaban');
    const withdrawn = await request(withdrawUrl, { method: 'POST', fields: { ...withdrawalFields, pertenencias_devueltas: 'on' } });
    assert.equal(withdrawn.response.status, 302);
    assert.equal(await pendingBelongings(), 0);
    const [[withdrawalBelongings]] = await database.execute(
        'SELECT devuelto_en FROM pertenencias_semana WHERE menor_id = ? AND semana = ?', [childId, mondayOf(today)]);
    assert.equal(withdrawalBelongings.devuelto_en, 'baja');
    const [[leaveAfterWithdrawal]] = await database.execute('SELECT cierre FROM reposos_enfermedad WHERE id = ?', [sickLeave.id]);
    assert.equal(leaveAfterWithdrawal.cierre, 'baja', 'La baja termina el reposo por enfermedad');
    assert.equal(await activeSchedules(), 0, 'La baja con acuse cierra la baja programada');
    assert.ok((await database.execute('SELECT baja_id FROM bajas_programadas WHERE menor_id = ? AND cancelada_at IS NULL', [childId]))[0][0].baja_id);
    const [[withdrawalRow]] = await database.execute(`
        SELECT tipo, motivo, detalle, DATE_FORMAT(fecha_baja, '%Y-%m-%d') AS fecha_baja, acuse_aceptado, acuse_nombre,
               grupo_id, registrada_por, reingreso_at
        FROM bajas_menor WHERE menor_id = ?
    `, [childId]);
    assert.deepEqual([withdrawalRow.tipo, withdrawalRow.motivo, withdrawalRow.detalle, withdrawalRow.fecha_baja, withdrawalRow.acuse_aceptado],
        ['baja', 'preescolar', 'ENTRA AL KÍNDER QA', today, 1]);
    assert.equal(Number(withdrawalRow.grupo_id), Number(secondGroupId));
    assert.equal(Number(withdrawalRow.registrada_por), Number(adminUser.id));
    assert.ok(withdrawalRow.acuse_nombre);
    const [[endedEnrollment]] = await database.execute(
        'SELECT COUNT(*) AS activas, MAX(motivo_fin) AS motivo FROM inscripciones_grupo WHERE menor_id = ? AND (fin_at IS NULL OR motivo_fin LIKE ?)', [childId, 'BAJA:%']);
    assert.equal(endedEnrollment.motivo, 'BAJA: CAMBIO A PREESCOLAR (KÍNDER)');
    assert.equal(Number((await database.execute('SELECT COUNT(*) AS n FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL', [childId]))[0][0].n), 0);
    const [[staffNotice]] = await database.execute(
        "SELECT id, responsable_id, mensaje FROM avisos_responsable WHERE menor_id = ? AND tipo = 'baja'", [childId]);
    assert.equal(Number(staffNotice.responsable_id), Number(secondStaff.id));
    assert.match(staffNotice.mensaje, /ya no asistirá/);
    assert.doesNotMatch(staffNotice.mensaje, /PREESCOLAR|KÍNDER/, 'El aviso al responsable no lleva el motivo');
    await request(withdrawUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), motivo_baja: 'voluntaria', acuse_persona: 'tutor1', acuse_baja: 'on' } });
    assert.equal(await withdrawalCount(), 1, 'No hay dos bajas abiertas');
    profile7 = await request(profileUrl);
    assert.match(profile7.html, /data-baja-activa="baja"/);
    assert.match(profile7.html, /data-form-reingreso/);
    assert.doesNotMatch(profile7.html, /Evaluar recepción/);
    assert.doesNotMatch((await request('/guarderia')).html, new RegExp(`data-search="[^"]* ${childId}"`), 'Un menor dado de baja sale de la lista del día');
    assert.match((await request('/guarderia/bajas')).html, /data-baja="baja"/);
    const simulateUrl = `${profileUrl}/simular`;
    const simulated = await request(simulateUrl, { method: 'POST', fields: {
        _csrf: csrf(profile7.html), fecha_simulada: today, hora_simulada: '08:30', portador_opcion: 'tutor1'
    } });
    assert.match(simulated.html, /se rechazaría la recepción/);
    assert.match(simulated.html, /dado de baja desde el/);
    await request(`${profileUrl}/grupo`, { method: 'POST', fields: { _csrf: csrf(profile7.html), grupo_id: String(secondGroupId) } });
    assert.equal(Number((await database.execute('SELECT COUNT(*) AS n FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL', [childId]))[0][0].n),
        0, 'Un menor dado de baja vuelve sólo por reingreso');
    // El responsable recibe el aviso y lo marca como enterado.
    cookie = secondStaffCookie;
    let staffHomeGroups = await request('/guarderia/mis-grupos');
    assert.match(staffHomeGroups.html, /data-aviso-responsable="baja"/);
    await request(`/guarderia/mis-grupos/avisos/${staffNotice.id}/enterado`, { method: 'POST', fields: { _csrf: csrf(staffHomeGroups.html) } });
    assert.ok((await database.execute('SELECT leido_at FROM avisos_responsable WHERE id = ?', [staffNotice.id]))[0][0].leido_at);
    staffHomeGroups = await request('/guarderia/mis-grupos');
    assert.doesNotMatch(staffHomeGroups.html, /data-aviso-responsable="baja"/);
    assert.equal((await request('/guarderia/cuotas')).response.status, 403);
    cookie = nurseCookie;
    assert.equal((await request('/guarderia/bajas')).response.status, 403);
    cookie = adminCookie;

    // HU 31: preinscripción y lista de espera; HU 30: el reingreso respeta la fila.
    let waitPage = await request('/guarderia/lista-espera');
    assert.equal(waitPage.response.status, 200);
    const toddlerBirth = addMonths(today, -27);
    const waitFields = (overrides = {}) => ({
        _csrf: csrf(waitPage.html), nacido: 'si', fecha_nacimiento: toddlerBirth, menor_nombre: 'Espera QA',
        menor_apellido_paterno: 'Fila', contacto_nombre: 'Marta', contacto_apellido_paterno: 'Fila',
        contacto_relacion: 'MAMÁ', contacto_telefono: '4779990001', grupo_id: String(secondGroupId), turno: 'matutino',
        ...overrides
    });
    const requestRow = async (contact) => (await database.execute(`
        SELECT id, estado, nacido, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento, menor_id, turno
        FROM solicitudes_espera WHERE grupo_id IN (?, ?) AND contacto_nombre = ? ORDER BY id DESC LIMIT 1
    `, [secondGroupId, babyGroupId, contact]))[0][0];
    await request('/guarderia/lista-espera', { method: 'POST', fields: waitFields({ contacto_telefono: '123' }) });
    assert.equal(await requestRow('MARTA'), undefined, 'El teléfono de contacto exige 10 dígitos');
    await request('/guarderia/lista-espera', { method: 'POST', fields: waitFields() });
    const firstRequest = await requestRow('MARTA');
    assert.deepEqual([firstRequest.estado, firstRequest.nacido, firstRequest.turno], ['en_espera', 1, 'matutino']);
    await request('/guarderia/lista-espera', { method: 'POST', fields: waitFields({ contacto_nombre: 'Lucía', menor_nombre: 'Segunda QA', contacto_telefono: '4779990002' }) });
    const secondRequest = await requestRow('LUCÍA');
    const reentryUrl = `${profileUrl}/reingreso`;
    await request(reentryUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), grupo_id: String(secondGroupId), observacion_reingreso: 'Regresa QA' } });
    assert.equal((await database.execute('SELECT reingreso_at FROM bajas_menor WHERE menor_id = ?', [childId]))[0][0].reingreso_at,
        null, 'Con familias en espera que ya pueden ocupar el lugar, el reingreso no se salta la fila');
    // Reserva de un bebé por nacer: desde cuatro meses antes del nacimiento previsto.
    const unbornFields = waitFields({ nacido: 'no', fecha_nacimiento: addMonths(today, 5), menor_nombre: '', menor_apellido_paterno: '',
        contacto_nombre: 'Paola', contacto_telefono: '4779990003', grupo_id: String(babyGroupId) });
    await request('/guarderia/lista-espera', { method: 'POST', fields: unbornFields });
    assert.equal(await requestRow('PAOLA'), undefined, 'Más de cuatro meses antes del nacimiento no se reserva');
    await request('/guarderia/lista-espera', { method: 'POST', fields: { ...unbornFields, fecha_nacimiento: addMonths(today, 3) } });
    const unbornRequest = await requestRow('PAOLA');
    assert.deepEqual([unbornRequest.estado, unbornRequest.nacido], ['en_espera', 0]);
    const offersFor = async (requestId) => (await database.execute(`
        SELECT resultado, DATE_FORMAT(vence_el, '%Y-%m-%d') AS vence_el FROM ofertas_vacante WHERE solicitud_id = ? ORDER BY id
    `, [requestId]))[0];
    const offerUrl = (group) => `/guarderia/lista-espera/grupos/${group}/ofrecer`;
    await request(offerUrl(babyGroupId), { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.equal((await offersFor(unbornRequest.id)).length, 0, 'Un bebé por nacer no recibe vacante');
    await request(`/guarderia/lista-espera/${unbornRequest.id}/nacimiento`, { method: 'POST', fields: {
        _csrf: csrf(waitPage.html), fecha_nacimiento: addDays(today, -10), menor_nombre: 'Bebé QA', menor_apellido_paterno: 'Fila'
    } });
    const bornRequest = await requestRow('PAOLA');
    assert.deepEqual([bornRequest.nacido, bornRequest.fecha_nacimiento], [1, addDays(today, -10)]);
    await request(offerUrl(babyGroupId), { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.equal((await offersFor(unbornRequest.id)).length, 0, 'Antes de los 30 días no se ofrece vacante');
    // La vacante va al primero de la fila; si la rechaza pierde su turno y pasa al siguiente.
    await request(offerUrl(secondGroupId), { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.deepEqual(await offersFor(firstRequest.id), [{ resultado: 'pendiente', vence_el: addDays(today, 3) }]);
    assert.equal((await requestRow('MARTA')).estado, 'vacante_ofrecida');
    assert.equal((await offersFor(secondRequest.id)).length, 0);
    waitPage = await request('/guarderia/lista-espera');
    assert.match(waitPage.html, new RegExp(`data-solicitud="${firstRequest.id}" data-estado="vacante_ofrecida"`));
    await request(`/guarderia/lista-espera/${firstRequest.id}/rechazar`, { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.equal((await requestRow('MARTA')).estado, 'rechazada');
    assert.equal((await offersFor(firstRequest.id))[0].resultado, 'rechazada');
    await request(offerUrl(secondGroupId), { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.equal((await offersFor(secondRequest.id))[0].resultado, 'pendiente');
    // Aceptó: se completa la ficha precargada y en la misma transacción queda inscrito en el grupo ofrecido.
    const acceptedForm = await request(`/guarderia/menores/nuevo?solicitud=${secondRequest.id}`);
    assert.equal(acceptedForm.response.status, 200);
    assert.match(acceptedForm.html, new RegExp(`data-solicitud-espera="${secondRequest.id}"`));
    assert.match(acceptedForm.html, /value="SEGUNDA QA"/);
    assert.match(acceptedForm.html, /value="LUCÍA"/);
    const enrolledFromList = await request('/guarderia/menores', { method: 'POST', fields: {
        _csrf: csrf(acceptedForm.html), solicitud_id: String(secondRequest.id), nombre: 'Segunda QA', apellido_paterno: 'Fila',
        fecha_nacimiento: toddlerBirth, calle: 'Av. Álamos', numero_exterior: '14', codigo_postal: '37000',
        colonia: 'Centro', municipio: 'León', estado: 'Guanajuato',
        tutor1_nombre: 'Lucía', tutor1_apellido_paterno: 'Fila', tutor1_telefono: '4779990002', tutor1_relacion: 'MAMÁ'
    } });
    assert.equal(enrolledFromList.response.status, 302);
    waitlistChildId = Number(enrolledFromList.response.headers.get('location').split('/').pop());
    assert.ok(waitlistChildId);
    const enrolledRequest = await requestRow('LUCÍA');
    assert.deepEqual([enrolledRequest.estado, Number(enrolledRequest.menor_id)], ['inscrita', waitlistChildId]);
    assert.equal((await offersFor(secondRequest.id))[0].resultado, 'aceptada');
    const [[listEnrollment]] = await database.execute('SELECT grupo_id FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL', [waitlistChildId]);
    assert.equal(Number(listEnrollment.grupo_id), Number(secondGroupId));
    // Una vacante sin respuesta en 3 días vence y la solicitud pierde su turno; mientras está vigente aparta el cupo.
    await request('/guarderia/lista-espera', { method: 'POST', fields: waitFields({ contacto_nombre: 'Elsa', menor_nombre: 'Tercera QA', contacto_telefono: '4779990004' }) });
    const thirdRequest = await requestRow('ELSA');
    await request(offerUrl(secondGroupId), { method: 'POST', fields: { _csrf: csrf(waitPage.html) } });
    assert.equal((await offersFor(thirdRequest.id))[0].resultado, 'pendiente');
    assert.match((await request('/guarderia/grupos')).html, /1 lugar apartado para la lista de espera/);
    await request(reentryUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), grupo_id: String(secondGroupId), observacion_reingreso: 'Regresa QA' } });
    assert.equal((await database.execute('SELECT reingreso_at FROM bajas_menor WHERE menor_id = ?', [childId]))[0][0].reingreso_at,
        null, 'La vacante ofrecida aparta el último lugar de la sala');
    await database.execute("UPDATE ofertas_vacante SET vence_el = ? WHERE solicitud_id = ? AND resultado = 'pendiente'", [addDays(today, -1), thirdRequest.id]);
    waitPage = await request('/guarderia/lista-espera');
    assert.equal((await requestRow('ELSA')).estado, 'vencida');
    assert.equal((await offersFor(thirdRequest.id))[0].resultado, 'vencida');
    assert.match(waitPage.html, /data-solicitud-cerrada="vencida"/);
    // HU 30: sin nadie elegible en la fila y con lugar libre, el reingreso procede y deja constancia.
    await request(reentryUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), grupo_id: String(secondGroupId) } });
    assert.equal((await database.execute('SELECT reingreso_at FROM bajas_menor WHERE menor_id = ?', [childId]))[0][0].reingreso_at,
        null, 'El reingreso exige su motivo');
    const reentered = await request(reentryUrl, { method: 'POST', fields: { _csrf: csrf(profile7.html), grupo_id: String(secondGroupId), observacion_reingreso: 'La familia regresó QA' } });
    assert.equal(reentered.response.status, 302);
    const [[reentryRow]] = await database.execute(`
        SELECT b.reingreso_at, b.reingreso_observacion, b.reingreso_inscripcion_id, i.grupo_id, i.fin_at
        FROM bajas_menor b JOIN inscripciones_grupo i ON i.id = b.reingreso_inscripcion_id WHERE b.menor_id = ?
    `, [childId]);
    assert.ok(reentryRow.reingreso_at);
    assert.deepEqual([reentryRow.reingreso_observacion, Number(reentryRow.grupo_id), reentryRow.fin_at],
        ['LA FAMILIA REGRESÓ QA', Number(secondGroupId), null]);
    assert.equal(Number((await database.execute("SELECT COUNT(*) AS n FROM avisos_responsable WHERE menor_id = ? AND tipo = 'reingreso'", [childId]))[0][0].n), 1);
    profile7 = await request(profileUrl);
    assert.doesNotMatch(profile7.html, /data-baja-activa/);
    assert.match(profile7.html, /Historial de bajas y reingresos \(1\)/);
    assert.match(profile7.html, /Reingresó el .*LA FAMILIA REGRESÓ QA/);

    // HU 33: quien cumple cuatro años dentro del ciclo permanece hasta el 31 de julio y luego egresa.
    const cycleStart = cycleStartFor(today);
    const [ageRoom] = await database.execute('INSERT INTO salas (nombre, cupo) VALUES (?, 3)', [`SALA QA ${randomBytes(4).toString('hex')}`.toUpperCase()]);
    ageRoomId = ageRoom.insertId;
    const [ageGroup] = await database.execute(`
        INSERT INTO grupos (nombre, banda_edad, sala_id, responsable_id) VALUES (?, 'TRES_CUATRO', ?, ?)
    `, [`GRUPO QA ${randomBytes(4).toString('hex')}`.toUpperCase(), ageRoomId, staff.id]);
    ageGroupId = ageGroup.insertId;
    const [ageChild] = await database.execute(`
        INSERT INTO menores (nombre, apellido_paterno, fecha_nacimiento) VALUES ('EGRESO QA', 'EDAD', ?)
    `, [addMonths(cycleStart, -48)]);
    ageChildId = ageChild.insertId;
    await database.execute(`
        INSERT INTO autorizados_menor (menor_id, lugar, nombre, apellido_paterno, nombre_completo, relacion, telefono)
        VALUES (?, 'tutor1', 'TUTORA', 'EGRESO', 'TUTORA EGRESO QA', 'MAMÁ', '4779990005')
    `, [ageChildId]);
    const ageUrl = `/guarderia/menores/${ageChildId}`;
    let ageProfile = await request(ageUrl);
    await request(`${ageUrl}/grupo`, { method: 'POST', fields: { _csrf: csrf(ageProfile.html), grupo_id: String(ageGroupId) } });
    assert.equal(Number((await database.execute('SELECT COUNT(*) AS n FROM inscripciones_grupo WHERE menor_id = ?', [ageChildId]))[0][0].n),
        0, 'Con cuatro años cumplidos no admite una inscripción nueva');
    // Ya estaba inscrito antes de cumplirlos: permanece.
    await database.execute('INSERT INTO inscripciones_grupo (menor_id, grupo_id, inicio_at) VALUES (?, ?, ?)', [ageChildId, ageGroupId, `${addDays(cycleStart, -60)} 08:00:00`]);
    ageProfile = await request(ageUrl);
    assert.match(ageProfile.html, /data-egreso-edad="permanencia"/);
    assert.match(ageProfile.html, /data-form-baja="egreso_edad"/);
    const ageSimulation = (date) => request(`${ageUrl}/simular`, { method: 'POST', fields: {
        _csrf: csrf(ageProfile.html), fecha_simulada: date, hora_simulada: '08:30', portador_opcion: 'tutor1', ...BELONGINGS
    } });
    assert.match((await ageSimulation(today)).html, /se aceptaría la recepción/);
    const afterClose = await ageSimulation(addDays(cycleEndFor(today), 1));
    assert.match(afterClose.html, /se rechazaría la recepción/);
    assert.match(afterClose.html, /corresponde su egreso por edad/);
    assert.match((await request('/guarderia/bajas')).html, new RegExp(`data-egreso="permanencia"[\\s\\S]*EGRESO QA EDAD`));
    await request(`${ageUrl}/egreso`, { method: 'POST', fields: { _csrf: csrf(ageProfile.html), acuse_persona: 'tutor1', acuse_baja: 'on' } });
    const [[ageExitRow]] = await database.execute('SELECT tipo, motivo, detalle, ciclo FROM bajas_menor WHERE menor_id = ?', [ageChildId]);
    assert.deepEqual([ageExitRow.tipo, ageExitRow.motivo, ageExitRow.ciclo], ['egreso_edad', 'edad', cycleLabel(today)]);
    assert.match(ageExitRow.detalle, /CUMPLIÓ CUATRO AÑOS/);
    assert.equal((await database.execute('SELECT motivo_fin FROM inscripciones_grupo WHERE menor_id = ?', [ageChildId]))[0][0].motivo_fin, 'EGRESO POR EDAD');
    assert.equal(Number((await database.execute("SELECT COUNT(*) AS n FROM avisos_responsable WHERE menor_id = ? AND tipo = 'egreso_edad' AND responsable_id = ?", [ageChildId, staff.id]))[0][0].n), 1);
    await request(`${ageUrl}/reingreso`, { method: 'POST', fields: { _csrf: csrf(ageProfile.html), grupo_id: String(ageGroupId), observacion_reingreso: 'QA' } });
    assert.equal((await database.execute('SELECT reingreso_at FROM bajas_menor WHERE menor_id = ?', [ageChildId]))[0][0].reingreso_at,
        null, 'Un egresado por edad no se reinscribe');
    assert.match((await request(ageUrl)).html, /data-baja-activa="egreso_edad"/);

    // Cambio de ciclo (segundo audio, min 03:45–04:17 y 28:46–29:10): cada menor pasa al grupo de su nueva edad.
    const [cycleRoom] = await database.execute('INSERT INTO salas (nombre, cupo) VALUES (?, 2)', [`SALA QA ${randomBytes(4).toString('hex')}`.toUpperCase()]);
    cycleRoomId = cycleRoom.insertId;
    const [cycleGroup] = await database.execute(`
        INSERT INTO grupos (nombre, banda_edad, sala_id, responsable_id) VALUES (?, 'UNO_DOS', ?, ?)
    `, [`GRUPO QA ${randomBytes(4).toString('hex')}`.toUpperCase(), cycleRoomId, staff.id]);
    cycleGroupId = cycleGroup.insertId;
    // El bebé QA ya cumplió un año: su grupo de cunero dejó de corresponder a su edad.
    await database.execute('UPDATE menores SET fecha_nacimiento = ? WHERE id = ?', [addMonths(today, -14), babyChildId]);
    let cyclePage = await request('/guarderia/cambio-ciclo');
    assert.equal(cyclePage.response.status, 200);
    assert.match(cyclePage.html, /data-form-cambio-ciclo/);
    assert.match(cyclePage.html, new RegExp(`data-ciclo-menor="${babyChildId}"`));
    assert.match(cyclePage.html, new RegExp(`name="destino_${babyChildId}"[\\s\\S]*?value="${cycleGroupId}"`));
    assert.doesNotMatch(cyclePage.html, new RegExp(`data-ciclo-menor="${ageChildId}"`), 'Un egresado ya no cambia de grupo');
    const cyclePreview = await request('/guarderia/cambio-ciclo?referencia=proximo');
    assert.match(cyclePreview.html, /data-ciclo-vista-previa/);
    assert.doesNotMatch(cyclePreview.html, /data-form-cambio-ciclo/, 'La vista previa no aplica cambios');
    await request('/guarderia/cambio-ciclo', { method: 'POST', fields: { _csrf: csrf(cyclePage.html) } });
    assert.equal(Number((await database.execute('SELECT grupo_id FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL', [babyChildId]))[0][0].grupo_id),
        Number(babyGroupId), 'Sin marcar a nadie no cambia nada');
    await request('/guarderia/cambio-ciclo', { method: 'POST', fields: {
        _csrf: csrf(cyclePage.html), aplicar: String(babyChildId), [`destino_${babyChildId}`]: String(cycleGroupId)
    } });
    assert.equal(Number((await database.execute('SELECT grupo_id FROM inscripciones_grupo WHERE menor_id = ? AND fin_at IS NULL', [babyChildId]))[0][0].grupo_id),
        Number(cycleGroupId));
    assert.equal((await database.execute('SELECT motivo_fin FROM inscripciones_grupo WHERE menor_id = ? AND grupo_id = ?', [babyChildId, babyGroupId]))[0][0].motivo_fin,
        `CAMBIO DE CICLO ${cycleLabel(today)}`);
    cyclePage = await request('/guarderia/cambio-ciclo');
    assert.match(cyclePage.html, /Cambió de grupo 1 menor/);
    assert.doesNotMatch(cyclePage.html, new RegExp(`data-ciclo-menor="${babyChildId}"`));

    // Cerrar sesión borra el JWT: después ya no se entra.
    const loggedOut = await request('/logout', { method: 'POST', fields: { _csrf: csrf(cyclePage.html) } });
    assert.equal(loggedOut.response.status, 302);
    assert.ok(loggedOut.response.headers.getSetCookie().some((header) => /^rayuela_token=;/.test(header)), 'Cerrar sesión borra el JWT');
    assert.ok(!cookie.includes('rayuela_token='));
    assert.equal((await request('/guarderia')).response.headers.get('location'), '/login');

    console.log(`Smoke OK: acceso con JWT, recepción, fotos, 5 autorizados, grupos, cupo, traslado, permisos del responsable, jornada, materiales, dosis, receta, historial, dietas, alimentación, enfermería, peso y talla, y entrega del menor (${afterHours ? 'después de las 16:00' : earlyPickup ? 'salida anticipada' : 'en horario'}, restricción, aviso del tutor, devolución de medicamento y DIF), y Sprint 7 (cuotas con prórroga, baja con acuse y aviso, lista de espera, reingreso que respeta la fila y egreso por edad), documentos de inscripción, peso y talla en la entrega, baja programada, cambio de ciclo, reposo por enfermedad (justificante, avisos, faltas y cita), pertenencias semanales y recepción y entrega precargadas.`);
} finally {
    // Sprint 7: lista de espera, bajas, avisos y cuotas de los menores y grupos QA (sin borrado en cascada).
    const qaGroups = [groupId, secondGroupId, babyGroupId, ageGroupId].filter(Boolean);
    if (qaGroups.length) {
        const marks = qaGroups.map(() => '?').join(', ');
        await database.execute(`DELETE o FROM ofertas_vacante o JOIN solicitudes_espera s ON s.id = o.solicitud_id
            WHERE s.grupo_id IN (${marks}) OR o.grupo_id IN (${marks})`, [...qaGroups, ...qaGroups]);
        await database.execute(`DELETE FROM solicitudes_espera WHERE grupo_id IN (${marks})`, qaGroups);
    }
    for (const id of [childId, secondChildId, babyChildId, waitlistChildId, ageChildId].filter(Boolean)) {
        for (const table of ['avisos_responsable', 'pagos_cuota', 'prorrogas_cuota', 'bajas_programadas', 'documentos_menor', 'bajas_menor',
            'pertenencias_semana', 'citas_faltas', 'avisos_inasistencia', 'reposos_enfermedad']) {
            await database.execute(`DELETE FROM ${table} WHERE menor_id = ?`, [id]);
        }
    }
    for (const id of [waitlistChildId, ageChildId].filter(Boolean)) {
        await database.execute('DELETE FROM inscripciones_grupo WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM menores WHERE id = ?', [id]);
    }
    if (ageGroupId) await database.execute('DELETE FROM grupos WHERE id = ?', [ageGroupId]);
    if (ageRoomId) await database.execute('DELETE FROM salas WHERE id = ?', [ageRoomId]);
    // Sprint 5 y 6: primero lo que depende de menores, recepciones y grupos sin borrado en cascada.
    for (const id of [childId, secondChildId, babyChildId].filter(Boolean)) {
        await database.execute('DELETE FROM entregas WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM recogidas_tardias WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM mediciones_crecimiento WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM enfermeria_atenciones WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM alimentacion_registros WHERE menor_id = ?', [id]);
        await database.execute('DELETE FROM dietas_especiales WHERE menor_id = ?', [id]);
    }
    if (babyChildId) await database.execute('DELETE FROM inscripciones_grupo WHERE menor_id = ?', [babyChildId]);
    if (babyChildId) await database.execute('DELETE FROM menores WHERE id = ?', [babyChildId]);
    if (babyGroupId) await database.execute('DELETE FROM grupos WHERE id = ?', [babyGroupId]);
    if (babyRoomId) await database.execute('DELETE FROM salas WHERE id = ?', [babyRoomId]);
    if (cycleGroupId) await database.execute('DELETE FROM grupos WHERE id = ?', [cycleGroupId]);
    if (cycleRoomId) await database.execute('DELETE FROM salas WHERE id = ?', [cycleRoomId]);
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
