'use strict';

const list = document.getElementById('list');

async function loadChains() {
    const chains = await api('/api');
    const count = state => chains.filter(c => chainState(c) === state).length;
    document.getElementById('summary').textContent = chains.length === 0 ? '' :
        [`${count('active')} active`, `${count('inactive')} not built`, count('building') && `${count('building')} building`].filter(Boolean).join(', ');

    return tableView(chains, [
        { label: 'Owner', value: c => el('a', { href: pageUrl('/blockchain', { bid: c.id }) }, c.owner) },
        { label: 'Status', value: stateBadge },
        { label: 'Organizations', value: c => c.orgs.length },
        { label: 'Channels', value: c => c.channels.length },
        { label: 'Blockchain ID (bid)', value: c => el('span', { class: 'mono' }, c.id) }
    ], {
        empty: 'No blockchains yet. Create the first one with "New blockchain".',
        filter: c => `${c.owner} ${c.id}`,
        placeholder: 'Search by owner or ID'
    });
}

renderInto(list, loadChains);
