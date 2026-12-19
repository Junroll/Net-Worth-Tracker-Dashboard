"""Shared policy for the single-owner local API."""

from fastapi import HTTPException

CURRENT_USER_ID = 1


def require(ok, message: str):
    if not ok:
        raise HTTPException(409, message)
