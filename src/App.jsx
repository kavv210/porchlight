import { useState, useEffect, useRef } from 'react'
import './App.css'
import { getIssueExplanation } from './data/accessibilityRules'
const API_BAE = import.meta.env.VITE_API_URL || 'http://localhost:3001'

function App() {
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const [isScanning, setIsScanning] = useState(false)
  const [scanResults, setScanResults] = useState(null)

  const [scanHistory, setScanHistory] = useState([])
  const [isHistoryLoading, setIsHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('porchlight-theme') || 'light'
  })

  const [textSize, setTextSize] = useState('normal')
  const [highContrast, setHighContrast] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [showAccessibility, setShowAccessibility] = useState(false)

  // Cursor trail elements are updated directly to avoid rerendering on mouse movement.
  const trailRefs = useRef([])
  const trailPositions = useRef([])

  useEffect(() => {
    localStorage.setItem('porchlight-theme', theme)
  }, [theme])

  async function loadScanHistory() {
    setIsHistoryLoading(true)
    setHistoryError('')

    try {
      const response = await fetch('${API_BASE}/api/history')
      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not load scan history.')
      }

      setScanHistory(Array.isArray(data.history) ? data.history : [])
    } catch (error) {
      console.error('History error:', error)
      setHistoryError(error.message || 'Could not load scan history.')
    } finally {
      setIsHistoryLoading(false)
    }
  }

  useEffect(() => {
    loadScanHistory()
  }, [])

  async function viewPreviousScan(scanId) {
    try {
      const response = await fetch(
        `${API_BASE}/api/history/${scanId}`
      )

      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not open this report.')
      }

      setScanResults(data.scan)
      setMessage('Previous scan report loaded successfully.')
      setMessageType('success')

      document.getElementById('results')?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth'
      })
    } catch (error) {
      console.error('Previous scan error:', error)
      setMessage(error.message || 'Could not open the report.')
      setMessageType('error')
    }
  }

  async function handleScan(event) {
    event.preventDefault()

    if (!url.trim()) {
      setMessage('Please enter a website URL first.')
      setMessageType('error')
      return
    }

    let website

    try {
      const enteredUrl = url.trim()

      website = new URL(
        enteredUrl.match(/^https?:\/\//i)
          ? enteredUrl
          : `https://${enteredUrl}`
      )

      if (!['http:', 'https:'].includes(website.protocol)) {
        throw new Error('Invalid website protocol.')
      }
    } catch {
      setMessage('Please enter a valid website address.')
      setMessageType('error')
      return
    }

    setIsScanning(true)
    setMessage('Scanning your website. Please wait...')
    setMessageType('info')
    setScanResults(null)

    try {
      const response = await fetch('${API_BASE}/api/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url: website.href })
      })

      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'The scan could not be completed.')
      }

      if (!data.summary || !Array.isArray(data.violations)) {
        throw new Error('The backend returned an incomplete report.')
      }

      setScanResults(data)
      setMessage('Website scan completed successfully!')
      setMessageType('success')

      await loadScanHistory()
    } catch (error) {
      console.error('Scan error:', error)
      setMessage(error.message || 'Something went wrong during the scan.')
      setMessageType('error')
    } finally {
      setIsScanning(false)
    }
  }

  function getSeverityClass(impact) {
    if (!impact) return 'minor'
    return impact.toLowerCase()
  }

  function getNumber(value) {
    return typeof value === 'number' ? value : 0
  }

  function formatScanDate(dateValue) {
    if (!dateValue) return 'Date unavailable'

    const date = new Date(
      dateValue.includes('Z')
        ? dateValue
        : `${dateValue.replace(' ', 'T')}Z`
    )

    if (Number.isNaN(date.getTime())) return 'Date unavailable'

    return date.toLocaleString()
  }

  // Spotlight and fading cursor trail.
  function handlePointerMove(event) {
    if (reducedMotion || event.pointerType !== 'mouse') return

    if (window.matchMedia('(pointer: coarse)').matches) return

    const root = event.currentTarget
    const rect = root.getBoundingClientRect()

    root.style.setProperty(
      '--pointer-x',
      `${event.clientX - rect.left}px`
    )

    root.style.setProperty(
      '--pointer-y',
      `${event.clientY - rect.top}px`
    )

    // Keep a short trail of recent mouse positions.
    trailPositions.current.unshift({
      x: event.clientX,
      y: event.clientY
    })

    trailPositions.current = trailPositions.current.slice(0, 7)

    trailRefs.current.forEach((node, index) => {
      if (!node) return

      const position = trailPositions.current[index]

      if (position) {
        node.style.transform =
          `translate3d(${position.x}px, ${position.y}px, 0)`
        node.style.opacity = String(Math.max(0, 0.42 - index * 0.055))
      }
    })
  }

  function handlePointerLeave() {
    trailRefs.current.forEach(node => {
      if (node) node.style.opacity = '0'
    })
  }

  // Analytics calculations.
  const analytics = scanHistory.reduce(
    (totals, scan) => {
      const summary = scan.summary || {}

      totals.violations += getNumber(summary.violations)
      totals.passed += getNumber(summary.passed)
      totals.incomplete += getNumber(summary.incomplete)
      totals.critical += getNumber(summary.critical)
      totals.serious += getNumber(summary.serious)
      totals.moderate += getNumber(summary.moderate)
      totals.minor += getNumber(summary.minor)

      return totals
    },
    {
      violations: 0,
      passed: 0,
      incomplete: 0,
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0
    }
  )

  const totalSavedScans = scanHistory.length
  const totalChecks = analytics.passed + analytics.violations

  const issueFrequency = {}

  scanHistory.forEach(scan => {
    if (!Array.isArray(scan.violations)) return

    scan.violations.forEach(issue => {
      if (!issue.id) return

      if (!issueFrequency[issue.id]) {
        issueFrequency[issue.id] = {
          id: issue.id,
          name: issue.help || issue.id,
          count: 0,
          impact: issue.impact || 'unknown'
        }
      }

      issueFrequency[issue.id].count += 1
    })
  })

  const mostCommonIssues = Object.values(issueFrequency)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)

  const recentScans = scanHistory.slice(0, 5).reverse()

  const highestRecentViolations = Math.max(
    1,
    ...recentScans.map(scan => getNumber(scan.summary?.violations))
  )

  return (
    <div
      className={`app ${theme === 'dark' ? 'theme-dark' : ''} ${
        highContrast ? 'high-contrast' : ''
      } ${reducedMotion ? 'reduced-motion' : ''} text-${textSize}`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* Decorative cursor trail */}
      <div className="cursor-trail-layer" aria-hidden="true">
        {Array.from({ length: 7 }, (_, index) => (
          <span
            className="cursor-trail-dot"
            key={index}
            ref={element => {
              trailRefs.current[index] = element
            }}
          />
        ))}
      </div>

      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      {/* SIDEBAR */}
      <aside className="sidebar">
        <a className="logo" href="#dashboard" aria-label="Porchlight home">
          PORCH<span>LIGHT</span>
          <small>ACCESSIBILITY STUDIO</small>
        </a>

        <div className="sidebar-intro">
          <span className="sidebar-kicker">YOUR WORKSPACE</span>
          <p>A more thoughtful kind of internet.</p>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <a href="#dashboard" className="active">
            <span>01</span> Overview
          </a>
          <a href="#scanner">
            <span>02</span> Website audit
          </a>
          <a href="#analytics">
            <span>03</span> Insights
          </a>
          <a href="#results">
            <span>04</span> Audit report
          </a>
          <a href="#history">
            <span>05</span> Your history
          </a>
          <a href="#learning">
            <span>06</span> Field notes
          </a>
          <a href="#contact">
            <span>07</span> Contact
          </a>
        </nav>

        <div className="sidebar-bottom">
          <span className="sidebar-kicker">THE PORCHLIGHT IDEA</span>
          <p>
            Better digital spaces begin when we make room for everyone.
          </p>
          <span className="sidebar-mark">✳</span>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="main-content" id="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            <span>PORCHLIGHT</span>
            <span className="breadcrumb-slash">/</span>
            <span>Your workspace</span>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="theme-toggle"
              onClick={() =>
                setTheme(current => current === 'light' ? 'dark' : 'light')
              }
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
              aria-pressed={theme === 'dark'}
            >
              <span aria-hidden="true">
                {theme === 'light' ? '☾' : '☀'}
              </span>
              {theme === 'light' ? 'Dark mode' : 'Light mode'}
            </button>

            <button
              type="button"
              className="accessibility-toggle"
              onClick={() => setShowAccessibility(!showAccessibility)}
              aria-expanded={showAccessibility}
              aria-controls="accessibility-panel"
            >
              <span aria-hidden="true">◉</span>
              Accessibility preferences
            </button>

            <span className="topbar-edition">INCLUSIVE BY DESIGN</span>
          </div>
        </header>

        {/* ACCESSIBILITY PREFERENCES */}
        {showAccessibility && (
          <section
            className="accessibility-panel"
            id="accessibility-panel"
            aria-label="Display accessibility preferences"
          >
            <div className="accessibility-panel-heading">
              <div>
                <span className="eyebrow">YOUR EXPERIENCE</span>
                <h2>Make yourself comfortable.</h2>
              </div>

              <button
                type="button"
                className="close-preferences"
                onClick={() => setShowAccessibility(false)}
                aria-label="Close accessibility preferences"
              >
                ×
              </button>
            </div>

            <div className="preference-row">
              <div>
                <strong>Text size</strong>
                <p>Adjust the reading size across the page.</p>
              </div>

              <div className="preference-buttons" aria-label="Text size">
                {[
                  ['normal', 'Default'],
                  ['large', 'Larger'],
                  ['larger', 'Largest']
                ].map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={textSize === value ? 'selected' : ''}
                    onClick={() => setTextSize(value)}
                    aria-pressed={textSize === value}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="preference-row">
              <div>
                <strong>High contrast</strong>
                <p>Increase contrast between text and backgrounds.</p>
              </div>

              <button
                type="button"
                className={`preference-switch ${highContrast ? 'on' : ''}`}
                onClick={() => setHighContrast(!highContrast)}
                role="switch"
                aria-checked={highContrast}
              >
                {highContrast ? 'On' : 'Off'}
              </button>
            </div>

            <div className="preference-row">
              <div>
                <strong>Reduce motion</strong>
                <p>Turn off decorative movement and transitions.</p>
              </div>

              <button
                type="button"
                className={`preference-switch ${reducedMotion ? 'on' : ''}`}
                onClick={() => setReducedMotion(!reducedMotion)}
                role="switch"
                aria-checked={reducedMotion}
              >
                {reducedMotion ? 'On' : 'Off'}
              </button>
            </div>

            <button
              type="button"
              className="reset-preferences"
              onClick={() => {
                setTextSize('normal')
                setHighContrast(false)
                setReducedMotion(false)
                setTheme('light')
              }}
            >
              Reset display preferences
            </button>
          </section>
        )}

        {/* HERO */}
        <section className="welcome" id="dashboard">
          <div className="hero-copy">
            <p className="eyebrow">A DIGITAL ACCESSIBILITY STUDIO</p>

            <h1>
              The internet should feel like
              <em> a place for everyone.</em>
            </h1>

            <p className="hero-description">
              A considered approach to website accessibility. Discover
              barriers, understand the people they affect, and make your
              digital spaces more welcoming.
            </p>

            <a className="hero-link" href="#scanner">
              Begin an accessibility audit <span>↗</span>
            </a>
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-orbit orbit-one"></div>
            <div className="hero-orbit orbit-two"></div>
            <div className="hero-sun"></div>

            <div className="hero-art-caption">
              <span>DESIGNED FOR</span>
              <strong>Everyone.</strong>
            </div>

            <span className="hero-star star-one">✳</span>
            <span className="hero-star star-two">✦</span>
          </div>

          <div className="hero-bottom-line">
            <span>01 — ACCESSIBILITY IS NOT AN AFTERTHOUGHT</span>
            <span>MADE WITH INTENTION · BUILT FOR PEOPLE</span>
          </div>
        </section>

        {/* SCANNER */}
        <section className="scanner-section" id="scanner">
          <div className="section-topline">
            <span className="eyebrow">01 / THE AUDIT ROOM</span>
            <span className="section-note">AUTOMATED WEBSITE CHECK</span>
          </div>

          <div className="scanner-heading">
            <div>
              <h2>Let's take a closer look.</h2>
              <p>
                Enter a public website address to begin identifying
                common accessibility barriers.
              </p>
            </div>

            <span className="scanner-number">01</span>
          </div>

          <form className="scan-form" onSubmit={handleScan}>
            <label className="url-input-wrapper">
              <span>WEBSITE ADDRESS</span>
              <input
                type="url"
                value={url}
                onChange={event => setUrl(event.target.value)}
                placeholder="https://yourwebsite.com"
                aria-label="Website URL"
                disabled={isScanning}
              />
            </label>

            <button
              type="submit"
              className="scan-button"
              disabled={isScanning}
            >
              {isScanning ? 'Scanning...' : 'Begin audit ↗'}
            </button>
          </form>

          <div className="scanner-footnote">
            <span>✳</span>
            <p>
              Your scan checks common automated accessibility rules.
              It is a starting point, not a complete accessibility assessment.
            </p>
          </div>

          {isScanning && (
            <div className="scanning-animation" role="status" aria-live="polite">
              <div className="scanning-animation-heading">
                <span className="scanning-indicator"></span>
                ANALYSING WEBSITE ACCESSIBILITY
              </div>

              <div className="scanning-track">
                <div className="scanning-line"></div>
              </div>

              <p>
                Examining the page for common accessibility barriers.
                Please wait while the audit runs.
              </p>
            </div>
          )}

          {message && (
            <div
              className={`message ${messageType}`}
              role={messageType === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              {message}
            </div>
          )}
        </section>

        {/* OVERVIEW */}
        <section className="stats-section">
          <div className="section-heading">
            <div>
              <span className="eyebrow">02 / YOUR ACTIVITY</span>
              <h2>A little overview.</h2>
            </div>

            <p>Every audit is another opportunity to improve.</p>
          </div>

          <div className="stats-grid">
            <div className="stat-card stat-featured">
              <span className="stat-index">01</span>
              <p>Total saved scans</p>
              <h3>{totalSavedScans}</h3>
              <span className="stat-caption">
                Website audits in your history
              </span>
            </div>

            <div className="stat-card">
              <span className="stat-index">02</span>
              <p>Violations found</p>
              <h3>{analytics.violations}</h3>
              <span className="stat-caption">Across saved audits</span>
            </div>

            <div className="stat-card">
              <span className="stat-index">03</span>
              <p>Checks passed</p>
              <h3>{analytics.passed}</h3>
              <span className="stat-caption">Automated checks passed</span>
            </div>

            <div className="stat-card">
              <span className="stat-index">04</span>
              <p>Need a closer look</p>
              <h3>{analytics.incomplete}</h3>
              <span className="stat-caption">
                Checks requiring manual review
              </span>
            </div>
          </div>
        </section>

        {/* ANALYTICS */}
        <section className="analytics-section" id="analytics">
          <div className="section-heading">
            <div>
              <span className="eyebrow">03 / THE BIGGER PICTURE</span>
              <h2>Patterns worth noticing.</h2>
            </div>

            <p>Insights gathered from your saved website audits.</p>
          </div>

          {totalSavedScans === 0 ? (
            <div className="analytics-empty">
              <span className="empty-symbol">✳</span>
              <h3>Your insights will take shape here.</h3>
              <p>
                Complete your first audit to start building your
                accessibility overview.
              </p>
            </div>
          ) : (
            <>
              <div className="analytics-panel">
                <div className="panel-heading">
                  <div>
                    <span className="eyebrow">01 / SEVERITY</span>
                    <h3>What needs attention?</h3>
                    <p>Violations grouped by their reported severity.</p>
                  </div>

                  <span className="panel-count">
                    {analytics.violations} TOTAL
                  </span>
                </div>

                <div className="severity-analytics-grid">
                  {[
                    ['Critical', analytics.critical, 'critical-analytics'],
                    ['Serious', analytics.serious, 'serious-analytics'],
                    ['Moderate', analytics.moderate, 'moderate-analytics'],
                    ['Minor', analytics.minor, 'minor-analytics']
                  ].map(([label, value, className]) => (
                    <div
                      className={`severity-analytics-card ${className}`}
                      key={label}
                    >
                      <span>{label}</span>
                      <strong>{value}</strong>
                      <small>Reported issues</small>
                    </div>
                  ))}
                </div>

                <div
                  className="severity-bar"
                  role="img"
                  aria-label={`Severity breakdown: ${analytics.critical} critical, ${analytics.serious} serious, ${analytics.moderate} moderate, ${analytics.minor} minor`}
                >
                  {analytics.violations > 0 && (
                    <>
                      {[
                        ['critical', analytics.critical],
                        ['serious', analytics.serious],
                        ['moderate', analytics.moderate],
                        ['minor', analytics.minor]
                      ].map(([level, value]) => (
                        value > 0 && (
                          <div
                            key={level}
                            className={`severity-bar-${level}`}
                            style={{
                              width: `${value / analytics.violations * 100}%`
                            }}
                          />
                        )
                      ))}
                    </>
                  )}
                </div>
              </div>

              <div className="analytics-two-column">
                <div className="analytics-panel">
                  <div className="panel-heading">
                    <div>
                      <span className="eyebrow">02 / RECURRING THEMES</span>
                      <h3>Common issues</h3>
                    </div>
                  </div>

                  {mostCommonIssues.length === 0 ? (
                    <p className="analytics-no-data">
                      No violation details available.
                    </p>
                  ) : (
                    <div className="common-issues-list">
                      {mostCommonIssues.map((issue, index) => (
                        <div className="common-issue-row" key={issue.id}>
                          <div className="common-issue-info">
                            <span className="common-issue-rank">
                              {String(index + 1).padStart(2, '0')}
                            </span>

                            <div>
                              <strong>{issue.name}</strong>
                              <small>{issue.id}</small>
                            </div>
                          </div>

                          <div className="common-issue-count">
                            <strong>{issue.count}</strong>
                            <span>occurrences</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="analytics-panel">
                  <div className="panel-heading">
                    <div>
                      <span className="eyebrow">03 / RECENT ACTIVITY</span>
                      <h3>Recent comparisons</h3>
                    </div>
                  </div>

                  <div className="recent-chart">
                    {recentScans.map(scan => {
                      const violationCount = getNumber(
                        scan.summary?.violations
                      )

                      const barWidth =
                        violationCount / highestRecentViolations * 100

                      return (
                        <div className="recent-chart-row" key={scan.id}>
                          <div className="recent-chart-label">
                            <strong>Scan #{scan.id}</strong>
                            <span>
                              {scan.website?.replace(/^https?:\/\//, '')}
                            </span>
                          </div>

                          <div
                            className="recent-chart-track"
                            role="img"
                            aria-label={`Scan ${scan.id}: ${violationCount} violations`}
                          >
                            <div
                              className="recent-chart-bar"
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>

                          <strong className="recent-chart-value">
                            {violationCount}
                          </strong>
                        </div>
                      )
                    })}
                  </div>

                  <p className="analytics-note">
                    Compare the same website under similar conditions
                    to understand whether its results are improving.
                  </p>
                </div>
              </div>

              <div className="analytics-panel check-panel">
                <div className="panel-heading">
                  <div>
                    <span className="eyebrow">04 / CHECK RESULTS</span>
                    <h3>Passed, flagged and incomplete.</h3>
                    <p>
                      Recorded automated checks across your saved scans.
                    </p>
                  </div>
                </div>

                <div className="check-results-summary">
                  <div>
                    <strong>{analytics.passed}</strong>
                    <span>Passed</span>
                  </div>

                  <div>
                    <strong>{analytics.violations}</strong>
                    <span>Violations</span>
                  </div>

                  <div>
                    <strong>{analytics.incomplete}</strong>
                    <span>Incomplete</span>
                  </div>
                </div>

                <div className="check-progress-track">
                  <div
                    className="check-progress-passed"
                    style={{
                      width: totalChecks > 0
                        ? `${analytics.passed / totalChecks * 100}%`
                        : '0%'
                    }}
                  />
                </div>

                <p className="analytics-note">
                  {totalChecks > 0
                    ? `${Math.round(
                        analytics.passed / totalChecks * 100
                      )}% of recorded passed and violated checks passed.`
                    : 'No automated checks recorded yet.'}
                  {' '}Incomplete checks are not included in this percentage.
                </p>
              </div>
            </>
          )}
        </section>

        {/* HISTORY */}
        <section className="history-section" id="history">
          <div className="section-heading">
            <div>
              <span className="eyebrow">04 / YOUR ARCHIVE</span>
              <h2>Every audit, remembered.</h2>
            </div>

            <button
              type="button"
              className="history-refresh"
              onClick={loadScanHistory}
              disabled={isHistoryLoading}
            >
              {isHistoryLoading ? 'Refreshing...' : '↻ Refresh history'}
            </button>
          </div>

          <p className="section-description">
            Revisit earlier reports and follow your website's progress.
          </p>

          {historyError && (
            <div className="history-error" role="alert">
              {historyError}
            </div>
          )}

          {isHistoryLoading && scanHistory.length === 0 && (
            <div className="history-empty">
              Loading your saved audits...
            </div>
          )}

          {!isHistoryLoading && scanHistory.length === 0 && !historyError && (
            <div className="history-empty">
              <span className="empty-symbol">✳</span>
              <h3>Your archive starts with the first audit.</h3>
              <p>Completed website scans will appear here.</p>
            </div>
          )}

          {scanHistory.length > 0 && (
            <div className="history-list">
              {scanHistory.map(scan => (
                <article className="history-card" key={scan.id}>
                  <div className="history-info">
                    <span className="history-id">
                      AUDIT NO. {scan.id}
                    </span>

                    <h3>{scan.website}</h3>
                    <p className="history-date">
                      {formatScanDate(scan.scannedAt)}
                    </p>
                  </div>

                  <div className="history-stats">
                    <div>
                      <strong>{getNumber(scan.summary?.violations)}</strong>
                      <span>Violations</span>
                    </div>

                    <div className="history-critical">
                      <strong>{getNumber(scan.summary?.critical)}</strong>
                      <span>Critical</span>
                    </div>

                    <div className="history-serious">
                      <strong>{getNumber(scan.summary?.serious)}</strong>
                      <span>Serious</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="history-view-button"
                    onClick={() => viewPreviousScan(scan.id)}
                  >
                    Open report ↗
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* CURRENT REPORT SNAPSHOT */}
        {scanResults && (
          <section className="stats-section current-report-stats">
            <div className="section-heading">
              <div>
                <span className="eyebrow">05 / REPORT SNAPSHOT</span>
                <h2>At a glance.</h2>
              </div>
            </div>

            <div className="stats-grid">
              {[
                ['Critical', scanResults.summary.critical, 'critical-card'],
                ['Serious', scanResults.summary.serious, 'serious-card'],
                ['Moderate', scanResults.summary.moderate, 'moderate-card'],
                ['Minor', scanResults.summary.minor, 'minor-card']
              ].map(([label, value, className]) => (
                <div className={`stat-card ${className}`} key={label}>
                  <p>{label}</p>
                  <h3>{getNumber(value)}</h3>
                  <span>Reported violations</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ACCESSIBILITY REPORT */}
        <section className="results-section" id="results">
          <div className="section-heading">
            <div>
              <span className="eyebrow">06 / THE DETAILS</span>
              <h2>Your accessibility report.</h2>
            </div>

            <p>Understand what was detected and what to do next.</p>
          </div>

          {!scanResults && (
            <div className="empty-state">
              <span className="empty-symbol">⌕</span>
              <h3>Your report is waiting to be created.</h3>
              <p>
                Start an audit to see your website's accessibility
                findings and practical recommendations.
              </p>
            </div>
          )}

          {scanResults && (
            <>
              <div className="report-container">
                <span className="eyebrow">WEBSITE AUDITED</span>

                <h3 className="report-website">
                  {scanResults.website}
                </h3>

                <a
                  href={scanResults.website}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Visit website ↗
                </a>

                <p>
                  The automated scan detected{' '}
                  <strong>
                    {getNumber(scanResults.summary.violations)}
                  </strong>
                  {' '}accessibility violations.
                </p>

                <div className="audit-score-section">
                  <div className="audit-score-information">
                    <span className="eyebrow">AUDIT SUMMARY</span>
                    <h3>Your website's test results</h3>

                    <div className="audit-score-legend">
                      <span>
                        <i className="passed-dot"></i>
                        Passed: {getNumber(scanResults.summary.passed)}
                      </span>

                      <span>
                        <i className="failed-dot"></i>
                        Violations: {getNumber(scanResults.summary.violations)}
                      </span>

                      <span>
                        Incomplete: {getNumber(scanResults.summary.incomplete)}
                      </span>
                    </div>

                    <small>
                      Incomplete checks are excluded from passed and
                      violated totals. Automated results do not establish
                      complete website accessibility or WCAG compliance.
                    </small>
                  </div>
                </div>
              </div>

              {scanResults.violations.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-symbol">✳</span>
                  <h3>No automated violations found.</h3>
                  <p>
                    The selected automated checks did not identify
                    violations. Manual accessibility testing is still needed.
                  </p>
                </div>
              ) : (
                <div className="violations-section">
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">FINDINGS</span>
                      <h2>Things to look at.</h2>
                    </div>

                    <p>
                      {scanResults.violations.length} rule(s) flagged
                    </p>
                  </div>

                  {scanResults.violations.map((issue, index) => {
                    const explanation = getIssueExplanation(issue)

                    return (
                      <article
                        className="issue-card"
                        key={`${issue.id}-${index}`}
                      >
                        <div className="issue-top">
                          <span
                            className={`severity ${getSeverityClass(issue.impact)}`}
                          >
                            {issue.impact || 'Unknown severity'}
                          </span>

                          <span className="rule-id">
                            RULE / {issue.id}
                          </span>
                        </div>

                        <h3>{issue.help}</h3>
                        <p>{issue.description}</p>

                        <section className="issue-explanation">
                          <div className="explanation-header">
                            <div>
                              <span className="eyebrow">
                                THE EXPLANATION
                              </span>
                              <h4>Let's understand this.</h4>
                            </div>

                            <span className="explanation-category">
                              {explanation.category}
                            </span>
                          </div>

                          <div className="explanation-item">
                            <strong>What does this mean?</strong>
                            <p>{explanation.meaning}</p>
                          </div>

                          <div className="explanation-item">
                            <strong>Why does it matter?</strong>
                            <p>{explanation.importance}</p>
                          </div>

                          <div className="explanation-item">
                            <strong>How can you fix it?</strong>
                            <p>{explanation.solution}</p>
                          </div>

                          {explanation.wcagReference && (
                            <div className="explanation-item">
                              <strong>WCAG reference</strong>
                              <p>{explanation.wcagReference}</p>
                            </div>
                          )}

                          {explanation.badExample && (
                            <div className="explanation-example">
                              <strong>Incorrect example</strong>
                              <pre>
                                <code>{explanation.badExample}</code>
                              </pre>
                            </div>
                          )}

                          {explanation.goodExample && (
                            <div className="explanation-example">
                              <strong>Correct example</strong>
                              <pre>
                                <code>{explanation.goodExample}</code>
                              </pre>
                            </div>
                          )}

                          {!explanation.goodExample && explanation.example && (
                            <div className="explanation-example">
                              <strong>Example</strong>
                              <pre>
                                <code>{explanation.example}</code>
                              </pre>
                            </div>
                          )}

                          {explanation.testingTip && (
                            <div className="explanation-item">
                              <strong>How to test</strong>
                              <p>{explanation.testingTip}</p>
                            </div>
                          )}

                          {explanation.learnMoreUrl && (
                            <a
                              className="learn-more-link"
                              href={explanation.learnMoreUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Read the accessibility guide ↗
                            </a>
                          )}

                          {explanation.helpUrl && (
                            <a
                              className="axe-doc-link"
                              href={explanation.helpUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Original axe-core documentation ↗
                            </a>
                          )}

                          {!explanation.isCustom && (
                            <p className="fallback-note">
                              This rule does not yet have a custom explanation
                              in the Porchlight knowledge base. The information
                              above uses the description supplied by axe-core.
                            </p>
                          )}
                        </section>

                        <div className="affected-elements">
                          <h4>
                            Affected elements ({issue.nodes?.length || 0})
                          </h4>

                          {issue.nodes?.map((node, nodeIndex) => (
                            <div className="issue-node" key={nodeIndex}>
                              <p className="node-label">
                                Affected element {nodeIndex + 1}
                              </p>

                              <pre>
                                <code>
                                  {node.html || 'Element details unavailable'}
                                </code>
                              </pre>

                              {node.target && (
                                <p>
                                  <strong>Selector: </strong>
                                  {Array.isArray(node.target)
                                    ? node.target.join(', ')
                                    : node.target}
                                </p>
                              )}

                              {node.failureSummary && (
                                <p className="failure-summary">
                                  <strong>Technical details: </strong>
                                  {node.failureSummary}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </section>

        {/* LEARNING CENTRE */}
        <section className="learning-section" id="learning">
          <div className="section-heading">
            <div>
              <span className="eyebrow">07 / THE FIELD NOTES</span>
              <h2>Keep learning. Keep opening doors.</h2>
            </div>
          </div>

          <p className="section-description">
            A small collection of trusted resources to help make
            digital experiences more inclusive.
          </p>

          <div className="learning-grid">
            <article className="learning-card">
              <span className="learning-number">01</span>
              <span className="learning-symbol">↗</span>

              <h3>W3C Web Accessibility Initiative</h3>

              <p>
                Learn about accessible images, forms, navigation,
                page structure and tables.
              </p>

              <a
                href="https://www.w3.org/WAI/tutorials/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Explore WAI tutorials <span>↗</span>
              </a>
            </article>

            <article className="learning-card">
              <span className="learning-number">02</span>
              <span className="learning-symbol">✳</span>

              <h3>WCAG 2.2 Quick Reference</h3>

              <p>
                Explore accessibility success criteria and
                supporting techniques.
              </p>

              <a
                href="https://www.w3.org/WAI/WCAG22/quickref/"
                target="_blank"
                rel="noopener noreferrer"
              >
                Explore WCAG <span>↗</span>
              </a>
            </article>
          </div>
        </section>

        {/* PERSONAL CONTACT */}
        <section className="contact-section" id="contact">
          <div className="contact-decoration" aria-hidden="true">
            ✳
          </div>

          <span className="eyebrow">A LITTLE ABOUT THE CREATOR</span>

          <h2>Hi! I'm Kaavya Gera.</h2>

          <p>
            I created Porchlight with the belief that internet should be 
            a more welcoming place for everyone. After all, it's for us and by us.
            Have an idea, a collaboration in mind, or simply want to connect?
            I'd love to hear from you.
          </p>

          <div className="contact-actions">
            <a
              className="contact-link"
              href="mailto:kaavya.gera@gmail.com"
            >
              Write me an email <span>↗</span>
            </a>

            <a
              className="contact-link contact-link-secondary"
              href="https://in.linkedin.com/in/kaavyaa"
              target="_blank"
              rel="noopener noreferrer"
            >
              Find me on LinkedIn <span>↗</span>
            </a>
          </div>

          <span className="contact-small">
            Good ideas, thoughtful questions and new collaborations are welcome.
          </span>
        </section>

        {/* FOOTER */}
        <footer className="footer">
          <div className="footer-top">
            <a className="footer-logo" href="#dashboard">
              PORCH<span>LIGHT</span>
            </a>

            <p>A more thoughtful kind of internet.</p>
          </div>

          <div className="footer-bottom">
            <p>
              Automated testing is a starting point, not a guarantee
              of complete WCAG compliance.
            </p>

            <p>
              Designed &amp; Developed by <strong>Kaavya Gera</strong>
            </p>

            <a href="#dashboard">Back to top ↑</a>
          </div>
        </footer>
      </main>
    </div>
  )
}

export default App