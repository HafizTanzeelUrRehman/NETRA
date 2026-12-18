import React, { useEffect, useState } from 'react';
import {
  Search,
  Server,
  Layers,
} from 'lucide-react';

export default function IPIntelligenceView({ devices, topologyData }) {
  const [searchIp, setSearchIp] = useState('');
  const [selectedDeviceId, setSelectedDeviceId] = useState(String(devices[0]?.id ?? ''));
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (!devices.some((device) => String(device.id) === selectedDeviceId)) {
      setSelectedDeviceId(String(devices[0]?.id ?? ''));
    }
  }, [devices, selectedDeviceId]);

  const matchedDevice = devices.find((device) => String(device.id) === selectedDeviceId) || devices[0];
  const matchedIp = String(matchedDevice?.ip_address || '');
  const hasNoAddress = Boolean(matchedDevice && !matchedIp);
  const statusLabel = matchedDevice?.pkt_simulated && matchedDevice.status !== 'ONLINE' && matchedDevice.status !== 'UNREACHABLE'
    ? 'SIMULATED'
    : matchedDevice?.pkt_simulated && matchedDevice.status === 'ONLINE'
      ? 'HOST REACHABLE'
      : matchedDevice?.pkt_simulated && matchedDevice.status === 'UNREACHABLE'
        ? 'HOST UNREACHABLE'
        : hasNoAddress
    ? (matchedDevice.ip_assignment === 'DHCP' ? 'DHCP PENDING' : 'NO IP')
    : (matchedDevice?.status || 'UNKNOWN');

  // Neighbors from topology
  const neighbors = matchedDevice && topologyData?.edges
    ? topologyData.edges
        .filter((e) => String(e.source) === String(matchedDevice.id) || String(e.target) === String(matchedDevice.id))
        .map((e) => {
          const neighborId = String(e.source) === String(matchedDevice.id) ? e.target : e.source;
          return devices.find((d) => String(d.id) === String(neighborId));
        })
        .filter(Boolean)
    : [];

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const query = searchIp.trim();
    if (!query) {
      setSearchError('Enter an IP address to search this canvas.');
      return;
    }
    const found = devices.find((device) => String(device.ip_address || '').includes(query));
    if (found) {
      setSelectedDeviceId(String(found.id));
      setSearchError('');
    } else {
      setSearchError('No addressed device on this canvas matches that IP. DHCP clients without a saved lease are listed as pending.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">IP Intelligence & Endpoint Investigation</h1>
          <p className="page-subtitle">
            Deep-dive telemetry inspection, subnet context, topology neighborhood, and threat profiling
          </p>
        </div>
      </div>

      {/* IP Search / Selector */}
      <div className="card" style={{ padding: '16px' }}>
        <form onSubmit={handleSearchSubmit} style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: '240px' }}>
            <Search size={16} color="var(--text-muted)" />
            <input
              type="text"
              className="form-input"
              placeholder="Enter IPv4 Address to investigate (e.g. 192.168.1.1)..."
              value={searchIp}
              onChange={(e) => setSearchIp(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-sm">
            Investigate IP
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Or pick device:</span>
            <select
              className="form-select"
              value={String(matchedDevice?.id ?? '')}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              style={{ width: '220px' }}
            >
              {devices.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {d.ip_address || (d.ip_assignment === 'DHCP' ? 'DHCP lease pending' : 'No IP')} — {d.name}
                </option>
              ))}
            </select>
          </div>
        </form>
        {searchError && <div className="form-hint" style={{ color: 'var(--status-unreachable)', marginTop: '10px' }}>{searchError}</div>}
      </div>

      {matchedDevice ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="card" style={{ padding: '12px 16px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            Reachability uses ICMP from the computer running NETRA. Packet Tracer simulation status is not included in an imported .pkt file.
          </div>
          {!matchedIp && matchedDevice.ip_assignment === 'DHCP' && (
            <div className="card" style={{ padding: '14px 18px', fontSize: '12px', color: 'var(--text-secondary)' }}>
              This PC is set to DHCP. Packet Tracer stores the DHCP setting in the .pkt file, but its live lease may not be saved there, so NETRA cannot read an IP until the address is present in the file.
            </div>
          )}
          {/* Summary Banner */}
          <div className="card" style={{ padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '22px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                    {matchedIp || (matchedDevice.ip_assignment === 'DHCP' ? 'DHCP lease pending' : 'No IP address')}
                  </span>
                  <span className={`badge ${statusLabel === 'ONLINE' ? 'badge-online' : statusLabel === 'UNREACHABLE' ? 'badge-unreachable' : 'badge-unknown'}`}>
                    {statusLabel}
                  </span>
                  <span className="badge badge-type">{matchedDevice.device_type}</span>
                </div>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                  Host Device: <strong>{matchedDevice.name}</strong> · Location: {matchedDevice.location || 'Main Rack'}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <div
                  style={{
                    padding: '8px 14px',
                    background: 'var(--bg-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-color)',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Risk Rating</div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: matchedDevice.status === 'ONLINE' ? 'var(--status-online)' : matchedDevice.status === 'UNREACHABLE' ? 'var(--sev-critical)' : 'var(--text-muted)' }}>
                    {matchedDevice.pkt_simulated
                      ? (matchedDevice.status === 'ONLINE' ? 'HOST REPLIED' : matchedDevice.status === 'UNREACHABLE' ? 'NO HOST REPLY' : 'SIMULATED')
                      : matchedDevice.status === 'ONLINE' ? 'LOW RISK' : matchedDevice.status === 'UNREACHABLE' ? 'UNREACHABLE' : hasNoAddress ? statusLabel : 'NOT CHECKED'}
                  </div>
                </div>

                <div
                  style={{
                    padding: '8px 14px',
                    background: 'var(--bg-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-color)',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Latency</div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--accent-primary)' }}>
                    {Number.isFinite(matchedDevice.last_latency_ms) ? `${matchedDevice.last_latency_ms.toFixed(1)} ms` : 'N/A'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Details & Neighborhood Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            {/* Technical Specifications */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Server size={16} color="var(--accent-primary)" />
                  <span>Host Profile & Telemetry Specs</span>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12px' }}>
                <div><strong>Hostname:</strong> {matchedDevice.sys_name || matchedDevice.name}</div>
                <div><strong>Subnet:</strong> {matchedIp ? `${matchedIp}/${matchedDevice.ip_prefix ?? 24}` : 'Unavailable until a DHCP lease is saved or assigned.'}</div>
                <div><strong>SNMP Monitoring:</strong> {matchedDevice.snmp_enabled ? 'Active (v2c/v3)' : 'Disabled'}</div>
                <div><strong>CPU Utilization:</strong> {Number.isFinite(matchedDevice.cpu_utilization) ? `${matchedDevice.cpu_utilization}%` : 'Unsupported'}</div>
                <div><strong>Memory Utilization:</strong> {Number.isFinite(matchedDevice.memory_utilization) ? `${matchedDevice.memory_utilization}%` : 'Unsupported'}</div>
                <div><strong>System Uptime:</strong> {Number.isFinite(matchedDevice.sys_uptime) ? `${Math.floor(matchedDevice.sys_uptime / 3600)} hours` : '—'}</div>
                <div><strong>Description:</strong> {matchedDevice.description || 'Monitored node on topology'}</div>
              </div>
            </div>

            {/* Topology Neighborhood */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Layers size={16} color="var(--accent-primary)" />
                  <span>Neighboring Topology Connections</span>
                </div>
                <span className="brand-badge">{neighbors.length} Links</span>
              </div>
              <div className="card-body">
                {neighbors.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)', fontSize: '12px' }}>
                    No direct neighbor links recorded. Use Circuit Designer or Add Cable to connect.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {neighbors.map((nb) => (
                      <div
                        key={nb.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '8px 12px',
                          background: 'var(--bg-secondary)',
                          borderRadius: 'var(--radius-sm)',
                          fontSize: '12px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span className={`status-dot ${nb.status === 'ONLINE' ? 'online' : nb.status === 'UNREACHABLE' ? 'unreachable' : 'unknown'}`} />
                          <span style={{ fontWeight: 600 }}>{nb.name}</span>
                          <span className="ip-pill">{nb.ip_address || (nb.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP')}</span>
                        </div>
                        <span className="badge badge-type">{nb.device_type}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="state-container" style={{ padding: '60px' }}>
          <Server size={36} className="state-icon" />
          <div className="state-title">No Devices on the Current Canvas</div>
        </div>
      )}
    </div>
  );
}
