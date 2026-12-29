// ==========================================
// PORCHLIGHT BACKEND
// Express + Playwright + axe-core + SQLite
// ==========================================

// SECTION 1: IMPORTS

const express = require('express');
const cors = require('cors');
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const dns = require('node:dns').promises;
const net = require('node:net');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const {
    saveScan,
    getScanHistory,
    getScanById,
    clearScanHistory
} = require('./db');


// ==========================================
// SECTION 2: SERVER CONFIGURATION
// ==========================================

const app = express();

const PORT = process.env.PORT || 3001;

const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.RENDER === 'true';

let scanInProgress = false;

// Public websites are supported by default.
// Approved-only mode is optional.

const approvedOnly = process.env.SCAN_MODE === 'approved';

const demoHosts = new Set(
    (process.env.SCAN_ALLOWED_HOSTS || 'example.com,www.example.com')
        .split(',')
        .map(value => {
            try {
                const input = value.trim().replace(/^["']|["']$/g, '');

                if (!input) return '';

                const parsed = new URL(
                    input.includes('://')
                        ? input
                        : 'https://' + input
                );

                if (
                    !['http:', 'https:'].includes(parsed.protocol) ||
                    parsed.username ||
                    parsed.password ||
                    parsed.port
                ) {
                    return '';
                }

                return parsed.hostname
                    .toLowerCase()
                    .replace(/\.$/, '');

            } catch {
                return '';
            }
        })
        .filter(Boolean)
);

function isApprovedHost(url) {
    return !approvedOnly || demoHosts.has(
        url.hostname.toLowerCase().replace(/\.$/, '')
    );
}


// ==========================================
// SECTION 3: CORS
// ==========================================

const allowedOrigins = (
    process.env.FRONTEND_URL || 'http://localhost:5173'
)
    .split(',')
    .map(origin => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {

        if (
            !origin ||
            allowedOrigins.includes(origin) ||
            (
                !isProduction &&
                /^http:\/\/(localhost|127\.0\.0\.1):517[3-9]$/.test(origin)
            )
        ) {
            return callback(null, true);
        }

        return callback(
            new Error('Origin not allowed by CORS')
        );
    }
}));

app.use(express.json({ limit: '1mb' }));


// ==========================================
// SECTION 4: IPv4 SECURITY VALIDATION
// ==========================================

function isPrivateIPv4(ip) {

    const parts = ip.split('.').map(Number);

    if (
        parts.length !== 4 ||
        parts.some(part =>
            !Number.isInteger(part) ||
            part < 0 ||
            part > 255
        )
    ) {
        return true;
    }

    const [a, b, c] = parts;

    return (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        a >= 224 ||

        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0) ||
        (a === 192 && b === 2) ||
        (a === 192 && b === 88 && c === 99) ||
        (a === 198 && (b === 18 || b === 19)) ||
        (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113)
    );
}


// ==========================================
// SECTION 5: IPv6 SECURITY VALIDATION
// ==========================================

function isPublicIPv6(ip) {

    if (!net.isIPv6(ip)) return false;

    try {

        let address = ip.toLowerCase();

        // Convert embedded IPv4 addresses.

        if (address.includes('.')) {

            const lastColon = address.lastIndexOf(':');
            const ipv4 = address.slice(lastColon + 1);
            const parts = ipv4.split('.').map(Number);

            if (
                parts.length !== 4 ||
                parts.some(n =>
                    !Number.isInteger(n) || n < 0 || n > 255
                )
            ) {
                return false;
            }

            const first = (
                (parts[0] << 8) | parts[1]
            ).toString(16);

            const second = (
                (parts[2] << 8) | parts[3]
            ).toString(16);

            address =
                address.slice(0, lastColon + 1) +
                first + ':' + second;
        }

        const halves = address.split('::');

        let groups;

        if (halves.length === 2) {

            const left = halves[0]
                ? halves[0].split(':')
                : [];

            const right = halves[1]
                ? halves[1].split(':')
                : [];

            const missing = 8 - left.length - right.length;

            if (missing < 1) return false;

            groups = [
                ...left,
                ...Array(missing).fill('0'),
                ...right
            ];

        } else {

            groups = address.split(':');
        }

        if (groups.length !== 8) return false;

        const numbers = groups.map(group =>
            parseInt(group || '0', 16)
        );

        if (
            numbers.some(n =>
                !Number.isInteger(n) ||
                n < 0 ||
                n > 65535
            )
        ) {
            return false;
        }

        const first = numbers[0];
        const second = numbers[1];

        // Only allow global unicast IPv6 addresses.

        if ((first & 0xe000) !== 0x2000) return false;

        if (first === 0x2001 && second === 0x0db8) return false;

        if (first === 0x2001 && second === 0x0002) return false;

        if (
            first === 0x2001 &&
            second >= 0x0010 &&
            second <= 0x001f
        ) {
            return false;
        }

        if (first === 0x2002 || first === 0x3fff) return false;

        if (first === 0x2001 && second < 0x0200) return false;

        return true;

    } catch {

        return false;
    }
}


// ==========================================
// SECTION 6: WEBSITE VALIDATION
// ==========================================

function isAllowedWebUrl(url) {

    const hostname = url.hostname
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '');

    return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        (!url.port || ['80', '443'].includes(url.port)) &&
        !!hostname &&
        hostname !== 'localhost' &&
        !hostname.endsWith('.localhost') &&
        !hostname.endsWith('.local') &&
        !hostname.endsWith('.internal') &&
        !hostname.endsWith('.home.arpa')
    );
}

function isPublicIP(address) {

    if (net.isIPv4(address)) {
        return !isPrivateIPv4(address);
    }

    return net.isIPv6(address) && isPublicIPv6(address);
}


// Resolve and validate the website's IP addresses.

async function getPublicAddresses(url) {

    if (!isAllowedWebUrl(url)) {

        throw Object.assign(
            new Error('Only public HTTP/HTTPS addresses are supported.'),
            { code: 'UNSAFE_URL' }
        );
    }

    const hostname = url.hostname
        .toLowerCase()
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '');

    let addresses;

    if (net.isIP(hostname)) {

        addresses = [{
            address: hostname,
            family: net.isIP(hostname)
        }];

    } else {

        let timeout;

        try {

            addresses = await Promise.race([

                dns.lookup(hostname, { all: true }),

                new Promise((_, reject) => {
                    timeout = setTimeout(() => {
                        reject(new Error('DNS lookup timed out.'));
                    }, 5000);
                })

            ]);

        } finally {

            clearTimeout(timeout);
        }
    }

    if (
        !addresses.length ||
        !addresses.every(item => isPublicIP(item.address))
    ) {

        throw Object.assign(
            new Error('The destination is not publicly routable.'),
            { code: 'UNSAFE_URL' }
        );
    }

    // Prefer IPv4 where both protocols are available.

    return addresses.sort((a, b) => a.family - b.family);
}

async function isSafeWebsite(url) {

    try {

        await getPublicAddresses(url);

        return true;

    } catch {

        return false;
    }
}


// ==========================================
// SECTION 7: RESTRICTED BROWSER PROXY
// ==========================================

// Browser connections use checked numerical IP addresses.
// This reduces DNS-rebinding and private-network risks.
// It is not a replacement for network-level isolation.

function proxyHeaders(headers) {

    const result = { ...headers };

    const nominated = String(result.connection || '')
        .split(',')
        .map(value => value.trim().toLowerCase());

    for (const name of [
        ...nominated,
        'connection',
        'proxy-connection',
        'proxy-authenticate',
        'proxy-authorization',
        'keep-alive',
        'upgrade',
        'te',
        'trailer',
        'transfer-encoding'
    ]) {

        delete result[name];
    }

    return result;
}

async function startAuditProxy() {

    const sockets = new Set();

    const maxBytes = 64 * 1024 * 1024;

    let bytes = 0;
    let closed = false;

    function track(socket) {

        sockets.add(socket);

        socket.once('close', () => sockets.delete(socket));

        socket.on('error', () => socket.destroy());

        socket.setTimeout(25000, () => socket.destroy());

        return socket;
    }

    function countTraffic(stream, onLimit) {

        stream.on('data', chunk => {

            bytes += chunk.length;

            if (bytes > maxBytes) {

                onLimit();

                for (const socket of sockets) {
                    socket.destroy();
                }
            }
        });
    }

    function denyTunnel(socket, status = 403) {

        if (!socket.destroyed) {

            socket.end(
                'HTTP/1.1 ' + status + ' ' +
                (status === 403 ? 'Forbidden' : 'Bad Gateway') +
                '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
            );
        }
    }

    // Handle HTTP requests.

    const server = http.createServer(async (req, res) => {

        try {

            const target = new URL(req.url);

            if (target.protocol !== 'http:') {
                throw new Error('Unsupported proxy request.');
            }

            const addresses = await getPublicAddresses(target);

            if (closed || req.destroyed || res.destroyed) return;

            const address = addresses[0];

            const headers = proxyHeaders(req.headers);

            headers.host = target.host;

            const upstream = http.request({

                hostname: address.address,
                family: address.family,
                port: Number(target.port || 80),
                method: req.method,
                path: target.pathname + target.search,
                headers,
                agent: false

            }, incoming => {

                res.writeHead(
                    incoming.statusCode || 502,
                    proxyHeaders(incoming.headers)
                );

                incoming.on('error', () => res.destroy());

                countTraffic(incoming, () => upstream.destroy());

                incoming.pipe(res);
            });

            upstream.on('socket', track);

            upstream.setTimeout(
                25000,
                () => upstream.destroy()
            );

            upstream.on('error', () => {

                if (!res.headersSent) res.writeHead(502);

                res.end();
            });

            req.on('aborted', () => upstream.destroy());

            res.on('close', () => upstream.destroy());

            countTraffic(req, () => upstream.destroy());

            req.pipe(upstream);

        } catch {

            if (!res.headersSent) res.writeHead(403);

            res.end();
        }
    });

    // Handle encrypted HTTPS connections.

    server.on('connect', async (req, client, head) => {

        client.pause();

        try {

            const target = new URL('https://' + req.url);

            if (
                target.pathname !== '/' ||
                target.search ||
                target.hash ||
                target.username ||
                target.password ||
                Number(target.port || 443) !== 443
            ) {

                return denyTunnel(client);
            }

            const addresses = await getPublicAddresses(target);

            if (closed || client.destroyed) return;

            const address = addresses[0];

            const upstream = track(net.connect({

                host: address.address,
                family: address.family,
                port: 443
            }));

            let connected = false;

            upstream.once('connect', () => {

                if (client.destroyed) return upstream.destroy();

                connected = true;

                client.write(
                    'HTTP/1.1 200 Connection Established\r\n\r\n'
                );

                if (head.length) upstream.write(head);

                countTraffic(client, () => upstream.destroy());

                countTraffic(upstream, () => client.destroy());

                client.pipe(upstream);

                upstream.pipe(client);

                client.resume();
            });

            upstream.on('error', () => {

                if (!connected) denyTunnel(client, 502);

                else client.destroy();
            });

            client.once('close', () => upstream.destroy());

            upstream.once('close', () => {

                if (connected) client.destroy();
            });

        } catch {

            denyTunnel(client);
        }
    });

    server.on('connection', track);

    server.on('upgrade', (_req, socket) => socket.destroy());

    server.maxConnections = 100;
    server.requestTimeout = 30000;
    server.headersTimeout = 10000;

    // Bind privately so the proxy is not publicly accessible.

    await new Promise((resolve, reject) => {

        server.once('error', reject);

        server.listen(0, '127.0.0.1', () => {

            server.removeListener('error', reject);

            resolve();
        });
    });

    return {

        url: 'http://127.0.0.1:' + server.address().port,

        close() {

            closed = true;

            for (const socket of sockets) {

                socket.destroy();
            }

            return new Promise(resolve => server.close(resolve));
        }
    };
}


// ==========================================
// SECTION 8: HEALTH CHECK
// ==========================================

app.get('/', (req, res) => {

    res.send('Porchlight backend is running!');
});

app.get('/health', (req, res) => {

    res.json({

        success: true,
        message: 'Porchlight backend is healthy',

        visualEvidenceVersion: 2,
        historyControlsVersion: 2,
        scannerVersion: 3,

        scanMode: approvedOnly ? 'approved' : 'public',

        networkProtection: 'pinned-egress-proxy'
    });
});


// ==========================================
// SECTION 9: GET SCAN HISTORY
// ==========================================

app.get('/api/history', (req, res) => {

    res.set('Cache-Control', 'no-store');

    try {

        const history = getScanHistory();

        res.json({

            success: true,
            total: history.length,
            history
        });

    } catch (error) {

        console.error('History retrieval error:', error);

        res.status(500).json({

            success: false,
            message: 'Could not retrieve scan history.'
        });
    }
});


// ==========================================
// SECTION 10: CLEAR SCAN HISTORY
// ==========================================

// Permanent deletion is local only.
// The deployed frontend can hide previous reports
// without deleting other visitors' shared history.

app.delete('/api/history', (req, res) => {

    res.set('Cache-Control', 'no-store');

    const localRequest = [
        '127.0.0.1',
        '::1',
        '::ffff:127.0.0.1'
    ].includes(req.socket.remoteAddress);

    if (isProduction || !localRequest) {

        return res.status(403).json({

            success: false,

            message:
                'Clearing saved audits is available only on localhost in development.'
        });
    }

    if (scanInProgress) {

        return res.status(409).json({

            success: false,

            message:
                'Wait for the current audit to finish before clearing history.'
        });
    }

    try {

        const deleted = clearScanHistory();

        return res.json({

            success: true,
            deleted
        });

    } catch (error) {

        console.error('Could not clear scan history:', error.message);

        return res.status(500).json({

            success: false,

            message:
                'Could not clear scan history. Your existing records may still be present.'
        });
    }
});


// ==========================================
// SECTION 11: GET INDIVIDUAL SCAN
// ==========================================

app.get('/api/history/:id', (req, res) => {

    res.set('Cache-Control', 'no-store');

    const scanId = Number(req.params.id);

    if (!Number.isSafeInteger(scanId) || scanId <= 0) {

        return res.status(400).json({

            success: false,
            message: 'Please provide a valid scan ID.'
        });
    }

    try {

        const scan = getScanById(scanId);

        if (!scan) {

            return res.status(404).json({

                success: false,
                message: 'Scan record not found.'
            });
        }

        res.json({

            success: true,
            scan
        });

    } catch (error) {

        console.error('Individual scan retrieval error:', error);

        res.status(500).json({

            success: false,
            message: 'Could not retrieve this scan.'
        });
    }
});


// ==========================================
// SECTION 12: ACCESSIBILITY CONFIGURATION
// ==========================================

const auditTags = [

    'wcag2a',
    'wcag2aa',
    'wcag21a',
    'wcag21aa',
    'wcag22aa',
    'best-practice'
];

const desktopViewport = {

    width: 1280,
    height: 800
};

const mobileViewport = {

    width: 390,
    height: 844
};

const narrowViewport = {

    width: 320,
    height: 800
};


// Check that the website has not unexpectedly changed.

function sameAuditPage(page, expectedUrl) {

    const current = new URL(page.url());

    const expected = new URL(expectedUrl);

    current.hash = '';
    expected.hash = '';

    return current.href === expected.href;
}


// Change the dimensions of the browser.

async function setAuditViewport(page, viewport, expectedUrl) {

    await page.setViewportSize(viewport);

    await page.waitForTimeout(300);

    if (!sameAuditPage(page, expectedUrl)) {

        throw new Error(
            'The page changed during the viewport test.'
        );
    }
}


// Run axe-core accessibility analysis.

async function runAxeAudit(page, expectedUrl) {

    const result = await new AxeBuilder({ page })
        .withTags(auditTags)
        .analyze();

    if (!sameAuditPage(page, expectedUrl)) {

        throw new Error(
            'The page changed during the accessibility audit.'
        );
    }

    return result;
}


// ==========================================
// SECTION 13: VIEWPORT COVERAGE
// ==========================================

function viewportCoverage(name, viewport, result) {

    return {

        name,

        width: viewport.width,
        height: viewport.height,

        status: result ? 'complete' : 'unavailable',

        ...(result ? {

            passed: result.passes.length,

            violations: result.violations.length,

            incomplete: result.incomplete.length,

            inapplicable: result.inapplicable.length

        } : {})
    };
}


// ==========================================
// SECTION 14: REFLOW AND OVERFLOW CHECKS
// ==========================================

// Check for horizontal scrolling at narrow screen widths.
// This is a layout heuristic, not a complete WCAG reflow test.

async function inspectHorizontalOverflow(
    page,
    viewport,
    expectedUrl
) {

    if (!sameAuditPage(page, expectedUrl)) {

        throw new Error(
            'The page changed during the layout test.'
        );
    }

    const dimensions = await page.evaluate(() => {

        const root = document.documentElement;

        const scrolling = document.scrollingElement || root;

        const viewportWidth = root.clientWidth || window.innerWidth;

        const documentWidth = Math.max(

            scrolling.scrollWidth,
            root.scrollWidth
        );

        return {

            viewportWidth,
            documentWidth
        };
    });

    if (!sameAuditPage(page, expectedUrl)) {

        throw new Error(
            'The page changed during the layout measurement.'
        );
    }

    if (
        !Number.isFinite(dimensions.viewportWidth) ||
        dimensions.viewportWidth <= 0 ||
        !Number.isFinite(dimensions.documentWidth) ||
        dimensions.documentWidth <= 0
    ) {

        throw new Error(
            'Page dimensions could not be measured.'
        );
    }

    const extraWidth = Math.max(

        0,

        dimensions.documentWidth - dimensions.viewportWidth
    );

    return {

        width: viewport.width,

        status: extraWidth > 2
            ? 'review'
            : 'no-overflow',

        ...dimensions,

        extraWidth
    };
}


// ==========================================
// SECTION 15: MERGE ACCESSIBILITY RESULTS
// ==========================================

// Combine desktop and mobile findings.
// Avoid counting the same failed rule twice.

function mergeAuditResults(audits) {

    const failures = new Map();

    const manual = new Map();

    const passed = new Set();

    const inapplicable = new Set();

    const priority = [
        'critical',
        'serious',
        'moderate',
        'minor'
    ];

    for (const { name, result } of audits) {

        for (const rule of result.passes) {

            passed.add(rule.id);
        }

        for (const rule of result.inapplicable) {

            inapplicable.add(rule.id);
        }

        // Rules requiring manual review.

        for (const rule of result.incomplete) {

            if (!manual.has(rule.id)) {

                manual.set(rule.id, {

                    id: rule.id,
                    help: rule.help,
                    description: rule.description,
                    helpUrl: rule.helpUrl,

                    nodeCount: 0,
                    viewports: []
                });
            }

            const item = manual.get(rule.id);

            item.nodeCount += rule.nodes.length;

            item.viewports.push(name);
        }

        // Rules with accessibility violations.

        for (const rule of result.violations) {

            if (!failures.has(rule.id)) {

                failures.set(rule.id, {

                    id: rule.id,

                    impact: rule.impact,

                    description: rule.description,

                    help: rule.help,

                    helpUrl: rule.helpUrl,

                    tags: rule.tags || [],

                    nodeCount: 0,

                    nodes: [],

                    viewports: [],

                    viewportCounts: {}
                });
            }

            const issue = failures.get(rule.id);

            const previousRank = priority.indexOf(issue.impact);

            const newRank = priority.indexOf(rule.impact);

            if (
                newRank !== -1 &&
                (previousRank === -1 || newRank < previousRank)
            ) {

                issue.impact = rule.impact;
            }

            issue.tags = [
                ...new Set([
                    ...issue.tags,
                    ...(rule.tags || [])
                ])
            ];

            issue.nodeCount += rule.nodes.length;

            issue.viewports.push(name);

            issue.viewportCounts[name] = rule.nodes.length;

            issue.nodes.push(

                ...rule.nodes.slice(0, 20).map(node => ({

                    html: node.html,

                    target: node.target,

                    failureSummary: node.failureSummary,

                    viewport: name
                }))
            );
        }
    }

    // A failure takes priority over incomplete or passed.

    for (const id of failures.keys()) {

        if (manual.has(id)) {

            failures.get(id).reviewViewports =
                manual.get(id).viewports;
        }

        manual.delete(id);

        passed.delete(id);

        inapplicable.delete(id);
    }

    for (const id of manual.keys()) {

        passed.delete(id);

        inapplicable.delete(id);
    }

    for (const id of passed) {

        inapplicable.delete(id);
    }

    const violations = [...failures.values()];

    // Retain a balanced sample of desktop and mobile evidence.

    for (const issue of violations) {

        const desktopNodes = issue.nodes.filter(
            node => node.viewport === 'Desktop'
        );

        const mobileNodes = issue.nodes.filter(
            node => node.viewport === 'Mobile'
        );

        const sample = [];

        for (
            let i = 0;

            sample.length < 20 &&
            (i < desktopNodes.length || i < mobileNodes.length);

            i++
        ) {

            if (desktopNodes[i]) {

                sample.push(desktopNodes[i]);
            }

            if (mobileNodes[i] && sample.length < 20) {

                sample.push(mobileNodes[i]);
            }
        }

        issue.nodes = sample;
    }

    const summary = {

        violations: violations.length,

        passed: passed.size,

        incomplete: manual.size,

        critical: violations.filter(
            issue => issue.impact === 'critical'
        ).length,

        serious: violations.filter(
            issue => issue.impact === 'serious'
        ).length,

        moderate: violations.filter(
            issue => issue.impact === 'moderate'
        ).length,

        minor: violations.filter(
            issue => issue.impact === 'minor'
        ).length,

        manualChecks: [...manual.values()]
    };

    return {

        violations,

        summary,

        notApplicable: inapplicable.size
    };
}


// ==========================================
// SECTION 16: VISUAL EVIDENCE CANDIDATES
// ==========================================

// Use axe-core's actual selectors to locate failed elements.

function getVisualCandidates(result) {

    const candidates = [];

    const seen = new Set();

    for (const rule of result.violations) {

        const nodes = rule.nodes || [];

        for (const node of nodes.slice(0, 20)) {

            if (
                !Array.isArray(node.target) ||
                node.target.length !== 1 ||
                typeof node.target[0] !== 'string'
            ) {

                continue;
            }

            const selector = node.target[0];

            if (
                selector.length > 1000 ||
                /^(html|body|:root)$/i.test(selector.trim())
            ) {

                continue;
            }

            const key = rule.id + '\u0000' + selector;

            if (seen.has(key)) continue;

            seen.add(key);

            candidates.push({

                ruleId: rule.id,

                help: rule.help || rule.id,

                impact: rule.impact,

                selector
            });

            if (candidates.length === 60) {

                return candidates;
            }
        }
    }

    return candidates;
}


// ==========================================
// SECTION 17: SCREENSHOT DIMENSIONS
// ==========================================

function getJpegDimensions(buffer) {

    if (
        buffer.length < 4 ||
        buffer.readUInt16BE(0) !== 0xffd8
    ) {

        return null;
    }

    let offset = 2;

    while (offset + 4 <= buffer.length) {

        if (buffer[offset] !== 0xff) return null;

        const marker = buffer[offset + 1];

        if (marker === 0xff) {

            offset++;

            continue;
        }

        if (marker === 0xd9 || marker === 0xda) {

            return null;
        }

        const length = buffer.readUInt16BE(offset + 2);

        if (
            length < 2 ||
            offset + 2 + length > buffer.length
        ) {

            return null;
        }

        if (
            [0xc0, 0xc1, 0xc2].includes(marker) &&
            length >= 7
        ) {

            return {

                height: buffer.readUInt16BE(offset + 5),

                width: buffer.readUInt16BE(offset + 7)
            };
        }

        offset += 2 + length;
    }

    return null;
}


// ==========================================
// SECTION 18: CAPTURE VISUAL SCREENSHOTS
// ==========================================

async function captureViewportEvidence(

    page,
    viewport,
    name,
    result,
    expectedUrl

) {

    const unavailable = () => ({

        name,

        width: viewport.width,

        height: viewport.height,

        status: 'unavailable'
    });

    const candidates = getVisualCandidates(result);

    // Try capturing the complete webpage first.
    // Fall back to a viewport screenshot if necessary.

    for (const fullPage of [true, false]) {

        try {

            if (!sameAuditPage(page, expectedUrl)) {

                return unavailable();
            }

            const evidence = await page.evaluate(

                ({ candidates, viewport, fullPage }) => {

                    const root = document.documentElement;

                    const body = document.body;

                    const width = fullPage

                        ? Math.max(

                            viewport.width,

                            root.scrollWidth,
                            root.offsetWidth,
                            root.clientWidth,

                            body?.scrollWidth || 0,
                            body?.offsetWidth || 0,
                            body?.clientWidth || 0
                        )

                        : viewport.width;

                    const height = fullPage

                        ? Math.max(

                            viewport.height,

                            root.scrollHeight,
                            root.offsetHeight,
                            root.clientHeight,

                            body?.scrollHeight || 0,
                            body?.offsetHeight || 0,
                            body?.clientHeight || 0
                        )

                        : viewport.height;

                    // Prevent excessively large screenshots.

                    if (
                        width > 2500 ||
                        height > 10000 ||
                        width * height > 10000000
                    ) {

                        return null;
                    }

                    const markers = [];

                    const offsetX = fullPage ? window.scrollX : 0;

                    const offsetY = fullPage ? window.scrollY : 0;

                    for (const candidate of candidates) {

                        try {

                            const matches = document.querySelectorAll(

                                candidate.selector
                            );

                            if (matches.length !== 1) continue;

                            const element = matches[0];

                            const style = window.getComputedStyle(element);

                            if (
                                style.display === 'none' ||
                                style.visibility !== 'visible' ||
                                Number(style.opacity) === 0
                            ) {

                                continue;
                            }

                            const rect = element.getBoundingClientRect();

                            const left = Math.max(

                                0,
                                rect.left + offsetX
                            );

                            const top = Math.max(

                                0,
                                rect.top + offsetY
                            );

                            const right = Math.min(

                                width,
                                rect.right + offsetX
                            );

                            const bottom = Math.min(

                                height,
                                rect.bottom + offsetY
                            );

                            const boxWidth = right - left;

                            const boxHeight = bottom - top;

                            if (
                                boxWidth < 2 ||
                                boxHeight < 2 ||
                                boxWidth * boxHeight >
                                    viewport.width * viewport.height * 0.9
                            ) {

                                continue;
                            }

                            markers.push({

                                ...candidate,

                                number: markers.length + 1,

                                x: left,

                                y: top,

                                width: boxWidth,

                                height: boxHeight
                            });

                            if (markers.length === 20) break;

                        } catch {

                            // Unsupported selectors are skipped.
                        }
                    }

                    return {

                        width,

                        height,

                        markers
                    };
                },

                { candidates, viewport, fullPage }
            );

            if (!evidence) continue;

            const options = {

                type: 'jpeg',

                quality: 60,

                fullPage,

                scale: 'css',

                timeout: 3500
            };

            if (fullPage) {

                options.clip = {

                    x: 0,
                    y: 0,

                    width: evidence.width,

                    height: evidence.height
                };
            }

            const buffer = await page.screenshot(options);

            if (!sameAuditPage(page, expectedUrl)) {

                return unavailable();
            }

            if (

                !buffer.length ||

                buffer.length > 750 * 1024
            ) {

                continue;
            }

            const dimensions = getJpegDimensions(buffer);

            if (

                !dimensions ||

                dimensions.width !== evidence.width ||

                dimensions.height !== evidence.height ||

                !sameAuditPage(page, expectedUrl)
            ) {

                continue;
            }

            return {

                name,

                width: evidence.width,

                height: evidence.height,

                viewportWidth: viewport.width,

                viewportHeight: viewport.height,

                captureMode: fullPage

                    ? 'full-page'

                    : 'viewport',

                status: 'captured',

                imageBase64: buffer.toString('base64'),

                markers: evidence.markers
            };

        } catch (error) {

            console.warn(

                name + ' ' +

                (fullPage ? 'full-page' : 'viewport') +

                ' screenshot unavailable:',

                error.message
            );
        }
    }

    return unavailable();
}


// ==========================================
// SECTION 19: MAIN WEBSITE SCANNING API
// ==========================================

app.post('/api/scan', async (req, res) => {

    const { url, captureVisuals } = req.body || {};

    const visualRequested = captureVisuals === true;

    // Validate user input.

    if (typeof url !== 'string' || !url.trim()) {

        return res.status(400).json({

            success: false,

            message: 'Please provide a website URL.'
        });
    }

    let website;

    try {

        const entered = url.trim();

        if (entered.length > 2048) {

            throw new Error('URL is too long.');
        }

        // Automatically add HTTPS when necessary.

        website = new URL(

            /^[a-z][a-z\d+.-]*:\/\//i.test(entered)

                ? entered

                : 'https://' + entered
        );

    } catch {

        return res.status(400).json({

            success: false,

            message: 'Please enter a valid website URL.'
        });
    }


    // Validate public website addresses.

    if (!isAllowedWebUrl(website)) {

        return res.status(400).json({

            success: false,

            message:
                'Enter a public HTTP or HTTPS website on port 80 or 443.'
        });
    }

    // Only applies when optional approved mode is enabled.

    if (!isApprovedHost(website)) {

        return res.status(403).json({

            success: false,

            message:

                'This server is configured for approved domains only: ' +

                ([...demoHosts].join(', ') || '(no domains configured)')
        });
    }


    // Prevent concurrent scans from overloading the server.

    if (scanInProgress) {

        return res.status(429).json({

            success: false,

            message:
                'Another audit is running. Please wait and try again.'
        });
    }

    scanInProgress = true;

    let browser;

    let scanTimer;

    let auditProxy;

    let timedOut = false;

    let stage = 'validation';

    const requestId = randomUUID();

    try {

        // Resolve the website.

        try {

            await getPublicAddresses(website);

        } catch (error) {

            return res.status(400).json({

                success: false,

                message: error.code === 'UNSAFE_URL'

                    ? 'This address is private, reserved or otherwise not allowed.'

                    : 'This domain could not be resolved. Check the spelling and try again.'
            });
        }

        console.log(

            'Starting scan:',

            website.origin,

            'request:',

            requestId
        );


        // ==================================
        // LAUNCH CHROMIUM
        // ==================================

        stage = 'browser';

        auditProxy = await startAuditProxy();

        browser = await chromium.launch({

            headless: true,

            timeout: 20000,

            proxy: {

                server: auditProxy.url,

                bypass: '<-loopback>'
            },

            args: [

                '--disable-quic',

                '--disable-background-networking',

                '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',

                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
            ]
        });


        // Stop scans that take excessively long.

        scanTimer = setTimeout(() => {

            timedOut = true;

            browser.close().catch(() => {});

        }, 60000);


        const context = await browser.newContext({

            serviceWorkers: 'block',

            viewport: desktopViewport
        });

        const page = await context.newPage();

        page.setDefaultNavigationTimeout(30000);


        // Validate browser navigation.

        await context.route('**/*', async route => {

            try {

                const target = new URL(route.request().url());

                if (['http:', 'https:'].includes(target.protocol)) {

                    if (

                        !isAllowedWebUrl(target) ||

                        (
                            route.request().isNavigationRequest() &&

                            !isApprovedHost(target)
                        )
                    ) {

                        return route.abort();
                    }

                } else if (

                    !['data:', 'blob:', 'about:'].includes(target.protocol)
                ) {

                    return route.abort();
                }

                return route.continue();

            } catch {

                return route.abort().catch(() => {});
            }
        });


        // ==================================
        // OPEN REQUESTED WEBSITE
        // ==================================

        stage = 'navigation';

        const navigation = await page.goto(

            website.href,

            {

                waitUntil: 'domcontentloaded',

                timeout: 30000
            }
        );

        const finalUrl = new URL(page.url());

        // Do not audit browser error pages as successful websites.

        if (

            !navigation ||

            !navigation.ok() ||

            !(await isSafeWebsite(finalUrl)) ||

            !isApprovedHost(finalUrl)
        ) {

            return res.status(422).json({

                success: false,

                message:
                    'The website did not return a readable page. It may require login, block automated browsers, or be unavailable.'
            });
        }

        console.log('Website opened:', website.origin);


        // ==================================
        // DESKTOP ACCESSIBILITY AUDIT
        // ==================================

        stage = 'audit';

        const auditedUrl = finalUrl.href;

        const startedAt = Date.now();

        const desktopResult = await runAxeAudit(

            page,

            auditedUrl
        );

        const audits = [{

            name: 'Desktop',

            result: desktopResult
        }];

        const visualEvidence = [];

        if (visualRequested) {

            visualEvidence.push(

                await captureViewportEvidence(

                    page,

                    desktopViewport,

                    'Desktop',

                    desktopResult,

                    auditedUrl
                )
            );
        }


        // ==================================
        // MOBILE ACCESSIBILITY AUDIT
        // ==================================

        let mobileResult = null;

        const layoutChecks = [];

        try {

            await setAuditViewport(

                page,

                mobileViewport,

                auditedUrl
            );

            try {

                layoutChecks.push(

                    await inspectHorizontalOverflow(

                        page,

                        mobileViewport,

                        auditedUrl
                    )
                );

            } catch {

                layoutChecks.push({

                    width: mobileViewport.width,

                    status: 'unavailable'
                });
            }

            mobileResult = await runAxeAudit(

                page,

                auditedUrl
            );

            audits.push({

                name: 'Mobile',

                result: mobileResult
            });

            if (visualRequested) {

                visualEvidence.push(

                    await captureViewportEvidence(

                        page,

                        mobileViewport,

                        'Mobile',

                        mobileResult,

                        auditedUrl
                    )
                );
            }

        } catch (error) {

            console.warn(

                'Mobile-width audit unavailable:',

                error.message
            );

            if (

                visualRequested &&

                !visualEvidence.some(item => item.name === 'Mobile')
            ) {

                visualEvidence.push({

                    name: 'Mobile',

                    width: mobileViewport.width,

                    height: mobileViewport.height,

                    status: 'unavailable'
                });
            }

            if (

                !layoutChecks.some(

                    check => check.width === mobileViewport.width
                )
            ) {

                layoutChecks.push({

                    width: mobileViewport.width,

                    status: 'unavailable'
                });
            }
        }


        // ==================================
        // NARROW SCREEN REFLOW CHECK
        // ==================================

        try {

            await setAuditViewport(

                page,

                narrowViewport,

                auditedUrl
            );

            layoutChecks.push(

                await inspectHorizontalOverflow(

                    page,

                    narrowViewport,

                    auditedUrl
                )
            );

        } catch (error) {

            console.warn(

                'Narrow layout check unavailable:',

                error.message
            );

            layoutChecks.push({

                width: narrowViewport.width,

                status: 'unavailable'
            });
        }


        // ==================================
        // COMBINE AUDIT RESULTS
        // ==================================

        const {

            violations,

            summary,

            notApplicable

        } = mergeAuditResults(audits);


        // Record which tests were completed.

        summary.coverage = {

            version: 2,

            status:

                mobileResult &&

                layoutChecks.every(

                    check => check.status !== 'unavailable'
                )

                    ? 'complete'

                    : 'partial',

            viewports: [

                viewportCoverage(

                    'Desktop',

                    desktopViewport,

                    desktopResult
                ),

                viewportCoverage(

                    'Mobile',

                    mobileViewport,

                    mobileResult
                )
            ],

            layoutChecks,

            notApplicable,

            durationMs: Date.now() - startedAt,

            tags: auditTags,

            finalUrl: auditedUrl
        };


        // ==================================
        // SAVE REPORT IN SQLITE
        // ==================================

        let scanId = null;

        let historySaved = false;

        try {

            scanId = saveScan(

                website.href,

                summary,

                violations
            );

            historySaved = true;

            console.log(

                'Scan saved with ID:',

                scanId
            );

        } catch (databaseError) {

            console.error(

                'Could not save scan:',

                databaseError
            );
        }


        // ==================================
        // RETURN RESULTS TO REACT
        // ==================================

        return res.json({

            success: true,

            website: website.href,

            scanId,

            scannedAt: new Date().toISOString(),

            historySaved,

            summary,

            violations,

            visualRequested,

            visualEvidence
        });


    } catch (error) {

        // Return more descriptive error messages.

        console.error(

            'Scan error:',

            requestId,

            stage,

            error.message
        );

        let message = 'The audit could not finish. Please try again.';

        let status = 500;

        if (

            timedOut ||

            error.name === 'TimeoutError'
        ) {

            message =
                'The website took too long to load or audit. Try again with visual evidence disabled.';

            status = 504;

        } else if (stage === 'browser') {

            message =
                'The scanner could not start its browser. Check the backend deployment logs.';

        } else if (stage === 'navigation') {

            message =
                'The public website could not be opened. It may be unavailable, blocked, or require login.';

            status = 422;
        }

        return res.status(status).json({

            success: false,

            message,

            requestId
        });

    } finally {

        // Always close the browser and proxy.

        clearTimeout(scanTimer);

        if (browser) {

            try {

                await browser.close();

            } catch (closeError) {

                console.error(

                    'Browser closing error:',

                    closeError
                );
            }
        }

        if (auditProxy) {

            try {

                await auditProxy.close();

            } catch (error) {

                console.warn(

                    'Proxy closing error:',

                    error.message
                );
            }
        }

        scanInProgress = false;
    }
});


// ==========================================
// SECTION 20: GLOBAL ERROR HANDLING
// ==========================================

app.use((error, req, res, next) => {

    console.error(

        'Backend error:',

        error.message
    );

    if (error.message === 'Origin not allowed by CORS') {

        return res.status(403).json({

            success: false,

            message:
                'This website is not allowed to access the backend.'
        });
    }

    if (error.type === 'entity.parse.failed') {

        return res.status(400).json({

            success: false,

            message: 'Invalid JSON request.'
        });
    }

    if (error.type === 'entity.too.large') {

        return res.status(413).json({

            success: false,

            message: 'The request is too large.'
        });
    }

    res.status(500).json({

        success: false,

        message: 'An unexpected server error occurred.'
    });
});


// ==========================================
// SECTION 21: START SERVER
// ==========================================

app.listen(

    PORT,

    isProduction ? '0.0.0.0' : '127.0.0.1',

    () => {

        console.log(

            'Porchlight backend running on port ' + PORT
        );
    }
);