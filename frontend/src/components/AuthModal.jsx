import React, { useState } from 'react';
import { Lock, User, LogOut, ShieldAlert, X, Shield } from 'lucide-react';
import { api } from '../api';

export default function AuthModal({ isOpen, onClose, currentUser, onLoginSuccess, onLogout, showToast }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const data = await api.login(username, password);
      showToast(`Signed in successfully as ${data.user.username} (${data.user.role}).`, 'success');
      onLoginSuccess(data.user);
      onClose();
    } catch (err) {
      setError(err.message || 'Invalid username or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const quickLogin = async (user, pass) => {
    setUsername(user);
    setPassword(pass);
    setSubmitting(true);
    setError(null);
    try {
      const data = await api.login(user, pass);
      showToast(`Signed in as ${user} (${data.user.role}).`, 'success');
      onLoginSuccess(data.user);
      onClose();
    } catch (err) {
      setError(err.message || 'Quick login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '440px' }}>
        <div className="modal-header">
          <div className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Shield size={18} color="var(--accent-cyan)" />
            {currentUser ? 'User Profile & Security Access' : 'Sign In to NETRA'}
          </div>
          <button onClick={onClose} style={{ color: 'var(--text-muted)' }}>
            <X size={16} />
          </button>
        </div>

        {currentUser ? (
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ background: 'var(--bg-primary)', padding: '16px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '14px' }}>
              <div style={{ width: '42px', height: '42px', borderRadius: '50%', background: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <User size={22} color="#ffffff" />
              </div>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 600, color: '#ffffff' }}>{currentUser.username}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{currentUser.full_name || 'System Operator'}</div>
                <div style={{ marginTop: '4px' }}>
                  <span className={`user-role-tag ${currentUser.role === 'admin' ? '' : 'viewer'}`}>
                    Role: {currentUser.role}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {currentUser.role === 'admin' ? (
                <span>You have <strong>full administrative access</strong>: device CRUD, manual checks, acknowledge/resolve alerts, and user administration.</span>
              ) : (
                <span>You have <strong>read-only viewer access</strong>: dashboards, topology, telemetry trends, and report generation.</span>
              )}
            </div>

            <div className="modal-footer" style={{ padding: 0, marginTop: '10px' }}>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  api.logout();
                  onLogout();
                  onClose();
                  showToast('You have signed out.', 'info');
                }}
              >
                <LogOut size={14} />
                <span>Sign Out</span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {error && (
                <div style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', padding: '10px 14px', borderRadius: 'var(--radius-sm)', color: '#f87171', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldAlert size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Username</label>
                <input
                  type="text"
                  className="form-input"
                  required
                  placeholder="admin or viewer"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Password</label>
                <input
                  type="password"
                  className="form-input"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {/* Quick Login Test Pills */}
              <div style={{ marginTop: '4px' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Quick Sign-In Credentials:</span>
                <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                  <button
                    type="button"
                    className="algo-btn"
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                    onClick={() => quickLogin('admin', 'admin123')}
                  >
                    Admin (admin / admin123)
                  </button>
                  <button
                    type="button"
                    className="algo-btn"
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                    onClick={() => quickLogin('viewer', 'viewer123')}
                  >
                    Viewer (viewer / viewer123)
                  </button>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                <Lock size={14} />
                <span>{submitting ? 'Authenticating...' : 'Sign In'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
