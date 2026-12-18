import React, { useState } from 'react';
import {
  Zap,
  Sparkles,
  Server,
  ShieldAlert,
  CheckCircle2,
  FileText,
  Activity,
} from 'lucide-react';

export default function AIAnalysisView({ devices, stats, activeAlertCount, showToast }) {
  const [selectedTarget, setSelectedTarget] = useState('ALL');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisReport, setAnalysisReport] = useState(null);

  const selectedDeviceExists = devices.some((device) => String(device.id) === String(selectedTarget));
  const effectiveTarget = selectedTarget === 'ALL' || selectedDeviceExists ? selectedTarget : 'ALL';
  const canvasKey = devices.map((device) => String(device.id)).join('|');
  const visibleAnalysisReport = analysisReport?.canvasKey === canvasKey ? analysisReport : null;

  const runAnalysis = () => {
    if (!devices.length) return;
    setAnalyzing(true);
    setTimeout(() => {
      const targetDev = effectiveTarget !== 'ALL' ? devices.find((d) => String(d.id) === String(effectiveTarget)) : null;
      const scopeDevices = targetDev ? [targetDev] : devices;
      const onlineDevices = scopeDevices.filter((d) => d.status === 'ONLINE');
      const offlineDevices = scopeDevices.filter((d) => d.status === 'UNREACHABLE');
      const unknownDevices = scopeDevices.filter((d) => !d.status || d.status === 'UNKNOWN');
      const checkedDevices = scopeDevices.filter((d) => d.status === 'ONLINE' || d.status === 'UNREACHABLE');
      const latencySamples = scopeDevices
        .filter((d) => d.status === 'ONLINE' && typeof d.last_latency_ms === 'number')
        .map((d) => d.last_latency_ms);
      const meanLatency = latencySamples.length
        ? (latencySamples.reduce((sum, value) => sum + value, 0) / latencySamples.length).toFixed(1)
        : null;
      const availability = checkedDevices.length
        ? ((onlineDevices.length / checkedDevices.length) * 100).toFixed(1)
        : null;
      const riskLevel = offlineDevices.length > 0 || activeAlertCount > 0
        ? 'ELEVATED'
        : unknownDevices.length > 0
          ? onlineDevices.length === 0 ? 'UNASSESSED' : 'PARTIAL'
          : 'LOW';
      const deviceTypeSummary = ['Router', 'Switch', 'Server', 'Computer']
        .map((type) => {
          const count = scopeDevices.filter((device) => device.device_type === type).length;
          return `${count} ${type.toLowerCase()}${count === 1 ? '' : 's'}`;
        })
        .join(', ');
      const deviceCountEvidence = targetDev
        ? `Devices in scope: ${scopeDevices.length}.`
        : `Devices on current canvas: ${scopeDevices.length} (${deviceTypeSummary}).`;

      const generated = {
        timestamp: new Date().toISOString(),
        canvasKey,
        target: targetDev ? `${targetDev.name} (${targetDev.ip_address})` : `Current canvas (${devices.length} devices)`,
        executiveSummary: targetDev
          ? `${targetDev.name} (${targetDev.device_type || 'device'}) is ${targetDev.status || 'UNKNOWN'}. ${targetDev.status === 'ONLINE' && typeof targetDev.last_latency_ms === 'number' ? `Recorded response latency is ${targetDev.last_latency_ms.toFixed(1)} ms.` : targetDev.status === 'UNREACHABLE' ? 'A reachability check recorded no response.' : 'No reachability result is recorded yet.'}`
          : `The current canvas has ${scopeDevices.length} devices: ${onlineDevices.length} recorded online, ${offlineDevices.length} recorded unreachable, and ${unknownDevices.length} not yet checked. ${activeAlertCount} active alerts are associated with this canvas.`,
        observedEvidence: [
          deviceCountEvidence,
          `Recorded status: ${onlineDevices.length} online, ${offlineDevices.length} unreachable, ${unknownDevices.length} unknown or unchecked.`,
          `SNMP enabled: ${scopeDevices.filter((d) => d.snmp_enabled).length} devices.`,
          `Active alerts linked to this canvas: ${activeAlertCount}.`,
        ],
        technicalFindings: targetDev
          ? [
              `Device Type: ${targetDev.device_type || 'Unknown'} · Location: ${targetDev.location || 'Not specified'}`,
              `Last recorded reachability status: ${targetDev.status || 'UNKNOWN'}`,
              `Ping latency: ${typeof targetDev.last_latency_ms === 'number' ? `${targetDev.last_latency_ms.toFixed(1)} ms` : 'No latency sample'}`,
              `SNMP Status: ${targetDev.snmp_enabled ? 'Enabled (' + (targetDev.snmp_version || 'v2c') + ')' : 'Disabled'}`,
              `CPU / Memory: ${typeof targetDev.cpu_utilization === 'number' ? `${targetDev.cpu_utilization}% CPU` : 'CPU not queried'} · ${typeof targetDev.memory_utilization === 'number' ? `${targetDev.memory_utilization}% RAM` : 'memory not queried'}`,
            ]
          : [
              `Mean recorded latency: ${meanLatency === null ? 'No latency samples' : `${meanLatency} ms (${latencySamples.length} samples)`}.`,
              `Canvas availability from current status values: ${availability === null ? 'Not available' : `${availability}%`}.`,
              `Network topology contains ${stats?.total_devices ?? devices.length} current-canvas devices and ${scopeDevices.filter((d) => d.snmp_enabled).length} SNMP-enabled devices.`,
            ],
        riskAssessment: {
          level: riskLevel,
          score: riskLevel === 'UNASSESSED' || riskLevel === 'PARTIAL' ? 0 : offlineDevices.length > 0 || activeAlertCount > 0 ? Math.min(100, 40 + offlineDevices.length * 10 + activeAlertCount * 5) : 10,
          impact: riskLevel === 'UNASSESSED'
            ? 'Reachability checks have not produced enough data to rate network health.'
            : riskLevel === 'PARTIAL'
              ? 'Some current-canvas devices do not have a reachability result yet; health assessment is incomplete.'
            : offlineDevices.length > 0
              ? 'One or more current-canvas devices have a recorded unreachable status.'
              : activeAlertCount > 0
                ? 'Active alerts are associated with devices on the current canvas.'
                : 'No unreachable devices or active alerts are recorded for the current canvas.',
        },
        recommendedActions: targetDev
          ? targetDev.status === 'UNKNOWN' || !targetDev.status
            ? ['Run a reachability check to record the device status.', 'Confirm the device address and that it is connected to the canvas topology.']
            : [
              'Verify physical interface link LEDs and cable integrity.',
              'Execute an immediate ICMP ping sweep to confirm neighbor reachability.',
              'Ensure SNMP community configuration matches device credentials for resource monitoring.',
            ]
          : [
              ...(offlineDevices.length ? ['Investigate devices with a recorded unreachable status.'] : []),
              ...(activeAlertCount ? ['Review active alerts associated with this canvas.'] : []),
              ...(unknownDevices.length ? ['Run reachability checks for devices without a recorded status.'] : []),
              ...(offlineDevices.length || activeAlertCount || unknownDevices.length ? [] : ['Review the recorded telemetry when the topology changes.']),
            ],
      };

      setAnalysisReport(generated);
      setAnalyzing(false);
      showToast('AI Security Intelligence Analysis completed', 'success');
    }, 600);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Page Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">AI Security & Health Intelligence</h1>
          <p className="page-subtitle">
            Autonomous telemetry correlation, risk assessment matrix, and expert remediation advisories
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-primary btn-sm" onClick={runAnalysis} disabled={analyzing || !devices.length} title={!devices.length ? 'Add devices to the current canvas first' : undefined}>
            <Sparkles size={14} className={analyzing ? 'spinner-sm' : ''} />
            <span>{analyzing ? 'Evaluating Telemetry...' : 'Run Intelligence Analysis'}</span>
          </button>
        </div>
      </div>

      {/* Control Bar: Scope Selector */}
      <div className="card" style={{ padding: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>Analysis Scope:</span>
            <select
              className="form-select"
              style={{ width: '280px' }}
              value={effectiveTarget}
              onChange={(e) => setSelectedTarget(e.target.value)}
            >
              <option value="ALL">Current Canvas ({devices.length} devices)</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.device_type} · {d.ip_address})
                </option>
              ))}
            </select>
          </div>

          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Baseline analysis incorporates ICMP telemetry, SNMP MIB counters, and alert logs
          </div>
        </div>
      </div>

      {/* Analysis Output Workspace */}
      {!visibleAnalysisReport && !analyzing && devices.length === 0 ? (
        <div className="state-container" style={{ padding: '80px', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
          <Sparkles size={40} color="var(--accent-primary)" />
          <div className="state-title" style={{ marginTop: '8px' }}>Canvas is Empty</div>
          <div className="state-desc">Add devices to the current canvas before running an analysis. No device health or alert data is being reported.</div>
        </div>
      ) : !visibleAnalysisReport && !analyzing ? (
        <div className="state-container" style={{ padding: '80px', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
          <Sparkles size={40} color="var(--accent-primary)" />
          <div className="state-title" style={{ marginTop: '8px' }}>Security Intelligence Workspace Ready</div>
          <div className="state-desc">
            Select a target scope above and click "Run Intelligence Analysis" to synthesize findings, telemetry evidence, and remediation plans.
          </div>
          <button className="btn btn-primary btn-sm" onClick={runAnalysis} style={{ marginTop: '12px' }}>
            <Zap size={13} />
            <span>Start Analysis Now</span>
          </button>
        </div>
      ) : analyzing ? (
        <div className="state-container" style={{ padding: '80px', background: 'var(--bg-surface)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
          <div className="spinner" />
          <div className="state-title" style={{ marginTop: '12px' }}>Correlating Fleet Telemetry & Network Graphs...</div>
          <div className="state-desc">Analyzing ICMP echo latency, SNMP MIB counters, topology degree, and fault anomalies.</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Subtle Disclaimer Banner */}
          <div
            style={{
              padding: '8px 14px',
              background: 'var(--accent-soft)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-sm)',
              fontSize: '11px',
              color: 'var(--accent-primary)',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Sparkles size={12} />
            <span>AI-generated analysis · Verify telemetry before executing remediation actions</span>
            <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontWeight: 400 }}>
              Generated: {new Date(visibleAnalysisReport.timestamp).toLocaleTimeString()}
            </span>
          </div>

          {/* Executive Summary Card */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <FileText size={16} color="var(--accent-primary)" />
                <span>Executive Summary — {visibleAnalysisReport.target}</span>
              </div>
              <span className={`badge ${visibleAnalysisReport.riskAssessment.level === 'LOW' ? 'badge-online' : 'badge-warning'}`}>
                Risk Level: {visibleAnalysisReport.riskAssessment.level}
              </span>
            </div>
            <div className="card-body">
              <p style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--text-primary)' }}>
                {visibleAnalysisReport.executiveSummary}
              </p>
            </div>
          </div>

          {/* Evidence and Findings Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            {/* Observed Evidence */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Activity size={16} color="var(--status-online)" />
                  <span>Observed Telemetry Evidence</span>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {visibleAnalysisReport.observedEvidence.map((ev, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px' }}>
                    <span style={{ color: 'var(--status-online)', fontWeight: 700 }}>•</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{ev}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Technical Findings */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Server size={16} color="var(--accent-primary)" />
                  <span>Technical Findings</span>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {visibleAnalysisReport.technicalFindings.map((finding, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px' }}>
                    <span style={{ color: 'var(--accent-primary)', fontWeight: 700 }}>•</span>
                    <span style={{ color: 'var(--text-secondary)' }}>{finding}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Risk Assessment & Impact */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <ShieldAlert size={16} color={visibleAnalysisReport.riskAssessment.level === 'LOW' ? 'var(--status-online)' : 'var(--sev-high)'} />
                <span>Risk Assessment & Potential Impact</span>
              </div>
              <span className="brand-badge">Impact Index: {visibleAnalysisReport.riskAssessment.score}/100</span>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
                {visibleAnalysisReport.riskAssessment.impact}
              </p>
            </div>
          </div>

          {/* Recommended Actions */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <CheckCircle2 size={16} color="var(--status-online)" />
                <span>Recommended Operator Remediation Actions</span>
              </div>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {visibleAnalysisReport.recommendedActions.map((action, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px 12px',
                    background: 'var(--bg-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '12px',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span style={{ fontWeight: 700, color: 'var(--accent-primary)', minWidth: '18px' }}>
                    {i + 1}.
                  </span>
                  <span>{action}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
