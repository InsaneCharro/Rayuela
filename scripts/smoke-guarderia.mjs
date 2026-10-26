import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';
import { localOperationTime } from '../src/guarderia/rules.js';

const base = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:3000';
const email = `qa-guarderia-${randomBytes(5).toString('hex')}@example.test`;
const password = randomBytes(18).toString('hex');
let cookie = '';
let childId = null;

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
    assert.match(dashboard.html, /Bienvenidos a la guardería/);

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
    const history = await request(`/guarderia/menores/${childId}`);
    assert.match(history.html, /Recepción rechazada/);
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
            medicamento_nombre: 'Jarabe QA', medicamento_dosis_cantidad: '5', medicamento_dosis_unidad: 'ML',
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

    console.log('Smoke OK: ficha, miniatura, identificaciones con rol, lesión, horarios, presentación, receta e historial.');
} finally {
    if (childId) await database.execute('DELETE FROM menores WHERE id = ?', [childId]);
    await database.execute('DELETE FROM usuarios WHERE email = ?', [email]);
    await database.end();
}
