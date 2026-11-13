// Resumen operativo del día para recepción e inicio.

export const TODAY_STATUS = {
    pendiente: { label: 'Por recibir', color: 'warning', order: 0 },
    rechazado: { label: 'Rechazado', color: 'danger', order: 1 },
    recibido: { label: 'Recibido', color: 'success', order: 2 },
    entregado: { label: 'Entregado', color: 'secondary', order: 3 },
    sin_grupo: { label: 'Sin grupo', color: 'light border', order: 4 }
};

// Estado del menor hoy: entregado si ya salió con una persona autorizada, recibido si tiene una recepción
// aceptada, rechazado si sólo tiene rechazos, por recibir si está inscrito sin intentos y sin grupo si no
// puede recibirse todavía.
export function todayStatus({ grupo_nombre: groupName, hora_recibido: acceptedAt, rechazos_hoy: rejections, hora_entregado: deliveredAt }) {
    if (acceptedAt && deliveredAt) return 'entregado';
    if (acceptedAt) return 'recibido';
    if (Number(rejections) > 0) return 'rechazado';
    return groupName ? 'pendiente' : 'sin_grupo';
}

// Lo que falta atender va primero; dentro de cada estado, por nombre.
export function sortByTodayStatus(children) {
    return [...children].sort((a, b) => TODAY_STATUS[a.estadoHoy].order - TODAY_STATUS[b.estadoHoy].order
        || `${a.nombre} ${a.apellidos}`.localeCompare(`${b.nombre} ${b.apellidos}`, 'es'));
}

// "2026-11-08" → "domingo 8 de noviembre de 2026"
export function formatLongDate(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!match) return String(date || '');
    return new Intl.DateTimeFormat('es-MX', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
}

export async function loadTodaySummary(db, date) {
    const [[row]] = await db.execute(`
        SELECT
            (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
             WHERE i.fin_at IS NULL AND g.activo = TRUE) AS inscritos,
            (SELECT COUNT(DISTINCT r.menor_id) FROM recepciones r
             WHERE r.fecha_operativa = ? AND r.estado = 'aceptado') AS recibidos,
            (SELECT COUNT(*) FROM inscripciones_grupo i JOIN grupos g ON g.id = i.grupo_id
             WHERE i.fin_at IS NULL AND g.activo = TRUE
               AND NOT EXISTS (SELECT 1 FROM recepciones r WHERE r.menor_id = i.menor_id
                               AND r.fecha_operativa = ? AND r.estado = 'aceptado')) AS faltan,
            (SELECT COUNT(DISTINCT r.menor_id) FROM recepciones r
             WHERE r.fecha_operativa = ? AND r.estado = 'rechazado'
               AND NOT EXISTS (SELECT 1 FROM recepciones a WHERE a.menor_id = r.menor_id
                               AND a.fecha_operativa = r.fecha_operativa AND a.estado = 'aceptado')) AS rechazados,
            (SELECT COUNT(*) FROM entregas e WHERE e.fecha_operativa = ?) AS entregados
    `, [date, date, date, date]);
    return {
        inscritos: Number(row.inscritos),
        recibidos: Number(row.recibidos),
        faltan: Number(row.faltan),
        rechazados: Number(row.rechazados),
        entregados: Number(row.entregados)
    };
}
