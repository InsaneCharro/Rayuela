# Proyecto de guardería: historias de usuario y sprints

> Versión histórica para la primera revisión. El plan vigente está en [PLAN_GUARDERIA_2026-10-26.md](PLAN_GUARDERIA_2026-10-26.md).

Plan elaborado el 10 de octubre de 2026 para la primera revisión del viernes 16 de octubre de 2026. Fuente funcional: `REQUISITOS_RECEPCION_GUARDERIA.md` y aclaraciones posteriores del usuario.

## Objetivo de la primera revisión

Demostrar en Node.js + MySQL 9.0 un flujo de recepción que permita registrar un menor, identificar a quien lo lleva, revisar reglas básicas de admisión y conservar un historial de intentos con motivos de aceptación o rechazo. La salida y los retrasos quedan documentados para una etapa posterior.

## Historias de usuario

| ID | Historia | Criterios de aceptación | Prioridad | Entrega |
| --- | --- | --- | --- | --- |
| HU-01 | Como personal de recepción, quiero registrar los datos de un menor para identificarlo antes de recibirlo. | Se guardan nombre, fecha de nacimiento y contactos autorizados para recogerlo; se puede consultar su ficha. Registrar no implica admitirlo antes de los 30 días. | Alta | Sprint 1 |
| HU-02 | Como personal de recepción, quiero buscar y seleccionar un menor registrado para iniciar su recepción. | Se muestra el menor y su edad; no se puede recibir a uno inexistente. | Alta | Sprint 1 |
| HU-03 | Como personal de recepción, quiero registrar a quien lleva al menor para tener trazabilidad de cada visita. | Se guarda nombre, parentesco o relación y, si corresponde, identificador de gafete de invitado en cada intento. | Alta | Sprint 1 |
| HU-04 | Como personal de recepción, quiero que el sistema valide edad y horario para aplicar las reglas de admisión. | Solo acepta desde los 30 días hasta antes del cuarto cumpleaños y entre 08:00 y 09:00; los rechazos quedan registrados con motivo. | Alta | Sprint 2 |
| HU-05 | Como personal de recepción, quiero documentar lesiones visibles y su explicación para dar continuidad a incidencias previas. | Se registra descripción, explicación de quien lo lleva y se consultan intentos anteriores. | Alta | Sprint 2 |
| HU-06 | Como personal de recepción, quiero registrar materiales pendientes del menor para verlos al recibirlo. | Se pueden agregar y resolver pendientes; un pendiente necesario para ese día impide la admisión y queda anotado en el intento. | Alta | Sprint 2 |
| HU-07 | Como personal de recepción, quiero comprobar una receta médica cuando el menor está enfermo para decidir si puede ingresar. | Se registran médico, cédula, revisión, vigencia y autorización expresa para población general; una receta insuficiente impide la admisión. | Alta | Sprint 3 |
| HU-08 | Como personal de recepción, quiero registrar medicamento y restricciones alimenticias indicados en la receta para seguir las instrucciones médicas. | Nombre, dosis, horario, cantidad, inicio y fin; si se administra medicamento, se comprueba medicamento y dosificador entregados. | Media | Sprint 3 |
| HU-09 | Como personal de recepción, quiero consultar el historial de intentos para explicar entradas aceptadas, rechazos e incidencias. | Se ven fecha, hora, decisión, persona que llevó al menor y motivos. | Alta | Sprint 2 |
| HU-10 | Como personal autorizado, quiero documentar quién recoge al menor y los retrasos para controlar la salida. | Solo papá, mamá o tercero designado pueden recogerlo; el retraso sigue aviso → justificación → reporte → DIF y tres oportunidades por menor y año calendario. | Media | Etapa posterior |
| HU-11 | Como administración, quiero permitir la reserva de un lugar antes del nacimiento para preparar el registro sin admitir al menor prematuramente. | Una reserva puede existir sin fecha de nacimiento; la recepción exige nacimiento registrado y al menos 30 días. | Media | Etapa posterior |

## Sprints hasta la revisión

| Sprint | Fechas | Resultado verificable |
| --- | --- | --- |
| Sprint 1 | 10–12 de octubre | Modelo de menores, alta, consulta y selección para recepción. |
| Sprint 2 | 13–14 de octubre | Registro de visitas, edad y horario, incidencias, materiales pendientes e historial. |
| Sprint 3 | 15 de octubre | Validación médica, pruebas de escenarios y preparación de la demostración. |
| Revisión | 16 de octubre | Mostrar el flujo completo y registrar observaciones del profesor. |

## Avance implementado al 10 de octubre

- **HU-01 a HU-09:** primera versión funcional en la aplicación. Incluye formularios, reglas de admisión en el servidor, tablas MySQL e historial. La receta y sus datos se capturan como parte de cada intento de recepción; por ahora el formulario registra un medicamento por intento.
- **HU-10 y HU-11:** documentadas para una etapa posterior, de acuerdo con el alcance confirmado.
- **Verificación realizada:** pruebas automatizadas de reglas y recorrido web con cuenta y menor temporales. Los datos de prueba se eliminan al terminar.

Los días restantes antes de la revisión se reservan para probar casos reales con el usuario, ajustar el formulario según observaciones y preparar la demostración.

## Límites de esta primera versión

- Usar datos ficticios en la demostración. El sistema exige sesión, pero el registro público de cuentas heredado del proyecto base permite que cualquier cuenta nueva consulte el módulo; todavía faltan roles y aprobación de personal.
- Cada intento admite un medicamento. Si una receta incluye varios, se necesita ampliar el modelo antes de usarlo en operación real.
- El contenedor MySQL actual usa un volumen anónimo. Antes de cargar datos reales conviene respaldarlo y migrarlo a un volumen con nombre; recrear el contenedor después de `docker compose down` puede dejar ese volumen sin reconectar.

## Escenarios de demostración

1. Registrar un menor y consultar su ficha.
2. Registrar una recepción válida con nombre de quien lo lleva y gafete de invitado.
3. Rechazar por edad menor a 30 días o cumpleaños número cuatro.
4. Rechazar por horario posterior a las 09:00.
5. Registrar una raspadura y su explicación.
6. Mostrar un material pendiente y el rechazo hasta que se resuelva.
7. Registrar enfermedad con receta completa y rechazar una receta incompleta.
8. Consultar el historial de decisiones con sus motivos.

La ficha del menor ofrece **Simular reglas** para mostrar una aceptación o rechazo a las 08:30 durante la revisión, aunque la presentación ocurra fuera del horario de entrada. La simulación no guarda un intento.

## Reglas de trabajo

- Todas las decisiones de admisión se validan en el servidor; la interfaz solo muestra el resultado.
- Se guarda cada intento, incluso si se rechaza, para conservar su motivo.
- La fecha y hora operativas usan la zona `America/Mexico_City`.
- Las reglas de salida y retrasos se documentan; quedan fuera de la implementación de esta primera etapa.
