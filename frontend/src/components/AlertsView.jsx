import React, { useState } from 'react';

export default function AlertsView({ incidents, onAcknowledge }) {
  const [filter, setFilter] = useState('ALL');
  const visible = incidents.filter(item => filter === 'ALL' || item.state === filter);
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <header className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Alerts</h1>
          <p className="page-subtitle">Incident history for this canvas session. Alerts resolve when their conditions clear.</p>
        </div>
      </header>
      <div className="controls-bar">
        <label className="filter-group">Status
          <select className="filter-select" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="ALL">All ({incidents.length})</option>
            <option value="ACTIVE">Active</option>
            <option value="ACKNOWLEDGED">Acknowledged</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </label>
      </div>
      <section className="topology-card">
        {visible.length ? (
          <div className="table-responsive"><table className="netra-table">
            <thead><tr><th>Severity</th><th>Incident</th><th>Status</th><th>Detected</th><th>Resolved</th><th>Actions</th></tr></thead>
            <tbody>{[...visible].reverse().map(incident => (
              <tr key={incident.eventId}>
                <td>{incident.severity}</td>
                <td><strong>{incident.title}</strong><div>{incident.scope}</div>
                  <details><summary>Evidence</summary>
                    {incident.evidence.map(item => <div key={item.label}>{item.label} <strong>{item.value}</strong></div>)}
                    {incident.detail && <div>{incident.detail}</div>}
                  </details>
                </td>
                <td><span className={`badge ${incident.state === 'ACTIVE' ? 'badge-unreachable'
                  : incident.state === 'ACKNOWLEDGED' ? 'badge-warning' : 'badge-online'}`}>
                  {incident.state === 'ACTIVE' ? 'Active' : incident.state === 'ACKNOWLEDGED' ? 'Acknowledged' : 'Resolved'}
                </span></td>
                <td>{new Date(incident.openedAt).toLocaleTimeString()}</td>
                <td>{incident.resolvedAt ? new Date(incident.resolvedAt).toLocaleTimeString() : '—'}</td>
                <td>{incident.state === 'ACTIVE' ? (
                  <button className="btn btn-secondary btn-sm" onClick={() => onAcknowledge(incident.eventId)}>
                    Acknowledge
                  </button>
                ) : '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <p>{incidents.length ? 'No alerts match this filter.' : 'No simulation incidents recorded on this canvas yet.'}</p>}
      </section>
    </div>
  );
}
