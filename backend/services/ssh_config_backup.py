"""Pinned-host-key SSH reads and scheduled IOS configuration snapshots."""
# This service reads device configs and saves versioned copies.

import asyncio
import base64
import hashlib
import logging
import socket
import time
from datetime import datetime, timedelta

from backend import models
from backend.database import SessionLocal
from backend.services.secret_crypto import decrypt_secret

logger = logging.getLogger('netra.ssh_backup')
MAX_CONFIG_BYTES = 2_000_000


class HostKeyMismatch(ValueError):
    """The device key no longer matches the administrator-approved pin."""


# Opens an SSH session and reads the requested device data.
def _read_ssh(device_ip: str, settings: dict, read_config: bool) -> dict:
    try:
        import paramiko
    except ImportError as exc:
        raise RuntimeError('Install backend requirements to enable SSH config backups.') from exc

    sock = socket.create_connection((device_ip, settings['port']), timeout=7)
    transport = paramiko.Transport(sock)
    try:
        transport.banner_timeout = 7
        transport.auth_timeout = 7
        transport.start_client(timeout=7)
        key = transport.get_remote_server_key()
        fingerprint = 'SHA256:' + base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode('ascii').rstrip('=')
        expected = settings.get('host_key_fingerprint') or ''
        if not expected:
            return {'needs_trust': True, 'fingerprint': fingerprint}
        if expected != fingerprint:
            raise HostKeyMismatch('SSH host key changed. Observed fingerprint: ' + fingerprint + '. Verify it out-of-band before updating the pin.')
        transport.auth_password(settings['username'], settings['password'])
        if not transport.is_authenticated():
            raise PermissionError('SSH authentication failed.')
        if not read_config:
            return {'authenticated': True, 'fingerprint': fingerprint}

        channel = transport.open_session(timeout=7)
        channel.settimeout(20)
        channel.exec_command('show running-config | no-more')
        chunks = bytearray()
        deadline = time.monotonic() + 25
        while True:
            if channel.recv_ready():
                chunks.extend(channel.recv(65536))
                if len(chunks) > MAX_CONFIG_BYTES:
                    raise ValueError('Device configuration exceeds the 2 MB backup limit.')
            if channel.recv_stderr_ready():
                error_text = channel.recv_stderr(4096).decode('utf-8', errors='replace').strip()
                if error_text:
                    raise RuntimeError('Device rejected the read-only show running-config command.')
            if channel.exit_status_ready() and not channel.recv_ready():
                break
            if channel.closed:
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError('Timed out waiting for the device running-config response.')
            time.sleep(min(0.1, remaining))
        if channel.recv_ready():
            chunks.extend(channel.recv(65536))
        config_text = bytes(chunks).decode('utf-8', errors='replace').strip()
        exit_status = channel.recv_exit_status()
        if exit_status != 0 or not config_text:
            raise RuntimeError('Device did not return a running configuration. Confirm SSH command support and privileges.')
        return {'config_text': config_text, 'fingerprint': fingerprint}
    finally:
        transport.close()
        sock.close()


# Loads the saved backup options for one device.
def _settings_row(db, device_id: int):
    row = db.query(models.DeviceSshBackup).filter(models.DeviceSshBackup.device_id == device_id).first()
    if not row:
        raise ValueError('Save SSH backup credentials for this device first.')
    return row


# Turns saved backup options into SSH connection values.
def _as_connection_settings(row: models.DeviceSshBackup) -> dict:
    return {
        'username': row.username,
        'password': decrypt_secret(row.password_encrypted),
        'port': row.port,
        'host_key_fingerprint': row.host_key_fingerprint,
    }


# Stores a versioned config copy for the selected device.
def _save_snapshot(db, device: models.Device, config_text: str):
    import hashlib
    latest = db.query(models.DeviceConfigSnapshot.version).filter(
        models.DeviceConfigSnapshot.device_id == device.id
    ).order_by(models.DeviceConfigSnapshot.version.desc()).first()
    snapshot = models.DeviceConfigSnapshot(
        device_id=device.id,
        version=(latest[0] if latest else 0) + 1,
        label='Scheduled SSH backup',
        source='SSH',
        config_text=config_text,
        sha256=hashlib.sha256(config_text.encode('utf-8')).hexdigest(),
        created_by='NETRA scheduler',
    )
    db.add(snapshot)
    return snapshot


# Checks SSH access and host key trust for one device.
async def test_ssh_device(db, device_id: int) -> dict:
    device = db.query(models.Device).filter(models.Device.id == device_id).first()
    if not device:
        raise ValueError('Device not found.')
    row = _settings_row(db, device_id)
    result = await asyncio.to_thread(_read_ssh, device.ip_address, _as_connection_settings(row), False)
    if result.get('needs_trust'):
        return {'connected': False, 'needs_host_key_trust': True, 'fingerprint': result['fingerprint']}
    return {'connected': True, 'authenticated': True, 'fingerprint': result['fingerprint']}


# Reads the current config and saves a versioned copy.
async def backup_ssh_device(db, device_id: int, scheduled: bool = False) -> dict:
    device = db.query(models.Device).filter(models.Device.id == device_id).first()
    if not device:
        raise ValueError('Device not found.')
    row = _settings_row(db, device_id)
    now = datetime.utcnow()
    if scheduled:
        row.next_run_at = now + timedelta(minutes=row.interval_minutes)
    row.last_run_at = now
    try:
        result = await asyncio.to_thread(_read_ssh, device.ip_address, _as_connection_settings(row), True)
        if result.get('needs_trust'):
            row.last_status = 'NEEDS_TRUST'
            row.last_error = 'Confirm the SSH host key fingerprint before backups can run.'
            db.commit()
            return {'saved': False, 'needs_host_key_trust': True, 'fingerprint': result['fingerprint']}
        snapshot = _save_snapshot(db, device, result['config_text'])
        row.last_status = 'SUCCESS'
        row.last_error = None
        db.commit()
        db.refresh(snapshot)
        return {'saved': True, 'snapshot_id': snapshot.id, 'version': snapshot.version}
    except Exception as exc:
        row.last_status = 'FAILED'
        row.last_error = str(exc)[:500]
        db.commit()
        raise


# Runs backups for devices whose scheduled time has arrived.
async def run_due_ssh_backups() -> None:
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        due_rows = (
            db.query(models.DeviceSshBackup)
            .filter(models.DeviceSshBackup.enabled.is_(True))
            .filter(models.DeviceSshBackup.next_run_at <= now)
            .order_by(models.DeviceSshBackup.next_run_at.asc())
            .limit(20)
            .all()
        )
        due_ids = []
        for row in due_rows:
            row.next_run_at = now + timedelta(minutes=row.interval_minutes)
            due_ids.append(row.device_id)
        db.commit()
        for device_id in due_ids:
            try:
                await backup_ssh_device(db, device_id, scheduled=False)
            except Exception as exc:
                logger.warning('Scheduled SSH backup failed for device %s: %s', device_id, exc)
    except Exception:
        logger.exception('Could not run scheduled SSH backups')
    finally:
        db.close()
