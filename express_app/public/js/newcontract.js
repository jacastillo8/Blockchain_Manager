'use strict';

const form = document.getElementById('contract');
const report = document.getElementById('report');
const fileInput = form.elements.files;
const { bid, channel } = form.dataset;

api(apiUrl(bid, 'channel')).then(channels => {
    form.elements.channel.append(...channels.map(c =>
        el('option', { value: c.name, selected: c.name === channel }, c.name)));
}).catch(err => toast(`Could not load channels: ${err.message}`, 'error'));

async function check() {
    const files = [...fileInput.files];
    if (files.length > 2) throw new Error('Select at most two files: the contract and its package.json.');
    const sources = await Promise.all(files.map(async f => ({ name: f.name, source: await f.text() })));
    return api(apiUrl(bid, 'contracts', 'check'), { method: 'POST', json: { files: sources } });
}

const list = items => el('ul', {}, items.map(item => el('li', {}, item)));

function showReport({ methods, errors, warnings }) {
    report.replaceChildren(...[
        errors.length > 0 && el('div', { class: 'notice error' }, el('strong', {}, 'This contract cannot be deployed'), list(errors)),
        warnings.length > 0 && el('div', { class: 'notice' }, el('strong', {}, 'Check before deploying'), list(warnings)),
        methods.length > 0 && el('div', { class: 'notice plain' }, el('strong', {}, `Functions found (${methods.length})`), list(methods))
    ].filter(Boolean));
}

let selection = 0;
fileInput.addEventListener('change', async () => {
    const current = ++selection;
    report.replaceChildren();
    if (fileInput.files.length === 0) return;
    try {
        const result = await check();
        if (current === selection) showReport(result); // ignore answers for a previous selection
    } catch (err) {
        report.replaceChildren(el('div', { class: 'notice error' }, err.message));
    }
});

onSubmit(form, 'Deploying…', async () => {
    // Checked again: the files may have changed on disk since they were selected
    const result = await check();
    showReport(result);
    if (result.errors.length > 0) throw new Error('Fix the problems above, then select the files again.');

    const { name, version, channel: target } = Object.fromEntries(new FormData(form));
    const found = result.methods.length ? `Functions found: ${result.methods.join(', ')}.` : 'No functions were found in it.';
    const confirmed = await confirmDialog({
        title: `Deploy "${name}" ${version}?`,
        text: [`It will be installed on channel ${target}. ${found}`, ...result.warnings.map(w => `Warning: ${w}.`)].join(' '),
        confirm: 'Deploy contract',
        style: 'primary'
    });
    if (!confirmed) return;
    const { cid } = await api(apiUrl(bid, 'contracts'), { method: 'POST', body: new FormData(form) });
    window.location.href = cid ? pageUrl('/contract', { bid, cid }) : pageUrl('/blockchain', { bid, tab: 'contracts' });
});
