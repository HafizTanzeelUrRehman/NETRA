import React, { useEffect, useState } from 'react';
import { LoaderCircle, Mail, Save, Send, Webhook } from 'lucide-react';
import { api } from '../api';

const INITIAL = {
  webhook_url: '', webhook_token: '', webhook_token_configured: false,
  smtp_host: '', smtp_port: 587, smtp_username: '', smtp_password: '',
  smtp_password_configured: false, smtp_from: '', email_to: '', smtp_starttls: true, smtp_ssl: false,
};

export default function AlertDeliverySettings({ showToast }) {
  const [form, setForm] = useState(INITIAL);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.getAlertDeliverySettings();
      setForm((current) => ({ ...current, ...result, webhook_token: '', smtp_password: '' }));
    } catch (error) {
      showToast(error.message || 'Could not load alert delivery settings.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const payload = () => ({
    webhook_url: form.webhook_url,
    webhook_token: form.webhook_token || undefined,
    smtp_host: form.smtp_host,
    smtp_port: Number(form.smtp_port) || 587,
    smtp_username: form.smtp_username,
    smtp_password: form.smtp_password || undefined,
    smtp_from: form.smtp_from,
    email_to: form.email_to,
    smtp_starttls: form.smtp_starttls,
    smtp_ssl: form.smtp_ssl,
  });

  const save = async () => {
    setBusy('save');
    try {
      const result = await api.saveAlertDeliverySettings(payload());
      setForm((current) => ({ ...current, ...result, webhook_token: '', smtp_password: '' }));
      showToast('Alert delivery settings saved.', 'success');
    } catch (error) {
      showToast(error.message || 'Could not save alert delivery settings.', 'error');
    } finally {
      setBusy('');
    }
  };

  const test = async (channel) => {
    setBusy(channel);
    try {
      const saved = await api.saveAlertDeliverySettings(payload());
      setForm((current) => ({ ...current, ...saved, webhook_token: '', smtp_password: '' }));
      await api.testAlertDelivery(channel);
      showToast(channel + ' test notification sent successfully.', 'success');
    } catch (error) {
      showToast(error.message || channel + ' delivery test failed.', 'error');
    } finally {
      setBusy('');
    }
  };

  const input = (label, key, options = {}) => (
    <label className="form-group">
      <span className="form-label">{label}</span>
      <input className="form-input" type={options.type || 'text'} value={form[key] ?? ''} placeholder={options.placeholder || ''} onChange={(event) => set(key, options.type === 'number' ? event.target.value : event.target.value)} />
    </label>
  );

  if (loading) return <div className="card" style={{ padding: 22 }}><LoaderCircle className="spinner-sm" /> Loading delivery settings…</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="card">
        <div className="card-header"><div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Webhook size={17} /> Webhook</div></div>
        <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) minmax(220px, 1fr)', gap: 14 }}>
          {input('Webhook URL', 'webhook_url', { placeholder: 'https://example.com/netra-alerts' })}
          {input('Bearer token (optional)', 'webhook_token', { type: 'password', placeholder: form.webhook_token_configured ? 'Saved · leave blank to keep' : 'Optional secret' })}
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={save} disabled={!!busy}><Save size={14} /> Save settings</button>
            <button className="btn btn-secondary btn-sm" onClick={() => test('WEBHOOK')} disabled={!!busy}>{busy === 'WEBHOOK' ? <LoaderCircle className="spinner-sm" /> : <Send size={14} />} Send test</button>
          </div>
        </div>
      </section>
      <section className="card">
        <div className="card-header"><div className="card-title" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Mail size={17} /> Email (SMTP)</div></div>
        <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(200px, 1fr))', gap: 14 }}>
          {input('SMTP host', 'smtp_host', { placeholder: 'smtp.example.com' })}
          {input('SMTP port', 'smtp_port', { type: 'number', placeholder: '587' })}
          {input('SMTP username', 'smtp_username')}
          {input('SMTP password', 'smtp_password', { type: 'password', placeholder: form.smtp_password_configured ? 'Saved · leave blank to keep' : 'Account password or app password' })}
          {input('From address', 'smtp_from', { type: 'email' })}
          {input('Alert recipient', 'email_to', { type: 'email' })}
          <label className="form-checkbox" style={{ gridColumn: '1 / -1' }}>
            <input type="checkbox" checked={!!form.smtp_starttls} onChange={(event) => set('smtp_starttls', event.target.checked)} />
            <span>Use STARTTLS for the SMTP connection</span>
          </label>
          <label className="form-checkbox" style={{ gridColumn: '1 / -1' }}>
            <input type="checkbox" checked={!!form.smtp_ssl} onChange={(event) => set('smtp_ssl', event.target.checked)} />
            <span>Use implicit TLS (commonly SMTP port 465)</span>
          </label>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={save} disabled={!!busy}><Save size={14} /> Save settings</button>
            <button className="btn btn-secondary btn-sm" onClick={() => test('EMAIL')} disabled={!!busy}>{busy === 'EMAIL' ? <LoaderCircle className="spinner-sm" /> : <Send size={14} />} Send test</button>
          </div>
        </div>
      </section>
      <p className="form-hint">Saved passwords and tokens are encrypted by the backend. Test buttons send a real test message to the configured destination.</p>
    </div>
  );
}
