# Guardería — recepción con Node.js y MySQL

Aplicación web para registrar menores y documentar su recepción. Las cuentas del personal las crea el administrador y las contraseñas se guardan con hash.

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
- Evidencia opcional de lesiones en imagen o PDF vinculada al intento de recepción. La lista de menores muestra miniaturas cuando hay foto.
- Identificaciones oficiales en PDF opcionales para mamá, papá y tercer familiar, con carga y consulta reservadas al administrador.
- Ingreso después de las 09:00 mediante un interruptor de prueba exclusivo del administrador, con motivo y etiqueta de atraso en el historial.
- Historial de intentos aceptados y rechazados con motivos.
- Simulador de reglas con fecha y hora elegidas para la revisión; muestra el resultado sin guardar una recepción.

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

Las tablas y columnas necesarias se crean automáticamente al iniciar la aplicación. El módulo de recepción está en `/guarderia` y requiere iniciar sesión. Las fotos y los PDF se guardan en MySQL. La foto de perfil admite hasta 3 MB; los PDF y evidencias de lesión, hasta 5 MB por archivo. La carga y eliminación de fotos, así como toda consulta o gestión de identificaciones, requiere el rol administrador. El operador puede registrar o editar menores, documentar recepciones y consultar recetas y evidencias. La excepción de horario de prueba también exige administrador y desaparece en `NODE_ENV=production`. Si cambia el nombre de una persona autorizada, su identificación anterior se elimina para evitar asociarla a otra persona.

Las fichas creadas antes de separar los apellidos conservan el texto original. Desde **Editar ficha** se pueden completar los campos paterno y materno sin que el sistema adivine cómo dividirlos.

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

`npm test` verifica las reglas de admisión con fechas y horarios fijos. La prueba `smoke:guarderia` requiere la aplicación, MySQL y el catálogo postal cargado; crea una cuenta y un menor temporales, prueba el flujo web y elimina esos datos al terminar.

## Seguridad

- Las contraseñas se almacenan mediante hashes bcrypt.
- Los formularios que modifican datos incluyen un token CSRF ligado a la sesión.
- Las credenciales y secretos se cargan desde variables de entorno.
- El archivo `.env` está excluido del repositorio.
- Las cuentas nuevas sólo se crean desde una sesión administradora. Las rutas de usuarios y `/base` también verifican ese rol en el servidor.
- Para producción se debe usar un almacén persistente de sesiones y HTTPS.
