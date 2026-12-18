// What each account may see and do. Admins are unrestricted. Students work in one
// blockchain: they can run every contract on their organization's channels, always
// as themselves, and deploy contracts under their own ID.
const { validateContract, badRequest } = require('./utils/validate');

const isAdminUser = user => user.role === 'admin';
const enrollmentID = user => user.chain && user.chain.enrollmentID;

const canOpenChain = (user, bid) => isAdminUser(user) || Boolean(user.chain && user.chain.bid === bid);
const canUseChannel = (user, channel) => isAdminUser(user) || Boolean(user.chain && channel.orgs.includes(user.chain.org));

// Students only see their channels, and no other users' entries in the organizations
function visibleChain(user, chain) {
    if (isAdminUser(user)) return chain;
    return {
        ...chain,
        channels: chain.channels.filter(c => canUseChannel(user, c)),
        orgs: chain.orgs.map(o => ({ ...o, users: o.users.filter(u => u.enrollmentID === enrollmentID(user)) }))
    };
}

function visibleContracts(user, doc, contracts) {
    const channels = doc.channels.filter(c => canUseChannel(user, c)).map(c => c.name);
    return contracts.filter(c => channels.includes(c.channel));
}

// A student's contracts start with their ID, which is unique in the blockchain
function deployedName(user, name) {
    return isAdminUser(user) || typeof name !== 'string' ? name : `${enrollmentID(user)}_${name}`;
}

// Fabric identifies a contract by its name plus the first character of its version,
// and lowercases both for the image it builds.
const fabricName = contract => (contract.name + contract.version[0]).toLowerCase();

// Throws unless `contract` can be deployed. Must pass before its files are stored
function assertDeployable(user, doc, contract) {
    validateContract(contract);
    const channel = doc.channels.find(c => c.name === contract.channel);
    if (!channel || !canUseChannel(user, channel)) throw badRequest('Choose one of your channels');

    const taken = doc.channels.flatMap(c => c.contracts).find(c => fabricName(c) === fabricName(contract));
    if (taken) {
        throw Object.assign(new Error(`${taken.name} ${taken.version} is already deployed. Use another name, or a version that starts with a different character (e.g., 2.0 after 1.0)`), { status: 409 });
    }
}

module.exports = { isAdminUser, canOpenChain, visibleChain, visibleContracts, deployedName, assertDeployable };
