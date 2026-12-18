import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  TrendingUp,
  Clock,
  ShieldAlert,
  ArrowUpRight,
  ArrowDownRight,
  RefreshCw,
  BarChart3,
  Server,
  Zap,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { api } from '../api';

function formatBps(bps) {
  if (bps === null || bps === undefined) return '0 bps';
  if (bps >= 1e9) return `${(bps / 1e9).toFixed(2)} Gbps`;
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} Mbps`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(2)} kbps`;
  return `${bps.toFixed(0)} bps`;
}

export default function AnalyticsView({ showToast, devices = [] }) {
  const [timeRange, setTimeRange] = useState(24); // hours
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState(null);
  const [availTrends, setAvailTrends] = useState([]);
  const [latTrends, setLatTrends] = useState([]);
  const [packetLoss, setPacketLoss] = useState([]);
  const deviceIds = useMemo(() => [...new Set(devices
    .map((device) => Number(device.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0 && id < 1_000_000_000))], [devices]);
  const deviceIdsKey = deviceIds.join(',');

  const fetchAnalytics = useCallback(async () => {
    if (!deviceIdsKey) {
      setSummary({
        overall_availability: 0,
        avg_latency_ms: null,
        total_devices: 0,
        online_devices: 0,
        unreachable_devices: 0,
        unknown_devices: 0,
        active_alerts_count: 0,
        critical_alerts_count: 0,
        top_bandwidth_interfaces: [],
        historical_comparison_24h: { availability_delta_percent: 0 },
      });
      setAvailTrends([]);
      setLatTrends([]);
      setPacketLoss([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const scopedDeviceIds = deviceIdsKey.split(',').map(Number);
      const [sumRes, availRes, latRes, lossRes] = await Promise.all([
        api.getAnalyticsSummary(scopedDeviceIds),
        api.getAvailabilityTrends(timeRange, null, scopedDeviceIds),
        api.getLatencyTrends(timeRange, null, scopedDeviceIds),
        api.getPacketLossStats(timeRange, scopedDeviceIds)
      ]);
      setSummary(sumRes);
      setAvailTrends(availRes);
      setLatTrends(latRes);
      setPacketLoss(lossRes);
    } catch (err) {
      showToast(err.message || 'Failed to load network analytics', 'error');
    } finally {
      setLoading(false);
    }
  }, [deviceIdsKey, showToast, timeRange]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const delta = summary?.historical_comparison_24h?.availability_delta_percent || 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Top Controls Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <TrendingUp size={20} color="var(--accent-primary)" />
            Network Performance & Telemetry Analytics
          </h2>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Real-time ICMP and SNMP telemetry for devices on the current canvas
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Window:</span>
          {[
            { label: '1 Hour', val: 1 },
            { label: '6 Hours', val: 6 },
            { label: '24 Hours', val: 24 },
            { label: '7 Days', val: 168 },
            { label: '30 Days', val: 720 },
          ].map((t) => (
            <button
              key={t.val}
              className={`algo-btn ${timeRange === t.val ? 'active' : ''}`}
              onClick={() => {
                if (timeRange !== t.val) setLoading(true);
                setTimeRange(t.val);
              }}
            >
              {t.label}
            </button>
          ))}

          <button
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setLoading(true);
              fetchAnalytics();
            }}
            disabled={loading}
            style={{ marginLeft: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spinner-sm' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="stat-card stat-online">
          <div className="stat-header">
            <span className="stat-label">Network Availability</span>
            <CheckCircle2 size={18} style={{ color: 'var(--status-online)' }} />
          </div>
          <div className="stat-value" style={{ color: 'var(--status-online)' }}>
            {summary ? `${summary.overall_availability.toFixed(1)}%` : '—'}
          </div>
          <div className="stat-subtext" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            {delta >= 0 ? (
              <span style={{ color: '#10b981', display: 'flex', alignItems: 'center' }}>
                <ArrowUpRight size={14} /> +{delta.toFixed(1)}% vs prev 24h
              </span>
            ) : (
              <span style={{ color: '#ef4444', display: 'flex', alignItems: 'center' }}>
                <ArrowDownRight size={14} /> {delta.toFixed(1)}% vs prev 24h
              </span>
            )}
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">Average Latency</span>
            <Clock size={18} color="var(--accent-cyan)" />
          </div>
          <div className="stat-value" style={{ color: 'var(--accent-cyan)' }}>
            {summary?.avg_latency_ms != null ? `${summary.avg_latency_ms} ms` : '—'}
          </div>
          <div className="stat-subtext">Across online monitored hosts</div>
        </div>

        <div className="stat-card stat-unreachable">
          <div className="stat-header">
            <span className="stat-label">Active Fault Alerts</span>
            <ShieldAlert size={18} style={{ color: 'var(--status-unreachable)' }} />
          </div>
          <div className="stat-value" style={{ color: 'var(--status-unreachable)' }}>
            {summary ? summary.active_alerts_count : 0}
          </div>
          <div className="stat-subtext">
            {summary?.critical_alerts_count || 0} critical severity
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-header">
            <span className="stat-label">Monitored Assets</span>
            <Server size={18} color="#a855f7" />
          </div>
          <div className="stat-value" style={{ color: '#a855f7' }}>
            {summary ? `${summary.online_devices} / ${summary.total_devices}` : '0'}
          </div>
          <div className="stat-subtext">
            {summary?.unreachable_devices || 0} currently unreachable
          </div>
        </div>
      </div>

      {/* Main Grid: Trends and Charts */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
        {/* Availability Hourly Trend */}
        <div className="trend-chart-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <BarChart3 size={16} color="var(--status-online)" />
              Availability Trend ({timeRange}h)
            </div>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Percent Online</span>
          </div>

          {availTrends.length === 0 ? (
            <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
              No check logs available within the selected time window.
            </div>
          ) : (
            <div className="bar-chart-track">
              {availTrends.map((t, idx) => (
                <div key={idx} className="bar-col" title={`${t.timestamp}: ${t.availability_percent}% online (${t.online_checks}/${t.total_checks} checks)`}>
                  <div
                    className="bar-fill"
                    style={{
                      height: `${Math.max(8, t.availability_percent)}%`,
                      background: t.availability_percent >= 90 ? '#10b981' : t.availability_percent >= 70 ? '#f59e0b' : '#ef4444'
                    }}
                  />
                  <span className="bar-label">{t.timestamp.split(' ')[1]}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Latency History Trend */}
        <div className="trend-chart-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={16} color="var(--accent-primary)" />
              Round-Trip Latency Trend ({timeRange}h)
            </div>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Avg ms</span>
          </div>

          {latTrends.length === 0 ? (
            <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
              No latency samples available.
            </div>
          ) : (
            <div className="bar-chart-track">
              {latTrends.map((t, idx) => {
                const maxVal = Math.max(...latTrends.map((l) => l.avg_latency_ms), 50);
                const heightPct = Math.min(100, (t.avg_latency_ms / maxVal) * 100);
                return (
                  <div key={idx} className="bar-col" title={`${t.timestamp}: Avg ${t.avg_latency_ms}ms (Min ${t.min_latency_ms}ms, Max ${t.max_latency_ms}ms)`}>
                    <div
                      className="bar-fill"
                      style={{
                        height: `${Math.max(6, heightPct)}%`,
                        background: t.avg_latency_ms < 50 ? '#06b6d4' : t.avg_latency_ms < 100 ? '#f59e0b' : '#ef4444'
                      }}
                    />
                    <span className="bar-label">{t.timestamp.split(' ')[1]}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Packet Loss & Top Bandwidth Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
        {/* Packet Loss Ranking Table */}
        <div className="trend-chart-card">
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={16} color="var(--sev-high)" />
            Device Packet Loss Statistics ({timeRange}h)
          </div>

          {packetLoss.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
              No reachability data.
            </div>
          ) : (
            <div className="table-responsive" style={{ maxHeight: '220px', overflowY: 'auto' }}>
              <table className="netra-table">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Loss %</th>
                    <th>Failed Probes</th>
                    <th>Total Checks</th>
                  </tr>
                </thead>
                <tbody>
                  {packetLoss.slice(0, 8).map((item) => (
                    <tr key={item.device_id}>
                      <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.device_name}</td>
                      <td>
                        <span className={`badge ${item.packet_loss_percent === 0 ? 'badge-online' : item.packet_loss_percent < 25 ? 'badge-warning' : 'badge-unreachable'}`}>
                          {item.packet_loss_percent}%
                        </span>
                      </td>
                      <td style={{ color: item.failed_checks > 0 ? 'var(--sev-critical)' : 'var(--text-secondary)' }}>
                        {item.failed_checks}
                      </td>
                      <td>{item.total_checks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top Bandwidth Consuming Interfaces */}
        <div className="trend-chart-card">
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Zap size={16} color="var(--accent-primary)" />
            Top Bandwidth Utilizing Interfaces
          </div>

          {(!summary?.top_bandwidth_interfaces || summary.top_bandwidth_interfaces.length === 0) ? (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px' }}>
              No active interface traffic counters yet. Query SNMP to collect ifTable metrics.
            </div>
          ) : (
            <div className="table-responsive" style={{ maxHeight: '220px', overflowY: 'auto' }}>
              <table className="netra-table">
                <thead>
                  <tr>
                    <th>Interface</th>
                    <th>Inbound</th>
                    <th>Outbound</th>
                    <th>Total Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.top_bandwidth_interfaces.map((iface) => (
                    <tr key={iface.id}>
                      <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{iface.name}</td>
                      <td><span className="bandwidth-pill in">↓ {formatBps(iface.in_bps)}</span></td>
                      <td><span className="bandwidth-pill out">↑ {formatBps(iface.out_bps)}</span></td>
                      <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{formatBps(iface.total_bps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
