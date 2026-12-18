// Figures of the analytics page, computed from the stored requests (Transactions collection).
// 'insert' requests write to the ledger, 'query' requests only read it.
const stats = require('simple-statistics');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const TYPES = ['insert', 'query'];

// Records hold no date, but their MongoDB IDs contain the time they were created
const timeOf = record => record._id.getTimestamp().getTime();

function isTimeZone(timeZone) {
    try {
        new Intl.DateTimeFormat('en', { timeZone });
        return true;
    } catch (err) {
        return false;
    }
}

// Returns time => '2026-01-31 18' in the given time zone
function localHour(timeZone) {
    const format = new Intl.DateTimeFormat('en', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit'
    });
    const known = new Map();
    return time => {
        const slot = Math.floor(time / (15 * 60 * 1000)); // the smallest time zone step
        if (!known.has(slot)) {
            const part = Object.fromEntries(format.formatToParts(time).map(p => [p.type, p.value]));
            known.set(slot, `${part.year}-${part.month}-${part.day} ${part.hour}`);
        }
        return known.get(slot);
    };
}

// Counts requests and keeps the durations of those that succeeded
class Tally {
    constructor() {
        this.count = { insert: 0, query: 0 };
        this.failed = 0;
        this.times = { insert: [], query: [] };
        this.last = null;
    }

    add(record, time) {
        this.count[record.type]++;
        if (record.exceptionRaised) this.failed++;
        else this.times[record.type].push(record.inTransit);
        if (this.last === null || time > this.last) this.last = time;
    }

    get counts() {
        return { ...this.count, failed: this.failed };
    }

    average(type) {
        return this.times[type].length > 0 ? stats.mean(this.times[type]) : null;
    }

    speed(type) {
        if (this.times[type].length === 0) return null;
        const sorted = [...this.times[type]].sort((a, b) => a - b);
        return {
            average: stats.mean(sorted), median: stats.quantileSorted(sorted, 0.5),
            p95: stats.quantileSorted(sorted, 0.95), slowest: sorted[sorted.length - 1]
        };
    }
}

// Tallies by a composite key. Contract IDs repeat across blockchains, so every key starts with `bid`
class Groups {
    constructor() {
        this.map = new Map();
    }

    get(...key) {
        const id = JSON.stringify(key);
        if (!this.map.has(id)) this.map.set(id, { key, tally: new Tally() });
        return this.map.get(id);
    }

    has(...key) {
        return this.map.has(JSON.stringify(key));
    }

    rows(describe) {
        return [...this.map.values()].map(({ key, tally }) => ({
            ...describe(key), ...tally.counts, averageInsert: tally.average('insert'), averageQuery: tally.average('query'),
            last: tally.last
        })).sort((a, b) => (b.insert + b.query) - (a.insert + a.query));
    }
}

/**
 * records:  (async) iterable of requests, at least those of the last `days` days
 * chains:   [{ id, owner, contracts, users: [{ enrollmentID, org }] }] to report on
 * accounts: [{ username, chain }], to name the login of each blockchain user
 * days:     days to cover, counting today. 1 covers the last 24 hours, and 0 everything
 */
async function analyze(records, { chains, accounts, days, timeZone, now = Date.now() }) {
    const hourOf = localHour(timeZone);
    const firstHour = days === 1 ? hourOf(now - 23 * HOUR) : (days > 1 ? hourOf(now - (days - 1) * DAY).slice(0, 10) : '');

    const total = new Tally();
    const byHour = new Groups(), users = new Groups(), contracts = new Groups(), methods = new Groups();
    const hours = Array(24).fill(0);
    const usersOf = new Map(); // contract => users who ran it
    let first = null, unattributed = 0;

    for await (const record of records) {
        const time = timeOf(record);
        const hour = hourOf(time);
        if (hour < firstHour || !TYPES.includes(record.type)) continue;
        const { bid, cid, requestor } = record;

        first = first === null ? time : Math.min(first, time);
        hours[Number(hour.slice(-2))]++;
        total.add(record, time);
        byHour.get(hour).tally.add(record, time);
        methods.get(bid, cid, record.endpoint, record.type).tally.add(record, time);

        const contract = contracts.get(bid, cid);
        contract.tally.add(record, time);
        if (requestor) {
            users.get(bid, requestor, record.account || null).tally.add(record, time);
            const id = JSON.stringify(contract.key);
            usersOf.set(id, (usersOf.get(id) || new Set()).add(requestor));
        } else unattributed++;
    }

    const active = new Set([...users.map.values()].map(({ key }) => JSON.stringify(key.slice(0, 2))));
    const chainOf = new Map(chains.map(c => [c.id, c]));
    const ownerOf = bid => chainOf.has(bid) ? chainOf.get(bid).owner : null; // null once removed
    const contractOf = (bid, cid) => chainOf.has(bid) ? chainOf.get(bid).contracts.find(c => c.id === cid) : undefined;
    const contractName = (bid, cid) => {
        const contract = contractOf(bid, cid);
        return contract ? `${contract.name} ${contract.version}` : null;
    };

    // Contracts and users without activity are listed too
    let deployed = 0, registered = 0, usedContracts = 0, activeUsers = 0;
    const orgs = new Map();
    for (const chain of chains) {
        for (const contract of chain.contracts) {
            deployed++;
            if (contracts.has(chain.id, contract.id)) usedContracts++;
            else contracts.get(chain.id, contract.id);
        }
        for (const user of chain.users) {
            registered++;
            orgs.set(JSON.stringify([chain.id, user.enrollmentID]), user.org);
            if (active.has(JSON.stringify([chain.id, user.enrollmentID]))) {
                activeUsers++;
                continue;
            }
            const login = accounts.find(a => a.chain && a.chain.bid === chain.id && a.chain.enrollmentID === user.enrollmentID);
            users.get(chain.id, user.enrollmentID, login ? login.username : null);
        }
    }

    return {
        totals: {
            ...total.counts, speed: { insert: total.speed('insert'), query: total.speed('query') },
            activeUsers, users: registered, contracts: deployed, usedContracts,
            blockchains: chains.length, unattributed
        },
        timeline: timeline(byHour, { days, first, now, hourOf, firstHour }),
        hours,
        users: users.rows(([bid, user, account]) => ({ blockchain: ownerOf(bid), user, account, org: orgs.get(JSON.stringify([bid, user])) || null })),
        contracts: contracts.rows(([bid, cid]) => {
            const contract = contractOf(bid, cid);
            return {
                bid, cid, blockchain: ownerOf(bid), contract: contractName(bid, cid), channel: contract ? contract.channel : null,
                owner: contract ? contract.owner || null : null, users: (usersOf.get(JSON.stringify([bid, cid])) || []).size || 0
            };
        }),
        methods: methods.rows(([bid, cid, method, type]) => ({ blockchain: ownerOf(bid), contract: contractName(bid, cid), method, type }))
    };
}

// One point per hour, day or month, including those without activity
function timeline(byHour, { days, first, now, hourOf, firstHour }) {
    if (first === null) return { unit: 'day', points: [] };
    let unit = 'day';
    if (days === 1) unit = 'hour';
    else if ((days === 0 ? (now - first) / DAY : days) > 92) unit = 'month';
    const length = { hour: 13, day: 10, month: 7 }[unit];

    const points = new Map();
    const start = days === 0 ? first : now - (days === 1 ? DAY : days * DAY);
    for (let time = start; time < now + HOUR; time += HOUR) {
        const hour = hourOf(Math.min(time, now));
        if (hour >= firstHour) points.set(hour.slice(0, length), new Tally());
    }
    for (const { key: [hour], tally } of byHour.map.values()) {
        const key = hour.slice(0, length);
        if (!points.has(key)) points.set(key, new Tally());
        const point = points.get(key);
        for (const type of TYPES) {
            point.count[type] += tally.count[type];
            point.times[type] = point.times[type].concat(tally.times[type]);
        }
        point.failed += tally.failed;
    }
    return {
        unit, points: [...points].sort(([a], [b]) => a < b ? -1 : 1).map(([start, tally]) => ({
            start, ...tally.counts, averageInsert: tally.average('insert'), averageQuery: tally.average('query')
        }))
    };
}

module.exports = { analyze, isTimeZone, DAY };
