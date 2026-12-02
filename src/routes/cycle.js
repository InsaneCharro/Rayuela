// Asistente de cambio de ciclo: sólo administración asigna grupos (primer audio y segundo audio, min 28:46).
import { Router } from 'express';
import { localOperationTime } from '../guarderia/rules.js';
import { cycleEndFor, cycleLabel } from '../guarderia/cycle.js';
import { GroupAssignmentError, assignChildToGroup } from '../guarderia/groups.js';
import { cycleReference, loadCycleChange, nextCycleStart, selectedMoves } from '../guarderia/cycle-change.js';

function adminOnly(req, res, next) {
    return req.session.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Sólo administración cambia a los menores de grupo.');
}

export default function createCycleRouter(pool, requireCsrf, now = () => new Date()) {
    const router = Router();

    router.get('/cambio-ciclo', adminOnly, async (req, res) => {
        try {
            const today = localOperationTime(now()).date;
            const referencia = cycleReference(req.query.referencia, today);
            const propuesta = await loadCycleChange(pool, referencia.date, today, { releaseExits: referencia.preview });
            const message = req.session.flash || null;
            delete req.session.flash;
            return res.render('guarderia/cambio-ciclo', {
                title: 'Cambio de ciclo', activePage: 'cambio-ciclo', usuarioActual: req.session.usuario,
                referencia, propuesta, today, cicloActual: cycleLabel(today), cicloProximo: cycleLabel(nextCycleStart(today)),
                cierreCiclo: cycleEndFor(today),
                flash: message
            });
        } catch (error) {
            console.error('Error al preparar el cambio de ciclo:', error);
            return res.status(500).send('No fue posible preparar el cambio de ciclo.');
        }
    });

    // Siempre con la edad de hoy: la propuesta se vuelve a calcular y cada traslado valida rango y cupo.
    router.post('/cambio-ciclo', adminOnly, requireCsrf, async (req, res) => {
        const today = localOperationTime(now()).date;
        try {
            const { moves } = await loadCycleChange(pool, today, today);
            const selected = selectedMoves(moves, req.body);
            if (!selected.length) {
                req.session.flash = { type: 'warning', message: 'Marca al menos un menor para cambiarlo de grupo.' };
                return res.redirect('/guarderia/cambio-ciclo');
            }
            const reason = `CAMBIO DE CICLO ${cycleLabel(today)}`;
            const done = [];
            const failed = [];
            for (const { move, group } of selected) {
                const name = `${move.nombre} ${move.apellidos}`;
                if (!group) {
                    failed.push(`${name}: elige un grupo de su nuevo rango de edad`);
                    continue;
                }
                try {
                    await assignChildToGroup(pool, {
                        childId: move.id, groupId: group.id, actorId: req.session.usuario.id, reason, date: today
                    });
                    done.push(`${name} → ${group.nombre}`);
                } catch (error) {
                    if (!(error instanceof GroupAssignmentError)) throw error;
                    failed.push(`${name}: ${error.message}`);
                }
            }
            const parts = [];
            if (done.length) parts.push(`${done.length === 1 ? 'Cambió de grupo 1 menor' : `Cambiaron de grupo ${done.length} menores`}: ${done.join('; ')}.`);
            if (failed.length) parts.push(`${failed.length === 1 ? 'No se pudo cambiar 1 menor' : `No se pudieron cambiar ${failed.length} menores`}: ${failed.join('; ')}.`);
            req.session.flash = { type: failed.length ? (done.length ? 'warning' : 'danger') : 'success', message: parts.join(' ') };
            return res.redirect('/guarderia/cambio-ciclo');
        } catch (error) {
            console.error('Error al aplicar el cambio de ciclo:', error);
            return res.status(500).send('No fue posible aplicar el cambio de ciclo.');
        }
    });

    return router;
}
