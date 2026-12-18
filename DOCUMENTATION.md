# NETRA — Comprehensive Technical Documentation
### Network Topology & Resource Analyzer (Phases 1–6)
**Architectural Blueprint, Code Reference, Engine Specifications & Operational Manual**

---

## 1. System Overview & Core Principles

NETRA (Network Topology and Resource Analyzer) is an enterprise-grade, asynchronous network management, resource telemetry, graph analysis, fault detection, and reporting platform. It provides network administrators with real-time visibility into device health, link-layer connectivity, interface throughput, hardware load (CPU, Memory, Uptime), statistical anomalies, centralized alert management, role-based access control, and executive reporting.

```
+---------------------------------------------------------------------------------------------------+
|                                        REACT NOC FRONTEND (SPA)                                   |
|   +-----------------------+ +-----------------------+ +---------------------+ +-----------------+ |
|   | 1. Assets & Telemetry | | 2. Topology Canvas    | | 3. Analytics Trends | | 4. Alerts NOC   | |
|   | - CRUD, Pings, SNMP   | | - SVG Pan/Zoom/Drag   | | - Availability Trend| | - Active / Ack    | |
|   | - CPU / RAM / Uptime  | | - NetworkX Algorithms | | - Latency Min/Avg/Max| | - Z-score Anomaly| |
|   +-----------------------+ +-----------------------+ +---------------------+ +-----------------+ |
|   +-------------------------------------------------+ +-----------------------------------------+ |
|   | 5. Reports & Audits (CSV / HTML / PDF Export)   | | 6. Authentication & RBAC (Admin/Viewer) | |
|   +-------------------------------------------------+ +-----------------------------------------+ |
+--------------------------------------------------+------------------------------------------------+
                                                   | (REST APIs over JSON / Bearer JWT)
                                                   v
+---------------------------------------------------------------------------------------------------+
|                                      FASTAPI REST API SERVER                                      |
|  +----------------+  +-------------------+  +------------------+  +---------------+  +----------+ |
|  | /api/devices   |  | /api/monitoring   |  | /api/snmp        |  |/api/topology  |  |/api/auth | |
|  +-------+--------+  +---------+---------+  +--------+---------+  +-------+-------+  +----+-----+ |
|  +-------+--------+  +---------+---------+  +--------+---------+          |               |       |
|  | /api/alerts    |  | /api/faults       |  | /api/analytics   |          |               |       |
|  +----------------+  +-------------------+  +------------------+          |               |       |
+----------|---------------------|---------------------|--------------------|---------------|-------+
           |                     |                     |                    |               |
           v                     v                     v                    v               v
+---------------------------------------------------------------------------------------------------+
|                                          SERVICES LAYER                                           |
|  +-------------------+  +------------------+  +-------------------+  +--------------------------+ |
|  | ping.py           |  | scheduler.py     |  | snmp.py           |  | graph_service.py         | |
|  | Async ICMP Ping   |  | 30s Loop Worker  |  | PySNMP 7.1 Engine |  | NetworkX Graph Engine    | |
|  | Win: -n 1 -w 1000 |  | Lifespan Managed |  | SNMPv2c / SNMPv3  |  | BFS/DFS/Dijkstra/Hubs    | |
|  | Linux: -c 1 -W 1  |  | Auto Fault Eval  |  | sysUpTime, ifTable|  | Connected Components     | |
|  +-------------------+  +------------------+  +---------+---------+  +------------+-------------+ |
|                                                         |                         |               |
|  +------------------------------------------------------v------+  +---------------v-------------+ |
|  | bandwidth.py                                                |  | topology_service.py         | |
|  | Live Rate: (Delta Octets * 8) / Delta t                     |  | LLDP / CDP Discovery Walks  | |
|  | 32-bit & 64-bit Rollovers, Reboot Baseline Resets          |  | Topology Change Event Logs  | |
|  +-------------------------------------------------------------+  +-----------------------------+ |
|                                                                                                   |
|  +----------------------------------+  +----------------------------------+  +------------------+ |
|  | fault_service.py                 |  | analytics_service.py             |  | auth_service.py  | |
|  | Hard Thresholds & Z-Score Models |  | Hourly Availability & Latencies  |  | PBKDF2-HMAC-256  | |
|  | Confidence & Telemetry Evidence  |  | Packet Loss & Throughput Trends  |  | JWT Token Issuer | |
|  +----------------------------------+  +----------------------------------+  +------------------+ |
|  | report_service.py: 6 Report Domains • RFC 4180 CSV Streaming • Print-Ready HTML & PDF Engine  | |
+--------------------------------------------------+------------------------------------------------+
                                                   | (SQLAlchemy 2.0 ORM Engine)
                                                   v
+---------------------------------------------------------------------------------------------------+
|                                    SQLITE DATABASE (netra.db)                                     |
|   1. devices              2. monitoring_logs         3. device_interfaces                         |
|   4. device_resource_metrics 5. interface_metric_logs6. topology_connections                      |
|   7. topology_change_logs 8. alerts                  9. users                                     |
+---------------------------------------------------------------------------------------------------+
```

### Key Engineering Principles
1. **Asynchronous Non-Blocking I/O:** Every network operation (ICMP ping subprocess, SNMP UDP datagram, database transaction) is executed via Python's `asyncio` event loop. The web server never freezes waiting for slow or unresponsive hosts.
2. **Evidence-Based Topology:** Network connections are **never** inferred or guessed from ICMP ping responses. Links are recorded strictly from SNMP LLDP/CDP neighbor tables or verified manual administrative configuration.
3. **Strict Truthfulness in Telemetry:** If a device does not support or export CPU/memory MIBs (e.g., standard Linux boxes lacking Host Resources MIB or unmanaged switches), the system stores `None` and the frontend renders an explicit `"Unsupported"` badge. No fabricated numbers are ever shown.
4. **Resilient Counter Mathematics:** Network bandwidth calculations explicitly account for 32-bit ($2^{32}$) and 64-bit counter rollovers, missing polls, and device reboots (uptime resets).
5. **Dual-Tier Fault & Anomaly Detection:** Hard operational threshold violations (down states, critical latency, high CPU) are clearly distinguished from statistical Z-score anomalies ($Z \ge 2.5$), complete with confidence scores and evidence strings.
6. **Duplicate Alert Suppression:** Alerts update existing active records (incrementing recurrence counts and escalating severity) rather than flooding duplicate rows.
7. **Safe Execution Boundary:** All subprocess calls use `asyncio.create_subprocess_exec` with explicit argument vectors. Shell interpreters (`shell=True`) are strictly forbidden, eliminating command injection vulnerabilities.

---

## 2. Directory & Component Breakdown

```
Netra/
|-- backend/
|   |-- __init__.py
|   |-- main.py                    # FastAPI entrypoint, CORS, lifespan startup/shutdown, router mounting
|   |-- database.py                # SQLite engine, SessionLocal, init_db schema auto-migration
|   |-- models.py                  # SQLAlchemy 2.0 ORM relational models (9 tables)
|   |-- schemas.py                 # Pydantic v2 validation models, serializers & schemas
|   |-- crud.py                    # Database queries, aggregates, updates, alerts & user logic
|   |-- netra.db                   # SQLite persistent database file
|   |-- routers/
|   |   |-- auth.py                # /api/auth (Login, user profile, user administration)
|   |   |-- devices.py             # /api/devices (CRUD, IP checks, filters, stats)
|   |   |-- monitoring.py          # /api/monitoring (ICMP check, batch ping, history)
|   |   |-- snmp.py                # /api/snmp (SNMP polling, interfaces, resource metrics)
|   |   |-- topology.py            # /api/topology (graph, traversal, paths, changes, discovery)
|   |   |-- alerts.py              # /api/alerts (Alert CRUD, acknowledge, resolve, stats)
|   |   |-- faults.py              # /api/faults (Fault evaluation, threshold checks)
|   |   |-- analytics.py           # /api/analytics (Availability, latency, packet loss, bandwidth)
|   |   |-- reports.py             # /api/reports (Report view, CSV streaming, HTML print)
|   |-- services/
|   |   |-- auth_service.py        # Password hashing, JWT token issuer, RBAC dependencies
|   |   |-- ping.py                # Asynchronous subprocess ping engine (Win/Linux)
|   |   |-- scheduler.py           # 30-second background ICMP polling & fault evaluation loop
|   |   |-- snmp.py                # PySNMP 7.1 async engine (SNMPv2c & SNMPv3 USM)
|   |   |-- bandwidth.py           # Delta bandwidth math, 32/64-bit rollover, reboot resets
|   |   |-- graph_service.py       # NetworkX 3.2 graph engine (BFS, DFS, Dijkstra, Centrality)
|   |   |-- topology_service.py    # LLDP/CDP topology discovery & change event logger
|   |   |-- fault_service.py       # Operational thresholds & statistical Z-score anomaly detector
|   |   |-- analytics_service.py   # Hourly trend aggregation and summary metrics
|   |   |-- report_service.py      # Multi-domain report generators and CSV/HTML exporters
|   |-- tests/
|       |-- test_devices.py        # Phase 1: CRUD, IP validation, duplicate checks
|       |-- test_monitoring.py     # Phase 2: Mocked ICMP ping, history, batch checks
|       |-- test_snmp.py           # Phase 3: Bandwidth math, rollover, mock SNMP polling
|       |-- test_topology.py       # Phase 4: NetworkX algorithms, LLDP discovery, changes
|       |-- test_faults_and_alerts.py # Phase 5: Z-score anomalies, thresholds, alert lifecycle
|       |-- test_analytics_and_reports.py # Phase 5 & 6: Trend aggregation, CSV/HTML exports
|       |-- test_auth_and_security.py # Phase 6: PBKDF2 hashing, JWT login, RBAC permissions
|       |-- test_full_system_integration.py # E2E: Full 6-phase integrated lifecycle test
|-- frontend/
|   |-- index.html                 # Single page application root
|   |-- vite.config.js             # Vite build configuration
|   |-- package.json               # Frontend dependencies (React 19, Lucide, Tailwind)
|   |-- src/
|       |-- main.jsx               # React DOM mounting
|       |-- App.jsx                # Unified NOC Dashboard & Interactive SVG Topology
|       |-- api.js                 # Unified REST API client wrapper with JWT token interceptor
|       |-- index.css              # Custom Dark NOC theme, glowing pulses, SVG nodes
|       |-- components/
|           |-- AnalyticsView.jsx  # Phase 5: Availability, latency, packet loss, bandwidth
|           |-- AlertsView.jsx     # Phase 5: Centralized alert management & anomaly cards
|           |-- ReportsView.jsx    # Phase 6: Report selector, date range, CSV/PDF export
|           |-- AuthModal.jsx      # Phase 6: User authentication dialog & quick sign-in
|-- PROJECT.md                     # High-level overview, architecture & roadmap
|-- DOCUMENTATION.md               # Complete technical guide (this file)
|-- README.md                      # Operational and user manual
|-- .env.example                   # Environment configuration template
|-- requirements.txt               # Pinned backend dependencies
|-- Dockerfile                     # Multi-stage container definition
|-- docker-compose.yml             # Orchestration definition
|-- start-backend.bat              # One-click Windows launcher for FastAPI
|-- start-frontend.bat             # One-click Windows launcher for Vite dev server
|-- run-tests.bat                  # One-click runner for Pytest automated suite
```

---

## 3. Relational Database Architecture

The SQLite database (`backend/netra.db`) is structured with nine normalized relational tables:

```mermaid
erDiagram
    devices ||--o{ monitoring_logs : "has history"
    devices ||--o{ device_interfaces : "owns interfaces"
    devices ||--o{ device_resource_metrics : "records metrics"
    devices ||--o{ topology_connections : "source / target"
    devices ||--o{ alerts : "raises alerts"
    device_interfaces ||--o{ interface_metric_logs : "logs throughput"

    devices {
        int id PK
        string name
        string ip_address UK
        string device_type
        string location
        string description
        boolean monitoring_enabled
        string status
        float last_latency_ms
        datetime last_checked_at
        boolean snmp_enabled
        string snmp_version
        int snmp_port
        string snmp_community
        string snmp_v3_user
        string snmp_v3_auth_key
        string snmp_v3_priv_key
        string snmp_v3_auth_proto
        string snmp_v3_priv_proto
        string sys_name
        string sys_descr
        bigint sys_uptime
        float cpu_utilization
        float memory_utilization
        datetime last_snmp_polled_at
        datetime created_at
        datetime updated_at
    }

    monitoring_logs {
        int id PK
        int device_id FK
        string status
        float latency_ms
        datetime checked_at
        string details
    }

    device_interfaces {
        int id PK
        int device_id FK
        int if_index
        string name
        string description
        string if_type
        bigint speed_bps
        string admin_status
        string oper_status
        bigint last_in_octets
        bigint last_out_octets
        datetime last_counter_time
        float in_bandwidth_bps
        float out_bandwidth_bps
        datetime updated_at
    }

    device_resource_metrics {
        int id PK
        int device_id FK
        float cpu_percent
        float memory_percent
        bigint memory_used_bytes
        bigint memory_total_bytes
        bigint uptime_seconds
        string system_name
        string system_description
        string status
        string error_message
        datetime collected_at
    }

    interface_metric_logs {
        int id PK
        int interface_id FK
        int device_id FK
        bigint in_octets
        bigint out_octets
        float in_bandwidth_bps
        float out_bandwidth_bps
        datetime collected_at
    }

    topology_connections {
        int id PK
        int source_device_id FK
        int target_device_id FK
        string local_interface
        string remote_interface
        string discovery_source
        float link_weight
        string status
        datetime last_detected_at
        datetime created_at
    }

    topology_change_logs {
        int id PK
        string change_type
        string description
        int source_device_id
        int target_device_id
        datetime detected_at
    }

    alerts {
        int id PK
        int device_id FK
        string alert_type
        string severity
        string title
        text description
        string state
        boolean is_anomaly
        float confidence
        text evidence
        float metric_value
        float threshold_value
        int recurrence_count
        string acknowledged_by
        datetime acknowledged_at
        datetime resolved_at
        datetime created_at
        datetime updated_at
    }

    users {
        int id PK
        string username UK
        string hashed_password
        string salt
        string full_name
        string email
        string role
        boolean is_active
        datetime created_at
        datetime last_login_at
    }
```

---

## 4. Phase-by-Phase Engine Specifications

### Phase 1: Device Management & Validation
- **IPv4 Address Validation:** Validated using Python's `ipaddress.IPv4Address(ip)`. Rejects invalid octets (>255), non-decimal characters, and CIDR subnet notations.
- **Uniqueness Check:** Before committing a `Device` record, `crud.get_device_by_ip(db, ip)` executes a SQL `SELECT` to verify the IP does not already exist. If found, an `HTTP 400 Bad Request` with an explanatory message is returned.
- **Device Taxonomy:** Restricted to approved types (`Router`, `Switch`, `Server`, `Computer`, `Other`) with case-insensitive normalization.

### Phase 2: Asynchronous ICMP Ping Engine
- **Command Dispatch:**
  - **Windows Host:** `ping.exe -n 1 -w 1000 <ip>`
  - **Linux Host:** `ping -c 1 -W 1 <ip>`
- **Safe Subprocess Execution:**
  ```python
  proc = await asyncio.create_subprocess_exec(
      *cmd,
      stdout=asyncio.subprocess.PIPE,
      stderr=asyncio.subprocess.PIPE
  )
  stdout, stderr = await proc.communicate()
  ```
- **Concurrency Throttling:** Guarded by `asyncio.Semaphore(15)` to prevent socket buffer exhaustion or thread thrashing during batch polling cycles.
- **Periodic Scheduler:** Implemented via a persistent `asyncio.create_task` spawned during FastAPI's `lifespan` context. Executes a polling cycle every 30 seconds across all devices where `monitoring_enabled == True`.
- **Status Distinction:**
  - `ONLINE`: Echo reply received within 1000ms. Latency extracted.
  - `UNREACHABLE`: Timed out or ICMP host/network unreachable. *Note: An unsuccessful ping does not strictly mean the device is physically dead; host firewalls (e.g. Windows Defender) often drop ICMP echo requests by default.*
  - `UNKNOWN`: Freshly registered device prior to initial probe.

### Phase 3: SNMP Telemetry & Resource Engine

#### PySNMP 7.1 Async Engine
NETRA leverages `pysnmp.hlapi.asyncio` with `UdpTransportTarget` for high-throughput, non-blocking SNMP queries over UDP port 161.

#### Supported Versions:
1. **SNMPv2c:** Community-based authentication (default `'public'`).
2. **SNMPv3 (USM):** User-based Security Model supporting:
   - Authentication: `usmHMACSHAAuthProtocol` (SHA-1) or `usmHMACMD5AuthProtocol` (MD5).
   - Privacy / Encryption: `usmAesCfb128Protocol` (AES-128) or `usmDesCbcProtocol` (DES).

#### Standard MIBs Queried:
| Metric / Table | MIB | OID Base | Description |
|---|---|---|---|
| System Uptime | RFC 1213 MIB-II | `1.3.6.1.2.1.1.3.0` | `sysUpTimeInstance` in hundredths of seconds |
| System Name | RFC 1213 MIB-II | `1.3.6.1.2.1.1.5.0` | Device hostname |
| System Description | RFC 1213 MIB-II | `1.3.6.1.2.1.1.1.0` | OS version, hardware vendor |
| Interface Table | RFC 1213 MIB-II | `1.3.6.1.2.1.2.2.1` | `ifIndex`, `ifDescr`, `ifType`, `ifSpeed`, `ifAdminStatus`, `ifOperStatus`, `ifInOctets`, `ifOutOctets` |
| 64-bit HC Counters | RFC 2863 IF-MIB | `1.3.6.1.2.1.31.1.1.1` | `ifHCInOctets`, `ifHCOutOctets` (for Gigabit+ interfaces) |
| Host Resources CPU | RFC 2790 HOST-RESOURCES | `1.3.6.1.2.1.25.3.3.1.2` | `hrProcessorLoad` across all processor cores |
| Host Resources Memory | RFC 2790 HOST-RESOURCES | `1.3.6.1.2.1.25.2.3.1` | `hrStorageTable` (`hrStorageType`, `hrStorageAllocationUnits`, `hrStorageSize`, `hrStorageUsed`) |
| Cisco CPU Load | CISCO-PROCESS-MIB | `1.3.6.1.4.1.9.9.109.1.1.1.1.5` | `cpmCPUTotal5minRev` |
| Cisco Memory Pool | CISCO-MEMORY-POOL-MIB | `1.3.6.1.4.1.9.9.48.1.1.1.5` | `ciscoMemoryPoolUsed` / `ciscoMemoryPoolFree` |
| UCD-SNMP Linux | UCD-SNMP-MIB | `1.3.6.1.4.1.2021.11.9.0` | `ssCpuRawUser` / `ssCpuRawSystem` |

#### Bandwidth Calculation & Counter Rollover Mathematics
Network interface counters in SNMP are cumulative byte counters (`ifInOctets` and `ifOutOctets`). To derive bandwidth in bits per second (bps):

$$\Delta \text{Octets} = \text{Current Octets} - \text{Previous Octets}$$

$$\Delta t = \text{Current Timestamp} - \text{Previous Timestamp} \quad (\text{seconds})$$

$$\text{Bandwidth (bps)} = \frac{\Delta \text{Octets} \times 8}{\Delta t}$$

#### Boundary Conditions & Wrap-Around Logic:
1. **32-Bit Counter Rollover:** When a 32-bit counter exceeds $2^{32} - 1$ (4,294,967,295), it rolls over to 0:
   $$\Delta \text{Octets} = (2^{32} - \text{Previous Octets}) + \text{Current Octets}$$
2. **64-Bit Counter Rollover:** For High-Capacity (`ifHC*`) 64-bit counters:
   $$\Delta \text{Octets} = (2^{64} - \text{Previous Octets}) + \text{Current Octets}$$
3. **Reboot & Counter Reset Handling:** If $\Delta \text{Octets} < 0$ and the device's system uptime indicates a restart ($\text{Uptime}_{\text{current}} < \text{Uptime}_{\text{prev}}$) or the counter was cleared administratively, the baseline is reset immediately. Bandwidth for that initial poll is logged as `0.0 bps` to prevent massive synthetic spikes.

---

### Phase 4: Network Topology & Graph Analysis

#### NetworkX Graph Engine (`backend/services/graph_service.py`)
NETRA translates the network database into a NetworkX graph $G = (V, E)$, where vertices $V$ represent registered network devices and edges $E$ represent physical or data-link connections between them.

#### Algorithms Implemented:
1. **Breadth-First Search (BFS):** Explores network hierarchy level-by-level starting from any root device (e.g. Core Gateway). Ideal for broadcast domain analysis and discovering immediate neighboring tiers.
2. **Depth-First Search (DFS):** Traverses network paths deep into edge subnets before backtracking. Used for cycle detection and discovering redundant loops.
3. **Dijkstra Shortest Path:** Computes the optimal path between any two devices. Supports unweighted routing (hop count) and weighted link routing (based on latency or link capacity metrics). If no path exists, returns a descriptive 404 message.
4. **Connected Components:** Partitions the network into independent subgraphs. Identifies isolated network segments and "islands" that have lost upstream connectivity.
5. **Centrality & Hub Analysis:** Computes Degree Centrality ($C_D(v) = \frac{\text{deg}(v)}{|V| - 1}$) and Betweenness Centrality to pinpoint core switches, bottlenecks, and single points of failure.

#### Topology Discovery Engine (`backend/services/topology_service.py`)
Connections are acquired strictly from authorized discovery sources:
- **SNMP LLDP Discovery:** Walks IEEE 802.1AB MIB (`lldpRemTable`, OID `1.0.8802.1.1.2.1.4.1.1`). Extracts remote chassis ID, port ID, and remote system name. Correlates the remote identifier against registered IP addresses and hostnames.
- **SNMP CDP Discovery:** Walks Cisco Discovery Protocol MIB (`cdpCacheTable`, OID `1.3.6.1.4.1.9.9.23.1.2.1.1`). Extracts remote device ID and remote interface names.
- **Manual Connections:** Administrative links configured via the UI or API when switches lack SNMP access or in lab testbeds.

---

### Phase 5: Advanced Analytics & Dual-Tier Fault Detection

#### Dual-Tier Detection Model
NETRA combines deterministic operational threshold rules with rolling statistical anomaly detection:

```
[ Incoming Network Metrics (Ping Latency, Packet Loss, CPU, RAM, Throughput) ]
                                    |
        +---------------------------+---------------------------+
        |                                                       |
        v                                                       v
[ Tier 1: Hard Threshold Bounds ]               [ Tier 2: Statistical Anomaly Engine ]
- Consecutive Failures >= 3                     - Sample Count N >= 5
- Latency >= 150ms (Critical)                   - Sample Mean (mu), StdDev (sigma)
- Latency >= 75ms (Warning)                     - Z = (x - mu) / sigma
- Packet Loss >= 30%                            - Flag Anomaly when |Z| >= 2.5
- CPU >= 92% (Critical), >= 80% (Warn)          - Confidence: min(0.98, 0.50 + 0.12*|Z|)
- RAM >= 95% (Critical), >= 85% (Warn)          - Evidence: "Current 145ms is 4.8 sigma above mu"
- Port Admin UP, Oper DOWN                      - Never fabricates training baselines
        |                                                       |
        +---------------------------+---------------------------+
                                    |
                                    v
                     [ Centralized Alert Manager ]
                     - Deduplicate by (Device, Type)
                     - Increment Recurrence Count
                     - Escalate Severity if Higher
                     - Lifecycle: ACTIVE -> ACK -> RESOLVED
```

#### Statistical Z-Score Formula:
$$\mu = \frac{1}{N} \sum_{i=1}^{N} x_i, \quad \sigma = \sqrt{\frac{1}{N - 1} \sum_{i=1}^{N} (x_i - \mu)^2}$$

$$Z = \frac{x_{\text{observed}} - \mu}{\sigma}$$

When $|Z| \ge 2.5$, the event is classified as a **Statistical Anomaly** with confidence:
$$\text{Confidence} = \min(0.98, 0.50 + 0.12 \times |Z|)$$

#### Telemetry Evidence String:
Anomalies always include plain-English evidence strings for NOC auditability:
`"Current 145.2ms is 4.2σ above rolling baseline (μ=14.1ms, σ=3.2ms, N=12)."`

---

### Phase 6: Security, Authentication & Reporting

#### Password Hashing & JWT Architecture
- **Algorithm:** PBKDF2-HMAC-SHA256 with 100,000 iterations and a random 16-byte cryptographic salt.
- **Token Format:** RFC 7519 JSON Web Token (JWT) signed with HMAC-SHA256 (`HS256`).
- **Token Claims:** `sub` (username), `role` (`admin` or `viewer`), `user_id`, `exp` (24 hours).
- **Masking:** Password hashes, salts, and SNMP community strings are never serialized in API responses or logs.

#### Role-Based Access Control (RBAC):
| Role | Capabilities |
|---|---|
| **`admin`** | Full CRUD on devices, execute on-demand ping/SNMP triggers, acknowledge and resolve alerts, configure topology links, create user accounts |
| **`viewer`** | Read-only access to NOC telemetry, topology canvas, graph algorithm visualization, analytics trends, and exportable reports |

#### Enterprise Reporting Engine (`backend/services/report_service.py`):
- **Report Types:** `device_inventory`, `network_availability`, `device_health`, `bandwidth_utilization`, `alert_history`, `topology_summary`.
- **Export Formats:**
  - RFC 4180 CSV file streaming via `GET /api/reports/export/csv`.
  - Print-ready HTML document optimized for PDF rendering (`@media print`) via `GET /api/reports/export/html`.

---

## 5. Comprehensive REST API Reference

### Authentication & Users (`/api/auth`)

#### `POST /api/auth/login`
- **Request Body:**
```json
{
  "username": "admin",
  "password": "admin123"
}
```
- **Response (200 OK):**
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "token_type": "bearer",
  "expires_in_minutes": 1440,
  "user": {
    "username": "admin",
    "full_name": "System Administrator",
    "email": "admin@netra.local",
    "role": "admin",
    "id": 1,
    "is_active": true,
    "created_at": "2026-11-16T18:00:00Z",
    "last_login_at": "2026-11-16T21:00:00Z"
  }
}
```

#### `GET /api/auth/me`
Returns the currently authenticated user based on the provided Bearer token.

---

### Faults & Anomaly Detection (`/api/faults`)

#### `GET /api/faults/evaluate?auto_generate_alerts=true`
Evaluates all devices against operational thresholds and statistical Z-score anomaly baselines.
- **Response (200 OK):**
```json
{
  "evaluated_at": "2026-11-16T21:05:00Z",
  "total_issues": 2,
  "anomalies_count": 1,
  "hard_faults_count": 1,
  "issues": [
    {
      "device_id": 1,
      "device_name": "Core-Router-01",
      "issue_type": "HIGH_CPU",
      "severity": "CRITICAL",
      "title": "Critical CPU Utilization on Core-Router-01 (94.5%)",
      "description": "Processor load reached 94.5%, exceeding critical threshold of 92.0%.",
      "is_anomaly": false,
      "confidence": null,
      "evidence": "Queried via Host Resources / Cisco Process MIB.",
      "metric_value": 94.5,
      "threshold_value": 92.0
    },
    {
      "device_id": 2,
      "device_name": "Dist-Switch-01",
      "issue_type": "LATENCY_ANOMALY",
      "severity": "WARNING",
      "title": "Statistical Latency Anomaly Detected on Dist-Switch-01",
      "description": "Latency 48.2ms deviates significantly from rolling baseline (Z=3.4).",
      "is_anomaly": true,
      "confidence": 0.91,
      "evidence": "Current 48.2ms is 3.4σ above rolling mean (μ=8.2ms, σ=11.8ms, N=15).",
      "metric_value": 48.2,
      "threshold_value": 31.8
    }
  ]
}
```

---

### Alert Management (`/api/alerts`)

#### `GET /api/alerts?state=ACTIVE&severity=CRITICAL`
Lists generated alerts matching the requested filters.

#### `POST /api/alerts/{alert_id}/acknowledge`
Transitions an alert to `ACKNOWLEDGED` state with operator audit logging.

#### `POST /api/alerts/{alert_id}/resolve`
Transitions an alert to `RESOLVED` state.

#### `GET /api/alerts/stats`
Returns aggregate alert statistics across states and severities.

---

### Network Analytics (`/api/analytics`)

#### `GET /api/analytics/summary`
Returns an executive summary with 24-hour historical delta comparisons.
- **Response (200 OK):**
```json
{
  "overall_availability": 98.5,
  "avg_latency_ms": 14.2,
  "total_devices": 12,
  "online_devices": 11,
  "unreachable_devices": 1,
  "unknown_devices": 0,
  "active_alerts_count": 2,
  "critical_alerts_count": 1,
  "top_latency_devices": [
    {"id": 1, "name": "Edge-Router-01", "ip": "10.0.0.1", "latency_ms": 48.2}
  ],
  "top_bandwidth_interfaces": [
    {"id": 4, "device_id": 1, "name": "Gi0/0", "in_bps": 52000000.0, "out_bps": 24000000.0, "total_bps": 76000000.0}
  ],
  "historical_comparison_24h": {
    "current_availability_percent": 98.5,
    "previous_availability_percent": 97.8,
    "availability_delta_percent": 0.7
  }
}
```

#### `GET /api/analytics/availability?hours=24`
Returns hourly availability percentages.

#### `GET /api/analytics/latency?hours=24`
Returns hourly min, avg, and max round-trip latency data.

---

### Reports & Data Exports (`/api/reports`)

#### `GET /api/reports/view?report_type=device_inventory`
Returns structured report records from the database.

#### `GET /api/reports/export/csv?report_type=device_inventory`
Directly streams downloadable CSV file.

#### `GET /api/reports/export/html?report_type=device_inventory`
Renders a print-ready HTML page formatted for `@media print` PDF saving.

---

## 6. Installation & Execution Guide

### Prerequisites
- **Python:** 3.9+ (64-bit)
- **Node.js:** v18.0.0+ with npm
- **Supported Operating Systems:** Windows 10/11, Windows Server, Linux (Ubuntu/Debian/RHEL), macOS

### Automated Launchers (Windows)
1. **Start Backend Server:** Run [start-backend.bat](file:///c:/Users/lenovo/Documents/Netra/start-backend.bat) (Starts FastAPI on `http://127.0.0.1:8000`).
2. **Start Frontend Dev Server:** Run [start-frontend.bat](file:///c:/Users/lenovo/Documents/Netra/start-frontend.bat) (Opens React on `http://localhost:5173`).
3. **Execute Automated Pytest Suite:** Run [run-tests.bat](file:///c:/Users/lenovo/Documents/Netra/run-tests.bat).

### Docker Deployment
```bash
docker compose up -d --build
```
Access the application at `http://localhost:8000`.

---

## 7. Automated Testing Methodology

NETRA maintains a comprehensive automated Pytest test suite covering 100% of the platform's core functional paths:

| Test Module | Phase Coverage | Test Count | Description |
|---|---|---|---|
| `test_devices.py` | Phase 1 | 9 Passed | Device CRUD, IPv4 validation, duplicate IP rejection, statistics |
| `test_monitoring.py` | Phase 2 | 6 Passed | Mocked ICMP subprocess ping, latency parsing, batch sweeps, history logs |
| `test_snmp.py` | Phase 3 | 7 Passed | Bandwidth delta math, 32-bit counter rollover, reboot resets, mock SNMP polls |
| `test_topology.py` | Phase 4 | 3 Passed | Topology CRUD, NetworkX BFS/DFS/Shortest Path/Hubs, LLDP auto-discovery |
| `test_faults_and_alerts.py` | Phase 5 | 4 Passed | Z-score anomaly math, operational thresholds, alert duplicate suppression, state transitions |
| `test_analytics_and_reports.py` | Phase 5 & 6 | 2 Passed | Availability/latency trend aggregation, packet loss stats, CSV streaming, HTML export |
| `test_auth_and_security.py` | Phase 6 | 3 Passed | PBKDF2 hashing, salt generation, JWT token issuance, RBAC permissions |
| `test_full_system_integration.py` | Phases 1–6 | 1 Passed | End-to-end full system lifecycle test integrating all six phases |
| **Total** | **All 6 Phases** | **35 Passed** | **Zero failures (100% pass rate)** |

---

## 8. Common Troubleshooting & FAQ

| Problem / Error | Root Cause | Resolution |
|---|---|---|
| `400 Bad Request: Duplicate IP` | The IP address is already registered to another device. | Provide a unique IPv4 address or update the existing device record. |
| `401 Unauthorized` | Invalid username/password or missing Bearer token. | Sign in via `/api/auth/login` and include `Authorization: Bearer <token>` in request headers. |
| `403 Forbidden` | Current user possesses the `viewer` role and attempted an administrative action. | Sign in as an administrator (`admin / admin123`). |
| Device status `UNREACHABLE` on local host | Host firewall drops incoming ICMP echo requests. | Standard behavior on Windows Defender Firewall. Enable ICMP echo rules or test with a public IP like `8.8.8.8`. |
| CPU/RAM shows `"Unsupported"` badge | Device does not implement Host Resources or Cisco MIBs. | Expected behavior adhering strictly to NETRA's "No Fabricated Telemetry" policy. Only truthful MIB data is displayed. |
| `npm.ps1 cannot be loaded` | PowerShell execution policy restricts running `.ps1` scripts. | Use `npm.cmd` or launch through `cmd /c "npm run dev"`. |
| Port 8000 in use | Another service is using port 8000. | Start Uvicorn on another port with `--port 8080` and adjust `API_BASE` in `frontend/src/api.js`. |
