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
