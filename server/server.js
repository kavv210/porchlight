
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

// Set FRONTEND_URL on Render to your deployed Vercel URL.
// Multiple origins can be separated with commas.
const allowedOrigins = (
    process.env.FRONTEND_URL || 'http://localhost:5173'
)
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests without an Origin header, such as health checks.
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }

        return callback(new Error('Origin not allowed by CORS'));
    }
}));

app.use(express.json({ limit: '1mb' }));

// SECTION 3: CHECK PRIVATE IPv4 ADDRESSES

function isPrivateIPv4(ip) {
    const parts = ip.split('.').map(Number);

    if (parts.length !== 4 || parts.some(part =>
        !Number.isInteger(part) || part < 0 || part > 255
    )) {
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
        (a === 192 && b === 88 && c === 99) ||
        (a === 198 && (b === 18 || b === 19)) ||
        (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113)
    );
}

// SECTION 4: CHECK WHETHER A WEBSITE IS SAFE

async function isSafeWebsite(url) {
    try {
        if (
            url.protocol !== 'http:' &&
            url.protocol !== 'https:'
        ) {
            return false;
        }

        if (url.username || url.password) {
            return false;
        }

        const hostname = url.hostname.toLowerCase();

        if (
            hostname === 'localhost' ||
            hostname.endsWith('.localhost') ||
            hostname.endsWith('.local')
        ) {
            return false;
        }

        // For this MVP, allow only public IPv4 destinations.
        // IPv6 destinations are rejected until proper IPv6
        // address-range validation is implemented.
        if (net.isIP(hostname)) {
            return (
                net.isIPv4(hostname) &&
                !isPrivateIPv4(hostname)
            );
        }

        const addresses = await dns.lookup(hostname, {
            all: true,
            verbatim: true
        });

        if (addresses.length === 0) {
            return false;
        }

        // Reject the hostname if any DNS result is private,
        // reserved, or IPv6.
        return addresses.every(item =>
            net.isIPv4(item.address) &&
            !isPrivateIPv4(item.address)
        );

    } catch (error) {
        console.error('Website safety check failed:', error.message);
        return false;
    }
}

// SECTION 5: BACKEND HEALTH CHECK

app.get('/', (req, res) => {
    res.send('Porchlight backend is running!');
});

app.get('/health', (req, res) => {
    res.json({
        success: true,
        message: 'Porchlight backend is healthy'
    });
});

// SECTION 6: SCAN HISTORY API

// Get all previous scans.

app.get('/api/history', (req, res) => {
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

// Get one previous scan.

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
        console.error('Individual scan retrieval error:', error);

        res.status(500).json({
            success: false,
            message: 'Could not retrieve this scan.'
        });
    }
});

// SECTION 7: WEBSITE SCANNING API

app.post('/api/scan', async (req, res) => {
    const { url } = req.body || {};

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

    // Check the destination before opening it.
    if (!(await isSafeWebsite(website))) {
        return res.status(400).json({
            success: false,
            message: 'This website address is not allowed.'
        });
    }

    let browser;

    try {
        console.log('Starting scan:', website.href);

        browser = await chromium.launch({
            headless: true
        });

        const context = await browser.newContext();
        const page = await context.newPage();

        // Set a reasonable limit for navigation.
        page.setDefaultNavigationTimeout(30000);

        // Check outgoing HTTP and HTTPS requests,
        // including requests made after redirects.
        await page.route('**/*', async (route) => {
            const requestUrl = route.request().url();

            if (
                requestUrl.startsWith('http://') ||
                requestUrl.startsWith('https://')
            ) {
                let requestIsSafe = false;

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

        // Open the website.
        await page.goto(website.href, {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });

        console.log('Website opened:', website.href);

        // Run accessibility checks.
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

        // SECTION 8: ORGANISE VIOLATIONS

        const violations = results.violations.map(violation => ({
            id: violation.id,
            impact: violation.impact,
            description: violation.description,
            help: violation.help,
            helpUrl: violation.helpUrl,

            nodes: violation.nodes.slice(0, 20).map(node => ({
                html: node.html,
                target: node.target,
                failureSummary: node.failureSummary
            }))
        }));

        // SECTION 9: CREATE SUMMARY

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

        // SECTION 10: SAVE SCAN IN SQLITE

        let scanId = null;
        let historySaved = false;

        try {
            scanId = saveScan(
                website.href,
                summary,
                violations
            );

            historySaved = true;

            console.log('Scan saved with ID:', scanId);

        } catch (databaseError) {
            console.error('Could not save scan:', databaseError);
        }

        // SECTION 11: SEND REPORT TO REACT

        return res.json({
            success: true,
            website: website.href,
            scanId,
            historySaved,
            summary,
            violations
        });

    } catch (error) {
        console.error('Scan error:', error);

        return res.status(500).json({
            success: false,
            message: 'The website could not be scanned. Please check the URL and try again.'
        });

    } finally {
        if (browser) {
            try {
                await browser.close();
            } catch (closeError) {
                console.error('Browser closing error:', closeError);
            }
        }
    }
});

// SECTION 12: HANDLE ERRORS

app.use((error, req, res, next) => {
    console.error('Backend error:', error.message);

    if (error.message === 'Origin not allowed by CORS') {
        return res.status(403).json({
            success: false,
            message: 'This website is not allowed to access the backend.'
        });
    }

    res.status(500).json({
        success: false,
        message: 'An unexpected server error occurred.'
    });
});

// SECTION 13: START SERVER

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Porchlight backend running on port ${PORT}`);
});
