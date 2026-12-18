# NETRA — Network Topology and Resource Analyzer
### Enterprise Network Monitoring, Resource Telemetry & Graph Analysis Platform

[![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-teal.svg)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19.0-61dafb.svg)](https://react.dev/)
[![NetworkX](https://img.shields.io/badge/NetworkX-3.2%2B-orange.svg)](https://networkx.org/)
[![Tests Passing](https://img.shields.io/badge/Tests-35%20Passed%20(100%25)-success.svg)](https://pytest.org/)

---

## 1. What is NETRA?

**NETRA (Network Topology and Resource Analyzer)** is a full-stack, enterprise-grade network monitoring and graph analysis system. Built on an asynchronous event-driven architecture, NETRA provides real-time visibility into device health, link-layer connectivity, interface throughput, and device-level resource metrics (CPU, Memory, Uptime).

NETRA operates under two fundamental tenets:
1. **Evidence-Based Topology:** Physical connections are **never inferred from ICMP pings**. Links are discovered strictly via IEEE 802.1AB LLDP, Cisco CDP, or verified manual configuration.
2. **Strict Truthfulness in Telemetry:** If a device does not support or export CPU/memory MIBs, the platform displays an explicit `"Unsupported"` badge. No numbers are ever fabricated.

---

## 2. Complete Phase Breakdown (Phases 1–6)

- **Phase 1 — Device Inventory & Management:** SQLite relational storage, IPv4 validation, duplicate IP rejection, categories (`Router`, `Switch`, `Server`, `Computer`, `Other`), and multi-attribute search/filtering.
- **Phase 2 — Asynchronous ICMP Monitoring:** Safe non-blocking system pings (`asyncio.create_subprocess_exec`), 30-second background polling lifecycle, round-trip latency measurement, in-flight throttling (`asyncio.Semaphore(15)`), and audit history drawers.
- **Phase 3 — SNMP Telemetry & Resource Analysis:** Asynchronous PySNMP 7.1 engine supporting SNMPv2c and SNMPv3 USM (SHA/MD5 and AES/DES). Interface discovery (`ifTable`/`ifXTable`), 64-bit HC octet counters, live bandwidth formula $((\Delta \text{Octets} \times 8) / \Delta t)$, 32/64-bit rollover handling, and CPU/memory querying via Host Resources and Cisco MIBs.
- **Phase 4 — NetworkX Topology & Graph Analysis:** Graph representation $G = (V, E)$, BFS & DFS traversal, Dijkstra shortest path routing, connected components partitioning (network island detection), degree and betweenness centrality hub analysis, SNMP LLDP/CDP auto-discovery, topology change snapshot logging, and interactive SVG canvas with pan, zoom, and node dragging.
- **Phase 5 — Advanced Analytics, Fault Detection & Alerting:** Rolling statistical Z-score anomaly detection ($Z \ge 2.5$) with confidence scores and telemetry evidence strings, threshold-based fault detection (repeated failures, critical latency, high CPU/RAM, interface down, capacity limits), centralized alert management (Active, Acknowledged, Resolved states, duplicate suppression, severity escalation), and hourly trend charting (availability, latency, packet loss, bandwidth).
- **Phase 6 — Security, Reporting & System Finalization:** PBKDF2-HMAC-SHA256 password hashing with salt, JWT-based bearer authentication, Role-Based Access Control (`admin` vs `viewer`), multi-category report generator (Device Inventory, Network Availability, Health, Bandwidth, Alert History, Topology Summary), RFC 4180 CSV export streaming, and print-ready HTML/PDF reporting.

---

## 3. Quick Start (Windows)

NETRA provides three pre-configured batch scripts in the project root:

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

3. **Execute Automated Test Suite:**
   ```cmd
   .\run-tests.bat
   ```
   *Executes all 35 unit, integration, and end-to-end tests across all 6 phases.*

---

## 4. Manual Installation & Execution

### Prerequisites
- Python 3.9, 3.10, 3.11, or 3.12 (64-bit)
- Node.js 18+ and npm

### 1. Backend Setup:
```powershell
# Set Python path to project root
$env:PYTHONPATH="."

# Install dependencies (if not in prebuilt venv)
.\NETRA\venv\Scripts\python.exe -m pip install -r requirements.txt

# Start Uvicorn
.\NETRA\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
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

## 7. Comprehensive Documentation

For deep technical details, API schemas, formulas, and operational specifications, consult:
- [PROJECT.md](file:///c:/Users/lenovo/Documents/Netra/PROJECT.md): Complete project architecture, feature catalog, and design philosophy.
- [DOCUMENTATION.md](file:///c:/Users/lenovo/Documents/Netra/DOCUMENTATION.md): Complete technical reference guide, database schemas, REST API documentation with JSON request/response payloads, and troubleshooting manual.
