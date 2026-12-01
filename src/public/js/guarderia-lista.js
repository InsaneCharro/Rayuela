// Búsqueda y filtro de la lista de recepción. Filtra en el navegador las fichas ya cargadas.
// Un número o una credencial (GDR-000017) buscan la ficha exacta; Enter abre al menor si sólo queda uno.
(() => {
    const searchInput = document.getElementById('buscar-menor');
    const statusSelect = document.getElementById('filtro-estado');
    const result = document.getElementById('resultado-busqueda');
    if (!searchInput || !statusSelect) return;

    const normalize = (value) => String(value || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es-MX').trim();
    const credential = /^gdr-?0*(\d+)$/;
    const rows = [...document.querySelectorAll('[data-child-row]')].map((element) => ({
        element, text: normalize(element.dataset.search), status: element.dataset.estado, id: element.dataset.ficha
    }));

    // Número de ficha que pide un término: "17" o "GDR-000017"; null si es texto.
    const fichaOf = (term) => {
        if (/^\d+$/.test(term)) return String(Number(term));
        const match = credential.exec(term);
        return match ? String(Number(match[1])) : null;
    };

    const apply = () => {
        const terms = normalize(searchInput.value).split(/\s+/).filter(Boolean);
        const status = statusSelect.value;
        const visibleIds = new Set();
        for (const row of rows) {
            const visible = (!status || row.status === status)
                && terms.every((term) => {
                    const ficha = fichaOf(term);
                    return ficha ? row.id === ficha : row.text.includes(term);
                });
            row.element.hidden = !visible;
            if (visible) visibleIds.add(row.id);
        }
        const filtering = terms.length || status;
        result.textContent = !filtering ? ''
            : visibleIds.size ? `${visibleIds.size} ${visibleIds.size === 1 ? 'menor coincide' : 'menores coinciden'}.`
                : 'Ningún menor coincide con la búsqueda.';
    };

    searchInput.addEventListener('input', apply);
    statusSelect.addEventListener('change', apply);
    // Enter abre al menor si sólo queda uno: su acción del día (recibir o entregar) o, si no hay, su ficha.
    // Una credencial que no está en la lista se resuelve en el servidor (dado de baja, sin grupo o inexistente).
    searchInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        const visible = [...document.querySelectorAll('[data-child-row]:not([hidden])')]
            .filter((element) => element.offsetParent !== null);
        if (visible.length === 1) {
            const link = visible[0].querySelector('a.btn-primary') || visible[0].querySelector('a[href^="/guarderia/menores/"]');
            if (link) window.location.assign(link.href);
            return;
        }
        const value = searchInput.value.trim();
        if (!visible.length && credential.test(normalize(value))) {
            window.location.assign(`/guarderia/credencial?codigo=${encodeURIComponent(value)}`);
        }
    });

    // En escritorio el buscador queda listo para el lector de credenciales.
    if (window.matchMedia('(min-width: 992px)').matches && !window.location.hash) {
        searchInput.focus({ preventScroll: true });
    }
})();
