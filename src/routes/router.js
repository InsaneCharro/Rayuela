import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import createGuarderiaRouter from './guarderia.js';
import { upperText } from '../guarderia/text.js';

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

function requireAuth(req, res, next) {
    if (!req.session.usuario) {
        return res.redirect('/login');
    }

    res.locals.usuarioActual = req.session.usuario;
    return next();
}

function getFormData(body) {
    return {
        nombre: upperText(body.nombre),
        apellido: upperText(body.apellido),
        email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    };
}

function validateUser({ nombre, apellido, email }, password, { passwordRequired = true } = {}) {
    if (!nombre || !apellido || !email || (passwordRequired && !password)) {
        return 'Completa todos los campos obligatorios.';
    }

    if (!EMAIL_PATTERN.test(email)) {
        return 'Ingresa un correo electrónico válido.';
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

    router.use(attachCsrfToken);

    router.get('/', (req, res) => {
        const loginExitoso = req.session.loginExitoso === true;
        delete req.session.loginExitoso;

        res.render('index', {
            title: 'Inicio',
            usuario: req.session.usuario || null,
            loginExitoso
        });
    });

    router.get('/login', (req, res) => {
        if (req.session.usuario) {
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
                return res.status(401).render('login', {
                    title: 'Iniciar sesión',
                    registroCreado: false,
                    cuentaEliminada: false,
                    error: 'El correo electrónico o la contraseña son incorrectos.',
                    email
                });
            }

            await new Promise((resolve, reject) => {
                req.session.regenerate((error) => error ? reject(error) : resolve());
            });
            sessionRegenerada = true;
            setCsrfToken(req, res);

            req.session.usuario = {
                id: usuario.id,
                nombre: usuario.nombre,
                apellido: usuario.apellido,
                email: usuario.email,
                rol: usuario.rol
            };
            req.session.loginExitoso = true;

            await new Promise((resolve, reject) => {
                req.session.save((error) => error ? reject(error) : resolve());
            });

            return res.redirect('/');
        } catch (error) {
            console.error('Error al validar las credenciales:', error);
            if (sessionRegenerada) {
                delete req.session.usuario;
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
        return res.redirect('/login');
    });

    router.get('/crear', (req, res) => {
        res.render('crear', {
            title: 'Crear cuenta',
            error: null,
            datos: { nombre: '', apellido: '', email: '' }
        });
    });

    router.get('/registrar', (req, res) => res.redirect('/crear'));

    router.post('/crear', requireCsrf, async (req, res) => {
        const datos = getFormData(req.body);
        const { nombre, apellido, email } = datos;
        const password = typeof req.body.password === 'string' ? req.body.password : '';

        if (!nombre || !apellido || !email || !password || req.body.terminos !== 'on') {
            return res.status(400).render('crear', {
                title: 'Crear cuenta',
                error: 'Completa todos los campos y acepta los términos y condiciones.',
                datos
            });
        }

        const validationError = validateUser(datos, password);
        if (validationError) {
            return res.status(400).render('crear', {
                title: 'Crear cuenta',
                error: validationError,
                datos
            });
        }

        try {
            const passwordHash = await bcrypt.hash(password, 12);
            await pool.execute(
                'INSERT INTO usuarios (nombre, apellido, email, password_hash) VALUES (?, ?, ?, ?)',
                [nombre, apellido, email, passwordHash]
            );

            return res.redirect('/login?registro=exitoso');
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') {
                return res.status(409).render('crear', {
                    title: 'Crear cuenta',
                    error: 'Ya existe una cuenta registrada con ese correo electrónico.',
                    datos
                });
            }

            console.error('Error al guardar el usuario:', error);
            return res.status(500).render('crear', {
                title: 'Crear cuenta',
                error: 'No fue posible crear la cuenta. Inténtalo de nuevo.',
                datos
            });
        }
    });

    router.get('/usuarios', requireAuth, async (req, res) => {
        try {
            const [usuarios] = await pool.query(
                'SELECT id, nombre, apellido, email, created_at FROM usuarios ORDER BY id DESC'
            );
            const flash = req.session.flash || null;
            delete req.session.flash;

            return res.render('usuarios', {
                title: 'Usuarios',
                usuarioActual: req.session.usuario,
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
                usuarioActual: req.session.usuario,
                usuarios: [],
                flash: { type: 'danger', message: 'No fue posible consultar los usuarios.' },
                formatearFecha: () => ''
            });
        }
    });

    router.get('/usuarios/nuevo', requireAuth, (req, res) => {
        res.render('usuario-form', {
            title: 'Nuevo usuario',
            heading: 'Dar de alta usuario',
            submitLabel: 'Guardar usuario',
            action: '/usuarios',
            passwordRequired: true,
            error: null,
            datos: { nombre: '', apellido: '', email: '' }
        });
    });

    router.post('/usuarios', requireAuth, requireCsrf, async (req, res) => {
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
                'INSERT INTO usuarios (nombre, apellido, email, password_hash) VALUES (?, ?, ?, ?)',
                [datos.nombre, datos.apellido, datos.email, passwordHash]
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

    router.get('/usuarios/:id/editar', requireAuth, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) {
            return res.status(404).send('Usuario no encontrado.');
        }

        try {
            const [usuarios] = await pool.execute(
                'SELECT id, nombre, apellido, email FROM usuarios WHERE id = ? LIMIT 1',
                [id]
            );
            const datos = usuarios[0];

            if (!datos) {
                return res.status(404).send('Usuario no encontrado.');
            }

            return res.render('usuario-form', {
                title: 'Editar usuario',
                heading: 'Editar usuario',
                submitLabel: 'Guardar cambios',
                action: `/usuarios/${id}/editar`,
                passwordRequired: false,
                error: null,
                datos
            });
        } catch (error) {
            console.error('Error al consultar el usuario:', error);
            return res.status(500).send('No fue posible consultar el usuario.');
        }
    });

    router.post('/usuarios/:id/editar', requireAuth, requireCsrf, async (req, res) => {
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
            const query = password
                ? 'UPDATE usuarios SET nombre = ?, apellido = ?, email = ?, password_hash = ? WHERE id = ?'
                : 'UPDATE usuarios SET nombre = ?, apellido = ?, email = ? WHERE id = ?';
            const params = password
                ? [datos.nombre, datos.apellido, datos.email, await bcrypt.hash(password, 12), id]
                : [datos.nombre, datos.apellido, datos.email, id];
            const [result] = await pool.execute(query, params);

            if (result.affectedRows === 0) {
                return res.status(404).send('Usuario no encontrado.');
            }

            if (Number(req.session.usuario.id) === id) {
                req.session.usuario = {
                    ...req.session.usuario,
                    nombre: datos.nombre,
                    apellido: datos.apellido,
                    email: datos.email
                };
            }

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

    router.post('/usuarios/:id/eliminar', requireAuth, requireCsrf, async (req, res) => {
        const id = parseUserId(req.params.id);
        if (!id) {
            return res.status(404).send('Usuario no encontrado.');
        }

        try {
            const [result] = await pool.execute('DELETE FROM usuarios WHERE id = ?', [id]);
            if (result.affectedRows === 0) {
                req.session.flash = { type: 'warning', message: 'El usuario ya no existe.' };
                return res.redirect('/usuarios');
            }

            if (Number(req.session.usuario.id) === id) {
                await new Promise((resolve, reject) => {
                    req.session.destroy((error) => error ? reject(error) : resolve());
                });
                res.clearCookie('mysql_node_session');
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

    router.use('/guarderia', requireAuth, async (req, res, next) => {
        try {
            const [rows] = await pool.execute('SELECT rol FROM usuarios WHERE id = ? LIMIT 1', [req.session.usuario.id]);
            if (!rows.length) return res.redirect('/login');
            req.session.usuario.rol = rows[0].rol;
            res.locals.usuarioActual = req.session.usuario;
            return next();
        } catch (error) {
            return next(error);
        }
    }, createGuarderiaRouter(pool, requireCsrf));

    router.get('/api', (req, res) => {
        res.json('Hola desde la API');
    });

    router.get('/base', requireAuth, async (req, res) => {
        const [usuarios] = await pool.query(
            'SELECT id, nombre, apellido, email, created_at FROM usuarios ORDER BY id DESC'
        );
        res.json(usuarios);
    });

    return router;
}
