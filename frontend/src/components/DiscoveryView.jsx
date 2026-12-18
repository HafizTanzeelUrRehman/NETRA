import React, { useMemo, useState } from 'react';
import { CheckCircle2, LoaderCircle, Network, Radar, ScanSearch } from 'lucide-react';
import { api } from '../api';

export default function DiscoveryView({ activeProjectId, readOnly = false, showToast }) {
  const [cidr, setCidr] = useState('192.168.1.0/24');
  const [scan, setScan] = useState(null);
  const [selected, setSelected] = useState({});
  const [busy, setBusy] = useState(false);
  const [topologyResult, setTopologyResult] = useState(null);
  const [topologyBusy, setTopologyBusy] = useState(false);
  const candidates = useMemo(() => (scan?.hosts || []).filter((host) => !host.registered), [scan]);
  const selectedCount = candidates.filter((host) => selected[host.ip_address]).length;

  const runScan = async () => {
    setBusy(true);
    setScan(null);
    setSelected({});
    try {
      const result = await api.scanSubnet(cidr);
      setScan(result);
      showToast('Scan finished: ' + result.reachable + ' reachable host(s).', 'success');
    } catch (error) {
      showToast(error.message || 'Subnet scan failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const runTopologyDiscovery = async () => {
    setTopologyBusy(true);
    try {
      const result = await api.discoverTopology(activeProjectId);
      setTopologyResult(result);
      showToast('Topology discovery finished: ' + (result.new_connections || 0) + ' new link(s).', 'success');
    } catch (error) {
      showToast(error.message || 'LLDP/CDP discovery failed.', 'error');
    } finally {
      setTopologyBusy(false);
    }
  };

  const addSelected = async () => {
    setBusy(true);
    let added = 0;
    try {
      for (const host of candidates.filter((item) => selected[item.ip_address])) {
        await api.createDevice({
          name: host.name,
          ip_address: host.ip_address,
          device_type: host.device_type || 'Computer',
          location: '',
          description: 'Discovered on ' + scan.cidr,
          monitoring_enabled: true,
          project_id: activeProjectId || undefined,
        });
        added += 1;
      }
      setScan((current) => current ? ({
        ...current,
        hosts: current.hosts.map((host) => selected[host.ip_address] ? { ...host, registered: true } : host),
      }) : current);
      setSelected({});
      showToast(added + ' device(s) added to ' + (activeProjectId ? 'this project' : 'the unassigned inventory') + '.', 'success');
    } catch (error) {
      showToast(added + ' added; next device failed: ' + error.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="page-header">
        <div>
          <h1 className="page-title">Network Discovery</h1>
          <p className="page-subtitle">Scan a private subnet on demand, then choose which reachable hosts to add.</p>
        </div>
      </header>
      <section className="topology-card" style={{ padding: 20 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><ScanSearch size={18} /> Subnet scan</h2>
        <p className="form-hint" style={{ margin: '0 0 14px' }}>Private IPv4 only · Up to 1,022 usable addresses · No hosts are added automatically.</p>
        <div style={{ display: 'flex', gap: 10, maxWidth: 620 }}>
          <input className="form-input" aria-label="Private subnet CIDR" value={cidr} onChange={(event) => setCidr(event.target.value)} placeholder="192.168.1.0/24" />
          <button className="btn btn-primary btn-sm" onClick={runScan} disabled={busy || readOnly || !cidr.trim()}>
            {busy ? <LoaderCircle className="spinner-sm" /> : <Radar size={15} />} Scan
          </button>
        </div>
        {scan && (
          <div style={{ marginTop: 18 }}>
            <div className="form-hint" style={{ marginBottom: 10 }}>{scan.cidr} · {scan.scanned} checked · {scan.reachable} reachable</div>
            {scan.hosts.length === 0 ? <div className="state-desc">No reachable hosts replied to ICMP.</div> : (
              <div className="table-responsive">
                <table className="netra-table">
                  <thead><tr><th></th><th>IP address</th><th>Response</th><th>Inventory</th><th>Name</th></tr></thead>
                  <tbody>{scan.hosts.map((host) => (
                    <tr key={host.ip_address}>
                      <td>{host.registered ? <CheckCircle2 size={16} color="var(--status-online)" /> : <input type="checkbox" checked={!!selected[host.ip_address]} onChange={(event) => setSelected((value) => ({ ...value, [host.ip_address]: event.target.checked }))} aria-label={'Select ' + host.ip_address} />}</td>
                      <td><code>{host.ip_address}</code></td>
                      <td>{host.latency_ms == null ? 'Reply received' : host.latency_ms.toFixed(1) + ' ms'}</td>
                      <td>{host.registered ? 'Already registered' : 'Candidate'}</td>
                      <td>{host.name}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {selectedCount > 0 && <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} disabled={busy || readOnly} onClick={addSelected}>Add {selectedCount} selected host(s)</button>}
          </div>
        )}
      </section>
      <section className="topology-card" style={{ padding: 20 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><Network size={18} /> LLDP / CDP topology discovery</h2>
        <p className="form-hint" style={{ margin: '0 0 14px' }}>Queries registered devices in the active project using their configured SNMP credentials.</p>
        <button className="btn btn-secondary btn-sm" onClick={runTopologyDiscovery} disabled={topologyBusy || readOnly || !activeProjectId}>
          {topologyBusy ? <LoaderCircle className="spinner-sm" /> : <Network size={15} />} Discover links
        </button>
        {!activeProjectId && <span className="form-hint" style={{ marginLeft: 10 }}>Save and open a project to scope this discovery.</span>}
        {topologyResult && <div className="form-hint" style={{ marginTop: 10 }}>Scanned {topologyResult.scanned_devices} devices · {topologyResult.new_connections} new links · {topologyResult.updated_connections} refreshed links.</div>}
      </section>
    </div>
  );
}
