// Serves the application over HTTPS
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const { X509Certificate } = require('crypto');
const { execFileSync } = require('child_process');

const logger = require('./logger');

const FOLDER = path.join(__dirname, '..', '..', 'certs');
const DAY = 24 * 60 * 60 * 1000;
const TLS_HANDSHAKE = 22; // first byte of every TLS connection

// Names and addresses this machine can be reached at
function ownAddresses() {
    const ips = Object.values(os.networkInterfaces()).flat().map(i => i.address).filter(a => !a.includes('%') && !a.startsWith('fe80:'));
    const names = ['localhost', os.hostname()].filter(n => /^[A-Za-z0-9.-]{1,253}$/.test(n));
    return [...new Set(names)].map(n => `DNS:${n}`).concat([...new Set(['127.0.0.1', ...ips])].map(ip => `IP:${ip}`));
}

function createCertificate(certPath, keyPath) {
    const config = path.join(FOLDER, 'openssl.cnf');
    fs.mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
    fs.writeFileSync(config, `[req]
distinguished_name = subject
x509_extensions = extensions
prompt = no
[subject]
CN = Blockchain Manager
[extensions]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${ownAddresses().join(', ')}
`);
    try {
        execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
            '-config', config, '-keyout', keyPath, '-out', certPath], { stdio: 'pipe' });
        fs.chmodSync(keyPath, 0o600);
    } catch (err) {
        const reason = err.code === 'ENOENT' ? 'openssl is not installed' : String(err.stderr || err.message).trim();
        throw new Error(`Unable to create a certificate: ${reason}. Install openssl, or set TLS_CERT and TLS_KEY in .env`);
    } finally {
        fs.unlinkSync(config);
    }
    logger.info(`Created a self-signed certificate in ${certPath}`);
}

// The certificate set in .env, or a self-signed one that is created when needed
function loadCertificate() {
    const { TLS_CERT, TLS_KEY } = process.env;
    if (Boolean(TLS_CERT) !== Boolean(TLS_KEY)) throw new Error('Set both TLS_CERT and TLS_KEY in .env, or neither');
    if (TLS_CERT) return { cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) };

    const certPath = path.join(FOLDER, 'cert.pem'), keyPath = path.join(FOLDER, 'key.pem');
    const usable = fs.existsSync(certPath) && fs.existsSync(keyPath)
        && Date.parse(new X509Certificate(fs.readFileSync(certPath)).validTo) - Date.now() > 30 * DAY;
    if (!usable) createCertificate(certPath, keyPath);
    return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
}

// Answers plain HTTP. Only page visits are redirected: other requests already sent their
// content unprotected, so their clients must be fixed rather than keep working unnoticed
function refuseHttp(req, res) {
    const host = req.headers.host;
    if (host && ['GET', 'HEAD'].includes(req.method) && !req.headers.authorization) {
        res.writeHead(307, { Location: `https://${host}${req.url}`, Connection: 'close' });
        return res.end();
    }
    res.writeHead(400, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify({ message: 'Use https:// instead of http://' }));
}

// Both protocols share the port, so that existing http:// links lead to the application
function createServer(app) {
    const secure = https.createServer(loadCertificate(), app);
    const plain = http.createServer(refuseHttp);
    return net.createServer(socket => {
        const drop = () => socket.destroy();
        socket.setTimeout(10000, drop);
        socket.on('error', drop);
        socket.once('data', start => {
            socket.setTimeout(0);
            socket.removeListener('timeout', drop);
            socket.pause();
            socket.unshift(start);
            (start[0] === TLS_HANDSHAKE ? secure : plain).emit('connection', socket);
            process.nextTick(() => socket.resume());
        });
    });
}

module.exports = { createServer };
