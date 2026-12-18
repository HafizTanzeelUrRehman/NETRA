import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Download, FileClock, FileText, GitCompareArrows, RefreshCw, Save, ShieldCheck, Upload, KeyRound, Clock3 } from 'lucide-react';
import { api } from '../api';

const MAX_CONFIG_BYTES = 2_000_000;

export default function ConfigBackupsView({ showToast, canvasDevices = [] }) {
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [snapshots, setSnapshots] = useState([]);
  const [label, setLabel] = useState('');
  const [configText, setConfigText] = useState('');
  const [source, setSource] = useState('PASTED');
  const [leftId, setLeftId] = useState('');
  const [rightId, setRightId] = useState('');
  const [diff, setDiff] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sshForm, setSshForm] = useState({ username: '', password: '', port: 22, host_key_fingerprint: '', interval_minutes: 1440, enabled: false, configured: false, last_status: null, last_error: null });
  const [sshBusy, setSshBusy] = useState('');
  const [discoveredFingerprint, setDiscoveredFingerprint] = useState('');

  const canvasDeviceIds = useMemo(() => [...new Set(canvasDevices
    .map((device) => Number(device.id))
    .filter((id) => Number.isSafeInteger(id) && id > 0 && id < 1_000_000_000))], [canvasDevices]);
  const canvasDeviceKey = canvasDeviceIds.join(',');

  const selectedDevice = useMemo(() => devices.find((device) => String(device.id) === String(deviceId)), [devices, deviceId]);

  const loadSnapshots = useCallback(async () => {
    if (!deviceId) return;
    try {
      const rows = await api.getConfigSnapshots(deviceId);
      setSnapshots(rows);
      setLeftId((current) => rows.some((row) => String(row.id) === String(current)) ? current : String(rows[1]?.id || rows[0]?.id || ''));
      setRightId((current) => rows.some((row) => String(row.id) === String(current)) ? current : String(rows[0]?.id || ''));
    } catch (error) {
      showToast(error.message || 'Could not load configuration snapshots.', 'error');
    }
  }, [deviceId, showToast]);

  useEffect(() => {
    const requestedDeviceIds = canvasDeviceKey ? canvasDeviceKey.split(',').map(Number) : [];
    if (!requestedDeviceIds.length) {
      setDevices([]);
      setDeviceId('');
      setSnapshots([]);
      setDiff(null);
      return undefined;
    }
    let mounted = true;
    api.getConfigBackupDevices(requestedDeviceIds).then((rows) => {
      if (!mounted) return;
      setDevices(rows);
      setDeviceId((current) => current && rows.some((row) => String(row.id) === String(current)) ? current : String(rows[0]?.id || ''));
    }).catch((error) => showToast(error.message || 'Could not load device inventory.', 'error'));
    return () => { mounted = false; };
  }, [canvasDeviceKey, showToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => { loadSnapshots(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSnapshots]);

  useEffect(() => {
    if (!deviceId) return undefined;
    let mounted = true;
    api.getSshBackupSettings(deviceId).then((settings) => {
      if (!mounted) return;
      setSshForm({ ...settings, password: '' });
      setDiscoveredFingerprint('');
    }).catch((error) => showToast(error.message || 'Could not load SSH backup settings.', 'error'));
    return () => { mounted = false; };
  }, [deviceId, showToast]);

  const saveSshSettings = async (override = {}) => {
    if (!deviceId) return;
    setSshBusy('save');
    try {
      const payload = {
        username: sshForm.username,
        password: sshForm.password || undefined,
        port: Number(sshForm.port) || 22,
        host_key_fingerprint: sshForm.host_key_fingerprint || null,
        interval_minutes: Number(sshForm.interval_minutes) || 1440,
        enabled: !!sshForm.enabled,
        ...override,
      };
      const saved = await api.saveSshBackupSettings(deviceId, payload);
      setSshForm({ ...saved, password: '' });
      showToast('SSH backup settings saved.', 'success');
    } catch (error) {
      showToast(error.message || 'Could not save SSH backup settings.', 'error');
      throw error;
    } finally { setSshBusy(''); }
  };

  const testSsh = async () => {
    setSshBusy('test');
    try {
      if (!sshForm.configured || sshForm.password) await saveSshSettings({ enabled: false });
      const result = await api.testSshBackup(deviceId);
      if (result.needs_host_key_trust) {
        setDiscoveredFingerprint(result.fingerprint);
        showToast('Review the SSH fingerprint and trust it before scheduled runs.', 'warning');
      } else {
        setDiscoveredFingerprint('');
        showToast('SSH authentication succeeded and the pinned host key matched.', 'success');
      }
    } catch (error) {
      showToast(error.message || 'SSH test failed.', 'error');
    } finally { setSshBusy(''); }
  };

  const backupNow = async () => {
    setSshBusy('backup');
    try {
      const result = await api.runSshBackup(deviceId);
      if (result.needs_host_key_trust) {
        setDiscoveredFingerprint(result.fingerprint);
        showToast('Review and trust the SSH fingerprint before the first backup.', 'warning');
      } else {
        showToast('SSH configuration saved as snapshot v' + result.version + '.', 'success');
        await loadSnapshots();
      }
    } catch (error) {
      showToast(error.message || 'SSH backup failed.', 'error');
    } finally { setSshBusy(''); }
  };

  const saveSnapshot = async () => {
    if (!deviceId || !configText.trim()) return;
    setBusy(true);
    try {
      await api.createConfigSnapshot(deviceId, { label, config_text: configText, source });
      setConfigText('');
      setLabel('');
      setSource('PASTED');
      setDiff(null);
      showToast('Configuration snapshot saved.', 'success');
      await loadSnapshots();
    } catch (error) {
      showToast(error.message || 'Could not save configuration snapshot.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const importTextFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_CONFIG_BYTES) {
      showToast('Configuration file must be 2 MB or smaller.', 'error');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim() || text.includes('\u0000')) throw new Error('Choose a plain-text device configuration file.');
      setConfigText(text);
      setLabel((current) => current || file.name.replace(/\.[^.]+$/, ''));
      setSource('UPLOAD');
      showToast('Configuration text loaded. Review it, then save the snapshot.', 'success');
    } catch (error) {
      showToast(error.message || 'Could not read this configuration file.', 'error');
    }
  };

  const compare = async () => {
    if (!deviceId || !leftId || !rightId) return;
    setBusy(true);
    try { setDiff(await api.compareConfigSnapshots(deviceId, leftId, rightId)); }
    catch (error) { showToast(error.message || 'Could not compare these snapshots.', 'error'); }
    finally { setBusy(false); }
  };

  const markGood = async (snapshot) => {
    try {
      await api.markConfigSnapshotGood(deviceId, snapshot.id);
      showToast(`Version ${snapshot.version} marked as last known good.`, 'success');
      await loadSnapshots();
    } catch (error) { showToast(error.message || 'Could not mark this snapshot.', 'error'); }
  };

  const downloadRestore = async () => {
    try {
      const { blob, filename } = await api.downloadRestoreCandidate(deviceId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) { showToast(error.message || 'No restore candidate is available.', 'error'); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="view-header-row">
        <div><h2 className="view-title"><FileClock size={19} /> Device Config Backups</h2><p className="view-subtitle">Keep versioned configuration snapshots, compare changes, and download a last-known-good restore candidate.</p></div>
        <button className="btn btn-secondary btn-sm" onClick={loadSnapshots} disabled={!deviceId}><RefreshCw size={14} /> Refresh</button>
      </div>

      <div className="notice-card"><strong>Read-only backups.</strong><span> Paste or upload config text, or configure a pinned SSH connection for scheduled Cisco IOS running-config reads. NETRA never pushes configuration.</span></div>

      <section className="surface-card" style={{ padding: 18 }}>
        <div className="section-heading-row"><div><h3><KeyRound size={16} /> Scheduled SSH backup {selectedDevice ? '· ' + selectedDevice.name : ''}</h3><p className="view-subtitle">Read-only Cisco IOS command · host key must be reviewed and pinned before scheduled runs.</p></div></div>
        <div className="form-row">
          <label className="form-field"><span>SSH username</span><input className="form-input" value={sshForm.username || ''} onChange={(event) => setSshForm((current) => ({ ...current, username: event.target.value }))} /></label>
          <label className="form-field"><span>SSH password</span><input className="form-input" type="password" value={sshForm.password || ''} placeholder={sshForm.configured ? 'Saved · leave blank to keep' : 'Required'} onChange={(event) => setSshForm((current) => ({ ...current, password: event.target.value }))} /></label>
          <label className="form-field"><span>Port</span><input className="form-input" type="number" min="1" max="65535" value={sshForm.port || 22} onChange={(event) => setSshForm((current) => ({ ...current, port: event.target.value }))} /></label>
          <label className="form-field"><span>Schedule interval (minutes)</span><input className="form-input" type="number" min="15" max="10080" value={sshForm.interval_minutes || 1440} onChange={(event) => setSshForm((current) => ({ ...current, interval_minutes: event.target.value }))} /></label>
        </div>
        <label className="form-field" style={{ marginTop: 10 }}><span>Trusted SHA256 host key fingerprint</span><input className="form-input" value={sshForm.host_key_fingerprint || ''} placeholder="Click Test SSH to read the device fingerprint first" onChange={(event) => setSshForm((current) => ({ ...current, host_key_fingerprint: event.target.value }))} /></label>
        {discoveredFingerprint && <div className="notice-card" style={{ marginTop: 10, wordBreak: 'break-all' }}><strong>Fingerprint returned by device:</strong><span> {discoveredFingerprint}</span><button className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setSshForm((current) => ({ ...current, host_key_fingerprint: discoveredFingerprint }))}>Trust this key</button></div>}
        <label className="form-checkbox" style={{ marginTop: 12 }}><input type="checkbox" checked={!!sshForm.enabled} onChange={(event) => setSshForm((current) => ({ ...current, enabled: event.target.checked }))} /><span>Enable scheduled backups every {sshForm.interval_minutes || 1440} minutes</span></label>
        {sshForm.last_status && <div className="field-hint" style={{ marginTop: 8 }}>Last run: {sshForm.last_status}{sshForm.last_error ? ' · ' + sshForm.last_error : ''}</div>}
        <div className="backup-form-footer" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-primary btn-sm" onClick={() => saveSshSettings()} disabled={!!sshBusy || !deviceId}><Save size={14} /> Save SSH settings</button>
          <button className="btn btn-secondary btn-sm" onClick={testSsh} disabled={!!sshBusy || !deviceId}><KeyRound size={14} /> {sshBusy === 'test' ? 'Testing…' : 'Test SSH'}</button>
          <button className="btn btn-secondary btn-sm" onClick={backupNow} disabled={!!sshBusy || !deviceId}><Clock3 size={14} /> {sshBusy === 'backup' ? 'Backing up…' : 'Backup now'}</button>
        </div>
      </section>

      <section className="surface-card config-backup-form">
        <div className="form-row">
          <label className="form-field"><span>Device</span><select className="form-input" value={deviceId} onChange={(event) => { setDeviceId(event.target.value); setDiff(null); }}>
          {devices.length ? devices.map((device) => <option value={device.id} key={device.id}>{device.name} · {device.ip_address} · {device.device_type}</option>) : <option value="">No saved devices on current canvas</option>}
          </select></label>
          <label className="form-field"><span>Snapshot label (optional)</span><input className="form-input" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Before VLAN change" maxLength={120} /></label>
        </div>
        <label className="form-field"><span>Configuration text</span><textarea className="form-input config-textarea" value={configText} onChange={(event) => { setConfigText(event.target.value); setSource('PASTED'); }} placeholder="Paste a saved running-config here…" maxLength={MAX_CONFIG_BYTES} /></label>
        <div className="backup-form-footer">
          <label className="btn btn-secondary btn-sm upload-config-button"><Upload size={14} /> Upload text file<input type="file" accept=".txt,.cfg,.conf,text/plain" onChange={importTextFile} hidden /></label>
          <span className="field-hint">{new Intl.NumberFormat().format(new TextEncoder().encode(configText).length)} / 2,000,000 bytes · Source: {source === 'UPLOAD' ? 'uploaded text' : 'pasted text'}</span>
          <button className="btn btn-primary btn-sm" onClick={saveSnapshot} disabled={busy || !deviceId || !configText.trim()}><Save size={14} /> Save snapshot</button>
        </div>
        {!devices.length && <div className="field-hint">Add a device to the current canvas or open a saved topology to select it here. Older inventory records stay saved but are not mixed into this canvas.</div>}
      </section>

      <section className="surface-card" style={{ padding: 18 }}>
        <div className="section-heading-row">
          <div><h3><FileText size={16} /> Snapshot history {selectedDevice ? `· ${selectedDevice.name}` : ''}</h3><p className="view-subtitle">SHA-256 hashes help confirm whether two saved versions contain identical text.</p></div>
          <button className="btn btn-secondary btn-sm" onClick={downloadRestore} disabled={!snapshots.some((snapshot) => snapshot.is_last_known_good)}><Download size={14} /> Download restore candidate</button>
        </div>
        {snapshots.length ? <div className="backup-snapshot-list">{snapshots.map((snapshot) => (
          <article className="backup-snapshot-row" key={snapshot.id}>
            <div className="backup-snapshot-main"><strong>Version {snapshot.version}{snapshot.label ? ` · ${snapshot.label}` : ''}</strong><span>{new Date(snapshot.created_at).toLocaleString()} · {snapshot.source.toLowerCase()} · {Math.ceil(snapshot.size_bytes / 1024)} KB</span><code>{snapshot.sha256}</code></div>
            <div className="backup-snapshot-actions">
              {snapshot.is_last_known_good ? <span className="status-pill online"><ShieldCheck size={13} /> Last known good</span> : <button className="btn btn-secondary btn-sm" onClick={() => markGood(snapshot)}><Check size={13} /> Mark last known good</button>}
            </div>
          </article>
        ))}</div> : <div className="empty-inline">No config snapshots yet. Save or upload a device configuration above to start a history.</div>}
      </section>

      <section className="surface-card" style={{ padding: 18 }}>
        <div className="section-heading-row"><div><h3><GitCompareArrows size={16} /> Compare two versions</h3><p className="view-subtitle">Diff shows lines removed from the earlier version and added in the later version.</p></div></div>
        <div className="compare-controls">
          <label className="form-field"><span>Earlier version</span><select className="form-input" value={leftId} onChange={(event) => setLeftId(event.target.value)}>{snapshots.map((snapshot) => <option key={snapshot.id} value={snapshot.id}>v{snapshot.version} · {snapshot.label || 'No label'}</option>)}</select></label>
          <label className="form-field"><span>Later version</span><select className="form-input" value={rightId} onChange={(event) => setRightId(event.target.value)}>{snapshots.map((snapshot) => <option key={snapshot.id} value={snapshot.id}>v{snapshot.version} · {snapshot.label || 'No label'}</option>)}</select></label>
          <button className="btn btn-primary btn-sm" onClick={compare} disabled={busy || snapshots.length < 2 || !leftId || !rightId}><GitCompareArrows size={14} /> Compare</button>
        </div>
        {diff && <div className="config-diff-panel"><div className="diff-result-summary">{diff.identical ? 'These snapshots are identical.' : `Comparing v${diff.left.version} → v${diff.right.version}`}</div><pre>{diff.diff || (diff.identical ? '' : 'No textual differences.')}</pre></div>}
        {snapshots.length === 1 && <div className="field-hint">Save another version for a comparison.</div>}
      </section>
    </div>
  );
}
