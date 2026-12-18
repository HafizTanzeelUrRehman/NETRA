# NETRA Project Viva Guide

## A beginner-friendly guide to the features, design, code, and use of NETRA

This guide explains the current NETRA source code in simple English. It is written to help a student explain the project in a demonstration or viva. It covers what NETRA does, how a user works with it, how the main parts were built, which tools and algorithms are used, where the code lives, and what the project does not do.

> **Short project introduction for a viva**
>
> NETRA is a desktop and web application for monitoring and planning a computer network. A user can keep a list of network devices, check whether they answer ping, read supported SNMP information, draw a network topology, review alerts and trends, and plan IP addresses. The dashboard is built with React. The API and monitoring services use FastAPI and Python. NETRA saves its records in SQLite. The Windows desktop version uses Electron and includes its own local backend. NETRA shows real measurements when a device supports them. It does not invent CPU, memory, or network values.

## Contents

1. [Project at a glance](#1-project-at-a-glance)
2. [Main technologies](#2-main-technologies)
3. [How the application is arranged](#3-how-the-application-is-arranged)
4. [How a request moves through NETRA](#4-how-a-request-moves-through-netra)
5. [Database and saved information](#5-database-and-saved-information)
6. [How to install and start NETRA](#6-how-to-install-and-start-netra)
7. [How to use each feature](#7-how-to-use-each-feature)
8. [Important algorithms in simple words](#8-important-algorithms-in-simple-words)
9. [Security and safe use](#9-security-and-safe-use)
10. [Project limits and honest answers](#10-project-limits-and-honest-answers)
11. [Code location map](#11-code-location-map)
12. [Common problems and their meaning](#12-common-problems-and-their-meaning)
13. [Viva questions and answers](#13-viva-questions-and-answers)

## 1. Project at a glance

NETRA means **Network Topology and Resource Analyzer**. It helps a network administrator answer practical questions:

- Which devices are in my inventory?
- Which devices answered the last reachability check?
- What is the response time of a device?
- Which interfaces and resources does a device report through SNMP?
- How are the known devices connected in the saved topology?
- Which alerts need attention?
- How has availability, latency, bandwidth, or resource use changed over time?
- Which IP addresses are planned or reserved?
- What route and TCP services can this computer reach on a selected target?

NETRA has two central rules:

1. **A ping reply does not prove a cable or switch link.** NETRA does not create topology links just because two devices answer ping. A link must come from LLDP/CDP discovery, a manual link, a saved project, or an imported lab file.
2. **A missing measurement stays missing.** If a device does not report CPU or memory data, NETRA leaves that value unsupported or empty. It does not display a made-up zero.

NETRA can be used in two ways:

- **Windows desktop app:** Electron opens the React dashboard and starts a packaged FastAPI backend on the same computer.
- **Web development setup:** Vite serves the React dashboard and a separately started FastAPI backend provides the API.

## 2. Main technologies

| Technology | Where it is used | Simple purpose |
|---|---|---|
| React | `frontend/src` | Builds the pages, forms, tables, charts, and interactive topology canvas. |
| JavaScript and JSX | `frontend/src` | Defines page behavior and the UI components. |
| Vite | `frontend` | Runs the frontend during development and creates production files. |
| Electron | `desktop` | Opens NETRA as a Windows desktop application. |
| FastAPI | `backend` | Provides HTTP API routes for the frontend. |
| Python | `backend` | Runs the API, monitoring, SNMP, data analysis, and file processing. |
| SQLAlchemy | `backend/models.py`, `backend/crud.py` | Maps Python records to database tables and helps read or write them. |
| SQLite | `backend/database.py` | Stores the local NETRA data in one database file. |
| NetworkX | `backend/services/graph_service.py` | Represents saved devices and links as a graph and runs graph algorithms. |
| PySNMP | `backend/services/snmp.py` | Reads supported device information through SNMP. |
| PyInstaller | `desktop/build-backend.bat` | Packages the Python backend so the desktop user does not need Python. |
| electron-builder and NSIS | root `package.json` | Packages the desktop app and creates the Windows installer. |
| Lucide React | `frontend/src/components` | Supplies the icons used by the dashboard. |

## 3. How the application is arranged

The source is split into a frontend, backend, and desktop wrapper.

```text
NETRA/
├── backend/
│   ├── main.py                 FastAPI application and startup
│   ├── database.py             SQLite engine and table setup
│   ├── models.py               Database table definitions
│   ├── schemas.py              API input and output shapes
│   ├── feature_schemas.py      Schemas for projects, IPAM, and other features
│   ├── crud.py                 Common database operations
│   ├── routers/                HTTP API endpoints by feature
│   └── services/               Monitoring and business logic
├── frontend/
│   ├── src/App.jsx             Main dashboard, navigation, and canvas coordination
│   ├── src/api.js              Frontend API client
│   ├── src/index.css           Main design system and shared layout rules
│   └── src/components/         Individual NETRA pages and UI components
├── desktop/
│   ├── main.cjs                Starts the desktop app and local backend
│   ├── preload.cjs             Exposes the local API address safely to React
│   └── build-backend.bat        Packages the Python backend
├── README.md                  Quick setup and feature summary
├── DOCUMENTATION.md           Existing technical documentation
└── VIVA_GUIDE.md              This beginner-friendly explanation and viva aid
```

### 3.1 The frontend

The main React entry point is `frontend/src/main.jsx`. It mounts the React app into the page and enables the error boundary. `frontend/src/App.jsx` owns the main dashboard shell, navigation, current project, current canvas, device data, and a number of device actions.

Most feature screens are separate components under `frontend/src/components`. For example, `DiscoveryView.jsx` shows subnet scanning and topology discovery, while `DiagnosticsView.jsx` shows DNS, TCP, and route checks. Shared requests are placed in `frontend/src/api.js` so that screens do not each build their own API connection logic.

The frontend uses `window.netraDesktop.apiBaseUrl` when it runs inside Electron. In the web development setup it uses the `/api` address that Vite proxies to the backend. The client sends a saved bearer token when one is available.

### 3.2 The backend

`backend/main.py` creates the FastAPI application. It loads the project environment settings, imports the route modules, and registers them with the app. The same file starts the database, telemetry receivers, and background scheduler when the API starts.

Each file in `backend/routers` exposes API routes for one feature. The routes validate requests, call service code when needed, and return JSON or downloadable files. The services contain longer work such as pinging, reading SNMP values, processing network data, and building report rows.

### 3.3 The Windows desktop wrapper

`desktop/main.cjs` finds an unused local port, starts `resources/backend/netra-backend.exe`, and waits for `/api/health` before it opens the dashboard. It gives the backend a per-user data folder through `NETRA_DATA_DIR`. The backend binds to `127.0.0.1`, so the desktop API is meant to be local to that computer.

The dashboard files are packed in Electron's application archive. `app.getAppPath()` gives Electron the correct application path in both a normal installation and an `app.asar` package. The preload script passes the API address to React without enabling Node.js access inside the page.

## 4. How a request moves through NETRA

Most page actions follow this path:

```mermaid
flowchart LR
    U[User action] --> R[React page]
    R --> A[frontend/src/api.js]
    A --> F[FastAPI route]
    F --> S[Service or CRUD function]
    S --> D[(SQLite through SQLAlchemy)]
    D --> S --> F --> A --> R
```

For a monitoring measurement, a service may also contact a network device before it writes the result to SQLite. For example, the ping service runs the operating system's `ping` command without using a shell command string. The scheduler stores the result and the analytics pages later read the saved history.

The desktop startup flow is:

1. Electron starts.
2. Electron chooses an unused port on the local computer.
3. Electron starts the packaged backend and passes its data folder and port.
4. FastAPI creates missing database tables and starts its background services.
5. Electron checks the health route until the backend is ready.
6. Electron opens the React dashboard and shares the API URL through the preload bridge.

## 5. Database and saved information

The current database engine is SQLite. `backend/database.py` uses `NETRA_DATA_DIR` when it is set. Without that setting, it puts `netra.db` beside the backend database module. The installed desktop app sets a per-user data folder so that updates do not need to write into the program installation directory.

`backend/models.py` describes the saved records. The main model groups are:

| Model | What it stores |
|---|---|
| `Device` | Name, IP address, type, location, monitoring options, SNMP options, and latest cached values. |
| `MonitoringLog` | One reachability result and time for a device. |
| `DeviceInterface` | An interface learned through SNMP, including its counters and current rates. |
| `DeviceResourceMetric` | Historical CPU, memory, uptime, name, and description measurements. |
| `InterfaceMetricLog` | Saved interface counters and calculated traffic rate. |
| `TopologyConnection` | A known link between two inventory devices. |
| `TopologyChangeLog` | A record of a topology change or discovered neighbor change. |
| `Alert` | A fault, anomaly, severity, evidence, state, and acknowledgement information. |
| `AlertDelivery` | The state and retry count for an email or webhook notification. |
| `NetworkProject` and `NetworkProjectSnapshot` | Named workspaces and saved versions of their canvas. |
| `IpSubnet`, `IpAddressLease`, `Vlan`, and `SwitchPortConfig` | IP plans, reservations, VLAN records, and intended port settings. |
| `TelemetryEvent` and `FlowRecord` | Received syslog/SNMP trap events and NetFlow v5 records. |
| `DeviceConfigSnapshot` | Versioned configuration text, a SHA-256 hash, and last-known-good marker. |
| `DeviceSshBackup` | SSH backup schedule and encrypted login information for a device. |
| `User` | Login name, password hash and salt, role, and account state. |

Device history rows are related to their device. When a device is removed, related monitoring, SNMP, and link rows can be removed through the configured database relationships. Project snapshots save the canvas state so a user can return to an earlier version.

`init_db()` creates missing tables and performs a few small SQLite column migrations for older installations. The app keeps existing database rows while it adds supported columns. It does not switch an existing installation to another database engine.

## 6. How to install and start NETRA

### 6.1 Use the Windows installer

Run `release/NETRA-Setup-1.0.0.exe` and finish the setup wizard. The installer includes the frontend and the packaged Python backend. A normal user does not need to install Node.js or Python just to use the installed desktop app.

### 6.2 Run NETRA during development

From the project root, install the root JavaScript dependencies once. Then use:

```powershell
npm install
npm run desktop:dev
```

The development command starts Vite and Electron. Electron uses the development dashboard URL while the local Python backend runs from the source project.

### 6.3 Run the web frontend and backend separately

Create a Python environment, install the requirements, then use the project scripts:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\start-backend.bat
```

In a second terminal, start the frontend:

```powershell
.\start-frontend.bat
```

The frontend development page is normally available at `http://localhost:5173`. The backend API is normally available at `http://127.0.0.1:8000`. The API's interactive documentation is at `/docs` while the backend is running.

### 6.4 Build the Windows installer from source

The project uses Node.js and Python packaging tools. The standard command is:

```powershell
npm run build:desktop
```

This runs the frontend production build, packages the Python backend with PyInstaller, and asks electron-builder to create the NSIS installer. The output is `release/NETRA-Setup-1.0.0.exe`.

## 7. How to use each feature

### 7.1 Sign in and user roles

The first database setup creates an `admin` user and a `viewer` user if the database has no users yet. The example initial passwords are `admin123` and `viewer123`. Environment values `NETRA_ADMIN_PASSWORD` and `NETRA_VIEWER_PASSWORD` can set the initial passwords before the first database is created. These seed values do not reset passwords in an existing database.

An administrator can manage users and run admin-only operations. A viewer can inspect the allowed dashboard data but cannot use the admin-only subnet discovery or the new network diagnostics actions. The exact role checks are performed by backend dependencies such as `require_admin`, not only by hiding a button in React.

### 7.2 Overview

Open **Overview** to see the current canvas summary, device counts, reachability, active alerts, and other health information. Select **Refresh Telemetry** to request an updated view. The overview screen is implemented in `frontend/src/components/OverviewView.jsx` and receives data from `App.jsx`.

### 7.3 Projects and saved versions

Open **Projects** to make a named workspace. A project can hold devices and a canvas. Save a snapshot when you want a named point to return to. The project and snapshot endpoints are in `backend/routers/projects.py`; the database records are in `backend/models.py`.

Project selection also scopes parts of the device inventory, discovery, and topology. GNS3 imports can be linked to a NETRA project, but NETRA reads the GNS3 topology and does not start or change the remote lab.

### 7.4 Devices and inventory

Open **Devices** to add, edit, search, filter, and remove network devices. Every device needs a valid IPv4 address and a device type. NETRA rejects duplicate IP addresses. A device can have monitoring enabled or disabled and can have SNMP settings.

The device API is in `backend/routers/devices.py`. Input and output checks are in `backend/schemas.py`. The database model is `Device` in `backend/models.py`.

### 7.5 Topology canvas

Open **Topology** to work with a visual network map. Add devices, move them on the canvas, connect device ports with a cable type, and review graph analysis. NETRA saves the device and link records; the canvas is not proof of physical cable state unless a link source or real device data supports it.

Use the canvas tools for breadth-first search (BFS), depth-first search (DFS), and shortest path. The frontend can calculate a canvas result locally, while the API also has graph analysis routes. Manual connection creation is in `backend/routers/topology.py` and graph algorithms are in `backend/services/graph_service.py`.

### 7.6 Network discovery

Open **Discovery** to scan one private IPv4 subnet after you type a CIDR such as `192.168.1.0/24`. Discovery is limited to private IPv4 ranges and up to 1,022 usable host addresses. A reachable host is shown as a candidate. NETRA does not add it to the inventory unless the administrator selects it and presses the add button.

The same page has LLDP/CDP topology discovery. It queries the devices in the active NETRA project that have SNMP enabled. It uses reported neighbor names and ports to match known inventory devices. It does not make a link from a ping response.

The subnet endpoint is in `backend/routers/discovery.py`. The LLDP/CDP matching service is in `backend/services/topology_service.py`.

### 7.7 Monitoring and device status

NETRA runs a background ICMP check for monitored devices. The default interval is 30 seconds and the default ping timeout is 1 second. A ping result can be `ONLINE` or `UNREACHABLE`; a device with no result can remain `UNKNOWN`. A user can also request an immediate check or inspect a device's monitoring history.

The process is started by `backend/services/scheduler.py`. The operating-system ping command and response parser are in `backend/services/ping.py`. The route and history endpoints are in `backend/routers/monitoring.py`.

Ping may fail even when a device works because some devices or firewalls block ICMP. A failed ping alone does not prove a physical cable is disconnected.

### 7.8 SNMP and resource monitoring

Open device information or analytics views to inspect SNMP data. NETRA can request standard system data and interface information from devices that support the needed MIB objects. It supports SNMP v2c and v3. Per-device settings include the SNMP port and credentials.

SNMP can return system name, description, uptime, interfaces, interface status, CPU, memory, and interface counters where the device supports them. Device support differs by vendor and firmware. A missing value is shown as unsupported or unavailable. It is not replaced with a fake value.

The polling engine is in `backend/services/snmp.py`. The API routes are in `backend/routers/snmp.py`. `backend/crud.py` saves device history and interface updates.

### 7.9 Bandwidth and analytics

Open **Analytics** to review trends such as availability, latency, packet loss, bandwidth, and resource values from saved history. A chart can only show records that NETRA has collected. It cannot show older data from before monitoring was enabled unless that data was imported into the database.

SNMP reports byte counters. NETRA compares two counter readings, handles supported 32-bit or 64-bit counter wrap-around, and divides the bit difference by elapsed time. The rate is stored in bits per second and shown in a readable unit such as Kbps, Mbps, or Gbps. The calculation is in `backend/services/bandwidth.py`.

Trend queries are in `backend/services/analytics_service.py`; their routes are in `backend/routers/analytics.py`.

### 7.10 Faults, anomalies, and alerts

NETRA checks for operational problems such as repeated failed pings, high response time, packet loss, high CPU or memory use, interface problems, and unusual changes against a recent history. The threshold defaults are in `backend/services/fault_service.py`. The `.env.example` file lists supported threshold settings.

For a statistical anomaly, NETRA compares a value with a history of earlier values by using a Z-score. It needs at least five saved samples before it builds a statistical baseline. The default anomaly threshold is 2.5. This method is a warning aid; it does not prove the cause of a problem.

Alerts have states such as active, acknowledged, and resolved. Repeated matching alerts can be grouped and their recurrence count can rise. A user can temporarily silence an alert. Alert actions and threshold evaluation use `backend/routers/alerts.py`, `backend/routers/faults.py`, `backend/services/fault_service.py`, and `backend/crud.py`.

### 7.11 AI Analysis page

The page is called **AI Security & Health Intelligence**, but the current implementation is a local rule-based summary. It calculates values such as device counts, recorded availability, mean latency, alert count, a simple risk label, and suggested next steps from data already loaded in the dashboard.

It does not call an external AI model or send network data to an AI service. The calculations are in `frontend/src/components/AIAnalysisView.jsx`. In a viva, describe it as a local evidence summary or rule-based analysis page, not as a trained machine-learning model.

### 7.12 IP Intelligence and event logs

**IP Intelligence** shows an investigation view for the selected devices and their available status, topology, and telemetry context. **Event Logs** presents recorded events in a searchable view. These screens use the saved device and telemetry data; they do not replace a dedicated SIEM or packet-capture system.

The pages are `IPIntelligenceView.jsx` and `EventLogsView.jsx`. Event and telemetry data are read through the telemetry and monitoring API routes.

### 7.13 IP planning and VLAN records

Open **IPAM & VLANs** to plan subnets, reserve addresses, record VLANs, and write intended switch-port settings. NETRA checks saved IP reservations against its device inventory.

These are planning records. NETRA does not run a DHCP server, does not issue leases to computers, and does not push VLAN commands to a switch. The routes are in `backend/routers/ipam.py`; the data shapes are in `backend/feature_schemas.py`; the tables are in `backend/models.py`.

### 7.14 Telemetry listeners and flow records

The **Telemetry** page shows listener status, received events, and flow summaries. Optional UDP listeners can receive syslog, SNMP v1/v2c traps, and NetFlow v5. They are disabled by default. The `.env.example` file lists enable flags, bind addresses, and ports.

To receive data, an administrator must enable a listener, restart the backend, allow the UDP port through the host firewall, and configure network devices or exporters to send data to the NETRA computer. NETRA currently supports NetFlow v5, not every NetFlow or IPFIX version. The parsers and UDP listeners are in `backend/services/telemetry.py`.

### 7.15 Configuration snapshots and SSH backups

Open **Config Backups** to paste or upload a text configuration capture, compare versions, calculate a SHA-256 hash, mark a last-known-good version, or download a restore candidate. A scheduled read-only SSH backup can be configured for a supported Cisco IOS device.

NETRA stores and compares text. A restore candidate is a file for a network administrator to review and apply manually. NETRA does not push the configuration back to a router or switch. SSH reads and scheduling are in `backend/services/ssh_config_backup.py`; snapshot routes are in `backend/routers/config_backups.py`.

### 7.16 Network Diagnostics

Open **Diagnostics** and enter a hostname or IP address. The page has three on-demand checks:

1. **DNS lookup:** A name returns IPv4/IPv6 addresses. An IP address triggers a reverse DNS (PTR) lookup.
2. **TCP port check:** NETRA tries one TCP connection to the chosen port, for example port 443. It reports whether a connection succeeded and how long the attempt took.
3. **Route trace:** NETRA asks the local operating system to trace up to 12 hops toward the target. Windows uses `tracert`; other supported systems use `traceroute` if it is installed.

These checks run from the NETRA computer, not from the target device. They do not save a measurement as ongoing device history and do not change router settings. The interface and API are in `frontend/src/components/DiagnosticsView.jsx`, `frontend/src/api.js`, and `backend/routers/diagnostics.py`. The API validates a host, limits each TCP attempt to 3 seconds, limits DNS lookup time, and limits route tracing to 18 seconds. The route requires an administrator.

### 7.17 GNS3 and Packet Tracer

The GNS3 integration reads the controller's project, nodes, and links so a topology can be imported into NETRA. It is read-only with respect to GNS3. Connection code is in `backend/services/gns3.py` and routes are in `backend/routers/integrations.py`.

NETRA can import or export supported Cisco Packet Tracer `.pkt` topology data. The parser and writer are in `backend/services/pkt_service.py`; `backend/services/pkt_worker.py` provides a worker process for the Packet Tracer library operations. An imported `.pkt` file does not provide live Packet Tracer simulation state. NETRA can only check real reachability from the computer running NETRA.

### 7.18 Reports

Open **Reports** to select a report type and a date range. The backend creates report rows from saved devices, links, monitoring logs, interfaces, and alerts. It can provide CSV and HTML output. The browser can print the HTML report or save it as PDF through the browser print dialog.

The API routes are in `backend/routers/reports.py`; report row building and formatting are in `backend/services/report_service.py`.

## 8. Important algorithms in simple words

### 8.1 Device reachability

The ping service starts one operating-system ping request with a time limit. It reads the command output and looks for a response time. A good reply is saved as `ONLINE`. A timeout or error is saved as `UNREACHABLE`. The scheduler repeats this for devices where monitoring is enabled.

### 8.2 Network graph

The graph service creates a graph with one node for every registered device and one edge for every saved topology connection. A graph is a useful way to represent a network because a device is a node and a link is an edge.

- **BFS** explores nearby nodes first, layer by layer.
- **DFS** follows one branch as far as it can, then returns to another branch.
- **Shortest path** finds a path with the fewest links by default. When weights are enabled, NetworkX uses the configured link weights as costs.
- **Connected components** finds separate groups of devices that do not connect to each other in the saved graph.
- **Degree** counts a device's links. Degree centrality and betweenness centrality help identify possible hubs or bridges.

These calculations describe the saved graph. The result is only as complete as the links entered or discovered.

### 8.3 Bandwidth calculation

If a device reports `C1` bytes at time `T1` and `C2` bytes at time `T2`, the approximate rate is:

```text
bits per second = ((C2 - C1) * 8) / (T2 - T1)
```

The service accounts for a supported counter wrap. If a counter appears to reset or if there is no valid earlier reading, it avoids reporting a false rate.

### 8.4 Z-score anomaly check

NETRA calculates a mean and standard deviation from recent saved values. It checks how far the newest value is from that mean. A large absolute Z-score can be marked as an anomaly. NETRA waits for enough historical samples and includes evidence in the finding so an administrator can review it.

### 8.5 Secret encryption

`backend/services/secret_crypto.py` uses Fernet encryption for selected stored integration secrets, such as alert delivery secrets and SSH backup passwords. A stable `NETRA_CREDENTIAL_ENCRYPTION_KEY` must be kept private. If that key is changed or lost, saved encrypted values may no longer be readable.

## 9. Security and safe use

- Keep the project `.env` file private. Do not commit passwords, webhook tokens, SNMP secrets, or encryption keys.
- The sample administrator and viewer passwords are for a fresh local database only. Change them for a real deployment.
- Set a long, random `NETRA_JWT_SECRET` for a real deployment. The sample value is only a starting example.
- Set `NETRA_AUTH_STRICT=true` where every API request must have a valid login. In relaxed mode, backend authentication can provide a local fallback administrator for compatibility.
- Keep `NETRA_CREDENTIAL_ENCRYPTION_KEY` stable and backed up. If it is replaced, encrypted saved secrets can become unreadable.
- The alert and SSH settings code encrypts selected credentials. Device SNMP fields and pasted configuration snapshots are separate database fields. Protect the database file and the computer account that can read it.
- Remote UDP telemetry listeners are disabled by default. Open only the ports that the administrator plans to use.
- Network discovery and diagnostics actively send network requests. Use them only for networks and hosts the administrator is allowed to manage.
- NETRA reads or records network information. It does not configure the router or switch, does not run DHCP, and does not push a saved configuration.

## 10. Project limits and honest answers

These limits are useful to state clearly in a viva:

1. A ping can be blocked by a firewall, so `UNREACHABLE` does not always mean the device is powered off.
2. SNMP values depend on the device, firmware, MIB support, and correct credentials.
3. CPU and memory data are not available on every device.
4. The graph is based on known links. NETRA does not infer a cable from ping.
5. Subnet discovery checks private IPv4 addresses and does not automatically add hosts.
6. The telemetry listeners are optional and must be enabled and configured before they receive data.
7. The IPAM screens are plans. They do not perform DHCP or change switch VLANs.
8. GNS3 integration reads and imports topology. It does not control the lab.
9. The AI Analysis screen is local rule-based arithmetic and text. It does not use an external AI model.
10. Packet Tracer file data does not contain all live simulation state.
11. The local application uses SQLite. The sample `DATABASE_URL` setting was removed because the current backend does not use a configurable SQLAlchemy URL.
12. NETRA is a monitoring and planning tool. It is not a full network configuration controller or a replacement for every enterprise NMS/SIEM product.

## 11. Code location map

| Work area | Main files |
|---|---|
| React startup | `frontend/src/main.jsx` |
| Dashboard navigation and main canvas | `frontend/src/App.jsx` |
| API client and bearer token | `frontend/src/api.js` |
| Visual design | `frontend/src/index.css`, `frontend/src/App.css` |
| Device inventory | `frontend/src/components` device section in `App.jsx`; `backend/routers/devices.py`; `backend/crud.py` |
| Background ping | `backend/services/ping.py`; `backend/services/scheduler.py`; `backend/routers/monitoring.py` |
| SNMP | `backend/services/snmp.py`; `backend/routers/snmp.py` |
| Topology graph | `backend/services/graph_service.py`; `backend/services/topology_service.py`; `backend/routers/topology.py`; `frontend/src/components/TopologyCanvas.jsx` |
| Discovery | `frontend/src/components/DiscoveryView.jsx`; `backend/routers/discovery.py` |
| Diagnostics | `frontend/src/components/DiagnosticsView.jsx`; `backend/routers/diagnostics.py` |
| Alerts and fault analysis | `backend/services/fault_service.py`; `backend/routers/faults.py`; `backend/routers/alerts.py`; `frontend/src/components/AlertsView.jsx` |
| Analytics | `backend/services/analytics_service.py`; `backend/routers/analytics.py`; `frontend/src/components/AnalyticsView.jsx` |
| Users and authentication | `backend/services/auth_service.py`; `backend/routers/auth.py`; `frontend/src/components/AuthModal.jsx` |
| Database | `backend/database.py`; `backend/models.py`; `backend/schemas.py`; `backend/feature_schemas.py`; `backend/crud.py` |
| Projects and snapshots | `backend/routers/projects.py`; `backend/models.py`; `frontend/src/components/ProjectsView.jsx` |
| IPAM and VLAN planning | `backend/routers/ipam.py`; `backend/feature_schemas.py`; `frontend/src/components/IPAMView.jsx` |
| UDP telemetry | `backend/services/telemetry.py`; `backend/routers/telemetry.py`; `frontend/src/components/TelemetryView.jsx` |
| Configuration snapshots and SSH backup | `backend/services/ssh_config_backup.py`; `backend/routers/config_backups.py`; `frontend/src/components/ConfigBackupsView.jsx` |
| Reports | `backend/services/report_service.py`; `backend/routers/reports.py`; `frontend/src/components/ReportsView.jsx` |
| GNS3 integration | `backend/services/gns3.py`; `backend/routers/integrations.py`; `frontend/src/components/ProjectsView.jsx` |
| Packet Tracer files | `backend/services/pkt_service.py`; `backend/services/pkt_worker.py`; `backend/routers/topology.py` |
| Windows desktop startup | `desktop/main.cjs`; `desktop/preload.cjs`; `package.json` |
| Environment settings | `.env.example`; `backend/env_config.py` |

The API route groups can be seen in `backend/routers`. FastAPI also provides an interactive API document at `/docs` while the service is running.

## 12. Common problems and their meaning

| Problem | What to check |
|---|---|
| Desktop app says the backend could not start | Check the NETRA `backend.log` file under the app's user data folder. Confirm the packaged backend exists and is not blocked by endpoint protection. |
| A device is `UNREACHABLE` | Check its IP address, power, route, firewall, and whether ICMP is allowed. Try the Diagnostics TCP port check if the device offers a known service. |
| SNMP information is empty | Check that SNMP is enabled on the device, the version and credentials match, UDP 161 is reachable, and the device supports the requested MIB. |
| No topology links appear after discovery | Confirm the project has saved devices, SNMP is enabled, credentials work, and LLDP or CDP is enabled on the network devices. |
| Subnet discovery rejects the range | Use a strict private IPv4 network such as `192.168.1.0/24`. The scan is limited to 1,022 usable hosts. |
| Route trace says the utility is unavailable | On the target computer, install or enable the operating system's `tracert`/`traceroute` tool. Firewalls may also hide hops. |
| Alerts or trends look empty | NETRA needs saved monitoring or telemetry history. New installation data starts empty and fills over time. |
| A saved encrypted credential cannot be read | Confirm the same `NETRA_CREDENTIAL_ENCRYPTION_KEY` is being used as when the credential was saved. |
| New telemetry packets do not arrive | Enable the matching listener, restart NETRA, check bind address and UDP port, open the host firewall, and check the exporter destination. |

## 13. Viva questions and answers

### Basic project questions

**1. What is NETRA?**  
NETRA is a network monitoring and planning application. It keeps device, topology, alert, telemetry, and IP planning information in one dashboard.

**2. What does the name NETRA mean?**  
It means Network Topology and Resource Analyzer.

**3. What problem does NETRA solve?**  
It gives an administrator one place to see devices, reachability, supported resource data, links, trends, alerts, and IP plans.

**4. Who can use NETRA?**  
Network administrators and operations viewers can use it. Administrators manage data and run restricted tools. Viewers inspect information allowed by their role.

**5. Is NETRA a desktop app or a website?**  
It can run as a Windows desktop app with Electron, or as a React website connected to a separately started FastAPI server.

**6. What are the main parts of the system?**  
The main parts are the React frontend, the FastAPI backend, the SQLite database, the monitoring services, and the Electron desktop wrapper.

**7. Why is NETRA useful to a network administrator?**  
It collects common network health information and places it beside the saved device list and topology.

**8. What is the most important truthfulness rule in NETRA?**  
NETRA does not invent measurements. If a device does not report a metric, the value stays unavailable.

### Frontend and backend questions

**9. What is React used for?**  
React creates the dashboard pages and updates them when data changes.

**10. What is Vite used for?**  
Vite runs the frontend during development and builds the optimized production frontend.

**11. What is FastAPI used for?**  
FastAPI exposes the backend operations as HTTP API routes and validates request data.

**12. What is an API?**  
An API is a defined way for one program to ask another program for data or work. NETRA's React frontend uses its API to talk to Python.

**13. What is `frontend/src/api.js` for?**  
It centralizes HTTP requests, adds the saved bearer token, and gives page components named functions such as `getDevices` or `checkTcpPort`.

**14. What is a router in FastAPI?**  
A router groups related API endpoints. For example, `backend/routers/devices.py` contains device routes.

**15. What is a service module?**  
A service contains the longer operation or business rule behind a route, such as pinging a device or calculating bandwidth.

**16. What is CRUD?**  
CRUD means create, read, update, and delete. `backend/crud.py` contains shared database operations for important records.

**17. Why are schemas used?**  
Schemas check the shape and values of API input and output. They help reject invalid data before it reaches the database.

**18. What does the Electron main process do?**  
It starts the local backend, waits for it to become healthy, creates the application window, and controls safe desktop settings.

**19. What does the preload file do?**  
It gives the page a small, controlled bridge to the local API address without giving the page full Node.js access.

**20. Why does the desktop backend use a free local port?**  
It reduces the chance that NETRA will fail because another application already uses a fixed port.

### Database questions

**21. Which database does the current version use?**  
The current backend uses SQLite.

**22. Where are database tables defined?**  
They are defined as SQLAlchemy models in `backend/models.py`.

**23. What is a database model?**  
A model is a Python description of a saved record and its database table fields.

**24. What is the `Device` model for?**  
It stores a device's name, IP address, type, location, monitoring settings, SNMP settings, and cached values.

**25. What is a `MonitoringLog`?**  
It is one saved reachability result, including its time and response details.

**26. Why does NETRA save history instead of only showing the latest status?**  
History allows NETRA to make trend charts, calculate packet loss, and review how status changed over time.

**27. What does `NETRA_DATA_DIR` do?**  
It selects the writable directory where NETRA stores its SQLite database. The desktop launcher sets it for the installed app.

**28. Does the current app use the `DATABASE_URL` example setting?**  
No. The backend currently builds a SQLite path from `NETRA_DATA_DIR`. The unused `DATABASE_URL` line was removed from the sample settings.

**29. Does deleting a device affect related history?**  
The database relationships are configured to remove certain child records, such as that device's monitoring rows and links, with the device.

**30. What is a database migration?**  
A migration changes the database structure while keeping its existing saved data where possible. NETRA has small SQLite checks for columns introduced in later versions.

### Monitoring and SNMP questions

**31. How does ping monitoring work?**  
NETRA starts the operating system's ping command with a timeout, reads the response, and saves the status and latency.

**32. How often does automatic monitoring run by default?**  
Every 30 seconds by default. The interval can be set with `NETRA_PING_INTERVAL_SECONDS`.

**33. What is asynchronous programming used for here?**  
It lets the backend wait for network operations without blocking every other request while it waits.

**34. Why limit ping concurrency?**  
A concurrency limit prevents a very large number of subprocesses from starting at the same time. The default limit is 15.

**35. What does `ONLINE` mean?**  
It means the last recorded ICMP check received a reply.

**36. What does `UNREACHABLE` mean?**  
It means the last recorded ICMP check did not receive a usable reply. It does not always mean the device is off.

**37. What is SNMP?**  
SNMP is a protocol that lets a monitoring system read supported management information from a network device.

**38. Which SNMP versions does NETRA support?**  
NETRA supports SNMP v2c and v3 polling.

**39. What data can SNMP provide?**  
Depending on device support, it can provide system details, uptime, interface counters and states, CPU, and memory information.

**40. Why can SNMP data be missing?**  
The device might not support the needed MIB, SNMP could be disabled, or the credentials and version could be wrong.

**41. Does NETRA make unsupported CPU data equal to zero?**  
No. It keeps unsupported values empty or shows them as unavailable.

**42. How is bandwidth calculated?**  
NETRA finds the byte-counter difference, multiplies it by eight, and divides by the time between the readings.

### Topology and discovery questions

**43. What is a network topology?**  
It is a view of network devices and the links known to connect them.

**44. How does NETRA represent topology for graph algorithms?**  
It treats each device as a graph node and each saved link as an edge.

**45. Does ping discover a cable?**  
No. A ping only checks whether an IP address replies. It cannot prove which cable or switch port connects two devices.

**46. Which sources can create a topology link?**  
A link can be entered manually, discovered from LLDP/CDP data, restored from a project, or imported from a supported topology file.

**47. What is BFS?**  
Breadth-first search checks nearby graph nodes first and then moves outward one layer at a time.

**48. What is DFS?**  
Depth-first search follows one graph branch as far as it can before returning to another branch.

**49. What does shortest path mean in NETRA?**  
It is a path between two saved devices with the fewest hops by default. Weighted mode uses link costs.

**50. What is a connected component?**  
It is a group of graph nodes that can reach each other through the saved links.

**51. What does degree centrality help show?**  
It helps show which devices have many direct links and may be important hubs.

**52. How does subnet discovery work?**  
An administrator enters a private IPv4 CIDR. NETRA pings usable host addresses and lists those that answer.

**53. Does discovery add every host automatically?**  
No. An administrator selects candidates and chooses to add them.

**54. Why is subnet discovery limited?**  
The private-network restriction and host-count limit make the action more controlled and reduce accidental large scans.

### Alerts and analytics questions

**55. What is a fault threshold?**  
It is a configured value used to decide when a measurement should be treated as a warning or critical problem.

**56. What is an anomaly?**  
It is a value that is unusually far from the device's own recent history.

**57. What is a Z-score?**  
It measures how many standard deviations a value is away from the historical mean.

**58. Why does NETRA need earlier measurements for anomaly detection?**  
It needs a real history to compare with. Without enough samples, there is no reliable baseline.

**59. What are alert states?**  
Alerts can be active, acknowledged, or resolved. These states help an operator track work.

**60. What does alert silencing do?**  
It pauses notifications for a selected alert until the silence expires. It does not repair the device.

**61. How are trends created?**  
The analytics service reads saved monitoring, interface, resource, and alert data and groups it for the charts.

**62. Does NETRA's AI page call an AI model?**  
No. The current page makes a local rule-based summary from the data already on the dashboard.

**63. Why is that distinction important?**  
It lets us describe the implementation honestly. The page does not use a trained model or send network information to an AI service.

### Planning and integrations questions

**64. What does IPAM mean?**  
IP address management. In NETRA it means recording subnets and planned or reserved addresses.

**65. Does NETRA provide DHCP?**  
No. It records IP plans and reservations but does not assign an address to a computer.

**66. Does the VLAN page configure a switch?**  
No. It records the intended VLAN and port information. NETRA does not push switch commands.

**67. What does the GNS3 integration do?**  
It reads a GNS3 project topology and can import a copy into NETRA. It does not start or change the GNS3 lab.

**68. What does Packet Tracer file support do?**  
It imports and exports supported `.pkt` topology data. It does not read all live simulation state from the file.

**69. What is a project snapshot?**  
It is a saved version of a project's canvas so that the user can inspect or restore an earlier layout.

### Security and diagnostics questions

**70. How are passwords stored?**  
User passwords are hashed with PBKDF2-HMAC-SHA256 and a salt. NETRA does not store the login password as plain text.

**71. What is a JWT token used for?**  
After login, the frontend sends a signed bearer token with API requests so the backend can identify the user.

**72. What is role-based access control?**  
It uses a user's role, such as admin or viewer, to decide which restricted operations are allowed.

**73. Which saved secrets are Fernet-encrypted?**  
Selected alert delivery secrets and SSH backup credentials use the encryption helper. Other sensitive fields, such as device SNMP fields and saved configuration text, also require database file protection.

**74. What does the Diagnostics page do?**  
It runs DNS lookup, one TCP port check, or a short route trace from the computer that runs NETRA.

**75. Does Diagnostics change a network device?**  
No. It only makes a read-only lookup or connection attempt from the NETRA computer.

**76. Why is Diagnostics administrator-only?**  
The operations send network traffic to a selected target, so the backend requires an administrator role.

**77. What does a TCP port check prove?**  
It proves only that a TCP connection to that address and port succeeded or failed from the NETRA computer at that time.

**78. What does route trace show?**  
It asks the local operating system to list the network hops that reply on the route toward a target. Some hops may be hidden by firewalls.

### Build, testing, and project quality questions

**79. How is the desktop installer built?**  
Vite builds the frontend, PyInstaller packages the backend, and electron-builder creates the Windows installer.

**80. Why is the backend bundled with the desktop app?**  
It lets the user install NETRA without separately installing Python or backend packages.

**81. What does the React error boundary do?**  
It catches certain rendering errors in the frontend and shows a recovery message instead of a blank page.

**82. What is linting?**  
Linting checks source files for patterns such as unused imports and likely code mistakes. It is not the same as running the app.

**83. What is a unit test?**  
A unit test checks one small function or module with controlled input.

**84. What is an integration test?**  
An integration test checks whether more than one part, such as an API route and its database, works together.

**85. Where are the backend tests?**  
They are under `backend/tests` and cover areas such as devices, monitoring, SNMP, topology, alerts, security, reports, IPAM, and telemetry.

**86. Why should tests use a separate database?**  
They should not change the user's real NETRA records. The existing test modules create an in-memory SQLite database.

**87. Why should unused imports be removed?**  
They make files harder to read and can make it unclear whether a feature is still used.

**88. Why were unreferenced Vite and React logo files removed?**  
They were starter-template assets and no NETRA source file referenced them.

**89. Why was the app stylesheet connected to the frontend entry point?**  
It contained responsive layout rules for IPAM and project pages, but it was not being imported. Importing it makes those existing rules active.

**90. What was cleaned from `TopologyCanvas.jsx`?**  
Unused local values, unused visual props, and an unused callback were removed. The active cable and device actions use their existing handlers.

### Demonstration and discussion questions

**91. What is a good first demonstration?**  
Sign in, show the overview, open a project, add one device, run a reachability check, and show its status.

**92. What is a good topology demonstration?**  
Create two devices, connect them manually or import a supported topology, then show BFS or shortest path.

**93. What is a good SNMP demonstration?**  
Choose a device with SNMP enabled and show the system or interface information it actually reports.

**94. What is a good IPAM demonstration?**  
Create a subnet plan, reserve one address, and explain that NETRA records the plan but does not run DHCP.

**95. What is a good Diagnostics demonstration?**  
Use a known hostname for DNS, a known service port for TCP, and a reachable destination for route trace.

**96. What would you improve next?**  
A useful future step could be stronger database backup and restore, clearer settings persistence, or additional tested vendor-specific SNMP profiles.

**97. Why does NETRA use separate router and service files?**  
It keeps HTTP details separate from longer business and monitoring operations, which makes each part easier to locate.

**98. Why is evidence saved with alerts?**  
Evidence helps an operator see which measurement or history caused an alert instead of seeing only a warning label.

**99. What is the difference between monitoring and configuration management?**  
Monitoring reads status and measurements. Configuration management changes device settings. NETRA mainly monitors and plans; it does not push configuration.

**100. What is the main design idea of NETRA?**  
Keep network information in one place, show evidence-based results, and make it clear when a value or link is not known.

## Final viva tip

When you explain a feature, use this order: **what the user does, what the frontend sends, which API route receives it, which service performs the work, where the result is saved, and what the screen shows**. If a feature has a limit, state that limit clearly. Honest limits make the explanation more technically correct.
