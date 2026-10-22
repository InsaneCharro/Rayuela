export function upperText(value, maxLength) {
    if (typeof value !== 'string') return '';
    const normalized = value.trim().toLocaleUpperCase('es-MX');
    return maxLength === undefined ? normalized : normalized.slice(0, maxLength);
}
