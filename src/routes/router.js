import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import createGuarderiaRouter from './guarderia.js';
import { upperText } from '../guarderia/text.js';
import { localOperationTime } from '../guarderia/rules.js';
import { formatLongDate, loadTodaySummary } from '../guarderia/today.js';
import { ATTENTION_DECISIONS, loadNursingSummary } from '../guarderia/nursing.js';
import {
    loadAdminOverview, loadDayAlerts, loadGroupPresence, loadNursingOverview, loadPendingArrivals, loadResponsibleOverview, loadTodayArrivals
} from '../guarderia/dashboard.js';
import { AGE_EXIT_STATUS } from '../guarderia/cycle.js';
import { formatMoney } from '../guarderia/fees.js';
import { NOTICE_TYPES } from '../guarderia/withdrawals.js';
import { bandLabel } from '../guarderia/age-bands.js';
import { createLoginLimiter, waitMessage } from '../guarderia/login-limiter.js';
import {
    TOKEN_COOKIE, needsRenewal, readCookie, signAccessToken, tokenCookieOptions, tokenSecret, verifyAccessToken
} from '../guarderia/auth-token.js';
import sharp from 'sharp';
import { photoMime, receiveFile, uploadPhoto } from '../guarderia/uploads.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CSRF_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function createCsrfToken() {
    return randomBytes(32).toString('hex');
}

function setCsrfToken(req, res, token = createCsrfToken()) {
    req.session.csrfToken = token;
    res.locals.csrfToken = token;
    return token;
}

function attachCsrfToken(req, res, next) {
    const storedToken = req.session.csrfToken;

    if (typeof storedToken === 'string' && CSRF_TOKEN_PATTERN.test(storedToken)) {
        res.locals.csrfToken = storedToken;
    } else {
        setCsrfToken(req, res);
    }

    return next();
}

function requireCsrf(req, res, next) {
    const storedToken = req.session.csrfToken;
    const submittedToken = req.body?._csrf;

    if (
        typeof storedToken !== 'string'
        || typeof submittedToken !== 'string'
        || !CSRF_TOKEN_PATTERN.test(storedToken)
        || !CSRF_TOKEN_PATTERN.test(submittedToken)
    ) {
        return res.status(403).send('Solicitud rechazada: token CSRF inválido o ausente. Recarga la página e inténtalo de nuevo.');
    }

    const storedBuffer = Buffer.from(storedToken, 'hex');
    const submittedBuffer = Buffer.from(submittedToken, 'hex');

    if (!timingSafeEqual(storedBuffer, submittedBuffer)) {
        return res.status(403).send('Solicitud rechazada: token CSRF inválido o ausente. Recarga la página e inténtalo de nuevo.');
    }

    return next();
}

function requireAdmin(req, res, next) {
    return req.usuario?.rol === 'administrador'
        ? next() : res.status(403).send('Se requiere permiso de administrador.');
}

function getFormData(body) {
    return {
        nombre: upperText(body.nombre),
        apellido: upperText(body.apellido),
        email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : '',
        rol: typeof body.rol === 'string' ? body.rol.trim().toLowerCase() : ''
    };
}

function validateUser({ nombre, apellido, email, rol }, password, { passwordRequired = true } = {}) {
    if (!nombre || !apellido || !email || (passwordRequired && !password)) {
        return 'Completa todos los campos obligatorios.';
    }

    if (!EMAIL_PATTERN.test(email)) {
        return 'Ingresa un correo electrónico válido.';
    }

    if (!['administrador', 'operador', 'responsable', 'enfermeria'].includes(rol)) {
        return 'Selecciona un rol válido.';
    }

    if (password && password.length < 8) {
        return 'La contraseña debe tener al menos 8 caracteres.';
    }

    if (nombre.length > 100 || apellido.length > 100 || email.length > 255) {
        return 'Uno o más campos exceden la longitud permitida.';
    }

    return null;
}

function parseUserId(value) {
    return /^\d+$/.test(value) && Number(value) > 0 ? Number(value) : null;
}

export default function createRouter(pool) {
    const router = Router();
    const loginLimiter = createLoginLimiter();
    const secret = tokenSecret();

    function issueAccessToken(res, usuario) {
        res.cookie(TOKEN_COOKIE, signAccessToken(usuario, secret), tokenCookieOptions());
    }

    function clearAccessToken(res) {
        const { maxAge, ...options } = tokenCookieOptions();
        res.clearCookie(TOKEN_COOKIE, options);
    }

    // La identidad sale sólo del JWT de la cookie: sin token válido no hay cuenta, aunque exista la sesión.
    // La cuenta se vuelve a leer de la base en cada petición, así que una baja o un cambio de rol aplican de
    // inmediato; si el rol cambió o el token ya pasó la mitad de su vida, se firma uno nuevo.
    async function identifyUser(req, res, next) {
        req.usuario = null;
        const token = readCookie(req.headers.cookie, TOKEN_COOKIE);
        if (!token) return next();
        const payload = verifyAccessToken(token, secret);
        if (!payload) {
            clearAccessToken(res);
            return next();
        }
        try {
            const [rows] = await pool.execute(
                'SELECT id, nombre, apellido, email, rol FROM usuarios WHERE id = ? LIMIT 1',
                [payload.id]
            );
            if (!rows.length) {
                clearAccessToken(res);
                return next();
            }
            req.usuario = rows[0];
            res.locals.usuarioActual = rows[0];
            if (rows[0].rol !== payload.rol || needsRenewal(payload)) issueAccessToken(res, rows[0]);
            return next();
        } catch (error) {
            return next(error);
        }
    }

    function requireAuth(req, res, next) {
        return req.usuario ? next() : res.redirect('/login');
    }

    router.use(identifyUser);
    router.use(attachCsrfToken);

    router.get('/', async (req, res) => {
        const loginExitoso = req.session.loginExitoso === true;
        delete req.session.loginExitoso;
        const usuario = req.usuario || null;
        // Cada rol ve su tablero: recepción y administración el día y la ocupación; enfermería sus pendientes;
        // la persona responsable sus grupos y avisos.
        let resumenHoy = null;
        let resumenEnfermeria = null;
        let tablero = null;
        let fechaLarga = '';
        if (usuario) {
            try {
                const operacion = localOperationTime();
                const fecha = operacion.date;
                fechaLarga = formatLongDate(fecha);
                if (usuario.rol === 'enfermeria') {
                    [resumenEnfermeria, tablero] = await Promise.all([loadNursingSummary(pool, fecha), loadNursingOverview(pool, fecha)]);
                } else if (usuario.rol === 'responsable') {
                    tablero = await loadResponsibleOverview(pool, usuario.id, fecha);
                } else {
                    const [resumen, pendientes, llegadas, avisos, presencia, admin] = await Promise.all([
                        loadTodaySummary(pool, fecha), loadPendingArrivals(pool, fecha, 7), loadTodayArrivals(pool, fecha, 5),
                        loadDayAlerts(pool, fecha, operacion.time), loadGroupPresence(pool, fecha),
                        usuario.rol === 'administrador' ? loadAdminOverview(pool, fecha) : null
                    ]);
                    resumenHoy = resumen;
                    tablero = { pendientes, llegadas, avisos, presencia, admin };
                }
            } catch (error) {
                console.error('Error al cargar el tablero de inicio:', error);
            }
        }

        res.render('index', {
            title: 'Inicio',
            usuario,
            loginExitoso,
            resumenHoy,
            resumenEnfermeria,
            tablero,
            fechaLarga,
            estadosEgreso: AGE_EXIT_STATUS,
            decisionesEnfermeria: ATTENTION_DECISIONS,
            tiposAviso: NOTICE_TYPES,
            moneda: formatMoney,
            rangoEdad: bandLabel
        });
    });

    router.get('/login', (req, res) => {
        if (req.usuario) {
            return res.redirect('/');
        }

        res.render('login', {
            title: 'Iniciar sesión',
            registroCreado: req.query.registro === 'exitoso',
            cuentaEliminada: req.query.cuenta === 'eliminada',
            error: null,
            email: ''
        });
    });

    router.post('/login', requireCsrf, async (req, res) => {
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        let sessionRegenerada = false;

        if (!email || !password) {
            return res.status(400).render('login', {
                title: 'Iniciar sesión',
                registroCreado: false,
                cuentaEliminada: false,
                error: 'Ingresa tu correo electrónico y contraseña.',
                email
            });
        }

        // Tras varios intentos fallidos con el mismo correo hay que esperar; ni siquiera se compara la contraseña.
        const espera = loginLimiter.retryAfter(email, req.ip);
        if (espera) {
            res.set('Retry-After', String(espera));
            return res.status(429).render('login', {
                title: 'Iniciar sesión',
                registroCreado: false,
                cuentaEliminada: false,
                error: waitMessage(espera),
                email
            });
        }

        try {
            const [usuarios] = await pool.execute(
                `SELECT id, nombre, apellido, email, password_hash, rol
                 FROM usuarios
                 WHERE email = ?
                 LIMIT 1`,
                [email]
            );
            const usuario = usuarios[0];
            const credencialesValidas = usuario?.password_hash
                ? await bcrypt.compare(password, usuario.password_hash)
                : false;

            if (!credencialesValidas) {
                loginLimiter.fail(email, req.ip);
                return res.status(401).render('login', {
                    title: 'Iniciar sesión',
                    registroCreado: false,
                    cuentaEliminada: false,
                    error: 'El correo electrónico o la contraseña son incorrectos.',
                    email
                });
            }

            loginLimiter.reset(email, req.ip);
            await new Promise((resolve, reject) => {
                req.session.regenerate((error) => error ? reject(error) : resolve());
            });
            sessionRegenerada = true;
            setCsrfToken(req, res);

            // El acceso queda en el JWT; la sesión nueva sólo guarda el aviso de bienvenida y el token CSRF.
            issueAccessToken(res, usuario);
            req.session.loginExitoso = true;

            await new Promise((resolve, reject) => {
                req.session.save((error) => error ? reject(error) : resolve());
            });

            return res.redirect('/');
        } catch (error) {
            console.error('Error al validar las credenciales:', error);
            if (sessionRegenerada) {
                clearAccessToken(res);
                delete req.session.loginExitoso;
            }
            return res.status(500).render('login', {
                title: 'Iniciar sesión',
                registroCreado: false,
                cuentaEliminada: false,
                error: 'No fue posible iniciar sesión. Inténtalo de nuevo.',
                email
            });
        }
    });

    router.post('/logout', requireCsrf, async (req, res) => {
        await new Promise((resolve, reject) => {
            req.session.destroy((error) => error ? reject(error) : resolve());
        });
        res.clearCookie('mysql_node_session');
        clearAccessToken(res);
        return res.redirect('/login');
    });

    router.get('/crear', (req, res) => res.redirect('/login'));
    router.get('/registrar', (req, res) => res.redirect('/login'));
    router.post('/crear', (req, res) => res.status(403).send('El registro de cuentas está reservado al administrador.'));

    router.get('/usuarios', requireAuth, requireAdmin, async (req, res) => {
        try {
            const [usuarios] = await pool.query(
                'SELECT id, nombre, apellido, email, rol, (foto_mime IS NOT NULL) AS tiene_foto, created_at FROM usuarios ORDER BY id DESC'
            );
            const flash = req.session.flash || null;
            delete req.session.flash;

            return res.render('usuarios', {
                title: 'Usuarios',
                usuarioActual: req.usuario,
                usuarios,
                flash,
                formatearFecha: (fecha) => new Intl.DateTimeFormat('es-MX', {
                    dateStyle: 'medium',
                    timeStyle: 'short'
                }).format(new Date(fecha))
            });
        } catch (error) {
            console.error('Error al consultar los usuarios:', error);
            return res.status(500).render('usuarios', {
                title: 'Usuarios',
                usuarioActual: req.usuario,
                usuarios: [],
                flash: { type: 'danger', message: 'No fue posible consultar los usuarios.' },
                formatearFecha: () => ''
            });
        }
    });

    router.get('/usuarios/nuevo', requireAuth, requireAdmin, (req, res) => {
        res.render('usuario-form', {
            title: 'Nuevo usuario',
            heading: 'Dar de alta usuario',
            submitLabel: 'Guardar usuario',
            action: '/usuarios',
            passwordRequired: true,
            error: null,
            datos: { nombre: '', apellido: '', email: '', rol: 'operador' }
        });
    });

    router.post('/usuarios', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
        const datos = getFormData(req.body);
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        const validationError = validateUser(datos, password);

        if (validationError) {
            return res.status(400).render('usuario-form', {
                title: 'Nuevo usuario',
                heading: 'Dar de alta usuario',
                submitLabel: 'Guardar usuario',
                action: '/usuarios',
                passwordRequired: true,
                error: validationError,
                datos
            });
        }

        try {
            const passwordHash = await bcrypt.hash(password, 12);
            await pool.execute(
                'INSERT INTO usuarios (nombre, apellido, email, password_hash, rol) VALUES (?, ?, ?, ?, ?)',
                [datos.nombre, datos.apellido, datos.email, passwordHash, datos.rol]
            );
            req.session.flash = { type: 'success', message: 'Usuario creado correctamente.' };
            return res.redirect('/usuarios');
        } catch (error) {
            const message = error.code === 'ER_DUP_ENTRY'
                ? 'Ya existe un usuario registrado con ese correo electrónico.'
                : 'No fue posible crear el usuario. Inténtalo de nuevo.';

            if (error.code !== 'ER_DUP_ENTRY') {
                console.error('Error al crear el usuario:', error);
            }

            return res.status(error.code === 'ER_DUP_ENTRY' ? 409 : 500).render('usuario-form', {
                title: 'Nuevo usuario',
                heading: 'Dar de alta usuario',
                submitLabel: 'Guardar usuario',
                action: '/usuarios',
                passwordRequired: true,
                error: message,
                datos
            });
        }
    });

    router.get('/usuarios/:id/editar', requireAuth, requireAdmin, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) {
            return res.status(404).send('Usuario no encontrado.');
        }

        try {
            const [usuarios] = await pool.execute(
                `SELECT id, nombre, apellido, email, rol,
                        (foto_mime IS NOT NULL) AS tiene_foto
                 FROM usuarios WHERE id = ? LIMIT 1`,
                [id]
            );
            const datos = usuarios[0];

            if (!datos) {
                return res.status(404).send('Usuario no encontrado.');
            }

            const flash = req.session.flash || null;
            delete req.session.flash;

            return res.render('usuario-form', {
                title: 'Editar usuario',
                heading: 'Editar usuario',
                submitLabel: 'Guardar cambios',
                action: `/usuarios/${id}/editar`,
                passwordRequired: false,
                error: null,
                flash,
                datos
            });
        } catch (error) {
            console.error('Error al consultar el usuario:', error);
            return res.status(500).send('No fue posible consultar el usuario.');
        }
    });

    router.post('/usuarios/:id/editar', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) {
            return res.status(404).send('Usuario no encontrado.');
        }

        const datos = { id, ...getFormData(req.body) };
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        const validationError = validateUser(datos, password, { passwordRequired: false });

        if (validationError) {
            return res.status(400).render('usuario-form', {
                title: 'Editar usuario',
                heading: 'Editar usuario',
                submitLabel: 'Guardar cambios',
                action: `/usuarios/${id}/editar`,
                passwordRequired: false,
                error: validationError,
                datos
            });
        }

        try {
            const [[target]] = await pool.execute('SELECT rol FROM usuarios WHERE id = ? LIMIT 1', [id]);
            if (!target) return res.status(404).send('Usuario no encontrado.');
            if (target.rol === 'administrador' && datos.rol !== 'administrador') {
                const [[count]] = await pool.query("SELECT COUNT(*) AS total FROM usuarios WHERE rol = 'administrador'");
                if (Number(count.total) <= 1) {
                    return res.status(400).render('usuario-form', {
                        title: 'Editar usuario', heading: 'Editar usuario', submitLabel: 'Guardar cambios',
                        action: `/usuarios/${id}/editar`, passwordRequired: false,
                        error: 'Debe permanecer al menos una cuenta administradora.', datos
                    });
                }
            }
            if (target.rol === 'responsable' && datos.rol !== 'responsable') {
                const [[assigned]] = await pool.execute(`
                    SELECT COUNT(*) AS total FROM grupos WHERE responsable_id = ? AND activo = TRUE
                `, [id]);
                if (Number(assigned.total)) {
                    return res.status(400).render('usuario-form', {
                        title: 'Editar usuario', heading: 'Editar usuario', submitLabel: 'Guardar cambios',
                        action: `/usuarios/${id}/editar`, passwordRequired: false,
                        error: 'Reasigna sus grupos activos antes de cambiar el rol.', datos
                    });
                }
            }
            const query = password
                ? 'UPDATE usuarios SET nombre = ?, apellido = ?, email = ?, rol = ?, password_hash = ? WHERE id = ?'
                : 'UPDATE usuarios SET nombre = ?, apellido = ?, email = ?, rol = ? WHERE id = ?';
            const params = password
                ? [datos.nombre, datos.apellido, datos.email, datos.rol, await bcrypt.hash(password, 12), id]
                : [datos.nombre, datos.apellido, datos.email, datos.rol, id];
            const [result] = await pool.execute(query, params);

            if (result.affectedRows === 0) {
                return res.status(404).send('Usuario no encontrado.');
            }

            // Si la cuenta editada es la propia, su JWT se firma de nuevo con el rol que quedó.
            if (Number(req.usuario.id) === id) issueAccessToken(res, { id, rol: datos.rol });

            req.session.flash = { type: 'success', message: 'Usuario actualizado correctamente.' };
            return res.redirect('/usuarios');
        } catch (error) {
            const message = error.code === 'ER_DUP_ENTRY'
                ? 'Ya existe un usuario registrado con ese correo electrónico.'
                : 'No fue posible actualizar el usuario. Inténtalo de nuevo.';

            if (error.code !== 'ER_DUP_ENTRY') {
                console.error('Error al actualizar el usuario:', error);
            }

            return res.status(error.code === 'ER_DUP_ENTRY' ? 409 : 500).render('usuario-form', {
                title: 'Editar usuario',
                heading: 'Editar usuario',
                submitLabel: 'Guardar cambios',
                action: `/usuarios/${id}/editar`,
                passwordRequired: false,
                error: message,
                datos
            });
        }
    });

    router.get('/usuarios/:id/foto', requireAuth, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) return res.status(404).send('Usuario no encontrado.');
        if (req.usuario.rol !== 'administrador' && Number(req.usuario.id) !== id) {
            return res.status(403).send('No tienes permiso para ver esta foto.');
        }
        try {
            const [[user]] = await pool.execute(
                'SELECT foto_contenido, foto_mime FROM usuarios WHERE id = ? LIMIT 1', [id]
            );
            if (!user?.foto_contenido || user.foto_mime !== 'image/webp') {
                return res.status(404).send('Foto no encontrada.');
            }
            res.set('Content-Type', 'image/webp');
            res.set('Cache-Control', 'private, max-age=120, must-revalidate');
            return res.send(user.foto_contenido);
        } catch (error) {
            console.error('Error al consultar foto del personal:', error);
            return res.status(500).send('No fue posible consultar la foto.');
        }
    });

    router.post('/usuarios/:id/foto', requireAuth, requireAdmin,
        receiveFile(uploadPhoto, 'Foto'), requireCsrf, async (req, res) => {
            const id = parseUserId(req.params.id);
            if (!id) return res.status(404).send('Usuario no encontrado.');
            if (!photoMime(req.file?.buffer)) return res.status(400).send('Selecciona una imagen JPG, PNG o WebP válida.');
            try {
                const content = await sharp(req.file.buffer, { limitInputPixels: 25_000_000 })
                    .rotate().resize(500, 500, { fit: 'cover' }).webp({ quality: 82 }).toBuffer();
                const [result] = await pool.execute(`
                    UPDATE usuarios SET foto_contenido = ?, foto_mime = 'image/webp' WHERE id = ?
                `, [content, id]);
                if (!result.affectedRows) return res.status(404).send('Usuario no encontrado.');
                req.session.flash = { type: 'success', message: 'Foto del personal actualizada.' };
                return res.redirect(`/usuarios/${id}/editar`);
            } catch (error) {
                console.error('Error al guardar foto del personal:', error);
                return res.status(400).send('La imagen no pudo procesarse.');
            }
        });

    router.post('/usuarios/:id/foto/eliminar', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) return res.status(404).send('Usuario no encontrado.');
        const [result] = await pool.execute(`
            UPDATE usuarios SET foto_contenido = NULL, foto_mime = NULL WHERE id = ?
        `, [id]);
        if (!result.affectedRows) return res.status(404).send('Usuario no encontrado.');
        req.session.flash = { type: 'success', message: 'Foto del personal eliminada.' };
        return res.redirect(`/usuarios/${id}/editar`);
    });

    router.post('/usuarios/:id/eliminar', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) {
            return res.status(404).send('Usuario no encontrado.');
        }

        try {
            const [[target]] = await pool.execute('SELECT rol FROM usuarios WHERE id = ? LIMIT 1', [id]);
            if (target?.rol === 'responsable') {
                const [[assigned]] = await pool.execute(`
                    SELECT COUNT(*) AS total FROM grupos WHERE responsable_id = ? AND activo = TRUE
                `, [id]);
                if (Number(assigned.total)) {
                    req.session.flash = { type: 'warning', message: 'Reasigna sus grupos activos antes de eliminar la cuenta.' };
                    return res.redirect('/usuarios');
                }
            }
            if (target?.rol === 'administrador') {
                const [[count]] = await pool.query("SELECT COUNT(*) AS total FROM usuarios WHERE rol = 'administrador'");
                if (count.total <= 1) {
                    req.session.flash = { type: 'warning', message: 'No se puede eliminar la última cuenta administradora.' };
                    return res.redirect('/usuarios');
                }
            }
            const [result] = await pool.execute('DELETE FROM usuarios WHERE id = ?', [id]);
            if (result.affectedRows === 0) {
                req.session.flash = { type: 'warning', message: 'El usuario ya no existe.' };
                return res.redirect('/usuarios');
            }

            if (Number(req.usuario.id) === id) {
                await new Promise((resolve, reject) => {
                    req.session.destroy((error) => error ? reject(error) : resolve());
                });
                res.clearCookie('mysql_node_session');
                clearAccessToken(res);
                return res.redirect('/login?cuenta=eliminada');
            }

            req.session.flash = { type: 'success', message: 'Usuario eliminado correctamente.' };
            return res.redirect('/usuarios');
        } catch (error) {
            console.error('Error al eliminar el usuario:', error);
            req.session.flash = { type: 'danger', message: 'No fue posible eliminar el usuario.' };
            return res.redirect('/usuarios');
        }
    });

    router.use('/guarderia', requireAuth, createGuarderiaRouter(pool, requireCsrf));

    router.get('/api', (req, res) => {
        res.json('Hola desde la API');
    });

    router.get('/base', requireAuth, requireAdmin, async (req, res) => {
        const [usuarios] = await pool.query(
            'SELECT id, nombre, apellido, email, created_at FROM usuarios ORDER BY id DESC'
        );
        res.json(usuarios);
    });

    return router;
}
