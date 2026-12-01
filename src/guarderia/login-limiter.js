// Límite de intentos fallidos de inicio de sesión por correo y origen: tras 5 fallos en 15 minutos hay que
// esperar a que termine la ventana. Un inicio de sesión correcto reinicia el conteo.
// Vive en memoria: un reinicio de la aplicación lo limpia, lo cual es aceptable para este propósito.

export function createLoginLimiter({ maxFailures = 5, windowMs = 15 * 60 * 1000, maxEntries = 5000, now = Date.now } = {}) {
    const attempts = new Map();
    const keyFor = (email, origin) => `${String(email || '').trim().toLowerCase()}|${origin || ''}`;

    function current(key) {
        const entry = attempts.get(key);
        if (entry && now() - entry.first >= windowMs) {
            attempts.delete(key);
            return null;
        }
        return entry || null;
    }

    function prune() {
        for (const [key] of attempts) current(key);
        // Si aún así hay demasiadas entradas, se descartan las más antiguas.
        while (attempts.size > maxEntries) attempts.delete(attempts.keys().next().value);
    }

    return {
        // Segundos que faltan para volver a intentar; 0 si puede intentar ya.
        retryAfter(email, origin) {
            const entry = current(keyFor(email, origin));
            if (!entry || entry.count < maxFailures) return 0;
            return Math.max(1, Math.ceil((entry.first + windowMs - now()) / 1000));
        },
        fail(email, origin) {
            const key = keyFor(email, origin);
            const entry = current(key);
            if (entry) entry.count += 1;
            else attempts.set(key, { count: 1, first: now() });
            if (attempts.size > maxEntries) prune();
        },
        reset(email, origin) {
            attempts.delete(keyFor(email, origin));
        },
        size() {
            return attempts.size;
        }
    };
}

// "Espera 12 minutos" / "Espera 1 minuto"
export function waitMessage(seconds) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `Demasiados intentos fallidos. Espera ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'} e inténtalo de nuevo.`;
}
