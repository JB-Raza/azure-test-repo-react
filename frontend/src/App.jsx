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
  low: {
    label: 'Low',
    workers: 1,
    matrixSize: 128,
    primeLimit: 120000,
    memoryMb: 8,
    hashRounds: 1500000,
    workerCooldownMs: 300,
    fetchIntervalMs: 1500,
    fetchTargets: ['/payloads/payload-256kb.json'],
  },
  medium: {
    label: 'Medium',
    workers: 2,
    matrixSize: 192,
    primeLimit: 250000,
    memoryMb: 24,
    hashRounds: 3500000,
    workerCooldownMs: 120,
    fetchIntervalMs: 900,
    fetchTargets: ['/payloads/payload-256kb.json', '/payloads/payload-1mb.json'],
  },
  high: {
    label: 'High',
    workers: 4,
    matrixSize: 256,
    primeLimit: 450000,
    memoryMb: 48,
    hashRounds: 6000000,
    workerCooldownMs: 40,
    fetchIntervalMs: 450,
    fetchTargets: [
      '/payloads/payload-256kb.json',
      '/payloads/payload-1mb.json',
      '/payloads/payload-2mb.bin',
    ],
  },
}

function getInitialConfig() {
  if (typeof window === 'undefined') {
    return { autoStart: true, intensity: 'medium', mode: 'both' }
  }
  const params = new URLSearchParams(window.location.search)
  const autoParam = params.get('auto')
  const intensityParam = params.get('intensity')
  const modeParam = params.get('mode')

  return {
    autoStart: autoParam !== '0' && autoParam !== 'false',
    intensity: intensityParam && INTENSITY_PRESETS[intensityParam] ? intensityParam : 'medium',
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
  primesFound: 0,
  lastChecksum: 0,
  allocatedMb: 0,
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
  const burstAbortRef = useRef(null)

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
        primeLimit: preset.primeLimit,
        memoryMb: preset.memoryMb,
        hashRounds: preset.hashRounds,
      })
    }

    for (let i = 0; i < preset.workers; i++) {
      const worker = new Worker(
        new URL('./workers/heavyCompute.worker.js', import.meta.url),
        { type: 'module' },
      )

      worker.onmessage = (event) => {
        if (disposed) return
        const { durationMs, primeCount, checksum, allocatedMb } = event.data

        setComputeStats((prev) => {
          const batches = prev.batches + 1
          const totalDurationMs = prev.totalDurationMs + durationMs
          return {
            batches,
            lastDurationMs: durationMs,
            totalDurationMs,
            avgDurationMs: Math.round(totalDurationMs / batches),
            primesFound: primeCount,
            lastChecksum: checksum,
            allocatedMb: allocatedMb * preset.workers,
          }
        })

        const timerId = setTimeout(() => scheduleBatch(worker), preset.workerCooldownMs)
        timers.push(timerId)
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

  useEffect(() => {
    return () => {
      if (burstAbortRef.current) {
        burstAbortRef.current.abort()
      }
    }
  }, [])

  const handleSingleBurst = () => {
    if (mode !== 'network') {
      const worker = new Worker(
        new URL('./workers/heavyCompute.worker.js', import.meta.url),
        { type: 'module' },
      )
      const batchId = ++batchSeqRef.current
      worker.onmessage = (event) => {
        const { durationMs, primeCount, checksum, allocatedMb } = event.data
        setComputeStats((prev) => {
          const batches = prev.batches + 1
          const totalDurationMs = prev.totalDurationMs + durationMs
          return {
            batches,
            lastDurationMs: durationMs,
            totalDurationMs,
            avgDurationMs: Math.round(totalDurationMs / batches),
            primesFound: primeCount,
            lastChecksum: checksum,
            allocatedMb,
          }
        })
        worker.terminate()
      }
      worker.postMessage({
        batchId,
        matrixSize: preset.matrixSize,
        primeLimit: preset.primeLimit,
        memoryMb: preset.memoryMb,
        hashRounds: preset.hashRounds,
      })
    }

    if (mode !== 'compute') {
      if (burstAbortRef.current) burstAbortRef.current.abort()
      const controller = new AbortController()
      burstAbortRef.current = controller
      executeFetchTargets(preset.fetchTargets, controller.signal)
    }
  }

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

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">Frontend-Only SPA • Azure App Service Autoscale Lab</span>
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
          <button type="button" className="btn btn-secondary" onClick={handleSingleBurst}>
            Trigger Single Burst
          </button>
          <button type="button" className="btn btn-ghost" onClick={handleReset}>
            Reset Stats
          </button>
        </div>

        <div className="selectors">
          <div className="segmented">
            <span className="seg-label">Intensity</span>
            {Object.entries(INTENSITY_PRESETS).map(([key, cfg]) => (
              <button
                key={key}
                type="button"
                className={intensity === key ? 'seg-btn active' : 'seg-btn'}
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
              { id: 'compute', label: 'CPU / Mem' },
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
            <h2>Browser Compute Load</h2>
            <span className={`badge ${computeActive ? 'badge-on' : 'badge-off'}`}>
              {computeActive ? `${preset.workers} Worker(s) Running` : 'Idle'}
            </span>
          </div>
          <p className="panel-desc">
            Runs {preset.matrixSize}×{preset.matrixSize} matrix multiplication, prime sieving,
            hashing, and memory allocation in background Web Workers.
          </p>

          <div className="stats-grid">
            <div className="stat-box">
              <span className="stat-label">Batches Completed</span>
              <strong className="stat-value">{computeStats.batches.toLocaleString()}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Last / Avg Batch</span>
              <strong className="stat-value">
                {computeStats.lastDurationMs} ms / {computeStats.avgDurationMs} ms
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Worker Memory</span>
              <strong className="stat-value">
                {computeActive ? computeStats.allocatedMb : 0} MB
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Primes / Checksum</span>
              <strong className="stat-value">
                {computeStats.primesFound.toLocaleString()} / {computeStats.lastChecksum}
              </strong>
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
