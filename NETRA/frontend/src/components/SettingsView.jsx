import React, { useState } from 'react';
import {
  Sliders,
  Bell,
  Activity,
  Cpu,
  ShieldAlert,
  Server,
  Save,
  Send,
} from 'lucide-react';
import AlertDeliverySettings from './AlertDeliverySettings';

export default function SettingsView({ currentUser, showToast }) {
  const [activeCategory, setActiveCategory] = useState('general');

  // Local settings state
  const [settings, setSettings] = useState({
    systemTitle: 'NETRA',
    pollingInterval: 10,
    passivePolling: true,
    pingTimeout: 2000,
    snmpCommunity: 'public',
    snmpPort: 161,
    latencyThreshold: 100,
    packetLossThreshold: 20,
    zscoreThreshold: 2.5,
    lookbackWindow: 24,
  });

  const handleSave = () => {
    showToast('Configuration preferences updated successfully', 'success');
  };

  const navItems = [
    { id: 'general', label: 'General', icon: Sliders },
    { id: 'appearance', label: 'Appearance', icon: Cpu },
    { id: 'notifications', label: 'Alerts & Thresholds', icon: Bell },
    { id: 'delivery', label: 'Alert Delivery', icon: Send },
    { id: 'monitoring', label: 'Monitoring Engine', icon: Activity },
    { id: 'ai', label: 'AI Configuration', icon: ShieldAlert },
    { id: 'system', label: 'System & License', icon: Server },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div className="page-header">
        <div className="page-header-left">
          <h1 className="page-title">Platform Settings & Administration</h1>
          <p className="page-subtitle">
            Configure telemetry polling thresholds, visual design preferences, and system parameters
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-primary btn-sm" onClick={handleSave}>
            <Save size={14} />
            <span>Save Changes</span>
          </button>
        </div>
      </div>

      {/* Main Layout: Left Sub-Nav + Right Content */}
      <div style={{ display: 'flex', gap: '24px', alignItems: 'flex-start' }}>
        {/* Left Sub-Nav */}
        <div
          style={{
            width: '220px',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-md)',
            padding: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            flexShrink: 0,
          }}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeCategory === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveCategory(item.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '13px',
                  fontWeight: isActive ? 600 : 500,
                  color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  background: isActive ? 'var(--accent-soft)' : 'transparent',
                  textAlign: 'left',
                  cursor: 'pointer',
                  border: 'none',
                  transition: 'all 0.15s ease',
                  width: '100%',
                }}
              >
                <Icon size={16} color={isActive ? 'var(--accent-primary)' : 'currentColor'} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Content Panel */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {activeCategory === 'general' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">General Preferences</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">Platform Title</label>
                  <input
                    type="text"
                    className="form-input"
                    value={settings.systemTitle}
                    onChange={(e) => setSettings({ ...settings, systemTitle: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Auto Polling Interval (seconds)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.pollingInterval}
                    onChange={(e) => setSettings({ ...settings, pollingInterval: parseInt(e.target.value, 10) || 10 })}
                  />
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Periodic interval for passive dashboard data refresh and active device telemetry polling.
                  </span>
                </div>

                <label className="form-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.passivePolling}
                    onChange={(e) => setSettings({ ...settings, passivePolling: e.target.checked })}
                  />
                  <span>Enable passive background polling for real-time dashboard sync</span>
                </label>
              </div>
            </div>
          )}

          {activeCategory === 'appearance' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Appearance & Interface Theme</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>
                    Theme System
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    NETRA Refined Light Theme (#F5F5F0 background, #FFFFFF primary surface, #687864 primary accent).
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px' }}>
                    Topology Canvas Grid Mode
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    Cisco Packet Tracer Precision Grid (24px coordinate snap, crosshair cursor, zero latency drag-and-drop).
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeCategory === 'delivery' && <AlertDeliverySettings showToast={showToast} />}

          {activeCategory === 'notifications' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">Alert Thresholds & Anomaly Sensitivity</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">High Latency Warning Threshold (ms)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.latencyThreshold}
                    onChange={(e) => setSettings({ ...settings, latencyThreshold: parseInt(e.target.value, 10) || 100 })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Packet Loss Warning Threshold (%)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.packetLossThreshold}
                    onChange={(e) => setSettings({ ...settings, packetLossThreshold: parseInt(e.target.value, 10) || 20 })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Z-Score Statistical Anomaly Threshold</label>
                  <input
                    type="number"
                    step="0.1"
                    className="form-input"
                    value={settings.zscoreThreshold}
                    onChange={(e) => setSettings({ ...settings, zscoreThreshold: parseFloat(e.target.value) || 2.5 })}
                  />
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    Standard deviations from rolling mean required to flag a metric as an anomaly.
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeCategory === 'monitoring' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">ICMP & SNMP Monitoring Engine</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">ICMP Echo Request Timeout (ms)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.pingTimeout}
                    onChange={(e) => setSettings({ ...settings, pingTimeout: parseInt(e.target.value, 10) || 2000 })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Default SNMP Port</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.snmpPort}
                    onChange={(e) => setSettings({ ...settings, snmpPort: parseInt(e.target.value, 10) || 161 })}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Default Community String (SNMPv2c)</label>
                  <input
                    type="password"
                    className="form-input"
                    value={settings.snmpCommunity}
                    onChange={(e) => setSettings({ ...settings, snmpCommunity: e.target.value })}
                  />
                </div>
              </div>
            </div>
          )}

          {activeCategory === 'ai' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">AI & Statistical Model Parameters</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">Historical Lookback Window (Hours)</label>
                  <input
                    type="number"
                    className="form-input"
                    value={settings.lookbackWindow}
                    onChange={(e) => setSettings({ ...settings, lookbackWindow: parseInt(e.target.value, 10) || 24 })}
                  />
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  All AI security insights include the mandatory verification notice: "AI-generated analysis · Verify before taking action".
                </div>
              </div>
            </div>
          )}

          {activeCategory === 'system' && (
            <div className="card">
              <div className="card-header">
                <div className="card-title">System Information & Session</div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px' }}>
                <div><strong>Application:</strong> NETRA (Network Topology and Resource Analyzer)</div>
                <div><strong>Edition:</strong> NETRA v2.4</div>
                <div><strong>Backend:</strong> FastAPI + SQLAlchemy (SQLite Database Engine)</div>
                <div><strong>Frontend:</strong> React 18 + Vite 8 + Lucide Icons</div>
                <div><strong>Session User:</strong> {currentUser?.username || 'admin'} (Role: {currentUser?.role || 'admin'})</div>
                <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--border-subtle)' }}>
                  <span className="badge badge-online">License Valid</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
