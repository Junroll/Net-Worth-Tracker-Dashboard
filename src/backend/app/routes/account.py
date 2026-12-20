from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.local import CURRENT_USER_ID, ensure_owner
from app.services import tasks

from ..database import get_db
from ..models.account import Account, inferred_type
from ..models.ledger import LedgerItem
from ..schemas.account import AccountCreate, AccountResponse, AccountUpdate

router = APIRouter()


@router.get("/", response_model=List[AccountResponse])
def get_accounts(db: Session = Depends(get_db)):
    return db.query(Account).filter(Account.user_id == CURRENT_USER_ID).all()


@router.post("/", response_model=AccountResponse, status_code=status.HTTP_201_CREATED)
def create_account(account: AccountCreate, db: Session = Depends(get_db)):
    ensure_owner(db)
    # Check for existing account with same name
    existing = (
        db.query(Account)
        .filter(Account.user_id == CURRENT_USER_ID, Account.name.ilike(account.name))
        .first()
    )

    if existing:
        return existing

    db_account = Account(
        name=account.name,
        user_id=CURRENT_USER_ID,
        account_type=inferred_type(account.name, True, None),
    )
    db.add(db_account)
    db.commit()
    db.refresh(db_account)
    return db_account


@router.put("/{account_id}", response_model=AccountResponse)
def update_account(account_id: int, account: AccountUpdate, db: Session = Depends(get_db)):
    db_account = (
        db.query(Account)
        .filter(Account.id == account_id, Account.user_id == CURRENT_USER_ID)
        .first()
    )

    if not db_account:
        raise HTTPException(status_code=404, detail="Account not found")

    if account.name is not None:
        db_account.name = account.name
        if not db_account.portfolio:
            db.query(LedgerItem).filter_by(account_id=account_id).update({"name": account.name})

    db.commit()
    db.refresh(db_account)
    return db_account


@router.delete("/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(account_id: int, db: Session = Depends(get_db)):
    db_account = (
        db.query(Account)
        .filter(Account.id == account_id, Account.user_id == CURRENT_USER_ID)
        .first()
    )

    if not db_account:
        raise HTTPException(status_code=404, detail="Account not found")

    items = db.query(LedgerItem).filter_by(user_id=CURRENT_USER_ID, account_id=account_id)
    if not db_account.portfolio and items.first():
        raise HTTPException(409, "Delete this balance through the dashboard.")
    tasks.guard_removal(db, f"a{account_id}")
    for item in items:
        item.account = Account(
            user_id=CURRENT_USER_ID,
            name=item.name,
            portfolio=False,
            account_type=inferred_type(item.name, False, item.category, item.is_liability),
        )
    db.delete(db_account)
    db.commit()
    return None
