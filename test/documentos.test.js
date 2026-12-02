import test from 'node:test';
import assert from 'node:assert/strict';
import { ENROLLMENT_DOCUMENTS, documentChecklist, isDocumentType, missingDocuments } from '../src/guarderia/documents.js';

test('el expediente lista todos los documentos del catálogo, entregados o pendientes', () => {
    const checklist = documentChecklist([
        { tipo: 'curp', mime: 'application/pdf', entregado_el: '2026-12-02', registrado_nombre: 'ANA', registrado_apellido: 'DURÁN' }
    ]);
    assert.equal(checklist.length, Object.keys(ENROLLMENT_DOCUMENTS).length);
    assert.deepEqual(checklist.map((doc) => doc.tipo), Object.keys(ENROLLMENT_DOCUMENTS), 'en el orden del catálogo');
    const curp = checklist.find((doc) => doc.tipo === 'curp');
    assert.equal(curp.entregado, true);
    assert.equal(curp.registrado, 'ANA DURÁN');
    assert.equal(missingDocuments(checklist).length, checklist.length - 1);
    assert.equal(missingDocuments(documentChecklist(Object.keys(ENROLLMENT_DOCUMENTS).map((tipo) => ({ tipo })))).length, 0);
});

test('sólo se aceptan los tipos del catálogo', () => {
    assert.equal(isDocumentType('acta_nacimiento'), true);
    assert.equal(isDocumentType('pasaporte'), false);
    assert.equal(isDocumentType('__proto__'), false);
});
