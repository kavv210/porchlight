import { useEffect, useRef, useState } from 'react'
import './VisualEvidence.css'

function isCaptured(snapshot) {
  return snapshot?.status === 'captured' &&
    typeof snapshot.imageBase64 === 'string' && snapshot.imageBase64.length > 0 &&
    Number.isFinite(snapshot.width) && snapshot.width > 0 &&
    Number.isFinite(snapshot.height) && snapshot.height > 0
}

function validMarkers(snapshot) {
  return (Array.isArray(snapshot.markers) ? snapshot.markers : []).filter(marker =>
    [marker.x, marker.y, marker.width, marker.height].every(Number.isFinite) &&
    marker.x >= 0 && marker.y >= 0 && marker.width > 0 && marker.height > 0
  )
}

// Zero means fit the screenshot to the available panel width.
function SnapshotImage({ snapshot, selectedMarker = null, showMarkers = true,
  zoom = 0, onSelect, jumpRequest = 0, printable = false }) {
  const markers = validMarkers(snapshot)
  const frameRef = useRef(null)
  const imageRef = useRef(null)
  const active = markers.find(marker => marker.number === selectedMarker)

  // Scroll only the screenshot panel, not the entire website.
  useEffect(() => {
    if (!active || !showMarkers || printable) return
    const frame = frameRef.current
    const image = imageRef.current
    if (!frame || !image) return
    const scale = image.clientWidth / snapshot.width
    frame.scrollTo({
      left: (active.x + active.width / 2) * scale - frame.clientWidth / 2,
      top: (active.y + active.height / 2) * scale - frame.clientHeight / 2,
      behavior: 'instant'
    })
  }, [selectedMarker, zoom, showMarkers, snapshot, printable, jumpRequest])

  const className = 'visual-snapshot-frame' +
    (snapshot.name === 'Mobile' && !zoom ? ' visual-mobile-frame' : '')
  const printWidth = Math.min(snapshot.name === 'Mobile' ? 78 : 165,
    155 * snapshot.width / snapshot.height)

  return (
    <div ref={frameRef} className={className}
      style={printable ? { width: printWidth + 'mm' } : undefined}
      tabIndex={printable ? undefined : 0}
      role={printable ? undefined : 'region'}
      aria-label={printable ? undefined : 'Scrollable screenshot'}>
      <div ref={imageRef} className="visual-image-wrap"
        style={{ width: zoom ? snapshot.width * zoom / 100 + 'px' : '100%' }}>
        <img
          src={'data:image/jpeg;base64,' + snapshot.imageBase64}
          alt={snapshot.name + ' screenshot of the audited page. Numbered highlights are described in the associated rule list.'}
          width={snapshot.width}
          height={snapshot.height}
        />
        {showMarkers && markers.map(marker => (
          <div
            key={marker.number}
            className={'visual-marker' + (selectedMarker === marker.number ? ' visual-marker-selected' : '')}
            style={{
              left: marker.x / snapshot.width * 100 + '%',
              top: marker.y / snapshot.height * 100 + '%',
              width: marker.width / snapshot.width * 100 + '%',
              height: marker.height / snapshot.height * 100 + '%'
            }}
          >
            {printable ? <span aria-hidden="true">{marker.number}</span> :
              <button type="button" className="visual-marker-button"
                aria-label={'Marker ' + marker.number + ': ' + marker.ruleId}
                aria-pressed={selectedMarker === marker.number}
                onClick={() => onSelect(marker.number)}>{marker.number}</button>}
          </div>
        ))}
      </div>
    </div>
  )
}

function captureLabel(snapshot) {
  return snapshot.captureMode === 'full-page' ? 'Full page' : 'Viewport only'
}

function ScreenshotPDF({ snapshots }) {
  if (!snapshots.some(isCaptured)) return null

  return (
    <section className="visual-pdf-section">
      <h2>Visual audit evidence</h2>
      <p>Screenshot overviews from this scan. Long pages are scaled to fit the printed page; use the on-screen zoom to inspect details. Numbered boxes indicate approximate locations of selected visible elements. The technical findings contain the complete reported rule IDs.</p>
      {snapshots.filter(isCaptured).map(snapshot => (
        <div className="visual-pdf-snapshot" key={snapshot.name}>
          <h3>{snapshot.name} — {captureLabel(snapshot)} · {snapshot.width} × {snapshot.height}px</h3>
          <SnapshotImage snapshot={snapshot} printable />
          {validMarkers(snapshot).length ? (
            <ol>
              {validMarkers(snapshot).map(marker => (
                <li key={marker.number}><strong>{marker.ruleId}</strong> · {marker.help}</li>
              ))}
            </ol>
          ) : <p>No visible element locations were marked in this viewport.</p>}
        </div>
      ))}
    </section>
  )
}

export default function VisualEvidence({ report, printable = false }) {
  const [viewport, setViewport] = useState('')
  const [selectedMarker, setSelectedMarker] = useState(null)
  const [showMarkers, setShowMarkers] = useState(true)
  const [zoom, setZoom] = useState(0)
  const [jumpRequest, setJumpRequest] = useState(0)

  function selectMarker(number) {
    setSelectedMarker(number)
    setShowMarkers(true)
    setJumpRequest(previous => previous + 1)
  }

  const snapshots = Array.isArray(report?.visualEvidence) ? report.visualEvidence : []
  const current = snapshots.find(item => item.name === viewport) || snapshots.find(isCaptured) || snapshots[0]
  const markers = current ? validMarkers(current) : []
  const active = markers.find(marker => marker.number === selectedMarker)

  if (printable) return <ScreenshotPDF snapshots={snapshots} />

  return (
    <section className="analytics-panel upgrade-panel visual-evidence" aria-labelledby="visual-evidence-heading">
      <div className="visual-section-heading">
        <div>
          <span className="eyebrow">VISUAL EVIDENCE</span>
          <h3 id="visual-evidence-heading">See the accessibility barriers.</h3>
          <p>Connect the reported rule to its approximate location on the scanned page.</p>
        </div>
      </div>

      {!snapshots.length ? (
        <div className="comparison-empty">
          <p>{report?.visualRequested === false
            ? 'Screenshot capture was turned off for this audit.'
            : 'No screenshots are available for this report.'}</p>
          <p>Run a new audit with screenshot capture enabled. Visual evidence is available during the current report session, not in saved history.</p>
        </div>
      ) : (
        <>
          <div className="visual-controls" role="group" aria-label="Choose screenshot viewport">
            {snapshots.map(snapshot => (
              <button
                key={snapshot.name}
                className="upgrade-button"
                type="button"
                aria-pressed={current?.name === snapshot.name}
                onClick={() => { setViewport(snapshot.name); setSelectedMarker(null); setZoom(0) }}
              >
                {snapshot.name} · {snapshot.viewportWidth || snapshot.width}px
              </button>
            ))}
            {isCaptured(current) && (
              <button type="button" className="upgrade-button" aria-pressed={showMarkers}
                onClick={() => setShowMarkers(previous => !previous)}>
                {showMarkers ? 'Highlights on' : 'Highlights off'}
              </button>
            )}
          </div>

          {isCaptured(current) ? (
            <div className="visual-evidence-grid">
              <figure className="visual-figure">
                <div className="visual-zoom-controls" role="group" aria-label="Screenshot zoom">
                  <span>Zoom</span>
                  {[0, 100, 150, 200].map(level => (
                    <button key={level} type="button" className="upgrade-button"
                      aria-pressed={zoom === level} onClick={() => setZoom(level)}>
                      {level === 0 ? 'Fit' : level + '%'}
                    </button>
                  ))}
                </div>
                <SnapshotImage key={current.name} snapshot={current} selectedMarker={selectedMarker}
                  showMarkers={showMarkers} zoom={zoom} onSelect={selectMarker} jumpRequest={jumpRequest} />
                <figcaption>{current.name} · {captureLabel(current)} · {current.width} × {current.height}px · {markers.length} marked locations</figcaption>
                {current.captureMode !== 'full-page' && <p className="visual-fallback-note">Only the visible viewport is available for this capture.</p>}
              </figure>
              <div className="visual-finding-panel">
                <h4>Marked findings</h4>
                {markers.length ? (
                  <>
                    <p>Select a numbered marker or a finding to jump to its location.</p>
                    {active && <div className="visual-selected-rule" role="status">
                      <strong>Selected element</strong>
                      <p>{active.ruleId}</p>
                      <pre><code>{active.selector}</code></pre>
                    </div>}
                    <ol className="visual-finding-list">
                      {markers.map(marker => (
                        <li key={marker.number}>
                          <button
                            type="button"
                            aria-pressed={selectedMarker === marker.number}
                            onClick={() => selectMarker(marker.number)}
                          >
                            <span className="visual-finding-number">{marker.number}</span>
                            <span><strong>{marker.ruleId}</strong><small>{marker.help}</small>
                              {marker.impact && <small>Severity: {marker.impact}</small>}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ol>

                  </>
                ) : <p>No selected visible elements could be marked. See the technical findings below for the full automated results.</p>}
              </div>
            </div>
          ) : <p role="status">This screenshot could not be captured. Any completed accessibility findings remain available below.</p>}
          <p className="analytics-note visual-note">Highlights are approximate locations of up to 20 selected elements per capture. Very long or image-heavy pages may fall back to a viewport screenshot. Lazy-loaded content, nested scroll areas, frame or shadow-root targets and page-wide rules may not be represented. Screenshots are not saved to shared history; use Print / Save as PDF to keep the current visual report.</p>
        </>
      )}
    </section>
  )
}
