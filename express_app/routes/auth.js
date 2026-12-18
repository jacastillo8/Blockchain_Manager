// auth.js
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/user'); // Import the User model
require('dotenv').config();  // Load environment variables

const logger = require('../services/utils/logger');

const router = express.Router();

const MIN_PASSWORD = 10;
const MAX_TOKENS = 10;

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
const hashPassword = async password => bcrypt.hash(password, await bcrypt.genSalt(10));

// Forwards rejected promises to the error handler, which Express 4 does not do
const wrap = handler => (req, res, next) => handler(req, res, next).catch(next);

// Identifies the caller from an access token or the session. The account is read
// on every request, so removed accounts and changed passwords apply at once.
const loadUser = wrap(async (req, res, next) => {
  const bearer = /^Bearer (\S+)$/i.exec(req.header('Authorization') || '');
  let account = null;
  if (bearer) {
    account = await User.findOne({ 'tokens.hash': hashToken(bearer[1]) });
    if (!account) return res.status(401).json({ message: 'Invalid access token' });
  } else if (req.session.user) {
    const { username, passwordVersion } = req.session.user;
    account = await User.findOne({ username });
    if (!account || account.passwordVersion !== passwordVersion) {
      account = null;
      delete req.session.user;
    }
  }
  if (account) {
    req.user = {
      id: String(account._id), username: account.username, role: account.role,
      chain: account.chain || null, mustChangePassword: account.mustChangePassword, viaToken: Boolean(bearer)
    };
  }
  res.locals.user = req.user; // Makes the logged-in user available in views
  next();
});

const deny = (req, res, status, message) => {
  logger.error(`${req.method}   ${req.originalUrl}  user: ${req.user ? req.user.username : 'anonymous'}  status: ${status} error: ${message}`);
  return res.status(status).json({ message });
};

// Middleware to check if the user is authenticated
const authenticateSession = (req, res, next) => {
  if (!req.user) return deny(req, res, 401, 'Please log in to access this resource');
  if (req.user.mustChangePassword) return deny(req, res, 403, 'Choose your own password before continuing');
  next();
};

// Middleware to check if the user is an admin
const isAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return deny(req, res, 403, 'Administrators only');
  next();
};

// For managing credentials: a leaked token must not be able to create new ones
const requireSession = (req, res, next) => {
  if (!req.user || req.user.viaToken) return deny(req, res, 401, 'Please log in with your password');
  next();
};

// Page versions of the checks above: they redirect instead of answering with JSON
const requirePage = (req, res, next) => {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  if (req.user.mustChangePassword) return res.redirect('/account');
  next();
};

const requireAdminPage = (req, res, next) => requirePage(req, res, () => {
  if (req.user.role !== 'admin') return res.redirect('/');
  next();
});

// Admin Creation Route (only accessible with a setup key)
router.post('/createAdmin', async (req, res) => {
    const { email, password } = req.body;
    const setupKey = req.header('Setup-Key'); // Setup key provided in the headers
    const storedSetupKey = process.env.SETUP_KEY; // The setup key stored in the .env file
  
    // Check if the provided setup key matches the stored setup key
    // (an unset key must never match a missing header)
    if (!storedSetupKey || setupKey !== storedSetupKey) {
      logger.error(`POST  /auth/createAdmin email: ${email} status: 403 error: Access Denied. Invalid setup key`);
      return res.status(403).json({ message: 'Invalid setup key' });
    }
  
    try {
      // Check if the admin username already exists
      const userExists = await User.findOne({ username: String(email) });
      if (userExists) {
        logger.error(`POST  /auth/createAdmin email: ${email} status: 400 error: Admin account with this username already exists`);
        return res.status(400).json({ message: 'Admin account with this username already exists' });
      }
  
      // Create and store the new admin in MongoDB
      const newAdmin = new User({ username: email, passwordHash: await hashPassword(password), role: 'admin' });
      await newAdmin.save();
      
      logger.info(`POST   /auth/createAdmin email: ${email} status: 201`);
      res.status(201).json({});
    } catch (err) {
      logger.error(`POST  /auth/createAdmin email: ${email} status: 500 error: ${err.message}`);
      res.status(500).json({ message: err.message });
    }
  });

// Login Route using Sessions
router.post('/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string') return deny(req, res, 400, 'Invalid username or password');

  // Student accounts are stored in lowercase
  const user = await User.findOne({ username: email }) || await User.findOne({ username: email.trim().toLowerCase() });
  if (!user || !await bcrypt.compare(password, user.passwordHash)) {
    logger.error(`POST  /auth/login user: ${email}  status: 400 error: Unknown username or wrong password`);
    return res.status(400).json({ message: 'Invalid username or password' });
  }

  // A fresh session ID, so one planted before the login is useless
  await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
  req.session.user = { username: user.username, passwordVersion: user.passwordVersion };

  logger.info(`POST  /auth/login  user: ${user.username}  status: 200`);
  res.status(200).json({});
}));

// Logout Route (destroy session)
router.get('/logout', (req, res) => {
  const currentUser = req.user ? req.user.username : undefined;
  req.session.destroy(err => {
    if (err) {
      logger.error(`GET   /auth/logout  user: ${currentUser}  status: 500 error: ${err.message}`);
      return res.status(500).json({ message: 'Error logging out' });
    }
    res.clearCookie('connect.sid'); // Clear the session cookie
    logger.info(`GET   /auth/logout  user: ${currentUser}  status: 200`);
    return res.status(200).redirect('/');
  });
});

router.post('/password', requireSession, wrap(async (req, res) => {
  const { current, password } = req.body;
  const account = await User.findOne({ username: req.user.username });
  if (typeof current !== 'string' || !await bcrypt.compare(current, account.passwordHash)) {
    return deny(req, res, 400, 'Your current password is not correct');
  }
  // bcrypt ignores everything after 72 bytes
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || Buffer.byteLength(password) > 72) {
    return deny(req, res, 400, `The new password must have between ${MIN_PASSWORD} and 72 characters`);
  }
  if (password === current) return deny(req, res, 400, 'The new password must be different from the current one');

  account.passwordHash = await hashPassword(password);
  account.mustChangePassword = false;
  account.passwordVersion += 1;
  await account.save();
  req.session.user = { username: account.username, passwordVersion: account.passwordVersion };
  logger.info(`POST   /auth/password  user: ${account.username}  status: 200`);
  res.json({});
}));

// Personal access tokens, for Postman and client applications
const tokenInfo = token => ({ id: String(token._id), name: token.name, createdAt: token.createdAt });

router.get('/tokens', requireSession, authenticateSession, wrap(async (req, res) => {
  const account = await User.findOne({ username: req.user.username });
  res.json(account.tokens.map(tokenInfo));
}));

router.post('/tokens', requireSession, authenticateSession, wrap(async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (name === '' || name.length > 40) return deny(req, res, 400, 'Give the token a name of up to 40 characters');
  const account = await User.findOne({ username: req.user.username });
  if (account.tokens.length >= MAX_TOKENS) return deny(req, res, 400, `You can have up to ${MAX_TOKENS} tokens. Remove one first`);

  const token = `bcm_${crypto.randomBytes(32).toString('hex')}`;
  account.tokens.push({ name, hash: hashToken(token), createdAt: new Date() });
  await account.save();
  logger.info(`POST   /auth/tokens  user: ${account.username}  status: 201`);
  res.status(201).json({ token }); // the only time it is readable
}));

router.delete('/tokens/:id', requireSession, authenticateSession, wrap(async (req, res) => {
  const account = await User.findOne({ username: req.user.username });
  account.tokens = account.tokens.filter(t => String(t._id) !== req.params.id);
  await account.save();
  logger.info(`DELETE /auth/tokens  user: ${account.username}  status: 200`);
  res.json({});
}));

module.exports = router;
Object.assign(module.exports, { loadUser, authenticateSession, isAdmin, requirePage, requireAdminPage, hashPassword, wrap, MIN_PASSWORD });
