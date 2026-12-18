import React, { useState, useEffect, useCallback } from 'react';
import {
  Clock,
  Search,
  Filter,
  RefreshCw,
  X,
} from 'lucide-react';
import { api } from '../api';

export default function EventLogsView({ devices, showToast }) {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [selectedLog, setSelectedLog] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchEvents = useCallback(async () => {
    if (!devices.length) {
      setEvents([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const namesById = new Map(devices.map((device) => [String(device.id), device]));
    const persistedDevices = devices.filter((device) => Number.isInteger(Number(device.id)) && Number(device.id) > 0 && Number(device.id) < 1000000000);
    try {
      const histories = await Promise.allSettled(
        persistedDevices.map((device) => api.getDeviceHistory(device.id, 20))
      );
      const records = [];
      histories.forEach((result, index) => {
        if (result.status !== 'fulfilled') return;
        const device = persistedDevices[index];
        (result.value || []).forEach((log) => {
          records.push({
            id: `monitor-${log.id}`,
            timestamp: log.checked_at,
            source: 'MONITORING',
            eventType: `CHECK_${log.status}`,
            device: device.name || `Device ${device.id}`,
            ipAddress: device.ip_address || '—',
            severity: log.status === 'UNREACHABLE' ? 'CRITICAL' : log.status === 'UNKNOWN' ? 'INFO' : 'INFO',
            message: log.details || `Recorded reachability status: ${log.status}.`,
          });
        });
      });

      const changes = await api.getTopologyChanges(200).catch(() => []);
      const canvasIds = new Set(devices.map((device) => String(device.id)));
      (changes || []).forEach((change) => {
        const relatedIds = [change.source_device_id, change.target_device_id].filter((id) => id !== null && id !== undefined);
        if (!relatedIds.some((id) => canvasIds.has(String(id)))) return;
        const device = namesById.get(String(change.source_device_id)) || namesById.get(String(change.target_device_id));
        records.push({
          id: `topology-${change.id}`,
          timestamp: change.detected_at,
          source: 'TOPOLOGY',
          eventType: change.change_type,
          device: device?.name || 'Topology',
          ipAddress: device?.ip_address || '—',
          severity: 'INFO',
          message: change.description,
        });
      });

      setEvents(records.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)));
    } catch (err) {
      showToast(err.message || 'Failed to load event logs', 'error');
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [devices, showToast]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleRefresh = () => {
    fetchEvents();
  };

  const filteredEvents = events.filter((ev) => {
    if (sourceFilter !== 'ALL' && ev.source !== sourceFilter) return false;
    if (severityFilter !== 'ALL' && ev.severity !== severityFilter) return false;
    if (!search) return true;
    const term = search.toLowerCase();
    return (
      ev.message.toLowerCase().includes(term) ||
      ev.device.toLowerCase().includes(term) ||
          ev.ipAddress.toLowerCase().includes(term) ||
      ev.eventType.toLowerCase().includes(term)
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Unified Event Log Explorer</h1>
          <p className="page-subtitle">
            Recorded monitoring checks and topology changes for devices on the current canvas
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-secondary btn-sm" onClick={handleRefresh} disabled={loading}>
            <RefreshCw size={13} />
            <span>Refresh Logs</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="controls-bar">
        <div className="search-box">
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search events by device, IP, message, or event type..."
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
            <span>Source:</span>
          </div>
          <select
            className="filter-select"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          >
            <option value="ALL">All Sources</option>
            <option value="MONITORING">Monitoring</option>
            <option value="TOPOLOGY">Topology</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <span>Severity:</span>
          </div>
          <select
            className="filter-select"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
          >
            <option value="ALL">All Severities</option>
            <option value="INFO">Info</option>
            <option value="CRITICAL">Critical</option>
          </select>
        </div>
      </div>

      {/* Log Records Table */}
      <div className="table-card">
        <div className="table-responsive">
          <table className="netra-table">
            <thead>
              <tr>
                <th style={{ width: '170px' }}>Timestamp</th>
                <th>Source</th>
                <th>Event Type</th>
                <th>Device</th>
                <th>IP Address</th>
                <th>Severity</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {!loading && filteredEvents.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '32px' }}>
                    {devices.length === 0 ? 'No devices on the current canvas. Add devices to see their recorded events.' : 'No recorded events for the current canvas.'}
                  </td>
                </tr>
              )}
              {filteredEvents.map((ev) => (
                <tr
                  key={ev.id}
                  onClick={() => setSelectedLog(ev)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--text-muted)' }}>
                      {new Date(ev.timestamp).toLocaleTimeString()} · {new Date(ev.timestamp).toLocaleDateString()}
                    </span>
                  </td>
                  <td>
                    <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--accent-primary)' }}>
                      {ev.source}
                    </span>
                  </td>
                  <td>
                    <span className="badge badge-type">{ev.eventType}</span>
                  </td>
                  <td style={{ fontWeight: 600 }}>{ev.device}</td>
                  <td>
                    <span className="ip-pill">{ev.ipAddress}</span>
                  </td>
                  <td>
                    <span className={`badge ${ev.severity === 'CRITICAL' ? 'badge-unreachable' : 'badge-info'}`}>
                      {ev.severity}
                    </span>
                  </td>
                  <td style={{ maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {ev.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Log Modal */}
      {selectedLog && (
        <div className="modal-overlay" onClick={() => setSelectedLog(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Clock size={16} color="var(--accent-primary)" />
                <span>Log Record Details — {selectedLog.id}</span>
              </div>
              <button onClick={() => setSelectedLog(null)} style={{ color: 'var(--text-muted)' }}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ gap: '12px', fontSize: '13px' }}>
              <div><strong>Timestamp:</strong> <span style={{ fontFamily: 'var(--font-mono)' }}>{new Date(selectedLog.timestamp).toISOString()}</span></div>
              <div><strong>Source Subsystem:</strong> {selectedLog.source}</div>
              <div><strong>Event Type:</strong> {selectedLog.eventType}</div>
              <div><strong>Device Name:</strong> {selectedLog.device}</div>
              <div><strong>IPv4 Address:</strong> <span className="ip-pill">{selectedLog.ipAddress}</span></div>
              <div><strong>Severity:</strong> <span className={`badge ${selectedLog.severity === 'CRITICAL' ? 'badge-unreachable' : 'badge-info'}`}>{selectedLog.severity}</span></div>
              <div style={{ marginTop: '8px' }}>
                <strong>Event Message / Raw Payload:</strong>
                <div style={{ marginTop: '4px', padding: '10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)', fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: 1.5 }}>
                  {selectedLog.message}
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setSelectedLog(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
