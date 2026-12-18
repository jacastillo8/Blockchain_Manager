// Names end up in script arguments, docker resources and file paths, so every
// rule requires a leading alphanumeric (no "-option" or "../" tricks).
const RULES = {
    owner: [/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, 'Owner must be 1-32 letters, digits, "-" or "_", starting with a letter or digit'],
    orgName: [/^[A-Za-z0-9][\w .&'-]{0,63}$/, 'Organization names must be 1-64 letters, digits, spaces or . _ & \' -, starting with a letter or digit'],
    channel: [/^[A-Za-z][A-Za-z0-9.-]{0,63}$/, 'Channel names must be 1-64 letters, digits, "." or "-", starting with a letter'],
    contract: [/^(?=.{1,64}$)[A-Za-z0-9]+([-_][A-Za-z0-9]+)*$/, 'Contract name must be up to 64 letters and digits, with single "-" or "_" between them'],
    version: [/^[A-Za-z0-9][\w.-]{0,31}$/, 'Contract version must be 1-32 letters, digits, ".", "-" or "_", starting with a letter or digit'],
    user: [/^[A-Za-z0-9][\w.@-]{0,63}$/, 'User name must be 1-64 letters, digits or . _ @ -, starting with a letter or digit'],
    department: [/^[A-Za-z0-9][\w -]{0,63}$/, 'Department must be 1-64 letters, digits, spaces, "-" or "_", starting with a letter or digit'],
    timeout: [/^\d{1,6}(ms|s|m)$/, 'Block timeout must look like "1s"'],
    maxMessages: [/^\d{1,9}$/, 'Block max messages must be a whole number'],
    maxBytes: [/^\d{1,6}[KM]B$/, 'Block max bytes must look like "10MB"']
};

function badRequest(message) {
    return Object.assign(new Error(message), { status: 400 });
}

function check(rule, value) {
    const [pattern, message] = RULES[rule];
    if (typeof value !== 'string' || !pattern.test(value)) throw badRequest(message);
}

function checkUnique(values, what) {
    if (new Set(values.map(v => v.toLowerCase())).size !== values.length) throw badRequest(`${what} names must be unique`);
}

function validateContract(contract) {
    check('contract', contract && contract.name);
    check('version', contract.version);
}

function validateUser(name, department) {
    check('user', name);
    if (name.toLowerCase() === 'admin') throw badRequest('"admin" is reserved for the certificate authority');
    check('department', department);
}

function validateChannel(channel, orgNames) {
    check('channel', channel && channel.name);
    if (!Array.isArray(channel.orgs) || channel.orgs.length === 0) throw badRequest('Every channel needs at least one organization');
    if (!channel.orgs.every(o => orgNames.includes(o))) throw badRequest(`Channel "${channel.name}" lists an unknown organization`);
    if (!Array.isArray(channel.contracts)) throw badRequest('Channel contracts must be a list');
    channel.contracts.forEach(validateContract);
}

function validateChain(body) {
    check('owner', body.owner);
    const orderers = Number(body.orderers);
    if (!Number.isInteger(orderers) || orderers < 1 || orderers > 9) throw badRequest('Number of orderers must be between 1 and 9');

    const batch = body.block && body.block.batch_size;
    if (!batch) throw badRequest('Block structure is required');
    check('timeout', body.block.timeout);
    check('maxMessages', String(batch.max_messages));
    check('maxBytes', batch.max_bytes);

    if (!Array.isArray(body.orgs) || body.orgs.length === 0) throw badRequest('At least one organization is required');
    body.orgs.forEach(org => {
        check('orgName', org && org.name);
        if (!Array.isArray(org.users)) throw badRequest('Organization users must be a list');
        org.users.forEach(u => validateUser(u && u.enrollmentID, u && u.department));
    });
    const orgNames = body.orgs.map(o => o.name);
    checkUnique(orgNames, 'Organization');

    if (!Array.isArray(body.channels) || body.channels.length === 0) throw badRequest('At least one channel is required');
    body.channels.forEach(c => validateChannel(c, orgNames));
    checkUnique(body.channels.map(c => c.name), 'Channel');
}

module.exports = { validateChain, validateChannel, validateContract, validateUser, badRequest };
