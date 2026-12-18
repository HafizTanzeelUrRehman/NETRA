import React, { useState } from 'react';
import { Cable, Globe2, LoaderCircle, Route, Search, Wifi } from 'lucide-react';
import { api } from '../api';

function Result({ value }) {
  if (!value) return null;
  return (
    <div className="notice-card" style={{ marginTop: 14, display: 'block' }} aria-live="polite">
      {value.error ? <strong style={{ color: 'var(--sev-critical)' }}>{value.error}</strong> : value.content}
    </div>
  );
}

export default function DiagnosticsView({ devices = [], readOnly = false }) {
  const [host, setHost] = useState(devices[0]?.ip_address || '');
  const [port, setPort] = useState('443');
  const [busy, setBusy] = useState('');
  const [dnsResult, setDnsResult] = useState(null);
  const [tcpResult, setTcpResult] = useState(null);
  const [traceResult, setTraceResult] = useState(null);

  const run = async (name, action, setResult) => {
    if (!host.trim()) {
      setResult({ error: 'Enter an IP address or hostname first.' });
      return;
    }
    setBusy(name);
    setResult(null);
    try {
      setResult({ content: await action() });
    } catch (error) {
      setResult({ error: error.message || 'Diagnostic request failed.' });
    } finally {
      setBusy('');
    }
  };

  const dnsContent = (result) => (
    <>
      <strong>{result.kind === 'reverse' ? 'Reverse DNS' : 'DNS records'}</strong>
      {result.kind === 'reverse'
        ? <div style={{ marginTop: 6 }}>{result.hostname || 'No PTR record found for this address.'}</div>
        : <div style={{ marginTop: 6 }}>{result.addresses.length ? result.addresses.map((item) => <div key={item}><code>{item}</code></div>) : 'No addresses returned.'}</div>}
    </>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="page-header">
        <div>
          <h1 className="page-title">Network Diagnostics</h1>
          <p className="page-subtitle">Check name resolution, service ports, and the route from this NETRA computer.</p>
        </div>
      </header>

      <section className="topology-card" style={{ padding: 20 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><Search size={18} /> Target</h2>
        <p className="form-hint" style={{ margin: '0 0 12px' }}>Use a registered device address or enter a hostname or IP. Checks run only when you press a button.</p>
        <input
          className="form-input"
          aria-label="Diagnostic target host"
          list="netra-diagnostic-hosts"
          value={host}
          onChange={(event) => setHost(event.target.value)}
          placeholder="192.168.1.1 or switch.example.local"
          style={{ maxWidth: 520 }}
        />
        <datalist id="netra-diagnostic-hosts">
          {devices.map((device) => <option key={device.id} value={device.ip_address}>{device.name}</option>)}
        </datalist>
      </section>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <section className="topology-card" style={{ padding: 20 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><Globe2 size={18} /> DNS lookup</h2>
          <p className="form-hint">Resolve a hostname, or check the reverse DNS (PTR) name for an IP.</p>
          <button className="btn btn-secondary btn-sm" disabled={!!busy || readOnly} onClick={() => run('dns', async () => dnsContent(await api.lookupDns(host)), setDnsResult)}>
            {busy === 'dns' ? <LoaderCircle className="spinner-sm" /> : <Globe2 size={15} />} Look up DNS
          </button>
          <Result value={dnsResult} />
        </section>

        <section className="topology-card" style={{ padding: 20 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><Cable size={18} /> TCP port check</h2>
          <p className="form-hint">Check whether a service accepts a TCP connection from this computer.</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input className="form-input" aria-label="TCP port" type="number" min="1" max="65535" value={port} onChange={(event) => setPort(event.target.value)} style={{ maxWidth: 120 }} />
            <button className="btn btn-secondary btn-sm" disabled={!!busy || !port || readOnly} onClick={() => run('tcp', async () => {
              const result = await api.checkTcpPort(host, port);
              return <><strong style={{ color: result.open ? 'var(--status-online)' : 'var(--sev-critical)' }}>{result.open ? 'Open' : 'Closed or unreachable'}</strong><div style={{ marginTop: 6 }}>{host}:{result.port} · {result.latency_ms} ms · {result.message}</div></>;
            }, setTcpResult)}>
              {busy === 'tcp' ? <LoaderCircle className="spinner-sm" /> : <Wifi size={15} />} Check port
            </button>
          </div>
          <Result value={tcpResult} />
        </section>

        <section className="topology-card" style={{ padding: 20 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 16, margin: '0 0 8px' }}><Route size={18} /> Route trace</h2>
          <p className="form-hint">Show up to 12 network hops toward the target. This can take a few seconds.</p>
          <button className="btn btn-secondary btn-sm" disabled={!!busy || readOnly} onClick={() => run('trace', async () => {
            const result = await api.traceRoute(host);
            return <><strong>{result.message}</strong><pre style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0', fontFamily: 'var(--font-mono)', fontSize: 12 }}>{result.hops.join('\n')}</pre></>;
          }, setTraceResult)}>
            {busy === 'trace' ? <LoaderCircle className="spinner-sm" /> : <Route size={15} />} Trace route
          </button>
          <Result value={traceResult} />
        </section>
      </div>
    </div>
  );
}
