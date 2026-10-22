import multer from 'multer';

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

export const uploadPhoto = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 2 }
}).single('foto');

export const uploadReceptionEvidence = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES, files: 2, fields: 50 }
}).fields([{ name: 'receta_pdf', maxCount: 1 }, { name: 'lesion_evidencia', maxCount: 1 }]);

export const uploadOfficialId = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 2 }
}).single('identificacion_pdf');

export function receiveFile(middleware, label) {
    return (req, res, next) => middleware(req, res, (error) => {
        if (!error) return next();
        const message = error.code === 'LIMIT_FILE_SIZE'
            ? `${label}: el archivo excede el tamaño permitido.`
            : `${label}: no se pudo procesar el archivo.`;
        return res.status(400).send(message);
    });
}

export function photoMime(buffer) {
    if (!buffer?.length) return null;
    if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF'
        && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return null;
}

export function isPdf(buffer) {
    return Boolean(buffer?.length >= 12
        && buffer.toString('ascii', 0, 5) === '%PDF-'
        && buffer.subarray(Math.max(0, buffer.length - 1024)).includes(Buffer.from('%%EOF')));
}
