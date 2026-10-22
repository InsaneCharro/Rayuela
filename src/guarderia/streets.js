import { upperText } from './text.js';

const STATE_NAMES = [
    'AGUASCALIENTES', 'BAJA CALIFORNIA', 'BAJA CALIFORNIA SUR', 'CAMPECHE',
    'COAHUILA DE ZARAGOZA', 'COLIMA', 'CHIAPAS', 'CHIHUAHUA',
    'CIUDAD DE MÉXICO', 'DURANGO', 'GUANAJUATO', 'GUERRERO',
    'HIDALGO', 'JALISCO', 'MÉXICO', 'MICHOACÁN DE OCAMPO',
    'MORELOS', 'NAYARIT', 'NUEVO LEÓN', 'OAXACA', 'PUEBLA',
    'QUERÉTARO', 'QUINTANA ROO', 'SAN LUIS POTOSÍ', 'SINALOA',
    'SONORA', 'TABASCO', 'TAMAULIPAS', 'TLAXCALA',
    'VERACRUZ DE IGNACIO DE LA LLAVE', 'YUCATÁN', 'ZACATECAS'
];

export function normalizeGeo(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLocaleUpperCase('es-MX').replace(/[^A-Z0-9]+/g, ' ').trim();
}

const STATE_CODES = new Map(STATE_NAMES.map((name, index) => [normalizeGeo(name), String(index + 1).padStart(2, '0')]));
for (const [alias, canonical] of [
    ['COAHUILA', 'COAHUILA DE ZARAGOZA'],
    ['CDMX', 'CIUDAD DE MÉXICO'],
    ['DISTRITO FEDERAL', 'CIUDAD DE MÉXICO'],
    ['ESTADO DE MÉXICO', 'MÉXICO'],
    ['MICHOACÁN', 'MICHOACÁN DE OCAMPO'],
    ['VERACRUZ', 'VERACRUZ DE IGNACIO DE LA LLAVE']
]) STATE_CODES.set(normalizeGeo(alias), STATE_CODES.get(normalizeGeo(canonical)));

export function stateCode(name) {
    return STATE_CODES.get(normalizeGeo(name)) || null;
}

export function streetNames(records) {
    const names = new Set();
    for (const row of records) {
        const name = upperText(row.nomvial, 110);
        if (!name || normalizeGeo(name) === 'SIN NOMBRE') continue;
        const type = upperText(row.tipovial, 20);
        const full = type && type !== 'NINGUNO' ? `${type} ${name}` : name;
        if (full.length <= 160) names.add(full);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'es-MX'));
}

export function suggestStreets(names, query, limit = 12) {
    const needle = normalizeGeo(query);
    if (needle.length < 2) return [];
    const starts = [];
    const contains = [];
    for (const name of names) {
        const normalized = normalizeGeo(name);
        const withoutType = normalized.replace(/^[A-Z ]+? (?=\S)/, '');
        if (normalized.startsWith(needle) || withoutType.startsWith(needle)) starts.push(name);
        else if (normalized.includes(needle)) contains.push(name);
    }
    return starts.concat(contains).slice(0, limit);
}

export function createStreetCatalog(pool, { request = fetch } = {}) {
    const municipalityCache = new Map();
    const pending = new Map();

    async function getJson(path) {
        const response = await request(`https://gaia.inegi.org.mx/wscatgeo/v2/${path}`, {
            signal: AbortSignal.timeout(45000),
            headers: { Accept: 'application/json' }
        });
        if (!response.ok) throw new Error(`INEGI respondió ${response.status}`);
        const result = await response.json();
        if (!Array.isArray(result.datos)) throw new Error('Respuesta de INEGI sin catálogo');
        return result.datos;
    }

    async function municipalityCode(state, municipality) {
        const code = stateCode(state);
        if (!code) return null;
        if (!municipalityCache.has(code)) {
            const task = getJson(`mgem/${code}`).catch((error) => {
                municipalityCache.delete(code);
                throw error;
            });
            municipalityCache.set(code, task);
        }
        const records = await municipalityCache.get(code);
        const match = records.find((row) => normalizeGeo(row.nomgeo) === normalizeGeo(municipality));
        return match ? { state: code, municipality: match.cve_mun } : null;
    }

    async function loadNames(state, municipality) {
        const codes = await municipalityCode(state, municipality);
        if (!codes) return null;
        const key = `${codes.state}${codes.municipality}`;
        if (!pending.has(key)) {
            const task = (async () => {
                const [cached] = await pool.execute(
                    'SELECT nombres_json FROM vialidades_cache WHERE cve_ent = ? AND cve_mun = ?',
                    [codes.state, codes.municipality]
                );
                if (cached.length) return JSON.parse(cached[0].nombres_json);
                const names = streetNames(await getJson(`vialidades/${codes.state}/${codes.municipality}`));
                await pool.execute(`
                    INSERT INTO vialidades_cache (cve_ent, cve_mun, nombres_json)
                    VALUES (?, ?, ?)
                    ON DUPLICATE KEY UPDATE nombres_json = VALUES(nombres_json), updated_at = CURRENT_TIMESTAMP
                `, [codes.state, codes.municipality, JSON.stringify(names)]);
                return names;
            })().catch((error) => {
                pending.delete(key);
                throw error;
            });
            pending.set(key, task);
        }
        return pending.get(key);
    }

    return { loadNames, suggest: async (state, municipality, query) => {
        const names = await loadNames(state, municipality);
        return names === null ? null : suggestStreets(names, query);
    } };
}
