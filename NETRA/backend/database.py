# This module creates the database engine and opens request sessions.
import os
from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker

# Database file stays beside this module for a simple local setup.
DATABASE_DIR = os.getenv('NETRA_DATA_DIR', os.path.dirname(os.path.abspath(__file__)))
os.makedirs(DATABASE_DIR, exist_ok=True)
DATABASE_FILE = os.path.join(DATABASE_DIR, "netra.db")
SQLALCHEMY_DATABASE_URL = f"sqlite:///{DATABASE_FILE}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False}
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    """Dependency that provides an independent SQLAlchemy session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """
    Initializes database tables and executes schema migrations for newly introduced Phase 3 & 4 columns.
    Preserves all existing data.
    """
    Base.metadata.create_all(bind=engine)

    # Inspect devices table and add Phase 3 SNMP columns if not present
    with engine.connect() as conn:
        try:
            result = conn.execute(text("PRAGMA table_info(devices);"))
            existing_cols = {row[1] for row in result.fetchall()}
            if existing_cols:
                new_cols = {
                    "project_id": "INTEGER REFERENCES network_projects(id) ON DELETE SET NULL",
                    "snmp_enabled": "BOOLEAN DEFAULT 1",
                    "snmp_version": "VARCHAR(10) DEFAULT 'v2c'",
                    "snmp_port": "INTEGER DEFAULT 161",
                    "snmp_community": "VARCHAR(100) DEFAULT 'public'",
                    "snmp_v3_user": "VARCHAR(100)",
                    "snmp_v3_auth_key": "VARCHAR(100)",
                    "snmp_v3_priv_key": "VARCHAR(100)",
                    "snmp_v3_auth_proto": "VARCHAR(20) DEFAULT 'SHA'",
                    "snmp_v3_priv_proto": "VARCHAR(20) DEFAULT 'AES'",
                    "sys_name": "VARCHAR(100)",
                    "sys_descr": "TEXT",
                    "sys_uptime": "BIGINT",
                    "cpu_utilization": "FLOAT",
                    "memory_utilization": "FLOAT",
                    "last_snmp_polled_at": "DATETIME",
                }
                for col_name, col_def in new_cols.items():
                    if col_name not in existing_cols:
                        conn.execute(text(f"ALTER TABLE devices ADD COLUMN {col_name} {col_def};"))
            conn.commit()
        except Exception:
            pass

    # Older topology rows receive a cable type while their saved links stay.
    with engine.connect() as conn:
        try:
            result = conn.execute(text("PRAGMA table_info(topology_connections);"))
            existing_cols = {row[1] for row in result.fetchall()}
            if existing_cols and "cable_type" not in existing_cols:
                conn.execute(text("ALTER TABLE topology_connections ADD COLUMN cable_type VARCHAR(40) NOT NULL DEFAULT 'AUTO';"))
            conn.commit()
        except Exception:
            pass

    # Add temporary alert silencing metadata to existing installations.
    with engine.connect() as conn:
        try:
            result = conn.execute(text("PRAGMA table_info(alerts);"))
            existing_cols = {row[1] for row in result.fetchall()}
            if existing_cols:
                for col_name, col_def in {
                    "silenced_until": "DATETIME",
                    "silenced_by": "VARCHAR(100)",
                    "silenced_reason": "VARCHAR(255)",
                }.items():
                    if col_name not in existing_cols:
                        conn.execute(text(f"ALTER TABLE alerts ADD COLUMN {col_name} {col_def};"))
            conn.commit()
        except Exception:
            pass

    # Older alert settings receive the new SMTP option when needed.
    with engine.connect() as conn:
        try:
            result = conn.execute(text("PRAGMA table_info(alert_delivery_settings);"))
            existing_cols = {row[1] for row in result.fetchall()}
            if existing_cols and "smtp_ssl" not in existing_cols:
                conn.execute(text("ALTER TABLE alert_delivery_settings ADD COLUMN smtp_ssl BOOLEAN NOT NULL DEFAULT 0;"))
            conn.commit()
        except Exception:
            pass

    # Seed default Admin and Viewer accounts if none exist
    with SessionLocal() as db:
        try:
            from backend.models import User
            from backend.services.auth_service import hash_password

            user_count = db.query(User).count()
            if user_count == 0:
                admin_pw = os.getenv("NETRA_ADMIN_PASSWORD", "admin123")
                viewer_pw = os.getenv("NETRA_VIEWER_PASSWORD", "viewer123")

                admin_hash, admin_salt = hash_password(admin_pw)
                viewer_hash, viewer_salt = hash_password(viewer_pw)

                admin_user = User(
                    username="admin",
                    hashed_password=admin_hash,
                    salt=admin_salt,
                    full_name="System Administrator",
                    email="admin@netra.local",
                    role="admin",
                    is_active=True
                )
                viewer_user = User(
                    username="viewer",
                    hashed_password=viewer_hash,
                    salt=viewer_salt,
                    full_name="Operations Viewer",
                    email="viewer@netra.local",
                    role="viewer",
                    is_active=True
                )
                db.add_all([admin_user, viewer_user])
                db.commit()
        except Exception:
            db.rollback()
