'use strict'

import { Enrollment } from "./Enrollment";
import { Admin, Client, Contract, Organization } from "./utils/factories";
import { BlockStructure, Channel, Endpoint, Message } from "./utils/interfaces";
const logger = require("./utils/logger");

const { run, containsObject, isDuplicate, prepareEndpoint, wait,
        isUsernameExists, removeBCFiles } = require('./utils/misc');

/*function extractPeers(organizations) {
    let peers = [];
    for (let i=0; i < organizations.length; i++) {
        peers.push(organizations[i].peers);
    }
    return peers;
}*/

function extractOrgs(organizations: any[]) {
    let orgs: Organization[] = [];
    for (let i=0; i < organizations.length; i++) {
        let org = organizations[i];
        let users: Client[] = [];
        for (let j=0; j < org.users.length; j++) {
            let user = org.users[j];
            users.push(new Client(user.enrollmentID, org.name, user.department));
        }
        let peers: any = process.env.PEERS;
        orgs.push(new Organization(org.name, `org${i + 1}`, peers, users))
    }
    if (isDuplicate(orgs)) throw new Error('Duplicate organization name found');
    else return orgs;
}

function extractUsers(organizations: Organization[]) {
    let totalUsers: Client[] = [];
    for (let i=0; i < organizations.length; i++) {
        let users = organizations[i].users;
        for (let j=0; j < users.length; j++) {
            let user = users[j];
            totalUsers.push(new Client(user.enrollmentID, `org${i + 1}`, user.department));
        }
    }
    return totalUsers;
}

function extractContracts(channels: Channel[]) {
    let parsedContracts: Contract[] = [];
    for (let i=0; i < channels.length; i++) {
        let channel = channels[i];
        let contracts = channel.contracts;
        for (let j=0; j < contracts.length; j++) {
            let contract: any = contracts[j];
            parsedContracts.push(new Contract(channel.name, contract.name, contract.version, contract.belongsTo, contract.owner));
        }
    }
    return parsedContracts;
}

// Contracts may return nothing or plain text. Neither means that the call failed
function parseResult(buffer: Buffer) {
    let text = buffer.toString();
    if (text === '') return null;
    try {
        return JSON.parse(text);
    } catch (err) {
        return text;
    }
}

async function getPythonEnv() {
    let python = 'python';
    let pythonVersion = await run(python, ['-c', 'import platform; print(platform.python_version())']);
    if (pythonVersion.stdout[0] !== '3') python = 'python3';
    return python;
}

export class Blockchain {
    private _owner: string;
    private _block: BlockStructure;
    private _orderers: number;
    private _consensus: string;
    private _organizations: Organization[];
    private _channels: Channel[];
    private _users: Client[];
    private _built: boolean;
    private _benchmark: boolean;
    private _contracts: Contract[];

    constructor(orderers: number, orgs: Object[], owner: string, channels: Channel[], status: boolean, block: BlockStructure, benchmark: boolean) {
        this._owner = owner;
        this._block = block;
        this._orderers = orderers;
        this._consensus = (this._orderers > 1) ? 'etcdraft': 'solo';
        this._organizations = extractOrgs(orgs);
        this._channels = channels;
        // TODO - get peers from each organization
        //this._peers = extractPeers(this._organizations);
        this._users = extractUsers(this._organizations);
        this._built = status || false;
        this._benchmark = benchmark || false; 
        this._contracts = extractContracts(this._channels);
    }

    get info() {
        return {
            owner: this._owner,
            orderers: this._orderers,
            consensus: this._consensus,
            block: this._block,
            orgs: this._organizations,
            channels: this._channels,
            status: this._built,
            benchmark: this._benchmark
        }
    }

    get contracts() {
        return this._contracts;
    }

    contract(cid: string) {
        if (cid !== null) {
            let contract = this._contracts.find(function(contract) {
                                return contract.id === cid;
                            });
            if (contract !== undefined) return contract;
            return {};
        } else throw new Error('Invalid Contract ID');

    }

    users(organizationName: string ='') {
        if (!organizationName) return this._users;
        else {
            let org = this._organizations.find(function(org) {
                return org.name === organizationName;
            });
            if (org !== undefined) return org.users;
            return [];
        }
    }

    async build() {
        try {
            if (!this._built) {
                let python = await getPythonEnv();
                let orgs = this._organizations.length;
                // TODO - Get peers from orgs
                let peers = process.env.PEERS;
                let scriptPath = 'scripts/build_fabric.py';
                let channelNames = this._channels.map(c => c.name);
                let consortiums = this._channels.map(c => {
                    let channelOrgs = c.orgs;
                    let matchingOrgs = this._organizations.filter(entry => channelOrgs.includes(entry.name))
                    let orgIDs = matchingOrgs.map(o => o.id.slice(3));
                    return orgIDs.join(',')
                });
                let domain = this._owner.toLowerCase();
                let args = ['-O', `${orgs}`, '-p', `${peers}`, '-u', '1', '-o', `${Number(this._orderers) - 1}`, '-d', domain, '-n', domain,
                    '-C', ...channelNames, '-c', ...consortiums,
                    '--block', this._block.timeout, `${this._block.batch_size.max_messages}`, this._block.batch_size.max_bytes,
                    '--folder', `bc_${domain}`];
                // Containers left by a failed attempt hold their names, and their volumes hold old ledgers
                await this.removeContainers(python);
                logger.info(`function: Blockchain.build     command:    ${python} ${scriptPath} ${args.join(' ')}`);
                let result = await run(python, [scriptPath, ...args]);
                if (result.code === 0) {
                    //let user = new Client('benchmark_user', this._organizations[0].name, 'Benchmark');
                    //this._users.push(user);
                    this._users.forEach(function(this: Blockchain, user: Client) {
                        this.enroll(user).catch(function() {}); // already logged by enroll
                    }, this);
                    for (let i = 0; i < this._contracts.length; i++) {
                        let contract = this._contracts[i];
                        try {
                            await this.installContract(contract.channel, contract.name, contract.version, contract.belongsTo);
                        } catch (err) {
                            let index = containsObject(contract, this._contracts);
                            if (index > -1) {
                                this._contracts.splice(index, 1);
                            }
                        }
                    }
                    //this._users.pop();
                    this._built = true;
                } else {
                    throw Error(result.stderr.trim() || 'Build script failed. See the server log for details');
                }
            } 
            return this.info
        } catch (err: any) {
            throw new Error(err.message);
        }

    }

    // TODO - create method to generate channels ()

    private async removeContainers(python: string) {
        let scriptPath = 'scripts/remove_fabric.py';
        let args = ['-t', this._owner];
        logger.info(`function: Blockchain.removeContainers     command:    ${python} ${scriptPath} ${args.join(' ')}`);
        let result = await run(python, [scriptPath, ...args]);
        if (result.code !== 0) throw new Error(`Unable to remove containers: ${result.stderr}`);
    }

   async clean() {
        try {
            await this.removeContainers(await getPythonEnv());
            if (!removeBCFiles(this._owner)) throw new Error("Unable to remove blockchain files");
            return true;
        } catch (err: any) {
            logger.error(`function: Blockchain.clean    error: ${err.message}`);
            return false;
        }
   }

    async enroll(client: Client) {
        let enroll = new Enrollment();
        if (containsObject(client, this._users) && this._built) {
            throw new Error('User already exists');
        // INTRODUCE ELSE-IF TO CHECK UNIQUENESS OF USER ID REGARDLESS OF DEPARTMENT
        } else if (isUsernameExists(client, this._users) && this._built) {
            throw new Error('User ID already exists');
        } else {
            if (parseInt(client.org.replace(/\D/g, "")) > this._organizations.length) throw new Error('Organization does not exist')
            else {
                try {
                    // Get admin identity, enroll admin if not enrolled
                    let adminIdentity = await enroll.admin(new Admin('admin', client.org, 'adminpw'), this._owner);
                    await enroll.client(client, adminIdentity, this._owner);
                } catch (error) {
                    logger.error(`function: Blockchain.enroll   error: ${error}`);
                    throw new Error('Unable to enroll user. See the server log for details');
                }
            }
        }
    }

    async installContract(channel: string, name: string, version: string, belongsTo: string = '') {
        let contract = new Contract(channel, name, version, belongsTo);
        let known = this._contracts.some(c => c.id === contract.id);
        let cid: string = '';
        if (known && this._built) {
            throw new Error('Contract already installed.');
        }
        else {
            let python = await getPythonEnv();
            let orgs = this._organizations.length;
            // TODO - Get peers from orgs
            let peers = process.env.PEERS;
            let scriptPath = 'scripts/uploadCC.py';
            let channelNames = this._channels.map(c => c.name);
            let index = channelNames.indexOf(channel);
            if (index < 0) throw Error('Channel does not exists.');
            let consortiums = this._channels.map(c => {
                let channelOrgs = c.orgs;
                let matchingOrgs = this._organizations.filter(entry => channelOrgs.includes(entry.name))
                let orgIDs = matchingOrgs.map(o => o.id.slice(3));
                return orgIDs.join(',')
            });
            // Check which orgs I need to install the contract to
            
            let result: any;
            if (contract.belongsTo === "All") {
                let args = ['-O', `${orgs}`, '-p', `${peers}`, '-C', channel, '-c', consortiums[index], '-d', this._owner.toLowerCase(),
                    '-n', name + version[0], '-v', version, '--folder', `bc_${this._owner}`];
                logger.info(`function: Blockchain.installContract     command:    ${python} ${scriptPath} ${args.join(' ')}`);
                result = await run(python, [scriptPath, ...args]);
            } else {
                let orgID = this._organizations.filter(entry => entry.name === belongsTo)[0].id;
                let args = ['-O', `${orgs}`, '-p', `${peers}`, '-C', channel, '-c', consortiums[index], '-d', this._owner.toLowerCase(),
                    '-n', name + orgID.slice(-1), '-v', version, '-o', orgID.slice(-1), '--folder', `bc_${this._owner}`];
                logger.info(`function: Blockchain.installContract     command:    ${python} ${scriptPath} ${args.join(' ')}`);
                result = await run(python, [scriptPath, ...args]);
            }
            // The script prints Fabric's errors and still exits with 0
            if (result.code === 0 && result.stdout === "") cid = contract.id;
            else {
                let details = `${result.stdout}\n${result.stderr}`.trim();
                logger.error(`function: Blockchain.installContract     contract: ${name} ${version} error: ${details}`);
                throw Error(`The contract was not deployed. Fabric may keep the failed version, so try again with a new one (e.g., 2.0 after 1.0). ${details.slice(-1500)}`);
            }
        }
        if (!known) this._contracts.push(contract);
        // Wait for CC instantiation to complete
        return { cid };
    }

    async buildCaliper(channel: string) {
        let python = await getPythonEnv()
        let orgs = this._organizations.length;
        let peers = process.env.PEERS;
        let channelNames = this._channels.map(c => c.name);
        let index = channelNames.indexOf(channel);
        if (index < 0) throw Error('Channel does not exists.');
        let consortiums = this._channels.map(c => {
            let channelOrgs = c.orgs;
            let matchingOrgs = this._organizations.filter(entry => channelOrgs.includes(entry.name))
            let orgIDs = matchingOrgs.map(o => o.id.slice(3));
            return orgIDs.join(',')
        });
        let contracts = this._contracts.map(c => `${c.name},${c.version}`);
        let scriptPath = 'scripts/build_caliper.py';
        let args = ['-O', `${orgs}`, '-p', `${peers}`, '-C', channel, `${index + 1}`, '-c', consortiums[index],
            '-o', `${this._orderers}`, '-d', this._owner.toLowerCase(), '--contracts', ...contracts];
        logger.info(`function: Blockchain.buildCaliper     command:    ${python} ${scriptPath} ${args.join(' ')}`);
        let result = await run(python, [scriptPath, ...args]);
        if (result.code !== 0) throw Error(`Caliper Instantiation Failed with Error: ${result.stderr}`);
    }

    async evaluate(message: Message, endpoint: Endpoint, json=false) {
        try {
            const { contract, gateway } = await prepareEndpoint(endpoint, this._owner);
            let buffer = await contract.evaluateTransaction(message.method, JSON.stringify(message.args), JSON.stringify(message.data));
            await gateway.disconnect();
            if (json) return parseResult(buffer);
            else return buffer;
        } catch (err: any) {
            throw Error(err.message);
        }

    }

    async submit(message: Message, endpoint: Endpoint, json=false) {
        try {
            const { contract, gateway } = await prepareEndpoint(endpoint, this._owner);
            let buffer = await contract.submitTransaction(message.method, JSON.stringify(message.args), JSON.stringify(message.data));
            await gateway.disconnect();
            if (json) return parseResult(buffer);
            else return buffer;
        } catch (err: any) {
            throw Error(err.message);
        }

    }
}

module.exports.Blockchain = Blockchain;