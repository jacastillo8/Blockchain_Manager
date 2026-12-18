'use strict';

const list = document.getElementById('list');
const { bid, oname } = list.dataset;

renderInto(list, async () => {
    const [chain, users] = await Promise.all([api(apiUrl(bid)), api(apiUrl(bid, 'users', oname))]);
    document.getElementById('add').hidden = !chain.status;

    const columns = [
        { label: 'User ID (uid)', value: u => u.enrollmentID },
        { label: 'Department', value: u => u.department }
    ];
    // Wallets only exist once the blockchain is running
    if (chain.status) columns.push({
        label: 'Wallet',
        value: u => el('button', {
            class: 'btn', 'aria-label': `Download wallet for ${u.enrollmentID}`,
            onclick: () => downloadJson(apiUrl(bid, 'wallet', u.enrollmentID, oname), `wallet_${u.enrollmentID}.id`)
        }, 'Download')
    });
    return tableView(users, columns, {
        empty: chain.status ? 'No users yet.' : 'No users yet. Build the blockchain before adding one.',
        filter: u => u.enrollmentID,
        placeholder: 'Search by user ID'
    });
});
