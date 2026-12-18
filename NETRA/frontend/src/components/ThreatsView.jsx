import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldAlert,
  Search,
  Filter,
  RefreshCw,
  Check,
  CheckCircle2,
  X,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api } from '../api';

export default function ThreatsView({ showToast, devices }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedThreat, setSelectedThreat] = useState(null);
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const fetchThreats = useCallback(async () => {
    if (!devices.length) {
      setAlerts([]);
      setLoading(false);
      return;
    }
    try {
      const canvasDeviceIds = new Set(devices.map((device) => String(device.id)));
      const res = await api.getAlerts({ state: 'ALL', limit: 500 });
      setAlerts(res.filter((alert) => (
        canvasDeviceIds.has(String(alert.device_id))
        && (statusFilter === 'ALL' || alert.state === statusFilter)
        && (severityFilter === 'ALL' || alert.severity === severityFilter)
      )));
    } catch (err) {
      showToast(err.message || 'Failed to load threat events', 'error');
    } finally {
      setLoading(false);
    }
  }, [devices, severityFilter, showToast, statusFilter]);

  useEffect(() => {
    fetchThreats();
  }, [fetchThreats]);

  const handleAcknowledge = async (id) => {
    try {
      await api.acknowledgeAlert(id);
      showToast(`Threat #${id} marked as acknowledged`, 'success');
      fetchThreats();
      if (selectedThreat?.id === id) {
        setSelectedThreat((prev) => ({ ...prev, state: 'ACKNOWLEDGED' }));
      }
    } catch (err) {
      showToast(err.message || 'Failed to acknowledge threat', 'error');
    }
  };

  const handleResolve = async (id) => {
    try {
      await api.resolveAlert(id);
      showToast(`Threat #${id} marked as resolved`, 'success');
      fetchThreats();
      if (selectedThreat?.id === id) {
        setSelectedThreat((prev) => ({ ...prev, state: 'RESOLVED' }));
      }
    } catch (err) {
      showToast(err.message || 'Failed to resolve threat', 'error');
    }
  };

  const filteredThreats = alerts.filter((a) => {
    if (typeFilter !== 'ALL') {
      if (typeFilter === 'ANOMALY' && !a.is_anomaly) return false;
      if (typeFilter === 'FAULT' && a.is_anomaly) return false;
    }
    if (!search) return true;
    const term = search.toLowerCase();
    return (
      a.title?.toLowerCase().includes(term) ||
      a.description?.toLowerCase().includes(term) ||
      a.device_name?.toLowerCase().includes(term) ||
      a.alert_type?.toLowerCase().includes(term) ||
      String(a.id).includes(term)
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Page Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Threat & Fault Investigation</h1>
          <p className="page-subtitle">
            Centralized telemetry anomaly analysis, security threshold breaches, and automated fault triage
          </p>
        </div>
        <div className="page-header-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setLoading(true);
              fetchThreats();
            }}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'spinner-sm' : ''} />
            <span>Refresh Threats</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="controls-bar">
        <div className="search-box">
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search threats by ID, title, device name, or keyword..."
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
            <option value="ALL">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="WARNING">Warning</option>
            <option value="INFO">Info</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <span>Status:</span>
          </div>
          <select
            className="filter-select"
            value={statusFilter}
            onChange={(e) => {
              setLoading(true);
              setStatusFilter(e.target.value);
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="RESOLVED">Resolved</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <span>Type:</span>
          </div>
          <select
            className="filter-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="ALL">All Types</option>
            <option value="FAULT">Hard Faults</option>
            <option value="ANOMALY">Statistical Anomalies</option>
          </select>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="table-card">
        {loading ? (
          <div className="state-container" style={{ padding: '60px' }}>
            <div className="spinner" />
            <div className="state-title">Loading threat telemetry...</div>
          </div>
        ) : filteredThreats.length === 0 ? (
          <div className="state-container" style={{ padding: '60px' }}>
            <CheckCircle2 size={36} color="var(--status-online)" />
            <div className="state-title">No Threat Records Matching Filter</div>
            <div className="state-desc">All telemetry checks are within normal operational thresholds.</div>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="netra-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Severity</th>
                  <th>Threat Title</th>
                  <th>Associated Device</th>
                  <th>Classification</th>
                  <th>Detection Time</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredThreats.map((threat) => {
                  const associatedDev = devices.find((d) => d.id === threat.device_id);
                  return (
                    <tr
                      key={threat.id}
                      onClick={() => setSelectedThreat(threat)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--text-muted)' }}>
                          #{threat.id}
                        </span>
                      </td>
                      <td>
                        <span className={`badge badge-${threat.severity?.toLowerCase()}`}>
                          {threat.severity}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{threat.title}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', maxWidth: '340px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {threat.description}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{threat.device_name || 'Fleet-wide'}</div>
                        {associatedDev && (
                          <span className="ip-pill" style={{ marginTop: '2px' }}>{associatedDev.ip_address}</span>
                        )}
                      </td>
                      <td>
                        {threat.is_anomaly ? (
                          <span className="badge badge-anomaly">
                            <Sparkles size={11} style={{ marginRight: '3px' }} />
                            Z-Score Anomaly
                          </span>
                        ) : (
                          <span className="badge badge-type">{threat.alert_type}</span>
                        )}
                      </td>
                      <td>
                        <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                          {new Date(threat.created_at).toLocaleString()}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${threat.state === 'ACTIVE' ? 'badge-unreachable' : threat.state === 'ACKNOWLEDGED' ? 'badge-warning' : 'badge-online'}`}>
                          {threat.state}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div className="actions-cell" style={{ justifyContent: 'flex-end' }}>
                          {threat.state === 'ACTIVE' && (
                            <button
                              className="btn btn-secondary btn-xs"
                              onClick={() => handleAcknowledge(threat.id)}
                              title="Acknowledge Threat"
                            >
                              <Check size={12} />
                              <span>Ack</span>
                            </button>
                          )}
                          {threat.state !== 'RESOLVED' && (
                            <button
                              className="btn btn-secondary btn-xs"
                              onClick={() => handleResolve(threat.id)}
                              style={{ color: 'var(--status-online)' }}
                              title="Mark Resolved"
                            >
                              <CheckCircle2 size={12} />
                              <span>Resolve</span>
                            </button>
                          )}
                          <button
                            className="btn btn-ghost btn-xs"
                            onClick={() => setSelectedThreat(threat)}
                          >
                            Details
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

      {/* Threat Details Drawer / Modal */}
      {selectedThreat && (
        <div className="modal-overlay" onClick={() => setSelectedThreat(null)}>
          <div className="modal-content wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert size={18} color={selectedThreat.severity === 'CRITICAL' ? 'var(--sev-critical)' : 'var(--sev-high)'} />
                <span>Threat Investigation — Incident #{selectedThreat.id}</span>
              </div>
              <button onClick={() => setSelectedThreat(null)} style={{ color: 'var(--text-muted)' }}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ gap: '16px' }}>
              {/* Summary Card */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px', background: 'var(--bg-secondary)', padding: '14px', borderRadius: 'var(--radius-sm)' }}>
                <div>
                  <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {selectedThreat.title}
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    {selectedThreat.description}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <span className={`badge badge-${selectedThreat.severity?.toLowerCase()}`}>
                    {selectedThreat.severity}
                  </span>
                  <span className={`badge ${selectedThreat.state === 'ACTIVE' ? 'badge-unreachable' : selectedThreat.state === 'ACKNOWLEDGED' ? 'badge-warning' : 'badge-online'}`}>
                    {selectedThreat.state}
                  </span>
                </div>
              </div>

              {/* Metadata Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '12px' }}>
                <div><strong>Associated Device:</strong> {selectedThreat.device_name || 'Fleet-Wide'}</div>
                <div><strong>Threat Classification:</strong> {selectedThreat.alert_type}</div>
                <div><strong>Detected At:</strong> {new Date(selectedThreat.created_at).toLocaleString()}</div>
                <div><strong>Recurrence Count:</strong> {selectedThreat.recurrence_count || 1}x occurrences</div>
              </div>

              {/* Evidence Box */}
              {selectedThreat.evidence && (
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                    Telemetry Evidence & System Audit
                  </div>
                  <div className="alert-evidence-box">
                    {selectedThreat.evidence}
                  </div>
                </div>
              )}

              {/* Risk Assessment & Recommended Action */}
              <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Zap size={14} color="var(--accent-primary)" />
                  <span>Automated Risk Assessment & Remediation Advisory</span>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  {selectedThreat.severity === 'CRITICAL'
                    ? 'Host failure or unresponsiveness detected on an essential network node. Recommend verifying physical power, link interface connectivity, and upstream routing convergence.'
                    : 'Performance degradation or telemetry variance outside of calculated rolling baseline. Recommend inspecting SNMP interface counters for packet drops or bandwidth congestion.'}
                </p>
              </div>
            </div>

            <div className="modal-footer">
              {selectedThreat.state === 'ACTIVE' && (
                <button
                  className="btn btn-secondary"
                  onClick={() => handleAcknowledge(selectedThreat.id)}
                >
                  <Check size={14} />
                  <span>Acknowledge Incident</span>
                </button>
              )}
              {selectedThreat.state !== 'RESOLVED' && (
                <button
                  className="btn btn-primary"
                  onClick={() => handleResolve(selectedThreat.id)}
                >
                  <CheckCircle2 size={14} />
                  <span>Mark as Resolved</span>
                </button>
              )}
              <button className="btn btn-secondary" onClick={() => setSelectedThreat(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
