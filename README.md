# Guardería — recepción, grupos, alimentación, enfermería, entrega y continuidad con Node.js y MySQL

Aplicación web para registrar menores, organizarlos en grupos, documentar su recepción y su jornada, llevar la alimentación y la atención de enfermería, entregarlos al final del día sólo a una persona autorizada y administrar la continuidad del servicio: bajas, reingresos, lista de espera, cuotas semanales y egreso por edad. Las cuentas del personal las crea el administrador y las contraseñas se guardan con hash.

## Tecnologías

- Node.js y Express
- MySQL 9
- EJS y Bootstrap 5
- bcryptjs para el cifrado de contraseñas
- jsonwebtoken (JWT) para el acceso
- Docker Compose

## Identidad visual

La guardería se presenta como **Rayuela**: cada menor recorre el día como una rayuela pintada con gis (por recibir, en la guardería, entregado). La interfaz usa un fondo de cuadrícula de cuaderno, colores de gis con contornos de tinta y dos fuentes con licencia OFL: Shantell Sans, una letra de marcador, para títulos, cifras y casillas (con un leve rebote sólo en la marca y en los números de la rayuela), y Atkinson Hyperlegible Next, hecha para leerse sin confundir letras y números, para el texto.

- Los colores de estado significan lo mismo en todas las pantallas: amarillo es por recibir, verde es recibido, azul es entregado y rojo es rechazado. Un aviso (adeudo, enfermería, egreso por edad) lleva contorno punteado para no confundirse con un estado.
- Los cuatro rangos de edad son las casillas 1 a 4 de la rayuela; el número y el color acompañan al grupo y al avatar del menor, que muestra sus iniciales cuando no tiene foto.
- **Inicio por rol:** recepción y administración ven la rayuela del día, quién falta por llegar (con botón para recibirlo), las llegadas de hoy, los avisos del día y los presentes por grupo; administración suma lugares libres, lista de espera, cuotas, egresos del ciclo y la ocupación de cada sala dibujada con una casilla por lugar. La persona responsable ve sus grupos con quién está presente y sus avisos; enfermería, los reportes por atender, las atenciones del día y quién falta de medir.
- **Ficha por pestañas:** el encabezado reúne foto, grupo, estado de hoy y alertas (dieta, restricción de entrega, pendientes, adeudo, egreso); el contenido se divide en Resumen, Hoy, Salud, Familia, Continuidad e Historial. Los enlaces y redirecciones con ancla (`#dieta-heading`, `#autorizados-heading`…) abren la pestaña correcta.
- **Salida y entrega:** la salida muestra en la guardería → entregados con la hora y la ventana de salida; en la entrega cada persona autorizada lleva una etiqueta visible: puede recogerlo, sin aviso hoy o no se le entrega.
- Todo se sirve desde el proyecto, sin internet: Bootstrap y sus iconos desde `node_modules` (rutas `/vendor/...`) y las fuentes desde `src/public/fonts`.
- Los estilos viven en `src/public/css/app.css`, con las variables al inicio. El nombre de la guardería se cambia en un solo lugar: `BRAND` en `src/guarderia/ui.js`.

## Funcionalidades

- Inicio de sesión para cuentas creadas por el administrador; el registro público está cerrado.
- Listado de usuarios.
- Alta, edición y eliminación de usuarios.
- Validación de formularios y correos únicos.
- Rutas de usuarios, fotos e identificaciones reservadas al administrador; operadores pueden trabajar con fichas, recepciones, recetas y evidencias.
- Barra lateral retráctil y navegación adaptable a móviles.
- Alta, consulta y edición de menores con apellidos separados, domicilio y datos individuales de las personas autorizadas para recogerlos.
- Hasta 5 personas autorizadas para recoger al menor: 2 tutores (relación Mamá, Papá, Tutora legal o Tutor legal) y 3 ayudantes con parentesco de una lista (familiares, vecina o vecino, amiga o amigo de la familia). Cada persona lleva nombre, apellidos y teléfono de exactamente 10 dígitos.
- Los textos capturados se guardan en mayúsculas; correos, contraseñas, fechas, códigos y teléfonos conservan su formato funcional.
- Búsqueda local del código postal para completar municipio y estado y sugerir las colonias correspondientes.
- En la recepción, selección rápida de cualquier tutor o ayudante registrado; para otra persona se captura nombre, relación y, si aplica, gafete de invitado.
- **Recepción precargada:** el formulario abre con quien suele traer al menor ya seleccionado (quien más veces lo llevó en sus últimas 10 visitas; si no está en la ficha, como otra persona con su nombre y relación, sin gafete) y lo dice en pantalla. Cuando toca traer las pertenencias, **Trae lo de siempre** marca de un clic lo que la familia trajo la última semana; no se marcan solas, porque sin ellas la recepción se rechaza.
- Pendientes de materiales que pueden funcionar como aviso o impedir la recepción.
- Revisión de lesiones y consulta de la última lesión registrada.
- Validación de edad, horario, receta, medicamento y restricciones alimenticias.
- Dosis con cantidad y unidad separadas. Foto del menor en la ficha y receta PDF como evidencia de cada recepción.
- Medicamento con cantidad entregada y presentación seleccionables, y hasta tres horarios con hora y minuto exactos elegidos de listas.
- Las recetas registran la vía oral o tópica. El responsable consulta los horarios del día y guarda si administró cada dosis, a qué hora y con qué observación.
- Bitácora diaria por menor con actividad o incidente, fecha, hora, descripción y acción tomada. Sólo el responsable del grupo activo puede crear entradas en sus grupos.
- Seguimiento de pañales y leche por días estimados restantes. El responsable actualiza la existencia y el sistema muestra avisos progresivos: primer aviso con tres días, segundo con dos y último con uno. Al llegar a cero, recepción bloquea el ingreso. Cada recepción aceptada descuenta un día.
- Evidencia opcional de lesiones en imagen o PDF vinculada al intento de recepción. La lista de menores muestra miniaturas cuando hay foto.
- Identificación oficial en PDF por persona autorizada, con carga y consulta reservadas al administrador.
- Ingreso después de las 09:00 mediante un interruptor de prueba exclusivo del administrador, con motivo y etiqueta de atraso en el historial.
- Historial de intentos aceptados y rechazados con motivos.
- Simulador de reglas con fecha y hora elegidas para la revisión; muestra el resultado sin guardar una recepción.
- Salas con cupo configurable y grupos por rangos de edad: 30 días a menos de un año, uno a menos de dos, dos a menos de tres y de tres años al cierre del ciclo en que cumple cuatro (HU 33). Cada sala admite un grupo activo.
- Cuentas con rol **responsable**, foto opcional y asignación a grupos por el administrador. Cada responsable sólo consulta los menores de sus grupos.
- Inscripción y traslado de menores desde su ficha, con validación de edad y cupo. Los traslados exigen motivo y conservan el historial de asignaciones.
- Una recepción sin inscripción activa, con grupo cerrado o con rango de edad ya incompatible se registra como rechazada.
- En la jornada, el responsable registra actividades, incidentes y síntomas por menor con fecha, hora y descripción; la bitácora se limita a sus grupos activos.
- Los incidentes y síntomas exigen la atención inicial y si se informó a enfermería, y admiten una evidencia opcional en imagen o PDF (hasta 5 MB). La descarga la tienen el responsable del grupo, el operador y el administrador.
- **Dietas especiales (HU 19):** el administrador autoriza una dieta sustentada por indicación médica con alimento o condición, indicación para quien sirve, médico y cédula, periodo y evidencia obligatoria. Sin fecha de fin es permanente (gluten, lactosa, diabetes). Sólo una autorización vigente aparece como instrucción activa; las programadas, vencidas y revocadas quedan en el historial. La restricción temporal capturada con la receta de recepción convive con ella y se muestra con su origen y su fecha de fin.
- **Alimentación (HU 20):** el responsable registra el desayuno, la colación, la comida o la toma de los menores presentes, con qué se sirvió, cuánto consumió cada uno, si terminó o pidió más (sólo quien terminó su ración) y quién lo registró. Los menores de un año comen en cunero y desde su primer cumpleaños en el comedor; la toma admite mililitros. La ficha muestra la alimentación del día para informar a quien recoge.
- **Enfermería (HU 21):** el rol `enfermeria` sólo entra a su panel. Ahí aparecen como pendientes los incidentes y síntomas marcados "Se informó a enfermería". Cada atención registra hora, motivo, atención o primeros auxilios, medicamento opcional sólo por vía oral o tópica (nunca inyectado), evidencia cuando proceda y la decisión: regresa al grupo o se avisa a la familia, con a quién y a qué hora. El responsable, recepción y la ficha del menor ven esa decisión.
- **Peso y talla (HU 22):** enfermería registra mediciones con fecha y responsable, al menos una por mes calendario. En cada visita se pesa y mide salvo que exista una medición de los últimos 7 días. La ficha muestra la evolución con la diferencia respecto a la medición anterior y el panel indica quién falta de medir este mes.

- **Entrega a persona autorizada (HU 23):** **Salida** lista a los menores presentes por entregar y a los ya entregados. Sólo se entrega a un tutor o ayudante de la ficha, con la identificación oficial revisada. Un ayudante sólo recoge si un tutor avisó ese día que irá él; vale el último aviso, con qué tutor avisó, cómo y a qué hora.
- **Entrega precargada:** en **Salida** cada menor tiene un botón **Entregar a…** por persona que hoy puede recogerlo (tutores sin restricción y el ayudante del aviso), con la propuesta primero, y la entrega abre con esa persona seleccionada. Sin elegir a nadie, la entrega propone al ayudante que avisó el tutor o, si no hay aviso, a quien más veces lo recogió en sus últimas 10 entregas. La identificación se sigue confirmando a mano.
- **Restricción documentada (HU 24):** el administrador registra, para una persona autorizada, el motivo, el documento que lo acredita (por ejemplo, una orden judicial) con su archivo y la vigencia. Mientras esté vigente, a esa persona no se le entrega el menor ni su aviso autoriza a un ayudante. Se ve en la ficha, en la salida y en enfermería; revocarla exige motivo y queda en el historial.
- **Avisos del día (HU 25):** al entregarlo se muestra lo de ese menor y nada de otros: atención de enfermería, peso y talla si se midió ese día (con la diferencia respecto a la medición anterior), incidentes y síntomas, actividades, alimentación, dosis y materiales por agotarse. Cada aviso se marca como comunicado y se guarda con la entrega.
- **Devolución de medicamento (HU 26):** si recepción recibió medicamento o dosificador, se registra su devolución, porque no se queda nada en la guardería, y quien recoge confirma con una casilla en pantalla que sustituye la firma o la huella.
- **Registro de la entrega (HU 27):** fecha, hora, quién recibió, su relación y quién entregó. Hay una sola entrega por menor y por día. Antes de las 15:00 es salida anticipada y pide motivo. Al entregarlo deja de estar presente: ya no admite jornada, alimentación, dosis ni atenciones, y recepción, Mis grupos y la ficha muestran "Entregado".
- **Recogida tardía (HU 28):** después de las 16:00 se documenta antes de entregar, en orden: aviso de la familia, justificación, reporte y canalización al DIF. Sólo un retraso avisado y justificado usa una de las 3 oportunidades por menor y año calendario; sin aviso, sin justificación aceptada o con las 3 usadas se exige el reporte. Un caso canalizado puede entregarse al DIF con el nombre de quien recibe y el folio. Para probarlo antes de las 16:00, el administrador tiene un interruptor de prueba que desaparece en `NODE_ENV=production`.

- **Baja (HU 29):** el administrador da de baja a un menor desde su ficha con motivo (decisión de la familia, cambio a preescolar, cambio de domicilio, expulsión u otro, con detalle) y un acuse: una casilla, en lugar de firma, con la que un tutor sin restricción acepta que el menor se entregó en buenas condiciones. Si el menor está en la guardería, primero se registra su entrega del día. La baja tiene efecto ese día: termina la inscripción y libera su lugar, el menor sale de la lista del día y cualquier recepción se rechaza con el motivo, y su responsable recibe en **Mis grupos** el aviso "ya no asistirá", sin el motivo. La ficha, los autorizados, las restricciones, los pendientes y todo el historial se conservan.
- **Baja programada:** para una expulsión o una baja acordada con anticipación, el administrador programa la baja con una fecha futura (por omisión 15 días después, hasta 90) y el motivo. El menor sigue asistiendo hasta el día anterior; su responsable recibe el aviso "dejará de asistir a partir del…", sin el motivo, y la ficha, la lista del día y **Bajas y egresos** muestran la fecha y los días que faltan. Se puede cancelar con motivo (el responsable recibe el aviso). Desde la fecha, la recepción se rechaza hasta que administración registra la baja con el acuse, que cierra la programada.
- **Reingreso (HU 30):** desde la ficha de un menor dado de baja, el administrador lo reinscribe en un grupo con lugar, con el motivo como constancia. Se comprueban la edad (menos de cuatro años), el rango del grupo y el cupo, y se respeta la lista de espera: si alguien de la fila ya puede ocupar ese lugar, la vacante se le ofrece primero. La baja anterior queda en el historial con su reingreso, y el responsable recibe el aviso.
- **Preinscripción y lista de espera (HU 31):** **Lista de espera** guarda cada solicitud con la fecha (la pone el sistema), el contacto, el grupo solicitado, el turno (por ahora el único, MATUTINO de 08:00 a 16:00) y el estado. Se admite reservar desde cuatro meses antes del nacimiento previsto; al nacer se registra la fecha real y la solicitud conserva su lugar. Cada grupo tiene su fila: **Ofrecer vacante** elige al primero que puede ocupar hoy el lugar (nacimiento confirmado, 30 días cumplidos y edad del grupo) y salta, sin quitarles el lugar, a quienes todavía no pueden. La familia tiene 3 días para responder y la vacante aparta el cupo mientras tanto; si la rechaza o no contesta, la solicitud pierde su turno. Si la acepta, la ficha del menor se abre con los datos de la solicitud y al guardarla queda inscrito en el grupo ofrecido. Una inscripción directa desde la ficha también respeta la fila.
- **Cuotas (HU 32):** cuota de referencia de 500 pesos por cada semana (de lunes a viernes) con inscripción activa algún día, hasta la semana en curso. **Cuotas** muestra quién está al corriente, quién debe y quién tiene prórroga; el detalle de cada menor muestra las semanas cubiertas, el importe pagado, el saldo y la fecha del último pago. Se aceptan pagos parciales; un pago mal capturado se anula con motivo y queda en el historial. Una prórroga autorizada guarda quién la aprobó, el plazo (hasta 90 días), el motivo y el adeudo de ese momento. Las cuotas no bloquean la recepción: recepción y la ficha sólo muestran "Adeudo de cuotas: pasar a administración", sin montos. No incluye contabilidad general.
- **Egreso por edad (HU 33):** el ciclo va del 1 de agosto al 31 de julio. Quien cumple cuatro años dentro del ciclo se sigue recibiendo hasta el 31 de julio y el 1 de agosto ya no; la ficha y la recepción lo indican. La permanencia es sólo para quien ya estaba inscrito: una inscripción nueva o un reingreso piden menos de cuatro años. **Bajas y egresos** lista a quienes cumplen cuatro en el ciclo y el egreso se registra desde la ficha, con acuse, motivo, fecha, ciclo e historial.
- **Cambio de ciclo:** **Cambio de ciclo**, en el menú de administración, reúne a los menores cuyo grupo ya no corresponde a su edad y propone el grupo de su nuevo rango con lugar, del rango mayor al menor para que cada grupo que se vacía deje lugar al siguiente. En agosto se aplican todos de una vez (cada traslado vuelve a validar edad y cupo y queda en el historial con el motivo «Cambio de ciclo»). La vista previa del 1 de agosto siguiente sirve para planear: cuántos menores llegan a cada rango, cuántos se quedarían sin lugar (hay que abrir un grupo nuevo) y quiénes egresan por edad.
- **Documentos de inscripción:** la pestaña Familia de la ficha lleva el expediente: acta de nacimiento, CURP, cartilla de vacunación, certificado médico y comprobante de domicilio, cada uno con su archivo (imagen o PDF de hasta 5 MB), la fecha de entrega y quién lo registró. Sólo administración los sube, los consulta, los reemplaza o los quita; el operador sólo ve cuáles faltan, y el encabezado de la ficha avisa "Expediente incompleto". La lista se define en `src/guarderia/documents.js`.
- **Reposo por enfermedad:** cuando enfermería decide que la familia recoja al menor, queda en reposo. Para regresar, la recepción exige subir el justificante médico o el alta (imagen o PDF); sin él la recepción se rechaza, y con él termina el reposo. Mientras tanto, recepción registra los avisos de la familia: quién avisó (un tutor o ayudante de la ficha), por qué medio (llamada, mensaje, en persona o correo) y qué días no asistirá. Cada día hábil del reposo sin aviso y sin que lo lleven es una falta sin aviso: la primera y la segunda del ciclo se avisan en el cierre del día y en el inicio; a la tercera, la recepción no lo admite hasta que administración registra en la ficha la cita con la familia (fecha, con quién y acuerdo), y cada falta nueva pide otra cita. La baja programada sigue siendo decisión de administración. El justificante sólo lo consulta administración.
- **Pertenencias semanales:** el primer día que asiste en la semana (normalmente el lunes) la familia trae cobija, sábana y ropa de cambio limpias. La recepción marca qué trajo (y otra cosa, si deja algo más) y lo registra con quien lo llevó; sin las tres, la recepción se rechaza. El viernes, o el siguiente día que asista si faltó, la persona responsable las devuelve desde **Mis grupos** y registra a quién. La baja exige marcar que se devolvieron las que quedaban al tutor del acuse. **Pertenencias** (recepción y administración) muestra por semana qué trajo cada familia, quién lo recibió, la devolución y lo que quedó sin devolver de semanas anteriores; la ficha guarda el historial y el cierre del día avisa lo que ya debía devolverse.

Las historias de usuario y el calendario actualizado están en [PLAN_GUARDERIA_2026-10-26.md](PLAN_GUARDERIA_2026-10-26.md).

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

Las tablas y columnas necesarias se crean automáticamente al iniciar la aplicación. El módulo de recepción está en `/guarderia` y requiere iniciar sesión. Las fotos y los PDF se guardan en MySQL. La foto de perfil admite hasta 3 MB; los PDF y evidencias de lesión, hasta 5 MB por archivo. La carga y eliminación de fotos, así como toda consulta o gestión de identificaciones, requiere el rol administrador. El operador puede registrar o editar menores, documentar recepciones, consultar recetas y evidencias y consultar las dietas especiales; autorizarlas o revocarlas es del administrador. La cuenta de enfermería sólo usa `/guarderia/enfermeria`. La excepción de horario de prueba también exige administrador y desaparece en `NODE_ENV=production`. Si en un lugar de la ficha se escribe a otra persona, la anterior queda dada de baja (se conserva para el historial de entregas) y su identificación se elimina para evitar asociarla a otra persona. La salida (`/guarderia/salida`) es del operador y del administrador; el responsable y enfermería no entregan menores.

### Migración a 5 autorizados

Antes del Sprint 6 la ficha guardaba a mamá, papá y un tercer familiar en columnas de `menores`. Al arrancar, la aplicación copia una sola vez a mamá como tutor 1, a papá como tutor 2 y al tercer familiar como ayudante 1 en la tabla `autorizados_menor`, con sus identificaciones. La copia ocurre en una transacción y queda marcada en `schema_migraciones`, así que no se repite. Las columnas originales no se modifican y quedan como respaldo. Un nombre anterior sin apellidos separados se conserva tal cual hasta que se capturen sus datos en **Editar ficha**.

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
4. Enfermería registra además la **medición de control** mensual de cada menor presente. Sólo se atiende y se mide a menores con recepción aceptada hoy que todavía no se entregan.

### Flujo de salida

1. En **Editar ficha** se registran hasta 2 tutores y 3 ayudantes. El administrador sube la identificación de cada uno y, si un juez lo ordena, registra una restricción documentada desde la ficha.
2. En **Salida**, el operador usa **Entregar a…** con la persona que llegó (o **Entregar**, si nadie puede recogerlo todavía). Si recoge un ayudante, primero registra el aviso del tutor que indicó que hoy va él.
3. Confirma o cambia a la persona que recoge, confirma que revisó su identificación, comunica y marca cada aviso del día, registra la devolución del medicamento y del dosificador, y marca el acuse de recibido.
4. Después de las 16:00 documenta primero la recogida tardía; si el caso se canaliza al DIF, la entrega se registra a nombre de quien recibe por el DIF, con su folio.
5. Cada entrega queda en la pestaña **Historial** de la ficha: quién recogió al menor, a qué hora y qué se le comunicó. **Ver reporte** abre el detalle de ese día (alimentación, incidentes, enfermería y dosis) y se puede imprimir.

### Lista de emergencia y cierre del día

- **Lista de emergencia** (menú, para todo el personal): quiénes están dentro ahora mismo, por grupo, con foto, hora de llegada, tutores con teléfono, a quién **no** se le entrega, dietas y si trajo medicamento. Tiene casillas para pasar lista en el punto de reunión y se imprime. La persona responsable sólo ve sus grupos.
- **Cierre del día** (operador y administrador): una lista de verificación (todos entregados y reportes de enfermería atendidos bloquean el cierre; medicamento sin devolver, dosis no administradas, recogidas tardías y pertenencias por devolver se informan), la asistencia del día y la bitácora de recogidas tardías, incidentes, atenciones de enfermería, salidas anticipadas, recepciones rechazadas, faltas sin aviso de menores en reposo, pertenencias por devolver, materiales por agotarse y pagos. Se puede consultar otro día y se imprime.

### Credencial y lector

Cada menor tiene una credencial imprimible de 8.6 × 5.4 cm con un código QR (**Credencial GDR-000017** en la ficha). El código sólo contiene el número de ficha, así que sin una sesión del personal no revela ningún dato. Un lector USB escribe el código y Enter:

- En la lista del día, el buscador queda listo al abrir la página en escritorio; un número o una credencial buscan la ficha exacta y Enter abre al menor.
- En cualquier otra pantalla del operador o del administrador, pasar la credencial abre lo que toca: su recepción si aún no llega, su entrega si está en la guardería o su ficha en otro caso.

Los menores registrados antes del Sprint 3 conservan sus fichas, pero requieren una inscripción de grupo antes de aceptar otra recepción.

### Flujo de continuidad (Sprint 7)

Todo es del administrador; el operador sólo ve en la ficha si el menor está dado de baja o si debe cuotas.

1. **Baja o egreso:** en la ficha, **Continuidad del servicio → Dar de baja** (o **Registrar egreso por edad** cuando cumple cuatro en el ciclo). Elige el motivo y el tutor que acepta el acuse y marca la casilla. El aviso al responsable es automático.
2. **Lista de espera:** en **Lista de espera** se registra la solicitud. Cuando hay lugar libre, **Ofrecer vacante** la ofrece al primero de la fila que puede ocuparlo. Si la familia acepta, **Aceptó: completar ficha** abre la ficha ya llenada y al guardarla queda inscrito; si rechaza, **Rechazó la vacante** cierra la solicitud.
3. **Baja programada:** en la ficha, **Continuidad del servicio → Programar baja con aviso previo**, con la fecha y el motivo. Al llegar la fecha se registra la baja con el acuse; antes se puede **Cancelar la baja programada** con motivo.
4. **Reingreso:** en la ficha de un menor dado de baja, **Reinscribir** con el grupo y el motivo.
5. **Cambio de ciclo:** en agosto, **Cambio de ciclo** muestra a quién le toca otro grupo; se revisa el grupo propuesto, se desmarca a quien no se cambia y **Cambiar de grupo a los marcados** aplica los traslados. Quien egresa por edad se registra desde su ficha.
6. **Documentos:** en la pestaña Familia de la ficha, **Documentos de inscripción → Subir** para cada uno.
7. **Cuotas:** en **Cuotas** se ve el estado de cada familia; **Pagos** abre el detalle del menor para registrar pagos, anularlos con motivo o autorizar una prórroga.
8. **Reposo por enfermedad:** en la ficha del menor en reposo, **Registrar aviso de la familia** con quién avisó, el medio y los días. A la tercera falta sin aviso del ciclo, administración llena **Registrar cita** con la fecha, con quién y el acuerdo. Cuando regresa, la recepción sube el justificante en **Regreso tras enfermedad**.
9. **Pertenencias:** la recepción del primer día de la semana marca cobija, sábana y ropa de cambio; el viernes la persona responsable usa **Devolver** en la tarjeta del menor en **Mis grupos**. **Pertenencias** muestra la semana para administración.

### Catálogo de códigos postales

El autocompletado usa el [Catálogo Nacional de Códigos Postales de Correos de México](https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx). Para instalarlo o actualizarlo en otra instancia, descarga la opción **Todos → TXT**, descomprime el archivo y ejecuta:

```bash
node scripts/import-codigos-postales.mjs ruta/CPdescarga.txt
```

El script agrega al catálogo en MySQL, en una transacción, los estados, municipios, códigos postales y colonias que falten; no borra los que ya hay porque los domicilios de los menores apuntan a sus colonias. El archivo descargado no se incluye en el proyecto porque Correos de México limita su distribución. Si un código no aparece en el catálogo, el formulario permite completar el domicilio manualmente. Una colonia debe elegirse cuando el código postal tiene varias opciones.

### Sugerencias de calles

Después de completar estado y municipio, el campo **Calle** ofrece sugerencias al escribir al menos dos letras. Se consultan las vialidades del municipio mediante el [Catálogo Único de Claves Geoestadísticas del INEGI](https://www.inegi.org.mx/servicios/catalogoUnico.html). La primera consulta de un municipio grande puede tardar varios segundos; el resultado se conserva en la tabla `vialidades` (una fila por calle; `vialidades_municipios` registra qué municipios ya se consultaron) para las siguientes búsquedas, incluso después de reiniciar la aplicación. Si la vialidad no aparece o el servicio no responde, se puede capturar manualmente. Las sugerencias no verifican que la calle corresponda a la colonia o al código postal elegido.

## Verificación

```bash
npm test
npm run smoke:guarderia
```

`npm test` verifica el JWT de acceso (firma, vencimiento, renovación y tokens alterados), las reglas de admisión, los 5 autorizados y su reemplazo, los rangos de grupos, la validación de la jornada, los avisos de materiales, la vigencia de las dietas, la bitácora de alimentación, la atención de enfermería, la medición de peso y talla, las reglas de la entrega (ventana de salida, aviso del tutor, restricción, avisos del día, devolución de medicamento y oportunidades de la recogida tardía) y las del Sprint 7 (ciclo de agosto a julio y permanencia por edad, validación de la baja y del reingreso, reserva desde cuatro meses antes del nacimiento, orden de la fila, semanas por cobrar, saldo y prórroga), la baja programada, la propuesta del cambio de ciclo, el expediente de documentos, el peso y la talla del resumen de la entrega, el reposo por enfermedad (avisos, faltas sin aviso por ciclo y cita) las pertenencias semanales (recepción, devolución y baja) y la precarga de la recepción y la entrega (quién suele traerlo o recogerlo, el aviso del tutor y la restricción) y la conversión de los datos anteriores a 3FN (apellidos, horarios y dosis) con fechas fijas. La prueba `smoke:guarderia` requiere la aplicación, MySQL y el catálogo postal cargado; crea cuentas (incluida una de enfermería), salas, grupos y menores temporales, prueba el flujo web (el acceso con JWT: sin token o con uno alterado se vuelve al inicio de sesión y al cerrar sesión se borra; la jornada con evidencia, el bloqueo por material agotado, el registro de dosis, la dieta autorizada y revocada, la alimentación en comedor y cunero, la atención de un reporte, el rechazo de medicamento inyectado, la evolución de peso y talla, el reemplazo de un ayudante, la restricción documentada, el aviso del tutor, la entrega con avisos y devolución de medicamento, el cierre de la jornada, la recogida tardía canalizada al DIF, los pagos, la prórroga y la anulación de un pago, la baja con acuse y el aviso al responsable, la lista de espera con vacante rechazada, aceptada y vencida, el reingreso que respeta la fila y el cupo apartado, el egreso por edad al cierre del ciclo, los documentos de inscripción, el peso y la talla en el resumen de la entrega, la baja programada con su aviso, su cancelación y su vencimiento, el cambio de ciclo, el regreso con justificante tras enfermedad, el aviso de la familia, las faltas sin aviso con la cita de administración, las pertenencias de la semana con su devolución en Mis grupos y en la baja, y la recepción y la entrega precargadas) y elimina esos datos al terminar. Las ramas de horario de la entrega dependen de la hora en que se ejecuta.

## Seguridad

- **Acceso con JWT.** Al iniciar sesión se firma un token JWT (HS256, emisor `rayuela`) que sólo lleva el id y el rol de la cuenta y vence en una hora; viaja en la cookie `rayuela_token`, que es `httpOnly` y `SameSite=Lax`. Cada petición protegida verifica la firma y el vencimiento y vuelve a leer la cuenta en la base, así que una cuenta borrada o un cambio de rol aplican de inmediato. Un token alterado, vencido o ausente manda al inicio de sesión aunque exista la sesión. A la mitad de su vida se renueva solo y al cerrar sesión se borra. La llave es `JWT_SECRET`; si falta, se deriva de `SESSION_SECRET` (`src/guarderia/auth-token.js`).
- Las contraseñas se almacenan mediante hashes bcrypt.
- Los formularios que modifican datos incluyen un token CSRF ligado a la sesión.
- Las credenciales y secretos se cargan desde variables de entorno.
- El archivo `.env` está excluido del repositorio.
- Las cuentas nuevas sólo se crean desde una sesión administradora. Las rutas de usuarios y `/base` también verifican ese rol en el servidor.
- La sesión del servidor ya no identifica a nadie: sólo guarda avisos, borradores de formularios y el token CSRF. Se guarda en MySQL (tabla `sesiones`), sobrevive a un reinicio de la aplicación y las vencidas se borran cada 15 minutos.
- Tras 5 intentos fallidos de inicio de sesión con el mismo correo en 15 minutos hay que esperar a que termine la ventana (respuesta 429).
- Encabezados de seguridad con `helmet`: la política de contenido sólo admite recursos del propio servidor, impide incrustar la aplicación en otros sitios y no envía la dirección de origen a otros dominios.
- Las fotos se guardan en el navegador sólo 2 minutos y de forma privada; identificaciones, recetas y evidencias nunca se guardan en caché.
- Para producción se recomienda HTTPS: con `NODE_ENV=production` las cookies de sesión y del JWT sólo viajan cifradas y se activa HSTS.

## Base de datos en tercera forma normal (3FN)

Cada dato se guarda una sola vez, en la tabla de la que depende, y lo que se puede calcular no se guarda.

- **Domicilio:** `menores` guarda la calle, los números y `colonia_id`. La colonia pertenece a un código postal, el código postal a un municipio y el municipio a un estado (`colonias`, `codigos_postales`, `municipios` y `estados`), así que el código postal, el municipio y el estado se leen por esas llaves y no se repiten en cada ficha.
- **Nombres:** se guardan el nombre, el apellido paterno y el materno. `menores.apellidos` y `autorizados_menor.nombre_completo` son columnas calculadas que sirven para ordenar, buscar y mostrar. Las personas que venían de la ficha anterior sin nombre separado conservan ese texto en `nombre_anterior`, el único lugar donde existe, hasta que se capturan sus datos.
- **Listas en tablas hijas, una fila por valor:** los motivos de cada intento de recepción (`recepcion_motivos`), los horarios del medicamento (`recepcion_medicamento_horarios`), las pertenencias de la semana (`pertenencias_articulos`), los avisos comunicados en la entrega (`entrega_avisos`) y las calles de INEGI (`vialidades`).
- **Dosis y cantidad del medicamento:** se guardan el número y la unidad; el texto «5 ML» o «1 FRASCO» es una columna calculada.
- **Personas autorizadas:** las 5 de cada menor viven en `autorizados_menor`; la ficha anterior de madre, padre y tercero se retiró de `menores`.
- **Copias que se conservan a propósito:** son registros de un momento y no deben cambiar si después cambia la ficha:
  - el nombre y la relación de quien trajo al menor (`recepciones.portador_*`), lo recogió (`entregas.receptor_*`), avisó una inasistencia (`avisos_inasistencia.persona_*`), dejó o recibió las pertenencias (`pertenencias_semana.traido_*` y `devuelto_*`) o firmó el acuse de una baja (`bajas_menor.acuse_*`);
  - el médico de una receta o de una dieta tal como viene escrito en el documento (`medico_nombre`, `medico_cedula`);
  - el adeudo al aprobar una prórroga (`prorrogas_cuota.importe_adeudado`) y las faltas al registrar una cita (`citas_faltas.faltas`);
  - los datos del menor y del contacto de una solicitud de la lista de espera (`solicitudes_espera`), que existen antes de que el menor tenga ficha;
  - y `sesiones`, que guarda el contenido de la sesión como un solo valor que sólo lee `express-session`.
- **Llaves repetidas a propósito:** algunas tablas guardan `menor_id` junto a otra llave que ya lleva al menor (por ejemplo, `entregas` con `recepcion_id`). Es una redundancia aceptada a propósito: permite bloquear la fila del menor en las escrituras concurrentes y consultar por menor y por día con un índice, y las rutas toman las dos llaves dentro de la misma transacción.

Las migraciones de `src/guarderia/schema.js` convierten los datos anteriores al arrancar la aplicación: cada una deja su marca en `schema_migraciones` en la misma transacción y no se repite.

## Rendimiento

- Las páginas, estilos y scripts viajan comprimidos con gzip; fuentes e imágenes se guardan en el navegador.
- Las plantillas se compilan una sola vez (`VIEW_CACHE=false` las recompila en cada visita, útil al desarrollar sin reconstruir).
- Las consultas del día usan índices: `recepciones (fecha_operativa, estado)` e índices sobre `DATE()` de las fechas de enfermería, jornada, alimentación y medicamentos.

## Respaldo

```powershell
npm run respaldo
```

Crea `respaldos/guarderia-AAAA-MM-DD-HHMM.sql` con `mysqldump` dentro del contenedor `mysql_9`; la contraseña se toma de `.env` y no aparece en pantalla. La carpeta `respaldos/` está excluida del repositorio porque contiene datos personales. Para restaurar un respaldo (reemplaza los datos actuales), se copia al contenedor y se carga ahí, para que los acentos no se alteren en el camino:

```powershell
docker cp respaldos\guarderia-AAAA-MM-DD-HHMM.sql mysql_9:/tmp/respaldo.sql
```

```powershell
docker exec -e MYSQL_PWD=<contraseña> mysql_9 sh -c "mysql -uroot ug < /tmp/respaldo.sql"
```
