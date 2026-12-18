'use strict';

const form = document.getElementById('contract');
const { bid, channel } = form.dataset;

api(apiUrl(bid, 'channel')).then(channels => {
    form.elements.channel.append(...channels.map(c =>
        el('option', { value: c.name, selected: c.name === channel }, c.name)));
}).catch(err => toast(`Could not load channels: ${err.message}`, 'error'));

onSubmit(form, 'Deploying…', async () => {
    if (form.elements.files.files.length > 2) throw new Error('Select at most two files: the contract and its package.json.');
    await api(apiUrl(bid, 'contracts'), { method: 'POST', body: new FormData(form) });
    window.location.href = pageUrl('/blockchain', { bid, tab: 'contracts' });
});
