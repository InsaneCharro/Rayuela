import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import compression from 'compression';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';
import {createPool} from 'mysql2/promise';
import createRouter from './routes/router.js';
import { initializeGuarderiaTables } from './guarderia/schema.js';
import { BRAND, initials, bandSquare, credentialCode } from './guarderia/ui.js';
import { plural } from './guarderia/text.js';
import { MySQLSessionStore } from './guarderia/session-store.js';

const app = express();
const pool = createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME || 'ug',
    // MySQL 9 autentica con caching_sha2_password: después de reiniciar el servidor, la primera autenticación
    // completa exige un canal cifrado y mysql2 ya no pide la llave pública sin él. Se cifra con los certificados
    // que MySQL genera solo; dentro de la red de Docker no se verifica la autoridad. DB_SSL=false lo desactiva.
    ssl: process.env.DB_SSL === 'false' ? undefined : { rejectUnauthorized: false }
});

app.set('view engine', 'ejs');
app.set('views', './src/views');
// Las plantillas se compilan una sola vez (VIEW_CACHE=false las recompila en cada visita, útil al desarrollar).
app.set('view cache', process.env.VIEW_CACHE !== 'false');
// Nombre de la guardería y ayudantes de presentación disponibles en todas las vistas.
Object.assign(app.locals, { marca: BRAND, iniciales: initials, casilla: bandSquare, codigoCredencial: credentialCode, plural });

// Encabezados de seguridad. La política de contenido sólo admite recursos del propio servidor; se permiten
// scripts y estilos en línea porque las vistas los usan. No se fuerza HTTPS: la red local usa HTTP.
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'blob:'],
            fontSrc: ["'self'"],
            connectSrc: ["'self'"],
            upgradeInsecureRequests: null
        }
    },
    strictTransportSecurity: process.env.NODE_ENV === 'production',
    referrerPolicy: { policy: 'same-origin' }
}));
// Páginas, estilos y scripts viajan comprimidos (las fotos ya vienen comprimidas y se omiten solas).
app.use(compression());
app.use(express.urlencoded({ extended: false }));
// Fuentes e imágenes casi no cambian: el navegador las guarda una semana.
app.use('/fonts', express.static('src/public/fonts', { maxAge: '30d', immutable: true }));
app.use('/img', express.static('src/public/img', { maxAge: '7d' }));
app.use(express.static('src/public'));
// Bootstrap y sus iconos se sirven desde node_modules: la aplicación funciona sin internet.
app.use('/vendor/bootstrap', express.static('node_modules/bootstrap/dist', { maxAge: '7d' }));
app.use('/vendor/bootstrap-icons', express.static('node_modules/bootstrap-icons/font', { maxAge: '7d' }));
// Sesiones en MySQL: sobreviven a los reinicios de la aplicación.
const sessionStore = new MySQLSessionStore(pool);
app.use(session({
    name: 'mysql_node_session',
    store: sessionStore,
    secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 1000 * 60 * 60
    }
}));
app.use(createRouter(pool));

async function initializeDatabase(maxAttempts = 15) {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS usuarios (
                    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
                    nombre VARCHAR(100) NOT NULL,
                    apellido VARCHAR(100) NOT NULL,
                    email VARCHAR(255) NOT NULL,
                    password_hash VARCHAR(255) NOT NULL,
                    rol ENUM('administrador', 'operador', 'responsable', 'enfermeria') NOT NULL DEFAULT 'operador',
                    foto_contenido MEDIUMBLOB NULL,
                    foto_mime VARCHAR(20) NULL,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (id),
                    UNIQUE KEY usuarios_email_unique (email)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            `);

            const requiredColumns = [
                ['id', 'id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST'],
                ['apellido', 'apellido VARCHAR(100) NULL AFTER nombre'],
                ['email', 'email VARCHAR(255) NULL AFTER apellido'],
                ['password_hash', 'password_hash VARCHAR(255) NULL AFTER email'],
                ['created_at', 'created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
                ['rol', "rol ENUM('administrador', 'operador') NOT NULL DEFAULT 'operador'"]
            ];

            for (const [columnName, definition] of requiredColumns) {
                const [columns] = await pool.execute(
                    `SELECT 1
                     FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE()
                       AND TABLE_NAME = 'usuarios'
                       AND COLUMN_NAME = ?`,
                    [columnName]
                );

                if (columns.length === 0) {
                    await pool.query(`ALTER TABLE usuarios ADD COLUMN ${definition}`);
                }
            }

            const [[roleColumn]] = await pool.query(`
                SELECT COLUMN_TYPE FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'rol'
            `);
            // Sprint 3 agregó el rol responsable y Sprint 5 el rol de enfermería.
            if (!roleColumn.COLUMN_TYPE.includes("'responsable'") || !roleColumn.COLUMN_TYPE.includes("'enfermeria'")) {
                await pool.query(`
                    ALTER TABLE usuarios MODIFY COLUMN rol
                    ENUM('administrador', 'operador', 'responsable', 'enfermeria') NOT NULL DEFAULT 'operador'
                `);
            }
            const [photoColumns] = await pool.query(`
                SELECT COLUMN_NAME FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios'
                  AND COLUMN_NAME IN ('foto_contenido', 'foto_mime')
            `);
            const existingPhotoColumns = new Set(photoColumns.map((row) => row.COLUMN_NAME));
            if (!existingPhotoColumns.has('foto_contenido')) {
                await pool.query('ALTER TABLE usuarios ADD COLUMN foto_contenido MEDIUMBLOB NULL');
            }
            if (!existingPhotoColumns.has('foto_mime')) {
                await pool.query('ALTER TABLE usuarios ADD COLUMN foto_mime VARCHAR(20) NULL');
            }

            const [emailIndexes] = await pool.query(
                "SHOW INDEX FROM usuarios WHERE Key_name = 'usuarios_email_unique'"
            );

            if (emailIndexes.length === 0) {
                await pool.query(
                    'ALTER TABLE usuarios ADD UNIQUE KEY usuarios_email_unique (email)'
                );
            }

            if (process.env.ADMIN_EMAIL) {
                await pool.execute(
                    "UPDATE usuarios SET rol = 'administrador' WHERE email = ?",
                    [process.env.ADMIN_EMAIL.trim().toLowerCase()]
                );
            }

            await initializeGuarderiaTables(pool);
            return;
        } catch (error) {
            if (attempt === maxAttempts) {
                throw error;
            }

            console.log(`MySQL no está listo. Reintento ${attempt}/${maxAttempts}...`);
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
}

try {
    await initializeDatabase();
    app.listen(3000, () => {
        console.log('SERVIDOR ACTIVO EN PUERTO', 3000);
    });
} catch (error) {
    console.error('No fue posible inicializar MySQL:', error.message);
    process.exit(1);
}
