
const { chromium } = require('playwright')
const AxeBuilder = require('@axe-core/playwright').default

async function testAccessibility() {

    // 1. Launch the browser
    const browser = await chromium.launch({
        headless: true
    })

    try {

        // 2. Create a browser context
        const context = await browser.newContext()

        // 3. Create a page inside that context
        const page = await context.newPage()

        // 4. Open a website
        await page.goto('https://example.com', {
            waitUntil: 'domcontentloaded'
        })

        console.log('Website opened successfully!')

        // 5. Run accessibility checks
        const results = await new AxeBuilder({ page }).analyze()

        // 6. Display scan results
        console.log('\nAccessibility scan completed!')
        console.log('Violations found:', results.violations.length)
        console.log('Passed checks:', results.passes.length)
        console.log('Incomplete checks:', results.incomplete.length)

        // 7. Display detected violations
        results.violations.forEach((violation) => {

            console.log('\nIssue:', violation.id)
            console.log('Impact:', violation.impact)
            console.log('Description:', violation.description)

        })

    } catch (error) {

        console.log('Something went wrong:', error.message)

    } finally {

        // 8. Close the browser
        await browser.close()
    }
}

testAccessibility()
