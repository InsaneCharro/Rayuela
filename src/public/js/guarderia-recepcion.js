const receptionForm = document.querySelector('form[data-fecha-operativa]');

if (receptionForm) {
    const carrierOptions = [...receptionForm.querySelectorAll('input[name="portador_opcion"]')];
    const manualCarrier = document.getElementById('portador-manual');
    const manualFields = [...manualCarrier.querySelectorAll('input, select')];
    const requiredCarrierFields = [document.getElementById('portador_nombre'), document.getElementById('portador_relacion')];

    function syncCarrier() {
        const other = carrierOptions.find((option) => option.checked)?.value === 'otro';
        manualCarrier.hidden = !other;
        manualFields.forEach((field) => { field.disabled = !other; });
        requiredCarrierFields.forEach((field) => { field.required = other; });
    }
    carrierOptions.forEach((option) => option.addEventListener('change', syncCarrier));
    syncCarrier();

    const injury = document.getElementById('lesion');
    const injuryDetails = document.getElementById('lesion-detalle');
    const injuryFields = [...injuryDetails.querySelectorAll('textarea, input')];

    function syncInjury() {
        injuryDetails.hidden = !injury.checked;
        injuryFields.forEach((field) => {
            field.disabled = !injury.checked;
            if (field.tagName === 'TEXTAREA') field.required = injury.checked;
        });
    }
    injury.addEventListener('change', syncInjury);
    syncInjury();

    const illness = document.getElementById('enfermo');
    const healthDetails = document.getElementById('salud-detalle');
    illness.addEventListener('change', () => {
        if (illness.checked) healthDetails.open = true;
    });

    const lateSwitch = document.getElementById('permitir_tarde_prueba');
    if (lateSwitch) {
        const reasonWrap = document.getElementById('motivo-atraso-wrap');
        const reason = document.getElementById('motivo_atraso');
        const syncLateReason = () => {
            reasonWrap.hidden = !lateSwitch.checked;
            reason.disabled = !lateSwitch.checked;
            reason.required = lateSwitch.checked;
        };
        lateSwitch.addEventListener('change', syncLateReason);
        syncLateReason();
    }

    const reuseButton = document.getElementById('reutilizar-receta');
    if (reuseButton) {
        reuseButton.addEventListener('click', () => {
            const prescription = JSON.parse(reuseButton.dataset.receta);
            const operationDate = document.getElementById('fecha_simulada')?.value || receptionForm.dataset.fechaOperativa;
            const setValue = (key, value) => {
                document.getElementById(key).value = value || '';
            };
            for (const key of ['medico_nombre', 'medico_cedula', 'fecha_revision', 'receta_vigente_hasta', 'tratamiento']) {
                setValue(key, prescription[key]);
            }

            const medicineActive = prescription.medicamento_nombre
                && prescription.medicamento_inicio <= operationDate
                && prescription.medicamento_fin >= operationDate;
            for (const key of ['medicamento_nombre', 'medicamento_via', 'medicamento_dosis_cantidad', 'medicamento_dosis_unidad', 'medicamento_cantidad_numero', 'medicamento_presentacion', 'medicamento_inicio', 'medicamento_fin']) {
                setValue(key, medicineActive ? prescription[key] : '');
            }
            const times = medicineActive
                ? String(prescription.medicamento_horario || '').match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/g) || []
                : [];
            for (let index = 1; index <= 3; index += 1) {
                const [hour = '', minute = ''] = (times[index - 1] || '').split(':');
                setValue(`medicamento_hora_${index}_hh`, hour);
                setValue(`medicamento_hora_${index}_mm`, minute);
            }
            if (medicineActive && !prescription.medicamento_dosis_cantidad && prescription.medicamento_dosis) {
                const legacy = String(prescription.medicamento_dosis).match(/^(\d+(?:[.,]\d+)?)\s*(ML|GOTAS|PASTILLA|CÁPSULA|SOBRE|MG|APLICACIÓN)$/i);
                if (legacy) {
                    setValue('medicamento_dosis_cantidad', legacy[1].replace(',', '.'));
                    setValue('medicamento_dosis_unidad', legacy[2].toLocaleUpperCase('es-MX'));
                }
            }
            if (medicineActive && !prescription.medicamento_cantidad_numero && prescription.medicamento_cantidad) {
                const legacy = String(prescription.medicamento_cantidad).match(/^(\d+(?:[.,]\d+)?)\s+(.+)$/i);
                const presentation = legacy?.[2].toLocaleUpperCase('es-MX');
                const select = document.getElementById('medicamento_presentacion');
                if (legacy && [...select.options].some((option) => option.value === presentation)) {
                    setValue('medicamento_cantidad_numero', legacy[1].replace(',', '.'));
                    setValue('medicamento_presentacion', presentation);
                }
            }
            document.getElementById('medicamento-detalle').open = Boolean(medicineActive);

            const dietActive = prescription.restriccion_alimenticia
                && prescription.restriccion_inicio <= operationDate
                && prescription.restriccion_fin >= operationDate;
            for (const key of ['restriccion_alimenticia', 'restriccion_inicio', 'restriccion_fin']) {
                setValue(key, dietActive ? prescription[key] : '');
            }
            document.getElementById('dieta-detalle').open = Boolean(dietActive);

            document.getElementById('receta_presentada').checked = false;
            document.getElementById('autoriza_convivencia').checked = false;
            document.getElementById('medicamento_entregado').checked = false;
            document.getElementById('dosificador_entregado').checked = false;
            healthDetails.open = true;
            document.getElementById('receta-copiada').textContent = 'Datos copiados. Verifica la receta, autorización y materiales entregados hoy.';
        });
    }

    // Precarga: marca de un clic las pertenencias de la última semana; el personal verifica que las traiga.
    const usualBelongings = document.getElementById('pertenencias-de-siempre');
    if (usualBelongings) {
        usualBelongings.addEventListener('click', () => {
            const items = usualBelongings.dataset.articulos.split(',').filter(Boolean);
            receptionForm.querySelectorAll('input[name="pertenencias"]').forEach((box) => {
                if (items.includes(box.value)) box.checked = true;
            });
            const other = document.getElementById('pertenencias_otro');
            if (other && !other.value && usualBelongings.dataset.otro) other.value = usualBelongings.dataset.otro;
            document.getElementById('pertenencias-de-siempre-aviso').textContent = 'Marcadas. Verifica que las traiga limpias antes de registrar.';
        });
    }
}
