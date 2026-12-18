const { Blockchain } = require('./Blockchain');
const { searchChainId, appendNewChainUser } = require('./ChainModel');
const { validateUser, badRequest } = require('./utils/validate');
const { withLock } = require('./utils/lock');

// Derives a blockchain user ID from an email. It never contains "_", which
// separates the ID from the contract name in the contracts a student deploys.
function nextEnrollmentID(email, doc) {
    const taken = new Set(doc.orgs.flatMap(o => o.users.map(u => u.enrollmentID.toLowerCase())));
    taken.add('admin'); // the CA administrator's own identity
    const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24).replace(/^-+|-+$/g, '') || 'student';
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
    return id;
}

// Enrolls a user in a running blockchain. `name` may be a function of the
// current blockchain, for callers that need to pick a free ID.
function enrollUser(bid, { name, org, department }) {
    return withLock(`users:${bid}`, async () => {
        const { doc, error } = await searchChainId(bid);
        if (error) throw error;
        if (!doc) throw badRequest('Blockchain not found');
        if (!doc.status) throw badRequest('Build the blockchain before adding users');
        const organization = doc.orgs.find(o => o.name === org);
        if (!organization) throw badRequest('Username does not belong to a registered organization');

        const enrollmentID = typeof name === 'function' ? name(doc) : name;
        validateUser(enrollmentID, department);
        const client = { enrollmentID, org: organization.id, department, type: 'client' };
        const bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
        await bc.enroll(client);
        await appendNewChainUser(client, bid);
        return { bid, org, enrollmentID, department };
    });
}

module.exports = { enrollUser, nextEnrollmentID };
