import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldAlert,
  CheckCircle2,
  RefreshCw,
  Search,
  Filter,
  Trash2,
  Check,
  Zap,
  Sparkles
} from 'lucide-react';
import { api } from '../api';

export default function AlertsView({ showToast, onRefreshCount, devices }) {
  const [alerts, setAlerts] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const alertRequestRef = useRef(0);

  // Filters
  const [stateFilter, setStateFilter] = useState('ACTIVE');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [anomalyFilter, setAnomalyFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [groupSimilar, setGroupSimilar] = useState(true);
  const [silenceMinutes, setSilenceMinutes] = useState(60);

  const fetchAlerts = useCallback(async () => {
    const requestId = ++alertRequestRef.current;
    if (!devices.length) {
      setAlerts([]);
      setStats({ total_alerts: 0, active_count: 0, acknowledged_count: 0, resolved_count: 0, critical_count: 0, anomalies_count: 0 });
      setLoading(false);
      if (onRefreshCount) onRefreshCount();
      return;
    }
    try {
      const canvasDeviceIds = new Set(devices.map((device) => String(device.id)));
      const allAlerts = await api.getAlerts({ state: 'ALL', limit: 500 });
      if (requestId !== alertRequestRef.current) return;
      const scopedAlerts = allAlerts.filter((alert) => canvasDeviceIds.has(String(alert.device_id)));
      setAlerts(scopedAlerts.filter((alert) => {
        if (stateFilter !== 'ALL' && alert.state !== stateFilter) return false;
        if (severityFilter !== 'ALL' && alert.severity !== severityFilter) return false;
        if (anomalyFilter === 'ANOMALIES' && !alert.is_anomaly) return false;
        if (anomalyFilter === 'FAULTS' && alert.is_anomaly) return false;
        return true;
      }));
      setStats({
        total_alerts: scopedAlerts.length,
        active_count: scopedAlerts.filter((alert) => alert.state === 'ACTIVE').length,
        acknowledged_count: scopedAlerts.filter((alert) => alert.state === 'ACKNOWLEDGED').length,
        resolved_count: scopedAlerts.filter((alert) => alert.state === 'RESOLVED').length,
        critical_count: scopedAlerts.filter((alert) => alert.severity === 'CRITICAL').length,
        anomalies_count: scopedAlerts.filter((alert) => alert.is_anomaly).length,
      });
      if (onRefreshCount) onRefreshCount();
    } catch (err) {
      if (requestId === alertRequestRef.current) showToast(err.message || 'Failed to fetch alerts', 'error');
    } finally {
      if (requestId === alertRequestRef.current) setLoading(false);
    }
  }, [anomalyFilter, devices, onRefreshCount, severityFilter, showToast, stateFilter]);

  const handleRefresh = () => {
    setLoading(true);
    fetchAlerts();
  };

  useEffect(() => {
    fetchAlerts();
    return () => { alertRequestRef.current += 1; };
  }, [fetchAlerts]);

  const handleEvaluateNow = async () => {
    if (!devices.length) return;
    setEvaluating(true);
    try {
      const persistedDevices = devices.filter((device) => Number.isInteger(Number(device.id)) && Number(device.id) > 0 && Number(device.id) < 1000000000);
      if (!persistedDevices.length) {
        showToast('These canvas devices are not saved to the monitoring database yet.', 'warning');
        return;
      }
      const results = await Promise.allSettled(persistedDevices.map((device) => api.evaluateDeviceFaults(device.id, true)));
      const totals = results.reduce((sum, result) => {
        if (result.status !== 'fulfilled') return sum;
        return {
          hard: sum.hard + (result.value.hard_faults_count || 0),
          anomalies: sum.anomalies + (result.value.anomalies_count || 0),
        };
      }, { hard: 0, anomalies: 0 });
      showToast(`Evaluated ${persistedDevices.length} current-canvas devices: ${totals.hard} hard faults and ${totals.anomalies} anomalies.`, 'success');
      await fetchAlerts();
    } catch (err) {
      showToast(err.message || 'Failed to evaluate network faults', 'error');
    } finally {
      setEvaluating(false);
    }
  };

  const handleAcknowledge = async (id) => {
    try {
      await api.acknowledgeAlert(id);
      showToast(`Alert #${id} acknowledged.`, 'success');
      fetchAlerts();
    } catch (err) {
      showToast(err.message || 'Failed to acknowledge alert', 'error');
    }
  };

  const handleResolve = async (id) => {
    try {
      await api.resolveAlert(id);
      showToast(`Alert #${id} resolved.`, 'success');
      fetchAlerts();
    } catch (err) {
      showToast(err.message || 'Failed to resolve alert', 'error');
    }
  };

  const handleDelete = async (id) => {
    try {
      await api.deleteAlert(id);
      showToast(`Alert #${id} deleted.`, 'success');
      fetchAlerts();
    } catch (err) {
      showToast(err.message || 'Failed to delete alert', 'error');
    }
  };

  const handleSilence = async (alert) => {
    try {
      const updated = await api.silenceAlert(alert.id, Number(silenceMinutes));
      showToast(`Alert silenced until ${new Date(updated.silenced_until).toLocaleString()}.`, 'success');
      fetchAlerts();
    } catch (err) { showToast(err.message || 'Could not silence alert.', 'error'); }
  };

  const handleUnsilence = async (alert) => {
    try {
      await api.unsilenceAlert(alert.id);
      showToast(`Alert #${alert.id} is no longer silenced.`, 'success');
      fetchAlerts();
    } catch (err) { showToast(err.message || 'Could not remove alert silence.', 'error'); }
  };

  const filteredAlerts = alerts.filter((a) => {
    if (!search) return true;
    const term = search.toLowerCase();
    return (
      a.title?.toLowerCase().includes(term) ||
      a.description?.toLowerCase().includes(term) ||
      a.device_name?.toLowerCase().includes(term) ||
      a.alert_type?.toLowerCase().includes(term)
    );
  });

  const displayAlerts = (() => {
    if (!groupSimilar) return filteredAlerts;
    const groups = new Map();
    filteredAlerts.forEach((alert) => {
      const key = `${alert.device_id ?? 'network'}:${alert.alert_type}`;
      const current = groups.get(key);
      if (current) current.grouped_count += 1;
      else groups.set(key, { ...alert, grouped_count: 1 });
    });
    return Array.from(groups.values());
  })();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldAlert size={20} color="var(--sev-critical)" />
            Centralized Alert Management & Fault Detection
          </h2>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Threshold breaches, repeated fail counts, and statistical Z-score anomalies
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className="btn btn-primary btn-sm"
            onClick={handleEvaluateNow}
            disabled={evaluating || !devices.length}
            title={devices.length ? 'Scan current canvas devices against thresholds and rolling baselines' : 'Add devices to the current canvas before running fault evaluation'}
          >
            <Zap size={14} className={evaluating ? 'spinner-sm' : ''} />
            <span>{evaluating ? 'Evaluating Network...' : 'Run Fault Evaluation'}</span>
          </button>

          <button
            className="btn btn-secondary btn-sm"
            onClick={handleRefresh}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spinner-sm' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Ribbon */}
      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <div className="stat-card" style={{ padding: '14px' }}>
          <span className="stat-label">Total Alerts</span>
          <div className="stat-value" style={{ fontSize: '20px' }}>{stats?.total_alerts || 0}</div>
        </div>
        <div className="stat-card stat-unreachable" style={{ padding: '14px' }}>
          <span className="stat-label">Active</span>
          <div className="stat-value" style={{ fontSize: '20px', color: 'var(--status-unreachable)' }}>{stats?.active_count || 0}</div>
        </div>
        <div className="stat-card" style={{ padding: '14px' }}>
          <span className="stat-label">Acknowledged</span>
          <div className="stat-value" style={{ fontSize: '20px', color: '#f59e0b' }}>{stats?.acknowledged_count || 0}</div>
        </div>
        <div className="stat-card stat-online" style={{ padding: '14px' }}>
          <span className="stat-label">Resolved</span>
          <div className="stat-value" style={{ fontSize: '20px', color: 'var(--status-online)' }}>{stats?.resolved_count || 0}</div>
        </div>
        <div className="stat-card" style={{ padding: '14px', borderLeft: '4px solid #ef4444' }}>
          <span className="stat-label">Critical</span>
          <div className="stat-value" style={{ fontSize: '20px', color: '#f87171' }}>{stats?.critical_count || 0}</div>
        </div>
        <div className="stat-card" style={{ padding: '14px', borderLeft: '4px solid #a855f7' }}>
          <span className="stat-label">Statistical Anomalies</span>
          <div className="stat-value" style={{ fontSize: '20px', color: '#e879f9' }}>{stats?.anomalies_count || 0}</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="toolbar-section" style={{ marginBottom: 0 }}>
        <div className="search-box">
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search alerts by title, description, or device..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="filter-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <Filter size={14} />
            <span>State:</span>
          </div>
          <select
            className="filter-select"
            value={stateFilter}
            onChange={(e) => {
              setLoading(true);
              setStateFilter(e.target.value);
            }}
          >
            <option value="ACTIVE">ACTIVE</option>
            <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
            <option value="RESOLVED">RESOLVED</option>
            <option value="ALL">ALL STATES</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '6px' }}>
            <span>Severity:</span>
          </div>
          <select
            className="filter-select"
            value={severityFilter}
            onChange={(e) => {
              setLoading(true);
              setSeverityFilter(e.target.value);
            }}
          >
            <option value="ALL">ALL SEVERITIES</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="WARNING">WARNING</option>
            <option value="INFO">INFO</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '6px' }}>
            <span>Type:</span>
          </div>
          <select
            className="filter-select"
            value={anomalyFilter}
            onChange={(e) => {
              setLoading(true);
              setAnomalyFilter(e.target.value);
            }}
          >
            <option value="ALL">All Issues</option>
            <option value="ANOMALIES">Statistical Anomalies Only</option>
            <option value="FAULTS">Hard Faults Only</option>
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
            Silence for <select className="filter-select" value={silenceMinutes} onChange={(event) => setSilenceMinutes(event.target.value)}>
              <option value="15">15 min</option><option value="60">1 hour</option><option value="240">4 hours</option><option value="1440">24 hours</option><option value="10080">7 days</option>
            </select>
          </label>
          <button className="btn btn-secondary btn-sm" onClick={() => setGroupSimilar((current) => !current)} title="Group repeated alerts by device and type">
            {groupSimilar ? 'Grouped view' : 'Group similar'}
          </button>
        </div>
      </div>

      {/* Alert Cards List */}
      {loading ? (
        <div className="state-container" style={{ padding: '60px' }}>
          <div className="spinner"></div>
          <div className="state-title">Loading alerts...</div>
        </div>
      ) : displayAlerts.length === 0 ? (
        <div className="state-container" style={{ padding: '60px', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)' }}>
          <CheckCircle2 size={36} color="var(--status-online)" />
          <div className="state-title" style={{ marginTop: '12px' }}>No Alerts Matching Current Filter</div>
          <div className="state-desc">
            {devices.length === 0 ? 'There are no devices on the current canvas, so there are no canvas alerts to show.' : 'No alerts are recorded for devices on the current canvas.'}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {displayAlerts.map((alert) => (
            <div key={alert.id} className={`alert-card ${alert.severity.toLowerCase()}`}>
              <div className="alert-card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span className={`badge badge-${alert.severity.toLowerCase()}`}>
                    {alert.severity}
                  </span>

                  {alert.is_anomaly && (
                    <span className="badge badge-anomaly" title="Detected via statistical Z-score model">
                      <Sparkles size={11} style={{ marginRight: '3px' }} />
                      Statistical Anomaly ({alert.confidence ? `${(alert.confidence * 100).toFixed(0)}% conf` : 'Model'})
                    </span>
                  )}

                  <span style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {alert.title}
                  </span>

                  {alert.recurrence_count > 1 && (
                    <span className="brand-badge" style={{ background: '#3b82f6', color: '#ffffff' }}>
                      {alert.recurrence_count}x Occurrences
                    </span>
                  )}
                  {alert.grouped_count > 1 && (
                    <span className="brand-badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                      {alert.grouped_count} alert rows grouped
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className={`badge ${alert.state === 'ACTIVE' ? 'badge-unreachable' : alert.state === 'ACKNOWLEDGED' ? 'badge-warning' : 'badge-online'}`}>
                    {alert.state}
                  </span>

                  {alert.silence_active ? (
                    <button className="btn btn-secondary btn-sm" onClick={() => handleUnsilence(alert)} title={`Silenced until ${new Date(alert.silenced_until).toLocaleString()}`}>
                      Silenced · Unsilence
                    </button>
                  ) : (
                    <button className="btn btn-secondary btn-sm" onClick={() => handleSilence(alert)} title="Temporarily pause outbound notifications for this alert">
                      Silence
                    </button>
                  )}

                  {alert.state === 'ACTIVE' && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleAcknowledge(alert.id)}
                      title="Acknowledge alert"
                    >
                      <Check size={12} />
                      <span>Ack</span>
                    </button>
                  )}

                  {alert.state !== 'RESOLVED' && (
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleResolve(alert.id)}
                      title="Resolve alert"
                      style={{ color: '#10b981' }}
                    >
                      <CheckCircle2 size={12} />
                      <span>Resolve</span>
                    </button>
                  )}

                  <button
                    className="icon-action-btn delete"
                    onClick={() => handleDelete(alert.id)}
                    title="Delete alert permanently"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                {alert.description}
              </div>

              {alert.evidence && (
                <div className="alert-evidence-box">
                  <strong>Telemetry Evidence:</strong> {alert.evidence}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: 'var(--text-muted)', paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', gap: '14px' }}>
                  <span><strong>Device:</strong> {alert.device_name || 'Network-Wide'}</span>
                  <span><strong>Type:</strong> {alert.alert_type}</span>
                  {alert.acknowledged_by && <span><strong>Ack By:</strong> {alert.acknowledged_by}</span>}
                </div>
                <div>
                  Reported: {new Date(alert.created_at).toLocaleString()}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
