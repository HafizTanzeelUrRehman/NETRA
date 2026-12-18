# This module handles sign in and user access requests.
from datetime import timedelta
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.database import get_db
from backend import schemas, crud
from backend.services.auth_service import (
    verify_password,
    create_access_token,
    get_current_user,
    require_admin,
    ACCESS_TOKEN_EXPIRE_MINUTES,
    User
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=schemas.TokenResponse)
def login(login_data: schemas.UserLogin, db: Session = Depends(get_db)):
    """Authenticates administrator or viewer credentials and returns a signed JWT access token."""
    user = crud.get_user_by_username(db, login_data.username)
    if not user or not verify_password(login_data.password, user.hashed_password, user.salt):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated."
        )

    # Update last login timestamp
    crud.update_user_last_login(db, user.id)

    access_token = create_access_token(
        data={"sub": user.username, "role": user.role, "user_id": user.id},
        expires_delta=timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    )

    user_resp = schemas.UserResponse.model_validate(user)
    return schemas.TokenResponse(
        access_token=access_token,
        token_type="bearer",
        expires_in_minutes=ACCESS_TOKEN_EXPIRE_MINUTES,
        user=user_resp
    )


@router.get("/me", response_model=schemas.UserResponse)
def get_current_user_profile(current_user: User = Depends(get_current_user)):
    """Returns the authenticated user's profile and active role."""
    return schemas.UserResponse.model_validate(current_user)


@router.get("/users", response_model=List[schemas.UserResponse])
def list_system_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Lists all user accounts (restricted to Administrator role)."""
    users = crud.get_users(db)
    return [schemas.UserResponse.model_validate(u) for u in users]


@router.post("/users", response_model=schemas.UserResponse, status_code=status.HTTP_201_CREATED)
def create_new_user(
    user_in: schemas.UserCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Creates a new administrative or viewer account (restricted to Administrator role)."""
    existing = crud.get_user_by_username(db, user_in.username)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"User with username '{user_in.username}' already exists."
        )

    if user_in.role.lower() not in ("admin", "viewer"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Role must be either 'admin' or 'viewer'."
        )

    new_user = crud.create_user(db, user_in)
    return schemas.UserResponse.model_validate(new_user)
