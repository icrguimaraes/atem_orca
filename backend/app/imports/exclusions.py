"""Contas desconsideradas por ano (14/12/2026): parâmetro do ciclo `data.excluded_accounts` ({"2026": ["6010401001"]}).

Nas cargas de fatos financeiros (realizado, projeção, orçado de referência) do ano, as linhas dessas contas não entram
e as que já estavam na versão vigente não são carregadas para a nova (somem do ano). A prévia da carga mostra o que sai.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Account, BudgetCycle, CycleParameter

KEY = "data.excluded_accounts"


def excluded_codes(db: Session, year: int) -> list[str]:
    from app.seed_data import CYCLE_PARAMETERS

    cycle = db.scalar(select(BudgetCycle).order_by(BudgetCycle.fiscal_year.desc()))
    value = None
    if cycle is not None:
        value = db.scalar(
            select(CycleParameter.value).where(CycleParameter.cycle_id == cycle.id, CycleParameter.key == KEY)
        )
    if not isinstance(value, dict):
        value = CYCLE_PARAMETERS[KEY][0]
    codes = value.get(str(year)) or []
    return [str(c).strip() for c in codes if str(c).strip()]


def excluded_account_ids(db: Session, year: int) -> set[int]:
    codes = excluded_codes(db, year)
    if not codes:
        return set()
    return set(db.scalars(select(Account.id).where(Account.code.in_(codes))))
