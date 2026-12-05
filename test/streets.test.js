import test from 'node:test';
import assert from 'node:assert/strict';
import { createStreetCatalog, normalizeGeo, stateCode, streetNames, suggestStreets } from '../src/guarderia/streets.js';

test('normaliza nombres y variantes de entidades', () => {
    assert.equal(normalizeGeo('  León, Gto. '), 'LEON GTO');
    assert.equal(stateCode('GUANAJUATO'), '11');
    assert.equal(stateCode('Veracruz'), '30');
    assert.equal(stateCode('Estado de México'), '15');
});

test('deduplica vialidades y sugiere por nombre sin exigir el tipo', () => {
    const names = streetNames([
        { tipovial: 'Calle', nomvial: 'Álamos' },
        { tipovial: 'Calle', nomvial: 'Álamos' },
        { tipovial: 'Avenida', nomvial: 'Álamos' },
        { tipovial: 'Calle', nomvial: 'Sin Nombre' }
    ]);
    assert.deepEqual(names, ['AVENIDA ÁLAMOS', 'CALLE ÁLAMOS']);
    assert.deepEqual(suggestStreets(names, 'alam'), names);
    assert.deepEqual(suggestStreets(names, 'a'), []);
});

test('consulta INEGI una sola vez y conserva el catálogo en MySQL', async () => {
    const calls = [];
    const queries = [];
    const record = async (sql, params) => {
        queries.push({ sql, params });
        return [[], []];
    };
    const connection = {
        execute: record,
        query: record,
        async beginTransaction() { queries.push({ sql: 'BEGIN' }); },
        async commit() { queries.push({ sql: 'COMMIT' }); },
        async rollback() { queries.push({ sql: 'ROLLBACK' }); },
        release() {}
    };
    const pool = { execute: record, async getConnection() { return connection; } };
    const request = async (url) => {
        calls.push(url);
        return {
            ok: true,
            async json() {
                return url.includes('/mgem/')
                    ? { datos: [{ nomgeo: 'León', cve_mun: '020' }] }
                    : { datos: [{ tipovial: 'Calle', nomvial: 'Álamos' }] };
            }
        };
    };
    const catalog = createStreetCatalog(pool, { request });
    assert.deepEqual(await catalog.suggest('Guanajuato', 'Leon', 'ALA'), ['CALLE ÁLAMOS']);
    assert.deepEqual(await catalog.suggest('GUANAJUATO', 'LEÓN', 'alam'), ['CALLE ÁLAMOS']);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /vialidades\/11\/020$/);
    assert.ok(queries.some(({ sql }) => sql.includes('INTO vialidades_municipios')), 'Marca el municipio como consultado');
    const streets = queries.find(({ sql }) => sql.includes('INTO vialidades (cve_ent, cve_mun, nombre)'));
    assert.deepEqual(streets.params, [[['11', '020', 'CALLE ÁLAMOS']]], 'Una fila por calle');
    assert.deepEqual(queries.filter(({ sql }) => ['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)).map(({ sql }) => sql), ['BEGIN', 'COMMIT']);
});
