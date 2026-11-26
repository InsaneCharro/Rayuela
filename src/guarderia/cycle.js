// Sprint 7 · HU 33: ciclo de la guardería y permanencia por edad.
// El ciclo va del 1 de agosto al 31 de julio. Quien cumple cuatro años dentro del ciclo se sigue recibiendo
// hasta el 31 de julio y el 1 de agosto egresa (decisión del usuario, 26 nov 2026). La permanencia es sólo
// para quien ya está inscrito: una inscripción nueva o un reingreso exigen menos de cuatro años.

export const CYCLE_START_MONTH = 8;

export const AGE_EXIT_STATUS = {
    cumple_en_ciclo: { label: 'Cumple 4 años en este ciclo', color: 'info' },
    permanencia: { label: 'Permanencia hasta el cierre', color: 'warning' },
    egreso_pendiente: { label: 'Egreso pendiente: el ciclo cerró', color: 'danger' }
};

function parse(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const [year, month, day] = date.split('-').map(Number);
    const value = new Date(Date.UTC(year, month - 1, day));
    return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day
        ? { year, month, day } : null;
}

function iso(value) {
    return value.toISOString().slice(0, 10);
}

export function cycleStartFor(date) {
    const parts = parse(date);
    if (!parts) return null;
    const year = parts.month >= CYCLE_START_MONTH ? parts.year : parts.year - 1;
    return `${year}-${String(CYCLE_START_MONTH).padStart(2, '0')}-01`;
}

// Último día del ciclo que contiene `date` (31 de julio).
export function cycleEndFor(date) {
    const start = cycleStartFor(date);
    if (!start) return null;
    return iso(new Date(Date.UTC(Number(start.slice(0, 4)) + 1, CYCLE_START_MONTH - 1, 0)));
}

// "2026-2027"
export function cycleLabel(date) {
    const start = cycleStartFor(date);
    return start ? `${start.slice(0, 4)}-${Number(start.slice(0, 4)) + 1}` : '';
}

// Mismo criterio que la validación anterior: el 29 de febrero se normaliza con Date.UTC.
export function fourthBirthday(birthDate) {
    const parts = parse(birthDate);
    return parts ? iso(new Date(Date.UTC(parts.year + 4, parts.month - 1, parts.day))) : null;
}

// Se puede recibir mientras no cumpla cuatro años o si los cumplió dentro del ciclo en curso.
export function isWithinAgeLimit(birthDate, date) {
    const birthday = fourthBirthday(birthDate);
    const start = cycleStartFor(date);
    return Boolean(birthday && start) && birthday >= start;
}

// Situación del menor respecto al egreso por edad en la fecha dada; null si cumple cuatro en otro ciclo.
export function ageExit(birthDate, date) {
    const birthday = fourthBirthday(birthDate);
    const start = cycleStartFor(date);
    const end = cycleEndFor(date);
    if (!birthday || !start) return null;
    if (birthday > end) return null;
    const lastDay = cycleEndFor(birthday);
    const exitDate = iso(new Date(Date.UTC(Number(lastDay.slice(0, 4)), CYCLE_START_MONTH - 1, 1)));
    const status = birthday < start ? 'egreso_pendiente' : birthday > date ? 'cumple_en_ciclo' : 'permanencia';
    return { status, fourthBirthday: birthday, lastDay, exitDate, cycle: cycleLabel(birthday) };
}

// "2027-07-31" → "31 de julio de 2027"
export function formatDate(date) {
    const parts = parse(date);
    if (!parts) return String(date || '');
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)));
}

export function addDays(date, days) {
    const parts = parse(date);
    return parts ? iso(new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days))) : null;
}

// Suma meses sin desbordar: 31 de marzo menos 1 mes → 28 o 29 de febrero.
export function addMonths(date, months) {
    const parts = parse(date);
    if (!parts) return null;
    const target = new Date(Date.UTC(parts.year, parts.month - 1 + months, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(parts.day, lastDay));
    return iso(target);
}
