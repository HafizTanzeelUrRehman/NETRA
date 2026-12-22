import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FileText,
  Download,
  Printer,
  Calendar,
  RefreshCw,
  Search
} from 'lucide-react';
import { summarize } from './AnalyticsView';

const REPORT_OPTIONS = [
  { id: 'device_inventory', title: 'Device Inventory Report', desc: 'Canvas devices, configured addresses and simulated DHCP leases' },
  { id: 'network_availability', title: 'Network Availability Report', desc: 'Current PC reachability and simulated probe loss' },
  { id: 'device_health', title: 'Device Health & Telemetry Report', desc: 'Estimated RTT and reachability for each PC' },
  { id: 'bandwidth_utilization', title: 'Bandwidth Utilization Report', desc: 'Router capacity, demand, forwarded traffic and queue behavior' },
  { id: 'alert_history', title: 'Alert History & Audit Report', desc: 'Detected, acknowledged and resolved incidents in this canvas session' },
  { id: 'topology_summary', title: 'Topology & Connectivity Summary', desc: 'Device counts and cable connections on the current canvas' },
];

export default function ReportsView({ showToast, devices, topologyData, simulation, incidents, linkDelay }) {
  const [selectedReport, setSelectedReport] = useState('device_inventory');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const reportRequestRef = useRef(0);

  const generateReport = useCallback(async () => {
    const requestId = ++reportRequestRef.current;
    if (!devices.length) {
      setReportData(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const byId = new Map(devices.map(device => [String(device.id), device]));
      const ratio = (value, total) => total ? (value * 100 / total).toFixed(1) + '%' : '—';
      const decimal = value => Number(value.toFixed(3));
      const data = ['network_availability', 'device_health', 'bandwidth_utilization'].includes(selectedReport)
        ? summarize(devices, simulation, linkDelay) : null;
      let records;
      switch (selectedReport) {
        case 'device_inventory':
          records = devices.map(device => {
            const address = simulation.settings.get(String(device.id));
            const ip = address && [24, 16, 8, 0].map(shift => (address.ip >>> shift) & 255).join('.');
            return {
              Device: device.name,
              Type: device.device_type,
              Model: device.model || '—',
              'IPv4 address': ip ? ip + '/' + address.prefix
                : device.device_type === 'Computer' && device.ip_assignment === 'DHCP' ? 'DHCP pending' : device.ip_address || '—',
              Assignment: device.ip_assignment || '—',
            };
          });
          break;
        case 'network_availability':
          records = [
            { Metric: 'Network availability', Value: ratio(data.online, data.attempts ? simulation.pcs.length : 0) },
            { Metric: 'PCs that can reach a peer', Value: data.online },
            { Metric: 'Total PCs', Value: simulation.pcs.length },
            { Metric: 'Reachable PC pairs', Value: data.replies },
            { Metric: 'Total PC pairs', Value: data.attempts },
            { Metric: 'Expected packet loss', Value: ratio(data.attempts - data.replies + data.congestionLoss, data.attempts) },
          ];
          break;
        case 'device_health':
          records = simulation.pcs.map(pc => {
            const row = data.perPc.get(String(pc.id));
            const assigned = simulation.settings.has(String(pc.id));
            return {
              PC: pc.name,
              Status: row.replies ? 'ONLINE' : assigned && row.attempts ? 'UNREACHABLE'
                : pc.ip_assignment === 'DHCP' && !assigned ? 'DHCP pending' : 'Not checked',
              'Reachable peers': row.replies + ' / ' + row.attempts,
              'Estimated RTT (ms)': row.replies ? decimal(row.delay / row.replies) : '—',
              'Expected packet loss': ratio(row.attempts - row.replies + row.congestionLoss, row.attempts),
            };
          });
          break;
        case 'bandwidth_utilization':
          records = [...data.routers].map(([id, router]) => ({
            Router: router.name,
            'Capacity (Mbps)': router.capacity,
            'Offered (Mbps)': decimal(router.demand),
            'Forwarded (Mbps)': decimal(router.forwarded),
            Utilization: ratio(router.forwarded, router.capacity),
            'Queue delay (ms)': decimal(router.queueMs),
            'Expected buffer drop': ratio(router.dropProbability, 1),
            'Traffic by PC': data.flows.filter(flow => flow.route.includes(id))
              .map(flow => flow.pc.name + ': ' + decimal(flow.forwarded) + ' Mbps').join(' · ') || '—',
          }));
          break;
        case 'alert_history':
          records = incidents.filter(incident => {
            const date = new Date(incident.openedAt);
            return (!startDate || date >= new Date(startDate + 'T00:00:00')) &&
              (!endDate || date <= new Date(endDate + 'T23:59:59.999'));
          }).map(incident => ({
            Incident: incident.title, Scope: incident.scope, Severity: incident.severity, Status: incident.state,
            Detected: new Date(incident.openedAt).toLocaleString(),
            Resolved: incident.resolvedAt ? new Date(incident.resolvedAt).toLocaleString() : '—',
            Evidence: [...incident.evidence.map(item => item.label + ': ' + item.value), incident.detail].filter(Boolean).join(' · '),
          }));
          break;
        default: {
          const edges = (topologyData?.edges || []).filter(edge => byId.has(String(edge.source)) && byId.has(String(edge.target)));
          records = [
            { Metric: 'Devices on Current Canvas', Value: devices.length },
            { Metric: 'Links on Current Canvas', Value: edges.length },
            ...edges.map((edge, index) => ({
              Metric: `Link ${index + 1}: ${byId.get(String(edge.source)).name} → ${byId.get(String(edge.target)).name}`,
              Value: [edge.local_interface, edge.remote_interface, edge.cable_type, edge.status].filter(Boolean).join(' · ') || 'Canvas link',
            })),
          ];
        }
      }

      if (requestId !== reportRequestRef.current) return;
      setReportData({
        records,
        metadata: { generated_at: new Date().toISOString(), total_records: records.length },
      });
    } catch (err) {
      if (requestId !== reportRequestRef.current) return;
      setReportData(null);
      showToast(err.message || 'Failed to generate report', 'error');
    } finally {
      if (requestId === reportRequestRef.current) setLoading(false);
    }
  }, [devices, endDate, incidents, linkDelay, selectedReport, showToast, simulation, startDate, topologyData]);

  useEffect(() => {
    generateReport();
    return () => { reportRequestRef.current += 1; };
  }, [generateReport]);

  const handleDownloadCsv = () => {
    if (!reportData?.records?.length) return;
    const columns = Object.keys(reportData.records[0]);
    const escapeCsv = (value) => {
      const raw = String(value ?? '');
      const safe = typeof value === 'string' && /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [columns, ...reportData.records.map((record) => columns.map((column) => record[column]))]
      .map((row) => row.map(escapeCsv).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `netra-${selectedReport}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exporting report as CSV download...', 'success');
  };

  const handlePrintHtml = () => {
    if (!reportData?.records?.length) return;
    const columns = Object.keys(reportData.records[0]);
    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[character]));
    const header = columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('');
    const rows = reportData.records.map((record) => `<tr>${columns.map((column) => `<td>${escapeHtml(record[column])}</td>`).join('')}</tr>`).join('');
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showToast('Allow pop-ups to print or save this report.', 'warning');
      return;
    }
    printWindow.document.write(`<!doctype html><html><head><title>NETRA Report</title><style>body{font:14px Arial,sans-serif;padding:24px;color:#1f2933}h1{font-size:20px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border:1px solid #d5ddd8}th{background:#edf2ee}</style></head><body><h1>${escapeHtml(REPORT_OPTIONS.find((item) => item.id === selectedReport)?.title || 'Network Report')}</h1><p>Current canvas · ${devices.length} devices · Generated ${new Date().toLocaleString()}</p><table><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table></body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  const filteredRecords = (reportData?.records || []).filter((r) => {
    if (!search) return true;
    const term = search.toLowerCase();
    return Object.values(r).some((v) => String(v).toLowerCase().includes(term));
  });

  const columns = reportData?.records && reportData.records.length > 0 ? Object.keys(reportData.records[0]) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileText size={20} color="var(--accent-primary)" />
            Network Reporting & Telemetry Auditing
          </h2>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
            Reports are limited to devices and links on the current canvas
          </div>
        </div>

        {/* Action Buttons */}
        {devices.length > 0 && <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className="btn btn-secondary btn-sm"
            onClick={handleDownloadCsv}
            disabled={loading || !devices.length || !reportData?.records?.length}
            title="Download report as RFC 4180 CSV file"
          >
            <Download size={14} color="var(--status-online)" />
            <span>Export CSV</span>
          </button>

          <button
            className="btn btn-secondary btn-sm"
            onClick={handlePrintHtml}
            disabled={loading || !devices.length || !reportData?.records?.length}
            title="Open print-ready HTML view for printing or saving to PDF"
          >
            <Printer size={14} color="var(--accent-primary)" />
            <span>Print / Save PDF</span>
          </button>

          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setLoading(true);
              generateReport();
            }}
            disabled={loading || !devices.length}
          >
            <RefreshCw size={13} className={loading ? 'spinner-sm' : ''} />
            <span>Generate Report</span>
          </button>
        </div>}
      </div>

      {/* Report Selection Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
        {REPORT_OPTIONS.map((opt) => (
          <button
            type="button"
            key={opt.id}
            onClick={() => {
              if (selectedReport === opt.id) {
                setLoading(true);
                generateReport();
                return;
              }
              setLoading(true);
              setSelectedReport(opt.id);
            }}
            style={{
              background: selectedReport === opt.id ? 'var(--accent-soft)' : 'var(--bg-surface)',
              border: `1px solid ${selectedReport === opt.id ? 'var(--accent-primary)' : 'var(--border-color)'}`,
              borderRadius: 'var(--radius-md)',
              padding: '14px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              width: '100%',
              textAlign: 'left',
              font: 'inherit'
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '14px', color: selectedReport === opt.id ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
              {opt.title}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
              {opt.desc}
            </div>
          </button>
        ))}
      </div>

      {/* Date Range & Search Toolbar */}
      {devices.length > 0 && <div className="toolbar-section" style={{ marginBottom: 0 }}>
        <div className="search-box">
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search within report records..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {selectedReport === 'alert_history' && <div className="filter-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
            <Calendar size={14} />
            <span>From:</span>
          </div>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={(e) => {
              setLoading(true);
              setStartDate(e.target.value);
            }}
            style={{ colorScheme: 'light' }}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '6px' }}>
            <span>To:</span>
          </div>
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={(e) => {
              setLoading(true);
              setEndDate(e.target.value);
            }}
            style={{ colorScheme: 'light' }}
          />
        </div>}
      </div>}

      {/* Report Records Table */}
      <div className="report-container">
        {devices.length === 0 ? (
          <div className="state-container" style={{ padding: '60px' }}>
            <FileText size={36} className="state-icon" />
            <div className="state-title">No reports yet</div>
            <div className="state-desc">Place a device on the current canvas to generate reports for this topology.</div>
          </div>
        ) : loading ? (
          <div className="state-container" style={{ padding: '60px' }}>
            <div className="spinner"></div>
            <div className="state-title">Generating network report...</div>
          </div>
        ) : !reportData || reportData.records.length === 0 || filteredRecords.length === 0 ? (
          <div className="state-container" style={{ padding: '60px' }}>
            <FileText size={36} className="state-icon" />
            <div className="state-title">{search ? 'No records match your search' : 'No records found for this report'}</div>
            <div className="state-desc">Try a different report category or clear the search filter.</div>
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', fontSize: '12px', color: 'var(--text-secondary)' }}>
              <span>Showing <strong>{filteredRecords.length}</strong> of <strong>{reportData.metadata.total_records}</strong> records</span>
              <span>Generated at: {new Date(reportData.metadata.generated_at).toLocaleString()}</span>
            </div>

            <div className="table-responsive" style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table className="netra-table">
                <thead>
                  <tr>
                    {columns.map((col) => (
                      <th key={col}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredRecords.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {columns.map((col) => (
                        <td key={col}>
                          {col.includes('Status') ? (
                            <span className={`badge ${row[col] === 'ONLINE' || row[col] === 'UP' ? 'badge-online' : row[col] === 'UNREACHABLE' || row[col] === 'DOWN' ? 'badge-unreachable' : 'badge-unknown'}`}>
                              {row[col]}
                            </span>
                          ) : (
                            String(row[col] ?? '—')
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
