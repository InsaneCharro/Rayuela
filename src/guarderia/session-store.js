// Sesiones guardadas en MySQL: sobreviven a un reinicio de la aplicación y no crecen sin límite en memoria.
// Tabla `sesiones` (la crea initializeGuarderiaTables). La expiración se guarda en milisegundos.
import session from 'express-session';

const noop = () => {};

export class MySQLSessionStore extends session.Store {
    constructor(db, { ttlMs = 60 * 60 * 1000, cleanupMs = 15 * 60 * 1000, now = Date.now } = {}) {
        super();
        this.db = db;
        this.ttlMs = ttlMs;
        this.now = now;
        if (cleanupMs) {
            this.timer = setInterval(() => {
                this.clearExpired().catch((error) => console.error('No se pudieron limpiar las sesiones vencidas:', error.message));
            }, cleanupMs);
            this.timer.unref?.();
        }
    }

    expiresFor(sess) {
        const expires = sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : NaN;
        return Number.isFinite(expires) ? expires : this.now() + this.ttlMs;
    }

    get(sid, callback) {
        this.db.execute('SELECT datos, expira FROM sesiones WHERE sid = ? LIMIT 1', [sid])
            .then(([rows]) => {
                const row = rows[0];
                if (!row || Number(row.expira) <= this.now()) return callback(null, null);
                try {
                    return callback(null, JSON.parse(row.datos));
                } catch {
                    return callback(null, null);
                }
            })
            .catch((error) => callback(error));
    }

    set(sid, sess, callback = noop) {
        this.db.execute(`
            INSERT INTO sesiones (sid, expira, datos) VALUES (?, ?, ?) AS nueva
            ON DUPLICATE KEY UPDATE expira = nueva.expira, datos = nueva.datos
        `, [sid, this.expiresFor(sess), JSON.stringify(sess)])
            .then(() => callback(null))
            .catch((error) => callback(error));
    }

    touch(sid, sess, callback = noop) {
        this.db.execute('UPDATE sesiones SET expira = ? WHERE sid = ?', [this.expiresFor(sess), sid])
            .then(() => callback(null))
            .catch((error) => callback(error));
    }

    destroy(sid, callback = noop) {
        this.db.execute('DELETE FROM sesiones WHERE sid = ?', [sid])
            .then(() => callback(null))
            .catch((error) => callback(error));
    }

    async clearExpired() {
        const [result] = await this.db.execute('DELETE FROM sesiones WHERE expira <= ?', [this.now()]);
        return result.affectedRows || 0;
    }

    close() {
        if (this.timer) clearInterval(this.timer);
    }
}
