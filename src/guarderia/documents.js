// Documentos de inscripción del menor (segundo audio, min 35:04–35:24: "los documentos que le pidamos al menor
// al momento de inscripción también los inventamos"). La lista la definió el equipo y se cambia sólo aquí.
export const ENROLLMENT_DOCUMENTS = Object.freeze({
    acta_nacimiento: { label: 'Acta de nacimiento', hint: 'Copia legible del acta del menor.' },
    curp: { label: 'CURP del menor', hint: 'Constancia impresa de la CURP.' },
    cartilla_vacunacion: { label: 'Cartilla de vacunación', hint: 'Con las vacunas al corriente para su edad.' },
    certificado_medico: { label: 'Certificado médico', hint: 'Estado de salud general, con nombre y cédula del médico.' },
    comprobante_domicilio: { label: 'Comprobante de domicilio', hint: 'Recibo reciente, no mayor a tres meses.' }
});

export function isDocumentType(tipo) {
    return Object.hasOwn(ENROLLMENT_DOCUMENTS, tipo);
}

// Lista completa en el orden del catálogo, con lo entregado y lo que falta.
export function documentChecklist(rows = []) {
    const byType = new Map(rows.map((row) => [row.tipo, row]));
    return Object.entries(ENROLLMENT_DOCUMENTS).map(([tipo, definition]) => {
        const row = byType.get(tipo);
        return {
            tipo, ...definition, entregado: Boolean(row),
            entregado_el: row?.entregado_el || null, mime: row?.mime || null,
            registrado: row ? `${row.registrado_nombre || 'Administración'} ${row.registrado_apellido || ''}`.trim() : null
        };
    });
}

export function missingDocuments(checklist) {
    return checklist.filter((document) => !document.entregado);
}

export async function loadChildDocuments(db, childId) {
    const [rows] = await db.execute(`
        SELECT d.tipo, d.mime, DATE_FORMAT(d.entregado_el, '%Y-%m-%d') AS entregado_el,
               u.nombre AS registrado_nombre, u.apellido AS registrado_apellido
        FROM documentos_menor d LEFT JOIN usuarios u ON u.id = d.registrado_por
        WHERE d.menor_id = ?
    `, [childId]);
    return documentChecklist(rows);
}

// Un archivo vigente por tipo: volver a subirlo reemplaza el anterior.
export async function saveChildDocument(db, { childId, tipo, content, mime, date, actorId }) {
    await db.execute(`
        INSERT INTO documentos_menor (menor_id, tipo, contenido, mime, entregado_el, registrado_por)
        VALUES (?, ?, ?, ?, ?, ?) AS nuevo
        ON DUPLICATE KEY UPDATE contenido = nuevo.contenido, mime = nuevo.mime,
            entregado_el = nuevo.entregado_el, registrado_por = nuevo.registrado_por
    `, [childId, tipo, content, mime, date, actorId]);
}
