import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Filter, ShieldAlert } from 'lucide-react';

const number = value => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const pct = value => number(value * 100) + '%';

export function collectFindings(data, simulation) {
  const findings = [];
  for (const [id, router] of data.routers) {
    const busy = router.load >= 0.85;
    const slow = router.queueMs >= 5;
    const dropping = router.dropProbability >= 0.01;
    if (!busy && !slow && !dropping) continue;
    const overloaded = router.load > 1;
    const flows = data.flows.filter(flow => flow.route.includes(id));
    const evidence = [
      { label: 'Forwarding', value: number(router.forwarded) + ' / ' + number(router.capacity) + ' Mbps' },
      { label: 'Offered load', value: pct(router.load) },
    ];
    if (slow || dropping || router.load >= 1) {
      evidence.push({ label: 'Queue delay', value: number(router.queueMs) + ' ms' });
      evidence.push({ label: 'Expected full-buffer drop', value: pct(router.dropProbability) });
    }
    findings.push({
      id: 'router:' + id,
      severity: overloaded || dropping ? 'High' : 'Warning',
      title: overloaded ? 'Router congested' : router.load >= 1 ? 'Router saturated' : slow ? 'Elevated queue delay' : 'Router nearing capacity',
      scope: router.name,
      evidence,
      detail: flows.length ? flows.map(flow => flow.pc.name + ' → ' + flow.destination.name).join(', ') : '',
    });
  }
  const unreachable = data.attempts - data.replies;
  if (unreachable > 0) {
    findings.push({
      id: 'reachability',
      severity: data.replies === 0 ? 'High' : 'Warning',
      title: 'Simulated pings missing replies',
      scope: 'Current canvas',
      evidence: [{ label: 'Unreachable pairs', value: unreachable + ' / ' + data.attempts }],
      detail: 'Check PC addresses, gateways, and the links between peers.',
    });
  }
  const pending = simulation.pcs.filter(pc => pc.ip_assignment === 'DHCP' && !simulation.settings.has(String(pc.id)));
  if (pending.length) {
    findings.push({
      id: 'dhcp',
      severity: 'Warning',
      title: 'PCs waiting for DHCP',
      scope: pending.length + (pending.length === 1 ? ' PC' : ' PCs'),
      evidence: [],
      detail: pending.map(pc => pc.name).join(', '),
    });
  }
  return findings.sort((a, b) => Number(b.severity === 'High') - Number(a.severity === 'High'));
}

export default function ThreatsView({ devices, findings }) {
  const [severity, setSeverity] = useState('all');
  const visible = findings.filter(finding => severity === 'all' || finding.severity === severity);
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <header className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Threat &amp; Fault Investigation</h1>
          <p className="page-subtitle">Operational findings from the current simulation.</p>
        </div>
      </header>
      <div className="controls-bar">
        <label className="filter-group">
          <Filter size={15} />
          Severity
          <select className="filter-select" value={severity} onChange={event => setSeverity(event.target.value)}>
            <option value="all">All findings ({findings.length})</option>
            <option value="High">High</option>
            <option value="Warning">Warning</option>
          </select>
        </label>
      </div>
      {visible.length ? (
        <section className="topology-card">
          <div className="table-responsive">
            <table className="netra-table">
              <thead><tr><th>Severity</th><th>Finding</th><th>Affected device or scope</th><th>Evidence</th></tr></thead>
              <tbody>{visible.map(finding => (
                <tr key={finding.id}>
                  <td><span className={`badge ${finding.severity === 'High' ? 'badge-unreachable' : 'badge-warning'}`}>
                    {finding.severity}
                  </span></td>
                  <td><strong>{finding.title}</strong></td>
                  <td>{finding.scope}</td>
                  <td>
                    {finding.evidence.map(item => <div key={item.label}>{item.label} <strong>{item.value}</strong></div>)}
                    {finding.detail && <div className="form-hint">{finding.detail}</div>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="topology-card">
          <div className="topology-card-title">
            {!devices.length ? <ShieldAlert size={18} /> : findings.length ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            {!devices.length ? 'No devices on the canvas' : findings.length ? 'No findings match this filter' : 'No simulation faults flagged'}
          </div>
          <p>{!devices.length ? 'Import a lab or draw a topology to evaluate it.'
            : findings.length ? 'Choose All findings to see the current results.'
            : 'Router congestion checks use the traffic demand and destination set in the Device Inspector.'}</p>
        </section>
      )}
    </div>
  );
}
