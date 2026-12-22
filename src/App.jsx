import { useState, useEffect, useRef } from 'react'
import './App.css'
import { getIssueExplanation } from './data/accessibilityRules'
const API_BASE = (
  import.meta.env.DEV
    ? (import.meta.env.VITE_LOCAL_API_URL || 'http://localhost:3001')
    : (import.meta.env.VITE_API_URL || 'http://localhost:3001')
).replace(/\/$/, '')

// Read API responses safely. Some hosting errors are HTML/plain text rather than JSON.
async function readApiResponse(response) {
  const responseText = await response.text()

  if (!responseText) return {}

  try {
    return JSON.parse(responseText)
  } catch {
    const preview = responseText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
    const detail = preview.slice(0, 180)
    throw new Error(
      `The server returned an unreadable response (HTTP ${response.status}). ${detail || 'Please try again.'}`
    )
  }
}

// Small helpers for report filtering and comparing saved audit rule IDs.
const severityOrder = ['critical', 'serious', 'moderate', 'minor', 'unknown']

function readPreference(key, fallback) {
  try {
    const stored = localStorage.getItem(key)
    return stored === null ? fallback : JSON.parse(stored)
  } catch {
    return fallback
  }
}

function savePreference(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage can be unavailable. */ }
}

function comparableUrl(value) {
  try {
    const url = new URL(value)
    url.hash = ''
    return url.href
  } catch {
    return ''
  }
}

function compareRules(before, after) {
  const oldRules = new Map((before.violations || []).map(issue => [issue.id, issue]))
  const newRules = new Map((after.violations || []).map(issue => [issue.id, issue]))
  return [
    { title: 'No longer flagged', type: 'improved', issues: [...oldRules.values()].filter(issue => !newRules.has(issue.id)) },
    { title: 'Newly flagged', type: 'regressed', issues: [...newRules.values()].filter(issue => !oldRules.has(issue.id)) },
    { title: 'Still flagged', type: 'unchanged', issues: [...newRules.values()].filter(issue => oldRules.has(issue.id)) }
  ]
}

function ScanComparison({ history, formatDate }) {
  const [newId, setNewId] = useState('')
  const [oldId, setOldId] = useState('')
  const eligible = history.filter(scan => Array.isArray(scan.violations) &&
    history.some(other => other.id < scan.id && comparableUrl(scan.website) &&
      comparableUrl(other.website) === comparableUrl(scan.website) && Array.isArray(other.violations)))
  const latest = eligible.find(scan => String(scan.id) === newId) || eligible[0]
  const older = latest ? history.filter(scan => scan.id < latest.id &&
    comparableUrl(scan.website) === comparableUrl(latest.website) && Array.isArray(scan.violations)) : []
  const previous = older.find(scan => String(scan.id) === oldId) || older[0]

  return (
    <section className="analytics-panel upgrade-panel" aria-labelledby="comparison-heading">
      <h3 id="comparison-heading">Before &amp; after</h3>
      {!latest || !previous ? (
        <p>Scan the same page at least twice to compare changes.</p>
      ) : (
        <>
          <div className="upgrade-controls">
            <label>Newer audit
              <select value={String(latest.id)} onChange={e => { setNewId(e.target.value); setOldId('') }}>
                {eligible.map(scan => <option key={scan.id} value={String(scan.id)}>#{scan.id} — {scan.website} — {formatDate(scan.scannedAt)}</option>)}
              </select>
            </label>
            <label>Earlier audit
              <select value={String(previous.id)} onChange={e => setOldId(e.target.value)}>
                {older.map(scan => <option key={scan.id} value={String(scan.id)}>#{scan.id} — {formatDate(scan.scannedAt)}</option>)}
              </select>
            </label>
          </div>
          <p className="comparison-url">{latest.website}</p>
          <div className="comparison-grid">
            {compareRules(previous, latest).map(group => (
              <div key={group.type} className={`comparison-group ${group.type}`}>
                <strong>{group.issues.length}</strong>
                <h4>{group.title}</h4>
                {group.issues.length ? <ul>{group.issues.map(issue => <li key={issue.id}>{issue.help || issue.id}</li>)}</ul> : <p>None</p>}
              </div>
            ))}
          </div>
          <p className="analytics-note">Comparisons use rule IDs, not individual elements. A rule that is no longer flagged may be fixed, absent, or unchecked. Compare under similar conditions.</p>
        </>
      )}
    </section>
  )
}

const manualTasks = [
  'Navigate using only Tab, Shift+Tab, Enter and Escape.',
  'Check visible keyboard focus and logical focus order.',
  'Verify meaningful image descriptions and decorative images.',
  'Check screen reader labels, headings and landmarks.',
  'Zoom to 200% and check that content and controls remain usable.',
  'Check that important information does not rely only on colour.'
]

function ManualAudit({ report, onAnswersChange }) {
  const storageKey = 'porchlight-manual-' + (report.scanId || report.id || 'unsaved:' + report.website)
  const [answers, setAnswers] = useState(() => {
    const value = readPreference(storageKey, {})
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  })
  useEffect(() => { onAnswersChange(answers) }, [answers, onAnswersChange])
  const completed = manualTasks.filter((_, i) => ['pass', 'fail', 'na'].includes(answers[i])).length
  const reviewRules = report.summary.manualChecks
  function changeAnswer(i, value) {
    const next = { ...answers, [i]: value }
    setAnswers(next)
    savePreference(storageKey, next)
  }
  return (
    <section className="upgrade-panel analytics-panel manual-audit" aria-labelledby="manual-heading">
      <h3 id="manual-heading">Manual accessibility review</h3>
      <p>Automated scans are only a starting point. Record your own findings below; answers are stored in this browser.</p>
      <p role="status">{completed} of {manualTasks.length} reviewed</p>
      <progress value={completed} max={manualTasks.length} aria-label="Manual review progress" />
      {manualTasks.map((task, i) => (
        <label className="manual-task" key={task}>
          <span>{task}</span>
          <select value={answers[i] || ''} onChange={e => changeAnswer(i, e.target.value)}>
            <option value="">Not reviewed</option>
            <option value="pass">Pass</option>
            <option value="fail">Needs work</option>
            <option value="na">Not applicable</option>
          </select>
        </label>
      ))}
      {Array.isArray(reviewRules) && reviewRules.length > 0 && (
        <div className="manual-rules">
          <h4>Rules axe-core marked for review</h4>
          <ul>{reviewRules.map(rule => <li key={rule.id}><strong>{rule.help || rule.id}</strong> — {rule.nodeCount} element(s)</li>)}</ul>
        </div>
      )}
      {!Array.isArray(reviewRules) && <p>Older reports did not save the individual incomplete rules. Run another scan to see them.</p>}
    </section>
  )
}

// ------------------------------------------------------------
// REPORT HELPERS: calculations use the actual data from the scan.
// ------------------------------------------------------------

const severityDetails = [
  { id: 'critical', label: 'Critical', color: '#a52d42', action: 'Address first' },
  { id: 'serious', label: 'Serious', color: '#a94d24', action: 'Address next' },
  { id: 'moderate', label: 'Moderate', color: '#806019', action: 'Schedule fixes' },
  { id: 'minor', label: 'Minor', color: '#66508b', action: 'Improve when possible' },
  { id: 'unknown', label: 'Unknown', color: '#555d69', action: 'Investigate impact' }
]

function getImpact(issue) {
  const impact = String(issue.impact || '').toLowerCase()
  return severityOrder.includes(impact) ? impact : 'unknown'
}

function getStoredCount(issue) {
  return (issue.nodes || []).length
}

function getReportedCount(issue) {
  // Old scan records sometimes do not contain the total element count.
  if (Number.isInteger(issue.nodeCount) && issue.nodeCount >= getStoredCount(issue)) {
    return issue.nodeCount
  }
  return null
}

function percent(part, total) {
  if (total === 0) return 0
  return Math.round(part / total * 100)
}

function formatReportDate(value) {
  if (!value) return 'Not recorded'
  // SQLite dates are stored in UTC without a timezone suffix.
  let dateText = value
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    dateText = value.replace(' ', 'T') + 'Z'
  }
  const date = new Date(dateText)
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleString()
}

function getReportStats(report) {
  const summary = report.summary || {}
  const findings = [...(report.violations || [])]
  findings.sort((a, b) => severityOrder.indexOf(getImpact(a)) - severityOrder.indexOf(getImpact(b)))

  const checks = [
    { label: 'Passed', count: Math.max(0, Number(summary.passed) || 0), color: '#28704e' },
    { label: 'Flagged', count: findings.length, color: '#a52d42' },
    { label: 'Incomplete', count: Math.max(0, Number(summary.incomplete) || 0), color: '#806019' }
  ]
  const severities = severityDetails.map(level => ({
    ...level,
    count: findings.filter(issue => getImpact(issue) === level.id).length
  }))
  let totalChecks = 0
  let storedElements = 0
  let knownElements = 0
  let knownCounts = 0
  const categoryCounts = {}

  for (const check of checks) totalChecks += check.count
  for (const issue of findings) {
    storedElements += getStoredCount(issue)
    const reported = getReportedCount(issue)
    if (reported !== null) {
      knownElements += reported
      knownCounts += 1
    } else {
      knownElements += getStoredCount(issue)
    }
    const category = getIssueExplanation(issue).category || 'Other'
    categoryCounts[category] = (categoryCounts[category] || 0) + 1
  }

  const categories = Object.entries(categoryCounts)
    .map(([label, count]) => ({ label, count, color: '#76517b' }))
    .sort((a, b) => b.count - a.count)

  return {
    findings, checks, severities, categories, totalChecks, storedElements,
    knownElements, allCountsKnown: knownCounts === findings.length,
    highPriority: severities[0].count + severities[1].count
  }
}

// A simple reusable table chart. All values remain readable in grayscale.
function ReportChart({ items, total, caption }) {
  return (
    <table className="pdf-chart">
      <caption>{caption}</caption>
      <colgroup><col className="pdf-chart-name" /><col /><col className="pdf-chart-value" /></colgroup>
      <tbody>
        {items.map(item => (
          <tr key={item.label}>
            <th scope="row">{item.label}</th>
            <td>
              <div className="pdf-track" aria-hidden="true">
                <div className="pdf-fill" style={{
                  width: total > 0 ? (item.count / total * 100) + '%' : '0%',
                  backgroundColor: item.color
                }} />
              </div>
            </td>
            <td className="pdf-number">{item.count} ({percent(item.count, total)}%)</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// Code is rendered as text, never as executable HTML.
function ReportCode({ label, code, tone = '' }) {
  return (
    <div className={'pdf-code ' + tone}>
      <h4>{label}</h4>
      <pre><code>{code}</code></pre>
    </div>
  )
}

function ReportFinding({ issue, number }) {
  const explanation = getIssueExplanation(issue)
  const impact = getImpact(issue)
  const nodes = issue.nodes || []
  const reportedCount = getReportedCount(issue)

  return (
    <article className="pdf-issue">
      <div className="pdf-finding-label">
        <span className={'pdf-badge ' + impact}>{impact.toUpperCase()}</span>
        <span>Finding {number}</span>
      </div>
      <h3>{issue.help || issue.id}</h3>
      <p className="pdf-detail">Rule: {issue.id} · {explanation.category || 'Other'}</p>
      {explanation.wcagReference && <p className="pdf-detail">WCAG reference: {explanation.wcagReference}</p>}
      <h4>What was detected</h4>
      <p>{issue.description || explanation.meaning || 'See the technical reference.'}</p>
      {explanation.meaning && explanation.meaning !== issue.description && <p>{explanation.meaning}</p>}
      <h4>Impact on users</h4>
      <p>{explanation.importance || 'Review the rule documentation to understand the impact.'}</p>

      <div className="pdf-fix">
        <h4>Recommended fix</h4>
        <p>{explanation.solution || issue.help || 'Review the rule documentation.'}</p>
      </div>
      {explanation.badExample && <ReportCode label="Incorrect example (illustrative)" code={explanation.badExample} tone="bad" />}
      {(explanation.goodExample || explanation.example) &&
        <ReportCode label="Suggested correction (illustrative)" code={explanation.goodExample || explanation.example} tone="good" />}
      {!explanation.goodExample && !explanation.example &&
        <p>No general code correction is available for this rule. Use the evidence and technical reference.</p>}

      <h4>Affected element evidence</h4>
      <p>{nodes.length} captured {reportedCount === null ? '(total not recorded)' : 'of ' + reportedCount + ' reported instances'}.
        {reportedCount !== null && reportedCount > nodes.length && ' More affected instances exist than the stored examples.'}
      </p>
      {nodes.map((node, index) => (
        <div className="pdf-node" key={index}>
          <h4>Element {index + 1}</h4>
          <ReportCode label="Element target / selector" code={JSON.stringify(node.target, null, 2) || 'Not recorded'} />
          <ReportCode label="Actual HTML captured by the scan" code={node.html || 'Not recorded'} tone="bad" />
          {node.failureSummary && <ReportCode label="Technical failure details" code={node.failureSummary} />}
        </div>
      ))}
      <h4>Verify the correction</h4>
      <p>{explanation.testingTip || 'Reproduce the issue, test the relevant interaction manually and run another audit.'}</p>
      {issue.helpUrl && <p className="pdf-detail"><strong>Technical reference:</strong> {issue.helpUrl}</p>}
      {explanation.helpUrl && explanation.helpUrl !== issue.helpUrl &&
        <p className="pdf-detail"><strong>Rule guide:</strong> {explanation.helpUrl}</p>}
      {explanation.learnMoreUrl && <p className="pdf-detail"><strong>Further reading:</strong> {explanation.learnMoreUrl}</p>}
    </article>
  )
}

function PrintableReport({ report, manualAnswers = {}, history = [] }) {
  const stats = getReportStats(report)
  const summary = report.summary || {}
  const manualLabels = { pass: 'Pass', fail: 'Needs work', na: 'Not applicable' }
  const reviewed = manualTasks.filter((task, index) => manualLabels[manualAnswers[index]]).length
  const manualFailures = manualTasks.filter((task, index) => manualAnswers[index] === 'fail').length

  // Compare against the closest earlier saved audit of the exact same page.
  const currentId = Number(report.scanId || report.id)
  const earlierScans = history.filter(scan =>
    currentId > 0 && Number(scan.id) < currentId &&
    comparableUrl(report.website) !== '' &&
    comparableUrl(scan.website) === comparableUrl(report.website) &&
    Array.isArray(scan.violations)
  )
  earlierScans.sort((a, b) => Number(b.id) - Number(a.id))
  const previous = earlierScans[0]
  const comparison = previous ? compareRules(previous, report) : []

  return (
    <section className="print-report" aria-label="Printable accessibility audit">
      <header className="pdf-header">
        <strong>PORCHLIGHT</strong>
        <span>ACCESSIBILITY STUDIO / AUDIT REPORT</span>
      </header>
      <h1>Website accessibility audit</h1>
      <p className="pdf-lead">Executive summary, remediation plan &amp; technical evidence</p>
      <table className="pdf-meta">
        <tbody>
          <tr><th scope="row">Audited page</th><td>{report.website}</td></tr>
          <tr><th scope="row">Audit reference</th><td>{report.scanId || report.id || 'Unsaved scan'}</td></tr>
          <tr><th scope="row">Scan date</th><td>{formatReportDate(report.scannedAt)}</td></tr>
          <tr><th scope="row">Scope</th><td>One page · automated axe-core checks + optional manual review</td></tr>
        </tbody>
      </table>

      <h2>01. Executive summary</h2>
      <table className="pdf-kpis">
        <tbody><tr>
          <td><span>Rules flagged</span><strong>{stats.findings.length}</strong></td>
          <td><span>Critical + serious</span><strong>{stats.highPriority}</strong></td>
          <td><span>Captured instances</span><strong>{stats.storedElements}</strong></td>
        </tr></tbody>
      </table>
      <p>
        {stats.highPriority > 0
          ? stats.highPriority + ' high-priority rule(s) should be reviewed first.'
          : stats.findings.length > 0
            ? 'No critical or serious rules were flagged. Review the remaining findings.'
            : 'No automated violations were flagged in this scan.'}
        {' '}Manual review: {reviewed} of {manualTasks.length} tasks reviewed; {manualFailures} marked needs work.
      </p>
      <ReportChart items={stats.checks} total={stats.totalChecks}
        caption={'Automated rule outcomes — ' + stats.totalChecks + ' reported outcomes'} />
      <ReportChart items={stats.severities} total={stats.findings.length}
        caption="Severity breakdown — share of flagged rules" />
      <div className="pdf-note">
        <strong>Interpretation:</strong> Counts refer to rules, not unique elements or a WCAG compliance score.
        Incomplete rules require further evaluation. Automated testing alone cannot establish conformance.
      </div>

      <h2 className="pdf-new-page">02. Prioritized remediation plan</h2>
      <p>Start with the highest-impact issues. After implementing fixes, validate manually and re-scan the page under comparable conditions.</p>
      {stats.categories.length > 0 && <ReportChart items={stats.categories} total={stats.findings.length}
        caption="Issue categories — distribution of flagged rules" />}
      <p><strong>Rule-element instances:</strong> {stats.allCountsKnown ? stats.knownElements : 'At least ' + stats.knownElements}.
        {' '}Captured evidence: {stats.storedElements}. One element may appear under multiple rules.
        {!stats.allCountsKnown && ' Some older findings do not record their total instance count.'}
      </p>
      {stats.findings.length > 0 ? (
        <table className="pdf-table pdf-plan">
          <thead><tr><th scope="col">Priority</th><th scope="col">Rule / action</th><th scope="col">Evidence</th></tr></thead>
          <tbody>
            {stats.findings.map((issue, index) => {
              const level = severityDetails.find(item => item.id === getImpact(issue))
              const count = getReportedCount(issue)
              return (
                <tr key={issue.id}>
                  <td><span className={'pdf-badge ' + level.id}>{level.label}</span><br />{level.action}</td>
                  <td><strong>{index + 1}. {issue.help || issue.id}</strong><br />{getIssueExplanation(issue).solution || 'Review the rule guide.'}</td>
                  <td>{getStoredCount(issue)} captured<br />{count === null ? 'Total unknown' : count + ' reported'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : <p>No automated remediation items. Continue with the manual checklist.</p>}

      <h3>Progress since previous audit</h3>
      {previous ? (
        <>
          <p>Compared with audit #{previous.id} ({formatReportDate(previous.scannedAt)}), for the same page.</p>
          <table className="pdf-table">
            <thead><tr><th scope="col">Change in rule flags</th><th scope="col">Count</th><th scope="col">Rules</th></tr></thead>
            <tbody>{comparison.map(group => <tr key={group.type}><td>{group.title}</td><td>{group.issues.length}</td><td>{group.issues.map(issue => issue.id).join(', ') || 'None'}</td></tr>)}</tbody>
          </table>
          <p className="pdf-detail">Rule-level differences do not establish that an issue was fixed or that test coverage was identical.</p>
        </>
      ) : <p>No comparable earlier saved audit is available. Use this report as a baseline for a future scan.</p>}

      <h2 className="pdf-new-page">03. Technical findings</h2>
      <p>Findings are sorted by severity. The captured HTML, selectors and failure messages are included independently of the on-screen filters. Suggested code must be adapted and tested.</p>
      {!stats.findings.length && <p>No automated violations were flagged.</p>}
      {stats.findings.map((issue, index) => <ReportFinding key={issue.id} issue={issue} number={index + 1} />)}

      <h2 className="pdf-new-page">04. Manual accessibility review</h2>
      <p>Reviewer responses stored in this browser at export time. {reviewed} / {manualTasks.length} tasks reviewed.</p>
      <table className="pdf-table pdf-checklist">
        <thead><tr><th scope="col">Review item</th><th scope="col">Status</th></tr></thead>
        <tbody>{manualTasks.map((task, index) => (
          <tr key={task}><td>{task}</td><td>{manualLabels[manualAnswers[index]] || 'Not reviewed'}</td></tr>
        ))}</tbody>
      </table>
      <h3>Automated checks requiring further review</h3>
      {Array.isArray(summary.manualChecks) ? (
        summary.manualChecks.length > 0 ? summary.manualChecks.map(rule => (
          <div className="pdf-manual-item" key={rule.id}>
            <strong>{rule.help || rule.id}</strong>
            <p>{rule.description} {Number.isInteger(rule.nodeCount) && '(' + rule.nodeCount + ' flagged instances)'}</p>
            {rule.helpUrl && <p className="pdf-detail">{rule.helpUrl}</p>}
          </div>
        )) : <p>No individual incomplete rules were recorded.</p>
      ) : <p>The scan does not contain individual incomplete rule details.</p>}
      <h3>Methodology and limitations</h3>
      <p>Porchlight uses Playwright and axe-core to inspect the page for automated accessibility rules. This snapshot does not cover every page, interaction, assistive technology or WCAG requirement. Stored HTML may be a sample of all affected instances. Manual review and re-testing are necessary.</p>
      <p className="pdf-detail">Reference: https://www.w3.org/WAI/WCAG22/quickref/</p>
      <footer className="pdf-footer"><strong>PORCHLIGHT</strong><p>Created by Kaavya Gera · Accessibility Studio</p></footer>
    </section>
  )
}


function App() {
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const [isScanning, setIsScanning] = useState(false)
  const [scanResults, setScanResults] = useState(null)
  const [issueSearch, setIssueSearch] = useState('')
  const [severityFilter, setSeverityFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')

  function resetFilters() {
    setIssueSearch('')
    setSeverityFilter('all')
    setCategoryFilter('all')
  }

  const [scanHistory, setScanHistory] = useState([])
  const [isHistoryLoading, setIsHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('porchlight-theme') === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })

  const [textSize, setTextSize] = useState(() => readPreference('porchlight-text-size', 'normal'))
  const [highContrast, setHighContrast] = useState(() => readPreference('porchlight-high-contrast', false))
  const [reducedMotion, setReducedMotion] = useState(() => readPreference('porchlight-reduced-motion', window.matchMedia('(prefers-reduced-motion: reduce)').matches))
  const [showAccessibility, setShowAccessibility] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    readPreference('porchlight-sidebar-collapsed', window.matchMedia('(max-width: 900px)').matches) === true
  )
  const [manualAnswers, setManualAnswers] = useState({})
  const sidebarToggleRef = useRef(null)

  // The arrow lives outside the moving sidebar so it is always available.
  function closeSidebar() {
    setSidebarCollapsed(true)
    sidebarToggleRef.current?.focus({ preventScroll: true })
  }

  function handleNavigationClick() {
    // Mobile navigation behaves like a sliding drawer.
    if (window.matchMedia('(max-width: 900px)').matches) {
      closeSidebar()
    }
  }

  function handleWorkspaceKeyDown(event) {
    if (event.key === 'Escape' && showAccessibility) {
      setShowAccessibility(false)
    } else if (
      event.key === 'Escape' &&
      !sidebarCollapsed &&
      window.matchMedia('(max-width: 900px)').matches
    ) {
      closeSidebar()
    }
  }

  useEffect(() => {
    savePreference('porchlight-sidebar-collapsed', sidebarCollapsed)
  }, [sidebarCollapsed])

  useEffect(() => {
    document.title = 'Porchlight — Accessibility Studio'
  }, [])

  // Cursor trail elements are updated directly to avoid rerendering on mouse movement.
  const trailRefs = useRef([])
  const trailPositions = useRef([])

  useEffect(() => {
    try { localStorage.setItem('porchlight-theme', theme) } catch { /* Storage may be unavailable. */ }
  }, [theme])

  useEffect(() => {
    savePreference('porchlight-text-size', textSize)
    savePreference('porchlight-high-contrast', highContrast)
    savePreference('porchlight-reduced-motion', reducedMotion)
  }, [textSize, highContrast, reducedMotion])

  async function loadScanHistory() {
    setIsHistoryLoading(true)
    setHistoryError('')

    try {
      const response = await fetch(`${API_BASE}/api/history`, {
        cache: 'no-store'
      })
      const data = await readApiResponse(response)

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

      const data = await readApiResponse(response)

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not open this report.')
      }

      resetFilters()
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
      if (/^[a-z][a-z\d+.-]*:\/\//i.test(enteredUrl) && !/^https?:\/\//i.test(enteredUrl)) {
        throw new Error('Invalid website protocol.')
      }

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
    resetFilters()
    setScanResults(null)

    try {
      const response = await fetch(`${API_BASE}/api/scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url: website.href })
      })

      const data = await readApiResponse(response)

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
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches || event.pointerType !== 'mouse') return

    if (window.matchMedia('(pointer: coarse)').matches) return

    const root = event.currentTarget

    root.style.setProperty(
      '--pointer-x',
      `${event.clientX}px`
    )

    root.style.setProperty(
      '--pointer-y',
      `${event.clientY}px`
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

  // Derive matching findings from the current report without changing its data.
  const reportIssues = scanResults?.violations || []
  const categories = [...new Set(reportIssues.map(issue =>
    getIssueExplanation(issue).category || 'Other'))].sort()
  const visibleIssues = reportIssues.filter(issue => {
    const explanation = getIssueExplanation(issue)
    const text = [issue.id, issue.help, issue.description, explanation.category,
      explanation.wcagReference, ...((issue.nodes || []).map(node => JSON.stringify(node.target)))].join(' ').toLowerCase()
    return (severityFilter === 'all' || (issue.impact || 'unknown') === severityFilter) &&
      (categoryFilter === 'all' || (explanation.category || 'Other') === categoryFilter) &&
      text.includes(issueSearch.trim().toLowerCase())
  }).sort((a, b) => severityOrder.indexOf(a.impact || 'unknown') - severityOrder.indexOf(b.impact || 'unknown'))

  return (
    <>
    <div
      className={`app ${theme === 'dark' ? 'theme-dark' : ''} ${
        highContrast ? 'high-contrast' : ''
      } ${reducedMotion ? 'reduced-motion' : ''} text-${textSize} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleWorkspaceKeyDown}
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

      {/* Edge control remains outside the sliding sidebar. */}
      <button
        type="button"
        className="sidebar-edge-toggle"
        ref={sidebarToggleRef}
        onClick={() => setSidebarCollapsed(current => !current)}
        aria-expanded={!sidebarCollapsed}
        aria-controls="porchlight-sidebar"
        aria-label={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
        title={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
      >
        <span className="sidebar-chevron" aria-hidden="true" />
      </button>

      {!sidebarCollapsed && (
        <button
          type="button"
          className="sidebar-scrim"
          onClick={closeSidebar}
          aria-label="Close navigation"
          tabIndex={-1}
        />
      )}

      {/* SIDEBAR */}
      <aside className="sidebar" id="porchlight-sidebar" aria-hidden={sidebarCollapsed}>
        <a className="logo" href="#dashboard" aria-label="Porchlight home"
          tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick}>
          PORCH<span>LIGHT</span>
          <small>ACCESSIBILITY STUDIO</small>
        </a>

        <div className="sidebar-intro">
          <span className="sidebar-kicker">YOUR WORKSPACE</span>
          <p>A more thoughtful kind of internet.</p>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#dashboard" className="active">
            <span>01</span> Overview
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#scanner">
            <span>02</span> Website audit
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#analytics">
            <span>03</span> Insights
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#results">
            <span>04</span> Audit report
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#history">
            <span>05</span> Your history
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#learning">
            <span>06</span> Field notes
          </a>
          <a tabIndex={sidebarCollapsed ? -1 : undefined} onClick={handleNavigationClick} href="#contact">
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
          <div className="topbar-leading">
            {sidebarCollapsed ? (
              <a className="expanded-wordmark" href="#dashboard" aria-label="Porchlight home">
                <span className="wordmark-name">PORCH<span>LIGHT</span></span>
                <small>ACCESSIBILITY STUDIO</small>
              </a>
            ) : (
              <div className="breadcrumb">
                <span>Your workspace</span>
              </div>
            )}
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="theme-toggle"
              role="switch"
              aria-label="Dark mode"
              aria-checked={theme === 'dark'}
              onClick={() => setTheme(current => current === 'light' ? 'dark' : 'light')}
            >
              <span className="theme-mode-label light-label" aria-hidden="true">Light</span>
              <span className="theme-switch-track" aria-hidden="true">
                <span className="theme-switch-thumb">{theme === 'dark' ? '☾' : '☀'}</span>
              </span>
              <span className="theme-mode-label dark-label" aria-hidden="true">Dark</span>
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

            <span className="topbar-edition"></span>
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

          <div className="hero-floating-words" aria-hidden="true">
            <span className="float-word float-word-one">ACCESS FOR ALL</span>
            <span className="float-word float-word-two">DESIGN WITH CARE</span>
            <span className="float-word float-word-three">THE WEB IS FOR EVERYONE</span>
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

        <div className="editorial-marquee" aria-hidden="true">
          <div className="editorial-marquee-track" aria-hidden="true">
            <span>ACCESS IS A PRACTICE</span><i>✳</i>
            <span>DESIGN FOR REAL PEOPLE</span><i>✳</i>
            <span>MAKE ROOM FOR EVERYONE</span><i>✳</i>
            <span>ACCESS IS A PRACTICE</span><i>✳</i>
            <span>DESIGN FOR REAL PEOPLE</span><i>✳</i>
            <span>MAKE ROOM FOR EVERYONE</span><i>✳</i>
          </div>
        </div>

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
                type="text"
                inputMode="url"
                autoComplete="url"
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

          {!import.meta.env.DEV && (
            <p className="analytics-note">Hosted demo: approved websites only. Try https://example.com. Scan reports are shared; do not enter sensitive URLs.</p>
          )}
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

        <section className="history-section">
          <ScanComparison history={scanHistory} formatDate={formatScanDate} />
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
                    disabled={isScanning}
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
                <div className="report-actions">
                  <span className="eyebrow">WEBSITE AUDITED</span>
                  <button type="button" className="upgrade-button" onClick={() => window.print()}>Print / Save as PDF</button>
                </div>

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

                  <div className="upgrade-controls issue-filters">
                    <label>Search findings
                      <input type="search" placeholder="Rule, selector or WCAG reference" value={issueSearch} onChange={e => setIssueSearch(e.target.value)} />
                    </label>
                    <label>Severity
                      <select value={severityFilter} onChange={e => setSeverityFilter(e.target.value)}>
                        <option value="all">All severities</option>
                        {severityOrder.map(level => <option key={level} value={level}>{level}</option>)}
                      </select>
                    </label>
                    <label>Category
                      <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                        <option value="all">All categories</option>
                        {categories.map(category => <option key={category} value={category}>{category}</option>)}
                      </select>
                    </label>
                    <button type="button" className="upgrade-button" onClick={resetFilters}>Reset</button>
                  </div>
                  <p role="status">Showing {visibleIssues.length} of {reportIssues.length} flagged rules</p>
                  {!visibleIssues.length && <div className="empty-state"><p>No findings match your filters.</p></div>}
                  {visibleIssues.map((issue, index) => {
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
                            Affected elements ({issue.nodes?.length || 0}{Number.isInteger(issue.nodeCount) ? ` of ${issue.nodeCount}` : ''})
                          </h4>

                          {issue.nodeCount > (issue.nodes?.length || 0) && <p>Only the first 20 elements are shown.</p>}
                          {!Number.isInteger(issue.nodeCount) && <p>Older reports may show only a sample of affected elements.</p>}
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
              <ManualAudit key={scanResults.scanId || scanResults.id || scanResults.website} report={scanResults} onAnswersChange={setManualAnswers} />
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
              href="https://mail.google.com/mail/?view=cm&fs=1&to=kaavya.gera@gmail.com&su=Porchlight%20Enquiry"
              target="_blank"
              rel="noopener noreferrer"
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
    {scanResults && <PrintableReport report={scanResults} manualAnswers={manualAnswers} history={scanHistory} />}
    </>
  )
}

export default App