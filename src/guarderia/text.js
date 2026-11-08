export function upperText(value, maxLength) {
    if (typeof value !== 'string') return '';
    const normalized = value.trim().toLocaleUpperCase('es-MX');
    return maxLength === undefined ? normalized : normalized.slice(0, maxLength);
}

// Concordancia de número para contadores en pantalla: plural(1, 'menor', 'menores') → 'menor'.
export function plural(count, singular, pluralForm) {
    return Number(count) === 1 ? singular : pluralForm;
}
