import { ageInDays } from './rules.js';
import { addDays } from './cycle.js';
import { upperText } from './text.js';

// Sprint 7 · HU 32: cuotas semanales. Sólo control de quién está al corriente, no contabilidad general.
// Se cobra la cuota de referencia (500 pesos) por cada semana, de lunes a viernes, con una inscripción activa
// algún día, hasta la semana en curso. Los pagos se suman sin importar a qué semana se destinan: las semanas
// cubiertas son el total pagado entre la cuota. Las cuotas no bloquean la recepción (decisión del usuario):
// recepción sólo muestra "pasar a administración" cuando hay adeudo sin prórroga vigente.

export const WEEKLY_FEE = 500;
export const MAX_EXTENSION_DAYS = 90;

export const FEE_STATUS = {
    al_corriente: { label: 'Al corriente', color: 'success' },
    prorroga: { label: 'Con prórroga', color: 'info' },
    adeudo: { label: 'Con adeudo', color: 'danger' }
};

function text(body, key) {
    return typeof body[key] === 'string' ? body[key].trim() : '';
}

function validDate(value) {
    return ageInDays(value, value) === 0;
}

function weekday(date) {
    return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

export function mondayOf(date) {
    const day = weekday(date);
    return addDays(date, day === 0 ? -6 : 1 - day);
}

// Lunes de cada semana con inscripción activa algún día hábil, desde el inicio hasta la semana en curso.
// `periods`: [{ inicio: 'YYYY-MM-DD', fin: 'YYYY-MM-DD' | null }].
export function dueWeeks(periods = [], today) {
    const weeks = new Set();
    for (const period of periods) {
        if (!validDate(period.inicio) || period.inicio > today) continue;
        const end = period.fin && period.fin < today ? period.fin : today;
        for (let monday = mondayOf(period.inicio); monday <= end; monday = addDays(monday, 7)) {
            const friday = addDays(monday, 4);
            if (period.inicio <= friday && end >= monday && monday <= today) weeks.add(monday);
        }
    }
    return [...weeks].sort();
}

function money(value) {
    return Math.round(Number(value || 0) * 100) / 100;
}

// Resumen de cuotas de un menor: semanas por cobrar, pagado, saldo, semanas cubiertas, último pago y prórroga.
export function feeSummary({ periods = [], paid = 0, lastPayment = null, extension = null, today }) {
    const weeks = dueWeeks(periods, today);
    const due = weeks.length * WEEKLY_FEE;
    const total = money(paid);
    const balance = money(due - total);
    const covered = Math.floor(total / WEEKLY_FEE);
    let coveredUntil = null;
    if (covered > 0 && weeks.length) {
        coveredUntil = covered <= weeks.length
            ? addDays(weeks[covered - 1], 4)
            : addDays(weeks[weeks.length - 1], 4 + 7 * (covered - weeks.length));
    }
    const activeExtension = extension && balance > 0 && extension.plazo >= today ? extension : null;
    const status = balance <= 0 ? 'al_corriente' : activeExtension ? 'prorroga' : 'adeudo';
    return {
        semanas: weeks.length, primeraSemana: weeks[0] || null, adeudoTotal: due, pagado: total, saldo: balance,
        semanasCubiertas: covered, semanasAdeudadas: balance > 0 ? Math.ceil(balance / WEEKLY_FEE) : 0,
        cubiertoHasta: coveredUntil, ultimoPago: lastPayment, prorroga: activeExtension,
        prorrogaVencida: Boolean(extension && balance > 0 && extension.plazo < today), estado: status
    };
}

export function formatMoney(value) {
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));
}

export function paymentInput(body = {}) {
    return {
        importe: text(body, 'importe').replace(',', '.'),
        fecha_pago: text(body, 'fecha_pago').slice(0, 10),
        referencia: upperText(body.referencia, 80),
        observacion: upperText(body.observacion_pago, 255)
    };
}

export function validatePayment(data, today) {
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(data.importe) || Number(data.importe) <= 0 || Number(data.importe) > 100000) {
        return 'Indica un importe positivo en pesos, con hasta dos decimales.';
    }
    if (!validDate(data.fecha_pago)) return 'Indica la fecha del pago.';
    if (data.fecha_pago > today) return 'La fecha del pago no puede ser futura.';
    return null;
}

export function extensionInput(body = {}) {
    return {
        plazo: text(body, 'plazo').slice(0, 10),
        motivo: upperText(body.motivo_prorroga, 500)
    };
}

export function validateExtension(data, today, summary) {
    if (!summary || summary.saldo <= 0) return 'La familia está al corriente: no necesita prórroga.';
    if (summary.prorroga) return `Ya tiene una prórroga vigente hasta el ${summary.prorroga.plazo}.`;
    if (!validDate(data.plazo) || data.plazo <= today) return 'Indica un plazo de pago posterior a hoy.';
    if (data.plazo > addDays(today, MAX_EXTENSION_DAYS)) return `El plazo de una prórroga no puede pasar de ${MAX_EXTENSION_DAYS} días.`;
    if (!data.motivo) return 'Escribe el motivo de la prórroga (por ejemplo, lo que la familia propuso pagar).';
    return null;
}

// Resúmenes de cuotas por menor (Map id → resumen). Sin `childIds`, de todos los que alguna vez se inscribieron.
export async function loadFeeSummaries(db, childIds, today) {
    const ids = childIds ? childIds.map(Number).filter(Boolean) : null;
    if (ids && !ids.length) return new Map();
    const filter = ids ? `WHERE menor_id IN (${ids.map(() => '?').join(', ')})` : '';
    const [periods] = await db.execute(`
        SELECT menor_id, DATE_FORMAT(inicio_at, '%Y-%m-%d') AS inicio, DATE_FORMAT(fin_at, '%Y-%m-%d') AS fin
        FROM inscripciones_grupo ${filter}
    `, ids || []);
    const [payments] = await db.execute(`
        SELECT menor_id, SUM(importe) AS pagado, DATE_FORMAT(MAX(fecha_pago), '%Y-%m-%d') AS ultimo
        FROM pagos_cuota ${filter ? `${filter} AND` : 'WHERE'} anulado_at IS NULL GROUP BY menor_id
    `, ids || []);
    const [extensions] = await db.execute(`
        SELECT p.menor_id, p.id, DATE_FORMAT(p.plazo, '%Y-%m-%d') AS plazo, p.motivo,
               u.nombre AS aprobada_nombre, u.apellido AS aprobada_apellido
        FROM prorrogas_cuota p LEFT JOIN usuarios u ON u.id = p.aprobada_por
        ${filter.replace('menor_id', 'p.menor_id')} ORDER BY p.id DESC
    `, ids || []);
    const byChild = new Map();
    const entry = (id) => {
        const key = String(id);
        if (!byChild.has(key)) byChild.set(key, { periods: [], paid: 0, lastPayment: null, extension: null });
        return byChild.get(key);
    };
    for (const row of periods) entry(row.menor_id).periods.push(row);
    for (const row of payments) Object.assign(entry(row.menor_id), { paid: Number(row.pagado), lastPayment: row.ultimo });
    for (const row of extensions) {
        const item = entry(row.menor_id);
        if (!item.extension) item.extension = row;
    }
    const result = new Map();
    for (const [key, item] of byChild) result.set(key, feeSummary({ ...item, today }));
    return result;
}
