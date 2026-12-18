const API_BASE = window.netraDesktop?.apiBaseUrl || '/api';

async function request(url, options = {}) {
  const token = localStorage.getItem('netra_token');
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const errorMsg = data?.detail || `Request failed with status ${res.status}`;
    const error = new Error(errorMsg);
    error.status = res.status;
    error.data = data;
    throw error;
  }

  return data;
}

export const api = {
  // Phase 1: Device Management
  getDevices: (search = '', deviceType = '', projectId = null, scope = 'all') => {
    const params = new URLSearchParams();
    if (search) params.append('search', search);
    if (deviceType && deviceType !== 'all') params.append('device_type', deviceType);
    if (projectId) params.append('project_id', projectId);
    else if (scope === 'unassigned') params.append('unassigned_only', 'true');
    return request(`/devices?${params.toString()}`);
  },

  getDevice: (id) => request(`/devices/${id}`),

  getStats: () => request('/devices/stats'),

  createDevice: (payload) =>
    request('/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDevice: (id, payload) =>
    request(`/devices/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteDevice: (id) =>
    request(`/devices/${id}`, {
      method: 'DELETE',
    }),

  // Phase 2: ICMP Monitoring
  checkDeviceNow: (id) =>
    request(`/monitoring/check/${id}`, {
      method: 'POST',
    }),

  checkIpAddresses: (ipAddresses) =>
    request('/monitoring/check-ips', {
      method: 'POST',
      body: JSON.stringify(ipAddresses),
    }),

  checkAllDevices: () =>
    request('/monitoring/check-all', {
      method: 'POST',
    }),

  getDeviceHistory: (id, limit = 20) =>
    request(`/monitoring/history/${id}?limit=${limit}`),

  // Phase 3: SNMP Monitoring & Resource Analysis
  getDeviceSnmp: (id) => request(`/snmp/device/${id}`),

  pollDeviceSnmp: (id) =>
    request(`/snmp/poll/${id}`, {
      method: 'POST',
    }),

  pollAllSnmp: () =>
    request('/snmp/poll-all', {
      method: 'POST',
    }),

  getDeviceInterfaces: (id) => request(`/snmp/interfaces/${id}`),

  getDeviceResourceMetrics: (id, limit = 50) =>
    request(`/snmp/metrics/${id}?limit=${limit}`),

  getInterfaceMetrics: (interfaceId, limit = 50) =>
    request(`/snmp/interfaces/${interfaceId}/metrics?limit=${limit}`),

  // Phase 4: Topology & Graph Analysis
  getTopology: () => request('/topology'),

  importTopologyPkt: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const token = localStorage.getItem('netra_token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(`${API_BASE}/topology/pkt/import`, { method: 'POST', headers, body: formData });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.detail || `Request failed with status ${res.status}`);
    }
    return data;
  },

  exportTopologyPkt: async (project) => {
    const token = localStorage.getItem('netra_token');
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${API_BASE}/topology/pkt/export`, {
      method: 'POST',
      headers,
      body: JSON.stringify(project),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.detail || `Request failed with status ${res.status}`);
    }
    return res.blob();
  },

  getTopologyConnections: () => request('/topology/connections'),

  createTopologyConnection: (payload) =>
    request('/topology/connections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteTopologyConnection: (id) =>
    request(`/topology/connections/${id}`, {
      method: 'DELETE',
    }),

  getDeviceNeighbors: (id) => request(`/topology/neighbors/${id}`),

  traverseTopology: (startId, method = 'bfs') =>
    request(`/topology/traverse?start_id=${startId}&method=${method}`),

  findTopologyPath: (sourceId, targetId, useWeight = false) =>
    request(`/topology/path?source_id=${sourceId}&target_id=${targetId}&use_weight=${useWeight}`),

  getTopologyComponents: () => request('/topology/components'),

  getTopologyAnalysis: () => request('/topology/analysis'),

  getTopologyChanges: (limit = 100) =>
    request(`/topology/changes?limit=${limit}`),

  // Phase 7: Named workspaces and versioned canvas snapshots
  getProjects: () => request('/projects'),
  getProject: (id) => request(`/projects/${id}`),
  bindProjectDevices: (id, deviceIds) => request(`/projects/${id}/devices`, { method: 'PUT', body: JSON.stringify({ device_ids: deviceIds }) }),
  createProject: (payload) => request('/projects', { method: 'POST', body: JSON.stringify(payload) }),
  renameProject: (id, payload) => request(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteProject: (id) => request(`/projects/${id}`, { method: 'DELETE' }),
  getProjectSnapshots: (id) => request(`/projects/${id}/snapshots`),
  getProjectSnapshot: (projectId, snapshotId) => request(`/projects/${projectId}/snapshots/${snapshotId}`),
  createProjectSnapshot: (id, payload) => request(`/projects/${id}/snapshots`, { method: 'POST', body: JSON.stringify(payload) }),
  setProjectGns3Link: (id, gns3ProjectId) => request(`/projects/${id}/gns3`, {
    method: 'PUT', body: JSON.stringify({ gns3_project_id: gns3ProjectId }),
  }),

  // Phase 7: IP address management and VLAN intent
  getIpamSummary: () => request('/ipam/summary'),
  getVlans: () => request('/ipam/vlans'),
  createVlan: (payload) => request('/ipam/vlans', { method: 'POST', body: JSON.stringify(payload) }),
  deleteVlan: (id) => request(`/ipam/vlans/${id}`, { method: 'DELETE' }),
  getSubnets: () => request('/ipam/subnets'),
  createSubnet: (payload) => request('/ipam/subnets', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSubnet: (id) => request(`/ipam/subnets/${id}`, { method: 'DELETE' }),
  getSubnetAddresses: (id) => request(`/ipam/subnets/${id}/addresses`),
  reserveIpAddress: (subnetId, payload) => request(`/ipam/subnets/${subnetId}/addresses`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteIpReservation: (id) => request(`/ipam/addresses/${id}`, { method: 'DELETE' }),
  getPortVlanConfigs: () => request('/ipam/ports'),
  savePortVlanConfig: (payload) => request('/ipam/ports', { method: 'PUT', body: JSON.stringify(payload) }),
  deletePortVlanConfig: (id) => request(`/ipam/ports/${id}`, { method: 'DELETE' }),

  // Read-only GNS3 controller integration; imports never modify the remote lab.
  getGns3Status: () => request('/integrations/gns3/status'),
  getGns3Projects: () => request('/integrations/gns3/projects'),
  getGns3Topology: (id) => request(`/integrations/gns3/projects/${encodeURIComponent(id)}/topology`),

  discoverTopology: (projectId = null) =>
    request('/topology/discover' + (projectId ? '?project_id=' + encodeURIComponent(projectId) : ''), {
      method: 'POST',
    }),
  scanSubnet: (cidr) => request('/discovery/subnets/scan', {
    method: 'POST', body: JSON.stringify({ cidr }),
  }),

  // On-demand host diagnostics run from the NETRA computer.
  lookupDns: (host) => request('/diagnostics/dns', { method: 'POST', body: JSON.stringify({ host }) }),
  checkTcpPort: (host, port) => request('/diagnostics/tcp', { method: 'POST', body: JSON.stringify({ host, port: Number(port) }) }),
  traceRoute: (host) => request('/diagnostics/trace', { method: 'POST', body: JSON.stringify({ host }) }),

  // Phase 5: Alerts & Fault Detection
  getAlerts: (params = {}) => {
    const q = new URLSearchParams();
    if (params.state) q.append('state', params.state);
    if (params.severity) q.append('severity', params.severity);
    if (params.device_id) q.append('device_id', params.device_id);
    if (params.alert_type) q.append('alert_type', params.alert_type);
    if (params.is_anomaly !== undefined) q.append('is_anomaly', params.is_anomaly);
    if (params.limit) q.append('limit', params.limit);
    return request(`/alerts?${q.toString()}`);
  },

  getAlertStats: () => request('/alerts/stats'),

  getAlert: (id) => request(`/alerts/${id}`),

  createAlert: (payload) =>
    request('/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  acknowledgeAlert: (id) =>
    request(`/alerts/${id}/acknowledge`, {
      method: 'POST',
    }),

  resolveAlert: (id) =>
    request(`/alerts/${id}/resolve`, {
      method: 'POST',
    }),

  deleteAlert: (id) =>
    request(`/alerts/${id}`, {
      method: 'DELETE',
    }),

  silenceAlert: (id, durationMinutes, reason = '') => request(`/alerts/${id}/silence`, {
    method: 'POST',
    body: JSON.stringify({ duration_minutes: durationMinutes, reason }),
  }),
  unsilenceAlert: (id) => request(`/alerts/${id}/silence`, { method: 'DELETE' }),
  getAlertDeliveryStatus: () => request('/alerts/delivery-status'),
  getAlertDeliverySettings: () => request('/alerts/delivery-settings'),
  saveAlertDeliverySettings: (payload) => request('/alerts/delivery-settings', { method: 'PUT', body: JSON.stringify(payload) }),
  testAlertDelivery: (channel) => request('/alerts/delivery-settings/test', { method: 'POST', body: JSON.stringify({ channel }) }),
  getAlertDeliveries: (limit = 25) => request(`/alerts/deliveries?limit=${limit}`),

  getTelemetryStatus: () => request('/telemetry/status'),
  getTelemetryEvents: (params = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== null && value !== '') q.append(key, value); });
    return request(`/telemetry/events?${q.toString()}`);
  },
  getFlowSummary: (hours = 24) => request(`/telemetry/flows/summary?hours=${hours}`),

  getConfigBackupDevices: (deviceIds = []) => {
    if (!deviceIds.length) return Promise.resolve([]);
    const q = new URLSearchParams();
    deviceIds.forEach((id) => q.append('device_ids', id));
    return request(`/config-backups/devices?${q.toString()}`);
  },
  getConfigSnapshots: (deviceId) => request(`/config-backups/devices/${deviceId}`),
  getConfigSnapshot: (deviceId, snapshotId) => request(`/config-backups/devices/${deviceId}/snapshots/${snapshotId}`),
  createConfigSnapshot: (deviceId, payload) => request(`/config-backups/devices/${deviceId}`, {
    method: 'POST', body: JSON.stringify(payload),
  }),
  getSshBackupSettings: (deviceId) => request(`/config-backups/devices/${deviceId}/ssh-settings`),
  saveSshBackupSettings: (deviceId, payload) => request(`/config-backups/devices/${deviceId}/ssh-settings`, { method: 'PUT', body: JSON.stringify(payload) }),
  testSshBackup: (deviceId) => request(`/config-backups/devices/${deviceId}/ssh-test`, { method: 'POST' }),
  runSshBackup: (deviceId) => request(`/config-backups/devices/${deviceId}/ssh-backup`, { method: 'POST' }),
  compareConfigSnapshots: (deviceId, leftId, rightId) => request(`/config-backups/devices/${deviceId}/compare?left_id=${leftId}&right_id=${rightId}`),
  markConfigSnapshotGood: (deviceId, snapshotId) => request(`/config-backups/devices/${deviceId}/${snapshotId}/mark-last-known-good`, { method: 'POST' }),
  downloadRestoreCandidate: async (deviceId) => {
    const token = localStorage.getItem('netra_token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(`${API_BASE}/config-backups/devices/${deviceId}/restore-candidate`, { headers });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.detail || `Request failed with status ${res.status}`);
    }
    return { blob: await res.blob(), filename: res.headers.get('content-disposition')?.match(/filename="?([^";]+)"?/i)?.[1] || 'restore-candidate.txt' };
  },

  evaluateFaults: (autoGenerate = true) =>
    request(`/faults/evaluate?auto_generate_alerts=${autoGenerate}`),

  evaluateDeviceFaults: (id, autoGenerate = true) =>
    request(`/faults/device/${id}?auto_generate_alerts=${autoGenerate}`),

  getFaultThresholds: () => request('/faults/thresholds'),

  // Phase 5: Network Analytics
  getAnalyticsSummary: (deviceIds = null) => {
    const q = new URLSearchParams();
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request('/analytics/summary' + (q.size ? '?' + q.toString() : ''));
  },

  getAvailabilityTrends: (hours = 24, deviceId = null, deviceIds = null) => {
    const q = new URLSearchParams({ hours });
    if (deviceId) q.append('device_id', deviceId);
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request(`/analytics/availability?${q.toString()}`);
  },

  getLatencyTrends: (hours = 24, deviceId = null, deviceIds = null) => {
    const q = new URLSearchParams({ hours });
    if (deviceId) q.append('device_id', deviceId);
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request(`/analytics/latency?${q.toString()}`);
  },

  getPacketLossStats: (hours = 24, deviceIds = null) => {
    const q = new URLSearchParams({ hours });
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request('/analytics/packet-loss?' + q.toString());
  },

  getBandwidthTrends: (hours = 24, deviceId = null, deviceIds = null) => {
    const q = new URLSearchParams({ hours });
    if (deviceId) q.append('device_id', deviceId);
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request(`/analytics/bandwidth?${q.toString()}`);
  },

  getResourceTrends: (hours = 24, deviceId = null, deviceIds = null) => {
    const q = new URLSearchParams({ hours });
    if (deviceId) q.append('device_id', deviceId);
    (deviceIds || []).forEach((id) => q.append('device_ids', id));
    return request(`/analytics/resources?${q.toString()}`);
  },

  // Phase 6: Authentication & User RBAC
  login: async (username, password) => {
    const data = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data?.access_token) {
      localStorage.setItem('netra_token', data.access_token);
      localStorage.setItem('netra_user', JSON.stringify(data.user));
    }
    return data;
  },

  logout: () => {
    localStorage.removeItem('netra_token');
    localStorage.removeItem('netra_user');
  },

  getMe: () => request('/auth/me'),

  getUsers: () => request('/auth/users'),

  createUser: (payload) =>
    request('/auth/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 6: Reports & Export
  getReportTypes: () => request('/reports/types'),

  viewReport: (reportType, startDate = '', endDate = '') => {
    const q = new URLSearchParams({ report_type: reportType });
    if (startDate) q.append('start_date', startDate);
    if (endDate) q.append('end_date', endDate);
    return request(`/reports/view?${q.toString()}`);
  },

  getExportCsvUrl: (reportType, startDate = '', endDate = '') => {
    const q = new URLSearchParams({ report_type: reportType });
    if (startDate) q.append('start_date', startDate);
    if (endDate) q.append('end_date', endDate);
    return `${API_BASE}/reports/export/csv?${q.toString()}`;
  },

  getExportHtmlUrl: (reportType, startDate = '', endDate = '') => {
    const q = new URLSearchParams({ report_type: reportType });
    if (startDate) q.append('start_date', startDate);
    if (endDate) q.append('end_date', endDate);
    return `${API_BASE}/reports/export/html?${q.toString()}`;
  },
};
