# Guardería «Rayuela»: historias de usuario y sprints

**Corte:** 1 de diciembre de 2026 (la primera versión es del 26 de octubre). **Entrega final:** del 30 de noviembre al 7 de diciembre de 2026.

La versión en Word, con el mismo contenido y la redacción completa de cada historia, es `HISTORIAS_COMPLETAS_Y_CALENDARIO_SPRINTS_GUARDERIA_2026-12-01.docx`.

Las historias HU 01 a HU 33 están programadas y tienen pruebas automáticas: 87 pruebas unitarias (`npm test`) y un recorrido de punta a punta (`npm run smoke:guarderia`), ambos en verde. Falta que el profesor valide su funcionamiento. Las reglas que el segundo audio no dejaba claras se resolvieron con el criterio que se indica en cada sprint; las que todavía hay que preguntarle están al final.

## Sprints 1 y 2 · Recepción (HU 01 a HU 09)

| ID | Historia | Estado al corte |
| --- | --- | --- |
| HU 01 | Registrar y editar la ficha del menor: nombre y apellidos separados, nacimiento, domicilio, foto y personas autorizadas para recogerlo. | Programada. Desde el Sprint 6 admite 2 tutores y 3 ayudantes. |
| HU 02 | Localizar y seleccionar a un menor registrado antes de recibirlo. | Programada. Se busca también por número de ficha o con la credencial QR. |
| HU 03 | Identificar a quien lleva al menor: un autorizado registrado u otra persona con su gafete. | Programada. |
| HU 04 | Validar edad (de 30 días a menos de 4 años) y horario de entrada (08:00 a 09:00), con motivo de rechazo. | Programada. Desde el Sprint 7 aplica el ciclo de agosto a julio (HU 33). |
| HU 05 | Registrar lesión visible, explicación y evidencia, y consultar la lesión anterior. | Programada. |
| HU 06 | Consultar y resolver materiales pendientes; un faltante necesario impide la recepción. | Programada. |
| HU 07 | Revisar enfermedad y receta: médico, cédula, vigencia, autorización de convivencia y PDF. | Programada. |
| HU 08 | Registrar medicamento, dosis, horarios, presentación, dosificador y restricciones alimenticias. | Programada. |
| HU 09 | Consultar el historial de intentos aceptados y rechazados con portador, hora y motivos. | Programada. |

Fuera de estas historias también quedaron hechas la administración de cuentas (sólo el administrador crea usuarios; el registro público está cerrado), los permisos por rol y la persistencia de MySQL en el volumen con nombre `mysql_data`.

## Sprint 3 · Grupos e inscripción (HU 10 a HU 14)

| ID | Historia | Cómo quedó |
| --- | --- | --- |
| HU 10 | Crear salas y grupos por rango de edad. | Cuatro rangos (las casillas 1 a 4 de la rayuela). Cada sala tiene su cupo y un grupo activo. |
| HU 11 | Asignar un responsable a cada grupo. | Cuenta con rol `responsable` y foto; cada cambio guarda quién lo autorizó y cuándo. |
| HU 12 | Inscribir a un menor en un grupo compatible. | Se hace desde la ficha y comprueba edad y cupo. Sin inscripción activa, la recepción se rechaza. |
| HU 13 | Trasladar a un menor entre grupos. | Pide motivo y lugar libre, y conserva el historial de asignaciones. |
| HU 14 | El responsable ve sólo a sus menores. | **Mis grupos** con foto de cada menor; el servidor rechaza consultas de otros grupos. |

## Sprint 4 · Jornada diaria (HU 15 a HU 18)

| ID | Historia | Cómo quedó |
| --- | --- | --- |
| HU 15 | Registrar actividades y observaciones. | Sólo de menores presentes y con la fecha de hoy; admite actividad grupal. |
| HU 16 | Registrar incidentes y síntomas con evidencia. | Exigen la atención inicial y si se informó a enfermería; evidencia en imagen o PDF. |
| HU 17 | Consultar y registrar dosis. | Panel «Dosis de hoy»: atrasadas, la que toca ahora, próximas y registradas. Una dosis asentada no se repite. |
| HU 18 | Llevar pañales y leche y avisar antes de que se agoten. | Avisos con 3, 2 y 1 días; en 0 se bloquea la recepción. |

## Sprint 5 · Alimentación y enfermería (HU 19 a HU 22)

| ID | Historia | Cómo quedó |
| --- | --- | --- |
| HU 19 | Validar dietas especiales con indicación médica. | El administrador la autoriza con evidencia; convive con la restricción temporal de la receta. |
| HU 20 | Anotar cuánto comió cada menor. | Bitácora por grupo: consumo, si terminó o pidió más, y cunero (menores de un año) o comedor. |
| HU 21 | Registrar la atención de enfermería. | Rol `enfermeria` con su propio panel; medicamento sólo por vía oral o tópica; decide regresar al grupo o avisar a la familia. |
| HU 22 | Registrar peso y talla y ver su evolución. | Una medición por mes como mínimo; en una visita no se repite si hay una de los últimos 7 días. |

## Sprint 6 · Entrega del menor (HU 23 a HU 28)

| ID | Historia | Cómo quedó |
| --- | --- | --- |
| HU 23 | Entregar sólo a una persona autorizada. | 2 tutores y 3 ayudantes (segundo audio, 14:16–14:22), con la identificación revisada. Un ayudante necesita el aviso de un tutor ese día. |
| HU 24 | Registrar una restricción documentada. | Motivo, documento y vigencia; bloquea la entrega a esa persona y no sirve como aviso. |
| HU 25 | Comunicar los avisos del día. | Sólo los de ese menor; cada aviso se marca como comunicado. |
| HU 26 | Devolver medicamento y dosificador. | Con acuse en pantalla: una casilla en lugar de firma. |
| HU 27 | Registrar hora y persona de la entrega. | Una entrega por menor y día; antes de las 15:00 es salida anticipada con motivo. |
| HU 28 | Documentar recogidas tardías. | Después de las 16:00: aviso, justificación, reporte y DIF, con 3 oportunidades por año. |

## Sprint 7 · Continuidad del servicio (HU 29 a HU 33)

| ID | Historia | Cómo quedó |
| --- | --- | --- |
| HU 29 | Dar de baja con motivo y acuse. | Termina la inscripción, bloquea la recepción y avisa al responsable sin decirle el motivo. Por ahora surte efecto el mismo día. |
| HU 30 | Reinscribir a un menor dado de baja. | Comprueba edad, grupo, cupo y la fila de la lista de espera. |
| HU 31 | Preinscripción y lista de espera. | Desde cuatro meses antes del nacimiento; una fila por grupo; la vacante aparta el lugar 3 días. |
| HU 32 | Cuotas semanales y adeudos. | 500 pesos por semana, pagos parciales, anulación con motivo y prórroga de hasta 90 días. No bloquea la recepción. |
| HU 33 | Egreso por edad al cerrar el ciclo. | Ciclo del 1 de agosto al 31 de julio: quien cumple 4 años dentro del ciclo se recibe hasta el 31 de julio. |

## Mejoras del 1 de diciembre

- Identidad visual «Rayuela», inicio distinto para cada rol y ficha del menor por pestañas.
- Sesiones guardadas en MySQL, respaldo con `npm run respaldo`, compresión, índices y límite de intentos de inicio de sesión.
- Historial de entregas con reporte imprimible de cada día (segundo audio, 23:50–24:30).
- Credencial con código QR que se lee con un lector USB (primer audio, 08:47–09:10).

## Sprint de cierre · Del 30 de noviembre al 7 de diciembre

| ID | Historia | Origen | Estado |
| --- | --- | --- | --- |
| HU 34 | Como administrador, quiero registrar los documentos de inscripción del menor (acta de nacimiento, cartilla de vacunación, CURP…) con su archivo y su estado, para saber qué falta entregar. | Segundo audio, 35:04–35:24: el profesor pidió que el equipo defina la lista. | En desarrollo |
| HU 35 | Como personal de salida, quiero ver el peso y la talla en el resumen de la entrega cuando se midió ese día, para comunicarlos a la familia. | Segundo audio, 13:56–14:01. | En desarrollo |
| HU 36 | Como administrador, quiero programar una baja con fecha futura, para dar los 15 días de aviso de una expulsión. | Segundo audio, 28:02–28:39. | En desarrollo |
| HU 37 | Como administrador, quiero un asistente de cambio de ciclo en agosto que promueva a cada menor al grupo de su nueva edad. | Segundo audio, 03:45–04:17 y 28:46–29:10. | En desarrollo |

También en el cierre: integrar y probar todo en Docker, actualizar estos documentos y preparar la presentación con datos ficticios.

## Calendario

| Periodo | Planeado (2026) | Historias | Terminado |
| --- | --- | --- | --- |
| Sprint 1 | 10–15 oct | HU 01 a HU 04 · ficha, búsqueda, portador y admisión | 22 oct |
| Sprint 2 | 19–23 oct | HU 05 a HU 09 · lesión, materiales, salud, medicamento e historial | 22 oct |
| Preparación | 26 oct | Cuentas por rol, registro público cerrado y volumen de MySQL | 26 oct |
| Sprint 3 | 26–30 oct | HU 10 a HU 14 · grupos, responsables e inscripción | 8 nov |
| Sprint 4 | 2–6 nov | HU 15 a HU 18 · jornada, incidentes, dosis y materiales | 8 nov |
| Sprint 5 | 9–13 nov | HU 19 a HU 22 · alimentación, enfermería, peso y talla | 13 nov |
| Sprint 6 | 16–20 nov | HU 23 a HU 28 · entrega, avisos y recogida tardía | 13 nov |
| Sprint 7 | 23–27 nov | HU 29 a HU 33 · bajas, reingresos, lista de espera, cuotas y egreso | 26 nov |
| Mejoras | 1 dic | Identidad visual, eficiencia, historial de entregas y credencial QR | 1 dic |
| Cierre | 30 nov–7 dic | HU 34 a HU 37, integración, pruebas y presentación | En curso |

La columna «Terminado» es la fecha del commit que cerró el sprint.

## Cambios respecto al plan del 26 de octubre

- **Autorizados:** el plan conservaba a mamá, papá y un tercer familiar. El segundo audio (14:16–14:22) habla de los tutores y hasta tres ayudantes, así que quedaron 2 tutores y 3 ayudantes. Los datos anteriores se copiaron con una migración que no se repite.
- **Egreso por edad:** el plan proponía recibir hasta el cierre de agosto. Como el ciclo empieza el 1 de agosto (segundo audio, 27:00–27:25), quien cumple 4 años dentro del ciclo se recibe hasta el 31 de julio.
- **Salas:** el cupo lo define el administrador al crear la sala, y cada sala tiene un solo grupo activo.
- **Turno:** sólo existe el matutino, de 08:00 a 16:00.
- **Acuses:** una casilla en pantalla sustituye la firma o la huella.
- **Cuotas:** sólo avisan en recepción («pasar a administración»), sin montos y sin impedir la entrada.

## Preguntas para el profesor antes de programar

1. **Aviso de inasistencia** (segundo audio, 12:21–12:31): cuando un menor se fue enfermo, ¿la familia avisa por el sistema los días que no va a asistir? ¿Quién captura ese aviso y qué efecto tiene: que no cuente como falta, que no se cobre la semana o sólo que recepción ya no lo espere?
2. **Pertenencias semanales** (segundo audio, 27:40–27:55; la transcripción es dudosa): ¿qué llevan los lunes y se devuelve los viernes (ropa, cobijas u otra cosa)? ¿Se registra la entrada y la devolución, y quién lo hace?
3. **Documentos de inscripción** (segundo audio, 35:04–35:24): el equipo propone acta de nacimiento, cartilla de vacunación y CURP del menor. ¿Algún documento debe impedir la inscripción mientras falte?
4. **Bajas programadas:** ¿la expulsión siempre da 15 días de aviso, o el administrador elige la fecha? Mientras tanto, ¿el menor sigue asistiendo con normalidad?

Las demás decisiones de este documento (rangos de edad, cupos, permisos del responsable, cuotas y ciclo) ya están programadas y se presentarán en la revisión para que el profesor las confirme o las corrija.
