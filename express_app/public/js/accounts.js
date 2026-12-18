'use strict';

const form = document.getElementById('add');
const created = document.getElementById('created');
const list = document.getElementById('list');
const field = id => document.getElementById(id);
let chains = [];

function showOrgs() {
    const chain = chains.find(c => c.id === field('bid').value);
    field('org').replaceChildren(...(chain ? chain.orgs : []).map(o => el('option', { value: o.name }, o.name)));
}

function downloadCsv(rows) {
    const quote = value => `"${String(value).replace(/"/g, '""')}"`;
    const lines = [['email', 'user_id', 'temporary_password'], ...rows.map(r => [r.username, r.chain.enrollmentID, r.password || ''])];
    const href = URL.createObjectURL(new Blob([lines.map(l => l.map(quote).join(',')).join('\r\n')], { type: 'text/csv' }));
    el('a', { href, download: 'student_accounts.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function showCreated(done, failed, pending) {
    created.replaceChildren(...[
        pending > 0 && el('div', { class: 'notice' }, `Adding students: ${pending} left. Keep this page open.`),
        failed.length > 0 && el('div', { class: 'notice error' }, el('strong', {}, 'Not added'),
            el('ul', {}, failed.map(f => el('li', {}, `${f.email}: ${f.error}`)))),
        done.length > 0 && el('div', { class: 'notice' },
            el('div', { class: 'toolbar' },
                el('strong', {}, 'Save these passwords now. They are not shown again.'),
                pending === 0 && el('button', { class: 'btn', onclick: () => downloadCsv(done) }, 'Download CSV')),
            tableView(done, [
                { label: 'Email', value: r => r.username },
                { label: 'User ID', value: r => r.chain.enrollmentID },
                { label: 'Temporary password', value: r => r.password ? el('span', { class: 'mono' }, r.password) : 'Unchanged' }
            ]))
    ].filter(Boolean));
}

onSubmit(form, 'Adding…', async () => {
    const emails = [...new Set(field('emails').value.split(/[\s,;]+/).filter(Boolean).map(e => e.toLowerCase()))];
    const target = { bid: field('bid').value, org: field('org').value, department: field('department').value };
    const done = [], failed = [];
    const warn = event => event.preventDefault(); // leaving now would lose the passwords
    window.addEventListener('beforeunload', warn);
    try {
        // One request each: enrolling takes a moment, and one failure must not affect the rest
        for (const [i, email] of emails.entries()) {
            showCreated(done, failed, emails.length - i);
            try {
                done.push(await api('/auth/accounts', { method: 'POST', json: { email, ...target } }));
            } catch (err) {
                failed.push({ email, error: err.message });
            }
        }
    } finally {
        window.removeEventListener('beforeunload', warn);
    }
    showCreated(done, failed, 0);
    field('emails').value = failed.map(f => f.email).join('\n');
    loadAccounts();
});

async function resetPassword(account) {
    const confirmed = await confirmDialog({
        title: 'Reset password?', text: `${account.username} will be signed out, and their access tokens will stop working.`, confirm: 'Reset password'
    });
    if (!confirmed) return;
    try {
        const { password } = await api(`/auth/accounts/${account.id}/reset-password`, { method: 'POST', json: {} });
        created.replaceChildren(el('div', { class: 'notice' },
            el('strong', {}, `New temporary password for ${account.username}. It is not shown again.`), el('pre', {}, password)));
        created.scrollIntoView({ block: 'center' });
        loadAccounts();
    } catch (err) {
        toast(err.message, 'error');
    }
}

async function removeAccount(account) {
    const confirmed = await confirmDialog({
        title: 'Remove account?', text: `${account.username} will no longer be able to log in. Their contracts and blockchain user stay on the ledger.`, confirm: 'Remove account'
    });
    if (!confirmed) return;
    try {
        await api(`/auth/accounts/${account.id}`, { method: 'DELETE' });
        loadAccounts();
    } catch (err) {
        toast(err.message, 'error');
    }
}

const loadAccounts = () => renderInto(list, async () => {
    const owner = chain => (chains.find(c => c.id === chain.bid) || { owner: 'Unknown' }).owner;
    return tableView(await api('/auth/accounts'), [
        { label: 'Email', value: a => a.username },
        { label: 'Role', value: a => a.role === 'admin' ? 'Admin' : 'Student' },
        { label: 'Blockchain', value: a => a.chain ? `${owner(a.chain)}, ${a.chain.org}` : (a.role === 'admin' ? 'All' : 'Not linked') },
        { label: 'User ID', value: a => a.chain ? a.chain.enrollmentID : '' },
        { label: 'Password', value: a => a.mustChangePassword ? 'Temporary' : 'Set by user' },
        { label: 'Actions', value: a => a.role === 'admin' ? '' : el('div', { class: 'actions' },
            el('button', { class: 'btn', 'aria-label': `Reset password of ${a.username}`, onclick: () => resetPassword(a) }, 'Reset password'),
            el('button', { class: 'btn danger', 'aria-label': `Remove ${a.username}`, onclick: () => removeAccount(a) }, 'Remove')) }
    ], { empty: 'No accounts yet.', filter: a => `${a.username} ${a.chain ? a.chain.enrollmentID : ''}`, placeholder: 'Search by email or user ID' });
});

async function start() {
    try {
        chains = await api('/api');
    } catch (err) {
        toast(err.message, 'error');
    }
    // Users can only be enrolled in a running blockchain
    const active = chains.filter(c => chainState(c) === 'active');
    field('bid').replaceChildren(...active.map(c => el('option', { value: c.id }, c.owner)));
    // With several to choose from, nothing is preselected: accounts cannot be moved later
    if (active.length > 1) field('bid').prepend(el('option', { value: '', selected: true }, 'Choose a blockchain'));
    field('bid').addEventListener('change', showOrgs);
    showOrgs();
    if (active.length === 0) {
        form.querySelector('[type=submit]').disabled = true;
        form.prepend(el('div', { class: 'notice' }, 'Build a blockchain before adding students.'));
    }
    loadAccounts();
}

start();
