import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { initializePostalCatalogTable } from '../src/guarderia/schema.js';
import { upperText } from '../src/guarderia/text.js';

const inputPath = process.argv[2];
if (!inputPath) {
    console.error('Uso: node scripts/import-codigos-postales.mjs ruta/CPdescarga.txt');
    process.exit(1);
}

const source = new TextDecoder('windows-1252').decode(await readFile(inputPath));
if (!source.includes('d_codigo|d_asenta|')) {
    throw new Error('El archivo no parece ser el catálogo TXT de Correos de México.');
}

const unique = new Map();
for (const line of source.split(/\r?\n/)) {
    const fields = line.split('|');
    const code = fields[0];
    if (!/^\d{5}$/.test(code) || fields.length < 5) continue;
    const row = [code, upperText(fields[1]), upperText(fields[3]), upperText(fields[4])];
    if (row.some((part) => !part)) continue;
    unique.set(row.join('|'), row);
}
if (unique.size < 100000) {
    throw new Error(`El catálogo parece incompleto: solo ${unique.size} asentamientos.`);
}

const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3308),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
    database: process.env.DB_NAME || process.env.MYSQL_DATABASE || 'ug'
});

try {
    await initializePostalCatalogTable(db);
    await db.beginTransaction();
    await db.query('DELETE FROM codigos_postales');
    const rows = [...unique.values()];
    for (let offset = 0; offset < rows.length; offset += 500) {
        const batch = rows.slice(offset, offset + 500);
        await db.execute(`
            INSERT INTO codigos_postales (codigo_postal, colonia, municipio, estado)
            VALUES ${batch.map(() => '(?, ?, ?, ?)').join(', ')}
        `, batch.flat());
    }
    await db.commit();
    console.log(`Catálogo postal cargado: ${rows.length} asentamientos.`);
} catch (error) {
    await db.rollback();
    throw error;
} finally {
    await db.end();
}
