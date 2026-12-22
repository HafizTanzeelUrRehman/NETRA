import React, { useMemo, useState } from 'react';

const MODELED_FRAME_BYTES = 1500;
const MODELED_QUEUE_FRAMES = 128;

function routerDelay(router) {
  const load = router.demand / router.capacity;
  const transmitMs = MODELED_FRAME_BYTES * 8 / (router.capacity * 1000);
  // Finite single-server queue. Normalize at the busiest state when offered load is above capacity.
  const fullState = router.buffer + 1; // Includes the frame being transmitted.
  let weightSum = 0;
  let admittedWeight = 0;
  let waitingSum = 0;
  let fullWeight = 0;
  for (let inSystem = 0; inSystem <= fullState; inSystem++) {
    const weight = load > 1 ? (1 / load) ** (fullState - inSystem) : load ** inSystem;
    weightSum += weight;
    if (inSystem === fullState) {
      fullWeight = weight;
    } else {
      admittedWeight += weight;
      waitingSum += inSystem * weight;
    }
  }
  const queueMs = admittedWeight ? transmitMs * waitingSum / admittedWeight : transmitMs * router.buffer;
  return { transmitMs, queueMs, load, dropProbability: fullWeight / weightSum };

}

function summarize(devices, simulation, linkDelay) {
  const { pcs, probe } = simulation;
  let attempts = 0;
  let replies = 0;
  let delaySum = 0;
  let congestionLoss = 0;
  const perPc = new Map(pcs.map(pc => [String(pc.id), { attempts: 0, replies: 0, delay: 0, congestionLoss: 0 }]));
  const routers = new Map(devices.filter(node => node.device_type === 'Router').map(node => [
    String(node.id), { name: node.name, capacity: Number(node.simCapacityMbps) || 1000, demand: 0, forwarded: 0,
      buffer: node.simBufferFrames == null || node.simBufferFrames === '' ? MODELED_QUEUE_FRAMES
        : Math.min(10000, Math.max(0, Math.floor(Number(node.simBufferFrames) || 0))) },
  ]));
  const flows = pcs.filter(pc => Number(pc.simDemandMbps) > 0).map(pc => {
    const destination = pcs.find(target => String(target.id) === String(pc.simDestinationId) && target !== pc);
    const result = destination ? probe(pc, destination) : 'Choose a destination in the Device Inspector.';
    const demand = Number(pc.simDemandMbps);
    const route = typeof result === 'string' ? [] : [...new Set(result.path)].filter(id => routers.has(id));
    for (const id of route) routers.get(id).demand += demand;
    return { pc, destination, demand, route, error: typeof result === 'string' ? result : null };
  });
  for (const flow of flows) {
    const share = Math.min(1, ...flow.route.map(id => {
      const router = routers.get(id);
      return router.capacity / router.demand;
    }));
    flow.forwarded = flow.error ? 0 : flow.demand * share;
    for (const id of flow.route) routers.get(id).forwarded += flow.forwarded;
  }
  for (const router of routers.values()) Object.assign(router, routerDelay(router));
  for (const [index, source] of pcs.entries()) {
    for (const target of pcs.slice(index + 1)) {
      const result = probe(source, target);
      attempts++;
      const reachable = typeof result !== 'string';
      const delay = reachable ? 2 * (
        (result.path.length - 1) * linkDelay +
        result.path.reduce((total, id) => {
          const router = routers.get(id);
          return total + (router ? router.transmitMs + router.queueMs : 0);
        }, 0)
      ) : 0;
      const successProbability = reachable ? result.path.reduce((survival, id) => {
        const drop = routers.get(id)?.dropProbability ?? 0;
        return survival * (1 - drop) ** 2;
      }, 1) : 0;
      const queueLoss = reachable ? 1 - successProbability : 0;
      congestionLoss += queueLoss;
      if (reachable) { replies++; delaySum += delay; }
      for (const pc of [source, target]) {
        const stats = perPc.get(String(pc.id));
        stats.attempts++;
        stats.congestionLoss += queueLoss;
        if (reachable) { stats.replies++; stats.delay += delay; }
      }
    }
  }
  flows.sort((a, b) => b.forwarded - a.forwarded);
  const online = [...perPc.values()].filter(stats => stats.replies > 0).length;
  return { attempts, replies, delaySum, congestionLoss, perPc, routers, flows, online };
}

const percent = (value, total) => total ? (100 * value / total).toFixed(1) + '%' : '—';
const decimal = number => number.toLocaleString(undefined, { maximumFractionDigits: 2 });

export default function AnalyticsView({ devices, simulation }) {
  const [delayInput, setDelayInput] = useState('1');
  const delay = delayInput !== '' && Number.isFinite(Number(delayInput)) && Number(delayInput) >= 0
    ? Number(delayInput) : 1;
  const data = useMemo(() => summarize(devices, simulation, delay), [devices, simulation, delay]);
  const pcCount = simulation.pcs.length;
  const cards = [
    ['Network Availability', percent(data.online, data.attempts ? pcCount : 0), data.online + ' of ' + pcCount + ' PCs reached a peer'],
    ['Average Estimated Latency', data.replies ? decimal(data.delaySum / data.replies) + ' ms' : '—', 'Successful round trips, including router queueing'],
    ['Simulated Packet Loss', percent(data.attempts - data.replies + data.congestionLoss, data.attempts),
      'Unreachable: ' + percent(data.attempts - data.replies, data.attempts) + ' · Congestion: ' + percent(data.congestionLoss, data.attempts)],
    ['Top Bandwidth User', data.flows[0]?.forwarded > 0 ? data.flows[0].pc.name : '—', data.flows[0]?.forwarded > 0 ? decimal(data.flows[0].forwarded) + ' Mbps forwarded' : 'Set PC traffic in the Device Inspector'],
  ];
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <header className="page-header">
        <div><h1 className="page-title">Network Performance Analytics</h1><p className="page-subtitle">Current simulation results and modeled traffic.</p></div>
        <label>One-way delay per link (ms)
          <input type="number" className="form-input" min="0" step="any" value={delayInput} onChange={event => setDelayInput(event.target.value)} />
        </label>
      </header>
      <section className="stats-grid">
        {cards.map(([label, value, note]) => <div className="stat-card" key={label}>
          <div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-subtext">{note}</div>
        </div>)}
      </section>
      <section className="topology-card">
        <h2 className="topology-card-title">Packet Loss and Latency by PC</h2>
        <p className="form-hint">Estimated RTT adds link delay, router transmission time and queueing on the request and reply paths. Loss combines unreachable probes and the estimated chance that a router drops the request or reply.</p>
        <div className="table-responsive"><table className="netra-table">
          <thead><tr><th>PC</th><th>Reachable peers</th><th>Expected loss</th><th>Estimated RTT</th></tr></thead>
          <tbody>{simulation.pcs.map(pc => {
            const row = data.perPc.get(String(pc.id));
            return <tr key={pc.id}><td>{pc.name}</td><td>{row.replies} / {row.attempts}</td>
              <td>{percent(row.attempts - row.replies + row.congestionLoss, row.attempts)}</td>
              <td>{row.replies ? decimal(row.delay / row.replies) + ' ms' : '—'}</td></tr>;
          })}</tbody>
        </table></div>
      </section>
      <section className="topology-card">
        <h2 className="topology-card-title">Router Bandwidth</h2>
        <p className="form-hint">Queue delay uses offered traffic divided by forwarding capacity, with the configured buffer and 1,500-byte frames. Drop probability is the estimated chance that a frame arrives when the buffer is full.</p>
        {data.routers.size ? <div className="table-responsive"><table className="netra-table">
          <thead><tr><th>Router</th><th>Capacity</th><th>Demand</th><th>Forwarded</th><th>Utilization</th><th>Offered load</th><th>Buffer</th><th>Queue delay</th><th>Full-queue drop</th><th>Traffic by PC</th></tr></thead>
          <tbody>{[...data.routers].map(([id, router]) => <tr key={id}>
            <td>{router.name}</td><td>{decimal(router.capacity)} Mbps</td><td>{decimal(router.demand)} Mbps</td>
            <td>{decimal(router.forwarded)} Mbps</td><td>{percent(router.forwarded, router.capacity)}</td>
            <td>{percent(router.demand, router.capacity)}{router.load >= 1 ? ' · Saturated' : ''}</td>
            <td>{router.buffer} frames</td><td>{router.queueMs.toFixed(3)} ms</td>
            <td>{percent(router.dropProbability, 1)}</td>
            <td>{data.flows.filter(flow => flow.route.includes(id)).map(flow => flow.pc.name + ': ' + decimal(flow.forwarded) + ' Mbps').join(' · ') || '—'}</td>
          </tr>)}</tbody>
        </table></div> : <p>No routers on the canvas.</p>}
      </section>
      <section className="topology-card">
        <h2 className="topology-card-title">Traffic Demand by PC</h2>
        {data.flows.length ? <div className="table-responsive"><table className="netra-table">
          <thead><tr><th>Source</th><th>Destination</th><th>Demand</th><th>Forwarded</th><th>Status</th></tr></thead>
          <tbody>{data.flows.map(flow => <tr key={flow.pc.id}>
            <td>{flow.pc.name}</td><td>{flow.destination?.name || '—'}</td><td>{decimal(flow.demand)} Mbps</td>
            <td>{decimal(flow.forwarded)} Mbps</td><td>{flow.error || (flow.forwarded < flow.demand ? 'Capacity limited' : 'Delivered in model')}</td>
          </tr>)}</tbody>
        </table></div> : <p>Select a PC in the Device Inspector and enter its traffic demand and destination.</p>}
      </section>
    </div>
  );
}
