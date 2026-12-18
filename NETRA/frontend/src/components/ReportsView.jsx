import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FileText,
  Download,
  Printer,
  Calendar,
  RefreshCw,
  Search
} from 'lucide-react';
import { api } from '../api';

const REPORT_OPTIONS = [
  { id: 'device_inventory', title: 'Device Inventory Report', desc: 'Complete asset list, hardware types, locations, and configured SNMP versions' },
  { id: 'network_availability', title: 'Network Availability Report', desc: 'Uptime percentage, total probes, successful replies, and unreachable counts' },
  { id: 'device_health', title: 'Device Health & Telemetry Report', desc: 'Live latency, CPU/memory resource utilization, interfaces, and active alarms' },
  { id: 'bandwidth_utilization', title: 'Bandwidth Utilization Report', desc: 'Inbound and outbound throughput rates, interface status, and capacity metrics' },
  { id: 'alert_history', title: 'Alert History & Audit Report', desc: 'Historical log of all threshold faults, statistical anomalies, and resolutions' },
  { id: 'topology_summary', title: 'Topology & Connectivity Summary', desc: 'Discovered link statistics (LLDP/CDP/Manual) and network graph hubs' },
];

export default function ReportsView({ showToast, devices, topologyData }) {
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
      const res = selectedReport === 'topology_summary'
        ? { records: [], metadata: { generated_at: new Date().toISOString() } }
        : await api.viewReport(selectedReport, startDate, endDate);
      const canvasIds = new Set(devices.map((device) => String(device.id)));
      const canvasNames = new Set(devices.map((device) => device.name).filter(Boolean));
      const canvasIps = new Set(devices.map((device) => device.ip_address).filter(Boolean));

      let records;
      if (selectedReport === 'topology_summary') {
        const edges = (topologyData?.edges || []).filter((edge) => (
          canvasIds.has(String(edge.source)) && canvasIds.has(String(edge.target))
        ));
        const byDiscovery = (source) => edges.filter((edge) => String(edge.discovery_source || edge.source_type || '').toUpperCase() === source).length;
        records = [
          { Metric: 'Devices on Current Canvas', Value: String(devices.length) },
          { Metric: 'Links on Current Canvas', Value: String(edges.length) },
          { Metric: 'LLDP Links', Value: String(byDiscovery('LLDP')) },
          { Metric: 'CDP Links', Value: String(byDiscovery('CDP')) },
          { Metric: 'Manual Links', Value: String(byDiscovery('MANUAL')) },
          ...edges.map((edge, index) => {
            const source = devices.find((device) => String(device.id) === String(edge.source));
            const target = devices.find((device) => String(device.id) === String(edge.target));
            return {
              Metric: `Link ${index + 1}: ${source?.name || edge.source} → ${target?.name || edge.target}`,
              Value: edge.discovery_source || edge.cable_type || 'Canvas link',
            };
          }),
        ];
      } else {
        records = (res.records || []).filter((record) => {
          if (selectedReport === 'alert_history') {
            return record['Device ID'] !== null
              && record['Device ID'] !== undefined
              && canvasIds.has(String(record['Device ID']));
          }
          if (record['Device ID'] !== undefined) return canvasIds.has(String(record['Device ID']));
          const name = record['Device Name'] || record.Name || record.Device;
          if (name) return canvasNames.has(String(name));
          const ip = record['IP Address'] || record['Device IP'];
          return ip ? canvasIps.has(String(ip)) : false;
        });
      }

      if (requestId !== reportRequestRef.current) return;
      setReportData({
        ...res,
        records,
        metadata: { ...res.metadata, total_records: records.length },
      });
    } catch (err) {
      if (requestId !== reportRequestRef.current) return;
      setReportData(null);
      showToast(err.message || 'Failed to generate report', 'error');
    } finally {
      if (requestId === reportRequestRef.current) setLoading(false);
    }
  }, [devices, endDate, selectedReport, showToast, startDate, topologyData]);

  useEffect(() => {
    generateReport();
    return () => { reportRequestRef.current += 1; };
  }, [generateReport]);

  const handleDownloadCsv = () => {
    if (!reportData?.records?.length) return;
    const columns = Object.keys(reportData.records[0]);
    const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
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

        <div className="filter-group">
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
        </div>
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
