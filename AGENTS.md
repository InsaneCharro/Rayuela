# Guía para agentes · Guardería «Rayuela»

Léela completa antes de cambiar algo. El `README.md` describe las funciones para el usuario; esta guía dice cómo trabajar en el proyecto sin romperlo, sobre todo cuando varios agentes trabajan a la vez.

## El proyecto en breve

Aplicación web de una guardería, proyecto escolar con entrega final del 30 de noviembre al 7 de diciembre de 2026. Cubre la recepción del menor, sus grupos, la jornada, la alimentación, la enfermería, la entrega a personas autorizadas, las bajas (inmediatas o programadas) y reingresos, la lista de espera, las cuotas, el egreso por edad, el cambio de ciclo, los documentos de inscripción, el reposo por enfermedad (avisos de la familia, faltas sin aviso y cita), las pertenencias semanales, la lista de emergencia y el cierre del día. Los requisitos salen de dos audios del profesor: `REQUISITOS_RECEPCION_GUARDERIA.md` (primer audio) y `TRANSCRIPCION_GUARDERIA_2DAPARTE.md` (segundo audio, transcripción automática con errores).

- **Pila:** Node.js 24, Express 5, MySQL 9, plantillas EJS, Bootstrap 5 servido desde `node_modules` y Docker Compose. Módulos ES (`import`).
- **Roles:** `administrador`, `operador`, `responsable` y `enfermeria`. Los permisos se validan en el servidor.
- **Identidad visual «Rayuela»:** cuadrícula de cuaderno, colores de gis por estado y por rango de edad, y contornos de tinta. Las variables están al inicio de `src/public/css/app.css`.

## Reglas que no se rompen

1. **Nunca uses datos reales.** El profesor lo prohibió: nombres, fotos y documentos siempre ficticios.
2. **Nunca recrees `mysql_9`** ni borres el volumen `mysql-node_mysql_data`: guarda los datos del usuario. Prohibido `docker compose down -v` y `docker volume rm`. Para aplicar cambios reconstruye sólo la app (`--no-deps app`) y no toques el servicio `mysql`.
3. **Antes de una migración que toque datos existentes, saca un respaldo** con `npm run respaldo` (queda en `respaldos/`, fuera de git).
4. **No subas** `.env`, `.claude/`, `respaldos/`, `tmp/` ni `scripts/demo-guarderia.mjs` (archivo del usuario, sin seguimiento).
5. **No cambies textos ni atributos `data-*` que comprueba el smoke** sin actualizar `scripts/smoke-guarderia.mjs` en el mismo cambio.
6. **Sólo el agente integrador usa Docker y la base** (ver «Trabajo en paralelo»).
7. **Los cambios de esquema son idempotentes** y viven en `src/guarderia/schema.js`: `CREATE TABLE IF NOT EXISTS`, columnas e índices agregados sólo si faltan, y migraciones de datos con su marca en `schema_migraciones` dentro de la misma transacción.

## Cómo correrlo

Docker, el smoke y el respaldo los ejecuta sólo el agente integrador; `npm test` lo corre cualquiera.

| Qué | Comando |
| --- | --- |
| Reconstruir y reiniciar sólo la app (después de cambiar código o vistas) | `docker compose up -d --build --no-deps app` |
| Pruebas unitarias (`node:test`, carpeta `test/`) | `npm test` |
| Prueba de punta a punta contra la app en marcha | `npm run smoke:guarderia` |
| Respaldo de la base | `npm run respaldo` |
| Primera cuenta administradora en una base vacía | `docker compose exec -T app node scripts/bootstrap-admin.mjs` |

- **Contenedores:** `nodejs_app` en http://localhost:3000 y `mysql_9` en el puerto 3308 del equipo (3306 dentro de Docker). `.env` (no está en git) trae las credenciales; usa `.env.example` como plantilla.
- **Las vistas y el CSS van dentro de la imagen:** después de cambiarlos hay que reconstruir. Reiniciar la app no cierra sesiones: se guardan en MySQL.
- **El smoke** crea sus propios datos QA, los borra al terminar y comprueba textos y atributos `data-*`. Si falla a la mitad, revisa que no queden filas QA.
- Al terminar, compara los conteos de los datos del usuario (4 menores, 12 autorizados, 9 recepciones, 3 inscripciones y 6 usuarios fuera de la demostración): no deben cambiar.

## Trabajo en paralelo (Orca, tres agentes)

La app de Docker y la base son una sola para todos: los contenedores tienen nombre fijo (`nodejs_app`, `mysql_9`), usan el puerto 3000 y el proyecto de Compose está ligado a la carpeta `C:\MySQL - Node`, donde también vive `.env`. Por eso **sólo un agente, el integrador, usa Docker y la base**; los otros dos programan y prueban con `npm test`, que no necesita ni la app ni la base.

| Agente | Tarea | Archivos principales | Docker y base |
| --- | --- | --- | --- |
| 1 · Programador | Sin pieza asignada: tomará una de «Después de la entrega» (pendiente 2) cuando el usuario la pida | Los de esa pieza | No |
| 2 · Programador | Sin pieza asignada: tomará otra de «Después de la entrega» (pendiente 2), en archivos distintos a los del agente 1 | Los de esa pieza | No |
| 3 · Integrador | Juntar las ramas, probar todo y documentar (pendiente 1) | `scripts/smoke-guarderia.mjs`, `README.md`, `PLAN_GUARDERIA_2026-10-26.md`, el calendario en docx y esta guía | Sí, el único |

Los requisitos que antes tenían los agentes 1 y 2 (documentos de inscripción, peso y talla en la entrega, bajas programadas y cambio de ciclo) ya están en `main`, con sus pruebas y su revisión en el smoke, igual que el reposo por enfermedad, las pertenencias semanales y la recepción y entrega precargadas.

### Agentes 1 y 2 · programadores

- Trabajan en su propia rama a partir de `main`, con el nombre de su pieza (por ejemplo, `feat/compose-dev`).
- Sólo corren `npm test` y escriben pruebas en `test/` para cada regla nueva.
- **Nunca** ejecutan `docker`, `npm run smoke:guarderia`, `npm run respaldo` ni scripts que se conecten a la base. Tampoco copian ni crean `.env`: no lo necesitan.
- Si su cambio agrega tablas, columnas o índices, lo escriben en `src/guarderia/schema.js` (idempotente) y avisan al integrador; no lo aplican ellos.
- No editan `scripts/smoke-guarderia.mjs`, `README.md` ni `AGENTS.md`. Los estilos nuevos van al final de `src/public/css/app.css`, en un bloque con un comentario que diga para qué son.
- Al terminar una pieza: commit en su rama y aviso al integrador con lo que debe probar (pantallas, permisos y textos o atributos `data-*` nuevos para el smoke).
- Después de cada integración actualizan su rama con `main` (`git merge main`) antes de seguir.

### Agente 3 · integrador

- Trabaja en `C:\MySQL - Node`, sobre `main`: ahí están el proyecto de Docker y `.env`.
- Integra **una rama a la vez**:
  1. `git merge` de la rama en `main`;
  2. `npm test`;
  3. `npm run respaldo` si la rama cambia el esquema;
  4. `docker compose up -d --build --no-deps app`;
  5. `npm run smoke:guarderia`;
  6. revisión en el navegador con datos ficticios, borrándolos al terminar;
  7. conteos de los datos del usuario sin cambios.
- Agrega al smoke las revisiones de cada pieza nueva y actualiza el `README.md`.
- Si algo falla, devuelve la rama a su agente con el error exacto en lugar de corregirlo él, salvo conflictos de integración pequeños.
- Al terminar, sube `main` (`git push origin main`; nunca `--force`) y avisa a los otros dos para que actualicen su rama.

### Archivos que pueden tocar dos agentes

`src/guarderia/schema.js`, `src/views/guarderia/menor.ejs`, `src/routes/guarderia.js` y `src/public/css/app.css`. Cada agente agrega su parte en una zona distinta (una función o un bloque nuevo, no en medio del código de otro) y el integrador resuelve el conflicto si aparece.

## Convenciones de código

- **Reglas puras** en `src/guarderia/*.js`, con su prueba en `test/`. Las rutas (`src/routes/*.js`) sólo validan, consultan y deciden qué mostrar.
- **Formularios POST** con `requireCsrf` y `<input type="hidden" name="_csrf">`. Si la validación falla, se guarda un borrador en la sesión y se vuelve al formulario con un aviso en `req.session.flash`.
- **Escrituras concurrentes** en una transacción con `SELECT … FOR UPDATE` sobre la fila del menor o del grupo.
- **Textos en español.** Los nombres de personas se guardan en mayúsculas con `upperText` y los plurales se escriben con `plural()` (`src/guarderia/text.js`).
- **Base en 3FN:** una lista va en una tabla hija con una fila por valor, nunca en JSON ni en texto separado por comas; lo que se calcula de otras columnas (como `menores.apellidos`, `autorizados_menor.nombre_completo` o `recepciones.medicamento_dosis`) es una columna generada y no se escribe; el domicilio se guarda con `colonia_id` (`resolveColonia` en `src/guarderia/address.js`). Las lecturas y escrituras de las tablas hijas están en `src/guarderia/normalization.js`. Sólo se copian a propósito los datos de un momento: quién trajo o recogió al menor y los de una solicitud de la lista de espera.
- **MySQL 9:** no admite `ON DELETE CASCADE` ni `SET NULL` sobre la columna base de una columna generada almacenada. Las consultas por día usan `DATE(columna) = ?` y tienen índices funcionales sobre esa expresión.
- **Seguridad del navegador:** la política de contenido sólo admite recursos del propio servidor y prohíbe los manejadores en línea (`onclick=`). Usa `addEventListener` en un `<script>` de la vista o en `src/public/js/`. Nada de CDN.
- **Identidad visual:**
  - colores de estado: amarillo es por recibir, verde recibido, azul entregado y rojo rechazado; un aviso (adeudo, enfermería, egreso) lleva `badge aviso`;
  - los rangos de edad son las casillas 1 a 4: `casilla(banda)` en las vistas;
  - los avatares sin foto usan `iniciales(nombre, apellidos)`;
  - fuentes: `--font-display` (Shantell Sans) para títulos, cifras y casillas y `--font-body` (Atkinson Hyperlegible Next) para el texto, servidas desde `src/public/fonts/`; el rebote `--font-bounce` va sólo en la marca y en los números de la rayuela, nunca en títulos ni en datos;
  - el nombre de la guardería está en `BRAND` (`src/guarderia/ui.js`).
- **Commits** en español sin acentos, estilo `feat: …` o `fix: …`, con un resumen en viñetas.

## Mapa del código

| Área | Archivos |
| --- | --- |
| Servidor, sesiones y encabezados de seguridad | `src/index.js`, `src/guarderia/session-store.js` |
| Acceso con JWT: el token se firma al iniciar sesión y `identifyUser` lo verifica en cada petición; `req.usuario` es la cuenta del token, la sesión sólo guarda avisos, borradores y el CSRF | `src/guarderia/auth-token.js`, `src/routes/router.js` |
| Inicio de sesión, usuarios e inicio por rol | `src/routes/router.js`, `src/guarderia/dashboard.js`, `src/views/partials/inicio-*.ejs` |
| Lista del día, ficha y recepción | `src/routes/guarderia.js`, `src/guarderia/rules.js`, `src/views/guarderia/index.ejs`, `menor.ejs`, `recepcion-form.ejs` |
| Grupos, jornada y Mis grupos | `src/routes/groups.js`, `src/guarderia/groups.js`, `journal.js`, `supplies.js` |
| Alimentación, dietas y enfermería | `src/routes/diets.js`, `src/routes/nursing.js`, `src/guarderia/feeding.js`, `diets.js`, `nursing.js` |
| Salida, entrega e historial de entregas (con el peso y la talla del día) | `src/routes/delivery.js`, `src/guarderia/delivery.js`, `src/views/guarderia/entrega*.ejs`, `salida.ejs` |
| Recepción y entrega precargadas: quién suele traerlo o recogerlo y las pertenencias de siempre | `src/guarderia/preload.js`; se usa en `loadReceptionContext` (`src/routes/guarderia.js`), en `src/routes/delivery.js` y en `src/public/js/guarderia-recepcion.js` |
| Lista de emergencia y cierre del día | `src/routes/operations.js`, `src/guarderia/operations.js`, `emergencia.ejs`, `cierre.ejs` |
| Documentos de inscripción | `src/routes/documents.js`, `src/guarderia/documents.js` (la lista de documentos), la pestaña Familia de `menor.ejs` |
| Cambio de ciclo | `src/routes/cycle.js`, `src/guarderia/cycle-change.js`, `cambio-ciclo.ejs`; el ciclo y la permanencia en `src/guarderia/cycle.js` |
| Credencial con QR y lector | `src/routes/credentials.js`, `src/public/js/lector-credencial.js`, `src/views/guarderia/credencial.ejs` |
| Reposo por enfermedad: avisos de la familia, faltas sin aviso y cita | `src/routes/sick-leave.js`, `src/guarderia/sick-leave.js`; se abre en `src/routes/nursing.js` y se cierra en la recepción o la baja |
| Pertenencias semanales | `src/routes/belongings.js` (vista de la semana), `src/guarderia/belongings.js`, la devolución en `src/routes/groups.js` y `_pertenencias-devolucion.ejs`, `pertenencias.ejs` |
| Bajas (inmediatas y programadas), lista de espera y cuotas | `src/routes/withdrawals.js`, `waitlist.js`, `fees.js` y sus módulos en `src/guarderia/`; `_continuidad.ejs`, `bajas.ejs` |
| Esquema de la base (en 3FN) y sus migraciones | `src/guarderia/schema.js`; las tablas hijas en `src/guarderia/normalization.js`; el domicilio y el catálogo postal en `src/guarderia/address.js` |

## Pendientes para terminar

Por prioridad. Los minutos remiten al segundo audio salvo que se indique otra cosa. Ya están hechos los requisitos que faltaban de los audios: documentos de inscripción (35:04–35:24), peso y talla en el resumen de la entrega (13:56–14:01), bajas programadas con 15 días de aviso (28:02–28:39), el asistente de cambio de ciclo (03:45–04:17 y 28:46–29:10) y, con las reglas que confirmó el usuario el 3 de diciembre, el reposo por enfermedad con aviso de inasistencia (12:21–12:31) y las pertenencias semanales (27:40–27:55). También están la recepción y la entrega precargadas (quién suele traerlo o recogerlo, lo de siempre y la persona elegida en la salida).

1. **Documentos de la entrega** (integrador): `PLAN_GUARDERIA_2026-10-26.md` y el calendario en docx todavía no incluyen la lista de emergencia, el cierre del día, los documentos de inscripción, el peso y la talla en la entrega, las bajas programadas, el cambio de ciclo, el reposo por enfermedad ni las pertenencias semanales.
2. **Después de la entrega:**
   - un `docker-compose.dev.yml` que monte `src/` para no reconstruir en cada cambio;
   - una imagen reproducible con `npm ci` y el lockfile;
   - dividir `src/routes/guarderia.js`;
   - unificar `positiveId`, `flash` y `adminOnly`, hoy repetidos en cada archivo de rutas.
