// Pestañas de la ficha del menor: abre la pestaña que contiene el ancla de la dirección (#dieta-heading,
// #historial-heading…) y recuerda la pestaña elegida en la dirección para que una recarga vuelva a ella.
(() => {
    const buttons = [...document.querySelectorAll('.ficha-tabs [data-bs-toggle="tab"]')];
    if (!buttons.length || !window.bootstrap) return;

    const buttonFor = (pane) => buttons.find((button) => button.dataset.bsTarget === `#${pane.id}`);

    const openFromHash = () => {
        const id = decodeURIComponent(window.location.hash.slice(1));
        if (!id) return;
        const target = document.getElementById(id);
        const pane = target?.closest('.tab-pane');
        const button = pane && buttonFor(pane);
        if (!button) return;
        window.bootstrap.Tab.getOrCreateInstance(button).show();
        if (target !== pane) window.requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    };

    for (const button of buttons) {
        button.addEventListener('shown.bs.tab', () => {
            window.history.replaceState(null, '', button.dataset.bsTarget);
        });
    }

    // Los enlaces internos (#continuidad-heading, #tab-familia…) cambian de pestaña sin recargar.
    document.addEventListener('click', (event) => {
        const link = event.target.closest('a[href^="#"]');
        if (!link || link.closest('.ficha-tabs')) return;
        const id = decodeURIComponent(link.getAttribute('href').slice(1));
        const target = id && document.getElementById(id);
        if (!target?.closest('.tab-pane')) return;
        event.preventDefault();
        window.history.replaceState(null, '', `#${id}`);
        openFromHash();
    });

    window.addEventListener('hashchange', openFromHash);
    openFromHash();
})();
