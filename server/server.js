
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

const {
    saveScan,
    getScanHistory,
    getScanById
} = require('./db');

// SECTION 2: CREATE THE SERVER

const app = express();

const PORT = process.env.PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production';

// Public deployments use trusted demo targets until
// proper network-level isolation is implemented.

const demoHosts = (
    process.env.SCAN_ALLOWED_HOSTS || 'example.com'
)
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);

let scanInProgress = false;

// Configure allowed frontend addresses.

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

async function isSafeWebsite(url) {
    try {
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            (url.port && !['80', '443'].includes(url.port))
        ) {
            return false;
        }

        const hostname = url.hostname
            .toLowerCase()
            .replace(/^\[|\]$/g, '')
            .replace(/\.$/, '');

        if (
            hostname === 'localhost' ||
            hostname.endsWith('.localhost') ||
            hostname.endsWith('.local')
        ) {
            return false;
        }

        function isPublicIP(address) {
            if (net.isIPv4(address)) {
                return !isPrivateIPv4(address);
            }

            if (net.isIPv6(address)) {
                return isPublicIPv6(address);
            }

            return false;
        }

        // Handle direct IP addresses.

        if (net.isIP(hostname)) {
            return isPublicIP(hostname);
        }

        // Resolve the website's DNS records.

        const addresses = await dns.lookup(hostname, {
            all: true
        });

        return (
            addresses.length > 0 &&
            addresses.every(item =>
                isPublicIP(item.address)
            )
        );

    } catch (error) {
        console.error(
            'Website safety check failed:',
            error.message
        );

        return false;
    }
}


// SECTION 6: BACKEND HEALTH CHECK

app.get('/', (req, res) => {
    res.send('Porchlight backend is running!');
});

app.get('/health', (req, res) => {
    res.json({
        success: true,
        message: 'Porchlight backend is healthy'
    });
});


// SECTION 7: SCAN HISTORY API

// Retrieve all saved accessibility reports.

app.get('/api/history', (req, res) => {
    try {
        const history = getScanHistory();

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


// Retrieve an individual accessibility report.

app.get('/api/history/:id', (req, res) => {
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


// SECTION 8: WEBSITE SCANNING API

app.post('/api/scan', async (req, res) => {
    const { url } = req.body || {};

    // Validate the request.

    if (typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({
            success: false,
            message: 'Please provide a website URL.'
        });
    }

    let website;

    try {
        website = new URL(url.trim());

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: 'Please enter a valid website URL.'
        });
    }

    // Restrict the hosted demonstration to approved websites.

    if (
        isProduction &&
        !demoHosts.includes(
            website.hostname.toLowerCase()
        )
    ) {
        return res.status(403).json({
            success: false,
            message:
                'This deployed demo only scans approved websites. Try https://example.com.'
        });
    }

    // Check the destination before opening it.

    if (!(await isSafeWebsite(website))) {
        return res.status(400).json({
            success: false,
            message: 'This website address is not allowed.'
        });
    }

    // Prevent multiple browser instances from overloading
    // the backend at the same time.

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

    try {
        console.log(
            'Starting scan:',
            website.origin
        );

        // Launch Chromium.

        browser = await chromium.launch({
            headless: true,
            timeout: 20000
        });

        // Interrupt a scan that runs for too long.

        scanTimer = setTimeout(() => {
            browser.close().catch(() => {});
        }, 60000);

        const context = await browser.newContext({
            serviceWorkers: 'block'
        });

        const page = await context.newPage();

        page.setDefaultNavigationTimeout(30000);

        // Validate outgoing browser requests.
        // This is not a complete substitute for
        // network-level security and isolation.

        await context.route('**/*', async route => {
            const requestUrl = route.request().url();

            if (
                requestUrl.startsWith('http://') ||
                requestUrl.startsWith('https://')
            ) {
                let requestIsSafe = false;

                if (
                    isProduction &&
                    route.request().isNavigationRequest() &&
                    !demoHosts.includes(
                        new URL(requestUrl)
                            .hostname.toLowerCase()
                    )
                ) {
                    return route.abort();
                }

                try {
                    requestIsSafe = await isSafeWebsite(
                        new URL(requestUrl)
                    );

                } catch (error) {
                    requestIsSafe = false;
                }

                if (!requestIsSafe) {
                    return route.abort();
                }
            }

            return route.continue();
        });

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
            (
                isProduction &&
                !demoHosts.includes(
                    finalUrl.hostname.toLowerCase()
                )
            )
        ) {
            return res.status(422).json({
                success: false,
                message:
                    'The website did not return an accessible page. Try another approved URL.'
            });
        }

        console.log(
            'Website opened:',
            website.origin
        );


        // SECTION 9: RUN ACCESSIBILITY CHECKS

        const results = await new AxeBuilder({ page })
            .withTags([
                'wcag2a',
                'wcag2aa',
                'wcag21a',
                'wcag21aa',
                'wcag22aa',
                'best-practice'
            ])
            .analyze();


        // SECTION 10: ORGANISE ACCESSIBILITY VIOLATIONS

        const violations = results.violations.map(
            violation => ({
                id: violation.id,
                impact: violation.impact,
                description: violation.description,
                help: violation.help,
                helpUrl: violation.helpUrl,

                // Total number of affected elements.

                nodeCount: violation.nodes.length,

                // Limit stored element examples to 20.

                nodes: violation.nodes
                    .slice(0, 20)
                    .map(node => ({
                        html: node.html,
                        target: node.target,
                        failureSummary: node.failureSummary
                    }))
            })
        );


        // SECTION 11: CREATE THE AUDIT SUMMARY

        const summary = {
            violations: violations.length,

            passed: results.passes.length,

            incomplete: results.incomplete.length,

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
            ).length
        };


        // SECTION 12: MANUAL ACCESSIBILITY CHECKS

        // These rules require further human review.

        const manualChecks = results.incomplete.map(
            issue => ({
                id: issue.id,
                help: issue.help,
                description: issue.description,
                helpUrl: issue.helpUrl,
                nodeCount: issue.nodes.length
            })
        );

        summary.manualChecks = manualChecks;


        // SECTION 13: SAVE THE SCAN IN SQLITE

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


        // SECTION 14: SEND REPORT TO THE FRONTEND

        return res.json({
            success: true,
            website: website.href,
            scanId,
            scannedAt: new Date().toISOString(),
            historySaved,
            summary,
            violations
        });

    } catch (error) {
        console.error('Scan error:', error);

        return res.status(500).json({
            success: false,
            message:
                'The website could not be scanned. Please check the URL and try again.'
        });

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
