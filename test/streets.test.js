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
    const pool = {
        async execute(sql, params) {
            queries.push({ sql, params });
            return [[], []];
        }
    };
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
    assert.ok(queries.some(({ sql }) => sql.includes('INSERT INTO vialidades_cache')));
});
