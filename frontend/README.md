# Azure Multi-Region Routing & Autoscale Load Generator (Frontend-Only SPA)

A React + Vite Single Page Application designed to deploy **identically** across multiple VMs/regions behind **Azure Load Balancers** and **Azure Front Door**, as well as test **Azure App Service / VM** autoscaling under synthetic traffic.

## Key Features

1. **Runtime Region & VM Identity Banner (`/runtime-config.js`)**
   - Loads `/runtime-config.js` synchronously in `index.html` before the React bundle so the exact same image/build can run on every VM without rebuilding per environment.
   - Displays **Active Region**, **Active VM / Instance**, **Page Load Timestamp**, and a **Reload / Test Routing** button at the top of the page.
   - Defaults to `REGION_NAME: "Local"` and `VM_NAME: "Dev-VM"` when running locally.
2. **Clean Health Probe Support (`/` and `/healthz`)**
   - `nginx.conf` serves `/healthz` with `200 OK` (`healthy`) and `/` via `index.html` with `200 OK` and no client-side redirects.
   - `Cache-Control: no-store` is set on `/index.html`, `/runtime-config.js`, and `/payloads/*` so every browser refresh hits the live backend and reveals which VM/region answered.
3. **Continuous CPU Load Tiers (`Easy` / `Medium` / `Hard`) & HTTP Traffic Generator**
   - Runs one continuous `Float64Array` matrix multiplication calculation in background Web Workers, stepping up from `Easy` (1 worker, 128×128, 350ms gap) and `Medium` (2 workers, 192×192, 100ms gap) to `Hard` (4 workers, 256×256, 0ms gap — continuous high CPU load).
   - Continuously fetches uncached static payloads from `/payloads/`:
     - `/payloads/payload-256kb.json` (~256 KB)
     - `/payloads/payload-1mb.json` (~1 MB)
     - `/payloads/payload-2mb.bin` (~2 MB)
   - Supports URL query parameters: `?auto=1&intensity=hard&mode=both` (`auto`: `1|0`, `intensity`: `easy|medium|hard`, `mode`: `both|compute|network`).

## Local Development & Build

```bash
npm install
npm run dev
npm run build
```

## Multi-Region 4-VM Deployment (Docker)

Build one identical Docker image and push it to your registry (or build on each VM):

```bash
docker build -f dockerfile -t scaling-app:v1 .
```

At container startup, `docker-entrypoint.sh` generates `/usr/share/nginx/html/runtime-config.js` from `REGION_NAME` and `VM_NAME` before starting Nginx. Run the same image with different environment variables on each of your 4 VMs:

**Region 1 — East US:**
```bash
# VM 1 (East US)
docker run -d --name scaling-app --restart unless-stopped -p 80:80 \
  -e REGION_NAME="East US" \
  -e VM_NAME="vm-eastus-1" \
  scaling-app:v1

# VM 2 (East US)
docker run -d --name scaling-app --restart unless-stopped -p 80:80 \
  -e REGION_NAME="East US" \
  -e VM_NAME="vm-eastus-2" \
  scaling-app:v1
```

**Region 2 — West Europe:**
```bash
# VM 3 (West Europe)
docker run -d --name scaling-app --restart unless-stopped -p 80:80 \
  -e REGION_NAME="West Europe" \
  -e VM_NAME="vm-westeurope-1" \
  scaling-app:v1

# VM 4 (West Europe)
docker run -d --name scaling-app --restart unless-stopped -p 80:80 \
  -e REGION_NAME="West Europe" \
  -e VM_NAME="vm-westeurope-2" \
  scaling-app:v1
```

## Multi-Region 4-VM Deployment (Static Nginx Without Docker)

1. Copy the built `dist/` files to `/var/www/html` (or `/usr/share/nginx/html`) and install `nginx.conf` as your site config.
2. On each VM, overwrite `runtime-config.js` directly in the web root:

```bash
cat <<'EOF' | sudo tee /usr/share/nginx/html/runtime-config.js
window.__APP_CONFIG__ = {
  REGION_NAME: "East US",
  VM_NAME: "vm-eastus-1"
};
EOF
```

*(Repeat on VMs 2–4 with their respective `REGION_NAME` and `VM_NAME`.)*

## Azure Load Balancer & Azure Front Door Probe Settings

- **Health Probe Protocol:** HTTP (`80`)
- **Health Probe Path:** `/healthz` (returns HTTP `200 OK` with `healthy`) or `/` (returns HTTP `200 OK`)
- **Testing Failover:** Stop Nginx / the container on both VMs in Region 1 (or disable the origin group), then click **Reload / Test Routing** in the UI to verify Azure Front Door routes traffic to Region 2.
