import { ageInDays } from './rules.js';
import { isWithinAgeLimit } from './cycle.js';

// Rangos de edad de los grupos. Desde el Sprint 7 (HU 33) el último rango incluye la permanencia: quien
// cumple cuatro años dentro del ciclo sigue en su grupo hasta el 31 de julio.
export const AGE_BANDS = Object.freeze([
    { key: 'BEBES', label: 'De 30 días a menos de 1 año', years: 0 },
    { key: 'UNO_DOS', label: 'De 1 a menos de 2 años', years: 1 },
    { key: 'DOS_TRES', label: 'De 2 a menos de 3 años', years: 2 },
    { key: 'TRES_CUATRO', label: 'De 3 años al cierre del ciclo en que cumple 4', years: 3 }
]);

export function bandLabel(key) {
    return AGE_BANDS.find((band) => band.key === key)?.label || key;
}

// `permanence: false` es la regla de una inscripción nueva o un reingreso: exige menos de cuatro años.
export function ageBandFor(birthDate, operationDate, { permanence = true } = {}) {
    const days = ageInDays(birthDate, operationDate);
    if (days === null || days < 30) return null;
    const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number);
    const current = new Date(`${operationDate}T00:00:00.000Z`);
    for (let years = 1; years <= 4; years += 1) {
        const birthday = new Date(Date.UTC(birthYear + years, birthMonth - 1, birthDay));
        if (current < birthday) return AGE_BANDS[years - 1].key;
    }
    return permanence && isWithinAgeLimit(birthDate, operationDate) ? 'TRES_CUATRO' : null;
}
