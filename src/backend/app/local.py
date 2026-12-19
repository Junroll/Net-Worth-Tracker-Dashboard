"""Shared policy for the single-owner local API."""

from fastapi import HTTPException

CURRENT_USER_ID = 1


def require(ok, message: str):
    if not ok:
        raise HTTPException(409, message)


def ensure_owner(db):
    from app.models.user import User

    # Initialize only an empty local owner on the first explicit write.
    if not db.get(User, CURRENT_USER_ID):
        db.add(User(id=CURRENT_USER_ID))
        db.flush()
