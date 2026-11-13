# Guardería — recepción, grupos, alimentación y enfermería con Node.js y MySQL

Aplicación web para registrar menores, organizarlos en grupos, documentar su recepción y su jornada, y llevar la alimentación y la atención de enfermería. Las cuentas del personal las crea el administrador y las contraseñas se guardan con hash.

## Tecnologías

- Node.js y Express
- MySQL 9
- EJS y Bootstrap 5
- bcryptjs para el cifrado de contraseñas
- Docker Compose

## Funcionalidades

- Inicio de sesión para cuentas creadas por el administrador; el registro público está cerrado.
- Listado de usuarios.
- Alta, edición y eliminación de usuarios.
- Validación de formularios y correos únicos.
- Rutas de usuarios, fotos e identificaciones reservadas al administrador; operadores pueden trabajar con fichas, recepciones, recetas y evidencias.
- Barra lateral retráctil y navegación adaptable a móviles.
- Alta, consulta y edición de menores con apellidos separados, domicilio y datos individuales de las personas autorizadas para recogerlos.
- Teléfonos de contacto de exactamente 10 dígitos y parentesco del tercer familiar mediante una lista.
- Los textos capturados se guardan en mayúsculas; correos, contraseñas, fechas, códigos y teléfonos conservan su formato funcional.
- Búsqueda local del código postal para completar municipio y estado y sugerir las colonias correspondientes.
- En la recepción, selección rápida de mamá, papá o tercer familiar cuando estén registrados; para otra persona se captura nombre, relación y, si aplica, gafete de invitado.
- Pendientes de materiales que pueden funcionar como aviso o impedir la recepción.
- Revisión de lesiones y consulta de la última lesión registrada.
- Validación de edad, horario, receta, medicamento y restricciones alimenticias.
- Dosis con cantidad y unidad separadas. Foto del menor en la ficha y receta PDF como evidencia de cada recepción.
- Medicamento con cantidad entregada y presentación seleccionables, y hasta tres horarios con hora y minuto exactos elegidos de listas.
- Las recetas registran la vía oral o tópica. El responsable consulta los horarios del día y guarda si administró cada dosis, a qué hora y con qué observación.
- Bitácora diaria por menor con actividad o incidente, fecha, hora, descripción y acción tomada. Sólo el responsable del grupo activo puede crear entradas en sus grupos.
- Seguimiento de pañales y leche por días estimados restantes. El responsable actualiza la existencia y el sistema muestra avisos progresivos: primer aviso con tres días, segundo con dos y último con uno. Al llegar a cero, recepción bloquea el ingreso. Cada recepción aceptada descuenta un día.
- Evidencia opcional de lesiones en imagen o PDF vinculada al intento de recepción. La lista de menores muestra miniaturas cuando hay foto.
- Identificaciones oficiales en PDF opcionales para mamá, papá y tercer familiar, con carga y consulta reservadas al administrador.
- Ingreso después de las 09:00 mediante un interruptor de prueba exclusivo del administrador, con motivo y etiqueta de atraso en el historial.
- Historial de intentos aceptados y rechazados con motivos.
- Simulador de reglas con fecha y hora elegidas para la revisión; muestra el resultado sin guardar una recepción.
- Salas con cupo configurable y grupos por rangos de edad: 30 días a menos de un año, uno a menos de dos, dos a menos de tres y tres a menos de cuatro. Cada sala admite un grupo activo.
- Cuentas con rol **responsable**, foto opcional y asignación a grupos por el administrador. Cada responsable sólo consulta los menores de sus grupos.
- Inscripción y traslado de menores desde su ficha, con validación de edad y cupo. Los traslados exigen motivo y conservan el historial de asignaciones.
- Una recepción sin inscripción activa, con grupo cerrado o con rango de edad ya incompatible se registra como rechazada.
- En la jornada, el responsable registra actividades, incidentes y síntomas por menor con fecha, hora y descripción; la bitácora se limita a sus grupos activos.
- Los incidentes y síntomas exigen la atención inicial y si se informó a enfermería, y admiten una evidencia opcional en imagen o PDF (hasta 5 MB). La descarga la tienen el responsable del grupo, el operador y el administrador.
- **Dietas especiales (HU 19):** el administrador autoriza una dieta sustentada por indicación médica con alimento o condición, indicación para quien sirve, médico y cédula, periodo y evidencia obligatoria. Sin fecha de fin es permanente (gluten, lactosa, diabetes). Sólo una autorización vigente aparece como instrucción activa; las programadas, vencidas y revocadas quedan en el historial. La restricción temporal capturada con la receta de recepción convive con ella y se muestra con su origen y su fecha de fin.
- **Alimentación (HU 20):** el responsable registra el desayuno, la colación, la comida o la toma de los menores presentes, con qué se sirvió, cuánto consumió cada uno, si terminó o pidió más (sólo quien terminó su ración) y quién lo registró. Los menores de un año comen en cunero y desde su primer cumpleaños en el comedor; la toma admite mililitros. La ficha muestra la alimentación del día para informar a quien recoge.
- **Enfermería (HU 21):** el rol `enfermeria` sólo entra a su panel. Ahí aparecen como pendientes los incidentes y síntomas marcados "Se informó a enfermería". Cada atención registra hora, motivo, atención o primeros auxilios, medicamento opcional sólo por vía oral o tópica (nunca inyectado), evidencia cuando proceda y la decisión: regresa al grupo o se avisa a la familia, con a quién y a qué hora. El responsable, recepción y la ficha del menor ven esa decisión.
- **Peso y talla (HU 22):** enfermería registra mediciones con fecha y responsable, al menos una por mes calendario. En cada visita se pesa y mide salvo que exista una medición de los últimos 7 días. La ficha muestra la evolución con la diferencia respecto a la medición anterior y el panel indica quién falta de medir este mes.

Las historias de usuario y el calendario actualizado están en [PLAN_GUARDERIA_2026-10-26.md](PLAN_GUARDERIA_2026-10-26.md). La salida y la gestión ordinaria de retrasos siguen documentadas para una etapa posterior.

## Ejecución con Docker

1. Copia el archivo de variables de entorno:

   ```bash
   cp .env.example .env
   ```

2. Define contraseñas seguras y el correo de la cuenta administradora en `ADMIN_EMAIL` dentro de `.env`.

3. Construye e inicia los servicios:

   ```bash
   docker compose up -d --build
   ```

4. Si la base de datos es nueva y no tiene usuarios, crea la primera cuenta administradora con `docker compose exec -T app node scripts/bootstrap-admin.mjs`. El comando muestra una contraseña aleatoria una sola vez; guárdala y cámbiala al iniciar sesión. Si ya existen usuarios, el comando no modifica nada. Las cuentas adicionales se crean desde **Usuarios** con una sesión administradora.

5. Abre `http://localhost:3000`.

MySQL queda disponible en el puerto local `3308` y la aplicación en el puerto `3000`. Los datos de MySQL se guardan en el volumen con nombre `mysql_data`; conserva también copias de seguridad fuera de Docker y comprueba su restauración.

## Ejecución sin Docker

Requiere una instancia de MySQL disponible y las variables `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_PORT` y `DB_NAME` configuradas en `.env`.

```bash
npm install
npm start
```

Las tablas y columnas necesarias se crean automáticamente al iniciar la aplicación. El módulo de recepción está en `/guarderia` y requiere iniciar sesión. Las fotos y los PDF se guardan en MySQL. La foto de perfil admite hasta 3 MB; los PDF y evidencias de lesión, hasta 5 MB por archivo. La carga y eliminación de fotos, así como toda consulta o gestión de identificaciones, requiere el rol administrador. El operador puede registrar o editar menores, documentar recepciones, consultar recetas y evidencias y consultar las dietas especiales; autorizarlas o revocarlas es del administrador. La cuenta de enfermería sólo usa `/guarderia/enfermeria`. La excepción de horario de prueba también exige administrador y desaparece en `NODE_ENV=production`. Si cambia el nombre de una persona autorizada, su identificación anterior se elimina para evitar asociarla a otra persona.

Las fichas creadas antes de separar los apellidos conservan el texto original. Desde **Editar ficha** se pueden completar los campos paterno y materno sin que el sistema adivine cómo dividirlos.

### Flujo de grupos

1. En **Usuarios**, el administrador crea una cuenta con rol **responsable** y puede agregar su foto desde la edición de esa cuenta.
2. En **Salas y grupos**, crea una sala con su cupo real y un grupo del rango de edad correspondiente; selecciona al responsable.
3. En la ficha del menor, lo inscribe en un grupo compatible que tenga lugar. Si cambia de grupo, registra el motivo.
4. El responsable entra a **Mis grupos** y sólo ve las listas que le fueron asignadas. El operador conserva la gestión de fichas y recepciones; el administrador gestiona salas, grupos y asignaciones.

### Flujo de alimentación y enfermería

1. En la ficha del menor, el administrador abre **Dieta especial → Registrar dieta autorizada**, adjunta la indicación médica y la autoriza. **Dietas especiales**, en el menú de administración y operación, reúne las instrucciones activas de hoy para el personal de alimentación.
2. En **Mis grupos**, el responsable ve las dietas vigentes de sus menores presentes y usa **Registrar alimentación** para anotar una comida o toma para varios menores a la vez, con el consumo de cada uno.
3. Si un incidente o síntoma requiere enfermería, el responsable lo marca como "Se informó a enfermería". En **Usuarios**, el administrador crea la cuenta con rol **Enfermería**; esa cuenta atiende el reporte desde su panel, pesa y mide si no hay una medición reciente y registra la decisión.
4. Enfermería registra además la **medición de control** mensual de cada menor presente. Sólo se atiende y se mide a menores con recepción aceptada hoy.

Los menores registrados antes del Sprint 3 conservan sus fichas, pero requieren una inscripción de grupo antes de aceptar otra recepción. El límite actual de recepción sigue siendo anterior al cuarto cumpleaños; la permanencia hasta agosto está planificada para un sprint posterior.

### Catálogo de códigos postales

El autocompletado usa el [Catálogo Nacional de Códigos Postales de Correos de México](https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx). Para instalarlo o actualizarlo en otra instancia, descarga la opción **Todos → TXT**, descomprime el archivo y ejecuta:

```bash
node scripts/import-codigos-postales.mjs ruta/CPdescarga.txt
```

El script reemplaza el catálogo en MySQL de forma transaccional. El archivo descargado no se incluye en el proyecto porque Correos de México limita su distribución. Si un código no aparece en el catálogo, el formulario permite completar el domicilio manualmente. Una colonia debe elegirse cuando el código postal tiene varias opciones.

### Sugerencias de calles

Después de completar estado y municipio, el campo **Calle** ofrece sugerencias al escribir al menos dos letras. Se consultan las vialidades del municipio mediante el [Catálogo Único de Claves Geoestadísticas del INEGI](https://www.inegi.org.mx/servicios/catalogoUnico.html). La primera consulta de un municipio grande puede tardar varios segundos; el resultado se conserva en la tabla `vialidades_cache` para las siguientes búsquedas, incluso después de reiniciar la aplicación. Si la vialidad no aparece o el servicio no responde, se puede capturar manualmente. Las sugerencias no verifican que la calle corresponda a la colonia o al código postal elegido.

## Verificación

```bash
npm test
npm run smoke:guarderia
```

`npm test` verifica las reglas de admisión, los rangos de grupos, la validación de la jornada, los avisos de materiales, la vigencia de las dietas, la bitácora de alimentación, la atención de enfermería y la medición de peso y talla con fechas fijas. La prueba `smoke:guarderia` requiere la aplicación, MySQL y el catálogo postal cargado; crea cuentas (incluida una de enfermería), salas, grupos y menores temporales, prueba el flujo web (la jornada con evidencia, el bloqueo por material agotado, el registro de dosis, la dieta autorizada y revocada, la alimentación en comedor y cunero, la atención de un reporte, el rechazo de medicamento inyectado y la evolución de peso y talla) y elimina esos datos al terminar.

## Seguridad

- Las contraseñas se almacenan mediante hashes bcrypt.
- Los formularios que modifican datos incluyen un token CSRF ligado a la sesión.
- Las credenciales y secretos se cargan desde variables de entorno.
- El archivo `.env` está excluido del repositorio.
- Las cuentas nuevas sólo se crean desde una sesión administradora. Las rutas de usuarios y `/base` también verifican ese rol en el servidor.
- Para producción se debe usar un almacén persistente de sesiones y HTTPS.
