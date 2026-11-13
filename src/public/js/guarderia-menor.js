const birthInput = document.getElementById('fecha_nacimiento');
const ageMessage = document.getElementById('edad-calculada');

if (birthInput && ageMessage) {
    const today = birthInput.dataset.fechaActual;
    const dayMs = 24 * 60 * 60 * 1000;

    function updateAge() {
        const birth = birthInput.value;
        if (!birth) {
            ageMessage.textContent = 'Comprueba el día, mes y año. La edad se mostrará aquí.';
            ageMessage.className = 'form-text';
            return;
        }

        const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${birth}T00:00:00Z`)) / dayMs);
        if (!Number.isFinite(days) || days < 0) {
            ageMessage.textContent = 'Selecciona una fecha de nacimiento válida que no sea futura.';
            ageMessage.className = 'form-text text-danger fw-semibold';
        } else if (days < 30) {
            ageMessage.textContent = `Edad calculada: ${days} días. Puedes guardar la ficha, pero no se admitirá al menor antes de cumplir 30 días.`;
            ageMessage.className = 'form-text text-danger fw-semibold';
        } else {
            ageMessage.textContent = `Edad calculada: ${days} días. Comprueba especialmente el año antes de guardar.`;
            ageMessage.className = 'form-text';
        }
    }

    birthInput.addEventListener('input', updateAge);
    birthInput.addEventListener('change', updateAge);
    updateAge();
}

// Los datos de una persona se vuelven obligatorios al escribir su nombre o teléfono. La relación sola no
// cuenta: un registro anterior conserva su relación aunque sus campos de nombre estén vacíos.
for (const card of document.querySelectorAll('.authorized-person-card')) {
    const fields = [...card.querySelectorAll('[data-person-value]')];
    const relation = card.querySelector('[id$="_relacion"]');
    const textFields = fields.filter((field) => field !== relation);
    const required = [
        card.querySelector('[id$="_nombre"]'),
        card.querySelector('[id$="_apellido_paterno"]'),
        card.querySelector('[id$="_telefono"]'),
        relation
    ].filter(Boolean);
    function updateRequired() {
        const entered = textFields.some((field) => field.value.trim());
        for (const field of required) field.required = entered;
    }
    for (const field of fields) {
        field.addEventListener('input', updateRequired);
        field.addEventListener('change', updateRequired);
    }
    updateRequired();
}

const addressSection = document.getElementById('domicilio-menor');
if (addressSection) {
    const codeInput = document.getElementById('codigo_postal');
    const colonyInput = document.getElementById('colonia');
    const municipalityInput = document.getElementById('municipio');
    const stateInput = document.getElementById('estado');
    const streetInput = document.getElementById('calle');
    const streetSuggestions = document.getElementById('calles-sugeridas');
    const streetStatus = document.getElementById('calle-estado');
    const suggestions = document.getElementById('colonias-cp');
    const status = document.getElementById('codigo-postal-estado');
    const addressFields = [...addressSection.querySelectorAll('input')];
    const requiredFields = ['calle', 'numero_exterior', 'codigo_postal', 'colonia', 'municipio', 'estado']
        .map((id) => document.getElementById(id));
    const baseRequired = addressSection.dataset.obligatorio === 'true';
    let postalOptions = [];
    let currentRequest = null;
    let streetRequest = null;
    let streetTimer = null;
    let streetContext = '';

    function scheduleStreetLookup() {
        clearTimeout(streetTimer);
        streetRequest?.abort();
        streetSuggestions.replaceChildren();
        const state = stateInput.value.trim();
        const municipality = municipalityInput.value.trim();
        const query = streetInput.value.trim();
        streetContext = `${state}|${municipality}|${query}`;
        if (!state || !municipality) {
            streetStatus.textContent = 'Completa estado y municipio para consultar calles. Puedes escribirla manualmente.';
            return;
        }
        if (query.length < 2) {
            streetStatus.textContent = 'Escribe al menos 2 letras para ver sugerencias; también puedes escribir la calle manualmente.';
            return;
        }
        streetStatus.textContent = 'Buscando calles del municipio…';
        streetTimer = setTimeout(async () => {
            const controller = new AbortController();
            streetRequest = controller;
            try {
                const params = new URLSearchParams({ estado: state, municipio: municipality, q: query });
                const response = await fetch(`/guarderia/calles?${params}`, { signal: controller.signal });
                if (!response.ok) throw new Error('Consulta no disponible');
                const result = await response.json();
                if (controller.signal.aborted || streetContext !== `${state}|${municipality}|${query}`) return;
                for (const name of result.opciones) {
                    const option = document.createElement('option');
                    option.value = name;
                    streetSuggestions.append(option);
                }
                streetStatus.textContent = result.opciones.length
                    ? `${result.opciones.length} sugerencias disponibles. Elige una o escribe la calle manualmente.`
                    : 'No hubo coincidencias; escribe la calle manualmente.';
            } catch (error) {
                if (error.name !== 'AbortError' && streetContext === `${state}|${municipality}|${query}`) {
                    streetStatus.textContent = 'No hay sugerencias disponibles por ahora; escribe la calle manualmente.';
                }
            } finally {
                if (streetRequest === controller) streetRequest = null;
            }
        }, 300);
    }

    function updateAddressRequired() {
        const entered = addressFields.some((field) => field.value.trim());
        for (const field of requiredFields) field.required = baseRequired || entered;
    }

    function commonValue(key) {
        const values = [...new Set(postalOptions.map((option) => option[key]))];
        return values.length === 1 ? values[0] : '';
    }

    function matchColony() {
        const name = colonyInput.value.trim().toLocaleUpperCase('es-MX');
        const matching = postalOptions.filter((option) => option.colonia === name);
        if (matching.length === 1) {
            municipalityInput.value = matching[0].municipio;
            stateInput.value = matching[0].estado;
        }
        updateAddressRequired();
        scheduleStreetLookup();
    }

    async function lookupPostalCode({ changed = false } = {}) {
        currentRequest?.abort();
        postalOptions = [];
        suggestions.replaceChildren();
        const code = codeInput.value;
        if (changed) {
            colonyInput.value = '';
            municipalityInput.value = '';
            stateInput.value = '';
            scheduleStreetLookup();
        }
        if (!/^\d{5}$/.test(code)) {
            status.textContent = 'Al completar 5 dígitos se consultarán las colonias disponibles.';
            updateAddressRequired();
            return;
        }

        const controller = new AbortController();
        currentRequest = controller;
        status.textContent = 'Consultando código postal…';
        try {
            const response = await fetch(`/guarderia/codigos-postales/${code}`, { signal: controller.signal });
            if (!response.ok) throw new Error('Consulta no disponible');
            const result = await response.json();
            if (controller.signal.aborted || codeInput.value !== code) return;
            postalOptions = result.opciones;
            if (!postalOptions.length) {
                status.textContent = 'Código postal sin coincidencias. Completa colonia, municipio y estado manualmente.';
                return;
            }

            municipalityInput.value = commonValue('municipio') || municipalityInput.value;
            stateInput.value = commonValue('estado') || stateInput.value;
            for (const option of postalOptions) {
                const suggestion = document.createElement('option');
                suggestion.value = option.colonia;
                suggestion.label = `${option.municipio}, ${option.estado}`;
                suggestions.append(suggestion);
            }
            if (postalOptions.length === 1 && !colonyInput.value) {
                colonyInput.value = postalOptions[0].colonia;
            }
            status.textContent = postalOptions.length === 1
                ? 'Domicilio completado con el catálogo postal. Verifica los datos.'
                : `${postalOptions.length} colonias disponibles. Selecciona o escribe la colonia correcta.`;
            matchColony();
        } catch (error) {
            if (error.name !== 'AbortError') {
                status.textContent = 'No fue posible consultar el código postal. Completa el domicilio manualmente.';
            }
        } finally {
            if (currentRequest === controller) currentRequest = null;
            updateAddressRequired();
        }
    }

    codeInput.addEventListener('input', () => {
        codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 5);
        lookupPostalCode({ changed: true });
    });
    colonyInput.addEventListener('input', matchColony);
    colonyInput.addEventListener('change', matchColony);
    municipalityInput.addEventListener('input', scheduleStreetLookup);
    stateInput.addEventListener('input', scheduleStreetLookup);
    streetInput.addEventListener('input', scheduleStreetLookup);
    for (const field of addressFields) {
        field.addEventListener('input', updateAddressRequired);
    }
    updateAddressRequired();
    if (/^\d{5}$/.test(codeInput.value)) lookupPostalCode();
}
