'use strict';

const passwordForm = document.getElementById('password-form');
const tokenForm = document.getElementById('token-form'); // absent until the first password change

onSubmit(passwordForm, 'Changing…', async () => {
    const values = Object.fromEntries(new FormData(passwordForm));
    if (values.password !== document.getElementById('repeat').value) throw new Error('The new passwords do not match.');
    await api('/auth/password', { method: 'POST', json: values });
    if (passwordForm.dataset.first === 'true') {
        window.location.href = '/';
        return;
    }
    passwordForm.reset();
    toast('Password changed');
});

const tokens = document.getElementById('tokens');
const newToken = document.getElementById('new-token');

async function removeToken(token) {
    const confirmed = await confirmDialog({
        title: `Remove token "${token.name}"?`, text: 'Programs that use it will stop working.', confirm: 'Remove token'
    });
    if (!confirmed) return;
    try {
        await api(`/auth/tokens/${encodeURIComponent(token.id)}`, { method: 'DELETE' });
        loadTokens();
    } catch (err) {
        toast(err.message, 'error');
    }
}

const loadTokens = () => renderInto(tokens, async () => tableView(await api('/auth/tokens'), [
    { label: 'Name', value: t => t.name },
    { label: 'Created', value: t => new Date(t.createdAt).toLocaleDateString() },
    { label: 'Remove', value: t => el('button', { class: 'btn danger', 'aria-label': `Remove token ${t.name}`, onclick: () => removeToken(t) }, 'Remove') }
], { empty: 'No tokens yet.' }));

if (tokenForm) {
    onSubmit(tokenForm, 'Creating…', async () => {
        const name = document.getElementById('token-name').value;
        const { token } = await api('/auth/tokens', { method: 'POST', json: { name } });
        newToken.replaceChildren(el('div', { class: 'notice' },
            el('strong', {}, 'Copy this token now. It is not shown again.'),
            el('pre', {}, token),
            el('button', { class: 'btn', onclick: () => copyText(token) }, 'Copy')));
        tokenForm.reset();
        loadTokens();
    });
    loadTokens();
}
