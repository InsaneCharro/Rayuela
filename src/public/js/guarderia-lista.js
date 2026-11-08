// Búsqueda y filtro de la lista de recepción. Filtra en el navegador las fichas ya cargadas.
(() => {
    const searchInput = document.getElementById('buscar-menor');
    const statusSelect = document.getElementById('filtro-estado');
    const result = document.getElementById('resultado-busqueda');
    if (!searchInput || !statusSelect) return;

    const normalize = (value) => String(value || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es-MX').trim();
    const rows = [...document.querySelectorAll('[data-child-row]')].map((element) => ({
        element, text: normalize(element.dataset.search), status: element.dataset.estado
    }));

    const apply = () => {
        const terms = normalize(searchInput.value).split(/\s+/).filter(Boolean);
        const status = statusSelect.value;
        const visibleIds = new Set();
        for (const row of rows) {
            const visible = (!status || row.status === status)
                && terms.every((term) => row.text.includes(term));
            row.element.hidden = !visible;
            if (visible) visibleIds.add(row.text);
        }
        const filtering = terms.length || status;
        result.textContent = !filtering ? ''
            : visibleIds.size ? `${visibleIds.size} ${visibleIds.size === 1 ? 'menor coincide' : 'menores coinciden'}.`
                : 'Ningún menor coincide con la búsqueda.';
    };

    searchInput.addEventListener('input', apply);
    statusSelect.addEventListener('change', apply);
    // Enter en el buscador abre la recepción si sólo queda un menor por recibir.
    searchInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const visibleActions = [...document.querySelectorAll('[data-child-row]:not([hidden])')]
            .filter((element) => element.offsetParent !== null)
            .map((element) => element.querySelector('a.btn-primary'))
            .filter(Boolean);
        if (visibleActions.length === 1) window.location.assign(visibleActions[0].href);
    });
})();
