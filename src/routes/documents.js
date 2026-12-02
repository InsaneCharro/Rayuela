// Documentos de inscripción del menor. Sólo el administrador los sube, los consulta y los quita: son datos
// personales sensibles, igual que las identificaciones de los autorizados. El operador sólo ve si faltan.
import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { ENROLLMENT_DOCUMENTS, isDocumentType, saveChildDocument } from '../guarderia/documents.js';
import { EvidenceError, normalizeEvidence, receiveFile, uploadEnrollmentDocument } from '../guarderia/uploads.js';

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Sólo administración maneja los documentos de inscripción.');
}

export default function createDocumentsRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();
    const back = (childId) => `/guarderia/menores/${childId}#documentos-heading`;
    const flash = (req, type, message) => { req.session.flash = { type, message }; };

    router.post('/menores/:id/documentos/:tipo', adminOnly, receiveFile(uploadEnrollmentDocument, 'Documento'), requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const { tipo } = req.params;
        if (!childId || !isDocumentType(tipo)) return res.status(404).send('Documento no encontrado.');
        const label = ENROLLMENT_DOCUMENTS[tipo].label;
        if (!req.file?.buffer?.length) {
            flash(req, 'warning', `Selecciona el archivo de «${label}».`);
            return res.redirect(back(childId));
        }
        let file;
        try {
            file = await normalizeEvidence(req.file.buffer);
        } catch (error) {
            if (!(error instanceof EvidenceError)) throw error;
            flash(req, 'warning', `«${label}» ${error.message}`);
            return res.redirect(back(childId));
        }
        try {
            const [[child]] = await pool.execute('SELECT id FROM menores WHERE id = ? LIMIT 1', [childId]);
            if (!child) return res.status(404).send('Menor no encontrado.');
            await saveChildDocument(pool, {
                childId, tipo, content: file.content, mime: file.mime,
                date: localOperationTime(now()).date, actorId: req.session.usuario.id
            });
            flash(req, 'success', `«${label}» quedó en el expediente.`);
            return res.redirect(back(childId));
        } catch (error) {
            console.error('Error al guardar el documento de inscripción:', error);
            return res.status(500).send('No fue posible guardar el documento.');
        }
    });

    router.get('/menores/:id/documentos/:tipo', adminOnly, async (req, res) => {
        const childId = positiveId(req.params.id);
        const { tipo } = req.params;
        if (!childId || !isDocumentType(tipo)) return res.status(404).send('Documento no encontrado.');
        try {
            const [[document]] = await pool.execute(
                'SELECT contenido, mime FROM documentos_menor WHERE menor_id = ? AND tipo = ? LIMIT 1', [childId, tipo]);
            if (!document) return res.status(404).send('Ese documento todavía no se entrega.');
            const extension = document.mime === 'application/pdf' ? 'pdf' : 'webp';
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Disposition', `inline; filename="${tipo}-ficha-${childId}.${extension}"`);
            return res.type(document.mime).send(document.contenido);
        } catch (error) {
            console.error('Error al descargar el documento de inscripción:', error);
            return res.status(500).send('No fue posible descargar el documento.');
        }
    });

    router.post('/menores/:id/documentos/:tipo/eliminar', adminOnly, requireCsrf, async (req, res) => {
        const childId = positiveId(req.params.id);
        const { tipo } = req.params;
        if (!childId || !isDocumentType(tipo)) return res.status(404).send('Documento no encontrado.');
        try {
            await pool.execute('DELETE FROM documentos_menor WHERE menor_id = ? AND tipo = ?', [childId, tipo]);
            flash(req, 'success', `Se quitó «${ENROLLMENT_DOCUMENTS[tipo].label}» del expediente.`);
            return res.redirect(back(childId));
        } catch (error) {
            console.error('Error al quitar el documento de inscripción:', error);
            return res.status(500).send('No fue posible quitar el documento.');
        }
    });

    return router;
}
