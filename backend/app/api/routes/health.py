from uuid import UUID
from fastapi import APIRouter, Depends

from app.core.security import get_current_user

router = APIRouter()


@router.get("/health", summary="Health check")
def health_check() -> dict[str, str]:
    """Return service health status."""
    return {"status": "ok"}


@router.get("/me", summary="Current authenticated user")
def read_current_user(user_id: UUID = Depends(get_current_user)) -> dict[str, str]:
    """Verify JWT authentication and return the authenticated user UUID."""
    return {"user_id": str(user_id)}
