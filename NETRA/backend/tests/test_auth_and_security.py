import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.database import Base, get_db
from backend import models, schemas, crud
from backend.services.auth_service import hash_password, verify_password, create_access_token, decode_access_token

SQLALCHEMY_TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    SQLALCHEMY_TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=test_engine)
    app.dependency_overrides[get_db] = override_get_db
    yield
    Base.metadata.drop_all(bind=test_engine)
    app.dependency_overrides.clear()


def test_password_hashing_and_verification():
    raw_pw = "SuperSecretNetworkKey2026!"
    hashed, salt = hash_password(raw_pw)

    assert hashed != raw_pw
    assert len(salt) == 32  # 16 bytes hex

    # Correct password verification
    assert verify_password(raw_pw, hashed, salt) is True

    # Incorrect password verification
    assert verify_password("WrongPassword123", hashed, salt) is False


def test_jwt_token_creation_and_decoding():
    payload = {"sub": "netadmin", "role": "admin", "user_id": 42}
    token = create_access_token(payload)

    assert isinstance(token, str)
    decoded = decode_access_token(token)
    assert decoded is not None
    assert decoded["sub"] == "netadmin"
    assert decoded["role"] == "admin"
    assert decoded["user_id"] == 42


def test_auth_login_endpoints_and_rbac():
    client = TestClient(app)
    db = TestingSessionLocal()

    # Create admin and viewer users in test DB
    admin_hash, admin_salt = hash_password("admin_pass123")
    admin_user = models.User(
        username="test_admin",
        hashed_password=admin_hash,
        salt=admin_salt,
        full_name="Test Administrator",
        email="admin@test.net",
        role="admin",
        is_active=True
    )

    viewer_hash, viewer_salt = hash_password("viewer_pass123")
    viewer_user = models.User(
        username="test_viewer",
        hashed_password=viewer_hash,
        salt=viewer_salt,
        full_name="Test Viewer",
        email="viewer@test.net",
        role="viewer",
        is_active=True
    )
    db.add_all([admin_user, viewer_user])
    db.commit()

    # 1. Test failed login
    fail_resp = client.post("/api/auth/login", json={
        "username": "test_admin",
        "password": "WrongPassword"
    })
    assert fail_resp.status_code == 401

    # 2. Test successful admin login
    login_resp = client.post("/api/auth/login", json={
        "username": "test_admin",
        "password": "admin_pass123"
    })
    assert login_resp.status_code == 200
    token_data = login_resp.json()
    assert "access_token" in token_data
    assert token_data["user"]["username"] == "test_admin"
    assert token_data["user"]["role"] == "admin"
    admin_token = token_data["access_token"]

    # 3. Test /api/auth/me with Bearer token
    me_resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {admin_token}"})
    assert me_resp.status_code == 200
    assert me_resp.json()["username"] == "test_admin"

    # 4. Test admin-only user creation
    create_resp = client.post(
        "/api/auth/users",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "username": "new_operator",
            "password": "operator_pw_123",
            "role": "viewer",
            "full_name": "New Operator"
        }
    )
    assert create_resp.status_code == 201
    assert create_resp.json()["username"] == "new_operator"

    # 5. Test viewer login and RBAC restriction
    viewer_login = client.post("/api/auth/login", json={
        "username": "test_viewer",
        "password": "viewer_pass123"
    })
    assert viewer_login.status_code == 200
    viewer_token = viewer_login.json()["access_token"]

    # Viewer should be forbidden from creating users (403)
    viewer_forbidden = client.post(
        "/api/auth/users",
        headers={"Authorization": f"Bearer {viewer_token}"},
        json={
            "username": "should_fail",
            "password": "some_password",
            "role": "admin"
        }
    )
    assert viewer_forbidden.status_code == 403

    db.close()
