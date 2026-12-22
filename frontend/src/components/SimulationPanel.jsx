import React, { useState } from 'react';

function address(value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((number, part) => (number << 8) | Number(part), 0);
}

const mask = prefix => prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
const same = (a, b, prefix) => (a & mask(prefix)) === (b & mask(prefix));
const port = value => String(value || '').toLowerCase().replace(/^gigabitethernet/, 'gi').replace(/^fastethernet/, 'fa').replace(/^ethernet/, 'eth');
const dotted = value => [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.');
const prefixOf = value => {
  const bits = address(value);
  for (let prefix = 0; bits !== null && prefix <= 32; prefix++) {
    if ((bits >>> 0) === mask(prefix)) return prefix;
  }
  return null;
};

export const supportedDevice = node => ['Computer', 'Switch', 'Router'].includes(node.device_type);

function routerConfig(node) {
  const interfaces = new Map();
  const pools = [];
  const excluded = [];
  const ripNetworks = [];
  let section;
  for (const raw of (node.running_config || '').split(/\r?\n/)) {
    const line = raw.trim().toLowerCase();
    let match;
    if ((match = line.match(/^interface (\S+)$/))) {
      section = { kind: 'interface', name: port(match[1]) };
      interfaces.set(section.name, section);
    } else if ((match = line.match(/^ip dhcp pool (.+)$/))) {
      section = { kind: 'pool' };
      pools.push(section);
    } else if ((match = line.match(/^ip dhcp excluded-address (\S+)(?: (\S+))?$/))) {
      const first = address(match[1]);
      const last = address(match[2] || match[1]);
      if (first !== null && last !== null) excluded.push([first >>> 0, last >>> 0]);
    } else if (line === 'router rip') {
      section = { kind: 'rip' };
    } else if (line === '!' || line === 'exit' || (raw === raw.trim() && line && !/^(?:ip address |(?:no )?shutdown$|network |default-router )/.test(line))) {
      section = undefined;
    } else if (section?.kind === 'interface') {
      if (line === 'shutdown') section.down = true;
      if (line === 'no shutdown') section.down = false;
      if ((match = line.match(/^ip address (\S+) (\S+)$/))) {
        section.ip = address(match[1]);
        section.prefix = prefixOf(match[2]);
      }
    } else if (section?.kind === 'rip') {
      if ((match = line.match(/^network (\S+)$/))) {
        const network = address(match[1]);
        if (network !== null) ripNetworks.push(network);
      }
    } else if (section?.kind === 'pool') {
      if ((match = line.match(/^network (\S+) (\S+)$/))) {
        section.ip = address(match[1]);
        section.prefix = /^\/\d+$/.test(match[2]) ? Number(match[2].slice(1)) : prefixOf(match[2]);
      }
      if ((match = line.match(/^default-router (\S+)/))) section.gateway = address(match[1]);
    }
  }
  return { interfaces, pools, excluded, ripNetworks };
}

export function simulate(nodes, edges) {
  const routers = new Map(nodes.filter(node => node.device_type === 'Router').map(node => [String(node.id), routerConfig(node)]));
  const graph = new Map();
  const byId = new Map(nodes.filter(supportedDevice).map(node => [String(node.id), node]));
  const endpoint = (id, name) => routers.has(id) ? id + ':' + port(name) : id;
  for (const edge of edges) {
    const a = String(edge.source), b = String(edge.target);
    if (edge.unsupported_port || /console/i.test(edge.cable_type || '') ||
        (/serial/i.test(edge.cable_type || '') && !(routers.has(a) && routers.has(b))) ||
        (edge.status && edge.status !== 'ACTIVE')) continue;
    if (!byId.has(a) || !byId.has(b) ||
        routers.get(a)?.interfaces.get(port(edge.local_interface))?.down ||
        routers.get(b)?.interfaces.get(port(edge.remote_interface))?.down) continue;
    const left = endpoint(a, edge.local_interface), right = endpoint(b, edge.remote_interface);
    graph.set(left, [...(graph.get(left) || []), right]);
    graph.set(right, [...(graph.get(right) || []), left]);
  }
  function paths(start) {
    const found = new Map([[start, [start]]]);
    for (const [current, path] of found) {
      if (current !== start && byId.get(current)?.device_type !== 'Switch') continue;
      for (const next of graph.get(current) || []) if (!found.has(next)) found.set(next, [...path, next]);
    }
    return found;
  }
  const pcs = nodes.filter(node => node.device_type === 'Computer');
  const settings = new Map();
  const occupied = new Set();
  for (const pc of pcs) {
    if (pc.ip_assignment === 'DHCP') continue;
    const ip = address(pc.ip_address);
    const prefix = Number(pc.ip_prefix ?? 24);
    if (!ip || !Number.isInteger(prefix) || prefix < 1 || prefix > 32) continue;
    settings.set(String(pc.id), { ip, prefix, gateway: address(pc.default_gateway) });
    occupied.add(ip >>> 0);
  }
  for (const router of routers.values()) {
    for (const iface of router.interfaces.values()) if (iface.ip) occupied.add(iface.ip >>> 0);
  }
  for (const pc of pcs.filter(node => node.ip_assignment === 'DHCP')) {
    const id = String(pc.id), connected = paths(id);
    lease: for (const [routerId, router] of routers) {
      for (const iface of router.interfaces.values()) {
        if (!iface.ip || iface.prefix == null || !connected.has(endpoint(routerId, iface.name))) continue;
        for (const pool of router.pools) {
          if (pool.ip == null || pool.prefix == null || pool.prefix < 1 || pool.prefix > 30 ||
              !same(iface.ip, pool.ip, pool.prefix)) continue;
          const start = (pool.ip & mask(pool.prefix)) >>> 0;
          const end = start + 2 ** (32 - pool.prefix) - 1;
          let candidate = start + 1;
          while (candidate < end) {
            const exclusion = router.excluded.find(([first, last]) => candidate >= first && candidate <= last);
            if (exclusion) candidate = exclusion[1] + 1;
            else if (occupied.has(candidate)) candidate++;
            else break;
          }
          if (candidate >= end) continue;
          occupied.add(candidate);
          settings.set(id, { ip: candidate, prefix: pool.prefix, gateway: pool.gateway, gatewayValid: pool.gateway != null && same(candidate, pool.gateway, pool.prefix) });
          break lease;
        }
      }
    }
  }
  const usable = router => [...router.interfaces.values()].filter(iface => iface.ip && iface.prefix != null && !iface.down);
  const advertises = (router, iface) => router.ripNetworks.some(network => {
    const first = network >>> 24;
    return same(network, iface.ip, first < 128 ? 8 : first < 192 ? 16 : 24);
  });

  const ripPorts = new Map([...routers].map(([id, router]) => [
    id, usable(router).filter(iface => advertises(router, iface)),
  ]));
  const ripNeighbors = new Map();
  function neighbors(id) {
    if (ripNeighbors.has(id)) return ripNeighbors.get(id);
    const peers = new Map();
    for (const out of ripPorts.get(id)) {
      const links = paths(endpoint(id, out.name));
      for (const [other, interfaces] of ripPorts) {
        if (id === other || peers.has(other)) continue;
        const peer = interfaces.find(iface => links.has(endpoint(other, iface.name)) &&
          (out.ip >>> 0) !== (iface.ip >>> 0) && same(out.ip, iface.ip, out.prefix) &&
          same(out.ip, iface.ip, iface.prefix));
        if (peer) peers.set(other, links.get(endpoint(other, peer.name)).slice(1, -1));
      }
    }
    ripNeighbors.set(id, peers);
    return peers;
  }

  function ripPath(start, destination) {
    const queue = [{ id: start, path: [start], hops: 0 }];
    const visited = new Set([start]);
    for (const { id, path, hops } of queue) {
      if (id === destination) return path;
      if (hops >= 15) continue;
      for (const [peer, switches] of neighbors(id)) {
        if (visited.has(peer)) continue;
        visited.add(peer);
        queue.push({ id: peer, path: [...path, ...switches, peer], hops: hops + 1 });
      }
    }
    return null;
  }

  function probe(source, target) {
    if (!source || !target || source === target) return 'Choose two different PCs.';
    const from = String(source.id), to = String(target.id);
    const a = settings.get(from), b = settings.get(to);
    if (!a || !b || (a.ip >>> 0) === (b.ip >>> 0)) return 'Both PCs need different IPv4 addresses. Check the DHCP lease list or set static addresses.';
    const sourcePaths = paths(from), targetPaths = paths(to);
    let path;
    if (same(a.ip, b.ip, a.prefix) && same(a.ip, b.ip, b.prefix)) path = sourcePaths.get(to);
    else {
      if (a.gatewayValid === false || b.gatewayValid === false) {
        return 'DHCP lease assigned, but its default gateway is missing or outside the PC subnet.';
      }
      const access = (pc, connected) => [...routers].flatMap(([id, router]) =>
        usable(router).filter(iface => connected.has(endpoint(id, iface.name)) &&
          same(pc.ip, iface.ip, pc.prefix) && same(pc.ip, iface.ip, iface.prefix) &&
          pc.gateway != null && (pc.gateway >>> 0) === (iface.ip >>> 0)).map(iface => ({ id, router, iface })));
      search: for (const left of access(a, sourcePaths)) {
        for (const right of access(b, targetPaths)) {
          let transit = left.id === right.id && left.iface !== right.iface ? [left.id] : null;
          if (left.id !== right.id && advertises(left.router, left.iface) && advertises(right.router, right.iface)) {
            transit = ripPath(left.id, right.id);
          }
          if (transit) {
            path = [...sourcePaths.get(endpoint(left.id, left.iface.name)).slice(0, -1), ...transit,
              ...targetPaths.get(endpoint(right.id, right.iface.name)).slice(0, -1).reverse()];
            break search;
          }
        }
      }
    }
    return path ? { path, detail: 'Reply in simulation: ' + path.map(id => byId.get(id).name).join(' → ') }
      : 'No supported IPv4 path. Check the cables, subnets, and DHCP default gateways.';
  }
  function trace(source, target) {
    const result = probe(source, target);
    return typeof result === 'string' ? result : result.detail;
  }
  return { trace, probe, settings, pcs };
}

export default function SimulationPanel({ nodes, edges }) {
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [report, setReport] = useState(null);
  const { pcs, settings, trace } = simulate(nodes, edges);
  const source = pcs.find(node => String(node.id) === sourceId);
  const target = pcs.find(node => String(node.id) === targetId);
  return (
    <section className="topology-card">
      <h3>Simulated PC connectivity</h3>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <label>Source PC <select className="form-input" value={source ? sourceId : ''} onChange={event => { setSourceId(event.target.value); setReport(null); }}>
          <option value="">Choose PC</option>
          {pcs.map(node => <option key={node.id} value={node.id}>{node.name} ({settings.has(String(node.id)) ? dotted(settings.get(String(node.id)).ip) : 'No IP'})</option>)}
        </select></label>
        <label>Destination PC <select className="form-input" value={target ? targetId : ''} onChange={event => { setTargetId(event.target.value); setReport(null); }}>
          <option value="">Choose PC</option>
          {pcs.map(node => <option key={node.id} value={node.id}>{node.name} ({settings.has(String(node.id)) ? dotted(settings.get(String(node.id)).ip) : 'No IP'})</option>)}
        </select></label>
      </div>
      <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 12 }}
        disabled={!source || !target || source === target}
        onClick={() => {
          const detail = trace(source, target);
          setReport({
            nodes, edges,
            success: detail.startsWith('Reply in simulation:'),
            detail: detail.replace(/^Reply in simulation: /, ''),
          });
        }}>
        Ping
      </button>
      <div role="status" aria-live="polite">
        {report?.nodes === nodes && report?.edges === edges && (
          <p style={{ marginTop: 10 }}>
            <strong>{report.success ? 'Echo reply received' : 'No echo reply'}</strong>
            {' · '}{report.detail}
          </p>
        )}
      </div>
      <h4 style={{ marginTop: 16 }}>Available Devices</h4>
      {pcs.length ? (
        <ul>
          {pcs.map(pc => {
            const addressInfo = settings.get(String(pc.id));
            return <li key={pc.id}>{pc.name}: {addressInfo
              ? dotted(addressInfo.ip) + '/' + addressInfo.prefix +
                (addressInfo.gateway == null ? '' : ' · Gateway ' + dotted(addressInfo.gateway) +
                  (addressInfo.gatewayValid === false ? ' (outside PC subnet)' : ''))
              : pc.ip_assignment === 'DHCP' ? 'DHCP pending' : 'No IP address'}</li>;
          })}
        </ul>
      ) : <p>No PCs on the canvas.</p>}
    </section>
  );
}
