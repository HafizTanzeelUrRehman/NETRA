import React from 'react';
import {
  Server,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Bell,
  Activity,
  ArrowRight,
  Network,
  RefreshCw,
  Clock,
  Zap,
} from 'lucide-react';

export default function OverviewView({
  devices,
  stats,
  topologyData,
  activeAlertCount,
  onNavigate,
  onRefresh,
  loading,
}) {
  const onlineCount = stats?.by_status?.ONLINE || 0;
  const unreachableCount = stats?.by_status?.UNREACHABLE || 0;
  const unknownCount = stats?.by_status?.UNKNOWN || 0;
  const simulatedCount = stats?.simulated_count || 0;
  const totalCount = stats?.total_devices || devices.length || 0;
  const checkedCount = onlineCount + unreachableCount;
  const availability = checkedCount > 0 ? ((onlineCount / checkedCount) * 100).toFixed(1) : '—';

  // Calculate average latency across online devices
  const onlineDevicesWithLatency = devices.filter((d) => d.status === 'ONLINE' && typeof d.last_latency_ms === 'number');
  const avgLatency = onlineDevicesWithLatency.length > 0
    ? (onlineDevicesWithLatency.reduce((acc, d) => acc + d.last_latency_ms, 0) / onlineDevicesWithLatency.length).toFixed(1)
    : '—';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Page Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Network Overview</h1>
          <p className="page-subtitle">
            Real-time infrastructure health, telemetry status, active security faults, and topology telemetry
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-secondary btn-sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spinner-sm' : ''} />
            <span>Refresh Telemetry</span>
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => onNavigate('topology')}>
            <Network size={14} />
            <span>Open Topology</span>
          </button>
        </div>
      </div>

      {/* Key Metrics Grid */}
      <div className="metrics-row">
        <div className="metric-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span className="metric-label">Total Devices</span>
            <Server size={18} color="var(--text-muted)" />
          </div>
          <div className="metric-value">{totalCount}</div>
          <div className="metric-subtext">
            {stats?.monitoring_enabled_count || 0} monitored · {stats?.snmp_monitored_count || 0} SNMP
          </div>
        </div>

        <div className="metric-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span className="metric-label">Devices Online</span>
            <CheckCircle2 size={18} color="var(--status-online)" />
          </div>
          <div className="metric-value" style={{ color: 'var(--status-online)' }}>{onlineCount}</div>
          <div className="metric-subtext">Responding to ICMP Echo</div>
        </div>

        <div className="metric-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span className="metric-label">Devices Offline</span>
            <AlertTriangle size={18} color="var(--status-unreachable)" />
          </div>
          <div className="metric-value" style={{ color: unreachableCount > 0 ? 'var(--status-unreachable)' : 'var(--text-primary)' }}>
            {unreachableCount}
          </div>
          <div className="metric-subtext">Echo timeout or connection dropped</div>
        </div>

        <div className="metric-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span className="metric-label">Active Alerts</span>
            <Bell size={18} color={activeAlertCount > 0 ? 'var(--sev-critical)' : 'var(--text-muted)'} />
          </div>
          <div className="metric-value" style={{ color: activeAlertCount > 0 ? 'var(--sev-critical)' : 'var(--text-primary)' }}>
            {activeAlertCount}
          </div>
          <div className="metric-subtext">Requiring operator attention</div>
        </div>

        <div className="metric-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span className="metric-label">Network Availability</span>
            <Activity size={18} color="var(--status-online)" />
          </div>
          <div className="metric-value" style={{ color: availability === '—' ? 'var(--text-muted)' : parseFloat(availability) >= 90 ? 'var(--status-online)' : 'var(--sev-high)' }}>
            {availability === '—' ? availability : `${availability}%`}
          </div>
          <div className="metric-subtext">
            {availability === '—' ? 'No reachability checks yet' : avgLatency === '—' ? 'No latency samples' : `Avg latency ${avgLatency} ms`}
          </div>
        </div>
      </div>

      {/* Main Content Dashboard Grid */}
      <div className="dashboard-grid">
        {/* Network Health Breakdown */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Activity size={16} color="var(--accent-primary)" />
              <span>Current Canvas Reachability & Health Status</span>
            </div>
            <span className="brand-badge">{totalCount} on canvas</span>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Visual health bar */}
            <div>
              <div className="health-bar" style={{ marginBottom: '8px' }}>
                <div
                  className="health-bar-seg"
                  style={{
                    width: `${totalCount > 0 ? (onlineCount / totalCount) * 100 : 0}%`,
                    background: 'var(--status-online)',
                  }}
                  title={`Online: ${onlineCount}`}
                />
                <div
                  className="health-bar-seg"
                  style={{
                    width: `${totalCount > 0 ? (unreachableCount / totalCount) * 100 : 0}%`,
                    background: 'var(--status-unreachable)',
                  }}
                  title={`Unreachable: ${unreachableCount}`}
                />
                <div
                  className="health-bar-seg"
                  style={{
                    width: `${totalCount > 0 ? (unknownCount / totalCount) * 100 : 0}%`,
                    background: 'var(--status-unknown)',
                  }}
                  title={`Unknown: ${unknownCount}`}
                />
                <div
                  className="health-bar-seg"
                  style={{
                    width: `${totalCount > 0 ? (simulatedCount / totalCount) * 100 : 0}%`,
                    background: 'var(--text-muted)',
                  }}
                  title={`Packet Tracer simulated: ${simulatedCount}`}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: 'var(--text-secondary)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span className="status-dot online" /> Online ({onlineCount})
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span className="status-dot unreachable" /> Unreachable ({unreachableCount})
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span className="status-dot unknown" /> Unknown ({unknownCount})
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span className="status-dot unknown" /> Simulated ({simulatedCount})
                </span>
              </div>
            </div>

            {/* Device breakdown by hardware type */}
            <div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px' }}>
                Equipment Distribution
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '8px' }}>
                {['Router', 'Switch', 'Server', 'Computer'].map((type) => {
                  const count = devices.filter((d) => d.device_type === type).length;
                  return (
                    <div
                      key={type}
                      style={{
                        padding: '10px',
                        background: 'var(--bg-secondary)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-color)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px',
                      }}
                    >
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{type}s</span>
                      <span style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-primary)' }}>{count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
              <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('assets')} style={{ flex: 1 }}>
                <span>Manage Devices</span>
                <ArrowRight size={12} />
              </button>
              <button className="btn btn-secondary btn-sm" onClick={() => onNavigate('topology')} style={{ flex: 1 }}>
                <span>Explore Topology</span>
                <ArrowRight size={12} />
              </button>
            </div>
          </div>
        </div>

        {/* Security & Threat Summary */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ShieldAlert size={16} color="var(--sev-critical)" />
              <span>Security & Incident Intelligence</span>
            </div>
            <button className="btn btn-ghost btn-xs" onClick={() => onNavigate('threats')}>
              Investigate
            </button>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div
                style={{
                  padding: '12px',
                  background: activeAlertCount > 0 ? 'var(--sev-critical-bg)' : 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  border: `1px solid ${activeAlertCount > 0 ? 'rgba(184,58,58,0.25)' : 'var(--border-color)'}`,
                }}
              >
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>Active Threat Alerts</div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: activeAlertCount > 0 ? 'var(--sev-critical)' : 'var(--status-online)', marginTop: '4px' }}>
                  {activeAlertCount}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {activeAlertCount > 0 ? 'Immediate review recommended' : 'Zero unacknowledged anomalies'}
                </div>
              </div>

              <div
                style={{
                  padding: '12px',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>Graph Interconnects</div>
                <div style={{ fontSize: '24px', fontWeight: 700, color: 'var(--accent-primary)', marginTop: '4px' }}>
                  {topologyData?.total_edges ?? topologyData?.edges?.length ?? 0}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Active physical & logical links
                </div>
              </div>
            </div>

            {/* Quick access security actions */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
                onClick={() => onNavigate('threats')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldAlert size={14} color="var(--sev-critical)" />
                  <span>Threat Detection & Analysis</span>
                </div>
                <ArrowRight size={12} color="var(--text-muted)" />
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
                onClick={() => onNavigate('ai_analysis')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Zap size={14} color="var(--accent-primary)" />
                  <span>AI Security Intelligence Workspace</span>
                </div>
                <ArrowRight size={12} color="var(--text-muted)" />
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  background: 'var(--bg-secondary)',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
                onClick={() => onNavigate('event_logs')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Clock size={14} color="var(--text-secondary)" />
                  <span>Unified Event Log Explorer</span>
                </div>
                <ArrowRight size={12} color="var(--text-muted)" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Devices Overview Table */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Server size={16} color="var(--accent-primary)" />
            <span>Current Canvas — Quick Status</span>
          </div>
          <button className="btn btn-ghost btn-xs" onClick={() => onNavigate('topology')}>
            Open Canvas
          </button>
        </div>
        <div className="table-responsive">
          <table className="netra-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Device Name</th>
                <th>IP Address</th>
                <th>Type</th>
                <th>Location</th>
                <th>Latency</th>
                <th>CPU / Mem</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '28px' }}>
                    No devices on the current canvas yet.
                  </td>
                </tr>
              )}
              {devices.slice(0, 6).map((device) => (
                <tr key={device.id}>
                  <td>
                    <span
                      className={`badge ${device.status === 'ONLINE' ? 'badge-online' : device.status === 'UNREACHABLE' && !device.pkt_simulated ? 'badge-unreachable' : 'badge-unknown'}`}
                      title={device.pkt_simulated ? 'Packet Tracer simulation runtime state is not included in the .pkt file.' : undefined}
                    >
                      {device.pkt_simulated
                        ? device.status === 'ONLINE' ? 'HOST REACHABLE' : device.status === 'UNREACHABLE' ? 'HOST UNREACHABLE' : 'SIMULATED'
                        : device.status || 'UNKNOWN'}
                    </span>
                  </td>
                  <td style={{ fontWeight: 600 }}>{device.name}</td>
                  <td>
                    <span className="ip-pill">{device.ip_address || (device.ip_assignment === 'DHCP' ? 'DHCP pending' : '—')}</span>
                  </td>
                  <td>
                    <span className="badge badge-type">{device.device_type}</span>
                  </td>
                  <td>{device.location || '—'}</td>
                  <td>
                    {device.last_latency_ms !== null && device.last_latency_ms !== undefined
                      ? `${device.last_latency_ms.toFixed(1)} ms`
                      : '—'}
                  </td>
                  <td>
                    {device.cpu_utilization !== null && device.cpu_utilization !== undefined
                      ? `${device.cpu_utilization}% / ${device.memory_utilization ?? 0}%`
                      : <span className="unsupported-pill">SNMP Off</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
