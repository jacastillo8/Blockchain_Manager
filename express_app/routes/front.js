const express = require('express');
const router = express.Router();
const logger = require('../services/utils/logger');

const { requirePage, requireAdminPage, MIN_PASSWORD } = require('./auth');

const TABS = ['overview', 'channels', 'organizations', 'contracts'];

// Query values are always rendered as text, whatever shape they arrive in
const text = value => typeof value === 'string' ? value : '';
const chainUrl = (bid, tab) => `/blockchain?${new URLSearchParams({ bid, tab })}`;

function page(req, res, view, locals) {
    const user = req.user ? req.user.username : 'anonymous';
    logger.info(`GET    ${req.originalUrl}   user: ${user}    status: 200`);
    res.render(view, locals);
}

router.get('/', requirePage, function(req, res) {
    // Students work in a single blockchain
    if (req.user.role !== 'admin' && req.user.chain) return res.redirect(chainUrl(req.user.chain.bid, 'contracts'));
    page(req, res, 'home');
});

router.get('/blockchain', requirePage, function(req, res) {
    // Organizations hold other people's accounts, which students cannot see
    const tabs = req.user.role === 'admin' ? TABS : TABS.filter(t => t !== 'organizations');
    const tab = tabs.includes(req.query.tab) ? req.query.tab : 'overview';
    page(req, res, 'chain', { bid: text(req.query.bid), tab, tabs, chainUrl });
});

// Former standalone pages, now tabs of the blockchain page
const MOVED = { '/block': 'overview', '/channel': 'channels', '/organizations': 'organizations', '/contracts': 'contracts' };
Object.entries(MOVED).forEach(([path, tab]) => {
    router.get(path, (req, res) => res.redirect(chainUrl(text(req.query.bid), tab)));
});

router.get('/contract', requirePage, function(req, res) {
    page(req, res, 'contract', { bid: text(req.query.bid), cid: text(req.query.cid), chainUrl });
});

router.get('/newcontract', requirePage, function(req, res) {
    page(req, res, 'newcontract', { bid: text(req.query.bid), chid: text(req.query.chid), chainUrl });
});

router.get('/users', requireAdminPage, function(req, res) {
    page(req, res, 'users', { bid: text(req.query.bid), oname: text(req.query.oname), chainUrl });
});

router.get('/newuser', requireAdminPage, function(req, res) {
    page(req, res, 'newuser', { bid: text(req.query.bid), oname: text(req.query.oname), chainUrl });
});

router.get('/new', requireAdminPage, function(req, res) {
    page(req, res, 'newchain');
});

router.get('/accounts', requireAdminPage, function(req, res) {
    page(req, res, 'accounts');
});

router.get('/analytics', requireAdminPage, function(req, res) {
    page(req, res, 'analytics');
});

router.get('/account', function(req, res) {
    if (!req.user) return res.redirect('/login?next=%2Faccount');
    page(req, res, 'account', { minPassword: MIN_PASSWORD });
});

router.get('/login', function(req, res) {
    page(req, res, 'login');
});

/*router.get('/register', function(req, res) {
    res.render('register');
});*/

module.exports = router;
