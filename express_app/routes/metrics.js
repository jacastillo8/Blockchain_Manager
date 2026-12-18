const express = require('express');
const mongoose = require('mongoose');
const stats = require('simple-statistics');

const logger = require('../services/utils/logger');
const { badRequest } = require('../services/utils/validate');
const { Blockchain } = require('../services/Blockchain');
const { analyze, isTimeZone, DAY } = require('../services/analytics');
const { authenticateSession, isAdmin, wrap } = require('./auth');

const Chain = require('../models/chain');
const Transaction = require('../models/transaction');
const User = require('../models/user');

const router = express.Router();

const FIELDS = 'bid cid endpoint exceptionRaised inTransit type requestor account';

const openChain = doc => new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);

function describeChain(doc) {
    return {
        id: doc.id, owner: doc.owner, contracts: openChain(doc).contracts,
        users: doc.orgs.flatMap(org => org.users.map(u => ({ enrollmentID: u.enrollmentID, org: org.name })))
    };
}

router.use(authenticateSession, isAdmin);

// Query: bid (default: all blockchains), days (default: 30, 0 for all), timeZone (default: UTC)
router.get('/', wrap(async function(req, res) {
    const { bid = '', days: period = '30', timeZone = 'UTC' } = req.query;
    const days = /^\d{1,4}$/.test(period) ? Number(period) : NaN;
    if (typeof bid !== 'string' || Number.isNaN(days)) throw badRequest('Invalid blockchain or number of days');
    if (typeof timeZone !== 'string' || !isTimeZone(timeZone)) throw badRequest('Unknown time zone');

    const all = (await Chain.find({})).map(describeChain);
    const chains = bid ? all.filter(c => c.id === bid) : all;
    if (bid && chains.length === 0) return res.status(404).json({ message: 'Blockchain not found' });

    const filter = bid ? { bid } : {};
    if (days > 0) filter._id = { $gte: mongoose.Types.ObjectId.createFromTime(Math.floor((Date.now() - days * DAY) / 1000)) };
    const records = Transaction.find(filter, FIELDS).lean().cursor();
    const accounts = await User.find({}, 'username chain');

    const result = await analyze(records, { chains, accounts, days, timeZone });
    logger.info(`GET    /metrics  user: ${req.user.username}  bid: ${bid || 'all'}  days: ${days}  status: 200`);
    res.json({ ...result, blockchains: all.map(({ id, owner }) => ({ id, owner })) });
}));

// Delays of a single contract method
router.get('/:bid/:cid/:method', wrap(async function(req, res) {
    const { bid, cid, method } = req.params;
    const doc = await Chain.findOne({ id: bid });
    if (!doc) return res.status(404).json({ message: 'Blockchain not found' });
    if (!openChain(doc).contracts.some(c => c.id === cid)) return res.status(404).json({ message: 'Contract not found' });

    const documents = await Transaction.find({ bid, cid, endpoint: method }, 'endpoint exceptionRaised inTransit');
    const delays = documents.filter(d => !d.exceptionRaised).map(d => d.inTransit);
    const measure = name => delays.length > 0 ? stats[name](delays) : null;
    const metrics = {
        sampleTotal: documents.length,
        sampleSuccess: delays.length,
        sampleFail: documents.length - delays.length,
        max: measure('max'),
        min: measure('min'),
        mean: measure('mean'),
        stDev: measure('standardDeviation')
    };
    logger.info(`GET    /metrics/:bid/:cid/:method  user: ${req.user.username}  bid: ${bid} cid: ${cid} method: ${method}  status: 200`);
    res.json({ metrics, data: documents });
}));

module.exports = router;
