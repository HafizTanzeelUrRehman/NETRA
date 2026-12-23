import React, { useMemo, useState } from 'react';
import { Network, Search } from 'lucide-react';

function addressText(value) {
  return [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.');
}

export default function DiscoveryView({ devices, edges, simulation, onOpenTopology }) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState('');
  const inventory = useMemo(() => {
    const byId = new Map(devices.map(device => [String(device.id), {
      device,
      address: simulation.settings.get(String(device.id)),
      neighbors: [],
    }]));
    for (const edge of edges) {
      const source = byId.get(String(edge.source));
      const target = byId.get(String(edge.target));
      if (!source || !target) continue;
      const active = !edge.unsupported_port && !/console/i.test(edge.cable_type || '') &&
        (!edge.status || edge.status === 'ACTIVE');
      source.neighbors.push({ edge, peer: target.device, local: edge.local_interface, remote: edge.remote_interface, active });
      target.neighbors.push({ edge, peer: source.device, local: edge.remote_interface, remote: edge.local_interface, active });
    }
    return byId;
  }, [devices, edges, simulation.settings]);
  const term = query.trim().toLowerCase();
  const rows = [...inventory.values()].filter(({ device, address }) => {
    const ip = address ? addressText(address.ip) : device.ip_assignment === 'DHCP' ? '' : device.ip_address;
    return [device.name, device.device_type, device.model, ip].some(value => String(value || '').toLowerCase().includes(term));
  });
  const selected = inventory.get(selection);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <header className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Network Discovery</h1>
          <p className="page-subtitle">Inspect addresses and directly connected neighbors discovered from the current canvas.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenTopology}>Open Topology</button>
      </header>
      {devices.length === 0 ? (
        <section className="topology-card"><p>Import a .pkt file or draw a topology to discover devices and links.</p></section>
      ) : (
        <>
          <div className="controls-bar">
            <label className="search-box"><Search size={15} />
              <input type="search" aria-label="Search discovered devices" placeholder="Search by name, type, or IPv4"
                value={query} onChange={event => setQuery(event.target.value)} />
            </label>
          </div>
          <section className="topology-card">
            <h2 className="topology-card-title"><Network size={17} /> Discovered devices</h2>
            {rows.length ? <div className="table-responsive"><table className="netra-table">
              <thead><tr><th>Device</th><th>Type</th><th>IPv4</th><th>Direct neighbors</th><th>Details</th></tr></thead>
              <tbody>{rows.map(({ device, address, neighbors }) => (
                <tr key={device.id}>
                  <td>{device.name}</td><td>{device.device_type}</td>
                  <td>{address ? addressText(address.ip) + '/' + address.prefix
                    : device.ip_assignment === 'DHCP' ? 'DHCP pending' : device.ip_address || '—'}</td>
                  <td>{new Set(neighbors.map(link => String(link.peer.id))).size}</td>
                  <td><button type="button" className="btn btn-secondary btn-sm"
                    aria-pressed={selection === String(device.id)}
                    onClick={() => setSelection(String(device.id))}>View links</button></td>
                </tr>
              ))}</tbody>
            </table></div> : <p>No devices match your search.</p>}
          </section>
          {selected && <section className="topology-card">
            <h2 className="topology-card-title">{selected.device.name} · Direct connections</h2>
            {selected.neighbors.length ? <div className="table-responsive"><table className="netra-table">
              <thead><tr><th>Local port</th><th>Neighbor</th><th>Remote port</th><th>Cable</th><th>Link status</th></tr></thead>
              <tbody>{selected.neighbors.map(({ edge, peer, local, remote, active }, index) => (
                <tr key={edge.id ?? index}>
                  <td>{local || '—'}</td><td>{peer.name}</td><td>{remote || '—'}</td>
                  <td>{edge.cable_type || '—'}</td><td>{active ? 'Connected' : 'Inactive or unsupported'}</td>
                </tr>
              ))}</tbody>
            </table></div> : <p>No cables connect this device to another node.</p>}
          </section>}
        </>
      )}
    </div>
  );
}
