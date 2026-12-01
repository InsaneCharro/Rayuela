// Lector de credenciales desde cualquier pantalla. Un lector USB "escribe" el código (GDR-000017) y pulsa Enter
// en milisegundos; esa ráfaga, fuera de un campo de texto, abre al menor (recepción, entrega o ficha según el
// momento del día). Una persona tecleando es más lenta, así que no se confunde con el lector.
(() => {
    const PATTERN = /^GDR-?\d{1,9}$/i;
    const MAX_GAP_MS = 80;
    let buffer = '';
    let last = 0;

    document.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const target = event.target;
        if (target instanceof Element && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
        const now = performance.now();
        if (now - last > MAX_GAP_MS) buffer = '';
        last = now;
        if (event.key === 'Enter') {
            if (PATTERN.test(buffer)) {
                event.preventDefault();
                window.location.assign(`/guarderia/credencial?codigo=${encodeURIComponent(buffer)}`);
            }
            buffer = '';
            return;
        }
        if (event.key.length === 1) buffer = (buffer + event.key).slice(-20);
    });
})();
