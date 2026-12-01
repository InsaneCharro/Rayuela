import test from 'node:test';
import assert from 'node:assert/strict';
import { MySQLSessionStore } from '../src/guarderia/session-store.js';
import { createLoginLimiter, waitMessage } from '../src/guarderia/login-limiter.js';

// Base de datos falsa: guarda las sesiones en un Map y responde como mysql2/promise.
function fakeDb() {
    const rows = new Map();
    return {
        rows,
        async execute(sql, params) {
            if (sql.includes('SELECT datos')) {
                const row = rows.get(params[0]);
                return [row ? [row] : []];
            }
            if (sql.includes('INSERT INTO sesiones')) {
                rows.set(params[0], { expira: params[1], datos: params[2] });
                return [{ affectedRows: 1 }];
            }
            if (sql.includes('UPDATE sesiones')) {
                const row = rows.get(params[1]);
                if (row) row.expira = params[0];
                return [{ affectedRows: row ? 1 : 0 }];
            }
            if (sql.includes('DELETE FROM sesiones WHERE sid')) {
                rows.delete(params[0]);
                return [{ affectedRows: 1 }];
            }
            if (sql.includes('DELETE FROM sesiones WHERE expira')) {
                let removed = 0;
                for (const [sid, row] of rows) if (row.expira <= params[0]) { rows.delete(sid); removed += 1; }
                return [{ affectedRows: removed }];
            }
            throw new Error(`Consulta inesperada: ${sql}`);
        }
    };
}

const call = (fn, ...args) => new Promise((resolve, reject) => fn(...args, (error, value) => error ? reject(error) : resolve(value)));

test('las sesiones se guardan, se leen, se renuevan y se borran en MySQL', async () => {
    let clock = 1_000_000;
    const db = fakeDb();
    const store = new MySQLSessionStore(db, { cleanupMs: 0, now: () => clock });
    const sess = { cookie: { expires: new Date(clock + 60_000).toISOString() }, usuario: { id: 7 } };

    await call(store.set.bind(store), 'abc', sess);
    assert.deepEqual((await call(store.get.bind(store), 'abc')).usuario, { id: 7 });

    await call(store.touch.bind(store), 'abc', { cookie: { expires: new Date(clock + 120_000).toISOString() } });
    assert.equal(db.rows.get('abc').expira, clock + 120_000);

    clock += 130_000; // venció
    assert.equal(await call(store.get.bind(store), 'abc'), null);
    assert.equal(await store.clearExpired(), 1);

    await call(store.set.bind(store), 'def', { cookie: {} });
    assert.equal(db.rows.get('def').expira, clock + 60 * 60 * 1000, 'sin fecha de la cookie se usa una hora');
    await call(store.destroy.bind(store), 'def');
    assert.equal(db.rows.has('def'), false);
});

test('una sesión con datos dañados se trata como inexistente', async () => {
    const db = fakeDb();
    db.rows.set('roto', { expira: Date.now() + 60_000, datos: '{no es json' });
    const store = new MySQLSessionStore(db, { cleanupMs: 0 });
    assert.equal(await call(store.get.bind(store), 'roto'), null);
});

test('tras 5 intentos fallidos hay que esperar a que termine la ventana', () => {
    let clock = 0;
    const limiter = createLoginLimiter({ maxFailures: 5, windowMs: 15 * 60_000, now: () => clock });
    for (let i = 0; i < 4; i += 1) limiter.fail('Ana@Ejemplo.test', '10.0.0.1');
    assert.equal(limiter.retryAfter('ana@ejemplo.test', '10.0.0.1'), 0, 'con 4 fallos todavía puede intentar');
    limiter.fail('ana@ejemplo.test', '10.0.0.1');
    assert.equal(limiter.retryAfter('ana@ejemplo.test', '10.0.0.1'), 15 * 60);
    assert.equal(limiter.retryAfter('otra@ejemplo.test', '10.0.0.1'), 0, 'otro correo no se bloquea');

    clock += 10 * 60_000;
    assert.equal(limiter.retryAfter('ana@ejemplo.test', '10.0.0.1'), 5 * 60);
    clock += 5 * 60_000;
    assert.equal(limiter.retryAfter('ana@ejemplo.test', '10.0.0.1'), 0, 'la ventana terminó');
});

test('un inicio de sesión correcto reinicia el conteo y el mensaje indica los minutos', () => {
    const limiter = createLoginLimiter({ maxFailures: 2 });
    limiter.fail('luis@ejemplo.test', 'x');
    limiter.reset('luis@ejemplo.test', 'x');
    limiter.fail('luis@ejemplo.test', 'x');
    assert.equal(limiter.retryAfter('luis@ejemplo.test', 'x'), 0);
    assert.equal(waitMessage(61), 'Demasiados intentos fallidos. Espera 2 minutos e inténtalo de nuevo.');
    assert.equal(waitMessage(30), 'Demasiados intentos fallidos. Espera 1 minuto e inténtalo de nuevo.');
});
