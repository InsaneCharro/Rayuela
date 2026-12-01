// Respaldo de la base de datos de la guardería.
//   npm run respaldo   →   respaldos/guarderia-AAAA-MM-DD-HHMM.sql
// Usa mysqldump dentro del contenedor de MySQL. La contraseña se toma de .env y llega a docker por el
// entorno (-e MYSQL_PWD sin valor), así que no aparece en la línea de comandos ni en la salida.
import 'dotenv/config';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const container = process.env.MYSQL_CONTAINER || 'mysql_9';
const database = process.env.MYSQL_DATABASE || process.env.DB_NAME || 'ug';
const password = process.env.MYSQL_ROOT_PASSWORD || process.env.DB_PASSWORD;

if (!password) {
    console.error('Falta MYSQL_ROOT_PASSWORD (o DB_PASSWORD) en .env.');
    process.exit(1);
}

const pad = (value) => String(value).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
const folder = path.resolve(process.env.RESPALDOS_DIR || 'respaldos');
fs.mkdirSync(folder, { recursive: true });
const file = path.join(folder, `guarderia-${stamp}.sql`);

const args = [
    'exec', '-e', 'MYSQL_PWD', container,
    'mysqldump', '-uroot', '--single-transaction', '--routines', '--triggers', '--hex-blob',
    '--no-tablespaces', '--default-character-set=utf8mb4',
    // Las sesiones abiertas no se respaldan: la aplicación recrea la tabla al iniciar.
    `--ignore-table=${database}.sesiones`,
    database
];

const output = fs.createWriteStream(file);
const dump = spawn('docker', args, { env: { ...process.env, MYSQL_PWD: password }, stdio: ['ignore', 'pipe', 'pipe'] });
let errors = '';
dump.stdout.pipe(output);
dump.stderr.on('data', (chunk) => { errors += chunk; });
dump.on('error', (error) => {
    console.error(`No se pudo ejecutar docker: ${error.message}`);
    process.exitCode = 1;
});
dump.on('close', (code) => {
    output.end(() => {
        const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
        if (code !== 0 || size === 0) {
            fs.rmSync(file, { force: true });
            console.error(`El respaldo falló (código ${code}).${errors ? `\n${errors.trim()}` : ''}`);
            process.exitCode = 1;
            return;
        }
        console.log(`Respaldo listo: ${path.relative(process.cwd(), file)} (${(size / 1024).toFixed(0)} KB)`);
    });
});
