# NETRA — Network Topology and Resource Analyzer
### Network Monitoring, Resource Telemetry & Graph Analysis Platform

[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-teal.svg)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19.0-61dafb.svg)](https://react.dev/)
[![NetworkX](https://img.shields.io/badge/NetworkX-3.2%2B-orange.svg)](https://networkx.org/)
[![Tests Passing](https://img.shields.io/badge/Tests-35%20Passed%20(100%25)-success.svg)](https://pytest.org/)

---

## 1. What is NETRA?

**NETRA (Network Topology and Resource Analyzer)** is a full-stack network monitoring and graph analysis system. Built on an asynchronous event-driven architecture, NETRA provides real-time visibility into device health, link-layer connectivity, interface throughput, and device-level resource metrics (CPU, Memory, Uptime).

NETRA operates under two fundamental tenets:
1. **Evidence-Based Topology:** Physical connections are **never inferred from ICMP pings**. Links are discovered strictly via IEEE 802.1AB LLDP, Cisco CDP, or verified manual configuration.
2. **Strict Truthfulness in Telemetry:** If a device does not support or export CPU/memory MIBs, the platform displays an explicit `"Unsupported"` badge. No numbers are ever fabricated.

---

## 2. Complete Phase Breakdown (Phases 1–7)

- **Phase 1 — Device Inventory & Management:** SQLite relational storage, IPv4 validation, duplicate IP rejection, categories (`Router`, `Switch`, `Server`, `Computer`, `Other`), and multi-attribute search/filtering.
- **Phase 2 — Asynchronous ICMP Monitoring:** Safe non-blocking system pings (`asyncio.create_subprocess_exec`), 30-second background polling lifecycle, round-trip latency measurement, in-flight throttling (`asyncio.Semaphore(15)`), and audit history drawers.
- **Phase 3 — SNMP Telemetry & Resource Analysis:** Asynchronous PySNMP 7.1 engine supporting SNMPv2c and SNMPv3 USM (SHA/MD5 and AES/DES). Interface discovery (`ifTable`/`ifXTable`), 64-bit HC octet counters, live bandwidth formula $((\Delta \text{Octets} \times 8) / \Delta t)$, 32/64-bit rollover handling, and CPU/memory querying via Host Resources and Cisco MIBs.
- **Phase 4 — NetworkX Topology & Graph Analysis:** Graph representation $G = (V, E)$, BFS & DFS traversal, Dijkstra shortest path routing, connected components partitioning (network island detection), degree and betweenness centrality hub analysis, SNMP LLDP/CDP auto-discovery, topology change snapshot logging, and interactive SVG canvas with pan, zoom, and node dragging.
- **Phase 5 — Advanced Analytics, Fault Detection & Alerting:** Rolling statistical Z-score anomaly detection ($Z \ge 2.5$) with confidence scores and telemetry evidence strings, threshold-based fault detection (repeated failures, critical latency, high CPU/RAM, interface down, capacity limits), centralized alert management (Active, Acknowledged, Resolved states, duplicate suppression, severity escalation), and hourly trend charting (availability, latency, packet loss, bandwidth).
- **Phase 6 — Security, Reporting & System Finalization:** PBKDF2-HMAC-SHA256 password hashing with salt, JWT-based bearer authentication, Role-Based Access Control (`admin` vs `viewer`), multi-category report generator (Device Inventory, Network Availability, Health, Bandwidth, Alert History, Topology Summary), RFC 4180 CSV export streaming, and print-ready HTML/PDF reporting.
- **Phase 7 — Project Workspaces, IPAM & Lab Interoperability:** Named canvas projects with immutable, restorable snapshots; IPv4 subnet planning and address reservations that account for registered device IPs; VLAN inventory and switch-port access/trunk intent; and read-only GNS3 controller status, project listing, and topology import. NETRA records DHCP/VLAN plans but does not run a DHCP server or push configuration to switches.
- **Network Diagnostics:** On-demand DNS and reverse-DNS lookups, TCP port checks, and short route traces from the NETRA computer. These checks are admin-only and do not change device configuration.

For a beginner-friendly, detailed feature and code walkthrough with viva questions, see [VIVA_GUIDE.md](VIVA_GUIDE.md).

---

## 3. Quick Start (Windows)

NETRA provides three pre-configured batch scripts in the project root:

Use Python 3.10 or newer for the backend. This is required for Cisco Packet Tracer `.pkt` import/export.
For first-time setup, create the `.venv` and install `requirements.txt` as shown under Manual Installation before starting the backend.

1. **Start Backend Server:**
   ```cmd
   .\start-backend.bat
   ```
   *FastAPI server starts on `http://127.0.0.1:8000`. Swagger documentation available at `/docs`.*

2. **Start Frontend Dev Server:**
   ```cmd
   .\start-frontend.bat
   ```
   *React NOC dashboard opens at `http://localhost:5173`.*

### NETRA Desktop App (Windows)

The desktop app uses the same React dashboard and starts its local FastAPI service automatically. Its database and optional `.env` settings are stored in the current Windows user's NETRA app-data folder, so they remain writable after installation. The API binds only to `127.0.0.1`.

To run the desktop app during development, install the root desktop dependencies once (`npm install` in the `NETRA` folder), then run:

```powershell
npm run desktop:dev
```

To build a Windows installer, use Node.js 20.19+ (or 22.12+) and Python 3.10+ (64-bit). Install the backend packaging dependencies and build:

```powershell
.\.venv\Scripts\python.exe -m pip install -r desktop-build-requirements.txt
npm run build:desktop
```

The installer is written to `release/NETRA-Setup-1.0.0.exe`. It installs the Python backend with the app, so end users do not need Python or Node.js. The web version remains available using the existing Vite and FastAPI start scripts.

3. **Execute Automated Test Suite:**
   ```cmd
   .\run-tests.bat
   ```
   *Executes the backend unit, integration, and end-to-end test suite.*

### GNS3 controller setup

To use GNS3 topology import, set `NETRA_GNS3_URL` in the project `.env` file (for a local controller, commonly `http://127.0.0.1:3080`). If the controller uses HTTP Basic authentication, also set `NETRA_GNS3_USERNAME` and `NETRA_GNS3_PASSWORD`. Restart the backend, then open **Projects → Check connection → Import topology**. Imports copy the displayed topology into NETRA and do not start, stop, or modify the GNS3 lab.

### Telemetry ingestion and alert delivery

Optional UDP listeners accept syslog (default port 5514), SNMP v1/v2c traps (2162), and **NetFlow v5** (2055). They are disabled by default. Copy the corresponding `NETRA_*_ENABLED`, bind, and port values from `.env.example` into `.env`, restart the backend, allow the UDP ports through the host firewall, and configure device exporters to send to the NETRA host. The Telemetry page shows listener state, received events, and flow summaries. SNMPv3 traps and NetFlow/IPFIX versions other than v5 are not included.

Alert delivery uses a durable retry queue. Set `NETRA_ALERT_WEBHOOK_URL` and optionally `NETRA_ALERT_WEBHOOK_TOKEN`, and/or configure the `NETRA_SMTP_*` and `NETRA_ALERT_EMAIL_TO` values in the backend environment. Credentials and webhook tokens stay on the backend. New alert groups enqueue one notification; recurrence updates remain grouped in the existing alert. A temporary silence pauses pending outbound notifications until the silence expires.

### Device configuration snapshots

Open **Config Backups**, choose a registered device, then paste or upload a plain-text configuration capture (for example a saved `show running-config` output). NETRA versions snapshots, hashes their contents, compares any two versions, and lets you mark one as last known good. Downloading its restore candidate creates a text file for manual application; NETRA does not log into devices or push configuration. Each snapshot is limited to 2 MB.

---

## 4. Manual Installation & Execution

### Prerequisites
- Python 3.10 or newer (64-bit)
- Node.js 18+ and npm

### 1. Backend Setup:
```powershell
# Set Python path to project root
$env:PYTHONPATH="."

# Create a Python 3.10+ environment and install dependencies
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

# Start Uvicorn
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend Setup:
```powershell
cd frontend
cmd /c "npm.cmd run dev"
```

---

## 5. Default Authentication Credentials

On initial database creation, NETRA automatically seeds two default user accounts:

| Username | Password | Role | Permissions |
|---|---|---|---|
| `admin` | `admin123` | **Administrator** | Full read/write access: device CRUD, ping/SNMP triggers, alert resolution, user administration |
| `viewer` | `viewer123` | **Viewer** | Read-only access: view dashboards, topology canvas, telemetry trends, and generate reports |

*To change default passwords or configure secrets, see `.env.example`.*

---

## 6. Docker Deployment

Deploy NETRA in a single command using Docker Compose:

```bash
docker compose up -d --build
```
Access the application at `http://localhost:8000`.

---

## 7. Discovery, backups, and alert delivery

Install the updated backend requirements before using encrypted SSH or notification credentials:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Generate a Fernet key and set it as `NETRA_CREDENTIAL_ENCRYPTION_KEY` in the backend `.env` file. Keep the same key after setup; encrypted credentials cannot be recovered if it is changed.

```powershell
.\.venv\Scripts\python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

The Discovery page runs an explicit ICMP scan against private IPv4 subnets up to 1,022 hosts. Results are candidates until selected. LLDP/CDP discovery reads configured SNMP-enabled devices in the active project.

Config Backups can retain pasted/uploaded snapshots or use pinned SSH to fetch Cisco IOS `show running-config | no-more`. SSH host keys must be reviewed and pinned before authentication or scheduled backups. Credentials are encrypted; no command is sent to write device configuration. The scheduler uses the saved interval, with a 15-minute minimum.

Settings → Alert Delivery stores webhook and SMTP values inside NETRA, encrypting bearer tokens and passwords. Its test buttons send real test notifications to the configured destination.

---

## 8. Comprehensive Documentation

For deep technical details, API schemas, formulas, and operational specifications, consult:
- [PROJECT.md](file:///c:/Users/lenovo/Documents/Netra/PROJECT.md): Complete project architecture, feature catalog, and design philosophy.
- [DOCUMENTATION.md](file:///c:/Users/lenovo/Documents/Netra/DOCUMENTATION.md): Complete technical reference guide, database schemas, REST API documentation with JSON request/response payloads, and troubleshooting manual.
