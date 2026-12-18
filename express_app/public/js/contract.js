'use strict';

const state = document.getElementById('state');
const form = document.getElementById('call');
const results = document.getElementById('results');
const callError = document.getElementById('call-error');
const { bid, cid } = state.dataset;
const field = id => document.getElementById(id);

const LABELS = { evaluate: 'Query', insert: 'Transaction' };

function parseJson(id, label) {
    const text = field(id).value.trim();
    if (text === '') return {};
    try {
        return JSON.parse(text);
    } catch (err) {
        field(id).focus();
        throw new Error(`${label} is not valid JSON: ${err.message}`);
    }
}

function addResult(call, outcome) {
    if (!results.querySelector('article')) results.replaceChildren();
    results.prepend(el('article', { class: 'result' },
        el('header', {},
            el('strong', {}, call.method),
            el('span', { class: `badge ${outcome.error ? 'failed' : 'active'}` }, `${LABELS[call.type]} ${outcome.error ? 'failed' : 'succeeded'}`)),
        el('p', { class: 'muted' }, `${call.requestor}, ${new Date().toLocaleTimeString()}, ${outcome.ms} ms`),
        el('pre', {}, outcome.error || (outcome.value === null ? 'No value returned' : JSON.stringify(outcome.value, null, 2)))));
}

async function run(type) {
    const call = { type, requestor: field('requestor').value, method: field('method').value.trim() };
    const message = { method: call.method, args: parseJson('args', 'Arguments') };
    if (type === 'insert') message.data = parseJson('data', 'Data');

    const start = performance.now();
    const outcome = await api(apiUrl(bid, cid, type), { method: 'POST', json: { requestor: call.requestor, message } })
        .then(value => ({ value }), err => ({ error: err.message }));
    addResult(call, { ...outcome, ms: Math.round(performance.now() - start) });
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter || form.querySelector('[type=submit]');
    const buttons = [...form.querySelectorAll('[type=submit]')];
    callError.hidden = true;
    buttons.forEach(b => b.disabled = true);
    try {
        await withBusy(button, 'Running…', () => run(button.value));
    } catch (err) {
        callError.textContent = err.message;
        callError.hidden = false;
    } finally {
        buttons.forEach(b => b.disabled = false);
    }
});

// Lets admins pick a user, or returns a message when there is nobody to pick
function fillRequestors(chain, contract) {
    // Only members of the contract's channel can call it
    const members = chain.channels.find(c => c.name === contract.channel).orgs;
    const orgs = chain.orgs.filter(o => members.includes(o.name) && ['All', o.name].includes(contract.belongsTo));
    if (orgs.every(o => o.users.length === 0)) {
        return stateBox(el('p', {}, 'Contracts run as a blockchain user, and this channel has none yet.'),
            orgs.map(o => el('a', { class: 'btn', href: pageUrl('/newuser', { bid, oname: o.name }) }, `Add a user to ${o.name}`)));
    }
    field('requestor').replaceChildren(...orgs.filter(o => o.users.length > 0).map(o =>
        el('optgroup', { label: o.name }, o.users.map(u => el('option', { value: u.enrollmentID }, u.enrollmentID)))));
    return null;
}

renderInto(state, async () => {
    const [chain, contracts] = await Promise.all([api(apiUrl(bid)), api(apiUrl(bid, 'contracts'))]);
    const contract = contracts.find(c => c.id === cid);
    if (!contract) throw new Error('This contract is not deployed on the blockchain.');
    field('contract-name').textContent = contract.name;
    field('contract-info').textContent = `Version ${contract.version} on channel ${contract.channel}`;
    document.title = `BCM: ${contract.name}`;
    if (!chain.status) return stateBox('Build the blockchain before running its contracts.');

    if (field('requestor').tagName === 'SELECT') {
        const noUsers = fillRequestors(chain, contract);
        if (noUsers) return noUsers;
    }

    const methods = await api(apiUrl(bid, 'contracts', cid, 'methods')).catch(() => []);
    field('methods').replaceChildren(...methods.map(m => el('option', { value: m })));
    field('method-hint').textContent = methods.length ? `Found in the contract: ${methods.join(', ')}` : 'Type the method name exactly as written in the contract.';
    field('console').hidden = false;
    return '';
});
