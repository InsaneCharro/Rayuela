// Acceso con JWT: al iniciar sesión se firma un token (HS256) con el id y el rol de la cuenta y viaja en una
// cookie httpOnly. Cada petición protegida lo verifica; la sesión del servidor ya no identifica a nadie y sólo
// guarda avisos, borradores de formularios y el token CSRF.
import jwt from 'jsonwebtoken';
import { createHmac, randomBytes } from 'node:crypto';

export const TOKEN_COOKIE = 'rayuela_token';
export const TOKEN_TTL_SECONDS = 60 * 60;
// A la mitad de su vida el token se renueva solo, para no cerrar la sesión de quien sigue trabajando.
export const TOKEN_RENEW_SECONDS = 30 * 60;
const ISSUER = 'rayuela';
const ALGORITHM = 'HS256';

// JWT_SECRET firma los tokens. Sin él se deriva uno de SESSION_SECRET (sin reutilizar la misma llave) y, si
// tampoco existe, uno al azar: entonces los tokens dejan de valer al reiniciar la app.
export function tokenSecret(env = process.env) {
    if (env.JWT_SECRET) return env.JWT_SECRET;
    if (env.SESSION_SECRET) return createHmac('sha256', env.SESSION_SECRET).update('rayuela-jwt').digest('hex');
    return randomBytes(32).toString('hex');
}

export function signAccessToken(user, secret, { now = Date.now() } = {}) {
    return jwt.sign({ rol: user.rol, iat: Math.floor(now / 1000) }, secret, {
        algorithm: ALGORITHM, expiresIn: TOKEN_TTL_SECONDS, issuer: ISSUER, subject: String(user.id)
    });
}

// Devuelve { id, rol, exp } o null si el token falta, está alterado, venció o lo firmó otra llave.
export function verifyAccessToken(token, secret, { now = Date.now() } = {}) {
    if (typeof token !== 'string' || !token) return null;
    try {
        const payload = jwt.verify(token, secret, {
            algorithms: [ALGORITHM], issuer: ISSUER, clockTimestamp: Math.floor(now / 1000)
        });
        const id = Number(payload.sub);
        if (!Number.isSafeInteger(id) || id <= 0 || typeof payload.rol !== 'string') return null;
        return { id, rol: payload.rol, exp: payload.exp };
    } catch {
        return null;
    }
}

export function needsRenewal(payload, { now = Date.now() } = {}) {
    return payload.exp - Math.floor(now / 1000) < TOKEN_RENEW_SECONDS;
}

export function tokenCookieOptions({ production = process.env.NODE_ENV === 'production' } = {}) {
    return { httpOnly: true, sameSite: 'lax', secure: production, path: '/', maxAge: TOKEN_TTL_SECONDS * 1000 };
}

// Lee una cookie del encabezado Cookie sin depender de cookie-parser.
export function readCookie(header, name) {
    if (typeof header !== 'string') return null;
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index === -1 || part.slice(0, index).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(index + 1).trim());
        } catch {
            return null;
        }
    }
    return null;
}
