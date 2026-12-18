"""Encryption helpers for credentials stored by NETRA integrations."""
# This service encrypts integration credentials before storage.

import os


# Builds the encryption helper from the configured secret key.
def _fernet():
    key = os.getenv('NETRA_CREDENTIAL_ENCRYPTION_KEY', '').strip()
    if not key:
        raise RuntimeError('Set NETRA_CREDENTIAL_ENCRYPTION_KEY in the backend environment before saving credentials.')
    try:
        from cryptography.fernet import Fernet
        return Fernet(key.encode('ascii'))
    except ImportError as exc:
        raise RuntimeError('Install backend requirements to enable encrypted credential storage.') from exc
    except Exception as exc:
        raise RuntimeError('NETRA_CREDENTIAL_ENCRYPTION_KEY must be a valid Fernet key.') from exc


# Encrypts a credential before it is saved.
def encrypt_secret(value: str) -> str:
    return _fernet().encrypt(value.encode('utf-8')).decode('ascii')


# Reads an encrypted credential for an outgoing connection.
def decrypt_secret(value: str | None) -> str:
    if not value:
        return ''
    try:
        return _fernet().decrypt(value.encode('ascii')).decode('utf-8')
    except Exception as exc:
        raise RuntimeError('Could not decrypt the saved credential. Check NETRA_CREDENTIAL_ENCRYPTION_KEY.') from exc
