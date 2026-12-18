import React, { useEffect, useMemo, useState } from 'react';
import { Boxes, CirclePlus, Cpu, Network, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api';

const emptySubnet = { name: '', cidr: '', gateway: '', vlan_id: '', dhcp_enabled: false };

export default function IPAMView({ showToast }) {
  const [summary, setSummary] = useState({ subnets: 0, vlans: 0, reserved_addresses: 0, configured_ports: 0 });
  const [vlans, setVlans] = useState([]);
  const [subnets, setSubnets] = useState([]);
  const [devices, setDevices] = useState([]);
  const [portConfigs, setPortConfigs] = useState([]);
  const [leases, setLeases] = useState([]);
  const [selectedSubnetId, setSelectedSubnetId] = useState('');
  const [vlanForm, setVlanForm] = useState({ vlan_id: '', name: '', description: '' });
  const [subnetForm, setSubnetForm] = useState(emptySubnet);
  const [leaseForm, setLeaseForm] = useState({ address: '', hostname: '', mac_address: '', device_id: '', assignment_type: 'STATIC', state: 'RESERVED' });
  const [portForm, setPortForm] = useState({ device_id: '', interface_name: '', mode: 'ACCESS', access_vlan_id: '', native_vlan_id: '', allowed_vlans: '' });
  const [loading, setLoading] = useState(true);

  const selectedSubnet = useMemo(() => subnets.find((subnet) => String(subnet.id) === String(selectedSubnetId)), [subnets, selectedSubnetId]);
  const switches = useMemo(() => devices.filter((device) => String(device.device_type).toLowerCase().includes('switch')), [devices]);

  const refresh = async () => {
    setLoading(true);
    try {
      const [summaryData, vlanData, subnetData, deviceData, portData] = await Promise.all([
        api.getIpamSummary(), api.getVlans(), api.getSubnets(), api.getDevices(), api.getPortVlanConfigs(),
      ]);
      setSummary(summaryData);
      setVlans(vlanData);
      setSubnets(subnetData);
      setDevices(deviceData);
      setPortConfigs(portData);
      setSelectedSubnetId((current) => (
        subnetData.some((subnet) => String(subnet.id) === String(current))
          ? current
          : String(subnetData[0]?.id || '')
      ));
    } catch (error) {
      showToast(error.message || 'Could not load IPAM data.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    Promise.all([api.getIpamSummary(), api.getVlans(), api.getSubnets(), api.getDevices(), api.getPortVlanConfigs()])
      .then(([summaryData, vlanData, subnetData, deviceData, portData]) => {
        if (!mounted) return;
        setSummary(summaryData);
        setVlans(vlanData);
        setSubnets(subnetData);
        setDevices(deviceData);
        setPortConfigs(portData);
        if (subnetData[0]) setSelectedSubnetId(String(subnetData[0].id));
      })
      .catch((error) => {
        if (mounted) showToast(error.message || 'Could not load IPAM data.', 'error');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, [showToast]);
  useEffect(() => {
    let mounted = true;
    if (!selectedSubnetId) {
      Promise.resolve().then(() => { if (mounted) setLeases([]); });
      return () => { mounted = false; };
    }
    api.getSubnetAddresses(selectedSubnetId).then((data) => {
      if (mounted) setLeases(data);
    }).catch((error) => {
      if (mounted) showToast(error.message, 'error');
    });
    return () => { mounted = false; };
  }, [selectedSubnetId, summary.reserved_addresses, showToast]);

  const createVlan = async (event) => {
    event.preventDefault();
    try {
      await api.createVlan({ ...vlanForm, vlan_id: Number(vlanForm.vlan_id) });
      setVlanForm({ vlan_id: '', name: '', description: '' });
      await refresh();
      showToast('VLAN added.');
    } catch (error) { showToast(error.message || 'Could not add VLAN.', 'error'); }
  };

  const createSubnet = async (event) => {
    event.preventDefault();
    try {
      await api.createSubnet({ ...subnetForm, vlan_id: subnetForm.vlan_id ? Number(subnetForm.vlan_id) : null, gateway: subnetForm.gateway || null });
      setSubnetForm(emptySubnet);
      await refresh();
      showToast('Subnet added.');
    } catch (error) { showToast(error.message || 'Could not add subnet.', 'error'); }
  };

  const reserveAddress = async (event) => {
    event.preventDefault();
    if (!selectedSubnetId) return;
    try {
      const linkedDevice = devices.find((device) => String(device.id) === String(leaseForm.device_id));
      await api.reserveIpAddress(selectedSubnetId, { ...leaseForm, address: leaseForm.address || linkedDevice?.ip_address || null, device_id: leaseForm.device_id ? Number(leaseForm.device_id) : null, hostname: leaseForm.hostname || null, mac_address: leaseForm.mac_address || null });
      setLeaseForm({ address: '', hostname: '', mac_address: '', device_id: '', assignment_type: 'STATIC', state: 'RESERVED' });
      await refresh();
      showToast('IP address recorded.');
    } catch (error) { showToast(error.message || 'Could not record IP address.', 'error'); }
  };

  const savePortConfig = async (event) => {
    event.preventDefault();
    try {
      const allowedNumbers = portForm.allowed_vlans.split(',').map((value) => value.trim()).filter(Boolean).map(Number);
      if (portForm.mode === 'TRUNK' && allowedNumbers.some((value) => !Number.isInteger(value) || value < 1 || value > 4094)) {
        throw new Error('Enter valid VLAN numbers separated by commas, for example 10,20.');
      }
      const allowedVlans = allowedNumbers.map((number) => vlans.find((vlan) => vlan.vlan_id === number));
      if (allowedVlans.some((vlan) => !vlan)) {
        throw new Error('Create each allowed VLAN before adding it to this trunk profile.');
      }
      const allowed_vlan_ids = allowedVlans.map((vlan) => vlan.id);
      await api.savePortVlanConfig({
        device_id: Number(portForm.device_id),
        interface_name: portForm.interface_name,
        mode: portForm.mode,
        access_vlan_id: portForm.mode === 'ACCESS' && portForm.access_vlan_id ? Number(portForm.access_vlan_id) : null,
        native_vlan_id: portForm.mode === 'TRUNK' && portForm.native_vlan_id ? Number(portForm.native_vlan_id) : null,
        allowed_vlan_ids: portForm.mode === 'TRUNK' ? allowed_vlan_ids : [],
      });
      setPortForm({ device_id: '', interface_name: '', mode: 'ACCESS', access_vlan_id: '', native_vlan_id: '', allowed_vlans: '' });
      await refresh();
      showToast('NETRA VLAN intent saved for the switch port.');
    } catch (error) { showToast(error.message || 'Could not save port VLAN intent.', 'error'); }
  };

  const deleteWithConfirm = async (label, remove) => {
    if (!window.confirm(`Remove ${label}?`)) return;
    try { await remove(); await refresh(); showToast(`${label} removed.`); }
    catch (error) { showToast(error.message || `Could not remove ${label}.`, 'error'); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">IP Address & VLAN Management</h1>
          <p className="page-subtitle">Organize IPv4 subnets, reserve addresses and record VLAN intent for switch ports.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={refresh} disabled={loading}><RefreshCw size={14} /> Refresh</button>
      </div>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        {[
          ['Subnets', summary.subnets, Network], ['VLANs', summary.vlans, Boxes], ['Reserved / tracked IPs', summary.reserved_addresses, CirclePlus], ['Port VLAN profiles', summary.configured_ports, Cpu],
        ].map(([label, value, Icon]) => <div className="stat-card" key={label}><div className="stat-header"><span className="stat-label">{label}</span><Icon size={16} /></div><div className="stat-value">{value}</div></div>)}
      </div>

      <div className="topology-card" style={{ padding: 14, color: 'var(--text-secondary)', fontSize: 12 }}>
        These are NETRA IP plans and reservations. NETRA does not run a DHCP server or push VLAN configuration to switches; DHCP lease status is only live when it is recorded from an external DHCP source.
      </div>

      <div className="ipam-two-column" style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 0.8fr) minmax(420px, 1.2fr)', gap: 16, alignItems: 'start' }}>
        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, margin: '0 0 14px' }}><Boxes size={17} /> VLANs</h2>
          <form onSubmit={createVlan} style={{ display: 'grid', gridTemplateColumns: '92px 1fr', gap: 8 }}>
            <input className="form-input" type="number" min="1" max="4094" placeholder="ID" value={vlanForm.vlan_id} onChange={(event) => setVlanForm({ ...vlanForm, vlan_id: event.target.value })} required />
            <input className="form-input" placeholder="VLAN name" value={vlanForm.name} onChange={(event) => setVlanForm({ ...vlanForm, name: event.target.value })} required />
            <input className="form-input" style={{ gridColumn: '1 / -1' }} placeholder="Description (optional)" value={vlanForm.description} onChange={(event) => setVlanForm({ ...vlanForm, description: event.target.value })} />
            <button className="btn btn-primary btn-sm" style={{ gridColumn: '1 / -1' }} type="submit">Add VLAN</button>
          </form>
          <div style={{ marginTop: 12 }}>
            {vlans.length === 0 ? <div className="state-desc">No VLANs configured yet.</div> : vlans.map((vlan) => (
              <div key={vlan.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderTop: '1px solid var(--border-subtle)' }}>
                <span><strong>{vlan.vlan_id}</strong> · {vlan.name}</span>
                <button className="btn btn-danger btn-sm" title="Delete VLAN" onClick={() => deleteWithConfirm(`VLAN ${vlan.vlan_id}`, () => api.deleteVlan(vlan.id))}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
        </section>

        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, margin: '0 0 14px' }}><Network size={17} /> IPv4 subnets</h2>
          <form onSubmit={createSubnet} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input className="form-input" placeholder="Subnet name" value={subnetForm.name} onChange={(event) => setSubnetForm({ ...subnetForm, name: event.target.value })} required />
            <input className="form-input" placeholder="192.168.10.0/24" value={subnetForm.cidr} onChange={(event) => setSubnetForm({ ...subnetForm, cidr: event.target.value })} required />
            <input className="form-input" placeholder="Gateway (optional)" value={subnetForm.gateway} onChange={(event) => setSubnetForm({ ...subnetForm, gateway: event.target.value })} />
            <select className="form-select" value={subnetForm.vlan_id} onChange={(event) => setSubnetForm({ ...subnetForm, vlan_id: event.target.value })}>
              <option value="">No VLAN</option>{vlans.map((vlan) => <option key={vlan.id} value={vlan.id}>{vlan.vlan_id} · {vlan.name}</option>)}
            </select>
            <label className="form-checkbox" style={{ gridColumn: '1 / -1' }}><input type="checkbox" checked={subnetForm.dhcp_enabled} onChange={(event) => setSubnetForm({ ...subnetForm, dhcp_enabled: event.target.checked })} /> DHCP is expected on this subnet</label>
            <button className="btn btn-primary btn-sm" style={{ gridColumn: '1 / -1' }} type="submit">Add subnet</button>
          </form>
          <div style={{ marginTop: 12 }}>
            {subnets.length === 0 ? <div className="state-desc">Add a subnet to start planning addresses.</div> : subnets.map((subnet) => (
              <div key={subnet.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '10px 0', borderTop: '1px solid var(--border-subtle)' }}>
                <button className="btn btn-link" style={{ textAlign: 'left', padding: 0 }} onClick={() => setSelectedSubnetId(String(subnet.id))}>
                  <strong>{subnet.name}</strong> · {subnet.cidr}<div className="form-hint">{subnet.available_count} available · gateway {subnet.gateway || 'not set'}{subnet.vlan_number ? ` · VLAN ${subnet.vlan_number}` : ''}</div>
                </button>
                <button className="btn btn-danger btn-sm" title="Delete subnet and its reservations" onClick={() => deleteWithConfirm(`subnet ${subnet.cidr}`, () => api.deleteSubnet(subnet.id))}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="ipam-address-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 0.9fr) minmax(420px, 1.1fr)', gap: 16, alignItems: 'start' }}>
        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ fontSize: 16, margin: '0 0 6px' }}>Address reservations</h2>
          <div className="form-hint" style={{ marginBottom: 12 }}>{selectedSubnet ? `Selected: ${selectedSubnet.name} (${selectedSubnet.cidr})` : 'Create a subnet first.'} · Leave address blank to allocate the next free address.</div>
          <form onSubmit={reserveAddress} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input className="form-input" placeholder="Auto or enter IP" value={leaseForm.address} onChange={(event) => setLeaseForm({ ...leaseForm, address: event.target.value })} />
            <input className="form-input" placeholder="Hostname" value={leaseForm.hostname} onChange={(event) => setLeaseForm({ ...leaseForm, hostname: event.target.value })} />
            <input className="form-input" placeholder="MAC address (optional)" value={leaseForm.mac_address} onChange={(event) => setLeaseForm({ ...leaseForm, mac_address: event.target.value })} />
            <select className="form-select" value={leaseForm.device_id} onChange={(event) => setLeaseForm({ ...leaseForm, device_id: event.target.value })}><option value="">Link registered device (optional)</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.name} · {device.ip_address}</option>)}</select>
            <select className="form-select" value={leaseForm.assignment_type} onChange={(event) => setLeaseForm({ ...leaseForm, assignment_type: event.target.value })}><option value="STATIC">Static reservation</option><option value="DHCP">DHCP record</option></select>
            <select className="form-select" value={leaseForm.state} onChange={(event) => setLeaseForm({ ...leaseForm, state: event.target.value })}><option value="RESERVED">Reserved</option><option value="LEASED">Leased</option></select>
            <button className="btn btn-primary btn-sm" disabled={!selectedSubnetId}>Reserve address</button>
          </form>
        </section>

        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ fontSize: 16, margin: '0 0 12px' }}>Tracked addresses{selectedSubnet ? ` · ${selectedSubnet.cidr}` : ''}</h2>
          {leases.length === 0 ? <div className="state-desc">No addresses have been reserved for this subnet.</div> : (
            <div style={{ overflowX: 'auto' }}><table className="data-table"><thead><tr><th>Address</th><th>Host</th><th>Assignment</th><th>State</th><th /></tr></thead><tbody>
              {leases.map((lease) => <tr key={lease.id}><td>{lease.address}</td><td>{lease.hostname || lease.device_name || '—'}</td><td>{lease.assignment_type}</td><td>{lease.state}</td><td><button className="btn btn-danger btn-sm" title="Release reservation" onClick={() => deleteWithConfirm(`reservation ${lease.address}`, () => api.deleteIpReservation(lease.id))}><Trash2 size={13} /></button></td></tr>)}
            </tbody></table></div>
          )}
        </section>
      </div>

      <section className="topology-card" style={{ padding: 18 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, margin: '0 0 12px' }}><Cpu size={17} /> Switch port VLAN intent</h2>
        <form onSubmit={savePortConfig} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
          <select className="form-select" value={portForm.device_id} onChange={(event) => setPortForm({ ...portForm, device_id: event.target.value })} required><option value="">Registered switch…</option>{switches.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select>
          <input className="form-input" placeholder="Interface e.g. Gi0/1" value={portForm.interface_name} onChange={(event) => setPortForm({ ...portForm, interface_name: event.target.value })} required />
          <select className="form-select" value={portForm.mode} onChange={(event) => setPortForm({ ...portForm, mode: event.target.value })}><option value="ACCESS">Access</option><option value="TRUNK">Trunk</option></select>
          {portForm.mode === 'ACCESS' ? <select className="form-select" value={portForm.access_vlan_id} onChange={(event) => setPortForm({ ...portForm, access_vlan_id: event.target.value })} required><option value="">Access VLAN…</option>{vlans.map((vlan) => <option key={vlan.id} value={vlan.id}>{vlan.vlan_id} · {vlan.name}</option>)}</select> : <>
            <select className="form-select" value={portForm.native_vlan_id} onChange={(event) => setPortForm({ ...portForm, native_vlan_id: event.target.value })}><option value="">Native VLAN (optional)</option>{vlans.map((vlan) => <option key={vlan.id} value={vlan.id}>{vlan.vlan_id} · {vlan.name}</option>)}</select>
          <input className="form-input" placeholder="Allowed VLAN numbers: 10,20" value={portForm.allowed_vlans} onChange={(event) => setPortForm({ ...portForm, allowed_vlans: event.target.value })} required />
          </>}
          <button className="btn btn-primary btn-sm" type="submit">Save port profile</button>
        </form>
        <div className="form-hint" style={{ marginTop: 8 }}>Profiles document intended VLAN settings in NETRA. They do not change the live switch configuration.</div>
        {portConfigs.map((config) => <div key={config.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--border-subtle)' }}>
          <span><strong>{config.device_name}</strong> · {config.interface_name} · {config.mode}{config.access_vlan_number ? ` · access VLAN ${config.access_vlan_number}` : ''}{config.native_vlan_number ? ` · native VLAN ${config.native_vlan_number}` : ''}{config.allowed_vlan_ids?.length ? ` · allowed ${config.allowed_vlan_ids.map((id) => vlans.find((vlan) => vlan.id === id)?.vlan_id || id).join(', ')}` : ''}</span>
          <button className="btn btn-danger btn-sm" title="Delete port profile" onClick={() => deleteWithConfirm(`profile for ${config.device_name} ${config.interface_name}`, () => api.deletePortVlanConfig(config.id))}><Trash2 size={13} /></button>
        </div>)}
      </section>
    </div>
  );
}
