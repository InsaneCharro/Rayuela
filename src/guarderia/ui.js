// Ayudantes de presentación que comparten todas las vistas (identidad Rayuela).
import { AGE_BANDS } from './age-bands.js';

// Nombre de la guardería en el menú, los títulos y el inicio de sesión: se cambia sólo aquí.
export const BRAND = Object.freeze({ nombre: 'Rayuela', lema: 'Guardería infantil' });

// Iniciales para el avatar de un menor sin foto: "VALENTINA", "RUIZ OCHOA" → "VR".
export function initials(nombre, apellidos) {
    const first = String(nombre || '').trim().charAt(0);
    const last = String(apellidos || '').trim().charAt(0);
    return (first + last).toLocaleUpperCase('es-MX') || '?';
}

// Casilla de la rayuela (1 a 4) del rango de edad de un grupo; null si no tiene rango.
export function bandSquare(bandKey) {
    const index = AGE_BANDS.findIndex((band) => band.key === bandKey);
    return index === -1 ? null : index + 1;
}

// Código de la credencial del menor (primer audio, min 08:47–09:10): "GDR-" y el número de ficha a 6 dígitos.
// Sólo identifica la ficha: no contiene datos personales y sin una sesión del personal no revela nada.
export const CREDENTIAL_PREFIX = 'GDR';

export function credentialCode(id) {
    return `${CREDENTIAL_PREFIX}-${String(id).padStart(6, '0')}`;
}

// "GDR-000017", "gdr000017" o " GDR-17 " → 17; cualquier otra cosa → null.
export function parseCredentialCode(text) {
    const match = /^GDR-?0*([1-9]\d{0,8})$/i.exec(String(text || '').trim());
    return match ? Number(match[1]) : null;
}
