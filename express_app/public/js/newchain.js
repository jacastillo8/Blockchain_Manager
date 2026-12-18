'use strict';

const form = document.getElementById('new-chain');
const orgList = document.getElementById('org-list');
const channelList = document.getElementById('channel-list');
const value = id => document.getElementById(id).value;

// Adds or drops entries at the end, so what was already typed is kept
function resize(list, input, create) {
    if (!input.validity.valid) return;
    const count = Number(input.value);
    while (list.children.length > count) list.lastElementChild.remove();
    while (list.children.length < count) list.append(create(list.children.length));
}

function nameField(id, label, props) {
    return el('div', { class: 'field' }, el('label', { for: id }, label), el('input', { id, required: true, maxlength: 64, ...props }));
}

const orgField = i => nameField(`org${i}`, `Organization ${i + 1} name`, {
    pattern: "[A-Za-z0-9][A-Za-z0-9_ .&'\\-]*", title: "Letters, digits, spaces and . _ & ' -"
});

const channelGroup = i => el('div', { class: 'group' },
    nameField(`channel${i}`, `Channel ${i + 1} name`, { pattern: '[A-Za-z][A-Za-z0-9.\\-]*', title: 'Letters, digits, . and -, starting with a letter' }),
    el('div', { class: 'field', role: 'group', 'aria-label': `Organizations in channel ${i + 1}` },
        el('span', { class: 'label' }, 'Organizations'),
        el('div', { class: 'checks' })));

const orgNames = () => [...orgList.querySelectorAll('input')].map(i => i.value.trim());

function refresh() {
    resize(orgList, document.getElementById('orgs'), orgField);
    resize(channelList, document.getElementById('channels'), channelGroup);
    const names = orgNames();
    channelList.querySelectorAll('.checks').forEach(checks => {
        while (checks.children.length > names.length) checks.lastElementChild.remove();
        while (checks.children.length < names.length) checks.append(el('label', {}, el('input', { type: 'checkbox' }), el('span')));
        names.forEach((name, i) => checks.children[i].lastElementChild.textContent = name || `Organization ${i + 1}`);
    });
}

form.addEventListener('input', refresh);
refresh();

onSubmit(form, 'Creating…', async () => {
    const names = orgNames();
    const channels = [...channelList.children].map(group => ({
        name: group.querySelector('input').value,
        orgs: names.filter((_, i) => group.querySelectorAll('[type=checkbox]')[i].checked),
        contracts: []
    }));
    const incomplete = channels.find(c => c.orgs.length === 0);
    if (incomplete) throw new Error(`Select at least one organization for channel "${incomplete.name}".`);

    const { bid } = await api('/api', {
        method: 'POST',
        json: {
            owner: value('owner'),
            orderers: Number(value('orderers')),
            block: {
                timeout: `${value('timeout')}s`,
                batch_size: { max_messages: value('max_messages'), max_bytes: `${value('max_bytes')}MB` }
            },
            orgs: names.map(name => ({ name, users: [] })),
            channels
        }
    });
    window.location.href = pageUrl('/blockchain', { bid });
});
