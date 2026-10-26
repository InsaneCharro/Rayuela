# Guardería: historias de usuario y sprints

**Corte:** 26 de octubre de 2026. **Entrega:** primera semana de diciembre de 2026; el día exacto aún no está definido.

Este plan distingue el código que ya funciona de la validación académica, que aún debe confirmarse. El detalle del segundo audio es provisional porque la transcripción conserva tramos ininteligibles.

## Historias de recepción y acceso

| ID | Necesidad y resultado verificable | Estado al corte |
| --- | --- | --- |
| HU-01 | Registrar y editar la ficha del menor: nombre y apellidos separados, nacimiento, domicilio, contactos para recogerlo, foto e identificaciones opcionales de esos contactos. | Desarrollada y probada técnicamente. Foto e identificaciones: sólo administrador. |
| HU-02 | Localizar y seleccionar un menor registrado antes de iniciar su recepción. | Desarrollada y probada técnicamente. |
| HU-03 | Identificar en cada visita a quien lleva al menor; elegir un contacto registrado o capturar a otra persona y su gafete cuando corresponda. | Desarrollada y probada técnicamente. |
| HU-04 | Evaluar edad y horario: desde los 30 días hasta antes del cuarto cumpleaños y entrada de 08:00 a 09:00. Registrar el motivo de rechazo. | Desarrollada y probada técnicamente. Excepción de entrada tardía disponible sólo como prueba para administrador, con motivo. |
| HU-05 | Registrar lesión visible, explicación y evidencia; consultar la lesión anterior. | Desarrollada y probada técnicamente; validación con usuario y profesor pendiente. |
| HU-06 | Consultar y resolver materiales pendientes; un faltante necesario puede bloquear la recepción. | Desarrollada y probada técnicamente; validación con usuario y profesor pendiente. |
| HU-07 | Revisar enfermedad y receta médica, médico, cédula, fechas, vigencia, autorización de convivencia y PDF de evidencia. | Desarrollada y probada técnicamente; validación con usuario y profesor pendiente. |
| HU-08 | Registrar un medicamento por recepción, dosis y unidad, horario, cantidad y presentación, dosificador y restricciones alimenticias. | Desarrollada y probada técnicamente; validación con usuario y profesor pendiente. |
| HU-09 | Consultar historial de intentos aceptados y rechazados, persona portadora, hora y motivos. | Desarrollada y probada técnicamente; validación con usuario y profesor pendiente. |
| HU-10 | Administrar cuentas del personal y permisos. El operador trabaja con fichas, recepciones, recetas y evidencias; sólo el administrador gestiona usuarios, fotos e identificaciones. | Desarrollada y probada técnicamente. Registro público cerrado. |

La persistencia de MySQL se trasladó a un volumen con nombre el 26 de octubre. La migración conservó los conteos de cuentas, menores, recepciones y catálogos. El respaldo previo permanece fuera del repositorio, en `tmp/`.

## Calendario hipotético

| Periodo | Fechas 2026 | Entrega prevista | Estado |
| --- | --- | --- | --- |
| Sprint 1 | 10–15 oct | HU-01 a HU-04: ficha, localización, portador y reglas de admisión. | Código disponible; presentación académica no confirmada. |
| Sprint 2 | 19–23 oct | HU-05 a HU-09: lesión, pendientes, salud, medicamento e historial. | Código y pruebas disponibles; falta validación funcional. |
| Preparación de Sprint 3 | 26 oct | HU-10, cierre del registro público y persistencia explícita de MySQL. | Implementado y verificado. |
| Sprint 3 | 26–30 oct | Grupos, salas, responsables y asignación de menores; precisar cupos, rangos y cambios autorizados. | Propuesto; criterios exactos pendientes de confirmación. |
| Sprint 4 | 2–6 nov | Jornada del menor: actividades, incidentes, administración de medicamentos y avisos de materiales. | Propuesto a partir del segundo audio. |
| Sprint 5 | 9–13 nov | Alimentación, dietas y enfermería, incluidos peso y talla. | Propuesto a partir del segundo audio. |
| Sprint 6 | 16–20 nov | Entrega del menor a persona autorizada, avisos del día y devolución de medicamentos. | Propuesto a partir del segundo audio. |
| Sprint 7 | 23–27 nov | Bajas, reingresos, reservas, lista de espera y control básico de cuotas. | Propuesto a partir del segundo audio. |
| Cierre | 30 nov–7 dic | Integración, revisión de permisos, pruebas, respaldo y presentación. | Fecha final exacta por definir. |

## Confirmaciones necesarias antes de programar reglas nuevas

- Los rangos exactos de edad de cada grupo, cupos por sala y reglas de cambio entre grupos.
- Las funciones y permisos del responsable de grupo.
- Los detalles de pagos, bajas, reingresos y reservas que el segundo audio no permite transcribir con seguridad.
- Cualquier cambio del límite de cuatro años o de las personas autorizadas para recoger al menor. Mientras tanto se conservan las reglas de recepción confirmadas previamente.

La salida y el proceso ordinario de retrasos siguen documentados para una etapa posterior. El orden confirmado es aviso → justificación → reporte → DIF, con tres oportunidades por menor y año calendario.
