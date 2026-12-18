
from uuid import UUID
from functools import lru_cache

import jwt
from jwt import PyJWKClient
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings

_bearer_scheme = HTTPBearer(auto_error=False)


@lru_cache
def get_jwks_client(supabase_url: str) -> PyJWKClient:
    """Create a cached Supabase JWKS client."""
    jwks_url = (
        f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
    )
    return PyJWKClient(jwks_url)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> UUID:
    """Validate Supabase JWT and return authenticated user UUID."""

    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authorization token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not settings.SUPABASE_URL:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Supabase URL is not configured.",
        )

    token = credentials.credentials

    try:
        header = jwt.get_unverified_header(token)
        algorithm = header.get("alg")

        if algorithm == "ES256":
            client = get_jwks_client(settings.SUPABASE_URL)
            signing_key = client.get_signing_key_from_jwt(token).key

            payload = jwt.decode(
                token,
                signing_key,
                algorithms=["ES256"],
                audience="authenticated",
                options={"require": ["exp", "sub", "aud"]},
            )

        elif algorithm == "HS256":
            if not settings.SUPABASE_JWT_SECRET:
                raise ValueError("Legacy JWT secret is not configured.")

            payload = jwt.decode(
                token,
                settings.SUPABASE_JWT_SECRET,
                algorithms=["HS256"],
                audience="authenticated",
                options={"require": ["exp", "sub", "aud"]},
            )

        else:
            raise ValueError("Unsupported JWT signing algorithm.")

        subject = payload.get("sub")
        if not subject:
            raise ValueError("Missing subject claim")

        return UUID(str(subject))

    except (jwt.PyJWTError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
