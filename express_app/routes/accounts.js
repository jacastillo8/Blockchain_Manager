// Management of application accounts. Admins only
const crypto = require('crypto');
const express = require('express');
const User = require('../models/user');
const logger = require('../services/utils/logger');
const { enrollUser, nextEnrollmentID } = require('../services/chainUsers');
const { badRequest } = require('../services/utils/validate');
const { withLock } = require('../services/utils/lock');
const { authenticateSession, isAdmin, hashPassword, wrap } = require('./auth');

const router = express.Router();
router.use(authenticateSession, isAdmin);

// Letters and digits that are hard to confuse when copied by hand
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const temporaryPassword = () => Array.from({ length: 14 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

const info = account => ({
    id: String(account._id), username: account.username, role: account.role,
    chain: account.chain || null, mustChangePassword: account.mustChangePassword
});

async function findStudent(id) {
    const account = /^[a-f0-9]{24}$/i.test(id) ? await User.findOne({ _id: id }) : null;
    if (!account) throw Object.assign(new Error('Account not found'), { status: 404 });
    if (account.role !== 'student') throw badRequest('Only student accounts can be changed here');
    return account;
}

router.get('/', wrap(async (req, res) => {
    const accounts = await User.find({});
    res.json(accounts.map(info));
}));

// Creates a student together with their blockchain user. An existing student whose
// blockchain was removed is linked to the new one, and keeps their password.
router.post('/', wrap(async (req, res) => {
    const { bid, org, department } = req.body;
    const username = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (username.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username)) throw badRequest('This is not a valid email address');
    if (typeof bid !== 'string') throw badRequest('Choose a blockchain');

    const result = await withLock(`account:${username}`, async () => {
        let account = await User.findOne({ username });
        if (account && (account.role !== 'student' || account.chain)) throw badRequest('This account already exists');

        const chain = await enrollUser(bid, { name: doc => nextEnrollmentID(username, doc), org, department });
        let password;
        if (!account) {
            password = temporaryPassword();
            account = new User({ username, passwordHash: await hashPassword(password), role: 'student', mustChangePassword: true });
        }
        account.chain = chain;
        await account.save();
        return { ...info(account), password };
    });
    logger.info(`POST   /auth/accounts user: ${req.user.username}  account: ${username}  bid: ${bid}  status: 201`);
    res.status(201).json(result);
}));

// Also signs the student out everywhere and revokes their tokens
router.post('/:id/reset-password', wrap(async (req, res) => {
    const account = await findStudent(req.params.id);
    const password = temporaryPassword();
    account.passwordHash = await hashPassword(password);
    account.mustChangePassword = true;
    account.passwordVersion += 1;
    account.tokens = [];
    await account.save();
    logger.info(`POST   /auth/accounts/:id/reset-password user: ${req.user.username}  account: ${account.username}  status: 200`);
    res.json({ password });
}));

// Removes the login only: the ledger keeps the blockchain user and their contracts
router.delete('/:id', wrap(async (req, res) => {
    const account = await findStudent(req.params.id);
    await User.deleteOne({ _id: account._id });
    logger.info(`DELETE /auth/accounts/:id user: ${req.user.username}  account: ${account.username}  status: 200`);
    res.json({});
}));

module.exports = router;
