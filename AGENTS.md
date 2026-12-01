# Guía para agentes · Guardería «Rayuela»

Léela completa antes de cambiar algo. El `README.md` describe las funciones para el usuario; esta guía dice cómo trabajar en el proyecto sin romperlo, sobre todo cuando varios agentes trabajan a la vez.

## El proyecto en breve

Aplicación web de una guardería, proyecto escolar con entrega final del 30 de noviembre al 7 de diciembre de 2026. Cubre la recepción del menor, sus grupos, la jornada, la alimentación, la enfermería, la entrega a personas autorizadas, las bajas y reingresos, la lista de espera, las cuotas y el egreso por edad. Los requisitos salen de dos audios del profesor: `REQUISITOS_RECEPCION_GUARDERIA.md` (primer audio) y `TRANSCRIPCION_GUARDERIA_2DAPARTE.md` (segundo audio, transcripción automática con errores).

- **Pila:** Node.js 24, Express 5, MySQL 9, plantillas EJS, Bootstrap 5 servido desde `node_modules` y Docker Compose. Módulos ES (`import`).
- **Roles:** `administrador`, `operador`, `responsable` y `enfermeria`. Los permisos se validan en el servidor.
- **Identidad visual «Rayuela»:** cuadrícula de cuaderno, colores de gis por estado y por rango de edad, y contornos de tinta. Las variables están al inicio de `src/public/css/app.css`.

## Reglas que no se rompen

1. **Nunca uses datos reales.** El profesor lo prohibió: nombres, fotos y documentos siempre ficticios.
2. **Nunca recrees `mysql_9`** ni borres el volumen `mysql-node_mysql_data`: guarda los datos del usuario. Prohibido `docker compose down -v` y `docker volume rm`. Para aplicar cambios reconstruye sólo la app (`--no-deps app`) y no toques el servicio `mysql`.
3. **Antes de una migración que toque datos existentes, saca un respaldo** con `npm run respaldo` (queda en `respaldos/`, fuera de git).
4. **No subas** `.env`, `.claude/`, `respaldos/`, `tmp/` ni `scripts/demo-guarderia.mjs` (archivo del usuario, sin seguimiento).
5. **No cambies textos ni atributos `data-*` que comprueba el smoke** sin actualizar `scripts/smoke-guarderia.mjs` en el mismo cambio.
6. **Los cambios de esquema son idempotentes** y viven en `src/guarderia/schema.js`: `CREATE TABLE IF NOT EXISTS`, columnas e índices agregados sólo si faltan, y migraciones de datos con su marca en `schema_migraciones` dentro de la misma transacción.

## Cómo correrlo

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

## Trabajo en paralelo (Orca, varios agentes)

- **Una rama por agente** a partir de `main`, con nombres descriptivos (por ejemplo `feat/documentos-inscripcion`). Se integra a `main` con un cambio pequeño y probado. Nunca hagas `push --force` sobre `main`.
- **Docker y la base son compartidos:** sólo un agente a la vez reconstruye la app, corre el smoke o migra el esquema. Todos usan el mismo puerto 3000 y la misma base. Avisa antes y termina rápido.
- **Evita editar los mismos archivos a la vez.** Los más disputados son `src/routes/guarderia.js` (ficha y recepción), `src/views/guarderia/menor.ejs` (ficha por pestañas), `src/public/css/app.css` y `scripts/smoke-guarderia.mjs`. Si dos tareas los necesitan, termínalas una después de otra.
- Antes de integrar: `npm test` y el smoke en verde, la revisión en el navegador de lo que se vea y el `README.md` actualizado si cambió algo visible.

## Convenciones de código

- **Reglas puras** en `src/guarderia/*.js`, con su prueba en `test/`. Las rutas (`src/routes/*.js`) sólo validan, consultan y deciden qué mostrar.
- **Formularios POST** con `requireCsrf` y `<input type="hidden" name="_csrf">`. Si la validación falla, se guarda un borrador en la sesión y se vuelve al formulario con un aviso en `req.session.flash`.
- **Escrituras concurrentes** en una transacción con `SELECT … FOR UPDATE` sobre la fila del menor o del grupo.
- **Textos en español.** Los nombres de personas se guardan en mayúsculas con `upperText` y los plurales se escriben con `plural()` (`src/guarderia/text.js`).
- **MySQL 9:** no admite `ON DELETE CASCADE` ni `SET NULL` sobre la columna base de una columna generada almacenada. Las consultas por día usan `DATE(columna) = ?` y tienen índices funcionales sobre esa expresión.
- **Seguridad del navegador:** la política de contenido sólo admite recursos del propio servidor y prohíbe los manejadores en línea (`onclick=`). Usa `addEventListener` en un `<script>` de la vista o en `src/public/js/`. Nada de CDN.
- **Identidad visual:**
  - colores de estado: amarillo es por recibir, verde recibido, azul entregado y rojo rechazado; un aviso (adeudo, enfermería, egreso) lleva `badge aviso`;
  - los rangos de edad son las casillas 1 a 4: `casilla(banda)` en las vistas;
  - los avatares sin foto usan `iniciales(nombre, apellidos)`;
  - el nombre de la guardería está en `BRAND` (`src/guarderia/ui.js`).
- **Commits** en español sin acentos, estilo `feat: …` o `fix: …`, con un resumen en viñetas.

## Mapa del código

| Área | Archivos |
| --- | --- |
| Servidor, sesiones y encabezados de seguridad | `src/index.js`, `src/guarderia/session-store.js` |
| Inicio de sesión, usuarios e inicio por rol | `src/routes/router.js`, `src/guarderia/dashboard.js`, `src/views/partials/inicio-*.ejs` |
| Lista del día, ficha y recepción | `src/routes/guarderia.js`, `src/guarderia/rules.js`, `src/views/guarderia/index.ejs`, `menor.ejs`, `recepcion-form.ejs` |
| Grupos, jornada y Mis grupos | `src/routes/groups.js`, `src/guarderia/groups.js`, `journal.js`, `supplies.js` |
| Alimentación, dietas y enfermería | `src/routes/diets.js`, `src/routes/nursing.js`, `src/guarderia/feeding.js`, `diets.js`, `nursing.js` |
| Salida, entrega e historial de entregas | `src/routes/delivery.js`, `src/guarderia/delivery.js`, `src/views/guarderia/entrega*.ejs`, `salida.ejs` |
| Credencial con QR y lector | `src/routes/credentials.js`, `src/public/js/lector-credencial.js`, `src/views/guarderia/credencial.ejs` |
| Bajas, lista de espera y cuotas | `src/routes/withdrawals.js`, `waitlist.js`, `fees.js` y sus módulos en `src/guarderia/` |
| Esquema de la base | `src/guarderia/schema.js` |

## Pendientes para terminar

Por prioridad. Los minutos remiten al segundo audio salvo que se indique otra cosa.

1. **Documentos de inscripción del menor** (35:04–35:24). El profesor pidió que ustedes definan la lista; por ejemplo acta de nacimiento, cartilla de vacunación y CURP, cada uno con su archivo y su estado de entregado o pendiente.
2. **Peso y talla en el resumen de la entrega** cuando se midió ese día (13:56–14:01).
3. **Bajas programadas** para la expulsión con 15 días de aviso (28:02–28:39). Hoy la baja tiene efecto el mismo día.
4. **Asistente de cambio de ciclo en agosto** (03:45–04:17 y 28:46–29:10): promover a los menores al grupo de su nueva edad. El egreso por edad ya existe.
5. **Confirmar con el profesor antes de programar:** el aviso de inasistencia de la familia (12:21–12:31) y las pertenencias semanales que se llevan el lunes y se devuelven el viernes (27:40–27:55, transcripción dudosa).
6. **Documentos de la entrega:** `PLAN_GUARDERIA_2026-10-26.md` y el calendario en docx todavía no incluyen los sprints 3 a 7.
7. **Recepción y entrega precargadas:** proponer a quien suele traer al menor y los materiales de siempre; abrir la entrega con el tutor elegido.
8. **Después de la entrega:**
   - un `docker-compose.dev.yml` que monte `src/` para no reconstruir en cada cambio;
   - una imagen reproducible con `npm ci` y el lockfile;
   - dividir `src/routes/guarderia.js`;
   - unificar `positiveId`, `flash` y `adminOnly`, hoy repetidos en cada archivo de rutas.
