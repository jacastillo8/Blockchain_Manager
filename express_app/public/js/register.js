'use strict';

const form = document.getElementById('register');

onSubmit(form, 'Registering…', async () => {
    await api('/auth/register', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
    window.location.href = '/login';
});
