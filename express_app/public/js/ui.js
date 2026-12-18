'use strict';
// Helpers shared by every page.

// Builds an element. Text goes in as text nodes, so data is never parsed as HTML.
function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.flat().filter(c => c !== undefined && c !== null && c !== false));
    return node;
}

// Fetches JSON and throws an Error with a readable message on any failure.
async function api(url, { method = 'GET', json, body } = {}) {
    const options = { method, headers: { Accept: 'application/json' }, body };
    if (json !== undefined) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(json);
    }
    let response;
    try {
        response = await fetch(url, options);
    } catch (err) {
        throw new Error('Could not reach the server. Check that it is running and try again.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const fallback = response.status === 404 ? 'Not found.' : `The request failed (status ${response.status}).`;
        throw new Error((data && (data.message || data.error)) || fallback);
    }
    return data;
}

const apiUrl = (...parts) => ['/api', ...parts.map(encodeURIComponent)].join('/');
const pageUrl = (path, params) => `${path}?${new URLSearchParams(params)}`;

function toast(message, type = '') {
    const node = el('div', { class: `toast ${type}` }, message);
    document.getElementById('toasts').append(node);
    setTimeout(() => node.remove(), type === 'error' ? 9000 : 4000);
}

// Resolves to true only when the user presses the confirm button.
function confirmDialog({ title, text, confirm, style = 'danger' }) {
    return new Promise(resolve => {
        const dialog = el('dialog', { 'aria-labelledby': 'dialog-title' },
            el('h2', { id: 'dialog-title' }, title),
            el('p', {}, text),
            el('form', { method: 'dialog', class: 'actions' },
                el('button', { class: 'btn', value: 'cancel', autofocus: true }, 'Cancel'),
                el('button', { class: `btn ${style}`, value: 'confirm' }, confirm)));
        dialog.addEventListener('close', () => {
            resolve(dialog.returnValue === 'confirm');
            dialog.remove();
        });
        document.body.append(dialog);
        dialog.showModal();
    });
}

// Disables a button and swaps its label while `task` runs.
async function withBusy(button, label, task) {
    const original = button.textContent;
    button.disabled = true;
    button.textContent = label;
    try {
        return await task();
    } finally {
        button.disabled = false;
        button.textContent = original;
    }
}

const stateBox = (...content) => el('div', { class: 'table-box state' }, ...content);

// columns: [{ label, value: row => text or element, number: true to align it right }]. `filter` names the text a search box matches.
function tableView(rows, columns, { empty, filter, placeholder } = {}) {
    if (rows.length === 0) return stateBox(empty);

    const body = el('tbody');
    const box = el('div', { class: 'table-box' },
        el('table', {}, el('thead', {}, el('tr', {}, columns.map(c => el('th', { scope: 'col', class: c.number && 'number' }, c.label)))), body));
    const none = stateBox('Nothing matches your search.');
    const draw = shown => {
        body.replaceChildren(...shown.map(row => el('tr', {}, columns.map(c => el('td', { class: c.number && 'number' }, c.value(row))))));
        box.hidden = shown.length === 0;
        none.hidden = shown.length !== 0;
    };
    draw(rows);
    if (!filter) return box;

    const search = el('input', {
        type: 'search', placeholder, 'aria-label': placeholder,
        oninput: e => draw(rows.filter(r => filter(r).toLowerCase().includes(e.target.value.trim().toLowerCase())))
    });
    return el('div', {}, el('div', { class: 'toolbar' }, search), box, none);
}

// Shows a loading message, then the result of `load`, or the error with a retry button.
async function renderInto(container, load) {
    container.replaceChildren(stateBox('Loading…'));
    try {
        container.replaceChildren(await load());
    } catch (err) {
        container.replaceChildren(stateBox(el('p', {}, err.message),
            el('button', { class: 'btn', onclick: () => renderInto(container, load) }, 'Try again')));
    }
}

// Wires a form: native validation, busy button, and errors shown inside the form.
function onSubmit(form, busyLabel, handler) {
    const button = form.querySelector('[type=submit]');
    const error = el('div', { class: 'notice error', role: 'alert', hidden: true });
    button.before(error);
    form.addEventListener('submit', async event => {
        event.preventDefault();
        error.hidden = true;
        try {
            await withBusy(button, busyLabel, handler);
        } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
        }
    });
}

async function downloadJson(url, filename) {
    try {
        const data = await api(url);
        const href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
        el('a', { href, download: filename }).click();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
        toast(`Download failed: ${err.message}`, 'error');
    }
}

const chainState = chain => chain.building ? 'building' : (chain.status ? 'active' : 'inactive');
const STATE_LABELS = { active: 'Active', inactive: 'Not built', building: 'Building' };
const stateBadge = chain => el('span', { class: `badge ${chainState(chain)}` }, STATE_LABELS[chainState(chain)]);

// The clipboard API only exists on HTTPS and localhost
async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        toast('Copied');
    } catch (err) {
        toast('Could not copy automatically. Select the text and copy it.', 'error');
    }
}
