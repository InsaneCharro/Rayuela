import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Configura ADMIN_EMAIL con el correo del administrador.');
}

const db = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3308),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || process.env.MYSQL_ROOT_PASSWORD,
    database: process.env.DB_NAME || 'ug'
});

try {
    const [[row]] = await db.query('SELECT COUNT(*) AS total FROM usuarios');
    if (row.total !== 0) {
        throw new Error('Ya existen usuarios. Un administrador debe crear las cuentas desde /usuarios.');
    }
    const password = randomBytes(24).toString('base64url');
    await db.execute(
        'INSERT INTO usuarios (nombre, apellido, email, password_hash, rol) VALUES (?, ?, ?, ?, ?)',
        ['ADMINISTRACIÓN', 'GUARDERÍA', email, await bcrypt.hash(password, 12), 'administrador']
    );
    process.stdout.write(`Cuenta administradora creada para ${email}.\nContraseña inicial: ${password}\nCámbiala después de iniciar sesión.\n`);
} finally {
    await db.end();
}
