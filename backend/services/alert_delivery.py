"""App-managed or environment-configured alert delivery with a durable outbox."""
# This service queues alert messages and sends them to configured targets.

import asyncio
import logging
import os
import smtplib
from datetime import datetime, timedelta
from email.message import EmailMessage
from urllib.parse import urlparse

import httpx
from sqlalchemy import and_, or_

from backend import models
from backend.database import SessionLocal

logger = logging.getLogger("netra.alert_delivery")
MAX_ATTEMPTS = 8


# This helper keep delivery settings in one place.
def _settings(db=None) -> dict:
    row = db.get(models.AlertDeliverySettings, 1) if db is not None else None
    config = {
        'webhook_url': os.getenv('NETRA_ALERT_WEBHOOK_URL', '').strip(),
        'webhook_token': os.getenv('NETRA_ALERT_WEBHOOK_TOKEN', '').strip(),
        'smtp_host': os.getenv('NETRA_SMTP_HOST', '').strip(),
        'smtp_port': int(os.getenv('NETRA_SMTP_PORT', '587')),
        'smtp_username': os.getenv('NETRA_SMTP_USERNAME', '').strip(),
        'smtp_password': os.getenv('NETRA_SMTP_PASSWORD', ''),
        'smtp_from': os.getenv('NETRA_SMTP_FROM', '').strip(),
        'email_to': os.getenv('NETRA_ALERT_EMAIL_TO', '').strip(),
        'smtp_starttls': os.getenv('NETRA_SMTP_STARTTLS', 'true').lower() in {'1', 'true', 'yes'},
        'smtp_ssl': os.getenv('NETRA_SMTP_SSL', 'false').lower() in {'1', 'true', 'yes'},
    }
    if row:
        from backend.services.secret_crypto import decrypt_secret
        config.update({
            'webhook_url': row.webhook_url or config['webhook_url'],
            'webhook_token': decrypt_secret(row.webhook_token_encrypted) or config['webhook_token'],
            'smtp_host': row.smtp_host or config['smtp_host'],
            'smtp_port': row.smtp_port or config['smtp_port'],
            'smtp_username': row.smtp_username or config['smtp_username'],
            'smtp_password': decrypt_secret(row.smtp_password_encrypted) or config['smtp_password'],
            'smtp_from': row.smtp_from or config['smtp_from'],
            'email_to': row.email_to or config['email_to'],
            'smtp_starttls': row.smtp_starttls,
            'smtp_ssl': row.smtp_ssl,
        })
    return config


# Finds the email and webhook targets for alert delivery.
def _targets(db=None) -> list[tuple[str, str]]:
    targets: list[tuple[str, str]] = []
    config = _settings(db)
    webhook = config['webhook_url']
    if webhook and urlparse(webhook).scheme in {"https", "http"} and urlparse(webhook).netloc:
        targets.append(("WEBHOOK", webhook))
    if config['smtp_host'] and config['email_to'] and config['smtp_from']:
        targets.append(("EMAIL", config['email_to']))
    return targets


def enqueue_alert_deliveries(db, alert: models.Alert) -> None:
    """Enqueue one notification per configured channel for a new alert."""
    for channel, target in _targets(db):
        db.add(models.AlertDelivery(alert=alert, channel=channel, target=target, state="PENDING"))


# Returns safe delivery settings for the API response.
def delivery_configuration(db=None) -> dict:
    config = _settings(db)
    webhook = config['webhook_url']
    smtp_configured = all(config[key] for key in ('smtp_host', 'smtp_from', 'email_to'))
    return {
        "webhook_configured": bool(webhook and urlparse(webhook).scheme in {"https", "http"} and urlparse(webhook).netloc),
        "email_configured": smtp_configured,
        "configured_channels": [channel for channel, _ in _targets(db)],
        "webhook_url": webhook,
        "smtp_host": config['smtp_host'],
        "smtp_port": config['smtp_port'],
        "smtp_username": config['smtp_username'],
        "smtp_from": config['smtp_from'],
        "email_to": config['email_to'],
        "smtp_starttls": config['smtp_starttls'],
        "smtp_ssl": config['smtp_ssl'],
        "webhook_token_configured": bool(config['webhook_token']),
        "smtp_password_configured": bool(config['smtp_password']),
    }


# Sends one alert email using the configured SMTP server.
def _send_email(config: dict, target: str, subject: str, body: str) -> None:
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = config['smtp_from']
    message["To"] = target
    message.set_content(body)
    host = config['smtp_host']
    port = int(config['smtp_port'])
    timeout = float(os.getenv("NETRA_SMTP_TIMEOUT_SECONDS", "10"))
    smtp_client = smtplib.SMTP_SSL if config['smtp_ssl'] else smtplib.SMTP
    with smtp_client(host, port, timeout=timeout) as smtp:
        if config['smtp_starttls'] and not config['smtp_ssl']:
            smtp.starttls()
        username = config['smtp_username']
        password = config['smtp_password']
        if username:
            smtp.login(username, password)
        smtp.send_message(message)


# Sends one queued alert and records the delivery outcome.
async def _deliver(delivery: models.AlertDelivery, alert: models.Alert, config: dict | None = None) -> None:
    if config is None:
        settings_db = SessionLocal()
        try:
            config = _settings(settings_db)
        finally:
            settings_db.close()
    payload = {
        "event": "netra.alert",
        "alert": {
            "id": alert.id,
            "type": alert.alert_type,
            "severity": alert.severity,
            "title": alert.title,
            "description": alert.description,
            "state": alert.state,
            "device_id": alert.device_id,
            "device_name": alert.device.name if alert.device else None,
            "created_at": alert.created_at.isoformat() if alert.created_at else None,
            "recurrence_count": alert.recurrence_count,
        },
    }
    if delivery.channel == "WEBHOOK":
        headers = {"Content-Type": "application/json"}
        token = config['webhook_token']
        if token:
            headers["Authorization"] = f"Bearer {token}"
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            response = await client.post(delivery.target, json=payload, headers=headers)
            response.raise_for_status()
    elif delivery.channel == "EMAIL":
        alert_data = payload["alert"]
        body = "\n".join(f"{key}: {value}" for key, value in alert_data.items())
        await asyncio.to_thread(_send_email, config, delivery.target, f"[{alert.severity}] {alert.title}", body)
    else:
        raise ValueError("Unknown alert delivery channel")


async def dispatch_pending_alert_deliveries(limit: int = 25) -> None:
    """Attempt eligible deliveries; failed messages retry with bounded backoff."""
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        retry_windows = [
            and_(
                models.AlertDelivery.attempts == attempt,
                models.AlertDelivery.updated_at <= now - timedelta(seconds=min(2 ** (attempt - 1), 300)),
            )
            for attempt in range(1, MAX_ATTEMPTS)
        ]
        pending = (
            db.query(models.AlertDelivery)
            .join(models.Alert)
            .filter(
                models.AlertDelivery.attempts < MAX_ATTEMPTS,
                or_(
                    models.AlertDelivery.state == "PENDING",
                    and_(models.AlertDelivery.state == "FAILED", or_(*retry_windows)),
                ),
                or_(models.Alert.silenced_until.is_(None), models.Alert.silenced_until <= now),
            )
            .order_by(models.AlertDelivery.created_at.asc())
            .limit(max(1, min(limit * 4, 400)))
            .all()
        )
        processed = 0
        for delivery in pending:
            if processed >= max(1, min(limit, 100)):
                break
            alert = delivery.alert
            if not alert:
                delivery.state = "SKIPPED"
                delivery.last_error = "Alert no longer exists."
                db.commit()
                continue
            processed += 1
            try:
                await _deliver(delivery, alert)
                delivery.state = "SENT"
                delivery.last_error = None
            except Exception as exc:
                delivery.state = "FAILED"
                delivery.last_error = str(exc)[:1000]
                logger.warning("Alert delivery %s failed: %s", delivery.id, exc)
            delivery.attempts += 1
            delivery.updated_at = datetime.utcnow()
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not dispatch alert deliveries")
    finally:
        db.close()


async def send_delivery_test(db, channel: str) -> None:
    """Send a test only when the administrator explicitly requests it."""
    config = _settings(db)
    channel = channel.upper()
    if channel == 'WEBHOOK':
        target = config['webhook_url']
        if not target:
            raise ValueError('Configure a webhook URL first.')
        payload = {'event': 'netra.alert.test', 'message': 'NETRA alert delivery test succeeded.'}
        headers = {'Content-Type': 'application/json'}
        if config['webhook_token']:
            headers['Authorization'] = 'Bearer ' + config['webhook_token']
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            response = await client.post(target, json=payload, headers=headers)
            response.raise_for_status()
        return
    if channel == 'EMAIL':
        if not (config['smtp_host'] and config['smtp_from'] and config['email_to']):
            raise ValueError('Configure SMTP host, sender, and recipient first.')
        await asyncio.to_thread(
            _send_email, config, config['email_to'], '[NETRA] Alert delivery test',
            'NETRA email alert delivery is configured and working.',
        )
        return
    raise ValueError('Unknown alert delivery channel.')
