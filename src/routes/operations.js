// Operación del día para el dueño: lista de emergencia (todo el personal) y cierre del día (operador y
// administrador). La persona responsable sólo ve en la lista de emergencia los grupos que tiene asignados.
import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { formatLongDate } from '../guarderia/today.js';
import { loadDayClosing, loadEmergencyRoster } from '../guarderia/operations.js';

// Cada rol consulta las fotos por su propia ruta (los permisos de foto ya existen por módulo).
function photoUrlFor(rol, child) {
    if (!Number(child.tiene_foto)) return null;
    if (rol === 'responsable') return child.grupo_id ? `/guarderia/mis-grupos/${child.grupo_id}/menores/${child.id}/foto` : null;
    if (rol === 'enfermeria') return `/guarderia/enfermeria/menores/${child.id}/foto`;
    return `/guarderia/menores/${child.id}/foto`;
}

export default function createOperationsRouter(pool, now = () => new Date()) {
    const router = Router();

    router.get('/emergencia', async (req, res) => {
        try {
            const usuario = req.session.usuario;
            const operation = localOperationTime(now());
            const grupos = await loadEmergencyRoster(pool, operation.date, {
                responsibleId: usuario.rol === 'responsable' ? usuario.id : null
            });
            for (const grupo of grupos) {
                for (const menor of grupo.menores) menor.fotoUrl = photoUrlFor(usuario.rol, menor);
            }
            return res.render('guarderia/emergencia', {
                title: 'Lista de emergencia', activePage: 'emergencia', usuarioActual: usuario,
                grupos, total: grupos.reduce((sum, grupo) => sum + grupo.menores.length, 0),
                hora: operation.time.slice(0, 5), fechaLarga: formatLongDate(operation.date),
                soloMisGrupos: usuario.rol === 'responsable'
            });
        } catch (error) {
            console.error('Error al preparar la lista de emergencia:', error);
            return res.status(500).send('No fue posible preparar la lista de emergencia.');
        }
    });

    router.get('/cierre', async (req, res) => {
        try {
            const operation = localOperationTime(now());
            const today = operation.date;
            const requested = typeof req.query.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.fecha) ? req.query.fecha : today;
            const fecha = requested > today ? today : requested;
            const cierre = await loadDayClosing(pool, fecha, { today, time: operation.time });
            return res.render('guarderia/cierre', {
                title: 'Cierre del día', activePage: 'cierre', usuarioActual: req.session.usuario,
                fecha, today, esHoy: fecha === today, fechaLarga: formatLongDate(fecha), cierre
            });
        } catch (error) {
            console.error('Error al preparar el cierre del día:', error);
            return res.status(500).send('No fue posible preparar el cierre del día.');
        }
    });

    return router;
}
