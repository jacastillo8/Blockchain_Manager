'use strict';

const form = document.getElementById('login');

// Only follow ?next= within this site
function destination() {
    const next = new URLSearchParams(window.location.search).get('next') || '/';
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.href : '/';
}

onSubmit(form, 'Logging in…', async () => {
    await api('/auth/login', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
    window.location.href = destination();
});
