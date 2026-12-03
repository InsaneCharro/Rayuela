// Pertenencias semanales (segundo audio, min 27:40–27:55): trazabilidad para administración y recepción de lo
// que trajo cada familia el primer día de la semana y de su devolución el viernes.
import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { fridayOf, itemsLabel, loadBelongingsOverview, mondayOf, returnDue } from '../guarderia/belongings.js';
import { addDays } from '../guarderia/cycle.js';

function receptionStaff(req, res, next) {
    return ['administrador', 'operador'].includes(req.session.usuario?.rol)
        ? next() : res.status(403).send('Sólo recepción y administración consultan las pertenencias de todos los grupos.');
}

function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// Estado de un menor en la semana: sin registro, recibidas, por devolver (ya toca) o devueltas.
export function belongingsStatus(record, today) {
    if (!record) return 'sin-registro';
    if (record.devuelto_at) return 'devueltas';
    return returnDue(record.semana, today) ? 'por-devolver' : 'recibidas';
}

export default function createBelongingsRouter(pool, now = () => new Date()) {
    const router = Router();

    router.get('/pertenencias', receptionStaff, async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            const currentWeek = mondayOf(today);
            const requested = validDate(req.query.semana) ? mondayOf(req.query.semana) : currentWeek;
            const semana = requested > currentWeek ? currentWeek : requested;
            const overview = await loadBelongingsOverview(pool, semana);
            const menores = overview.menores.map((child) => ({ ...child, estado: belongingsStatus(child.registro, today) }));
            const count = (status) => menores.filter((child) => child.estado === status).length;
            return res.render('guarderia/pertenencias', {
                title: 'Pertenencias de la semana', activePage: 'pertenencias', usuarioActual: req.session.usuario,
                semana, viernes: fridayOf(semana), esSemanaActual: semana === currentWeek,
                anterior: addDays(semana, -7), siguiente: semana < currentWeek ? addDays(semana, 7) : null,
                menores, anteriores: overview.anteriores, etiquetaPertenencias: itemsLabel,
                resumen: {
                    recibidas: menores.length - count('sin-registro'), devueltas: count('devueltas'),
                    porDevolver: count('por-devolver') + overview.anteriores.length, sinRegistro: count('sin-registro')
                }
            });
        } catch (error) {
            console.error('Error al consultar las pertenencias:', error);
            return res.status(500).send('No fue posible consultar las pertenencias.');
        }
    });

    return router;
}
