const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const logger = require('../services/utils/logger');

const Transaction = require('../models/transaction');
const Chain = require('../models/chain');

const { Blockchain } = require('../services/Blockchain');
const { storeChainId, updateChainId, 
    generateChainId, searchChainId, appendNewChainContract, 
    updateChainBenchmark, appendNewChannel, removeChainId } = require('../services/ChainModel');

const { validateChain, validateChannel, badRequest } = require('../services/utils/validate');
const { findMethods, inspectContract } = require('../services/utils/inspectContract');
const User = require('../models/user');
const { withLock } = require('../services/utils/lock');
const { enrollUser } = require('../services/chainUsers');
const { isAdminUser, canOpenChain, visibleChain, visibleContracts, deployedName, assertDeployable } = require('../services/access');
const { authenticateSession, isAdmin } = require('./auth');

const MAX_CHUNK_SIZE = 28; // MB - FUTURE: PROVIDED IN UTILS

const router = express.Router();

// Chains being built by this process. Builds take minutes, so pages need to see them
const building = new Set();

const storage = multer.diskStorage({
    destination: function(req, file, cb) {
        let owner = req.params.owner;
        // Create a directory based on the file name
        const uploadDir = path.join(__dirname, '..', '..', 'blockchain_base', 'chains', `bc_${owner}`, 'chaincode', deployedName(req.user, req.body.name));

        // Check if the directory exists, if not, create it
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });  // Create directory recursively
        }

        // Set the upload directory as the destination
        cb(null, uploadDir);
    }, 
    filename: function(req, file, cb) {
        if (path.extname(file.originalname) === '.js') cb(null, `${file.originalname}`);
        else cb(null, `package${path.extname(file.originalname)}`)
    }
});

const fileFilter = function(req, file, cb) {
    // Runs before anything is written: the contract name becomes a folder name
    try {
        assertDeployable(req.user, req.chainDoc, { ...req.body, name: deployedName(req.user, req.body.name) });
    } catch (err) {
        return cb(err);
    }
    if (path.extname(file.originalname) === '.js' || path.extname(file.originalname) === '.json') cb(null, true);
    else cb(badRequest('Only .js and .json files are allowed'));
}

const uploadUpTo = megabytes => multer({ 
    storage: storage, 
    limits: { 
        fileSize: 1024 * 1024 * megabytes 
    }, 
    fileFilter: fileFilter
}).array('files', 2);

// FUTURE: DEFINE ACCORDING TO APPLICATION CONTRACT - AI OFTEN HAVE MODELS OF > 500MB
const adminUpload = uploadUpTo(600);
const studentUpload = uploadUpTo(10);
const uploadContract = (req, res, next) => (isAdminUser(req.user) ? adminUpload : studentUpload)(req, res, next);

// Middlewares
async function checkChainId(req, res, next) {
    let bid = req.params.bid;
    let { doc, error } = await searchChainId(bid);
    if (error) {
        logger.error(`function: checkChainId    status: 500 error ${error.message}`);
        res.status(500).json({ message: error.message });
    } else if (doc && canOpenChain(req.user, doc.id)) {
        res.locals.doc = doc;
        next();
        return
    }
    else res.status(404).json({ message: 'Blockchain not found' });
}

async function addParams(req, res, next) {
    let doc = res.locals.doc;
    req.params.owner = doc.owner;
    req.chainDoc = doc;
    next();
    return;
}

function isBodyEmpty(req, res, next) {
    if (Object.keys(req.body).length === 0 && req.header('Content-Type').split(';')[0] === 'application/json') {
        logger.error("function: isBodyEmpty status: 400 error: Invalid request");
        res.status(400).json({ message: 'Invalid request' });
        return;
    } // IMPLEMENT CHECK IF EMPTY IMAGE
    next();
}

function prepareEndpoint(req, res, next) {
    let doc = res.locals.doc;
    if (!req.body.message || typeof req.body.message.method !== 'string' || req.body.message.method === '') {
        logger.error(`function: prepareEndpoint bid: ${doc.id}  cid: ${req.params.cid}  status: 400 error: Missing message.method`);
        return res.status(400).json({ message: 'The request needs a message with a method name' });
    }
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let contract = visibleContracts(req.user, doc, bc.contracts).find(c => c.id === req.params.cid);
    if (contract) {
        let users = bc.users();
        // Students always act as themselves, whatever the request says
        if (!isAdminUser(req.user)) req.body.requestor = req.user.chain.enrollmentID;
        let affiliation = getAffiliation(req.body.requestor, users);
        if (affiliation === null) {
            logger.error(`function: prepareEndpoint client: ${req.body.requestor} bid: ${doc.id}  cid: ${req.params.cid}  status: 400 error: Requestor not found`);
            res.status(400).json({ message: 'Requestor not found' });
            return;
        }
        res.locals.endpoint = { 
            requestor: req.body.requestor,
            affiliation,
            channel: contract.channel
        };
        if (contract.belongsTo === 'All') res.locals.endpoint['contract'] = contract.name + contract.version[0];
        else res.locals.endpoint['contract'] = contract.name + affiliation.slice(-1);
    } else {
        logger.error(`function: prepareEndpoint client: ${req.body.requestor} bid: ${doc.id}  cid: ${req.params.cid}  status: 400 error: Contract not found`);
        res.status(400).json({ message: 'Contract not found' });
        return
    }
    next();
    return
}

// Routes
router.use(function(req, res, next) {
    if (req.method === 'OPTIONS') return res.sendStatus(204); // CORS preflights carry no credentials
    authenticateSession(req, res, next);
});

router.get('/', async function(req, res) {
    let chains;
    try {
        chains = await Chain.find({});
    } catch (err) {
        logger.error(`GET    /api    status: 500 error: ${err.message}`);
        return res.status(500).json({ message: 'Unable to list the blockchains' });
    }
    logger.info("GET    /api    status: 200");
    res.status(200).json(chains.filter(c => canOpenChain(req.user, c.id))
        .map(c => ({ ...visibleChain(req.user, c.toObject()), building: building.has(c.id) })));
});

router.post('*', isBodyEmpty);
router.all('/:bid*', checkChainId);

router.post('/', authenticateSession, isAdmin, async function(req, res) {
    let body = req.body;
    try {
        validateChain(body);
    } catch (err) {
        logger.error(`POST  /api    user: ${req.user.username}  status: 400 error: ${err.message}`);
        return res.status(400).json({ message: err.message });
    }
    let bid = await generateChainId(body);
    if (bid !== null) {
        try {
            let bc = new Blockchain(body.orderers, body.orgs, body.owner, body.channels, body.status, body.block, body.benchmark);
            await storeChainId(bc.info, bid);
            logger.info(`POST   /api    user: ${req.user.username}  bid: ${bid} status: 201`);
            res.status(201).json({ bid });
        } catch (err) {
            logger.error(`POST  /api    user: ${req.user.username}  bid: ${bid} status: 400 error: ${err.message}`);
            res.status(400).json({ message: err.message });
        }
    } else {
        logger.error(`POST  /api    user: ${req.user.username}  bid: ${bid} status: 400 error: Owner can only own a single Blockchain`);
        res.status(400).json({ message: 'Owner can only own a single Blockchain' });
    }
});

router.get('/:bid', async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid   bid: ${doc.id}  status: 200`);
    res.json({ ...visibleChain(req.user, bc.info), building: building.has(doc.id) });
});

router.delete('/:bid', authenticateSession, isAdmin, async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    if (building.has(doc.id)) return res.status(409).json({ message: 'Blockchain is being built. Wait until it finishes' });
    let status = await bc.clean();
    if (!status) {
        logger.error(`DELETE    /api/:bid   user: ${req.user.username}  bid: ${doc.id}  status: 500 error: Unable to remove Blockchain`);
        res.status(500).json({ message: 'Unable to remove Blockchain. See the server log for details' });
        return;
    }
    try {
        // Identities die with the blockchain, and a new one for this owner reuses its ID
        await User.updateMany({ 'chain.bid': doc.id }, { $set: { chain: null } });
        await removeChainId(doc.id);
    } catch (err) {
        logger.error(`DELETE    /api/:bid   user: ${req.user.username}  bid: ${doc.id}  status: 500 error: ${err.message}`);
        return res.status(500).json({ message: err.message });
    }
    logger.info(`DELETE /api/:bid   user: ${req.user.username}  bid: ${doc.id}  status: 200`);
    res.json({});
});

router.get('/:bid/block', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/block    bid: ${doc.id}   status: 200`);
    res.json(bc.info.block);
});

router.get('/:bid/channel', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/channel   bid: ${doc.id}  status: 200`);
    res.json(visibleChain(req.user, bc.info).channels);
});

router.post('/:bid/channel', authenticateSession, isAdmin, async function(req, res) {
    let doc = res.locals.doc;
    let channel = req.body;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    try {
        validateChannel(channel, doc.orgs.map(o => o.name));
        // TODO - Instantiate channel with contracts
        await appendNewChannel(channel, doc.id);
    } catch (err) {
        logger.error(`POST   /api/:bid/channel   user: ${req.user.username}   bid: ${doc.id}  status: ${err.status || 500} error: ${err.message}`);
        return res.status(err.status || 500).json({ message: err.message });
    }
    logger.info(`POST   /api/:bid/channel   user: ${req.user.username}   bid: ${doc.id}  status: 201`);
    res.status(201).json({});
})

router.get('/:bid/build', authenticateSession, isAdmin, async function(req, res) {
    let doc = res.locals.doc;
    if (building.has(doc.id)) return res.status(409).json({ message: 'Blockchain is already being built' });
    building.add(doc.id);
    try {
        if (!doc.status) {
            let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
            let info = await bc.build();
            if (info.status) {
                await updateChainId(doc.id, bc.contracts);
                // TODO - create listeners
                logger.info(`GET    /api/:bid/build user: ${req.user.username}   bid: ${doc.id}  status: 200`);
                res.json({ status: info.status, contracts: info.contracts });
            }
        } else {
            logger.error(`GET   /api/:bid/build user: ${req.user.username}   bid: ${doc.id}  status: 409 error: Resource built already`);
            res.status(409).json({ message: 'Resource built already' });
        }
    } catch (err) {
        logger.error(`GET   /api/:bid/build user: ${req.user.username}   bid: ${req.params.bid}  status: 500 error: ${err.message}`);
        res.status(500).json({ message: err.message });
    } finally {
        building.delete(doc.id);
    }
});

router.post('/:bid/benchmark', authenticateSession, isAdmin, async function(req, res) {
    try {
        let doc = res.locals.doc;
        let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
        if (!bc.info.status) throw Error('Resource not initialized');
        if (!bc.info.benchmark) {
            let info = bc.info;
            info.id = doc.id;
            await bc.buildCaliper(req.body.channel);
            //updateChainBenchmark(info.id);
            logger.info(`POST   /api/:bid/benchmark user: ${req.user.username}   bid: ${doc.id}  status: 200`);
            res.json({});
            return;
        }
        throw Error('Caliper is already running');
    } catch (err) {
        logger.error(`POST  /api/:bid/benchmark user: ${req.user.username}   bid: ${doc.id}  status: 500 error: ${err.message}`)
        res.status(500).json({ message: err.message });
    }
});

router.get('/:bid/config/:orgName', authenticateSession, isAdmin, function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let enrolledOrgs = bc.info.orgs;
    for (let i=0; i<enrolledOrgs.length; i++) {
        let org = enrolledOrgs[i];
        if (org.name === req.params.orgName) {
            logger.info(`GET    /api/:bid/config/:orgName   bid: ${doc.id}  orgName: ${org.name}    status: 200`);
            res.download(path.join(__dirname, '..', '..', 'blockchain_base', 'chains', `bc_${doc.owner}`, `connection-${org.id.toLowerCase()}.json`));
            return
        }
    }
    logger.error(`GET   /api/:bid/config/:orgName   bid: ${doc.id}  orgName: ${req.params.orgName}  status: 400 error: Connection Profile does not exists`);
    res.status(400).json({ message: 'Connection Profile does not exists'})
})

// Wallets hold private keys
router.get('/:bid/wallet/:userName/:orgName', authenticateSession, isAdmin, function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let enrolledOrgs = bc.info.orgs;
    for (let i=0; i<enrolledOrgs.length; i++) {
        let org = enrolledOrgs[i];
        if (org.name === req.params.orgName) {
            let enrolledUsers = bc.users(org.name);
            for (let j=0; j<enrolledUsers.length; j++) {
                let user = enrolledUsers[j];
                if (user.enrollmentID === req.params.userName) {
                    logger.info(`GET    /api/:bid/wallet/:userName/:orgName bid: ${doc.id}  userName: ${user.enrollmentID}  orgName: ${org.name}    status: 200`);
                    res.download(path.join(__dirname, '..', '..', 'blockchain_base', 'chains', `bc_${doc.owner}`, 'wallets', `wallet_${org.id}/${user.enrollmentID}.id`));
                    return;
                }
            }
        }
    }
    logger.error(`GET    /api/:bid/wallet/:userName/:orgName bid: ${doc.id}  userName: None  orgName: ${req.params.orgName}  status: 400    error: User does not exists under given organization`);
    res.status(400).json({ message: 'User does not exists under given organization'})
});

router.get('/:bid/organizations', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/organizations bid: ${doc.id}  status: 200`);
    res.json(visibleChain(req.user, bc.info).orgs);
});

router.get('/:bid/users', authenticateSession, isAdmin, function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/users user: ${req.user.username}   bid: ${doc.id}  status: 200`);
    res.json(bc.users());
});

router.get('/:bid/users/:orgName', authenticateSession, isAdmin, function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/users/:orgName    user: ${req.user.username}   bid: ${doc.id}  orgName: ${req.params.orgName}  status: 200`);
    res.json(bc.users(req.params.orgName));
});

router.post('/:bid/users', authenticateSession, isAdmin, async function(req, res) {
    let doc = res.locals.doc;
    try {
        await enrollUser(doc.id, { name: req.body.name, org: req.body.org, department: req.body.department });
        logger.info(`POST   /api/:bid/users user: ${req.user.username}   bid: ${doc.id}  status: 201`);
        res.status(201).json({});
    } catch (err) {
        logger.error(`POST   /api/:bid/users user: ${req.user.username}   bid: ${doc.id}  status: 400    error: ${err.message}`);
        res.status(400).json({ message: err.message });
    }
});

router.get('/:bid/contracts', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    logger.info(`GET    /api/:bid/contracts bid: ${doc.id}  status: 200`);
    res.json(visibleContracts(req.user, doc, bc.contracts));
});

router.post('/:bid/contracts', addParams, uploadContract, async function(req, res) {
    let bid = res.locals.doc.id;
    let contract = { channel: req.body.channel, name: deployedName(req.user, req.body.name), version: req.body.version };
    if (!isAdminUser(req.user)) contract.owner = req.user.chain.enrollmentID;
    try {
        // One at a time per blockchain, re-reading it so that names taken meanwhile are seen
        let cid = await withLock(`deploy:${bid}`, async () => {
            let { doc } = await searchChainId(bid);
            if (!doc || !doc.status) throw badRequest('Resource not initialized');
            assertDeployable(req.user, doc, contract);
            let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
            let result = await bc.installContract(contract.channel, contract.name, contract.version);
            await appendNewChainContract(contract, bid);
            return result.cid;
        });
        logger.info(`POST   /api/:bid/contracts user: ${req.user.username}   bid: ${bid}  contract: ${contract.name} ${contract.version}  status: 201`);
        res.status(201).json({ cid });
    } catch (err) {
        let status = err.status || 400;
        logger.error(`POST   /api/:bid/contracts user: ${req.user.username}   bid: ${bid}  status: ${status} error: ${err.message}`);
        res.status(status).json({ message: err.message });
    }
});

// Checks contract files before they are deployed. Nothing is stored or executed
router.post('/:bid/contracts/check', function(req, res) {
    let files = req.body.files;
    let valid = Array.isArray(files) && files.every(f => f && typeof f.name === 'string' && typeof f.source === 'string');
    if (!valid) return res.status(400).json({ message: 'A list of files with name and source is required' });
    logger.info(`POST   /api/:bid/contracts/check user: ${req.user.username}   bid: ${res.locals.doc.id}  status: 200`);
    res.json(inspectContract(files));
});

// Method names found in the uploaded source, offered as suggestions by the contract page
router.get('/:bid/contracts/:cid/methods', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let contract = visibleContracts(req.user, doc, bc.contracts).find(c => c.id === req.params.cid);
    if (!contract) return res.status(404).json({ message: 'Contract not found' });
    let folder = path.join(__dirname, '..', '..', 'blockchain_base', 'chains', `bc_${doc.owner}`, 'chaincode', path.basename(contract.name));
    logger.info(`GET    /api/:bid/contracts/:cid/methods user: ${req.user.username}   bid: ${doc.id}  cid: ${req.params.cid}  status: 200`);
    res.json(readContractMethods(folder));
});

/*router.get('/:bid/contracts/:cid', function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    res.json(bc.contract(req.params.cid))
});*/

/*router.delete('/:bid/contracts/:cid', async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc);
    let contract = bc.contracts(req.params.cid);
    await bc.removeContract(contract);
    removeChainContract(contract);
});*/

// remove async
/*router.post('/:bid/:cid/document/insert', upload.single('document'), prepareEndpoint, function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let endpoint = res.locals.endpoint;
    req.body.message = JSON.parse(req.body.message);

    let bitmapStream = fs.createReadStream(req.file.path, { highWaterMark: MAX_CHUNK_SIZE * 1024 * 1024 });

    let buffers = [];
    bitmapStream.on('data', function(chunk) {
        buffers.push(chunk.toString('base64'));
    });

    let result = [];
    bitmapStream.on('end', async function() {
        removeFile(req.file.path);
        for (let i = 0; i < buffers.length; i++) {
            let encodedFile = {
                name: req.file.filename,
                id: i,
                file: buffers[i]
            };

            let message = {
                method: req.body.message.method,
                args: req.body.message.args,
                data: encodedFile
            };
            let startTime = Date.now();
            try {
                result.push(await bc.submit(message, endpoint, true));
                let newTX = new Transaction({
                    bid: req.params.bid,
                    cid: req.params.cid,
                    endpoint: message.method,
                    exceptionRaised: false,
                    type: 'insert',
                    inTransit: Date.now() - startTime //- 2000 // compensate for 2s added to avoid phantom read - check Blockchain.submit
                });
                await newTX.save();
            } catch (err) {
                let newTX = new Transaction({
                    bid: req.params.bid,
                    cid: req.params.cid,
                    endpoint: message.method,
                    exceptionRaised: true,
                    type: 'insert',
                    inTransit: Date.now() - startTime
                });
                newTX.save();
                res.status(500).json({ error: err.message });
                return 
            }
        }
        res.json({ filename: req.file.filename, output: result });
    });
});

router.post('/:bid/:cid/document/evaluate', prepareEndpoint, async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let endpoint = res.locals.endpoint;

    let message = {
        method: req.body.message.method,
        args: req.body.message.args,
        data: {}
    }
    let startTime = Date.now();
    try {
        let result = await bc.evaluate(message, endpoint, true);
        parseFile(req.body.file, result);
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: false,
            type: 'query',
            inTransit: Date.now() - startTime
        });
        newTX.save();
        res.download(`./uploads/${req.body.file}`, function(err) {
            if (err) console.log(err);
            removeFile(`./uploads/${req.body.file}`);
        });
    } catch (err) {
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: true,
            type: 'query',
            inTransit: Date.now() - startTime
        });
        newTX.save();
        res.status(500).json({ error: err.message });
    }
});*/

router.post('/:bid/:cid/insert', prepareEndpoint, async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let endpoint = res.locals.endpoint;

    let message = {
        method: req.body.message.method,
        args: req.body.message.args,
        data: req.body.message.data
    };
    let startTime = Date.now();
    try {
        let result = await bc.submit(message, endpoint, true);
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: false,
            type: 'insert',
            inTransit: Date.now() - startTime
        });
        newTX.save().catch(logSaveError);
        logger.info(`POST   /api/:bid/:cid/insert   client: ${req.body.requestor}   bid: ${doc.id}  cid: ${req.params.cid}  status: 201`);
        res.status(201).json(result);
    } catch (err) {
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: true,
            type: 'insert',
            inTransit: Date.now() - startTime
        });
        newTX.save().catch(logSaveError);
        logger.error(`POST   /api/:bid/:cid/insert   client: ${req.body.requestor}   bid: ${doc.id}  cid: ${req.params.cid}  status: 500    error: ${err.message}`);
        res.status(500).json({ error: err.message });
    }
});

router.post('/:bid/:cid/evaluate', prepareEndpoint, async function(req, res) {
    let doc = res.locals.doc;
    let bc = new Blockchain(doc.orderers, doc.orgs, doc.owner, doc.channels, doc.status, doc.block, doc.benchmark);
    let endpoint = res.locals.endpoint;
    let message = {
        method: req.body.message.method,
        args: req.body.message.args,
        data: {}
    };
    let startTime = Date.now();
    try {
        let result = await bc.evaluate(message, endpoint, true);
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: false,
            type: 'query',
            inTransit: Date.now() - startTime
        });
        newTX.save().catch(logSaveError);
        logger.info(`POST   /api/:bid/:cid/evaluate client: ${req.body.requestor}   bid: ${doc.id}  cid: ${req.params.cid}  status: 200`);
        res.json(result);
    } catch (err) {
        let newTX = new Transaction({
            bid: req.params.bid,
            cid: req.params.cid,
            endpoint: message.method,
            exceptionRaised: true,
            type: 'query',
            inTransit: Date.now() - startTime
        });
        newTX.save().catch(logSaveError);
        logger.error(`POST   /api/:bid/:cid/evaluate client: ${req.body.requestor}   bid: ${doc.id}  cid: ${req.params.cid}  status: 500    error: ${err.message}`);
        res.status(500).json({ error: err.message });
    }
});

// Errors raised by middlewares (uploads) and file downloads
router.use(function(err, req, res, next) {
    let status = err instanceof multer.MulterError ? 400 : (err.status || 500);
    logger.error(`${req.method}   ${req.originalUrl}  status: ${status} error: ${err.message}`);
    if (res.headersSent) return next(err);
    let message = status === 404 ? 'File not found' : (status < 500 ? err.message : 'Internal error');
    res.status(status).json({ message });
});

// Helper Functions
function logSaveError(err) {
    logger.error(`function: newTX.save    error: ${err.message}`);
}

function readContractMethods(folder) {
    let methods = new Set();
    let files = fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => path.extname(f) === '.js') : [];
    for (let file of files) {
        let filePath = path.join(folder, file);
        if (fs.statSync(filePath).size > 5 * 1024 * 1024) continue;
        let source = fs.readFileSync(filePath, 'utf8');
        findMethods(source).forEach(name => methods.add(name));
    }
    return [...methods];
}

function getAffiliation(user, users) {
    for (let i=0; i < users.length; i++) {
        if (user === users[i].enrollmentID) return users[i].org;
    }
    return null;
}

function removeFile(path) {
    console.log(`[!] Removing file: ${path}`);
    fs.unlink(path, function(err) {
        if (err) {
            throw new Error(err.message);
        }
    });
}

function parseFile(file, transactions) {
    let txs = [];
    for (let i = 0; i < transactions.length; i++) {
        var tx = transactions[i].Record.data;
        if (file === tx.name) {
            txs.push(tx);
            if (txs.length > 1) {
                txs.sort((a, b) => (a.id > b.id) ? 1 : -1);
            }
        }
    }
    let base64File = [];
    for (let i = 0; i < txs.length; i++) {
        base64File.push(new Buffer.from(txs[i].file, 'base64'));
    }
    base64File = Buffer.concat(base64File);
    fs.writeFileSync(`./uploads/${file}`, base64File);
}

module.exports = router;