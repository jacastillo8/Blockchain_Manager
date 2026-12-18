'use strict';

const form = document.getElementById('user');
const { bid } = form.dataset;

onSubmit(form, 'Creating…', async () => {
    const user = Object.fromEntries(new FormData(form));
    await api(apiUrl(bid, 'users'), { method: 'POST', json: user });
    window.location.href = pageUrl('/users', { bid, oname: user.org });
});
