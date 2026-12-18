'use strict';

const report = document.getElementById('report');
const period = document.getElementById('days');
const blockchain = document.getElementById('bid');
const refresh = document.getElementById('refresh');

// Colors belong to the kind of request, in every chart
const WRITES = { name: 'Transactions', color: 'var(--series-1)' };
const READS = { name: 'Queries', color: 'var(--series-2)' };

const formatCount = value => value.toLocaleString();
const formatTime = ms => {
    if (ms === null) return '–';
    const digits = ms < 10000 ? 2 : 1;
    return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })} s`;
};
const formatTimeTick = ms => ms < 1000 ? `${ms} ms` : `${(ms / 1000).toLocaleString()} s`;
const formatShare = (part, whole) => {
    const share = 100 * part / whole;
    // Never rounds a few failures away
    return `${(share > 99 ? Math.floor(share * 10) / 10 : Math.round(share * 10) / 10).toLocaleString()}%`;
};
const formatDate = time => {
    const date = new Date(time);
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    return date.toLocaleString(undefined, { year, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const formatHour = hour => new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric' });

// `start` is '2026-01-31 18', '2026-01-31' or '2026-01', already in local time
function formatStart(start, unit, long = false) {
    const [year, month, day = 1, hour = 0] = start.split(/[- ]/).map(Number);
    const date = new Date(year, month - 1, day, hour);
    if (unit === 'month') return date.toLocaleDateString(undefined, { month: long ? 'long' : 'short', year: 'numeric' });
    if (unit === 'hour') return long ? date.toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }) : formatHour(hour);
    return date.toLocaleDateString(undefined, long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

/* Charts */

const HEIGHT = 240, TOP = 12, BOTTOM = 28;

function svg(tag, attributes = {}, ...children) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
}

// Round numbers from 0 to at least `max`
function ticksFor(max, whole) {
    const rough = Math.max(max, whole ? 4 : 1) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    let step = [1, 2, 2.5, 5, 10].map(n => n * power).find(s => s >= rough * (1 - 1e-9));
    if (whole) step = Math.ceil(step);
    const ticks = [0];
    while (ticks[ticks.length - 1] < max || ticks.length < 2) ticks.push(ticks.length * step);
    return ticks;
}

// Column with a rounded top, or a square one for the lower parts of a stack
function column(x, y, width, height, rounded) {
    const r = rounded ? Math.min(4, width / 2, height) : 0;
    return `M${x},${y + height}V${y + r}q0,${-r} ${r},${-r}H${x + width - r}q${r},0 ${r},${r}V${y + height}Z`;
}

/**
 * type:   'columns' (stacked) or 'lines'
 * points: [{ label, title, values: [one per series, null when there is no data] }]
 * Every chart has a readout on hover and with the arrow keys, and a table with its values.
 */
function chart({ title, note, type, series, points, format, formatTick = format, whole = false, heading }) {
    const plot = el('div', { class: 'plot' });
    const tip = el('div', { class: 'tip', hidden: true });
    const live = el('div', { class: 'sr-only', 'aria-live': 'polite' });
    const height = HEIGHT - TOP - BOTTOM;
    const stacked = type === 'columns';

    const max = Math.max(0, ...points.map(p => stacked ? p.values.reduce((a, b) => a + b, 0) : Math.max(...p.values)));
    const ticks = ticksFor(max, whole);
    const y = value => TOP + height - value / ticks[ticks.length - 1] * height;

    function draw() {
        const width = plot.clientWidth;
        const left = 12 + 7 * Math.max(...ticks.map(t => formatTick(t).length));
        const band = (width - left - 8) / points.length;
        const center = i => left + band * (i + .5);
        const root = svg('svg', {
            width, height: HEIGHT, role: 'img', tabindex: 0, 'aria-label': `${title}. Use the left and right arrow keys to read the values.`
        });

        const marker = stacked
            ? svg('rect', { y: TOP, width: band, height, class: 'hover-band', visibility: 'hidden' })
            : svg('line', { y1: TOP, y2: TOP + height, class: 'crosshair', visibility: 'hidden' });
        root.append(marker);
        for (const tick of ticks) {
            root.append(svg('line', { x1: left, x2: width - 8, y1: y(tick), y2: y(tick), class: tick === 0 ? 'axis' : 'gridline' }),
                svg('text', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, formatTick(tick)));
        }

        // As many labels as fit, counting back from the latest one
        const longest = Math.max(...points.map(p => p.label.length)) * 7;
        const every = Math.ceil((longest + 14) / band);
        points.forEach((point, i) => {
            if ((points.length - 1 - i) % every !== 0) return;
            const x = Math.min(center(i), width - point.label.length * 3.5);
            root.append(svg('text', { x, y: HEIGHT - 8, 'text-anchor': 'middle' }, point.label));
        });

        if (stacked) drawColumns(root, center, band);
        else drawLines(root, center, band);

        let selected = null;
        function select(i, announce = false) {
            selected = i;
            marker.setAttribute('visibility', i === null ? 'hidden' : 'visible');
            tip.hidden = i === null;
            if (i === null) return;
            if (stacked) marker.setAttribute('x', center(i) - band / 2);
            else ['x1', 'x2'].forEach(x => marker.setAttribute(x, center(i)));
            const point = points[i];
            tip.replaceChildren(el('div', { class: 'tip-title' }, point.title), ...series.map((s, n) =>
                el('div', { class: 'tip-row' }, el('span', { class: 'key-line', style: `background: ${s.color}` }),
                    el('strong', {}, point.values[n] === null ? 'None' : format(point.values[n])), el('span', {}, s.name))));
            const space = tip.offsetWidth + 14;
            tip.style.left = `${Math.max(0, center(i) + space > width ? center(i) - space : center(i) + 14)}px`;
            if (announce) live.textContent = `${point.title}: ${series.map((s, n) => `${s.name} ${point.values[n] === null ? 'none' : format(point.values[n])}`).join(', ')}`;
        }
        const clamp = i => Math.max(0, Math.min(points.length - 1, i));
        root.addEventListener('pointermove', e => select(clamp(Math.floor((e.clientX - root.getBoundingClientRect().left - left) / band))));
        root.addEventListener('pointerleave', () => select(null));
        root.addEventListener('blur', () => select(null));
        root.addEventListener('keydown', e => {
            if (e.key === 'Escape') select(null);
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!step) return;
            e.preventDefault();
            select(selected === null ? points.length - 1 : clamp(selected + step), true);
        });
        tip.hidden = true;
        plot.replaceChildren(root, tip);
    }

    function drawColumns(root, center, band) {
        const size = Math.max(1, Math.min(24, band * .7));
        points.forEach((point, i) => {
            const top = point.values.reduce((last, value, s) => value > 0 ? s : last, -1);
            let sum = 0;
            point.values.forEach((value, s) => {
                if (value === 0) return;
                const base = y(sum), end = y(sum += value);
                const gap = s === top ? 0 : Math.min(2, (base - end) / 2); // separates it from the part above
                root.append(svg('path', { d: column(center(i) - size / 2, end + gap, size, base - end - gap, s === top), style: `fill: ${series[s].color}` }));
            });
        });
    }

    function drawLines(root, center, band) {
        series.forEach((line, s) => {
            const has = i => points[i] !== undefined && points[i].values[s] !== null;
            const dots = [];
            let path = '';
            points.forEach((point, i) => {
                if (!has(i)) return;
                path += `${has(i - 1) ? 'L' : 'M'}${center(i)},${y(point.values[s])}`;
                // Dots need room, but without neighbors there is no line to see
                if (band >= 24 || !(has(i - 1) || has(i + 1))) {
                    dots.push(svg('circle', { cx: center(i), cy: y(point.values[s]), r: 4, class: 'dot', style: `fill: ${line.color}` }));
                }
            });
            root.append(svg('path', { d: path, class: 'line', style: `stroke: ${line.color}` }), ...dots);
        });
    }

    let drawn = 0;
    new ResizeObserver(() => {
        if (plot.clientWidth === drawn) return;
        drawn = plot.clientWidth;
        if (drawn > 0) draw();
    }).observe(plot);

    return el('section', { class: 'card' },
        el('h2', {}, title), note && el('p', { class: 'muted' }, note),
        // Left empty for a single series, so that charts side by side line up
        el('div', { class: 'legend' }, series.length > 1 && series.map(s =>
            el('span', {}, el('span', { class: stacked ? 'key-box' : 'key-line', style: `background: ${s.color}` }), s.name))),
        plot, live,
        el('details', {}, el('summary', {}, 'Show as a table'), tableView(points, [
            { label: heading, value: p => p.title },
            ...series.map((s, n) => ({ label: s.name, number: true, value: p => p.values[n] === null ? '–' : format(p.values[n]) }))
        ])));
}

/* Report */

const tile = (label, value, detail) => el('div', { class: 'tile' }, el('dt', {}, label), el('dd', {}, el('strong', {}, value), el('span', {}, detail)));

function tiles(t) {
    const requests = t.insert + t.query;
    const { insert, query } = t.speed;
    return el('dl', { class: 'tiles' },
        tile('Transactions', formatCount(t.insert), 'Write to the ledger'),
        tile('Queries', formatCount(t.query), 'Only read the ledger'),
        tile('Average transaction time', formatTime(insert && insert.average), insert ? `Median ${formatTime(insert.median)}` : 'None succeeded'),
        tile('Average query time', formatTime(query && query.average), query ? `Median ${formatTime(query.median)}` : 'None succeeded'),
        tile('Success rate', requests > 0 ? formatShare(requests - t.failed, requests) : '–', `${formatCount(t.failed)} failed`),
        tile('Active users', formatCount(t.activeUsers), `Of ${formatCount(t.users)} blockchain users`),
        tile('Contracts deployed', formatCount(t.contracts), `${formatCount(t.usedContracts)} used in this period`),
        tile('Blockchains', formatCount(t.blockchains), blockchain.value ? 'Selected above' : 'Currently registered'));
}

const section = (title, note, ...content) => el('section', { class: 'block' }, el('h2', {}, title), note && el('p', { class: 'muted' }, note), ...content);
const faded = text => el('span', { class: 'muted' }, text);
const chainName = row => row.blockchain === null ? faded('Removed') : row.blockchain;
const count = (label, key) => ({ label, number: true, value: row => formatCount(row[key]) });

function speedTable(speed) {
    const rows = [[WRITES, speed.insert], [READS, speed.query]].filter(([, s]) => s !== null);
    return section('Response times', 'Successful requests only, from when the server receives one until the blockchain answers. 95% were at least as fast as the 95th percentile.',
        tableView(rows, [
            { label: 'Type', value: ([type]) => type.name },
            ...[['average', 'Average'], ['median', 'Median'], ['p95', '95th percentile'], ['slowest', 'Slowest']]
                .map(([key, label]) => ({ label, number: true, value: ([, s]) => formatTime(s[key]) }))
        ], { empty: 'No successful requests in this period.' }));
}

function usersTable(users) {
    return section('Who is using it', 'One row per blockchain user and login. A user has another row if an admin also ran requests as them.',
        tableView(users, [
            { label: 'User', value: u => u.user },
            { label: 'Login', value: u => u.account || faded('None') },
            { label: 'Blockchain', value: u => u.org ? `${u.blockchain}, ${u.org}` : chainName(u) },
            count('Transactions', 'insert'), count('Queries', 'query'), count('Failed', 'failed'),
            { label: 'Average transaction', number: true, value: u => formatTime(u.averageInsert) },
            { label: 'Last active', value: u => u.last === null ? faded('No activity') : formatDate(u.last) }
        ], { empty: 'No blockchain users yet.', filter: u => [u.user, u.account, u.blockchain, u.org].join(' '), placeholder: 'Search by user, login or blockchain' }));
}

function contractsTable(contracts) {
    return section('Contracts', null,
        tableView(contracts, [
            { label: 'Contract', value: c => c.contract === null ? faded('Removed contract') : el('a', { href: pageUrl('/contract', { bid: c.bid, cid: c.cid }) }, c.contract) },
            { label: 'Deployed by', value: c => c.owner || (c.contract === null ? '' : 'Admin') },
            { label: 'Blockchain', value: c => c.channel ? `${c.blockchain}, ${c.channel}` : chainName(c) },
            count('Transactions', 'insert'), count('Queries', 'query'), count('Failed', 'failed'), count('Users', 'users'),
            { label: 'Average transaction', number: true, value: c => formatTime(c.averageInsert) },
            { label: 'Last used', value: c => c.last === null ? faded('Not used') : formatDate(c.last) }
        ], { empty: 'No contracts yet.', filter: c => [c.contract, c.owner, c.blockchain, c.channel].join(' '), placeholder: 'Search by contract, user or blockchain' }));
}

function methodsTable(methods) {
    return section('Contract methods', null,
        tableView(methods, [
            { label: 'Method', value: m => m.method },
            { label: 'Contract', value: m => m.contract === null ? faded('Removed contract') : m.contract },
            { label: 'Blockchain', value: chainName },
            { label: 'Type', value: m => m.type === 'insert' ? 'Transaction' : 'Query' },
            { label: 'Runs', number: true, value: m => formatCount(m[m.type]) },
            { label: 'Failed', number: true, value: m => m.failed === 0 ? '0' : `${formatCount(m.failed)} (${formatShare(m.failed, m[m.type])})` },
            { label: 'Average time', number: true, value: m => formatTime(m.type === 'insert' ? m.averageInsert : m.averageQuery) }
        ], { filter: m => [m.method, m.contract, m.blockchain].join(' '), placeholder: 'Search by method or contract' }));
}

function charts({ timeline: { unit, points }, hours }) {
    const at = (point, values) => ({ label: formatStart(point.start, unit), title: formatStart(point.start, unit, true), values });
    const heading = { hour: 'Hour', day: 'Day', month: 'Month' }[unit];
    return [
        chart({
            title: `Requests per ${unit}`, type: 'columns', series: [WRITES, READS], format: formatCount, whole: true, heading,
            points: points.map(p => at(p, [p.insert, p.query]))
        }),
        el('div', { class: 'card-pair' },
            chart({
                title: `Average time per ${unit}`, note: 'Successful requests only.', type: 'lines', series: [WRITES, READS], format: formatTime, formatTick: formatTimeTick, heading,
                points: points.map(p => at(p, [p.averageInsert, p.averageQuery]))
            }),
            chart({
                title: 'Busiest hours', note: 'All requests by time of day, in your time zone.', type: 'columns', series: [{ name: 'Requests', color: 'var(--neutral)' }],
                format: formatCount, whole: true, heading: 'Hour', points: hours.map((n, hour) => ({ label: formatHour(hour), title: formatHour(hour), values: [n] }))
            }))
    ];
}

function build(data) {
    const { totals } = data;
    const any = totals.insert + totals.query > 0;
    return el('div', {}, tiles(totals),
        totals.unattributed > 0 && el('div', { class: 'notice' },
            `The sender of ${formatCount(totals.unattributed)} of these requests is unknown, because it was not recorded yet. They count in every figure except the users.`),
        any ? [...charts(data), speedTable(totals.speed)] : stateBox('No requests in this period.'),
        usersTable(data.users), contractsTable(data.contracts), any && methodsTable(data.methods));
}

let latest = 0;
async function load() {
    const turn = ++latest; // a slow answer must not replace a newer one
    const params = { days: period.value, bid: blockchain.value };
    history.replaceState(null, '', pageUrl('/analytics', params));
    if (!report.hasChildNodes()) report.append(stateBox('Loading…'));
    report.classList.add('loading');
    let content;
    try {
        const data = await api(pageUrl('/metrics', { ...params, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }));
        if (turn !== latest) return;
        blockchain.replaceChildren(el('option', { value: '' }, 'All blockchains'), ...data.blockchains.map(c => el('option', { value: c.id }, c.owner)));
        blockchain.value = params.bid;
        content = build(data);
    } catch (err) {
        if (turn !== latest) return;
        content = stateBox(el('p', {}, err.message), el('button', { class: 'btn', onclick: load }, 'Try again'));
    }
    report.classList.remove('loading');
    report.replaceChildren(content);
}

// The filters live in the address, so a view can be bookmarked
const query = new URLSearchParams(location.search);
if ([...period.options].some(o => o.value === query.get('days'))) period.value = query.get('days');
if (query.get('bid')) blockchain.append(el('option', { value: query.get('bid'), selected: true }, 'Selected blockchain')); // named once loaded
period.addEventListener('change', load);
blockchain.addEventListener('change', load);
refresh.addEventListener('click', () => withBusy(refresh, 'Refreshing…', load));
load();
