import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Bell, RefreshCw, Router, Waves } from 'lucide-react';
import { api } from '../api';

const KIND_LABELS = { SYSLOG: 'Syslog', SNMP_TRAP: 'SNMP traps', NETFLOW_V5: 'NetFlow v5' };

export default function TelemetryView({ showToast }) {
  const [status, setStatus] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const [deliveryRows, setDeliveryRows] = useState([]);
  const [events, setEvents] = useState([]);
  const [flow, setFlow] = useState(null);
  const [source, setSource] = useState('ALL');
  const [hours, setHours] = useState('24');
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [collectorStatus, deliveryStatus, deliveryHistory, eventRows, flowData] = await Promise.all([
        api.getTelemetryStatus(), api.getAlertDeliveryStatus(), api.getAlertDeliveries(25),
        api.getTelemetryEvents({ source, hours, limit: 200 }), api.getFlowSummary(Number(hours)),
      ]);
      setStatus(collectorStatus);
      setDelivery(deliveryStatus);
      setDeliveryRows(deliveryHistory);
      setEvents(eventRows);
      setFlow(flowData);
    } catch (error) {
      showToast(error.message || 'Could not load telemetry status.', 'error');
    } finally {
      setLoading(false);
    }
  }, [hours, showToast, source]);

  useEffect(() => {
    const timer = window.setTimeout(() => { refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const handleRefresh = () => {
    setLoading(true);
    refresh();
  };

  const number = (value) => new Intl.NumberFormat().format(value || 0);
  const collectorRows = status?.collectors || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="view-header-row">
        <div>
          <h2 className="view-title"><Activity size={19} /> Telemetry & Alert Delivery</h2>
          <p className="view-subtitle">Incoming syslog, SNMP traps, NetFlow v5 and outbound alert channels.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={handleRefresh} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'spinner-sm' : ''} /> Refresh
        </button>
      </div>

      <div className="notice-card">
        <strong>Listeners need network-device configuration.</strong>
        <span> Enable the selected listener in the backend <code>.env</code>, restart NETRA, then point devices to this computer. Syslog uses UDP 5514, SNMP v1/v2c traps use UDP 2162, and NetFlow v5 uses UDP 2055 by default.</span>
      </div>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
        {collectorRows.map((collector) => (
          <div className="stat-card" key={collector.kind} style={{ padding: 16 }}>
            <span className="stat-label">{KIND_LABELS[collector.kind] || collector.kind}</span>
            <div className="stat-value" style={{ fontSize: 20, color: collector.listening ? 'var(--status-online)' : 'var(--text-secondary)' }}>
              {collector.listening ? 'Listening' : collector.enabled ? 'Unavailable' : 'Disabled'}
            </div>
            <div className="stat-caption">{collector.bind || '0.0.0.0'}:{collector.port || '—'} · {number(collector.received)} received</div>
            {collector.last_error && <div className="field-hint" style={{ color: 'var(--sev-critical)' }}>{collector.last_error}</div>}
          </div>
        ))}
        <div className="stat-card" style={{ padding: 16 }}>
          <span className="stat-label">Stored telemetry</span>
          <div className="stat-value" style={{ fontSize: 20 }}>{number(status?.stored_events)} events</div>
          <div className="stat-caption">{number(status?.stored_flows)} flow records retained</div>
        </div>
      </div>

      <section className="surface-card" style={{ padding: 18 }}>
        <div className="section-heading-row">
          <div>
            <h3><Bell size={16} /> Outbound alert channels</h3>
            <p className="view-subtitle">Only newly-created alert groups enqueue a notification; repeat occurrences increment the existing alert.</p>
          </div>
        </div>
        <div className="channel-status-row">
          <span className={`status-pill ${delivery?.webhook_configured ? 'online' : 'muted'}`}>Webhook {delivery?.webhook_configured ? 'configured' : 'not configured'}</span>
          <span className={`status-pill ${delivery?.email_configured ? 'online' : 'muted'}`}>Email {delivery?.email_configured ? 'configured' : 'not configured'}</span>
          <span className="status-pill muted">Queue: {number(delivery?.queue?.pending)} pending · {number(delivery?.queue?.failed)} failed · {number(delivery?.queue?.sent)} sent</span>
        </div>
        <p className="field-hint">Set webhook and SMTP values in backend <code>.env</code>. Credentials stay on the backend; failed deliveries retry automatically with a limit.</p>
        {deliveryRows.length > 0 && <div className="delivery-history-list">{deliveryRows.slice(0, 8).map((row) => (
          <div className="delivery-history-row" key={row.id}>
            <span className={`status-pill ${row.state === 'SENT' ? 'online' : row.state === 'FAILED' ? 'offline' : 'muted'}`}>{row.state}</span>
            <strong>{row.alert_title || `Alert #${row.alert_id}`}</strong>
            <span>{row.channel} · {row.target} · {row.attempts} attempts</span>
            {row.last_error && <small>{row.last_error}</small>}
          </div>
        ))}</div>}
      </section>

      <div className="toolbar-section" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Waves size={15} /><strong>Recent telemetry</strong></div>
        <div className="filter-group">
          <label>Source <select className="filter-select" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="ALL">All sources</option><option value="SYSLOG">Syslog</option><option value="SNMP_TRAP">SNMP traps</option>
          </select></label>
          <label>Window <select className="filter-select" value={hours} onChange={(event) => setHours(event.target.value)}>
            <option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option><option value="720">30 days</option>
          </select></label>
        </div>
      </div>

      {events.length ? (
        <div className="surface-card table-scroll-wrap">
          <table className="data-table">
            <thead><tr><th>Received</th><th>Source</th><th>Severity</th><th>Device / IP</th><th>Message</th></tr></thead>
            <tbody>{events.map((event) => (
              <tr key={event.id}>
                <td>{new Date(event.received_at).toLocaleString()}</td>
                <td>{KIND_LABELS[event.source] || event.source}</td>
                <td><span className={`status-pill ${['CRITICAL', 'ALERT', 'EMERGENCY', 'ERROR'].includes(event.severity) ? 'offline' : 'muted'}`}>{event.severity}</span></td>
                <td>{event.device_name || event.source_ip}</td>
                <td className="telemetry-message-cell">{event.message}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : (
        <div className="state-container surface-card" style={{ padding: 32 }}><Router size={28} color="var(--text-muted)" /><div className="state-title">No syslog or trap events in this window</div><div className="state-desc">Once a device sends telemetry, its events will appear here.</div></div>
      )}

      <section className="surface-card" style={{ padding: 18 }}>
        <div className="section-heading-row">
          <div><h3><Waves size={16} /> NetFlow v5 summary</h3><p className="view-subtitle">Flow export is disabled until the NetFlow v5 listener is enabled.</p></div>
          <div className="channel-status-row"><span className="status-pill muted">{number(flow?.flows)} flows</span><span className="status-pill muted">{number(flow?.packets)} packets</span><span className="status-pill muted">{number(flow?.bytes)} bytes</span></div>
        </div>
        {flow?.top_talkers?.length ? (
          <div className="backup-device-grid">{flow.top_talkers.slice(0, 8).map((talker) => <div className="mini-summary-card" key={talker.ip_address}><strong>{talker.ip_address}</strong><span>{number(talker.bytes)} bytes</span><small>{number(talker.packets)} packets</small></div>)}</div>
        ) : <div className="empty-inline">No flow records received in the selected window.</div>}
      </section>
    </div>
  );
}
