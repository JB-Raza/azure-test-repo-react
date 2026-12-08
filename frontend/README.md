# Azure Autoscale Load Generator (Frontend-Only SPA)

A simple React + Vite Single Page Application designed to help you test **Azure App Service** autoscaling under synthetic traffic.

## What It Does on Page Load

As soon as a browser or synthetic visitor opens the app, it automatically runs:

1. **Browser Compute Load (Web Workers):**
   - Multiplies `Float64Array` matrices (`128x128` to `256x256`)
   - Computes prime sieves and iterative hashes
   - Allocates and touches resident memory buffers (`8 MB` to `48 MB` per worker)
2. **Azure App Service HTTP & Bandwidth Traffic:**
   - Continuously fetches uncached static payloads from `public/payloads/`:
     - `/payloads/payload-256kb.json` (~256 KB)
     - `/payloads/payload-1mb.json` (~1 MB)
     - `/payloads/payload-2mb.bin` (~2 MB)

You can also customize startup behavior via URL query parameters:
- `?auto=1&intensity=high&mode=both`
- `auto`: `1` (default) or `0`
- `intensity`: `low`, `medium` (default), or `high`
- `mode`: `both` (default), `compute`, or `network`

## Local Development & Build

```bash
npm install
npm run dev
npm run build
```

The production static bundle is generated in `dist/`.

## Deploying to Azure App Service

### Option A: Linux App Service (Node / Static)
1. Run `npm run build`.
2. Deploy the contents of `dist/` to your Azure App Service (via Azure CLI `az webapp deploy`, VS Code Azure extension, or GitHub Actions).
3. In Azure Portal → **Configuration** → **General settings** → **Startup Command**, set:
   ```bash
   pm2 serve /home/site/wwwroot --no-daemon --spa
   ```

### Option B: Windows App Service
1. Run `npm run build`.
2. Deploy the contents of `dist/` (which automatically includes `web.config` from `public/`).

## Testing Autoscaling in Azure Portal

- **Important note:** Client-side React JavaScript runs in the visitor's browser, while HTTP requests for HTML/JS/payloads hit your **Azure App Service**.
- When configuring **Scale out (App Service plan)** autoscale rules for a static SPA, use metrics such as:
  - `Requests` (Total HTTP requests)
  - `Data Out` (Bandwidth served by App Service)
  - `HttpQueueLength`
  - `AverageResponseTime`
- In **Azure Load Testing**, you can point JMeter/HTTP tests directly at `/` and `/payloads/payload-1mb.json` or `/payloads/payload-2mb.bin`, or run browser-based tests against `?auto=1&intensity=high`.
