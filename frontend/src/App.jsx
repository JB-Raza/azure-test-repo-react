import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'

const PAYLOADS = [
  {
    id: '256kb',
    label: '256 KB JSON',
    path: '/payloads/payload-256kb.json',
    approxSize: '256 KB',
  },
  {
    id: '1mb',
    label: '1 MB JSON',
    path: '/payloads/payload-1mb.json',
    approxSize: '1 MB',
  },
  {
    id: '2mb',
    label: '2 MB Binary',
    path: '/payloads/payload-2mb.bin',
    approxSize: '2 MB',
  },
]

const INTENSITY_PRESETS = {
  easy: {
    label: 'Easy',
    workers: 1,
    matrixSize: 128,
    workerCooldownMs: 350,
    fetchIntervalMs: 1500,
    fetchTargets: ['/payloads/payload-256kb.json'],
  },
  medium: {
    label: 'Medium',
    workers: 2,
    matrixSize: 192,
    workerCooldownMs: 100,
    fetchIntervalMs: 900,
    fetchTargets: ['/payloads/payload-256kb.json', '/payloads/payload-1mb.json'],
  },
  hard: {
    label: 'Hard',
    workers: 4,
    matrixSize: 256,
    workerCooldownMs: 0,
    fetchIntervalMs: 450,
    fetchTargets: [
      '/payloads/payload-256kb.json',
      '/payloads/payload-1mb.json',
      '/payloads/payload-2mb.bin',
    ],
  },
}

function getRuntimeIdentity() {
  if (typeof window === 'undefined') {
    return { regionName: 'Local', vmName: 'Dev-VM' }
  }
  const cfg = window.__APP_CONFIG__ || {}
  const regionName =
    typeof cfg.REGION_NAME === 'string' && cfg.REGION_NAME.trim()
      ? cfg.REGION_NAME.trim()
      : 'Local'
  const vmName =
    typeof cfg.VM_NAME === 'string' && cfg.VM_NAME.trim() ? cfg.VM_NAME.trim() : 'Dev-VM'
  return { regionName, vmName }
}

function getRegionTheme(regionName) {
  const normalized = regionName.toLowerCase()
  if (normalized === 'local') return 'region-local'
  if (normalized.includes('east') || normalized.includes('us') || normalized.includes('1')) {
    return 'region-primary'
  }
  if (normalized.includes('west') || normalized.includes('europe') || normalized.includes('2')) {
    return 'region-secondary'
  }
  let hash = 0
  for (let i = 0; i < normalized.length; i++) {
    hash = (hash * 31 + normalized.charCodeAt(i)) % 2
  }
  return hash === 0 ? 'region-primary' : 'region-secondary'
}

function getInitialLoadTime() {
  const now = new Date()
  return {
    local: now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    iso: now.toISOString(),
  }
}

function getInitialConfig() {
  if (typeof window === 'undefined') {
    return { autoStart: true, intensity: 'medium', mode: 'both' }
  }
  const params = new URLSearchParams(window.location.search)
  const autoParam = params.get('auto')
  const rawIntensity = params.get('intensity')
  const intensityAliases = { low: 'easy', high: 'hard' }
  const mappedIntensity = intensityAliases[rawIntensity] || rawIntensity
  const modeParam = params.get('mode')

  return {
    autoStart: autoParam !== '0' && autoParam !== 'false',
    intensity:
      mappedIntensity && INTENSITY_PRESETS[mappedIntensity] ? mappedIntensity : 'medium',
    mode: ['both', 'compute', 'network'].includes(modeParam) ? modeParam : 'both',
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const INITIAL_COMPUTE = {
  batches: 0,
  lastDurationMs: 0,
  avgDurationMs: 0,
  totalDurationMs: 0,
  lastChecksum: 0,
}

const INITIAL_NETWORK = {
  requests: 0,
  succeeded: 0,
  failed: 0,
  bytesDownloaded: 0,
  avgLatencyMs: 0,
  totalLatencyMs: 0,
  lastStatus: '-',
  recentLogs: [],
}

function App() {
  const [runtimeIdentity] = useState(getRuntimeIdentity)
  const [loadedAt] = useState(getInitialLoadTime)
  const [initialConfig] = useState(getInitialConfig)
  const [isRunning, setIsRunning] = useState(initialConfig.autoStart)
  const [intensity, setIntensity] = useState(initialConfig.intensity)
  const [mode, setMode] = useState(initialConfig.mode)
  const [computeStats, setComputeStats] = useState(INITIAL_COMPUTE)
  const [networkStats, setNetworkStats] = useState(INITIAL_NETWORK)
  const [copiedPath, setCopiedPath] = useState('')
  const [origin] = useState(() => (typeof window !== 'undefined' ? window.location.origin : ''))

  const batchSeqRef = useRef(0)
  const requestSeqRef = useRef(0)

  const preset = INTENSITY_PRESETS[intensity]
  const computeActive = isRunning && mode !== 'network'
  const networkActive = isRunning && mode !== 'compute'

  const executeFetchTargets = useCallback(async (targets, signal) => {
    await Promise.all(
      targets.map(async (path) => {
        const seq = ++requestSeqRef.current
        const url = `${path}?cb=${Date.now()}-${seq}`
        const startedAt = performance.now()
        try {
          const response = await fetch(url, { cache: 'no-store', signal })
          const buf = await response.arrayBuffer()
          const latencyMs = Math.round(performance.now() - startedAt)
          const bytes = buf.byteLength

          setNetworkStats((prev) => {
            const requests = prev.requests + 1
            const totalLatencyMs = prev.totalLatencyMs + latencyMs
            const logEntry = {
              id: seq,
              path,
              status: response.status,
              latencyMs,
              bytes,
            }
            return {
              requests,
              succeeded: response.ok ? prev.succeeded + 1 : prev.succeeded,
              failed: response.ok ? prev.failed : prev.failed + 1,
              bytesDownloaded: prev.bytesDownloaded + bytes,
              totalLatencyMs,
              avgLatencyMs: Math.round(totalLatencyMs / requests),
              lastStatus: `${response.status} ${response.statusText || 'OK'}`,
              recentLogs: [logEntry, ...prev.recentLogs].slice(0, 6),
            }
          })
        } catch (err) {
          if (err && err.name === 'AbortError') return
          const latencyMs = Math.round(performance.now() - startedAt)
          setNetworkStats((prev) => {
            const requests = prev.requests + 1
            const totalLatencyMs = prev.totalLatencyMs + latencyMs
            const logEntry = {
              id: seq,
              path,
              status: 'ERR',
              latencyMs,
              bytes: 0,
            }
            return {
              requests,
              succeeded: prev.succeeded,
              failed: prev.failed + 1,
              bytesDownloaded: prev.bytesDownloaded,
              totalLatencyMs,
              avgLatencyMs: Math.round(totalLatencyMs / requests),
              lastStatus: 'Network Error',
              recentLogs: [logEntry, ...prev.recentLogs].slice(0, 6),
            }
          })
        }
      }),
    )
  }, [])

  // Web Worker compute loop: starts automatically when computeActive is true.
  useEffect(() => {
    if (!computeActive) return

    let disposed = false
    const workers = []
    const timers = []

    const scheduleBatch = (worker) => {
      if (disposed) return
      const batchId = ++batchSeqRef.current
      worker.postMessage({
        batchId,
        matrixSize: preset.matrixSize,
      })
    }

    for (let i = 0; i < preset.workers; i++) {
      const worker = new Worker(
        new URL('./workers/heavyCompute.worker.js', import.meta.url),
        { type: 'module' },
      )

      worker.onmessage = (event) => {
        if (disposed) return
        const { durationMs, checksum } = event.data

        setComputeStats((prev) => {
          const batches = prev.batches + 1
          const totalDurationMs = prev.totalDurationMs + durationMs
          return {
            batches,
            lastDurationMs: durationMs,
            totalDurationMs,
            avgDurationMs: Math.round(totalDurationMs / batches),
            lastChecksum: checksum,
          }
        })

        if (preset.workerCooldownMs === 0) {
          scheduleBatch(worker)
        } else {
          const timerId = setTimeout(() => scheduleBatch(worker), preset.workerCooldownMs)
          timers.push(timerId)
        }
      }

      workers.push(worker)
      scheduleBatch(worker)
    }

    return () => {
      disposed = true
      timers.forEach((id) => clearTimeout(id))
      workers.forEach((w) => w.terminate())
    }
  }, [computeActive, preset])

  // Network load loop: streams static payloads from Azure App Service to generate Requests & Data Out.
  useEffect(() => {
    if (!networkActive) return

    const controller = new AbortController()
    let inFlight = false

    const runTick = () => {
      if (inFlight || controller.signal.aborted) return
      inFlight = true
      executeFetchTargets(preset.fetchTargets, controller.signal).finally(() => {
        inFlight = false
      })
    }

    const immediateTimer = setTimeout(runTick, 0)
    const intervalId = setInterval(runTick, preset.fetchIntervalMs)

    return () => {
      clearTimeout(immediateTimer)
      clearInterval(intervalId)
      controller.abort()
    }
  }, [networkActive, preset, executeFetchTargets])

  const handleReset = () => {
    setComputeStats(INITIAL_COMPUTE)
    setNetworkStats(INITIAL_NETWORK)
  }

  const handleCopyUrl = async (path) => {
    const fullUrl = `${origin}${path}`
    try {
      await navigator.clipboard.writeText(fullUrl)
      setCopiedPath(path)
      setTimeout(() => setCopiedPath(''), 1500)
    } catch {
      setCopiedPath(path)
    }
  }

  const handleReloadRouting = () => {
    window.location.reload()
  }

  const regionTheme = getRegionTheme(runtimeIdentity.regionName)

  return (
    <div className="app-shell">
      <section className={`identity-banner ${regionTheme}`} aria-label="Runtime Region and VM Identity">
        <div className="identity-header">
          <div className="identity-title-wrap">
            <span className="identity-kicker">LIVE INSTANCE IDENTITY (RUNTIME CONFIG)</span>
            <span className="identity-sub">
              Served without build-time env baking • Refresh to test Load Balancer &amp; Front Door routing
            </span>
          </div>
          <button
            type="button"
            className="btn btn-reload"
            onClick={handleReloadRouting}
          >
            Reload / Test Routing
          </button>
        </div>

        <div className="identity-cards">
          <div className="identity-card">
            <span className="identity-label">Active Region</span>
            <strong className="identity-value">{runtimeIdentity.regionName}</strong>
          </div>
          <div className="identity-card">
            <span className="identity-label">Active VM / Instance</span>
            <strong className="identity-value">{runtimeIdentity.vmName}</strong>
          </div>
          <div className="identity-card">
            <span className="identity-label">Page Load Timestamp</span>
            <strong className="identity-value identity-time" title={loadedAt.iso}>
              {loadedAt.local}
            </strong>
            <span className="identity-iso">{loadedAt.iso}</span>
          </div>
        </div>
      </section>

      <header className="topbar">
        <div>
          <span className="eyebrow">Frontend-Only SPA • Multi-Region Routing &amp; Autoscale Lab</span>
          <h1>Azure Load &amp; Stress Generator</h1>
          <p className="subtitle">
            Automatically runs heavy browser compute (Web Workers) and continuous static-asset
            requests against your Azure App Service as soon as the page loads.
          </p>
        </div>
        <div className={`status-pill ${isRunning ? 'running' : 'paused'}`}>
          <span className="dot" />
          {isRunning ? `Active (${preset.label})` : 'Paused'}
        </div>
      </header>

      <section className="controls-card" aria-label="Load controls">
        <div className="control-group">
          <button
            type="button"
            className={isRunning ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={() => setIsRunning((r) => !r)}
          >
            {isRunning ? 'Pause Auto-Load' : 'Resume Auto-Load'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={handleReset}>
            Reset Stats
          </button>
        </div>

        <div className="selectors">
          <div className="segmented" role="group" aria-label="CPU Load Tier">
            <span className="seg-label">CPU Tier</span>
            {Object.entries(INTENSITY_PRESETS).map(([key, cfg]) => (
              <button
                key={key}
                type="button"
                className={
                  intensity === key ? `seg-btn active tier-${key}` : `seg-btn tier-${key}`
                }
                onClick={() => setIntensity(key)}
              >
                {cfg.label}
              </button>
            ))}
          </div>

          <div className="segmented">
            <span className="seg-label">Workload</span>
            {[
              { id: 'both', label: 'Both' },
              { id: 'compute', label: 'CPU Only' },
              { id: 'network', label: 'HTTP Traffic' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={mode === item.id ? 'seg-btn active' : 'seg-btn'}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <main className="grid">
        <section className="panel">
          <div className="panel-header">
            <h2>Continuous CPU Load ({preset.label})</h2>
            <span className={`badge ${computeActive ? 'badge-on' : 'badge-off'}`}>
              {computeActive
                ? `${preset.workers} Worker(s) • ${preset.workerCooldownMs === 0 ? 'Continuous' : `${preset.workerCooldownMs}ms gap`}`
                : 'Idle'}
            </span>
          </div>
          <p className="panel-desc">
            Runs a single continuous {preset.matrixSize}×{preset.matrixSize} Float64 matrix
            multiplication loop in background Web Workers—stepping up load from{' '}
            <strong>Easy</strong> to continuous high CPU on <strong>Hard</strong>.
          </p>

          <div className="stats-grid">
            <div className="stat-box">
              <span className="stat-label">Iterations Completed</span>
              <strong className="stat-value">{computeStats.batches.toLocaleString()}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Last / Avg Duration</span>
              <strong className="stat-value">
                {computeStats.lastDurationMs} ms / {computeStats.avgDurationMs} ms
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Matrix Workload</span>
              <strong className="stat-value">
                {preset.matrixSize}×{preset.matrixSize} ({preset.workers}×)
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Last Checksum</span>
              <strong className="stat-value">{computeStats.lastChecksum}</strong>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2>Azure App Service Traffic</h2>
            <span className={`badge ${networkActive ? 'badge-on' : 'badge-off'}`}>
              {networkActive ? `Every ${preset.fetchIntervalMs} ms` : 'Idle'}
            </span>
          </div>
          <p className="panel-desc">
            Fetches uncached static payloads from App Service to increase{' '}
            <strong>Requests</strong>, <strong>Data Out</strong>, and{' '}
            <strong>HTTP Queue Length</strong>.
          </p>

          <div className="stats-grid">
            <div className="stat-box">
              <span className="stat-label">HTTP Requests</span>
              <strong className="stat-value">{networkStats.requests.toLocaleString()}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Data Out (Downloaded)</span>
              <strong className="stat-value">{formatBytes(networkStats.bytesDownloaded)}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Avg Latency</span>
              <strong className="stat-value">{networkStats.avgLatencyMs} ms</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">OK / Errors</span>
              <strong className="stat-value">
                {networkStats.succeeded} /{' '}
                <span className={networkStats.failed > 0 ? 'err-text' : ''}>
                  {networkStats.failed}
                </span>
              </strong>
            </div>
          </div>

          <div className="log-list">
            <div className="log-title">Recent App Service Responses ({networkStats.lastStatus})</div>
            {networkStats.recentLogs.length === 0 ? (
              <div className="log-empty">No requests recorded yet.</div>
            ) : (
              <ul>
                {networkStats.recentLogs.map((log) => (
                  <li key={log.id}>
                    <span className={log.status === 200 ? 'code ok' : 'code err'}>
                      {log.status}
                    </span>
                    <span className="log-path">{log.path}</span>
                    <span className="log-meta">
                      {formatBytes(log.bytes)} • {log.latencyMs} ms
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>

      <section className="panel endpoints-panel">
        <div className="panel-header">
          <h2>Azure Portal Load Testing Endpoints</h2>
          <span className="badge badge-info">Static Assets</span>
        </div>
        <p className="panel-desc">
          When creating synthetic HTTP traffic in <strong>Azure Load Testing</strong> (without a
          headless browser), target these URLs directly to spike App Service bandwidth and request
          counts. For headless browser tests, use query params like{' '}
          <code>?auto=1&amp;intensity=high&amp;mode=both</code>.
        </p>

        <div className="endpoints-list">
          {PAYLOADS.map((item) => (
            <div key={item.id} className="endpoint-row">
              <div>
                <strong>{item.label}</strong>
                <code>{origin + item.path}</code>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => handleCopyUrl(item.path)}
              >
                {copiedPath === item.path ? 'Copied!' : 'Copy URL'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <footer className="note-banner">
        <strong>Autoscale Lab Tip:</strong> Because this is a frontend-only SPA, JavaScript compute
        runs in the visitor&apos;s browser, while static asset fetches hit your{' '}
        <strong>Azure App Service</strong>. In your App Service Plan autoscale rules, test scaling
        on <code>Requests</code>, <code>Data Out</code>, <code>HttpQueueLength</code>, or{' '}
        <code>AverageResponseTime</code>.
      </footer>
    </div>
  )
}

export default App
