// Margen después del horario indicado en el que una dosis todavía "toca ahora" antes de marcarse atrasada.
export const DOSE_TOLERANCE_MINUTES = 30;

export const DOSE_STATUS = {
    atrasada: { label: 'Atrasada', color: 'danger', order: 0 },
    ahora: { label: 'Toca ahora', color: 'warning', order: 1 },
    proxima: { label: 'Próxima', color: 'light border', order: 2 },
    administrada: { label: 'Administrada', color: 'success', order: 3 },
    no_administrada: { label: 'No administrada', color: 'secondary', order: 3 }
};

function minutesOf(time) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(String(time || ''));
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

// Estado de una dosis del día (HU 17) según su horario, si ya se registró y la hora actual (HH:MM).
export function doseStatus(scheduledTime, administration, currentTime) {
    if (administration) return administration.administrado ? 'administrada' : 'no_administrada';
    const scheduled = minutesOf(scheduledTime);
    const now = minutesOf(currentTime);
    if (scheduled === null || now === null || now < scheduled) return 'proxima';
    return now - scheduled > DOSE_TOLERANCE_MINUTES ? 'atrasada' : 'ahora';
}

// Ordena el panel: primero lo atrasado, luego lo que toca, lo próximo y al final lo ya registrado; dentro, por hora.
export function sortDoses(doses) {
    return [...doses].sort((a, b) => DOSE_STATUS[a.estado].order - DOSE_STATUS[b.estado].order
        || String(a.horario_programado).localeCompare(String(b.horario_programado)));
}
