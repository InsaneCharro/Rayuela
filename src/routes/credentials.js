// Credencial del menor con código QR (primer audio, min 08:47–09:10: pasar una tarjeta o código por un lector
// para mostrar sus datos). Operador y administrador; el código sólo lleva el número de ficha.
import { Router } from 'express';
import QRCode from 'qrcode';
import { localOperationTime } from '../guarderia/rules.js';
import { loadActiveEnrollment } from '../guarderia/groups.js';
import { credentialCode, parseCredentialCode } from '../guarderia/ui.js';

function positiveId(value) {
    return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

// A dónde lleva una credencial según el momento del día: recibido y sin entregar → entrega; inscrito y sin
// recepción aceptada → recepción; en cualquier otro caso (entregado, sin grupo o dado de baja) → su ficha.
export function credentialDestination(id, { recibido, entregado, inscrito, dadoDeBaja }) {
    if (dadoDeBaja) return `/guarderia/menores/${id}`;
    if (recibido && !entregado) return `/guarderia/menores/${id}/entrega`;
    if (!recibido && inscrito) return `/guarderia/menores/${id}/recepciones/nueva`;
    return `/guarderia/menores/${id}`;
}

export default function createCredentialsRouter(pool, now = () => new Date()) {
    const router = Router();

    // El lector escribe el código y Enter: se abre directamente lo que toca hacer con ese menor.
    router.get('/credencial', async (req, res) => {
        const raw = String(req.query.codigo || '').trim().slice(0, 40);
        const id = parseCredentialCode(raw);
        if (!id) {
            req.session.flash = { type: 'warning', message: `El código «${raw}» no corresponde a una credencial de la guardería.` };
            return res.redirect('/guarderia');
        }
        try {
            const { date } = localOperationTime(now());
            const [[child]] = await pool.execute(`
                SELECT m.id,
                       EXISTS(SELECT 1 FROM bajas_menor b WHERE b.menor_baja_activa = m.id) AS dado_de_baja,
                       EXISTS(SELECT 1 FROM recepciones r WHERE r.menor_id = m.id AND r.fecha_operativa = ? AND r.estado = 'aceptado') AS recibido,
                       EXISTS(SELECT 1 FROM entregas e WHERE e.menor_id = m.id AND e.fecha_operativa = ?) AS entregado,
                       EXISTS(SELECT 1 FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
                              WHERE i.menor_id = m.id AND i.fin_at IS NULL AND g.activo = TRUE) AS inscrito
                FROM menores m WHERE m.id = ? LIMIT 1
            `, [date, date, id]);
            if (!child) {
                req.session.flash = { type: 'warning', message: `No hay ningún menor con la credencial ${credentialCode(id)}.` };
                return res.redirect('/guarderia');
            }
            return res.redirect(credentialDestination(id, {
                recibido: Boolean(Number(child.recibido)), entregado: Boolean(Number(child.entregado)),
                inscrito: Boolean(Number(child.inscrito)), dadoDeBaja: Boolean(Number(child.dado_de_baja))
            }));
        } catch (error) {
            console.error('Error al leer la credencial:', error);
            return res.status(500).send('No fue posible leer la credencial.');
        }
    });

    router.get('/menores/:id/credencial', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(404).send('Menor no encontrado.');
        try {
            const [[menor]] = await pool.execute(`
                SELECT id, nombre, apellidos, (foto_mime IS NOT NULL) AS tiene_foto,
                       DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento
                FROM menores WHERE id = ? LIMIT 1
            `, [id]);
            if (!menor) return res.status(404).send('Menor no encontrado.');
            const codigo = credentialCode(id);
            const [inscripcion, qr] = await Promise.all([
                loadActiveEnrollment(pool, id),
                QRCode.toString(codigo, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#22252b', light: '#ffffff' } })
            ]);
            return res.render('guarderia/credencial', {
                title: `Credencial · ${menor.nombre} ${menor.apellidos}`, activePage: 'guarderia',
                usuarioActual: req.session.usuario, menor, inscripcion, codigo, qr
            });
        } catch (error) {
            console.error('Error al preparar la credencial:', error);
            return res.status(500).send('No fue posible preparar la credencial.');
        }
    });

    return router;
}
