
// ==========================================
// ACCESSLENS BACKEND
// Express + Playwright + axe-core + SQLite
// ==========================================


// SECTION 1: IMPORT REQUIRED TOOLS

const express = require('express')
const cors = require('cors')
const { chromium } = require('playwright')
const AxeBuilder = require('@axe-core/playwright').default
const dns = require('node:dns').promises
const net = require('node:net')

// Import our database functions from db.js.
const {
    saveScan,
    getScanHistory,
    getScanById
} = require('./db')


// SECTION 2: CREATE THE SERVER

const app = express()
const PORT = 3001

app.use(cors({
    origin: 'http://localhost:5173'
}))

app.use(express.json())


// SECTION 3: CHECK PRIVATE IPv4 ADDRESSES

function isPrivateIPv4(ip) {

    const parts = ip.split('.').map(Number)
    const [a, b] = parts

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
        (a === 198 && (b === 18 || b === 19))
    )
}


// SECTION 4: CHECK WHETHER A WEBSITE IS SAFE

async function isSafeWebsite(url) {

    try {

        if (
            url.protocol !== 'http:' &&
            url.protocol !== 'https:'
        ) {
            return false
        }

        if (url.username || url.password) {
            return false
        }

        const hostname = url.hostname.toLowerCase()

        if (
            hostname === 'localhost' ||
            hostname.endsWith('.localhost') ||
            hostname.endsWith('.local')
        ) {
            return false
        }

        if (net.isIP(hostname)) {

            if (net.isIPv4(hostname)) {
                return !isPrivateIPv4(hostname)
            }

            return /^[23]/i.test(hostname)
        }

        const addresses = await dns.lookup(hostname, {
            all: true
        })

        if (addresses.length === 0) {
            return false
        }

        return addresses.every((item) => {

            if (net.isIPv4(item.address)) {
                return !isPrivateIPv4(item.address)
            }

            return /^[23]/i.test(item.address)

        })

    } catch (error) {

        console.error('Website safety check failed:', error.message)
        return false

    }
}


// SECTION 5: BACKEND HEALTH CHECK

app.get('/', (req, res) => {

    res.send('AccessLens backend is running!')

})


// ==========================================
// SECTION 6: SCAN HISTORY API
// ==========================================


// Get all previous scans.

app.get('/api/history', (req, res) => {

    try {

        const history = getScanHistory()

        res.json({
            success: true,
            total: history.length,
            history: history
        })

    } catch (error) {

        console.error('History retrieval error:', error)

        res.status(500).json({
            success: false,
            message: 'Could not retrieve scan history.'
        })

    }

})


// Get one previous scan using its ID.

app.get('/api/history/:id', (req, res) => {

    const scanId = Number(req.params.id)

    // Check that the ID is a valid positive integer.
    if (
        !Number.isSafeInteger(scanId) ||
        scanId <= 0
    ) {

        return res.status(400).json({
            success: false,
            message: 'Please provide a valid scan ID.'
        })

    }

    try {

        const scan = getScanById(scanId)

        if (!scan) {

            return res.status(404).json({
                success: false,
                message: 'Scan record not found.'
            })

        }

        res.json({
            success: true,
            scan: scan
        })

    } catch (error) {

        console.error('Individual scan retrieval error:', error)

        res.status(500).json({
            success: false,
            message: 'Could not retrieve this scan.'
        })

    }

})


// ==========================================
// SECTION 7: WEBSITE SCANNING API
// ==========================================

app.post('/api/scan', async (req, res) => {

    // Receive the website URL from React.
    const { url } = req.body || {}

    if (!url) {

        return res.status(400).json({
            success: false,
            message: 'Please provide a website URL.'
        })

    }

    let website

    try {

        website = new URL(url)

    } catch (error) {

        return res.status(400).json({
            success: false,
            message: 'Please enter a valid website URL.'
        })

    }

    // Check the website before visiting it.
    if (!(await isSafeWebsite(website))) {

        return res.status(400).json({
            success: false,
            message: 'This website address is not allowed.'
        })

    }

    let browser

    try {

        console.log('Starting scan:', website.href)

        // Launch a browser in the background.
        browser = await chromium.launch({
            headless: true
        })

        // Create a browser session and page.
        const context = await browser.newContext()
        const page = await context.newPage()

        // Check outgoing website requests.
        await page.route('**/*', async (route) => {

            const requestUrl = route.request().url()

            if (
                requestUrl.startsWith('http://') ||
                requestUrl.startsWith('https://')
            ) {

                let requestIsSafe = false

                try {

                    requestIsSafe = await isSafeWebsite(
                        new URL(requestUrl)
                    )

                } catch (error) {

                    requestIsSafe = false

                }

                if (!requestIsSafe) {
                    return route.abort()
                }

            }

            return route.continue()

        })

        // Load the website.
        await page.goto(website.href, {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        })

        console.log('Website opened:', website.href)

        // Run accessibility checks using axe-core.
        const results = await new AxeBuilder({ page })
            .withTags([
                'wcag2a',
                'wcag2aa',
                'wcag21a',
                'wcag21aa',
                'wcag22aa',
                'best-practice'
            ])
            .analyze()


        // SECTION 8: ORGANISE ACCESSIBILITY VIOLATIONS

        const violations = results.violations.map((violation) => ({

            id: violation.id,

            impact: violation.impact,

            description: violation.description,

            help: violation.help,

            helpUrl: violation.helpUrl,

            // Include up to 20 affected HTML elements per rule.
            nodes: violation.nodes.slice(0, 20).map((node) => ({

                html: node.html,

                target: node.target,

                failureSummary: node.failureSummary

            }))

        }))


        // SECTION 9: CREATE THE SUMMARY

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

        }


        // SECTION 10: SAVE THE SCAN IN SQLITE

        let scanId = null
        let historySaved = false

        try {

            // Save the website, summary and violations.
            scanId = saveScan(
                website.href,
                summary,
                violations
            )

            historySaved = true

            console.log('Scan saved with ID:', scanId)

        } catch (databaseError) {

            // A database problem should not hide a successful scan.
            console.error('Could not save scan:', databaseError)

        }


        // SECTION 11: SEND THE REPORT TO REACT

        return res.json({

            success: true,

            website: website.href,

            scanId: scanId,

            historySaved: historySaved,

            summary: summary,

            violations: violations

        })

    } catch (error) {

        console.error('Scan error:', error)

        return res.status(500).json({

            success: false,

            message: 'The website could not be scanned. Please check the URL and try again.'

        })

    } finally {

        // Always close the browser after the scan.
        if (browser) {
            await browser.close()
        }

    }

})


// ==========================================
// SECTION 12: START THE BACKEND SERVER
// ==========================================

app.listen(PORT, () => {

    console.log(`AccessLens server running on port ${PORT}`)

})
