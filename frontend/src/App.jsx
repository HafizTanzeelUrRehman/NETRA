import SimulationPanel, { simulate, supportedDevice } from './components/SimulationPanel';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Activity,
  Server,
  Plus,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  Clock,
  Trash2,
  Edit2,
  Play,
  History,
  Copy,
  Check,
  X,
  Filter,
  ShieldAlert,
  HardDrive,
  Cpu,
  Monitor,
  Radio,
  Layers,
  Network,
  GitGraph,
  Compass,
  Route,
  ArrowRight,
  TrendingUp,
  Sliders,
  Share2,
  Info,
  Bell,
  FileText,
  FilePlus2,
  User,
  Zap,
  Menu,
  LayoutDashboard,
  Sparkles,
  FolderKanban,
  Boxes,
} from 'lucide-react';
import { api } from './api';
import AnalyticsView from './components/AnalyticsView';
import AlertsView from './components/AlertsView';
import ReportsView from './components/ReportsView';
import OverviewView from './components/OverviewView';
import ThreatsView from './components/ThreatsView';
import AIAnalysisView from './components/AIAnalysisView';
import EventLogsView from './components/EventLogsView';
import IPIntelligenceView from './components/IPIntelligenceView';
import SettingsView from './components/SettingsView';
import ProjectsView from './components/ProjectsView';
import IPAMView from './components/IPAMView';
import AuthModal from './components/AuthModal';
import TopologyCanvas from './components/TopologyCanvas';
import { CABLE_TYPES, getDevicePortOptions } from './components/topologyPorts';
import ErrorBoundary from './components/ErrorBoundary';

const DEVICE_TYPES = ['Router', 'Switch', 'Server', 'Computer', 'Other'];
const EMPTY_DEVICES = [];

function nextCanvasDeviceName(deviceType, canvasDevices) {
  const prefix = deviceType === 'Router' ? 'Router'
    : deviceType === 'Switch' ? 'Switch'
      : deviceType === 'Server' ? 'Server'
        : deviceType === 'Computer' ? 'PC' : 'Device';
  let index = 0;
  while ((canvasDevices || []).some((device) => device.name?.toLowerCase() === `${prefix.toLowerCase()}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function nextAvailableIpv4(addresses) {
  const used = new Set((addresses || []).filter(Boolean).map((address) => String(address).trim()));
  for (const subnet of ['192.168.1', '10.0.0']) {
    for (let host = 1; host < 255; host += 1) {
      const candidate = `${subnet}.${host}`;
      if (!used.has(candidate)) return candidate;
    }
  }
  return '';
}

function isPersistedDeviceNode(device) {
  const id = Number(device?.id);
  return Number.isSafeInteger(id) && id > 0 && id < 1000000000;
}

function normalizePktFilename(value) {
  const baseName = String(value || '')
    .trim()
    .replace(/\.pkt$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '');
  return baseName ? `${baseName}.pkt` : '';
}

function computeCanvasGraphResult(type, nodes, edges, sourceId, targetId, rootId) {
  const nodeById = new Map((nodes || []).map((node) => [String(node.id), node]));
  const adjacency = new Map([...nodeById.keys()].map((id) => [id, []]));
  (edges || []).forEach((edge) => {
    const source = String(edge.source);
    const target = String(edge.target);
    if (!adjacency.has(source) || !adjacency.has(target)) return;
    const weight = Number(edge.weight ?? edge.link_weight ?? 1);
    const cost = Number.isFinite(weight) && weight > 0 ? weight : 1;
    adjacency.get(source).push({ id: target, cost });
    adjacency.get(target).push({ id: source, cost });
  });

  if (type === 'shortest_path') {
    const source = String(sourceId);
    const target = String(targetId);
    if (!nodeById.has(source) || !nodeById.has(target)) return null;
    const distances = new Map([...nodeById.keys()].map((id) => [id, Infinity]));
    const previous = new Map();
    const remaining = new Set(nodeById.keys());
    distances.set(source, 0);
    while (remaining.size) {
      let current = null;
      for (const candidate of remaining) {
        if (current === null || distances.get(candidate) < distances.get(current)) current = candidate;
      }
      if (current === null || !Number.isFinite(distances.get(current))) break;
      remaining.delete(current);
      if (current === target) break;
      for (const neighbor of adjacency.get(current) || []) {
        if (!remaining.has(neighbor.id)) continue;
        const distance = distances.get(current) + neighbor.cost;
        if (distance < distances.get(neighbor.id)) {
          distances.set(neighbor.id, distance);
          previous.set(neighbor.id, current);
        }
      }
    }
    const reachable = Number.isFinite(distances.get(target));
    const pathIds = [];
    if (reachable) {
      let current = target;
      pathIds.unshift(current);
      while (current !== source && previous.has(current)) {
        current = previous.get(current);
        pathIds.unshift(current);
      }
    }
    const pathNodes = pathIds.map((id) => nodeById.get(id));
    return {
      reachable,
      hop_count: reachable ? Math.max(0, pathIds.length - 1) : 0,
      total_cost: reachable ? distances.get(target) : null,
      path: pathNodes.map((node) => node.id),
      path_names: pathNodes.map((node) => node.name),
      message: reachable ? `Path found across the current canvas (${distances.get(target)} total cost).` : 'No connected path exists between these canvas devices.',
    };
  }

  if (type === 'bfs' || type === 'dfs') {
    const root = String(rootId);
    if (!nodeById.has(root)) return null;
    const pending = [root];
    const visited = new Set();
    while (pending.length) {
      const current = type === 'bfs' ? pending.shift() : pending.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      const neighbors = (adjacency.get(current) || []).map((neighbor) => neighbor.id);
      if (type === 'dfs') neighbors.reverse();
      neighbors.forEach((id) => { if (!visited.has(id)) pending.push(id); });
    }
    const visitedNodes = [...visited].map((id) => nodeById.get(id));
    return {
      method: type.toUpperCase(),
      visited_nodes: visitedNodes.map((node) => node.id),
      visited_node_names: visitedNodes.map((node) => node.name),
    };
  }

  if (type === 'components') {
    const visited = new Set();
    let components = 0;
    nodeById.forEach((_node, root) => {
      if (visited.has(root)) return;
      components += 1;
      const pending = [root];
      while (pending.length) {
        const current = pending.pop();
        if (visited.has(current)) continue;
        visited.add(current);
        (adjacency.get(current) || []).forEach(({ id }) => { if (!visited.has(id)) pending.push(id); });
      }
    });
    return { is_connected: components === 1 && nodeById.size > 0, total_components: components };
  }

  if (type === 'analysis') {
    const ranked = [...nodeById.values()].map((node) => ({ node, degree: (adjacency.get(String(node.id)) || []).length }))
      .sort((left, right) => right.degree - left.degree || String(left.node.name).localeCompare(String(right.node.name)));
    return {
      degrees: Object.fromEntries(ranked.map(({ node, degree }) => [String(node.id), degree])),
      hub_nodes: ranked.slice(0, 5).map(({ node }) => node.id),
    };
  }
  return null;
}

export default function App() {
  // Navigation: default to overview dashboard
  const [activeTab, setActiveTab] = useState('topology');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Main data state
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters & Search
  const [search, setSearch] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modals state
  const [isAddEditOpen, setIsAddEditOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deviceToDelete, setDeviceToDelete] = useState(null);
  const [isNewCanvasPromptOpen, setIsNewCanvasPromptOpen] = useState(false);
  const [newCanvasFilename, setNewCanvasFilename] = useState('network-topology');
  const [isSavingNewCanvas, setIsSavingNewCanvas] = useState(false);

  // Phase 2 History Modal
  const [historyDevice, setHistoryDevice] = useState(null);
  const [historyLogs, setHistoryLogs] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Phase 3 Resource & Interface Modal
  const [resourceDevice, setResourceDevice] = useState(null);
  const [resourceDetails, setResourceDetails] = useState(null);
  const [loadingResources, setLoadingResources] = useState(false);
  const [pktInterfaceDevice, setPktInterfaceDevice] = useState(null);

  // Phase 4 Topology state & modals
  const [canvasData, setCanvasData] = useState({ nodes: [], edges: [], total_nodes: 0, total_edges: 0 });
  const canvasDataRef = useRef(canvasData);
  canvasDataRef.current = canvasData;
  const alertCountRequestRef = useRef(0);
  const [canvasRevision, setCanvasRevision] = useState(0);
  const [pktFilename, setPktFilename] = useState('network-topology.pkt');
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [loadingTopology, setLoadingTopology] = useState(true);
  const [isDiscoveringTopology, setIsDiscoveringTopology] = useState(false);
  const [selectedNode, setSelectedNode] = useState(null);
  const [isAddConnOpen, setIsAddConnOpen] = useState(false);
  const [connSourcePreselect, setConnSourcePreselect] = useState('');
  const [wireStartNodeId, setWireStartNodeId] = useState(null);
  const [isChangesOpen, setIsChangesOpen] = useState(false);
  const [topologyChanges, setTopologyChanges] = useState([]);
  const pendingDeviceCreatesRef = useRef(new Map());
  const persistedDeviceIdsRef = useRef(new Map());

  // Phase 4 Algorithm Results
  const [activeAlgo, setActiveAlgo] = useState(null); // 'path', 'bfs', 'dfs', 'components', 'analysis'
  const [algoResults, setAlgoResults] = useState(null);
  const [pathSource, setPathSource] = useState('');
  const [pathTarget, setPathTarget] = useState('');
  const [traversalRoot, setTraversalRoot] = useState('');

  // In-flight ping tracking
  const [checkingDeviceIds, setCheckingDeviceIds] = useState(new Set());
  const [pollingSnmpDeviceIds, setPollingSnmpDeviceIds] = useState(new Set());
  const [isCheckingAll, setIsCheckingAll] = useState(false);

  // Phase 5 & 6 Auth and Alerts
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('netra_user');
      return saved ? JSON.parse(saved) : { username: 'admin', role: 'admin' };
    } catch {
      return { username: 'admin', role: 'admin' };
    }
  });
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [activeAlertCount, setActiveAlertCount] = useState(0);

  const currentCanvasDevices = canvasData.nodes || EMPTY_DEVICES;
  const simulation = useMemo(
    () => simulate(currentCanvasDevices, canvasData.edges || []),
    [currentCanvasDevices, canvasData.edges],
  );
  const { simulatedStatus, reachablePeers } = useMemo(() => {
    const status = new Map();
    const reachablePeers = new Map();
    const { pcs, settings, trace } = simulation;
    for (const [index, source] of pcs.entries()) {
      const id = String(source.id);
      if (!settings.has(id) || pcs.length < 2) continue;
      if (!status.has(id)) status.set(id, 'UNREACHABLE');
      for (const target of pcs.slice(index + 1)) {
        if (trace(source, target).startsWith('Reply in simulation:')) {
          const targetId = String(target.id);
          status.set(id, 'ONLINE');
          status.set(targetId, 'ONLINE');
          reachablePeers.set(id, (reachablePeers.get(id) || 0) + 1);
          reachablePeers.set(targetId, (reachablePeers.get(targetId) || 0) + 1);
        }
      }
    }
    return { simulatedStatus: status, reachablePeers };
  }, [simulation]);
  const simulatedCounts = simulation.pcs.reduce((counts, device) => {
    const status = simulatedStatus.get(String(device.id)) || 'UNKNOWN';
    counts[status]++;
    return counts;
  }, { ONLINE: 0, UNREACHABLE: 0, UNKNOWN: 0 });
  const displayIp = device => {
    if (device.ip_assignment !== 'DHCP') return device.ip_address || '';
    const lease = simulation.settings.get(String(device.id));
    return lease ? [24, 16, 8, 0].map(shift => (lease.ip >>> shift) & 255).join('.') : '';
  };
  const updateTrafficModel = (id, field, value) => {
    const update = node => String(node.id) === String(id) ? { ...node, [field]: value } : node;
    setCanvasData(previous => ({ ...previous, nodes: previous.nodes.map(update) }));
    setSelectedNode(previous => previous ? update(previous) : previous);
  };
  const [pingReport, setPingReport] = useState(null);

  const runSimulatedPing = (sourceDevice = null) => {
    const { pcs, trace } = simulation;
    const results = [];
    for (const [index, source] of pcs.entries()) {
      if (sourceDevice && String(source.id) !== String(sourceDevice.id)) continue;
      const targets = sourceDevice ? pcs.filter(target => target !== source) : pcs.slice(index + 1);
      for (const target of targets) {
        const detail = trace(source, target);
        results.push({ key: JSON.stringify([source.id, target.id]), source: source.name, target: target.name, detail });
      }
    }
    setPingReport({ title: sourceDevice ? 'Simulated ping from ' + sourceDevice.name : 'Simulated Ping All', results });
  };


  const loadNamedCanvas = (project, projectId) => {
    setCanvasData({
      ...project,
      nodes: Array.isArray(project?.nodes) ? project.nodes : [],
      edges: Array.isArray(project?.edges) ? project.edges : [],
      total_nodes: project?.nodes?.length || 0,
      total_edges: project?.edges?.length || 0,
    });
    setActiveProjectId(projectId || null);
    setSelectedNode(null);
    setCanvasRevision((revision) => revision + 1);
  };

  const currentCanvasStats = useMemo(() => {
    const byStatus = {};
    let simulatedCount = 0;
    currentCanvasDevices.forEach((device) => {
      if (device.pkt_simulated) {
        simulatedCount += 1;
        return;
      }
      const status = device.status || 'UNKNOWN';
      byStatus[status] = (byStatus[status] || 0) + 1;
    });
    return {
      total_devices: currentCanvasDevices.length,
      monitoring_enabled_count: currentCanvasDevices.filter((device) => device.monitoring_enabled).length,
      snmp_monitored_count: currentCanvasDevices.filter((device) => device.snmp_enabled).length,
      simulated_count: simulatedCount,
      by_status: byStatus,
    };
  }, [currentCanvasDevices]);

  const fetchAlertCount = useCallback(async () => {
    const requestId = ++alertCountRequestRef.current;
    if (!currentCanvasDevices.length) {
      setActiveAlertCount(0);
      return;
    }
    try {
      const currentDeviceIds = new Set(currentCanvasDevices.map((device) => String(device.id)));
      const alerts = await api.getAlerts({ state: 'ACTIVE', limit: 500 });
      if (requestId !== alertCountRequestRef.current) return;
      setActiveAlertCount(alerts.filter((alert) => currentDeviceIds.has(String(alert.device_id))).length);
    } catch {
      // ignore
    }
  }, [currentCanvasDevices]);

  // Toast
  const [toast, setToast] = useState(null);
  const toastTimeoutRef = useRef(null);
  const [copiedIp, setCopiedIp] = useState(null);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    window.clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimeoutRef.current), []);

  // Load the saved device list for name/IP uniqueness and management actions.
  const fetchData = useCallback(async (showLoading = false) => {
    try {
      const devicesRes = await api.getDevices('', '', activeProjectId, activeProjectId ? 'project' : 'unassigned');
      setDevices(devicesRes);
      setError(null);
    } catch (err) {
      console.error('Failed to load NETRA data:', err);
      setError(err.message || 'Failed to connect to NETRA API server.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [activeProjectId]);

  // Fetch topology graph
  const fetchTopology = useCallback(async () => {
    try {
      const data = await api.getTopology();
      return data;
    } catch (err) {
      console.error('Failed to load topology:', err);
      showToast('Failed to load network topology', 'error');
      return null;
    } finally {
      setLoadingTopology(false);
    }
  }, [showToast]);

  const refreshCanvasTopology = useCallback(async () => {
    const currentCanvas = canvasDataRef.current;
    if (currentCanvas.sourceXml || !(currentCanvas.nodes || []).length) {
      setLoadingTopology(false);
      return currentCanvas;
    }

    const data = await fetchTopology();
    if (!data) return null;

    // Refresh only devices already placed on this canvas. The database also
    // contains saved inventory that must not be silently added to a new canvas.
    const latestCanvas = canvasDataRef.current;
    if (latestCanvas.sourceXml || !(latestCanvas.nodes || []).length) return latestCanvas;
    const visibleIds = new Set(latestCanvas.nodes.map((node) => String(node.id)));
    const freshNodes = new Map((data.nodes || []).map((node) => [String(node.id), node]));
    const nodes = latestCanvas.nodes.map((node) => {
      const fresh = freshNodes.get(String(node.id));
      return fresh
        ? { ...node, ...fresh, x: node.x ?? fresh.x, y: node.y ?? fresh.y }
        : node;
    });
    const edgesById = new Map((data.edges || [])
      .filter((edge) => visibleIds.has(String(edge.source)) && visibleIds.has(String(edge.target)))
      .map((edge) => [String(edge.id), edge]));
    (latestCanvas.edges || []).forEach((edge) => {
      if (!Number.isSafeInteger(Number(edge.id))) edgesById.set(String(edge.id), edge);
    });
    const edges = [...edgesById.values()];
    const refreshedCanvas = {
      ...latestCanvas,
      nodes,
      edges,
      total_nodes: nodes.length,
      total_edges: edges.length,
    };
    setCanvasData(refreshedCanvas);
    setCanvasRevision((revision) => revision + 1);
    setSelectedNode((selected) => {
      if (!selected) return null;
      const fresh = nodes.find((node) => String(node.id) === String(selected.id));
      return fresh || null;
    });
    return refreshedCanvas;
  }, [fetchTopology]);

  const handleCanvasNodePosition = useCallback((id, name, position) => {
    setCanvasData((prev) => ({
      ...prev,
      nodes: (prev.nodes || []).map((node) => (
        String(node.id) === String(id) || (name && node.name === name)
          ? { ...node, x: position.x, y: position.y }
          : node
      )),
    }));
  }, []);

  const handleWireStartHandled = useCallback(() => setWireStartNodeId(null), []);

  const handleCanvasResetPositions = useCallback(() => {
    setCanvasData((prev) => ({
      ...prev,
      nodes: (prev.nodes || []).map(({ x: _x, y: _y, ...node }) => node),
    }));
  }, []);

  useEffect(() => {
    fetchData(true);
    fetchTopology();
  }, [fetchData, fetchTopology]);

  useEffect(() => {
    fetchAlertCount();
  }, [fetchAlertCount]);

  useEffect(() => {
    if (activeTab === 'topology') {
      fetchTopology();
    }
  }, [activeTab, fetchTopology]);

  // Periodic passive poll every 10 seconds to refresh dashboard without triggering pings
  useEffect(() => {
    const interval = setInterval(() => {
      fetchData(false);
      fetchAlertCount();
      if (activeTab === 'topology') {
        fetchTopology();
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [fetchData, fetchTopology, fetchAlertCount, activeTab]);

  const filteredDevices = useMemo(() => {
    let result = currentCanvasDevices;
    if (statusFilter !== 'all') result = result.filter((device) => device.device_type === 'Computer' && (simulatedStatus.get(String(device.id)) || 'UNKNOWN') === statusFilter);
    if (selectedType !== 'all') result = result.filter((device) => device.device_type === selectedType);
    if (search.trim()) {
      const term = search.trim().toLowerCase();
      result = result.filter((device) => (
        device.name?.toLowerCase().includes(term)
        || device.ip_address?.toLowerCase().includes(term)
        || device.location?.toLowerCase().includes(term)
      ));
    }
    return result;
  }, [currentCanvasDevices, search, selectedType, statusFilter, simulatedStatus]);

  const handleCopyIp = (ip) => {
    navigator.clipboard.writeText(ip);
    setCopiedIp(ip);
    setTimeout(() => setCopiedIp(null), 2000);
  };

  const openTopologyChanges = async () => {
    setIsChangesOpen(true);
    try {
      const logs = await api.getTopologyChanges(50);
      setTopologyChanges(logs);
    } catch {
      showToast('Failed to load topology changes', 'error');
    }
  };

  const handleImportPkt = async (file) => {
    try {
      const project = await api.importTopologyPkt(file);
      setCanvasData(project);
      setActiveProjectId(null);
      setCanvasRevision((revision) => revision + 1);
      setPktFilename(file.name || 'network-topology.pkt');
      setSelectedNode(null);
      setPktInterfaceDevice(null);
      setWireStartNodeId(null);
      setPathSource('');
      setPathTarget('');
      setTraversalRoot('');
      setActiveAlgo(null);
      setAlgoResults(null);
      const skippedLinks = project.skipped_links || [];
      showToast(
        skippedLinks.length
          ? `Opened ${project.total_nodes} devices and ${project.total_edges} links. Skipped ${skippedLinks.length} cable(s) with unknown device references.`
          : `Opened Packet Tracer file: ${project.total_nodes} devices, ${project.total_edges} links.`,
        skippedLinks.length ? 'warning' : 'success'
      );
    } catch (err) {
      showToast(err.message || 'Could not open this Packet Tracer file.', 'error');
    }
  };

  const handleSavePkt = async (project, requestedFilename = pktFilename) => {
    try {
      const file = await api.exportTopologyPkt(project);
      const downloadFilename = normalizePktFilename(requestedFilename) || 'network-topology.pkt';
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = downloadFilename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setPktFilename(downloadFilename);
      showToast('Packet Tracer file saved.', 'success');
      return true;
    } catch (err) {
      showToast(err.message || 'Could not save the Packet Tracer file.', 'error');
      return false;
    }
  };

  const clearCanvasForNewProject = () => {
    setCanvasData({ nodes: [], edges: [], total_nodes: 0, total_edges: 0 });
    setActiveProjectId(null);
    setCanvasRevision((revision) => revision + 1);
    setPktInterfaceDevice(null);
    setWireStartNodeId(null);
    setPktFilename('network-topology.pkt');
    setSelectedNode(null);
    setPathSource('');
    setPathTarget('');
    setTraversalRoot('');
    setActiveAlgo(null);
    setAlgoResults(null);
    setNewCanvasFilename('network-topology');
  };

  const handleNewCanvas = () => {
    const nodes = canvasData.nodes || [];
    const edges = canvasData.edges || [];
    if (!nodes.length && !edges.length) {
      clearCanvasForNewProject();
      return;
    }
    setNewCanvasFilename((pktFilename || 'network-topology').replace(/\.pkt$/i, ''));
    setIsNewCanvasPromptOpen(true);
  };

  const handleSaveAndStartNewCanvas = async () => {
    const filename = normalizePktFilename(newCanvasFilename);
    if (!filename) {
      showToast('Enter a valid name for the Packet Tracer file.', 'warning');
      return;
    }
    setIsSavingNewCanvas(true);
    const saved = await handleSavePkt({
      ...canvasData,
      nodes: canvasData.nodes || [],
      edges: canvasData.edges || [],
      total_nodes: (canvasData.nodes || []).length,
      total_edges: (canvasData.edges || []).length,
    }, filename);
    setIsSavingNewCanvas(false);
    if (!saved) return;
    setIsNewCanvasPromptOpen(false);
    clearCanvasForNewProject();
  };

  // Cisco Packet Tracer: Add Device directly with smart naming & next available IP
  const openCiscoAddDevice = useCallback(async (deviceType = 'Router', customPrefix = '', dropPos = null, modelInfo = '') => {
    if (currentUser?.role === 'viewer') {
      showToast('Viewer accounts have read-only access. Sign in as Admin to add devices.', 'warning');
      setIsAuthOpen(true);
      return null;
    }

    const prefix = customPrefix || (
      deviceType === 'Router' ? 'Router' :
      deviceType === 'Switch' ? 'Switch' :
      deviceType === 'Server' ? 'Server' :
      deviceType === 'Firewall' ? 'ASA' :
      deviceType === 'Computer' ? 'PC' : 'Device'
    );

    // Auto-generate next index (e.g. Router0, Router1, Switch0, PC0...)
    let index = 0;
    while ((canvasData.nodes || []).some((d) => d.name?.toLowerCase() === `${prefix.toLowerCase()}${index}`)) {
      index += 1;
    }
    const suggestedName = `${prefix}${index}`;

    // Auto-calculate next available IPv4 in subnet
    const existingIps = new Set([
      ...(devices || []).map((device) => device.ip_address),
      ...(canvasData.nodes || []).map((device) => device.ip_address),
    ].filter(Boolean));
    const modelDesc = modelInfo ? `Cisco ${modelInfo}` : deviceType;
    const payload = {
      name: suggestedName,
      device_type: deviceType,
      model: modelInfo,
      ip_address: '',
      description: modelDesc,
      ip_assignment: deviceType === 'Computer' ? 'DHCP' : 'STATIC',
      monitoring_enabled: false,
      snmp_enabled: false,
    };

    if (dropPos) {
      const node = {
        ...payload,
        id: 'sim:' + crypto.randomUUID(),
        x: dropPos.x,
        y: dropPos.y,
        status: 'UNKNOWN',
      };
      setCanvasData(previous => ({
        ...previous,
        nodes: [...(previous.nodes || []), node],
        total_nodes: (previous.nodes || []).length + 1,
      }));
      return node;
    }

    setEditingDevice(payload);
    setIsAddEditOpen(true);
    return null;
  }, [currentUser, devices, canvasData.nodes, activeProjectId, showToast, fetchData, fetchTopology]);

  // Cable tool creates the actual cable record first, then updates this canvas in place.
  const handleDirectWireConnect = useCallback(async (sourceId, targetId, cableConfig = {}) => {
    if (currentUser?.role === 'viewer') {
      showToast('Viewer accounts have read-only access. Sign in as Admin to connect devices.', 'warning');
      setIsAuthOpen(true);
      return;
    }

    if (String(sourceId) === String(targetId)) {
      showToast('Cannot connect a device to itself.', 'warning');
      return null;
    }

    const srcDev = (canvasData.nodes || []).find((d) => String(d.id) === String(sourceId)) || devices.find((d) => String(d.id) === String(sourceId));
    const tgtDev = (canvasData.nodes || []).find((d) => String(d.id) === String(targetId)) || devices.find((d) => String(d.id) === String(targetId));

    const duplicate = (canvasData.edges || []).some((edge) =>
      (String(edge.source) === String(sourceId) && String(edge.target) === String(targetId))
      || (String(edge.source) === String(targetId) && String(edge.target) === String(sourceId))
    );
    if (duplicate) {
      showToast('These devices already have a cable.', 'warning');
      return null;
    }

    const localInterface = cableConfig.local_interface;
    const remoteInterface = cableConfig.remote_interface;
    const cableType = cableConfig.cable_type || 'AUTO';
    const sourceIsDatabaseDevice = /^\d+$/.test(String(sourceId));
    const targetIsDatabaseDevice = /^\d+$/.test(String(targetId));
    const isLocalProject = Boolean(canvasData.sourceXml);

    try {
      let edge;
      if (sourceIsDatabaseDevice && targetIsDatabaseDevice && !isLocalProject) {
        const connection = await api.createTopologyConnection({
          source_device_id: Number(sourceId),
          target_device_id: Number(targetId),
          local_interface: localInterface,
          remote_interface: remoteInterface,
          cable_type: cableType,
          link_weight: 1.0,
          discovery_source: 'MANUAL',
        });
        edge = {
          id: connection.id,
          source: connection.source_device_id,
          target: connection.target_device_id,
          source_name: connection.source_device_name || srcDev?.name || String(sourceId),
          target_name: connection.target_device_name || tgtDev?.name || String(targetId),
          local_interface: connection.local_interface,
          remote_interface: connection.remote_interface,
          cable_type: connection.cable_type || cableType,
          discovery_source: connection.discovery_source || 'MANUAL',
          status: connection.status || 'ACTIVE',
        };
        fetchTopology();
        fetchData(false);
      } else {
        edge = {
          id: `local-link:${Date.now()}`,
          source: sourceId,
          target: targetId,
          source_name: srcDev?.name || String(sourceId),
          target_name: tgtDev?.name || String(targetId),
          local_interface: localInterface,
          remote_interface: remoteInterface,
          cable_type: cableType,
          discovery_source: 'MANUAL',
          status: 'ACTIVE',
          unsupported_port: Boolean(cableConfig.unsupported_port),
          raw_link_xml: cableConfig.raw_link_xml,
        };
      }

      setCanvasData((prev) => {
        if ((prev.edges || []).some((item) => String(item.source) === String(sourceId) && String(item.target) === String(targetId))) return prev;
        const edges = [...(prev.edges || []), edge];
        return { ...prev, edges, total_edges: edges.length };
      });
      showToast(`Cable connected: ${edge.source_name} (${localInterface}) ↔ ${edge.target_name} (${remoteInterface})`, 'success');
      return edge;
    } catch (err) {
      showToast(err.message || 'Failed to connect devices', 'error');
      return null;
    }
  }, [currentUser, devices, canvasData.nodes, canvasData.edges, canvasData.sourceXml, showToast, fetchTopology, fetchData]);

  const handleDisconnectCanvasCable = useCallback(async (edge) => {
    const connectionId = Number(edge?.id);
    if (Number.isSafeInteger(connectionId) && connectionId > 0) {
      try {
        await api.deleteTopologyConnection(connectionId);
        fetchTopology();
        fetchData(false);
      } catch (err) {
        showToast(err.message || 'Could not remove this cable.', 'error');
        return false;
      }
    }
    setCanvasData((prev) => {
      const edges = (prev.edges || []).filter((item) => String(item.id) !== String(edge?.id));
      return { ...prev, edges, total_edges: edges.length };
    });
    return true;
  }, [fetchTopology, fetchData, showToast]);

  const handleRemoveCanvasDevice = useCallback(async (node) => {
    const isCanvasManaged = persistedDeviceIdsRef.current.has(node?.id);
    let persistedId = persistedDeviceIdsRef.current.get(node?.id) ?? node?.id;
    const pending = pendingDeviceCreatesRef.current.get(node?.id);
    if (pending) {
      const saved = await pending;
      if (saved?.id !== undefined) persistedId = saved.id;
    }

    if ((isCanvasManaged || pending) && Number.isSafeInteger(Number(persistedId)) && Number(persistedId) > 0 && Number(persistedId) < 1000000000) {
      try {
        await api.deleteDevice(Number(persistedId));
      } catch (err) {
        if (err.status !== 404) {
          showToast(err.message || 'Could not undo device placement.', 'error');
          return false;
        }
      }
    }

    for (const [canvasId, databaseId] of persistedDeviceIdsRef.current.entries()) {
      if (canvasId === node?.id || Number(databaseId) === Number(persistedId)) {
        persistedDeviceIdsRef.current.delete(canvasId);
      }
    }
    setDevices((prev) => prev.filter((device) => device.id !== node?.id && device.id !== persistedId));
    setCanvasData((prev) => {
      const nodes = (prev.nodes || []).filter((device) => device.id !== node?.id && device.id !== persistedId);
      const edges = (prev.edges || []).filter((edge) => edge.source !== node?.id && edge.target !== node?.id && edge.source !== persistedId && edge.target !== persistedId);
      return { ...prev, nodes, edges, total_nodes: nodes.length, total_edges: edges.length };
    });
    if (String(selectedNode?.id) === String(node?.id)) setSelectedNode(null);
    fetchData(false);
    fetchTopology();
    return true;
  }, [selectedNode, fetchData, fetchTopology, showToast]);

  // Run Graph Algorithms
  const handleRunAlgorithm = async (algoType) => {
    setActiveAlgo(algoType);
    setAlgoResults(null);
    if (!currentCanvasDevices.length) {
      showToast('Add or import devices on the current canvas first.', 'warning');
      return;
    }
    if (algoType === 'shortest_path' && (!pathSource || !pathTarget)) {
      showToast('Please select both Source and Target devices', 'warning');
      return;
    }
    const root = traversalRoot || String(currentCanvasDevices[0]?.id ?? '');
    const result = computeCanvasGraphResult(
      algoType,
      currentCanvasDevices,
      canvasData.edges || [],
      pathSource,
      pathTarget,
      root
    );
    if (result) setAlgoResults(result);
    else showToast('The selected devices are no longer on this canvas.', 'warning');
  };

  const getDeviceIcon = (type) => {
    switch (type) {
      case 'Router': return <Radio size={14} />;
      case 'Switch': return <Layers size={14} />;
      case 'Server': return <Server size={14} />;
      case 'Computer': return <Monitor size={14} />;
      default: return <HardDrive size={14} />;
    }
  };

  const renderStatusBadge = (status, latency, device = null) => {
    if (device?.pkt_simulated && status !== 'ONLINE' && status !== 'UNREACHABLE') {
      return <span className="badge badge-unknown" title="Packet Tracer runtime status is not stored in the imported .pkt file.">SIMULATED</span>;
    }
    if (status === 'ONLINE') {
      return (
        <span className="badge badge-online" title={device?.pkt_simulated ? 'The NETRA computer received an ICMP reply; this is not Packet Tracer simulation state.' : undefined}>
          <CheckCircle2 size={12} />
          {device?.pkt_simulated ? 'HOST REACHABLE' : 'ONLINE'}
          {latency !== null && latency !== undefined && (
            <span style={{ opacity: 0.85, fontWeight: 500 }}>• {latency.toFixed(1)}ms</span>
          )}
        </span>
      );
    }
    if (status === 'UNREACHABLE') {
      return (
        <span className="badge badge-unreachable" title={device?.pkt_simulated ? 'The NETRA computer received no ICMP reply. Packet Tracer simulation state is not available.' : 'ICMP echo request did not receive a reply.'}>
          <AlertTriangle size={12} />
          {device?.pkt_simulated ? 'HOST UNREACHABLE' : 'UNREACHABLE'}
        </span>
      );
    }
    return (
      <span className="badge badge-unknown">
        <HelpCircle size={12} />
        UNKNOWN
      </span>
    );
  };

  const formatUptime = (seconds) => {
    if (!seconds && seconds !== 0) return '—';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${seconds % 60}s`;
  };

  const formatBps = (bps) => {
    if (!bps && bps !== 0) return '0 bps';
    if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} Gbps`;
    if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
    if (bps >= 1_000) return `${(bps / 1_000).toFixed(1)} Kbps`;
    return `${bps.toFixed(0)} bps`;
  };

  const formatTimeAgo = (dateStr) => {
    if (!dateStr) return 'Never';
    const date = new Date(dateStr);
    const diffSec = Math.floor((new Date() - date) / 1000);
    if (diffSec < 10) return 'Just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    return date.toLocaleDateString();
  };

  return (
    <div className="netra-shell">
      {/* Toast Notification */}
      {toast && (
        <div className={`toast toast-${toast.type || 'success'}`}>
          {toast.type === 'error' ? <ShieldAlert size={16} /> : <CheckCircle2 size={16} />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Global Application Header */}
      <header className="netra-header">
        <div
          className={`header-brand${isSidebarCollapsed ? ' header-brand-collapsed' : ''}`}
          style={{
            width: isSidebarCollapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)',
            minWidth: isSidebarCollapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)',
          }}
        >
          {!isSidebarCollapsed && (
            <button
              type="button"
              className="icon-btn"
              style={{ marginRight: '10px' }}
              onClick={() => setIsSidebarCollapsed(true)}
              title="Collapse sidebar"
            >
              <Menu size={16} />
            </button>
          )}

          {isSidebarCollapsed ? (
            <button
              type="button"
              className="header-brand-logo"
              onClick={() => setIsSidebarCollapsed(false)}
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <Activity size={18} color="#ffffff" />
            </button>
          ) : (
            <div className="header-brand-logo">
              <Activity size={18} color="#ffffff" />
            </div>
          )}

          {!isSidebarCollapsed && (
            <div className="header-brand-text">
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <span className="header-brand-name">NETRA</span>
                <span className="header-brand-badge">Network Monitor</span>
              </div>
              <div className="header-brand-tagline">Topology & Resource Analyzer</div>
            </div>
          )}
        </div>

        <div className="header-center">
          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>
            {activeTab === 'overview' && 'Overview Dashboard'}
            {activeTab === 'topology' && 'Interactive Network Topology'}
            {activeTab === 'discovery' && 'Subnet & Topology Discovery'}
            {activeTab === 'diagnostics' && 'Network Diagnostics'}
            {activeTab === 'assets' && 'Current Canvas Devices'}
            {activeTab === 'analytics' && 'Performance & Telemetry Analytics'}
            {activeTab === 'threats' && 'Threat & Fault Investigation'}
            {activeTab === 'ai_analysis' && 'AI Security Intelligence Workspace'}
            {activeTab === 'event_logs' && 'Unified Event Log Explorer'}
            {activeTab === 'ip_intel' && 'IP Intelligence & Endpoint Investigation'}
            {activeTab === 'alerts' && 'Centralized Alert Management'}
            {activeTab === 'telemetry' && 'Telemetry & Alert Delivery'}
            {activeTab === 'config_backups' && 'Device Config Backups'}
            {activeTab === 'reports' && 'Network Reports & Telemetry Auditing'}
            {activeTab === 'settings' && 'Platform Settings & Administration'}
          </span>
        </div>

        <div className="header-actions">
          <div className="polling-indicator">
            <div className={`polling-dot${currentCanvasDevices.length === 0 ? ' polling-dot-idle' : ''}`} />
            <span>Simulation workspace</span>
          </div>

          <button
            className="user-pill"
            style={activeAlertCount > 0 ? { borderColor: 'rgba(184, 58, 58, 0.4)', color: 'var(--sev-critical)' } : {}}
            onClick={() => setActiveTab('alerts')}
            title="View network alerts and anomalies"
          >
            <Bell size={14} color={activeAlertCount > 0 ? 'var(--sev-critical)' : 'currentColor'} />
            <span>Alerts</span>
            {activeAlertCount > 0 && <span className="sidebar-nav-badge">{activeAlertCount}</span>}
          </button>

          <div
            className="user-pill"
            onClick={() => setIsAuthOpen(true)}
            title="User session and RBAC credentials"
          >
            <User size={14} color="var(--accent-primary)" />
            <span>{currentUser?.username || 'Guest'}</span>
            <span className={`user-role-tag ${currentUser?.role === 'admin' ? '' : 'viewer'}`}>
              {currentUser?.role || 'viewer'}
            </span>
          </div>

          <button className="btn btn-secondary btn-sm" onClick={() => runSimulatedPing()}>
            Ping All
          </button>

          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (currentUser?.role === 'viewer') {
                showToast('Viewer accounts have read-only access. Sign in as Admin to add devices.', 'warning');
                setIsAuthOpen(true);
                return;
              }
              setEditingDevice(null);
              setIsAddEditOpen(true);
            }}
          >
            <Plus size={14} />
            <span>Add Device</span>
          </button>
        </div>
      </header>

      {/* Persistent Left Navigation Sidebar */}
      <aside
        className="netra-sidebar"
        style={{ width: isSidebarCollapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)' }}
      >
        {/* WORKSPACE */}
        <div className="sidebar-section">
          {!isSidebarCollapsed && <div className="sidebar-section-label">Workspace</div>}

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
            title="Overview Dashboard"
          >
            <span className="sidebar-nav-icon"><LayoutDashboard size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Overview</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'topology' ? 'active' : ''}`}
            onClick={() => setActiveTab('topology')}
            title="Network Topology Analysis"
          >
            <span className="sidebar-nav-icon"><Network size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Topology</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'projects' ? 'active' : ''}`}
            onClick={() => setActiveTab('projects')}
            title="Projects, versions, and GNS3 labs"
          >
            <span className="sidebar-nav-icon"><FolderKanban size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Projects</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'assets' ? 'active' : ''}`}
            onClick={() => setActiveTab('assets')}
            title="Device Fleet Inventory"
          >
            <span className="sidebar-nav-icon"><Server size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Devices</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'analytics' ? 'active' : ''}`}
            onClick={() => setActiveTab('analytics')}
            title="Performance Analytics & Telemetry Trends"
          >
            <span className="sidebar-nav-icon"><TrendingUp size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Analytics</span>}
          </button>

        </div>

        <div className="sidebar-divider" />

        {/* SECURITY & INTELLIGENCE */}
        <div className="sidebar-section">
          {!isSidebarCollapsed && <div className="sidebar-section-label">Security & Intelligence</div>}

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'threats' ? 'active' : ''}`}
            onClick={() => setActiveTab('threats')}
            title="Threat Investigation"
          >
            <span className="sidebar-nav-icon"><ShieldAlert size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Threats</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'ai_analysis' ? 'active' : ''}`}
            onClick={() => setActiveTab('ai_analysis')}
            title="AI Security Intelligence"
          >
            <span className="sidebar-nav-icon"><Sparkles size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">AI Analysis</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'event_logs' ? 'active' : ''}`}
            onClick={() => setActiveTab('event_logs')}
            title="Unified Event Log Explorer"
          >
            <span className="sidebar-nav-icon"><Clock size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Event Logs</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'ip_intel' ? 'active' : ''}`}
            onClick={() => setActiveTab('ip_intel')}
            title="IP Intelligence & Investigation"
          >
            <span className="sidebar-nav-icon"><Radio size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">IP Intelligence</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setActiveTab('alerts')}
            title="Alerts & Fault Detection"
          >
            <span className="sidebar-nav-icon"><Bell size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Alerts</span>}
            {activeAlertCount > 0 && <span className="sidebar-nav-badge">{activeAlertCount}</span>}
          </button>
        </div>

        <div className="sidebar-divider" />

        {/* MANAGEMENT */}
        <div className="sidebar-section">
          {!isSidebarCollapsed && <div className="sidebar-section-label">Management</div>}

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'ipam' ? 'active' : ''}`}
            onClick={() => setActiveTab('ipam')}
            title="IP address and VLAN management"
          >
            <span className="sidebar-nav-icon"><Boxes size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">IPAM & VLANs</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => setActiveTab('reports')}
            title="Network Reports & Audits"
          >
            <span className="sidebar-nav-icon"><FileText size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Reports</span>}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
            title="Platform Settings & Preferences"
          >
            <span className="sidebar-nav-icon"><Sliders size={16} /></span>
            {!isSidebarCollapsed && <span className="sidebar-nav-label">Settings</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main
        className="netra-main"
        style={{ marginLeft: isSidebarCollapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)' }}
      >
        <div className="page-content">
            {activeTab === 'overview' && (
              <OverviewView
                devices={currentCanvasDevices}
                stats={currentCanvasStats}
                topologyData={canvasData}
                activeAlertCount={activeAlertCount}
                onNavigate={setActiveTab}
                onRefresh={() => {
                  fetchData(true);
                  fetchAlertCount();
                  fetchTopology();
                }}
                loading={loading}
              />
            )}

            {/* Statistics Cards - Shown on Devices view */}
            {activeTab === 'assets' && (
              <>
                <div className="page-header">
                  <div className="page-header-left">
                    <h1 className="page-title">Current Canvas Devices</h1>
                    <p className="page-subtitle">
                      Manage and monitor devices placed on the active topology canvas.
                    </p>
                  </div>
                  <div className="page-header-actions">
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        if (currentUser?.role === 'viewer') {
                          showToast('Viewer accounts have read-only access. Sign in as Admin to add devices.', 'warning');
                          setIsAuthOpen(true);
                          return;
                        }
                        setEditingDevice(null);
                        setIsAddEditOpen(true);
                      }}
                    >
                      <Plus size={14} />
                      <span>Add Device</span>
                    </button>
                  </div>
                </div>

                <section className="stats-grid">
                  <div className="stat-card stat-total">
                    <div className="stat-header">
                      <span className="stat-label">Total Devices</span>
                      <Server size={18} className="stat-icon" />
                    </div>
                    <div className="stat-value">{currentCanvasStats.total_devices}</div>
                    <div className="stat-subtext">
                      {currentCanvasStats.monitoring_enabled_count} monitored, {currentCanvasStats.snmp_monitored_count} SNMP enabled
                    </div>
                  </div>

                  <div className="stat-card stat-online">
                    <div className="stat-header">
                      <span className="stat-label">Online</span>
                      <CheckCircle2 size={18} style={{ color: 'var(--status-online)' }} />
                    </div>
                    <div className="stat-value" style={{ color: 'var(--status-online)' }}>
                      {simulatedCounts.ONLINE || 0}
                    </div>
                    <div className="stat-subtext">PCs with a successful simulated ping</div>
                  </div>

                  <div className="stat-card stat-unreachable">
                    <div className="stat-header">
                      <span className="stat-label">Unreachable</span>
                      <AlertTriangle size={18} style={{ color: 'var(--status-unreachable)' }} />
                    </div>
                    <div className="stat-value" style={{ color: 'var(--status-unreachable)' }}>
                      {simulatedCounts.UNREACHABLE || 0}
                    </div>
                    <div className="stat-subtext">Addressed PCs with no reachable peer</div>
                  </div>

                  <div className="stat-card stat-unknown">
                    <div className="stat-header">
                      <span className="stat-label">Packet Tracer Simulated</span>
                      <Network size={18} className="stat-icon" />
                    </div>
                    <div className="stat-value">{currentCanvasStats.simulated_count}</div>
                    <div className="stat-subtext">Runtime status is not in .pkt files</div>
                  </div>

                  <div className="stat-card stat-unknown">
                    <div className="stat-header">
                      <span className="stat-label">Unknown</span>
                      <HelpCircle size={18} className="stat-icon" />
                    </div>
                    <div className="stat-value">{simulatedCounts.UNKNOWN || 0}</div>
                    <div className="stat-subtext">PCs pending an IP address or a peer</div>
                  </div>
                </section>
              </>
            )}

      {/* VIEW 1: ASSETS & SNMP MONITORING TABLE */}
      {activeTab === 'assets' && (
        <>
          {/* Controls Bar */}
          <section className="controls-bar">
            <div className="search-box">
              <Search size={16} color="var(--text-muted)" />
              <input
                type="text"
                placeholder="Search by device name, IP address, or location..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button onClick={() => setSearch('')} style={{ color: 'var(--text-muted)' }}>
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="filter-group">
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                <Filter size={14} />
                <span>Type:</span>
              </div>
              <select
                className="filter-select"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
              >
                <option value="all">All Types</option>
                {DEVICE_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '6px' }}>
                <span>Status:</span>
              </div>
              <select
                className="filter-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="ONLINE">ONLINE</option>
                <option value="UNREACHABLE">UNREACHABLE</option>
                <option value="UNKNOWN">UNKNOWN</option>
              </select>

              <button
                className="btn btn-secondary btn-sm"
                onClick={() => fetchData(false)}
                title="Refresh table data"
              >
                <RefreshCw size={13} />
                <span>Refresh</span>
              </button>
            </div>
          </section>

          {/* Table Card */}
          <div className="table-card">
            {loading ? (
              <div className="state-container">
                <div className="spinner"></div>
                <div className="state-title">Loading network assets...</div>
              </div>
            ) : error ? (
              <div className="state-container">
                <ShieldAlert size={36} color="#f87171" />
                <div className="state-title">Unable to Connect to Backend</div>
                <div className="state-desc">{error}</div>
              </div>
            ) : filteredDevices.length === 0 ? (
              <div className="state-container">
                <Server size={36} className="state-icon" />
                <div className="state-title">{currentCanvasDevices.length === 0 ? 'No devices on the current canvas' : 'No matching devices found'}</div>
              </div>
            ) : (
              <div className="table-responsive">
                <table className="netra-table">
                  <thead>
                    <tr>
                      <th style={{ width: '130px' }}>Reachability</th>
                      <th>Device Name</th>
                      <th>IP Address</th>
                      <th>Type</th>
                      <th>Simulated Ping</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDevices.map((device) => {
                      const deviceKey = String(device.id);
                      const isChecking = checkingDeviceIds.has(device.id) || checkingDeviceIds.has(deviceKey);
                      const isPollingSnmp = pollingSnmpDeviceIds.has(device.id) || pollingSnmpDeviceIds.has(deviceKey);
                      const isPktSimulated = Boolean(device.pkt_simulated) || deviceKey.startsWith('pkt:');
                      const hasAddress = Boolean(String(device.ip_address || '').trim());
                      return (
                        <tr key={device.id}>
                          {/* Reachability */}
                          <td>
                            {isChecking ? (
                              <span className="badge badge-unknown">
                                <span className="spinner spinner-sm"></span>
                                PINGING...
                              </span>
                            ) : (
                              <span className={`badge ${simulatedStatus.get(deviceKey) === 'ONLINE' ? 'badge-online'
                                : simulatedStatus.get(deviceKey) === 'UNREACHABLE' ? 'badge-unreachable' : 'badge-unknown'}`}>
                                {simulatedStatus.get(deviceKey) === 'ONLINE' ? 'Online'
                                  : simulatedStatus.get(deviceKey) === 'UNREACHABLE' ? 'Offline'
                                  : device.device_type !== 'Computer' ? '—'
                                    : device.ip_assignment === 'DHCP' && !displayIp(device) ? 'DHCP pending' : 'Not checked'}
                              </span>
                            )}
                          </td>

                          {/* Device Name & Details */}
                          <td>
                            <div style={{ fontWeight: 600, color: '#ffffff' }}>{device.name}</div>
                            {device.sys_name && device.sys_name !== device.name && (
                              <div style={{ fontSize: '11px', color: 'var(--accent-cyan)' }}>
                                Hostname: {device.sys_name}
                              </div>
                            )}
                            {device.description && (
                              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                {device.description}
                              </div>
                            )}
                          </td>

                          {/* IP Address */}
                          <td>
                            <span className="ip-pill">
                              {displayIp(device) || (device.ip_assignment === 'DHCP' ? 'DHCP pending' : '—')}
                              <button
                                disabled={!displayIp(device)}
                                className="copy-btn"
                                onClick={() => handleCopyIp(displayIp(device))}
                                title="Copy IP"
                              >
                                {copiedIp === device.ip_address ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
                              </button>
                            </span>
                          </td>

                          {/* Device Type */}
                          <td>
                            <span className="badge badge-type">
                              {getDeviceIcon(device.device_type)}
                              {device.device_type}
                            </span>
                          </td>

                          <td>
                            {device.device_type !== 'Computer' ? '—'
                              : !simulation.settings.has(deviceKey) ? (device.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP address')
                              : simulation.pcs.length < 2 ? 'No peer PCs'
                              : (
                                <button type="button" className="btn btn-secondary btn-sm"
                                  onClick={() => runSimulatedPing(device)}
                                  title={'View simulated ping results for ' + device.name}>
                                  {reachablePeers.get(deviceKey) || 0} / {simulation.pcs.length - 1} peers reachable
                                </button>
                              )}
                          </td>

                          {/* Actions */}
                          <td style={{ textAlign: 'right' }}>
                            <div className="actions-cell" style={{ justifyContent: 'flex-end' }}>
                              {device.device_type === 'Computer' && (
                                <button
                                  className="btn btn-secondary btn-sm"
                                  type="button"
                                  title="Simulate ping from this PC to every other PC on the canvas"
                                  aria-label={'Simulate ping from ' + device.name}
                                  onClick={() => runSimulatedPing(device)}
                                >
                                  <span aria-hidden="true">▶</span>
                                </button>
                              )}

                              {/* Phase 3: SNMP Poll Now */}
                              

                              {/* Phase 3: Resource & Interfaces Details */}
                              

                              {/* Phase 2: Ping History */}

                              <button
                                className="icon-action-btn"
                                onClick={() => { setEditingDevice(device); setIsAddEditOpen(true); }}
                                title="Edit Device"
                                aria-label={`Edit ${device.name}`}
                              >
                                <Edit2 size={15} />
                              </button>

                              <button
                                className="icon-action-btn delete"
                                onClick={() => { setDeviceToDelete(device); setIsDeleteOpen(true); }}
                                title="Delete Device"
                                aria-label={`Delete ${device.name}`}
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}



      {/* VIEW 2: INTERACTIVE NETWORK TOPOLOGY CANVAS (PHASE 4) */}
      {activeTab === 'topology' && (
        <div className="topology-layout">
          {/* Main Canvas Area */}
          <div className="topology-canvas-container">
            <div className="canvas-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <Network size={18} color="var(--accent-cyan)" />
                <span style={{ fontWeight: 600, fontSize: '14px' }}>Network topology</span>
                <span className="brand-badge">
                  {canvasData.total_nodes ?? canvasData.nodes?.length ?? 0} devices · {canvasData.total_edges ?? canvasData.edges?.length ?? 0} links
                </span>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={handleNewCanvas}
                  title="Save or discard this canvas, then start with an empty canvas"
                >
                  <FilePlus2 size={13} />
                  <span>New Canvas</span>
                </button>

                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => openCiscoAddDevice('Router', 'Router')}
                  title="Add a new Cisco device to topology"
                >
                  <Plus size={13} />
                  <span>Add Device</span>
                </button>

                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setLoadingTopology(true);
                    refreshCanvasTopology();
                  }}
                  disabled={loadingTopology}
                  title="Refresh the current topology"
                >
                  <RefreshCw size={13} className={loadingTopology ? 'spinner-sm' : ''} />
                  <span>Refresh</span>
                </button>

                <button
                  className="btn btn-secondary btn-sm"
                  onClick={openTopologyChanges}
                  title="View topology mutation history"
                >
                  <History size={13} />
                  <span>Audit Log</span>
                </button>
              </div>
            </div>

            {/* Interactive network equipment canvas */}
            <ErrorBoundary
              title="Topology Canvas Notice"
              resetLabel="Reset Canvas"
              onReset={() => {
                refreshCanvasTopology();
              }}
            >
              <TopologyCanvas
                key={canvasRevision}
                data={canvasData}
                selectedNode={selectedNode}
                onSelectNode={setSelectedNode}
                algoResults={algoResults}
                activeAlgo={activeAlgo}
                onAddDevice={(type, prefix, dropPos, model) => openCiscoAddDevice(type, prefix, dropPos, model)}
                onConnectDevices={handleDirectWireConnect}
                onDisconnectDevices={handleDisconnectCanvasCable}
                onRemoveDevice={handleRemoveCanvasDevice}
                onImportPkt={handleImportPkt}
                onSavePkt={handleSavePkt}
                canExportPkt={canvasData.source !== 'gns3'}
                wireStartNodeId={wireStartNodeId}
                onWireStartHandled={handleWireStartHandled}
                onNodePositionChange={handleCanvasNodePosition}
                onResetPositions={handleCanvasResetPositions}
              />
            </ErrorBoundary>
          </div>

          {/* Topology Graph Algorithms Sidebar */}
          <div className="topology-sidebar">
            {/* Selected Node Details Card */}
            {selectedNode ? (
              <div className="topology-card">
                <div className="topology-card-title">
                  <Info size={16} color="var(--accent-cyan)" />
                  Device Inspector: {selectedNode.name}
                </div>
                {!supportedDevice(selectedNode) && <p>Not supported currently</p>}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                  <div><strong>IP:</strong> <span className="ip-pill">{displayIp(selectedNode) || (selectedNode.ip_assignment === 'DHCP' ? 'DHCP pending' : '—')}</span></div>
                  <div><strong>IP Assignment:</strong> {selectedNode.ip_assignment || 'STATIC'}</div>
                  <div><strong>Type:</strong> {selectedNode.device_type}</div>
                  {selectedNode.device_type === 'Router' && (
                    <>
                    <label>Forwarding capacity (Mbps)
                      <input className="form-input" type="number" min="1" step="any"
                        value={selectedNode.simCapacityMbps ?? 1000}
                        onChange={event => {
                          const value = event.target.value;
                          if (value === '' || Number(value) > 0) updateTrafficModel(selectedNode.id, 'simCapacityMbps', value);
                        }} />
                    </label>
                    <label>Queue buffer (frames)
                      <input className="form-input" type="number" min="0" max="10000" step="1"
                        value={selectedNode.simBufferFrames ?? 128}
                        onChange={event => {
                          const value = event.target.value;
                          const frames = Number(value);
                          if (value === '' || (Number.isInteger(frames) && frames >= 0 && frames <= 10000)) {
                            updateTrafficModel(selectedNode.id, 'simBufferFrames', value);
                          }
                        }} />
                    </label>
                    </>
                  )}
                  {selectedNode.device_type === 'Computer' && (
                    <>
                      <label>Traffic demand (Mbps)
                        <input className="form-input" type="number" min="0" step="any"
                          value={selectedNode.simDemandMbps ?? ''}
                          onChange={event => {
                            const value = event.target.value;
                            if (Number(value) >= 0) updateTrafficModel(selectedNode.id, 'simDemandMbps', value);
                          }} />
                      </label>
                      <label>Traffic destination
                        <select className="form-select" value={selectedNode.simDestinationId ?? ''}
                          onChange={event => updateTrafficModel(selectedNode.id, 'simDestinationId', event.target.value)}>
                          <option value="">Choose destination PC</option>
                          {simulation.pcs.filter(pc => String(pc.id) !== String(selectedNode.id)).map(pc =>
                            <option key={pc.id} value={pc.id}>{pc.name}</option>)}
                        </select>
                      </label>
                    </>
                  )}
                  {selectedNode.running_config && (
                    <details>
                      <summary>Imported running configuration</summary>
                      <pre style={{ maxHeight: 300, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{selectedNode.running_config}</pre>
                    </details>
                  )}
                  <div><strong>Location:</strong> {selectedNode.location || '—'}</div>
                  <div>
                    <strong>Degree (Links):</strong>{' '}
                    {(canvasData.edges || []).filter((edge) =>
                      String(edge.source) === String(selectedNode.id) || String(edge.target) === String(selectedNode.id)
                    ).length}
                  </div>
                </div>

                {canvasData.sourceXml || selectedNode.gns3_node_id ? (
                  <>
                    <div className="topology-help" style={{ marginTop: '10px', lineHeight: 1.5 }}>
                      {selectedNode.gns3_node_id
                        ? 'This is a local copy of the GNS3 topology. Edit, remove, and wire it in NETRA; changes here do not alter the GNS3 lab.'
                        : 'Imported Packet Tracer device. Use the simulated PC connectivity panel to check a switched path.'}
                    </div>
                    <div className="topology-device-actions" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px', marginTop: '8px' }}>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => setPktInterfaceDevice(selectedNode)}
                      >
                        <Network size={12} />
                        <span>View Interfaces</span>
                      </button>
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setWireStartNodeId(String(selectedNode.id));
                          showToast('Select the other device on the canvas, then choose cable type and ports.', 'success');
                        }}
                      >
                        <Zap size={12} color="#f59e0b" />
                        <span>Connect Cable</span>
                      </button>
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setEditingDevice(selectedNode);
                          setIsAddEditOpen(true);
                        }}
                      >
                        <Edit2 size={12} />
                        <span>Edit Device</span>
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                          setDeviceToDelete(selectedNode);
                          setIsDeleteOpen(true);
                        }}
                      >
                        <Trash2 size={12} />
                        <span>Remove</span>
                      </button>
                    </div>
                    <button
                      className="btn btn-secondary btn-sm"
                      style={{ width: '100%', marginTop: '6px' }}
                      onClick={() => {
                        setPathSource(String(selectedNode.id));
                        setActiveAlgo('shortest_path');
                      }}
                    >
                      Set as Route Origin
                    </button>
                  </>
                ) : (
                <>
                <div className="topology-device-actions" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px', marginTop: '8px' }}>
                  
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setConnSourcePreselect(String(selectedNode.id));
                      setIsAddConnOpen(true);
                    }}
                    title="Connect this device to another network device"
                  >
                    <Zap size={12} color="#f59e0b" />
                    <span>Connect Cable</span>
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const dev = devices.find((d) => d.id === selectedNode.id);
                      if (dev) {
                        setEditingDevice(dev);
                        setIsAddEditOpen(true);
                      }
                    }}
                    title="Edit device configuration"
                  >
                    <Edit2 size={12} />
                    <span>Edit Device</span>
                  </button>
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() => {
                      const dev = devices.find((d) => d.id === selectedNode.id);
                      if (dev) {
                        setDeviceToDelete(dev);
                        setIsDeleteOpen(true);
                      }
                    }}
                    title="Remove device from network"
                  >
                    <Trash2 size={12} />
                    <span>Remove</span>
                  </button>
                </div>
                <button
                  className="btn btn-secondary btn-sm"
                  style={{ width: '100%', marginTop: '6px' }}
                  onClick={() => {
                    setPathSource(String(selectedNode.id));
                    setActiveAlgo('shortest_path');
                  }}
                >
                  Set as Route Origin
                </button>
                </>
                )}
              </div>
            ) : (
              <div className="topology-card" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>
                <Compass size={24} style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: '13px', fontWeight: 500 }}>Select a device</div>
                <div style={{ fontSize: '11px' }}>Choose a device to view its addresses and interfaces.</div>
              </div>
            )}
            <SimulationPanel nodes={canvasData.nodes || []} edges={canvasData.edges || []} />
            {/* Algorithm Selector Card */}
            <div className="topology-card">
              <div className="topology-card-title">
                <GitGraph size={16} color="var(--accent-blue)" />
                Network analysis
              </div>

              <div className="algo-btn-group">
                <button
                  className={`algo-btn ${activeAlgo === 'shortest_path' ? 'active' : ''}`}
                  onClick={() => handleRunAlgorithm('shortest_path')}
                >
                  Shortest Path
                </button>
                <button
                  className={`algo-btn ${activeAlgo === 'bfs' ? 'active' : ''}`}
                  onClick={() => handleRunAlgorithm('bfs')}
                >
                  BFS Traversal
                </button>
                <button
                  className={`algo-btn ${activeAlgo === 'dfs' ? 'active' : ''}`}
                  onClick={() => handleRunAlgorithm('dfs')}
                >
                  DFS Traversal
                </button>
                <button
                  className={`algo-btn ${activeAlgo === 'components' ? 'active' : ''}`}
                  onClick={() => handleRunAlgorithm('components')}
                >
                  Components
                </button>
                <button
                  className={`algo-btn ${activeAlgo === 'analysis' ? 'active' : ''}`}
                  onClick={() => handleRunAlgorithm('analysis')}
                >
                  Hub Analysis
                </button>
              </div>

              {/* Dynamic Algorithm Inputs */}
              {activeAlgo === 'shortest_path' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Find Dijkstra / Hop-count Path:</div>
                  <select
                    className="form-select"
                    value={pathSource}
                    onChange={(e) => setPathSource(e.target.value)}
                  >
                    <option value="">Select Origin Device...</option>
                    {currentCanvasDevices.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name} ({d.ip_address || (d.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP')})</option>
                    ))}
                  </select>

                  <select
                    className="form-select"
                    value={pathTarget}
                    onChange={(e) => setPathTarget(e.target.value)}
                  >
                    <option value="">Select Destination Device...</option>
                    {currentCanvasDevices.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name} ({d.ip_address || (d.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP')})</option>
                    ))}
                  </select>

                  <button className="btn btn-primary btn-sm" onClick={() => handleRunAlgorithm('shortest_path')}>
                    Compute Shortest Path
                  </button>
                </div>
              )}

              {(activeAlgo === 'bfs' || activeAlgo === 'dfs') && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Select Root Node:</div>
                  <select
                    className="form-select"
                    value={traversalRoot}
                    onChange={(e) => setTraversalRoot(e.target.value)}
                  >
                    <option value="">Choose root device...</option>
                    {currentCanvasDevices.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name} ({d.ip_address || (d.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP')})</option>
                    ))}
                  </select>
                  <button className="btn btn-primary btn-sm" onClick={() => handleRunAlgorithm(activeAlgo)}>
                    Run {activeAlgo.toUpperCase()} Traversal
                  </button>
                </div>
              )}

              {/* Algorithm Output Results Display */}
              {algoResults && (
                <div className="path-box">
                  {activeAlgo === 'shortest_path' && (
                    <>
                      <div style={{ fontWeight: 600, color: algoResults.reachable ? '#facc15' : '#f87171' }}>
                        {algoResults.reachable ? `Path Found: ${algoResults.hop_count} Hops` : 'Unreachable'}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{algoResults.message}</div>
                      {algoResults.path_names && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                          {algoResults.path_names.map((name, i) => (
                            <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <span className="ip-pill" style={{ color: '#facc15' }}>{name}</span>
                              {i < algoResults.path_names.length - 1 && <ArrowRight size={10} color="var(--text-muted)" />}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {(activeAlgo === 'bfs' || activeAlgo === 'dfs') && (
                    <>
                      <div style={{ fontWeight: 600, color: '#38bdf8' }}>
                        {algoResults.method} Visited {algoResults.visited_nodes.length} Nodes
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                        {algoResults.visited_node_names.map((name, i) => (
                          <span key={i} className="ip-pill" style={{ fontSize: '10px' }}>
                            {i + 1}. {name}
                          </span>
                        ))}
                      </div>
                    </>
                  )}

                  {activeAlgo === 'components' && (
                    <>
                      <div style={{ fontWeight: 600, color: algoResults.is_connected ? '#10b981' : '#f59e0b' }}>
                        {algoResults.is_connected ? 'Fully Connected Network' : `${algoResults.total_components} Separate Sub-Networks`}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {algoResults.is_connected
                          ? 'Every device on the current canvas is reachable through the topology links.'
                          : 'Isolated network partitions detected. Use links to bridge partitions.'}
                      </div>
                    </>
                  )}

                  {activeAlgo === 'analysis' && (
                    <>
                      <div style={{ fontWeight: 600, color: '#a855f7' }}>Top Network Hubs</div>
                      {algoResults.hub_nodes.map((nId) => {
                        const dev = currentCanvasDevices.find((d) => String(d.id) === String(nId));
                        return (
                          <div key={nId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                            <span>{dev?.name || `Node ${nId}`}</span>
                            <span style={{ color: 'var(--accent-cyan)' }}>Degree: {algoResults.degrees[nId]}</span>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              )}
            </div>


          </div>
        </div>
      )}

            {activeTab === 'projects' && (
              <ProjectsView
                canvasData={canvasData}
                activeProjectId={activeProjectId}
                defaultName={(pktFilename || 'network-topology').replace(/\.pkt$/i, '')}
                onLoadCanvas={loadNamedCanvas}
                showToast={showToast}
              />
            )}



            {activeTab === 'ipam' && <IPAMView showToast={showToast} />}



            {/* VIEW 3: NETWORK ANALYTICS & TRENDS (PHASE 5) */}
            {activeTab === 'analytics' && (
              <AnalyticsView devices={currentCanvasDevices} simulation={simulation} reachablePeers={reachablePeers} />
            )}

            {/* VIEW: THREAT INVESTIGATION */}
            {activeTab === 'threats' && (
              <ThreatsView showToast={showToast} devices={currentCanvasDevices} />
            )}

            {/* VIEW: AI SECURITY INTELLIGENCE */}
            {activeTab === 'ai_analysis' && (
              <AIAnalysisView
                devices={currentCanvasDevices}
                stats={currentCanvasStats}
                activeAlertCount={activeAlertCount}
                showToast={showToast}
              />
            )}

            {/* VIEW: UNIFIED EVENT LOGS */}
            {activeTab === 'event_logs' && (
              <EventLogsView
                devices={currentCanvasDevices}
                showToast={showToast}
              />
            )}

            {/* VIEW: IP INTELLIGENCE */}
            {activeTab === 'ip_intel' && (
              <IPIntelligenceView
                devices={currentCanvasDevices}
                topologyData={canvasData}
              />
            )}

            {/* VIEW 4: FAULTS & ALERTS (PHASE 5) */}
            {activeTab === 'alerts' && (
              <AlertsView
                showToast={showToast}
                devices={currentCanvasDevices}
                onRefreshCount={fetchAlertCount}
              />
            )}

            {/* VIEW 5: NETWORK REPORTS & AUDITS (PHASE 6) */}
            {activeTab === 'reports' && (
              <ReportsView showToast={showToast} devices={currentCanvasDevices} topologyData={canvasData} />
            )}

            {/* VIEW 6: PLATFORM SETTINGS */}
            {activeTab === 'settings' && (
              <SettingsView
                currentUser={currentUser}
                showToast={showToast}
              />
            )}
        </div>
      </main>

      {pingReport && (
        <div className="modal-overlay" onClick={() => setPingReport(null)}>
          <section className="topology-card" role="dialog" aria-modal="true" aria-label={pingReport.title}
            style={{ width: 'min(720px, 90vw)', maxHeight: '80vh', overflow: 'auto' }}
            onClick={event => event.stopPropagation()}>
            <h2>{pingReport.title}</h2>
            <p>{pingReport.results.length
              ? `${pingReport.results.filter(result => result.detail.startsWith('Reply in simulation:')).length} of ${pingReport.results.length} PC pairs reachable`
              : 'Add at least two PCs to run a simulated ping.'}</p>
            <ul>{pingReport.results.map(result => (
              <li key={result.key}><strong>{result.source} → {result.target}</strong> · {result.detail}</li>
            ))}</ul>
            <button autoFocus className="btn btn-secondary btn-sm" onClick={() => setPingReport(null)}
              onKeyDown={event => { if (event.key === 'Escape') setPingReport(null); }}>Close</button>
          </section>
        </div>
      )}

      {/* MODAL: AUTHENTICATION & RBAC (PHASE 6) */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        currentUser={currentUser}
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          fetchData(false);
          fetchAlertCount();
        }}
        onLogout={() => {
          setCurrentUser(null);
          fetchData(false);
        }}
        showToast={showToast}
      />

      {/* MODAL: ADD / EDIT DEVICE (PHASE 1 & PHASE 3 SNMP CREDENTIALS) */}
      {isAddEditOpen && (
        <DeviceFormModal
          device={editingDevice}
          knownDevices={devices}
          canvasDevices={currentCanvasDevices}
          activeProjectId={activeProjectId}
          onClose={() => setIsAddEditOpen(false)}
          onSuccess={(saved) => {
            setIsAddEditOpen(false);
            showToast(`Device "${saved.name}" saved successfully.`);
            if (isPersistedDeviceNode(saved)) {
              fetchData(false);
              fetchTopology();
            }
            setCanvasData((prev) => {
              const currentNodes = prev.nodes || [];
              const existingNode = currentNodes.find((node) => String(node.id) === String(saved.id));
              const nodes = existingNode
                ? currentNodes.map((node) => String(node.id) === String(saved.id)
                  ? { ...node, ...saved, x: node.x, y: node.y }
                  : node)
                : [saved, ...currentNodes];
              const edges = (prev.edges || []).map((edge) => ({
                ...edge,
                source_name: String(edge.source) === String(saved.id) ? saved.name : edge.source_name,
                target_name: String(edge.target) === String(saved.id) ? saved.name : edge.target_name,
              }));
              return { ...prev, nodes, edges, total_nodes: nodes.length };
            });
            setSelectedNode((previous) => previous && String(previous.id) === String(saved.id) ? saved : previous);
            setEditingDevice(null);
          }}
        />
      )}

      {/* MODAL: ADD MANUAL TOPOLOGY LINK (PHASE 4) */}
      {isAddConnOpen && (
        <ManualConnectionModal
          devices={currentCanvasDevices}
          initialSourceId={connSourcePreselect}
          onClose={() => {
            setIsAddConnOpen(false);
            setConnSourcePreselect('');
          }}
          onSuccess={(connection) => {
            setIsAddConnOpen(false);
            setConnSourcePreselect('');
            showToast('Manual connection created successfully.');
            const edge = {
              id: connection.id,
              source: connection.source_device_id,
              target: connection.target_device_id,
              source_name: connection.source_device_name,
              target_name: connection.target_device_name,
              local_interface: connection.local_interface,
              remote_interface: connection.remote_interface,
              cable_type: connection.cable_type || 'AUTO',
              discovery_source: connection.discovery_source || 'MANUAL',
              status: connection.status || 'ACTIVE',
            };
            setCanvasData((prev) => {
              const existingIndex = (prev.edges || []).findIndex((item) => String(item.id) === String(edge.id));
              const edges = [...(prev.edges || [])];
              if (existingIndex >= 0) edges[existingIndex] = edge;
              else edges.push(edge);
              return { ...prev, edges, total_edges: edges.length };
            });
            fetchTopology();
            fetchData(false);
          }}
        />
      )}

      {/* MODAL: TOPOLOGY CHANGES AUDIT LOG (PHASE 4) */}
      {isChangesOpen && (
        <div className="modal-overlay" onClick={() => setIsChangesOpen(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <History size={18} color="var(--accent-cyan)" />
                Topology Mutation History
              </div>
              <button onClick={() => setIsChangesOpen(false)} style={{ color: 'var(--text-muted)' }}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ maxHeight: '400px', overflowY: 'auto' }}>
              {topologyChanges.length === 0 ? (
                <div className="state-container" style={{ padding: '24px' }}>
                  <div className="state-desc">No topology change events recorded yet.</div>
                </div>
              ) : (
                <div className="history-list">
                  {topologyChanges.map((change) => (
                    <div key={change.id} className="history-item">
                      <div>
                        <div style={{ fontWeight: 600, color: '#ffffff' }}>{change.change_type}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{change.description}</div>
                      </div>
                      <div className="history-time">{new Date(change.detected_at).toLocaleTimeString()}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setIsChangesOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PHASE 2 ICMP HISTORY */}
      {historyDevice && (
        <div className="modal-overlay" onClick={() => setHistoryDevice(null)}>
          <div className="modal-content wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <History size={18} color="var(--accent-cyan)" />
                ICMP Ping History: {historyDevice.name} ({historyDevice.ip_address})
              </div>
              <button onClick={() => setHistoryDevice(null)} style={{ color: 'var(--text-muted)' }}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              {loadingHistory ? (
                <div className="state-container" style={{ padding: '30px' }}>
                  <div className="spinner"></div>
                  <div className="state-desc">Loading historical ping records...</div>
                </div>
              ) : historyLogs.length === 0 ? (
                <div className="state-container" style={{ padding: '30px' }}>
                  <Clock size={28} className="state-icon" />
                  <div className="state-title">No history recorded yet</div>
                </div>
              ) : (
                <div className="history-list">
                  {historyLogs.map((log) => (
                    <div key={log.id} className="history-item">
                      <div className="history-item-left">
                        {log.status === 'ONLINE' ? (
                          <span className="badge badge-online">ONLINE</span>
                        ) : (
                          <span className="badge badge-unreachable">UNREACHABLE</span>
                        )}
                        <span style={{ color: '#ffffff', fontWeight: 500 }}>
                          {log.latency_ms !== null ? `${log.latency_ms.toFixed(1)} ms` : '—'}
                        </span>
                        {log.details && (
                          <span style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                            ({log.details})
                          </span>
                        )}
                      </div>
                      <div className="history-time">
                        {new Date(log.checked_at).toLocaleTimeString()} ({new Date(log.checked_at).toLocaleDateString()})
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setHistoryDevice(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {isNewCanvasPromptOpen && (
        <div className="modal-overlay" onClick={(event) => {
          if (event.target === event.currentTarget && !isSavingNewCanvas) setIsNewCanvasPromptOpen(false);
        }}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="new-canvas-title">
            <div className="modal-header">
              <div className="modal-title" id="new-canvas-title">Start a New Canvas?</div>
              <button
                type="button"
                onClick={() => setIsNewCanvasPromptOpen(false)}
                disabled={isSavingNewCanvas}
                aria-label="Close"
                style={{ color: 'var(--text-muted)' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '13px', lineHeight: 1.6 }}>
                This canvas has {(canvasData.nodes || []).length} devices and {(canvasData.edges || []).length} cables. Save it as a Packet Tracer file first, discard it, or cancel and keep working.
              </p>
              <div className="form-group">
                <label className="form-label" htmlFor="new-canvas-pkt-name">Packet Tracer file name</label>
                <input
                  id="new-canvas-pkt-name"
                  className="form-input"
                  value={newCanvasFilename}
                  onChange={(event) => setNewCanvasFilename(event.target.value)}
                  placeholder="network-topology"
                  disabled={isSavingNewCanvas}
                />
                <div className="form-hint">The .pkt extension will be added automatically.</div>
              </div>
            </div>
            <div className="modal-footer" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setIsNewCanvasPromptOpen(false)}
                disabled={isSavingNewCanvas}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setIsNewCanvasPromptOpen(false);
                  clearCanvasForNewProject();
                  showToast('Started a new empty canvas. The previous canvas was discarded.', 'success');
                }}
                disabled={isSavingNewCanvas}
              >
                Discard & Start New
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveAndStartNewCanvas}
                disabled={isSavingNewCanvas}
              >
                <FilePlus2 size={14} />
                {isSavingNewCanvas ? 'Saving .pkt…' : 'Save .pkt & Start New'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE CONFIRMATION */}
      {isDeleteOpen && deviceToDelete && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <div className="modal-title" style={{ color: '#f87171', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert size={18} />
                {isPersistedDeviceNode(deviceToDelete) && !pendingDeviceCreatesRef.current.has(deviceToDelete.id) ? 'Delete Network Device' : 'Remove Canvas Device'}
              </div>
              <button onClick={() => setIsDeleteOpen(false)} style={{ color: 'var(--text-muted)' }}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '14px', color: 'var(--text-primary)' }}>
                Are you sure you want to remove <strong>{deviceToDelete.name}</strong> ({deviceToDelete.ip_address || 'no IP'})?
              </p>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                {isPersistedDeviceNode(deviceToDelete) && !pendingDeviceCreatesRef.current.has(deviceToDelete.id)
                  ? 'This permanently deletes the saved device and its historical monitoring data.'
                  : 'This removes the device and its cables from the current Packet Tracer canvas. Save the .pkt file to keep this change.'}
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => { setIsDeleteOpen(false); setDeviceToDelete(null); }}>
                Cancel
              </button>
              <button
                className="btn btn-danger"
                onClick={async () => {
                  const removingDevice = deviceToDelete;
                  const persisted = isPersistedDeviceNode(removingDevice) && !pendingDeviceCreatesRef.current.has(removingDevice.id);
                  try {
                    if (persisted) await api.deleteDevice(removingDevice.id);
                    if (persisted) {
                      fetchData(false);
                      fetchTopology();
                      showToast(`Device "${removingDevice.name}" deleted permanently.`);
                    } else {
                      showToast(`Device "${removingDevice.name}" removed from this canvas.`);
                    }
                    setIsDeleteOpen(false);
                    setDeviceToDelete(null);
                    setCanvasData((prev) => {
                      const nodes = (prev.nodes || []).filter((node) => String(node.id) !== String(removingDevice.id));
                      const edges = (prev.edges || []).filter((edge) => (
                        String(edge.source) !== String(removingDevice.id)
                        && String(edge.target) !== String(removingDevice.id)
                      ));
                      return { ...prev, nodes, edges, total_nodes: nodes.length, total_edges: edges.length };
                    });
                    if (String(selectedNode?.id) === String(removingDevice.id)) setSelectedNode(null);
                  } catch (err) {
                    showToast(err.message || 'Could not remove this device.', 'error');
                  }
                }}
              >
                <Trash2 size={14} />
                <span>{isPersistedDeviceNode(deviceToDelete) && !pendingDeviceCreatesRef.current.has(deviceToDelete.id) ? 'Delete Permanently' : 'Remove from Canvas'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// Modal: Manual Connection Creator (Phase 4)
// ==========================================
function ManualConnectionModal({ devices, initialSourceId, onClose, onSuccess }) {
  const [sourceId, setSourceId] = useState(initialSourceId || '');
  const [targetId, setTargetId] = useState('');
  const [localIf, setLocalIf] = useState('Gig0/1');
  const [remoteIf, setRemoteIf] = useState('Gig0/1');
  const [cableType, setCableType] = useState('AUTO');
  const [weight, setWeight] = useState(1.0);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const sourceDevice = devices.find((device) => String(device.id) === String(sourceId));
  const targetDevice = devices.find((device) => String(device.id) === String(targetId));
  const sourcePortOptions = useMemo(() => getDevicePortOptions(sourceDevice), [sourceDevice]);
  const targetPortOptions = useMemo(() => getDevicePortOptions(targetDevice), [targetDevice]);

  useEffect(() => {
    if (!sourcePortOptions.includes(localIf)) setLocalIf(sourcePortOptions[0] || '');
  }, [sourcePortOptions, localIf]);

  useEffect(() => {
    if (!targetPortOptions.includes(remoteIf)) setRemoteIf(targetPortOptions[0] || '');
  }, [targetPortOptions, remoteIf]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!sourceId || !targetId) {
      setError('Both source and target devices are required.');
      return;
    }
    if (sourceId === targetId) {
      setError('Source and target must be distinct devices.');
      return;
    }

    setSubmitting(true);
    try {
      const connection = await api.createTopologyConnection({
        source_device_id: parseInt(sourceId, 10),
        target_device_id: parseInt(targetId, 10),
        local_interface: localIf,
        remote_interface: remoteIf,
        cable_type: cableType,
        link_weight: parseFloat(weight) || 1.0,
        discovery_source: 'MANUAL',
      });
      onSuccess(connection);
    } catch (err) {
      setError(err.message || 'Failed to create connection');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Zap size={18} color="#f59e0b" />
            <span>Connect Cisco Equipment (Cable)</span>
          </div>
          <button onClick={onClose} style={{ color: 'var(--text-muted)' }}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {error && <div className="alert-banner">{error}</div>}

            <div className="form-group">
              <label className="form-label">Cable Type</label>
              <select className="form-select" value={cableType} onChange={(e) => setCableType(e.target.value)}>
                {CABLE_TYPES.map((cable) => <option key={cable.value} value={cable.value}>{cable.label}</option>)}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Source Device *</label>
              <select className="form-select" value={sourceId} onChange={(e) => setSourceId(e.target.value)} required>
                <option value="">Select source equipment...</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.device_type} · {d.ip_address})</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Target Device *</label>
              <select className="form-select" value={targetId} onChange={(e) => setTargetId(e.target.value)} required>
                <option value="">Select target equipment...</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.device_type} · {d.ip_address})</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="form-group">
                <label className="form-label">Local Port / Interface</label>
                <select className="form-select" value={localIf} onChange={(e) => setLocalIf(e.target.value)}>
                  {sourcePortOptions.map((port) => <option key={port} value={port}>{port}</option>)}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Remote Port / Interface</label>
                <select className="form-select" value={remoteIf} onChange={(e) => setRemoteIf(e.target.value)}>
                  {targetPortOptions.map((port) => <option key={port} value={port}>{port}</option>)}
                </select>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Metric Weight / Metric Cost</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                className="form-input"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Connecting...' : 'Connect Cable'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ==========================================
// Modal: Add / Edit Device (Phases 1 & 3)
// ==========================================
function DeviceFormModal({ device, knownDevices, canvasDevices, activeProjectId, onClose, onSuccess }) {
  const isEdit = Boolean(device && device.id);
  const isPersistedDevice = isEdit
    && Number.isSafeInteger(Number(device.id))
    && Number(device.id) > 0
    && Number(device.id) < 1000000000;
  const isImportedPktNode = Boolean(device?.pkt_original_name);
  const modalDeviceTypes = device?.device_type === 'Firewall' ? [...DEVICE_TYPES, 'Firewall'] : DEVICE_TYPES;
  const [ipAssignment, setIpAssignment] = useState(device?.ip_assignment || (device ? 'STATIC' : 'DHCP'));
  const [nameManuallyEdited, setNameManuallyEdited] = useState(Boolean(device?.name));
  const dhcpAddress = nextAvailableIpv4([
    ...(knownDevices || []).filter((item) => String(item.id) !== String(device?.id)),
    ...(canvasDevices || []).filter((item) => String(item.id) !== String(device?.id)),
  ].map((item) => item.ip_address));
  const [formData, setFormData] = useState({
    name: device?.name || nextCanvasDeviceName('Server', canvasDevices),
    ip_address: device ? (device.ip_address || '') : dhcpAddress,
    device_type: device?.device_type || 'Server',
    location: device?.location || '',
    description: device?.description || '',
    monitoring_enabled: device ? device.monitoring_enabled : true,
    // Phase 3 SNMP fields
    snmp_enabled: device ? device.snmp_enabled : true,
    snmp_version: device?.snmp_version || 'v2c',
    snmp_port: device?.snmp_port || 161,
    snmp_community: device?.snmp_community || 'public',
    snmp_v3_user: device?.snmp_v3_user || '',
    snmp_v3_auth_key: device?.snmp_v3_auth_key || '',
    snmp_v3_priv_key: device?.snmp_v3_priv_key || '',
    snmp_v3_auth_proto: device?.snmp_v3_auth_proto || 'SHA',
    snmp_v3_priv_proto: device?.snmp_v3_priv_proto || 'AES',
  });

  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [showSnmpConfig, setShowSnmpConfig] = useState(false);
  const requiresStaticIp = ipAssignment === 'STATIC'
    && (!isImportedPktNode || Boolean(device?.ip_address || formData.ip_address));

  const validateIpv4Client = (ip) => {
    const parts = ip.trim().split('.');
    if (parts.length !== 4) return false;
    return parts.every((p) => {
      if (!/^\d+$/.test(p)) return false;
      const n = parseInt(p, 10);
      return n >= 0 && n <= 255 && p === String(n);
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError('Device name is required.');
      return;
    }
    const assignedIp = ipAssignment === 'DHCP'
      ? ''
      : formData.ip_address;
    if ((requiresStaticIp && !assignedIp) || (assignedIp && !validateIpv4Client(assignedIp))) {
      setFormError('Please enter a valid IPv4 address (e.g. 192.168.1.1).');
      return;
    }
    const uniquenessScope = isImportedPktNode ? (canvasDevices || []) : [...(knownDevices || []), ...(canvasDevices || [])];
    const duplicateIp = Boolean(assignedIp) && uniquenessScope.some((item) => (
      String(item.id) !== String(device?.id) && item.ip_address === assignedIp
    ));
    if (duplicateIp) {
      setFormError('That IP address is already in use on this canvas. Choose another address.');
      return;
    }
    const duplicateName = uniquenessScope.some((item) => (
      String(item.id) !== String(device?.id)
      && String(item.name || '').trim().toLowerCase() === formData.name.trim().toLowerCase()
    ));
    if (duplicateName) {
      setFormError('A device with that name already exists on this canvas. Choose another name.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        ...formData,
        ip_address: assignedIp,
        ...(!isEdit ? { project_id: activeProjectId || undefined } : {}),
      };
      let saved;
      if (isPersistedDevice) {
        saved = await api.updateDevice(device.id, payload);
      } else if (isEdit) {
        saved = { ...device, ...payload };
      } else {
        saved = { ...payload, id: 'sim:' + crypto.randomUUID(), status: 'UNKNOWN' };
      }
      onSuccess({ ...(device || {}), ...saved, ip_assignment: ipAssignment });
    } catch (err) {
      setFormError(err.message || 'An error occurred while saving.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <div className="modal-title">
            {isEdit
              ? `Edit Device — ${device.name}`
              : `Provision Equipment — Cisco ${formData.device_type === 'Router' ? '2901 Router' : formData.device_type === 'Switch' ? '2960 Switch' : formData.device_type || 'Device'}`}
          </div>
          <button onClick={onClose} style={{ color: 'var(--text-muted)' }}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {formError && <div className="alert-banner">{formError}</div>}

            <div className="form-group">
              <label className="form-label">Device Name *</label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. Core-Router-01, Dist-Switch"
                value={formData.name}
                onChange={(e) => {
                  setNameManuallyEdited(true);
                  setFormData({ ...formData, name: e.target.value });
                }}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label">IP Assignment</label>
              <select
                className="form-select"
                value={ipAssignment}
                onChange={(e) => setIpAssignment(e.target.value)}
              >
                <option value="DHCP">DHCP · Automatic</option>
                <option value="STATIC">Manual · Static IP</option>
              </select>
              {ipAssignment === 'DHCP' && (
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '5px' }}>
                  A connected router with a matching DHCP pool supplies the simulated address.
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">
                IPv4 Address {ipAssignment === 'DHCP' ? '(automatic)' : requiresStaticIp ? '*' : '(optional)'}
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. 192.168.1.1"
                value={ipAssignment === 'DHCP'
                  ? ''
                  : formData.ip_address}
                readOnly={ipAssignment === 'DHCP'}
                onChange={(e) => setFormData({ ...formData, ip_address: e.target.value })}
                required={requiresStaticIp}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Device Type *</label>
              <select
                className="form-select"
                value={formData.device_type}
                disabled={isImportedPktNode}
                onChange={(e) => setFormData((prev) => ({
                  ...prev,
                  device_type: e.target.value,
                  ...(!nameManuallyEdited ? { name: nextCanvasDeviceName(e.target.value, canvasDevices) } : {}),
                }))}
              >
                {modalDeviceTypes.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              {isImportedPktNode && (
                <div className="form-hint">The imported hardware model stays as defined in the .pkt. Remove it and add a different model to replace the hardware.</div>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">Location (Optional)</label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. Rack 4B, Data Center 1"
                value={formData.location}
                onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Description / Notes (Optional)</label>
              <textarea
                className="form-textarea"
                placeholder="Operational purpose, connected subnets..."
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              />
            </div>

            <label className="form-checkbox">
              <input
                type="checkbox"
                checked={formData.monitoring_enabled}
                onChange={(e) => setFormData({ ...formData, monitoring_enabled: e.target.checked })}
              />
              <span>Enable automated ICMP ping monitoring</span>
            </label>

            {/* Phase 3: SNMP Configuration Accordion */}
            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '10px' }}>
              <button
                type="button"
                style={{ fontSize: '13px', color: 'var(--accent-cyan)', display: 'flex', alignItems: 'center', gap: '6px' }}
                onClick={() => setShowSnmpConfig(!showSnmpConfig)}
              >
                <Sliders size={14} />
                <span>{showSnmpConfig ? 'Hide SNMP Configuration' : 'Configure SNMP Credentials & Version'}</span>
              </button>

              {showSnmpConfig && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
                  <label className="form-checkbox">
                    <input
                      type="checkbox"
                      checked={formData.snmp_enabled}
                      onChange={(e) => setFormData({ ...formData, snmp_enabled: e.target.checked })}
                    />
                    <span>Enable SNMP Resource Polling</span>
                  </label>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div className="form-group">
                      <label className="form-label">SNMP Version</label>
                      <select
                        className="form-select"
                        value={formData.snmp_version}
                        onChange={(e) => setFormData({ ...formData, snmp_version: e.target.value })}
                      >
                        <option value="v2c">SNMPv2c (Community)</option>
                        <option value="v3">SNMPv3 (USM Security)</option>
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Port</label>
                      <input
                        type="number"
                        className="form-input"
                        value={formData.snmp_port}
                        onChange={(e) => setFormData({ ...formData, snmp_port: parseInt(e.target.value, 10) || 161 })}
                      />
                    </div>
                  </div>

                  {formData.snmp_version === 'v2c' ? (
                    <div className="form-group">
                      <label className="form-label">Community String</label>
                      <input
                        type="password"
                        className="form-input"
                        placeholder="public"
                        value={formData.snmp_community}
                        onChange={(e) => setFormData({ ...formData, snmp_community: e.target.value })}
                      />
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div className="form-group">
                        <label className="form-label">SNMPv3 Security Username</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="e.g. netra_admin"
                          value={formData.snmp_v3_user}
                          onChange={(e) => setFormData({ ...formData, snmp_v3_user: e.target.value })}
                        />
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                        <div className="form-group">
                          <label className="form-label">Auth Key (Password)</label>
                          <input
                            type="password"
                            className="form-input"
                            value={formData.snmp_v3_auth_key}
                            onChange={(e) => setFormData({ ...formData, snmp_v3_auth_key: e.target.value })}
                          />
                        </div>
                        <div className="form-group">
                          <label className="form-label">Priv Key (Encryption)</label>
                          <input
                            type="password"
                            className="form-input"
                            value={formData.snmp_v3_priv_key}
                            onChange={(e) => setFormData({ ...formData, snmp_v3_priv_key: e.target.value })}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving...' : isEdit ? 'Update Device' : 'Place on Topology'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
