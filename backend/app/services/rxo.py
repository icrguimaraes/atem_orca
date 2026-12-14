"""Apresentação RxO (14/12/2026): realizado × orçado no formato de deck, modelo do Power BI "Despesas RxO".

Os números saem do mesmo caminho do Painel (`painel_facts.Facts`): realizado contábil (sem as linhas da projeção do
gestor) até o último mês fechado, orçado do mesmo período e realizado do ano anterior no mesmo período (RxR).
Convenção da variação: **orçado − realizado** (positivo = economia; negativo = realizado acima do orçado).
"""

from collections import defaultdict
from decimal import Decimal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import Account, ActualEntry, Area, BudgetPackage, Company, CostCenter, ReferenceBudgetEntry, User
from app.services import consolidation as cons
from app.services.painel_facts import Facts, _actual_only, _closed_by_company, _money, _period, _share

ZERO = Decimal("0")
MONTH_ABBR = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
MODULE_LABELS = {"OPEX": "OPEX", "PERSONNEL": "Pessoal", "CAPEX": "CAPEX"}
RANKING_LIMIT = 10


def _var(budget: Decimal, actual: Decimal) -> tuple[str, str | None]:
    """Variação orçado − realizado em R$ e em % do orçado."""
    diff = budget - actual
    pct = str((diff / abs(budget)).quantize(Decimal("0.0001"))) if budget else None
    return _money(diff), pct


def _row(name: str, actual: Decimal, budget: Decimal, total_a: Decimal, total_b: Decimal, **extra) -> dict:
    var, var_pct = _var(budget, actual)
    return {
        "name": name,
        "actual": _money(actual),
        "budget": _money(budget),
        "share_actual": _share(actual, total_a),
        "share_budget": _share(budget, total_b),
        "var": var,
        "var_pct": var_pct,
        **extra,
    }


def _module_of(nature: str | None) -> str | None:
    return cons.module_of_nature(nature) if nature else None


def build(
    db: Session,
    user: User,
    *,
    year: int | None,
    months: str | None,
    modules: str | None,
    company_id: str | None,
    cost_center_id: str | None,
    department_id: str | None,
    package_id: int | None,
) -> dict:
    P = _period(db, str(year) if year else None, months, modules, False, True, year)
    actual_years = P.actual_years
    y = max(P.years)
    if y not in actual_years and actual_years:
        y = max(actual_years)
        P = _period(db, str(y), months, modules, False, True, y)
    # último mês contábil (KSB1); a projeção do gestor não fecha mês na RxO
    closed = max(_closed_by_company(db, "ACTUAL", y).values(), default=0) or None
    f = Facts(db, user, company_id, cost_center_id, package_id, P, department_id=department_id)
    prev_year = y - 1 if (y - 1) in actual_years else None

    def actual(years: list[int], *keys: str) -> dict[tuple, Decimal]:
        return _actual_only(f, years, keys, closed) if closed else {}

    def budget(*keys: str, cap: int | None = None) -> dict[tuple, Decimal]:
        out: dict[tuple, Decimal] = defaultdict(lambda: ZERO)
        for *key, amount in f.sums(ReferenceBudgetEntry, [y], *keys, max_period=cap):
            out[tuple(key)] += amount or ZERO
        return out

    # ---- por mês: orçado do ano inteiro (mostra o que ainda vem), realizado e ano anterior até o mês fechado
    act_m = actual([y], "period")
    bud_m = budget("period")
    prev_m = actual([prev_year], "period") if prev_year else {}
    monthly, acc_a, acc_b, acc_p = [], ZERO, ZERO, ZERO
    for m in range(1, 13):
        if P.months and m not in P.months:
            continue
        a, b, p = act_m.get((m,), ZERO), bud_m.get((m,), ZERO), prev_m.get((m,), ZERO)
        is_closed = bool(closed) and m <= closed
        acc_b += b
        if is_closed:
            acc_a += a
            acc_p += p
        var, var_pct = _var(b, a) if is_closed else (None, None)
        monthly.append(
            {
                "month": m,
                "label": MONTH_ABBR[m - 1],
                "closed": is_closed,
                "actual": _money(a) if is_closed else None,
                "budget": _money(b),
                "prev": _money(p) if (is_closed and prev_year) else None,
                "var": var,
                "var_pct": var_pct,
                "acc_actual": _money(acc_a) if is_closed else None,
                "acc_budget": _money(acc_b),
                "acc_prev": _money(acc_p) if (is_closed and prev_year) else None,
            }
        )

    # ---- por conta (base de pacotes, tipos e ranking), no período fechado
    act_acc = actual([y], "account_id")
    bud_acc = budget("account_id", cap=closed)
    prev_acc = actual([prev_year], "account_id") if prev_year else {}
    ids = {k[0] for k in set(act_acc) | set(bud_acc) | set(prev_acc) if k[0] is not None}
    accounts = {a.id: a for a in db.scalars(select(Account).where(Account.id.in_(ids or {-1})))}
    packages = {p.id: p.name for p in db.scalars(select(BudgetPackage))}
    total_a = sum(act_acc.values(), ZERO)
    total_b = sum(bud_acc.values(), ZERO)
    total_p = sum(prev_acc.values(), ZERO)
    budget_year = sum(budget("account_id").values(), ZERO)

    by_pkg: dict[int | None, dict] = {}
    by_mod: dict[str, dict] = {}
    acc_rows = []
    for k in set(act_acc) | set(bud_acc) | set(prev_acc):
        aid = k[0]
        a, b, p = act_acc.get(k, ZERO), bud_acc.get(k, ZERO), prev_acc.get(k, ZERO)
        if a == 0 and b == 0 and p == 0:
            continue
        acc = accounts.get(aid)
        pkg_id = acc.package_id if acc else None
        name = acc.name if acc else "Conta não cadastrada"
        code = acc.code if acc else None
        g = by_pkg.setdefault(pkg_id, {"actual": ZERO, "budget": ZERO, "prev": ZERO, "accounts": []})
        g["actual"] += a
        g["budget"] += b
        g["prev"] += p
        g["accounts"].append((aid, code, name, a, b, p))
        mod = _module_of(acc.nature if acc else None) or "OPEX"
        mg = by_mod.setdefault(mod, {"actual": ZERO, "budget": ZERO})
        mg["actual"] += a
        mg["budget"] += b
        pkg_name = packages.get(pkg_id)
        acc_rows.append({"id": aid, "code": code, "name": name, "package": pkg_name, "a": a, "b": b, "p": p})

    def pkg_rows(prev: bool) -> list[dict]:
        out = []
        for pid, g in by_pkg.items():
            base, tb = (g["prev"], total_p) if prev else (g["budget"], total_b)
            row = _row(packages.get(pid, "Sem pacote"), g["actual"], base, total_a, tb, id=pid)
            row["accounts"] = [
                _row(n, a, (p if prev else b), g["actual"], base, id=aid, code=code)
                for aid, code, n, a, b, p in sorted(g["accounts"], key=lambda x: -(x[3] if x[3] else x[4]))
                if a or (p if prev else b)
            ]
            if g["actual"] or base:
                out.append(row)
        return sorted(out, key=lambda r: -Decimal(r["actual"]))

    # ---- ranking das variações por conta (O − R): estouros (negativos) e economias, com Pareto
    def ranking(base_key: str) -> dict:
        diffs = [(r, r[base_key] - r["a"]) for r in acc_rows if r[base_key] - r["a"] != 0]
        over = sorted((x for x in diffs if x[1] < 0), key=lambda x: x[1])
        save = sorted((x for x in diffs if x[1] > 0), key=lambda x: -x[1])

        def items(xs: list, total: Decimal) -> list[dict]:
            out, cum = [], ZERO
            for r, d in xs[:RANKING_LIMIT]:
                cum += d
                out.append(
                    {
                        "id": r["id"],
                        "code": r["code"],
                        "name": r["name"],
                        "package": r["package"],
                        "actual": _money(r["a"]),
                        "budget": _money(r[base_key]),
                        "var": _money(d),
                        "share": _share(d, total),
                        "cum_share": _share(cum, total),
                    }
                )
            return out

        t_over = sum((d for _, d in over), ZERO)
        t_save = sum((d for _, d in save), ZERO)
        return {
            "overruns": items(over, t_over),
            "savings": items(save, t_save),
            "overruns_total": _money(t_over),
            "savings_total": _money(t_save),
            "overruns_count": len(over),
            "savings_count": len(save),
        }

    # ---- por setor do CC (Contabilidade, Fiscal…)
    act_ar = actual([y], "area_id")
    bud_ar = budget("area_id", cap=closed)
    prev_ar = actual([prev_year], "area_id") if prev_year else {}
    area_names = {a.id: a.name for a in db.scalars(select(Area))}
    areas = []
    for k in set(act_ar) | set(bud_ar) | set(prev_ar):
        a, b, p = act_ar.get(k, ZERO), bud_ar.get(k, ZERO), prev_ar.get(k, ZERO)
        if a or b or p:
            var, var_pct = _var(b, a)
            areas.append(
                {
                    "id": k[0],
                    "name": area_names.get(k[0], "Sem setor"),
                    "actual": _money(a),
                    "budget": _money(b),
                    "prev": _money(p) if prev_year else None,
                    "var": var,
                    "var_pct": var_pct,
                }
            )
    areas.sort(key=lambda r: -max(Decimal(r["actual"]), Decimal(r["budget"])))

    var, var_pct = _var(total_b, total_a)
    rxr_var, rxr_pct = _var(total_p, total_a) if prev_year else (None, None)
    companies = {str(c.id): c.short_name or c.name for c in db.scalars(select(Company))}
    chosen = [companies[c] for c in (company_id or "").split(",") if c in companies]
    return {
        "year": y,
        "years_available": actual_years,
        "prev_year": prev_year,
        "closed": closed,
        "closed_label": MONTH_ABBR[closed - 1] if closed else None,
        "months": sorted(P.months or []),
        "companies_label": " + ".join(chosen) if chosen else "Todas as empresas",
        "modules": sorted(P.modules or []),
        "kpis": {
            "actual": _money(total_a),
            "budget": _money(total_b),
            "var": var,
            "var_pct": var_pct,
            "budget_year": _money(budget_year),
            "executed_pct": _share(total_a, budget_year),
            "prev": _money(total_p) if prev_year else None,
            "rxr_var": rxr_var,
            "rxr_pct": rxr_pct,
        },
        "monthly": monthly,
        "packages": pkg_rows(prev=False),
        "packages_rxr": pkg_rows(prev=True) if prev_year else [],
        "by_module": [
            {
                "module": k,
                "label": MODULE_LABELS.get(k, k),
                "actual": _money(v["actual"]),
                "budget": _money(v["budget"]),
            }
            for k, v in sorted(by_mod.items(), key=lambda kv: -kv[1]["budget"])
        ],
        "areas": areas,
        "ranking": ranking("b"),
        "ranking_rxr": ranking("p") if prev_year else None,
    }


def ledger(
    db: Session,
    user: User,
    *,
    year: int,
    months: str | None,
    modules: str | None,
    company_id: str | None,
    cost_center_id: str | None,
    department_id: str | None,
    package_id: int | None,
    q: str | None,
    limit: int,
) -> dict:
    """Razão do recorte: lançamentos do realizado contábil (KSB1), maiores primeiro, com busca por conta/histórico."""
    P = _period(db, str(year), months, modules, False, True, year)
    f = Facts(db, user, company_id, cost_center_id, package_id, P, department_id=department_id)
    stmt = (
        select(ActualEntry, Account, CostCenter)
        .join(Account, Account.id == ActualEntry.account_id)
        .join(CostCenter, CostCenter.id == ActualEntry.cost_center_id)
        .where(ActualEntry.fiscal_year == year, ActualEntry.projected.is_(False))
    )
    closed = max(_closed_by_company(db, "ACTUAL", year).values(), default=0)
    if closed:
        stmt = stmt.where(ActualEntry.period <= closed)
    stmt = f._filtered(ActualEntry, stmt)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Account.code.ilike(like),
                Account.name.ilike(like),
                ActualEntry.text.ilike(like),
                ActualEntry.vendor_name.ilike(like),
                ActualEntry.document_number.ilike(like),
                CostCenter.name.ilike(like),
            )
        )
    rows = db.execute(stmt.order_by(ActualEntry.amount.desc(), ActualEntry.id).limit(limit)).all()
    return {
        "year": year,
        "items": [
            {
                "id": e.id,
                "date": e.posting_date.isoformat() if e.posting_date else None,
                "month": e.period,
                "document": e.document_number,
                "account": f"{a.code} {a.name}",
                "cost_center": f"{c.code} {c.name}",
                "vendor": e.vendor_name,
                "text": e.text,
                "amount": _money(e.amount),
            }
            for e, a, c in rows
        ],
    }
