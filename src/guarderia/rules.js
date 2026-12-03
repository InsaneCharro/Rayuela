import { upperText } from './text.js';
import { SLOT_KEYS, isTutorSlot } from './authorized-people.js';
import { cycleEndFor, fourthBirthday, isWithinAgeLimit } from './cycle.js';
import { sickLeaveReasons } from './sick-leave.js';
import { belongingsInput, belongingsReason } from './belongings.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'America/Mexico_City';
export const MEDICATION_UNITS = ['ML', 'GOTAS', 'PASTILLA', 'CÁPSULA', 'SOBRE', 'MG', 'APLICACIÓN'];
export const MEDICATION_ROUTES = ['ORAL', 'TÓPICA'];
export const MEDICATION_PRESENTATIONS = [
    'FRASCO', 'SUSPENSIÓN', 'PASTILLA', 'CÁPSULA', 'CAJA',
    'AMPOLLETA', 'SOBRE', 'TUBO', 'GOTERO', 'AEROSOL', 'BLÍSTER', 'JERINGA'
];
export const MEDICATION_HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
export const MEDICATION_MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

function doseAmount(value) {
    return typeof value === 'string' ? value.trim().replace(',', '.') : '';
}

function validDose(amount, unit) {
    return /^(?:\d{1,6})(?:\.\d{1,3})?$/.test(amount)
        && Number(amount) > 0 && Number(amount) <= 999999 && MEDICATION_UNITS.includes(unit);
}

function validDeliveredAmount(amount, presentation) {
    return /^(?:\d{1,6})(?:\.\d{1,3})?$/.test(amount)
        && Number(amount) > 0 && Number(amount) <= 999999
        && MEDICATION_PRESENTATIONS.includes(presentation);
}

function parseDate(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const [year, month, day] = date.split('-').map(Number);
    const result = new Date(Date.UTC(year, month - 1, day));
    return result.getUTCFullYear() === year
        && result.getUTCMonth() === month - 1
        && result.getUTCDate() === day ? result : null;
}

export function localOperationTime(instant = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: TIME_ZONE,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(instant).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return {
        date: `${parts.year}-${parts.month}-${parts.day}`,
        time: `${parts.hour}:${parts.minute}:${parts.second}`
    };
}

export function ageInDays(birthDate, operationDate) {
    const birth = parseDate(birthDate);
    const operation = parseDate(operationDate);
    if (!birth || !operation) return null;
    return Math.floor((operation.getTime() - birth.getTime()) / DAY_MS);
}

// Edad legible para el personal: "2 años 5 meses", "3 meses" o "20 días" antes del primer mes.
export function ageLabel(birthDate, operationDate) {
    const birth = parseDate(birthDate);
    const operation = parseDate(operationDate);
    if (!birth || !operation || operation < birth) return '';
    let months = (operation.getUTCFullYear() - birth.getUTCFullYear()) * 12
        + operation.getUTCMonth() - birth.getUTCMonth();
    if (operation.getUTCDate() < birth.getUTCDate()) months -= 1;
    if (months < 1) {
        const days = ageInDays(birthDate, operationDate);
        return `${days} ${days === 1 ? 'día' : 'días'}`;
    }
    const years = Math.floor(months / 12);
    const rest = months % 12;
    const parts = [];
    if (years) parts.push(`${years} ${years === 1 ? 'año' : 'años'}`);
    if (rest) parts.push(`${rest} ${rest === 1 ? 'mes' : 'meses'}`);
    return parts.join(' ');
}

// Regla de una inscripción nueva o un reingreso. La recepción usa `isWithinAgeLimit` (permanencia, HU 33).
export function isBeforeFourthBirthday(birthDate, operationDate) {
    const birth = parseDate(birthDate);
    const operation = parseDate(operationDate);
    if (!birth || !operation) return false;
    const fourthBirthday = new Date(Date.UTC(
        birth.getUTCFullYear() + 4,
        birth.getUTCMonth(),
        birth.getUTCDate()
    ));
    return operation < fourthBirthday;
}

export function receptionForm(body = {}) {
    const value = (key, max = 255) => upperText(body[key], max);
    const selected = body.pendientes_entregados === undefined ? []
        : Array.isArray(body.pendientes_entregados) ? body.pendientes_entregados
            : [body.pendientes_entregados];
    const medicationTimeParts = [1, 2, 3].map((index) => ({
        hour: value(`medicamento_hora_${index}_hh`, 2),
        minute: value(`medicamento_hora_${index}_mm`, 2)
    }));
    const medicationTimes = medicationTimeParts.map(({ hour, minute }) =>
        hour || minute ? `${hour}:${minute}` : '');
    return {
        pendientes_entregados: selected,
        portador_opcion: value('portador_opcion', 20).toLowerCase(),
        portador_nombre: value('portador_nombre', 160),
        portador_relacion: value('portador_relacion', 100),
        gafete_invitado: value('gafete_invitado', 40),
        lesion: body.lesion === 'on',
        lesion_descripcion: value('lesion_descripcion', 2000),
        lesion_origen: value('lesion_origen', 2000),
        enfermo: body.enfermo === 'on',
        receta_presentada: body.receta_presentada === 'on',
        medico_nombre: value('medico_nombre', 160),
        medico_cedula: value('medico_cedula', 80),
        fecha_revision: value('fecha_revision', 10),
        receta_vigente_hasta: value('receta_vigente_hasta', 10),
        autoriza_convivencia: body.autoriza_convivencia === 'on',
        tratamiento: value('tratamiento', 2000),
        medicamento_nombre: value('medicamento_nombre', 160),
        medicamento_via: value('medicamento_via', 20),
        medicamento_dosis_cantidad: doseAmount(body.medicamento_dosis_cantidad),
        medicamento_dosis_unidad: value('medicamento_dosis_unidad', 20),
        medicamento_hora_partes: medicationTimeParts,
        medicamento_horarios: medicationTimes,
        medicamento_horario: medicationTimes.filter(Boolean).join(', '),
        medicamento_cantidad_numero: doseAmount(body.medicamento_cantidad_numero),
        medicamento_presentacion: value('medicamento_presentacion', 30),
        medicamento_inicio: value('medicamento_inicio', 10),
        medicamento_fin: value('medicamento_fin', 10),
        medicamento_entregado: body.medicamento_entregado === 'on',
        dosificador_entregado: body.dosificador_entregado === 'on',
        restriccion_alimenticia: value('restriccion_alimenticia', 1000),
        restriccion_inicio: value('restriccion_inicio', 10),
        restriccion_fin: value('restriccion_fin', 10),
        permitir_tarde_prueba: body.permitir_tarde_prueba === 'on',
        motivo_atraso: value('motivo_atraso', 500),
        // Pertenencias de la semana y, en la simulación, si la familia trae el justificante del reposo.
        pertenencias: belongingsInput(body),
        justificante_presentado: body.justificante_presentado === 'on'
    };
}

export function resolvePendingItems(form, pendingItems) {
    const existing = new Map(pendingItems.map((item) => [String(item.id), item]));
    const selected = new Set();
    for (const id of form.pendientes_entregados || []) {
        if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id) || !existing.has(id)) {
            return { error: 'La lista de materiales cambió. Recarga la recepción y vuelve a verificarlos.' };
        }
        selected.add(id);
    }
    return {
        error: null,
        deliveredIds: [...selected],
        blockingItems: pendingItems
            .filter((item) => item.bloqueante && !selected.has(String(item.id)))
            .map((item) => item.descripcion)
    };
}

// `authorized` son las personas vigentes de la ficha (tutores y ayudantes). El nombre y la relación se
// toman de la ficha, nunca de los datos enviados en el formulario.
export function resolveReceptionCarrier(form, authorized = []) {
    if (form.portador_opcion === 'otro') return { form, error: null };
    if (!SLOT_KEYS.includes(form.portador_opcion)) {
        return { form, error: 'Selecciona quién lleva al menor.' };
    }
    const person = authorized.find((item) => item.lugar === form.portador_opcion);
    const name = upperText(person?.nombre_completo, 160);
    if (!name) {
        return { form, error: 'La persona seleccionada ya no está registrada en la ficha del menor.' };
    }
    return {
        form: {
            ...form,
            portador_nombre: name,
            portador_relacion: upperText(person.relacion || (isTutorSlot(person.lugar) ? 'TUTOR' : 'AYUDANTE'), 100),
            gafete_invitado: ''
        },
        error: null
    };
}

export function validateReceptionForm(form) {
    if (!form.portador_nombre || !form.portador_relacion) {
        return 'Indica el nombre y la relación de quien lleva al menor.';
    }
    if (form.gafete_invitado && !['INV-1', 'INV-2', 'INV-3'].includes(form.gafete_invitado)) {
        return 'Selecciona uno de los tres gafetes de invitado del menor.';
    }
    if (form.lesion && (!form.lesion_descripcion || !form.lesion_origen)) {
        return 'Describe la lesión y la explicación de quien lo lleva.';
    }
    if ((form.medicamento_dosis_cantidad || form.medicamento_dosis_unidad)
        && !validDose(form.medicamento_dosis_cantidad, form.medicamento_dosis_unidad)) {
        return 'Indica una dosis numérica positiva y una unidad de la lista.';
    }
    if (form.medicamento_horarios?.some((time) => time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
        || new Set(form.medicamento_horarios?.filter(Boolean) || []).size
            !== (form.medicamento_horarios?.filter(Boolean).length || 0)) {
        return 'Selecciona horarios de administración válidos y sin repetir.';
    }
    if ((form.medicamento_cantidad_numero || form.medicamento_presentacion)
        && !validDeliveredAmount(form.medicamento_cantidad_numero, form.medicamento_presentacion)) {
        return 'Indica una cantidad entregada positiva y una presentación de la lista.';
    }
    if (form.permitir_tarde_prueba && !form.motivo_atraso) {
        return 'Indica el motivo del atraso para activar la entrada de prueba.';
    }
    return null;
}

// Motivo de rechazo de un menor dado de baja o egresado (Sprint 7, HU 29 y HU 33).
export function withdrawalReason(withdrawal) {
    if (!withdrawal) return null;
    if (withdrawal.programada) return `El menor tiene una baja programada que tuvo efecto el ${withdrawal.fecha_baja}; ya no puede recibirse. Administración debe registrar la baja con el acuse.`;
    return withdrawal.tipo === 'egreso_edad'
        ? `El menor egresó por edad el ${withdrawal.fecha_baja}; ya no puede recibirse.`
        : `El menor está dado de baja desde el ${withdrawal.fecha_baja}. Administración debe reinscribirlo antes de recibirlo.`;
}

// `sickLeave`: { leave, certificate, meeting } del reposo por enfermedad; `belongings`: { required, missing }
// de las pertenencias de la semana (sólo se piden en la primera recepción de la semana).
export function evaluateReception({ birthDate, operationDate, operationTime, blockingItems = [], acceptedToday = false, form, allowLateForTesting = false, withdrawal = null, sickLeave = null, belongings = null }) {
    const reasons = [];
    const withdrawn = withdrawalReason(withdrawal);
    if (withdrawn) reasons.push(withdrawn);
    const days = ageInDays(birthDate, operationDate);
    if (days === null || days < 30) reasons.push('El menor aún no cumple 30 días de nacido.');
    // HU 33: quien cumple cuatro años dentro del ciclo se recibe hasta el 31 de julio; después egresa.
    if (days !== null && !isWithinAgeLimit(birthDate, operationDate)) {
        const birthday = fourthBirthday(birthDate);
        reasons.push(`El menor cumplió cuatro años el ${birthday} y su ciclo cerró el ${cycleEndFor(birthday)}: corresponde su egreso por edad.`);
    }
    if (operationTime < '08:00:00' || (operationTime > '09:00:00' && !allowLateForTesting)) {
        reasons.push('La recepción solo se permite de 08:00 a 09:00.');
    }
    if (operationTime > '09:00:00' && allowLateForTesting && !form.motivo_atraso) {
        reasons.push('Indica el motivo del atraso para la entrada de prueba.');
    }
    if (acceptedToday) reasons.push('El menor ya tiene una recepción aceptada hoy.');
    if (blockingItems.length > 0) {
        reasons.push(`Faltan materiales necesarios: ${blockingItems.join(', ')}.`);
    }
    reasons.push(...sickLeaveReasons(sickLeave || {}));
    const belongingsMissing = belongings?.required ? belongingsReason(belongings.missing) : null;
    if (belongingsMissing) reasons.push(belongingsMissing);

    const hasMedication = Boolean(form.medicamento_nombre || form.medicamento_dosis_cantidad
        || form.medicamento_dosis_unidad
        || form.medicamento_horario || form.medicamento_cantidad_numero
        || form.medicamento_presentacion
        || form.medicamento_inicio || form.medicamento_fin
        || form.medicamento_entregado || form.dosificador_entregado);
    const hasDietRestriction = Boolean(form.restriccion_alimenticia
        || form.restriccion_inicio || form.restriccion_fin);
    const needsPrescription = form.enfermo || hasMedication || hasDietRestriction
        || Boolean(form.medico_nombre || form.medico_cedula || form.fecha_revision
            || form.receta_vigente_hasta || form.tratamiento);
    if (needsPrescription) {
        if (!form.receta_presentada) {
            reasons.push('No se presentó la receta médica.');
        }
        if (!form.medico_nombre || !form.medico_cedula || !parseDate(form.fecha_revision)
            || !parseDate(form.receta_vigente_hasta) || !form.tratamiento) {
            reasons.push('Falta una receta médica completa con médico, cédula, fecha de revisión, vigencia y tratamiento.');
        } else if (form.fecha_revision > operationDate || form.receta_vigente_hasta < operationDate) {
            reasons.push('La receta médica no está vigente para esta fecha.');
        }
        if (form.enfermo && !form.autoriza_convivencia) {
            reasons.push('La receta no autoriza expresamente la convivencia con el grupo general.');
        }
    }
    if (hasMedication) {
        if (!form.medicamento_nombre || !MEDICATION_ROUTES.includes(form.medicamento_via)
            || !validDose(form.medicamento_dosis_cantidad, form.medicamento_dosis_unidad)
            || !form.medicamento_horario
            || !validDeliveredAmount(form.medicamento_cantidad_numero, form.medicamento_presentacion)
            || !parseDate(form.medicamento_inicio) || !parseDate(form.medicamento_fin)
            || form.medicamento_inicio > form.medicamento_fin
            || form.medicamento_inicio > operationDate || form.medicamento_fin < operationDate) {
            reasons.push('Faltan dosis, horario, cantidad o fechas válidas del medicamento.');
        }
        if (!form.medicamento_entregado || !form.dosificador_entregado) {
            reasons.push('Se requiere entregar el medicamento y su dosificador.');
        }
    }
    if (hasDietRestriction && (!form.restriccion_alimenticia
        || !parseDate(form.restriccion_inicio) || !parseDate(form.restriccion_fin)
        || form.restriccion_inicio > form.restriccion_fin
        || form.restriccion_inicio > operationDate || form.restriccion_fin < operationDate)) {
        reasons.push('La restricción alimenticia necesita un periodo válido.');
    }
    return { accepted: reasons.length === 0, reasons };
}
