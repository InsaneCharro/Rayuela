document.addEventListener('input', (event) => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (!field.matches('input:not([type]), input[type="text"], textarea')) return;
    if (field.dataset.preserveCase !== undefined) return;
    const before = field.value;
    const after = before.toLocaleUpperCase('es-MX');
    if (before === after) return;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    field.value = after;
    if (start !== null && end !== null) {
        field.setSelectionRange(
            before.slice(0, start).toLocaleUpperCase('es-MX').length,
            before.slice(0, end).toLocaleUpperCase('es-MX').length
        );
    }
});
