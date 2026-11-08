export const SUPPLY_LABELS = { panales: 'Pañales', leche: 'Leche' };

// Avisos progresivos de HU 18: con 3, 2 y 1 días restantes; en 0 la recepción queda bloqueada.
// Cada recepción aceptada descuenta un día, así que con 1 día la siguiente admisión ya se bloquearía.
export function supplyAlert(supply) {
    if (!supply?.activo) return null;
    const days = Number(supply.dias_restantes);
    const label = SUPPLY_LABELS[supply.tipo] || 'Material';
    if (days === 0) {
        return { level: 4, color: 'danger', badge: `${label}: AGOTADO`,
            message: `${label} agotado: la recepción queda bloqueada hasta reponerlo.` };
    }
    if (days === 1) {
        return { level: 3, color: 'danger', badge: `${label}: 1 día · último aviso`,
            message: `Último aviso: queda 1 día de ${label.toLowerCase()}. Si no se repone, la siguiente recepción se bloqueará.` };
    }
    if (days === 2) {
        return { level: 2, color: 'warning', badge: `${label}: 2 días · segundo aviso`,
            message: `Segundo aviso: quedan 2 días de ${label.toLowerCase()}; pide a la familia que lo reponga.` };
    }
    if (days === 3) {
        return { level: 1, color: 'info', badge: `${label}: 3 días · primer aviso`,
            message: `Primer aviso: quedan 3 días de ${label.toLowerCase()}; informa a la familia.` };
    }
    return null;
}
