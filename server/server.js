
// ==========================================
// PORCHLIGHT BACKEND
// Express + Playwright + axe-core + SQLite
// ==========================================

// SECTION 1: IMPORT REQUIRED TOOLS

const express = require('express');
const cors = require('cors');
const { chromium } = require('playwright');
const AxeBuilder = require('@axe-core/playwright').default;
const dns = require('node:dns').promises;
const net = require('node:net');
const http = require('node:http');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const {
    saveScan,
    getScanHistory,
    getScanById,
    clearScanHistory,
    createBrowserSession,
    hasBrowserSession,
    renewBrowserSession
} = require('./db');

// SECTION 2: CREATE THE SERVER

const app = express();

const PORT = process.env.PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';

// Public scanning is now performed through a restricted, per-audit proxy.
// An optional approved-host mode is still available for a restricted demo.
// The old SCAN_ALLOWED_HOSTS variable alone no longer restricts public scans.
const approvedOnly = process.env.SCAN_MODE === 'approved';
const demoHosts = new Set(
    (process.env.SCAN_ALLOWED_HOSTS || 'example.com,www.example.com')
        .split(',')
        .map(value => {
            try {
                const input = value.trim().replace(/^["']|["']$/g, '');
                if (!input) return '';
                const parsed = new URL(input.includes('://') ? input : 'https://' + input);
                if (!['http:', 'https:'].includes(parsed.protocol) ||
                    parsed.username || parsed.password || parsed.port) return '';
                return parsed.hostname.toLowerCase().replace(/\.$/, '');
            } catch {
                return '';
            }
        })
        .filter(Boolean)
);

function isApprovedHost(url) {
    return !approvedOnly || demoHosts.has(url.hostname.toLowerCase().replace(/\.$/, ''));
}

let scanInProgress = false;

// Configure allowed frontend addresses.

const allowedOrigins = (
    process.env.FRONTEND_URL || 'http://localhost:5173'
)
    .split(',')
    .map(origin => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

app.use(cors({
    credentials: true,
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


// SECTION 3: CHECK PRIVATE AND RESERVED IPv4 ADDRESSES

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


// SECTION 4: CHECK PUBLIC IPv6 ADDRESSES

function isPublicIPv6(ip) {
    if (!net.isIPv6(ip)) return false;

    try {
        let address = ip.toLowerCase();

        // Convert embedded IPv4 addresses into IPv6 groups.

        if (address.includes('.')) {
            const lastColon = address.lastIndexOf(':');

            const ipv4 = address.slice(lastColon + 1);

            const parts = ipv4.split('.').map(Number);

            if (
                parts.length !== 4 ||
                parts.some(n =>
                    !Number.isInteger(n) ||
                    n < 0 ||
                    n > 255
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
                first +
                ':' +
                second;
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

            const missing =
                8 - left.length - right.length;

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

        if ((first & 0xe000) !== 0x2000) {
            return false;
        }

        // Exclude special-use IPv6 ranges.

        if (first === 0x2001 && second === 0x0db8) {
            return false;
        }

        if (first === 0x2001 && second === 0x0002) {
            return false;
        }

        if (
            first === 0x2001 &&
            second >= 0x0010 &&
            second <= 0x001f
        ) {
            return false;
        }

        if (first === 0x2002 || first === 0x3fff) {
            return false;
        }

        if (first === 0x2001 && second < 0x0200) {
            return false;
        }

        return true;

    } catch {
        return false;
    }
}


// SECTION 5: VALIDATE WEBSITE ADDRESSES

// Check URL syntax before making any connection.
function isAllowedWebUrl(url) {
    const hostname = url.hostname.toLowerCase()
        .replace(/^\[|\]$/g, '').replace(/\.$/, '');

    return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username && !url.password &&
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
    return net.isIPv4(address) ? !isPrivateIPv4(address) :
        net.isIPv6(address) && isPublicIPv6(address);
}

// Resolve DNS with a time limit. The actual network connection must use one
// of the vetted numerical addresses, not resolve the hostname a second time.
async function getPublicAddresses(url) {
    if (!isAllowedWebUrl(url)) {
        throw Object.assign(new Error('Only public HTTP/HTTPS addresses are supported.'), { code: 'UNSAFE_URL' });
    }

    const hostname = url.hostname.toLowerCase()
        .replace(/^\[|\]$/g, '').replace(/\.$/, '');
    let addresses;

    if (net.isIP(hostname)) {
        addresses = [{ address: hostname, family: net.isIP(hostname) }];
    } else {
        let timeout;
        try {
            addresses = await Promise.race([
                dns.lookup(hostname, { all: true }),
                new Promise((_, reject) => {
                    timeout = setTimeout(() => reject(new Error('DNS lookup timed out.')), 5000);
                })
            ]);
        } finally {
            clearTimeout(timeout);
        }
    }

    // Reject mixed public/private answers as well as entirely private answers.
    if (!addresses.length || !addresses.every(item => isPublicIP(item.address))) {
        throw Object.assign(new Error('The destination is not publicly routable.'), { code: 'UNSAFE_URL' });
    }

    // IPv4 first for hosts such as Render which may not have IPv6 egress.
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

// SECTION 5B: RESTRICTED BROWSER NETWORK
// This small forward proxy is private to the current scan. HTTP requests and
// HTTPS tunnels connect to a checked numeric IP, protecting against a second,
// potentially different DNS lookup (DNS rebinding).
// Chromium must use this proxy, including for loopback destinations.
// This is defense in depth, not a replacement for an isolated production worker.

function proxyHeaders(headers) {
    const result = { ...headers };
    const nominated = String(result.connection || '').split(',')
        .map(value => value.trim().toLowerCase());
    for (const name of [
        ...nominated, 'connection', 'proxy-connection', 'proxy-authenticate',
        'proxy-authorization', 'keep-alive', 'upgrade', 'te', 'trailer',
        'transfer-encoding'
    ]) delete result[name];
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
        // Avoid holding stalled connections open indefinitely.
        socket.setTimeout(25000, () => socket.destroy());
        return socket;
    }

    function countTraffic(stream, onLimit) {
        stream.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
                onLimit();
                for (const socket of sockets) socket.destroy();
            }
        });
    }

    function denyTunnel(socket, status = 403) {
        if (!socket.destroyed) socket.end(
            'HTTP/1.1 ' + status + ' ' +
            (status === 403 ? 'Forbidden' : 'Bad Gateway') +
            '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'
        );
    }

    const server = http.createServer(async (req, res) => {
        try {
            // Forward proxies receive an absolute HTTP URL, not a local path.
            const target = new URL(req.url);
            if (target.protocol !== 'http:') throw new Error('Unsupported proxy request.');
            const addresses = await getPublicAddresses(target);
            if (closed || req.destroyed || res.destroyed) return;
            const address = addresses[0];
            const headers = proxyHeaders(req.headers);
            headers.host = target.host;

            const upstream = http.request({
                hostname: address.address, // Never resolve target.hostname again.
                family: address.family,
                port: Number(target.port || 80),
                method: req.method,
                path: target.pathname + target.search,
                headers,
                agent: false
            }, incoming => {
                res.writeHead(incoming.statusCode || 502, proxyHeaders(incoming.headers));
                incoming.on('error', () => res.destroy());
                countTraffic(incoming, () => upstream.destroy());
                incoming.pipe(res);
            });

            upstream.on('socket', track);
            upstream.setTimeout(25000, () => upstream.destroy());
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

    server.on('connect', async (req, client, head) => {
        client.pause();
        try {
            const target = new URL('https://' + req.url);
            // CONNECT is for HTTPS only; paths and user information are forbidden.
            if (target.pathname !== '/' || target.search || target.hash ||
                target.username || target.password || Number(target.port || 443) !== 443) {
                return denyTunnel(client);
            }
            const addresses = await getPublicAddresses(target);
            if (closed || client.destroyed) return;
            const address = addresses[0];
            const upstream = track(net.connect({
                host: address.address, // IP pinned after validating the DNS answer.
                family: address.family,
                port: 443
            }));
            let connected = false;
            upstream.once('connect', () => {
                if (client.destroyed) return upstream.destroy();
                connected = true;
                client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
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

    // The proxy is never exposed through Render's public port.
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
            for (const socket of sockets) socket.destroy();
            return new Promise(resolve => server.close(resolve));
        }
    };
}

// SECTION 5C: PRIVATE BROWSER SESSIONS
// Cookie is first-party on Vercel via the /api rewrite. Locally we use
// a same-site localhost cookie; no login or manually entered key.

const COOKIE_NAME = isProduction ? '__Host-porchlight-session' : 'porchlight-session-dev';
const COOKIE_AGE_MS = 365 * 24 * 60 * 60 * 1000;

function readSessionCookie(req) {
    const matches = String(req.headers.cookie || '').split(';')
        .map(part => part.trim())
        .filter(part => part.startsWith(COOKIE_NAME + '='));
    if (matches.length !== 1) return null;
    const token = matches[0].slice(COOKIE_NAME.length + 1);
    return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function hashSession(token) {
    return createHash('sha256').update(token).digest('hex');
}

// Prevent private API responses from entering shared/CDN caches.
app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Cookie');
    next();
});

// All state-changing browser requests must use our custom header.
// Combined with CORS and SameSite cookies, this blocks ordinary cross-site
// form submissions. The header is not a password or a secret.
function requireAppRequest(req, res, next) {
    if (req.get('X-Porchlight-Request') !== '1') {
        return res.status(403).json({
            success: false,
            message: 'Open Porchlight in your browser and try again.'
        });
    }
    next();
}

function requireBrowserSession(req, res, next) {
    try {
        const token = readSessionCookie(req);
        const ownerHash = token && hashSession(token);
        if (!ownerHash || !hasBrowserSession(ownerHash)) {
            return res.status(401).json({
                success: false,
                message: 'Browser session missing or expired. Allow site cookies and refresh Porchlight.'
            });
        }
        req.ownerHash = ownerHash;
        next();
    } catch (error) {
        next(error);
    }
}

// Issue or renew one private browser cookie. The raw value is never sent
// in JSON or stored in the database; only its SHA-256 hash is stored.
app.post('/api/session', requireAppRequest, (req, res, next) => {
    try {
        let token = readSessionCookie(req);
        let ownerHash = token && hashSession(token);
        const expiresAt = Date.now() + COOKIE_AGE_MS;

        if (ownerHash && hasBrowserSession(ownerHash)) {
            renewBrowserSession(ownerHash, expiresAt);
        } else {
            token = randomBytes(32).toString('hex');
            ownerHash = hashSession(token);
            createBrowserSession(ownerHash, expiresAt);
        }

        res.cookie(COOKIE_NAME, token, {
            httpOnly: true,
            secure: isProduction,
            sameSite: 'lax',
            path: '/',
            maxAge: COOKIE_AGE_MS
        });
        return res.json({ success: true, sessionReady: true });
    } catch (error) {
        next(error);
    }
});


// SECTION 6: BACKEND HEALTH CHECK

app.get('/', (req, res) => {
    res.send('Porchlight backend is running!');
});

app.get('/health', (req, res) => {
    res.json({
        success: true,
        message: 'Porchlight backend is healthy',
        visualEvidenceVersion: 2,
        historyControlsVersion: 3,
        historyPrivacy: 'browser-cookie',
        scannerVersion: 3,
        scanMode: approvedOnly ? 'approved' : 'public',
        networkProtection: 'pinned-egress-proxy'
    });
});


// SECTION 7: SCAN HISTORY API

// Retrieve all saved accessibility reports.

app.get('/api/history', requireBrowserSession, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const history = getScanHistory(req.ownerHash);

        res.json({
            success: true,
            total: history.length,
            history
        });

    } catch (error) {
        console.error(
            'History retrieval error:',
            error
        );

        res.status(500).json({
            success: false,
            message: 'Could not retrieve scan history.'
        });
    }
});


// Permanently delete only the current browser's saved audits.
app.delete('/api/history', requireAppRequest, requireBrowserSession, (req, res) => {
    res.set('Cache-Control', 'private, no-store');

    // Do not race a scan that is about to write a new history row.
    if (scanInProgress) {
        return res.status(409).json({
            success: false,
            message: 'Wait for the current audit to finish before clearing history.'
        });
    }

    try {
        const deleted = clearScanHistory(req.ownerHash);
        return res.json({ success: true, deleted });
    } catch (error) {
        console.error('Could not clear scan history:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Could not clear scan history. Your existing records may still be present.'
        });
    }
});


// Retrieve an individual accessibility report.

app.get('/api/history/:id', requireBrowserSession, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const scanId = Number(req.params.id);

    if (
        !Number.isSafeInteger(scanId) ||
        scanId <= 0
    ) {
        return res.status(400).json({
            success: false,
            message: 'Please provide a valid scan ID.'
        });
    }

    try {
        const scan = getScanById(req.ownerHash, scanId);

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
        console.error(
            'Individual scan retrieval error:',
            error
        );

        res.status(500).json({
            success: false,
            message: 'Could not retrieve this scan.'
        });
    }
});


// AUDIT HELPERS — keep each viewport's results separate, then merge rule IDs.
const auditTags = [
    'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'
];

const desktopViewport = { width: 1280, height: 800 };
const mobileViewport = { width: 390, height: 844 };
const narrowViewport = { width: 320, height: 800 };

function sameAuditPage(page, expectedUrl) {
    const current = new URL(page.url());
    const expected = new URL(expectedUrl);
    current.hash = '';
    expected.hash = '';
    return current.href === expected.href;
}

async function setAuditViewport(page, viewport, expectedUrl) {
    await page.setViewportSize(viewport);
    // Give responsive CSS and resize listeners a moment to settle.
    await page.waitForTimeout(300);
    if (!sameAuditPage(page, expectedUrl)) {
        throw new Error('The page changed during the viewport test.');
    }
}

async function runAxeAudit(page, expectedUrl) {
    const result = await new AxeBuilder({ page }).withTags(auditTags).analyze();
    if (!sameAuditPage(page, expectedUrl)) {
        throw new Error('The page changed during the accessibility audit.');
    }
    return result;
}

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

// This is a layout heuristic, not a complete WCAG reflow test.
async function inspectHorizontalOverflow(page, viewport, expectedUrl) {
    if (!sameAuditPage(page, expectedUrl)) {
        throw new Error('The page changed during the layout test.');
    }
    const dimensions = await page.evaluate(() => {
        const root = document.documentElement;
        const scrolling = document.scrollingElement || root;
        const viewportWidth = root.clientWidth || window.innerWidth;
        const documentWidth = Math.max(scrolling.scrollWidth, root.scrollWidth);
        return { viewportWidth, documentWidth };
    });
    if (!sameAuditPage(page, expectedUrl)) {
        throw new Error('The page changed during the layout measurement.');
    }
    if (!Number.isFinite(dimensions.viewportWidth) || dimensions.viewportWidth <= 0 ||
        !Number.isFinite(dimensions.documentWidth) || dimensions.documentWidth <= 0) {
        throw new Error('Page dimensions could not be measured.');
    }
    const extraWidth = Math.max(0, dimensions.documentWidth - dimensions.viewportWidth);
    return {
        width: viewport.width,
        status: extraWidth > 2 ? 'review' : 'no-overflow',
        ...dimensions,
        extraWidth
    };
}

// One rule can fail on desktop, mobile or both. Count that rule only once.
// A failure wins over incomplete; incomplete wins over passed.
function mergeAuditResults(audits) {
    const failures = new Map();
    const manual = new Map();
    const passed = new Set();
    const inapplicable = new Set();
    const priority = ['critical', 'serious', 'moderate', 'minor'];

    for (const { name, result } of audits) {
        for (const rule of result.passes) passed.add(rule.id);
        for (const rule of result.inapplicable) inapplicable.add(rule.id);

        for (const rule of result.incomplete) {
            if (!manual.has(rule.id)) {
                manual.set(rule.id, {
                    id: rule.id, help: rule.help, description: rule.description,
                    helpUrl: rule.helpUrl, nodeCount: 0, viewports: []
                });
            }
            const item = manual.get(rule.id);
            item.nodeCount += rule.nodes.length;
            item.viewports.push(name);
        }

        for (const rule of result.violations) {
            if (!failures.has(rule.id)) {
                failures.set(rule.id, {
                    id: rule.id, impact: rule.impact, description: rule.description,
                    help: rule.help, helpUrl: rule.helpUrl, tags: rule.tags || [],
                    nodeCount: 0, nodes: [], viewports: [], viewportCounts: {}
                });
            }
            const issue = failures.get(rule.id);
            const previousRank = priority.indexOf(issue.impact);
            const newRank = priority.indexOf(rule.impact);
            if (newRank !== -1 && (previousRank === -1 || newRank < previousRank)) {
                issue.impact = rule.impact;
            }
            issue.tags = [...new Set([...issue.tags, ...(rule.tags || [])])];
            issue.nodeCount += rule.nodes.length;
            issue.viewports.push(name);
            issue.viewportCounts[name] = rule.nodes.length;
            // Collect up to 20 examples per viewport before choosing a balanced sample.
            issue.nodes.push(...rule.nodes.slice(0, 20).map(node => ({
                html: node.html,
                target: node.target,
                failureSummary: node.failureSummary,
                viewport: name
            })));
        }
    }

    for (const id of failures.keys()) {
        // Preserve the incomplete viewport information even if the rule failed elsewhere.
        if (manual.has(id)) failures.get(id).reviewViewports = manual.get(id).viewports;
        manual.delete(id);
        passed.delete(id);
        inapplicable.delete(id);
    }
    for (const id of manual.keys()) {
        passed.delete(id);
        inapplicable.delete(id);
    }
    for (const id of passed) inapplicable.delete(id);

    const violations = [...failures.values()];
    // If both viewports flagged a rule, alternate evidence to retain both.
    for (const issue of violations) {
        const desktopNodes = issue.nodes.filter(node => node.viewport === 'Desktop');
        const mobileNodes = issue.nodes.filter(node => node.viewport === 'Mobile');
        const sample = [];
        for (let i = 0; sample.length < 20 && (i < desktopNodes.length || i < mobileNodes.length); i++) {
            if (desktopNodes[i]) sample.push(desktopNodes[i]);
            if (mobileNodes[i] && sample.length < 20) sample.push(mobileNodes[i]);
        }
        issue.nodes = sample;
    }
    const summary = {
        violations: violations.length,
        passed: passed.size,
        incomplete: manual.size,
        critical: violations.filter(issue => issue.impact === 'critical').length,
        serious: violations.filter(issue => issue.impact === 'serious').length,
        moderate: violations.filter(issue => issue.impact === 'moderate').length,
        minor: violations.filter(issue => issue.impact === 'minor').length,
        manualChecks: [...manual.values()]
    };
    return { violations, summary, notApplicable: inapplicable.size };
}


// Visual evidence uses axe's existing selectors; it does not invent findings.
// Full-page screenshots are bounded to protect the backend from oversized pages.
function getVisualCandidates(result) {
    const candidates = [];
    const seen = new Set();
    for (const rule of result.violations) {
        const nodes = rule.nodes || [];
        for (const node of nodes.slice(0, 20)) {
            // Frame and shadow-root selector chains need additional handling.
            // Skip them rather than marking the wrong element.
            if (!Array.isArray(node.target) || node.target.length !== 1 ||
                typeof node.target[0] !== 'string') continue;
            const selector = node.target[0];
            if (selector.length > 1000 || /^(html|body|:root)$/i.test(selector.trim())) continue;
            const key = rule.id + '\u0000' + selector;
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push({ ruleId: rule.id, help: rule.help || rule.id, impact: rule.impact, selector });
            if (candidates.length === 60) return candidates;
        }
    }
    return candidates;
}

// Read width and height from the JPEG header without another npm dependency.
function getJpegDimensions(buffer) {
    if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0xffd8) return null;
    let offset = 2;
    while (offset + 4 <= buffer.length) {
        if (buffer[offset] !== 0xff) return null;
        const marker = buffer[offset + 1];
        if (marker === 0xff) { offset++; continue; }
        if (marker === 0xd9 || marker === 0xda) return null;
        const length = buffer.readUInt16BE(offset + 2);
        if (length < 2 || offset + 2 + length > buffer.length) return null;
        if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 7) {
            return {
                height: buffer.readUInt16BE(offset + 5),
                width: buffer.readUInt16BE(offset + 7)
            };
        }
        offset += 2 + length;
    }
    return null;
}

async function captureViewportEvidence(page, viewport, name, result, expectedUrl) {
    const unavailable = () => ({
        name, width: viewport.width, height: viewport.height, status: 'unavailable'
    });

    // Try full-page first. If it is too large or fails, keep a viewport screenshot.
    const candidates = getVisualCandidates(result);
    for (const fullPage of [true, false]) {
        try {
            if (!sameAuditPage(page, expectedUrl)) return unavailable();

            // Measure the document and locate the actual elements axe reported.
            const evidence = await page.evaluate(({ candidates, viewport, fullPage }) => {
                const root = document.documentElement;
                const body = document.body;
                const width = fullPage ? Math.max(
                    viewport.width, root.scrollWidth, root.offsetWidth, root.clientWidth,
                    body?.scrollWidth || 0, body?.offsetWidth || 0, body?.clientWidth || 0
                ) : viewport.width;
                const height = fullPage ? Math.max(
                    viewport.height, root.scrollHeight, root.offsetHeight, root.clientHeight,
                    body?.scrollHeight || 0, body?.offsetHeight || 0, body?.clientHeight || 0
                ) : viewport.height;

                // Bound image dimensions before asking Chromium to capture them.
                if (width > 2500 || height > 10000 || width * height > 10000000) {
                    return null;
                }

                const markers = [];
                const offsetX = fullPage ? window.scrollX : 0;
                const offsetY = fullPage ? window.scrollY : 0;
                for (const candidate of candidates) {
                    try {
                        const matches = document.querySelectorAll(candidate.selector);
                        if (matches.length !== 1) continue;
                        const element = matches[0];
                        const style = window.getComputedStyle(element);
                        if (style.display === 'none' || style.visibility !== 'visible' ||
                            Number(style.opacity) === 0) continue;

                        const rect = element.getBoundingClientRect();
                        const left = Math.max(0, rect.left + offsetX);
                        const top = Math.max(0, rect.top + offsetY);
                        const right = Math.min(width, rect.right + offsetX);
                        const bottom = Math.min(height, rect.bottom + offsetY);
                        const boxWidth = right - left;
                        const boxHeight = bottom - top;

                        // Skip invisible elements and page-wide containers.
                        if (boxWidth < 2 || boxHeight < 2 ||
                            boxWidth * boxHeight > viewport.width * viewport.height * 0.9) continue;

                        markers.push({
                            ...candidate, number: markers.length + 1,
                            x: left, y: top, width: boxWidth, height: boxHeight
                        });
                        if (markers.length === 20) break;
                    } catch {
                        // Complex or unsupported axe selectors cannot be located reliably.
                    }
                }
                return { width, height, markers };
            }, { candidates, viewport, fullPage });

            if (!evidence) continue;

            // Clip to the measured document, even if the page grows dynamically.
            const options = {
                type: 'jpeg', quality: 60, fullPage, scale: 'css', timeout: 3500
            };
            if (fullPage) {
                options.clip = { x: 0, y: 0, width: evidence.width, height: evidence.height };
            }

            const buffer = await page.screenshot(options);
            if (!sameAuditPage(page, expectedUrl)) return unavailable();
            if (!buffer.length || buffer.length > 750 * 1024) continue;

            // Confirm the dimensions still match: a responsive or changing page
            // must not produce highlights scaled to the wrong image.
            const dimensions = getJpegDimensions(buffer);
            if (!dimensions || dimensions.width !== evidence.width ||
                dimensions.height !== evidence.height || !sameAuditPage(page, expectedUrl)) continue;

            return {
                name, width: evidence.width, height: evidence.height,
                viewportWidth: viewport.width, viewportHeight: viewport.height,
                captureMode: fullPage ? 'full-page' : 'viewport',
                status: 'captured',
                imageBase64: buffer.toString('base64'),
                markers: evidence.markers
            };
        } catch (error) {
            console.warn(name + ' ' + (fullPage ? 'full-page' : 'viewport') +
                ' screenshot unavailable:', error.message);
        }
    }
    return unavailable();
}


// SECTION 8: WEBSITE SCANNING API

app.post('/api/scan', requireAppRequest, requireBrowserSession, async (req, res) => {
    const { url, captureVisuals } = req.body || {};
    const visualRequested = captureVisuals === true;

    // Validate the request.

    if (typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({
            success: false,
            message: 'Please provide a website URL.'
        });
    }

    let website;

    try {
        const entered = url.trim();
        if (entered.length > 2048) throw new Error('URL is too long.');
        website = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(entered)
            ? entered
            : 'https://' + entered);

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: 'Please enter a valid website URL.'
        });
    }

    // The browser accepts public HTTP/HTTPS domains by default.
    // Optional approved-only mode applies to page navigation, not CDN assets.
    if (!isAllowedWebUrl(website)) {
        return res.status(400).json({
            success: false,
            message: 'Enter a public HTTP or HTTPS website on port 80 or 443.'
        });
    }
    if (!isApprovedHost(website)) {
        return res.status(403).json({
            success: false,
            message: 'This server is configured for approved domains only: ' +
                ([...demoHosts].join(', ') || '(no domains configured)')
        });
    }

    // Acquire the audit slot before the DNS lookup so parallel requests
    // cannot launch multiple browsers.
    if (scanInProgress) {
        return res.status(429).json({
            success: false,
            message: 'Another audit is running. Please wait and try again.'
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

        console.log('Starting scan:', website.origin, 'request:', requestId);

        stage = 'browser';
        auditProxy = await startAuditProxy();
        browser = await chromium.launch({
            headless: true,
            timeout: 20000,
            proxy: { server: auditProxy.url, bypass: '<-loopback>' },
            args: [
                '--disable-quic',
                '--disable-background-networking',
                '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
                '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
            ]
        });

        // Interrupt a scan that runs for too long.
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

        // Check page navigation (including optional approved-host mode).
        // The proxy performs the actual public-IP check on network connections,
        // so DNS is not looked up repeatedly for every resource in this handler.
        await context.route('**/*', async route => {
            try {
                const target = new URL(route.request().url());
                if (['http:', 'https:'].includes(target.protocol)) {
                    if (!isAllowedWebUrl(target) ||
                        (route.request().isNavigationRequest() && !isApprovedHost(target))) {
                        return route.abort();
                    }
                } else if (!['data:', 'blob:', 'about:'].includes(target.protocol)) {
                    return route.abort();
                }
                return route.continue();
            } catch {
                return route.abort().catch(() => {});
            }
        });

        stage = 'navigation';
        // Open the requested website.

        const navigation = await page.goto(
            website.href,
            {
                waitUntil: 'domcontentloaded',
                timeout: 30000
            }
        );

        const finalUrl = new URL(page.url());

        // Avoid reporting an error page as a successful audit.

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

        console.log(
            'Website opened:',
            website.origin
        );


        // SECTION 9: DESKTOP, MOBILE-WIDTH AND REFLOW AUDITS

        stage = 'audit';
        const auditedUrl = finalUrl.href;
        const startedAt = Date.now();

        const desktopResult = await runAxeAudit(page, auditedUrl);
        const audits = [{ name: 'Desktop', result: desktopResult }];
        const visualEvidence = [];
        if (visualRequested) {
            visualEvidence.push(await captureViewportEvidence(
                page, desktopViewport, 'Desktop', desktopResult, auditedUrl
            ));
        }
        let mobileResult = null;
        const layoutChecks = [];

        // Reuse the same browser and page to avoid launching another browser.
        // These are responsive viewport snapshots, not physical-device tests.
        try {
            await setAuditViewport(page, mobileViewport, auditedUrl);
            try {
                layoutChecks.push(await inspectHorizontalOverflow(
                    page, mobileViewport, auditedUrl
                ));
            } catch (error) {
                layoutChecks.push({ width: mobileViewport.width, status: 'unavailable' });
            }
            mobileResult = await runAxeAudit(page, auditedUrl);
            audits.push({ name: 'Mobile', result: mobileResult });
            if (visualRequested) {
                visualEvidence.push(await captureViewportEvidence(
                    page, mobileViewport, 'Mobile', mobileResult, auditedUrl
                ));
            }
        } catch (error) {
            console.warn('Mobile-width audit unavailable:', error.message);
            if (visualRequested && !visualEvidence.some(item => item.name === 'Mobile')) {
                visualEvidence.push({
                    name: 'Mobile', width: mobileViewport.width, height: mobileViewport.height,
                    status: 'unavailable'
                });
            }
            if (!layoutChecks.some(check => check.width === mobileViewport.width)) {
                layoutChecks.push({ width: mobileViewport.width, status: 'unavailable' });
            }
        }

        try {
            await setAuditViewport(page, narrowViewport, auditedUrl);
            layoutChecks.push(await inspectHorizontalOverflow(
                page, narrowViewport, auditedUrl
            ));
        } catch (error) {
            console.warn('Narrow layout check unavailable:', error.message);
            layoutChecks.push({ width: narrowViewport.width, status: 'unavailable' });
        }

        // SECTION 10–12: COMBINE RULES AND RECORD AUDIT COVERAGE

        const { violations, summary, notApplicable } = mergeAuditResults(audits);

        summary.coverage = {
            version: 2,
            status: mobileResult && layoutChecks.every(check => check.status !== 'unavailable')
                ? 'complete' : 'partial',
            viewports: [
                viewportCoverage('Desktop', desktopViewport, desktopResult),
                viewportCoverage('Mobile', mobileViewport, mobileResult)
            ],
            layoutChecks,
            notApplicable,
            durationMs: Date.now() - startedAt,
            tags: auditTags,
            finalUrl: auditedUrl
        };

        // SECTION 13: SAVE THE SCAN IN SQLITE

        let scanId = null;
        let historySaved = false;

        try {
            scanId = saveScan(
                req.ownerHash,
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


        // SECTION 14: SEND REPORT TO THE FRONTEND

        return res.json({
            success: true,
            website: website.href,
            scanId,
            scannedAt: new Date().toISOString(),
            historySaved,
            summary,
            violations,
            // Images are session-only; SQLite still saves only structured audit data.
            visualRequested,
            visualEvidence
        });

    } catch (error) {
        console.error('Scan error:', requestId, stage, error.message);
        let message = 'The audit could not finish. Please try again.';
        let status = 500;
        if (timedOut || error.name === 'TimeoutError') {
            message = 'The website took too long to load or audit. Try again with visual evidence disabled.';
            status = 504;
        } else if (stage === 'browser') {
            message = 'The scanner could not start its browser. Check the backend deployment logs.';
        } else if (stage === 'navigation') {
            message = 'The public website could not be opened. It may be unavailable, blocked, or require login.';
            status = 422;
        }
        return res.status(status).json({ success: false, message, requestId });

    } finally {
        // Always clean up the browser and timeout.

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
                console.warn('Proxy closing error:', error.message);
            }
        }

        // Allow the next accessibility audit.
        scanInProgress = false;
    }
});


// SECTION 15: GLOBAL ERROR HANDLING

app.use((error, req, res, next) => {
    console.error(
        'Backend error:',
        error.message
    );

    if (
        error.message === 'Origin not allowed by CORS'
    ) {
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


// SECTION 16: START THE SERVER

app.listen(
    PORT,
    isProduction ? '0.0.0.0' : '127.0.0.1',
    () => {
        console.log(
            `Porchlight backend running on port ${PORT}`
        );
    }
);
