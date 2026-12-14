"""Compara o arquivo validado com a base vigente antes da confirmação.

Responde à pergunta "o que essa carga vai mudar?": registros novos, alterados, idênticos
e (no modo substituir) os que deixariam de existir. Também identifica cargas sem nenhuma
alteração, que exigem confirmação explícita para não gerar versões redundantes.
"""

from collections import defaultdict
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.imports.base import ParseResult
from app.imports.exclusions import excluded_account_ids, excluded_codes
from app.imports.resolver import final_status
from app.models import (
    Account,
    ActualEntry,
    Branch,
    CostCenter,
    DatasetVersion,
    Employee,
    MacroAssumption,
    ReferenceBudgetEntry,
)

TOLERANCE = Decimal("0.005")
MODES = ("MERGE", "REPLACE")


def financial_scope(dataset_type: str, scenario: str, year: int, company_code: str) -> str:
    if dataset_type == "ACTUAL":
        return f"ACTUAL:{year}:{company_code}"
    if dataset_type == "PROJECTION":
        return f"PROJECTION:{year}:{company_code}"
    return f"{dataset_type}:{scenario}:{year}:{company_code}"


def current_version(db: Session, dataset_type: str, scope: str) -> DatasetVersion | None:
    return db.scalar(
        select(DatasetVersion).where(
            DatasetVersion.dataset_type == dataset_type,
            DatasetVersion.scope_key == scope,
            DatasetVersion.is_current,
        )
    )


def _valid(result: ParseResult):
    return [r for r in result.records if final_status(r) in ("VALID", "WARNING")]


def _file_cells(records) -> dict[tuple, dict[int, Decimal]]:
    """{(None, cc_id, account_id): {mês: valor}} a partir dos registros do arquivo. A filial não entra na chave
    (16/10/2026): a base antiga sem filial e o KSB1 com a planta devem casar — senão o modo Atualizar soma em vez de
    substituir."""
    cells: dict[tuple, dict[int, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    for r in records:
        d = r.data
        key = (
            None,
            d.get("cost_center_id") or f"novo:{d['cost_center']}",
            d.get("account_id") or f"novo:{d['account']}",
        )
        if "values" in d:
            for month, amount in d["values"].items():
                cells[key][int(month)] += Decimal(amount)
        elif d.get("amount") is not None:
            cells[key][int(d["period"])] += Decimal(d["amount"])
    return cells


def _db_cells(db: Session, model, version_id: int) -> dict[tuple, dict[int, Decimal]]:
    cells: dict[tuple, dict[int, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    rows = db.execute(
        select(model.branch_id, model.cost_center_id, model.account_id, model.period, func.sum(model.amount))
        .where(model.dataset_version_id == version_id)
        .group_by(model.branch_id, model.cost_center_id, model.account_id, model.period)
    )
    for _branch_id, cc_id, acc_id, period, amount in rows:
        cells[(None, cc_id, acc_id)][int(period)] += amount
    return cells


def _projection_cells(db: Session, year: int, company: str) -> dict[int, Decimal]:
    """Projeção vigente da empresa no ano, por mês (para mostrar o que o realizado vai substituir)."""
    version = current_version(db, "PROJECTION", f"PROJECTION:{year}:{company}")
    if version is None:
        return {}
    rows = db.execute(
        select(ActualEntry.period, func.sum(ActualEntry.amount))
        .where(ActualEntry.dataset_version_id == version.id)
        .group_by(ActualEntry.period)
    )
    return {int(p): a for p, a in rows if a}


def _same(a: dict[int, Decimal], b: dict[int, Decimal]) -> bool:
    return all(abs(a.get(m, Decimal(0)) - b.get(m, Decimal(0))) <= TOLERANCE for m in set(a) | set(b))


def compare_financial(db: Session, result: ParseResult, options: dict) -> dict:
    mode = options.get("mode", "MERGE")
    scenario = options.get("scenario", "ORC")
    model = ActualEntry if result.dataset_type in ("ACTUAL", "PROJECTION") else ReferenceBudgetEntry
    groups = defaultdict(list)
    for r in _valid(result):
        groups[(r.data["company"], int(r.data["year"]))].append(r)
    scopes = []
    for (company, year), records in sorted(groups.items()):
        scope = financial_scope(result.dataset_type, scenario, year, company)
        version = current_version(db, result.dataset_type, scope)
        file_cells = _file_cells(records)
        db_cells = _db_cells(db, model, version.id) if version else {}
        # contas desconsideradas no ano (parâmetro do ciclo): as do arquivo não entram e as da versão vigente saem
        excluded = excluded_account_ids(db, year)
        ignored = {k: v for k, v in file_cells.items() if k[2] in excluded}
        dropped = {k: v for k, v in db_cells.items() if k[2] in excluded}
        file_cells = {k: v for k, v in file_cells.items() if k not in ignored}
        # meses que o arquivo traz (05/11/2026): no modo Atualizar só eles são substituídos — um KSB1 só de outubro
        # não mexe em janeiro a setembro
        file_months = sorted({m for months in file_cells.values() for m in months})
        new = changed = unchanged = 0
        for key, months in file_cells.items():
            current = {m: v for m, v in db_cells.get(key, {}).items() if mode != "MERGE" or m in file_months}
            if key not in db_cells:
                new += 1
            elif _same(months, current):
                unchanged += 1
            else:
                changed += 1
        absent = [k for k in db_cells if k not in file_cells and k not in dropped]
        current_total = sum((sum(m.values(), Decimal(0)) for m in db_cells.values()), Decimal(0))
        kept_total = sum((sum(db_cells[k].values(), Decimal(0)) for k in absent), Decimal(0))
        # mês a mês: vigente × após a carga
        cur_month: dict[int, Decimal] = defaultdict(Decimal)
        after_month: dict[int, Decimal] = defaultdict(Decimal)
        for key, months in db_cells.items():
            for m, v in months.items():
                cur_month[m] += v
                if key in dropped:
                    continue
                if mode == "MERGE" and not (key in file_cells and m in file_months):
                    after_month[m] += v
        for months in file_cells.values():
            for m, v in months.items():
                after_month[m] += v
        after_total = sum(after_month.values(), Decimal(0))
        by_month = [
            {"month": m, "current": str(cur_month.get(m, Decimal(0))), "after": str(after_month.get(m, Decimal(0)))}
            for m in range(1, 13)
            if cur_month.get(m) or after_month.get(m)
        ]
        # realizado: a projeção dos meses que passam a ter realizado sai na carga
        projection = {"months": [], "total": "0"}
        if result.dataset_type == "ACTUAL":
            kept_months = [m for k, ms in db_cells.items() for m in ms if mode == "MERGE"]
            closed = max(file_months + kept_months, default=0)
            proj = {m: v for m, v in _projection_cells(db, year, company).items() if m <= closed}
            projection = {"months": sorted(proj), "total": str(sum(proj.values(), Decimal(0)))}
        scopes.append(
            {
                "scope": scope,
                "year": year,
                "company": company,
                "current_version": version.version_number if version else None,
                "new": new,
                "changed": changed,
                "unchanged": unchanged,
                "absent": len(absent),
                "absent_action": "KEEP" if mode == "MERGE" else "REMOVE",
                "absent_total": str(kept_total),
                "current_total": str(current_total),
                "after_total": str(after_total),
                "difference": str(after_total - current_total),
                "absent_samples": _describe(db, absent[:10]),
                "months": file_months,
                "by_month": by_month,
                "projection_replaced": projection,
                "excluded": {
                    "accounts": excluded_codes(db, year) if (ignored or dropped) else [],
                    "file_total": str(sum((sum(m.values(), Decimal(0)) for m in ignored.values()), Decimal(0))),
                    "removed_total": str(sum((sum(m.values(), Decimal(0)) for m in dropped.values()), Decimal(0))),
                },
            }
        )
    no_changes = bool(scopes) and all(
        s["new"] == 0 and s["changed"] == 0 and (mode == "MERGE" or s["absent"] == 0) for s in scopes
    )
    return {"kind": "FINANCIAL", "mode": mode, "scopes": scopes, "no_changes": no_changes}


def _describe(db: Session, keys: list[tuple]) -> list[str]:
    out = []
    for branch_id, cc_id, acc_id in keys:
        cc = db.get(CostCenter, cc_id)
        acc = db.get(Account, acc_id)
        branch = db.get(Branch, branch_id) if branch_id else None
        out.append(
            f"CC {cc.code if cc else cc_id} · conta {acc.code if acc else acc_id}"
            + (f" · filial {branch.code}" if branch else "")
        )
    return out


def compare_master(result: ParseResult) -> dict:
    counts: dict[str, dict[str, int]] = defaultdict(lambda: {"CREATE": 0, "UPDATE": 0, "UNCHANGED": 0})
    for r in _valid(result):
        counts[r.record_type][r.data.get("_action", "CREATE")] += 1
    no_changes = bool(counts) and all(c["CREATE"] == 0 and c["UPDATE"] == 0 for c in counts.values())
    return {"kind": "MASTER", "by_type": dict(counts), "no_changes": no_changes}


def compare_employees(db: Session, result: ParseResult) -> dict:
    created = updated = unchanged = 0
    for r in _valid(result):
        if r.record_type != "EMPLOYEE":
            continue
        d = r.data
        emp = db.scalar(
            select(Employee).where(Employee.company_id == d["company_id"], Employee.registration == d["registration"])
        )
        if emp is None:
            created += 1
            d["_action"] = "CREATE"
        elif (
            emp.name == d["name"]
            and emp.base_salary == Decimal(d["salary"])
            and emp.cost_center_id == d.get("cost_center_id")
            and emp.contract_type_code == d["contract"]
        ):
            unchanged += 1
            d["_action"] = "UNCHANGED"
        else:
            updated += 1
            d["_action"] = "UPDATE"
    movements = _personnel_movements(db, result)
    no_changes = (created + updated) == 0 and unchanged > 0 and not any(m["actions"] + m["hires"] for m in movements)
    return {
        "kind": "EMPLOYEES",
        "new": created,
        "changed": updated,
        "unchanged": unchanged,
        "no_changes": no_changes,
        "movements": movements,
    }


def _personnel_movements(db: Session, result: ParseResult) -> list[dict]:
    """Ações e vagas do arquivo por CC e se o orçamento de pessoal do CC aceita a carga."""
    from app.domain.workflow import EDITABLE, STATUS_LABELS
    from app.services import opex as opex_svc

    groups: dict[int, dict] = {}
    for r in result.records:
        if final_status(r) not in ("VALID", "WARNING"):
            continue
        d = r.data
        is_action = r.record_type == "EMPLOYEE" and d.get("action") not in (None, "KEEP")
        if not (is_action or r.record_type == "VACANCY") or not d.get("cost_center_id"):
            continue
        g = groups.setdefault(d["cost_center_id"], {"records": [], "actions": 0, "hires": 0})
        g["records"].append(r)
        g["hires" if r.record_type == "VACANCY" else "actions"] += 1
    if not groups:
        return []
    try:
        ctx = opex_svc.context(db)
    except opex_svc.OpexError:
        return []
    out = []
    for cc_id, g in groups.items():
        cc = db.get(CostCenter, cc_id)
        sub = opex_svc.get_submission(db, ctx, cc_id, create=False, module="PERSONNEL")
        status = sub.status if sub else "DRAFT"
        editable = status in EDITABLE and not ctx.frozen
        if not editable:
            for r in g["records"]:
                r.warn(
                    "BUDGET_LOCKED",
                    f"Pessoal do CC {cc.code} está '{STATUS_LABELS.get(status, status)}': a ação não será aplicada",
                )
        out.append(
            {
                "cost_center": cc.code,
                "name": cc.name,
                "status": status,
                "editable": editable,
                "actions": g["actions"],
                "hires": g["hires"],
            }
        )
    return sorted(out, key=lambda m: m["cost_center"])


def compare_macro(db: Session, result: ParseResult) -> dict:
    version = current_version(db, "MACRO_ASSUMPTIONS", "MACRO_ASSUMPTIONS")
    current = {}
    if version:
        for m in db.scalars(select(MacroAssumption).where(MacroAssumption.dataset_version_id == version.id)):
            current[(m.indicator, m.segment, m.source, m.year)] = m.value
    new = changed = unchanged = 0
    for r in _valid(result):
        d = r.data
        key = (d["indicator"], d.get("segment"), d.get("source"), d["year"])
        if key not in current:
            new += 1
        elif d.get("value") is not None and abs(Decimal(d["value"]) - current[key]) <= Decimal("0.0000001"):
            unchanged += 1
        else:
            changed += 1
    no_changes = version is not None and new == 0 and changed == 0
    return {"kind": "MACRO", "new": new, "changed": changed, "unchanged": unchanged, "no_changes": no_changes}


def _template_master(master: dict) -> None:
    """Template de gestor não altera cadastros existentes: só o que é novo entra."""
    ignored = sum(c.get("UPDATE", 0) for c in master.get("by_type", {}).values())
    for c in master.get("by_type", {}).values():
        c["IGNORED"] = c.pop("UPDATE", 0)
    master["template"] = True
    master["updates_ignored"] = ignored
    master["no_changes"] = all(c.get("CREATE", 0) == 0 for c in master.get("by_type", {}).values())


def _template_actual(actual: dict) -> None:
    """Realizado do template só entra se ainda não houver realizado daquela empresa/ano na base."""
    skipped = [s for s in actual.get("scopes", []) if s.get("current_version")]
    for s in skipped:
        s["skipped"] = True
    actual["template"] = True
    actual["skipped_scopes"] = [s["scope"] for s in skipped]
    if skipped and len(skipped) == len(actual.get("scopes", [])):
        actual["no_changes"] = True


def _full_replace_ok(export: dict, cc_code: str, recs: list, ctx) -> bool:
    """Exportação do sistema: só o CC exportado tem todos os lançamentos substituídos — e só se nenhuma
    linha dele estiver com erro (senão a linha com erro sumiria do orçamento) e a versão for a vigente."""
    if not export or export.get("cost_center") != cc_code:
        return False
    errors = [r for r in recs if final_status(r) == "ERROR"]
    if errors:
        for r in recs:
            r.error(
                "EXPORT_HAS_ERRORS",
                f"Planilha exportada pelo sistema com {len(errors)} linha(s) inválida(s) no CC {cc_code}: corrija-as "
                "antes de reimportar (nenhum lançamento deste CC é substituído enquanto houver erro)",
            )
        return False
    if ctx is not None and export.get("version") and export["version"] not in (ctx.version.file_tag, ctx.version.label):
        for r in recs:
            r.error(
                "EXPORT_OTHER_VERSION",
                f"Planilha exportada da versão {export['version']}; a versão em elaboração é {ctx.version.label}. "
                "Exporte novamente a partir da versão atual",
            )
        return False
    return True


def compare_opex_template(db: Session, result: ParseResult, options: dict) -> dict:
    """Template OPEX: compara cada parte e checa se o orçamento de cada CC ainda aceita alterações."""
    export = result.meta.get("system_export") or {}  # exportação do sistema: substitui tudo no CC exportado
    from app.domain.workflow import EDITABLE, STATUS_LABELS
    from app.models import BudgetLine, Company
    from app.services import opex as opex_svc

    def part(*types):
        return ParseResult(result.dataset_type, result.layout, [r for r in result.records if r.record_type in types])

    master = compare_master(part("BRANCH", "COST_CENTER", "ACCOUNT"))
    _template_master(master)
    facts = part("FACT")
    facts.dataset_type = "ACTUAL"
    actual = compare_financial(db, facts, options) if facts.records else None
    if actual is not None:
        _template_actual(actual)

    budget = []
    lines = [r for r in result.records if r.record_type in ("BUDGET_LINE", "TRAVEL") and r.data.get("cost_center")]
    if lines:
        try:
            ctx = opex_svc.context(db)
        except opex_svc.OpexError as exc:
            for r in lines:
                r.error("NO_CYCLE", str(exc))
            ctx = None
        if ctx is not None:
            for r in lines:  # viagem sem valores no arquivo: estima pelas tarifas do ciclo para a prévia
                if r.record_type == "TRAVEL" and r.data.get("amounts") is None and final_status(r) != "ERROR":
                    try:
                        est = opex_svc._travel_lines(db, ctx, {"travel": r.data["travel"]}, {})
                        r.data["values"] = {r.data["travel"]["departure_month"]: str(sum(x.total_amount for x in est))}
                    except opex_svc.OpexError as exc:
                        r.error("TRAVEL_NOT_CALCULATED", str(exc))
        groups = defaultdict(list)
        for r in lines:
            groups[(r.data["company"], r.data["cost_center"])].append(r)
        companies = {c.code: c.id for c in db.scalars(select(Company))}
        for (company, cc_code), recs in sorted(groups.items()):
            full_replace = _full_replace_ok(export, cc_code, recs, ctx)
            cc = db.scalar(
                select(CostCenter).where(CostCenter.company_id == companies.get(company), CostCenter.code == cc_code)
            )
            sub = (
                opex_svc.get_submission(db, ctx, cc.id, create=False) if (cc is not None and ctx is not None) else None
            )
            status = sub.status if sub else "DRAFT"
            editable = status in EDITABLE and (ctx is None or (ctx.cycle.status != "CLOSED" and not ctx.frozen))
            if not editable:
                for r in recs:
                    r.error(
                        "BUDGET_LOCKED",
                        f"O orçamento do CC {cc_code} está '{STATUS_LABELS.get(status, status)}' "
                        "e não aceita alterações; peça à Controladoria para devolver para ajuste",
                    )
            replaced = []
            if sub is not None:
                replaced = [
                    line
                    for line in db.scalars(select(BudgetLine).where(BudgetLine.submission_id == sub.id))
                    if full_replace or (line.attributes or {}).get("source") == "TEMPLATE"
                ]
                if export.get("cost_center") == cc_code and not full_replace:
                    replaced = []  # exportação barrada (erros/versão): nada do CC é carregado
                if full_replace:
                    replaced = [line for line in replaced if line.line_type != "EVENT"]  # eventos são preservados
            valid = [r for r in recs if final_status(r) in ("VALID", "WARNING")]
            new_total = sum((Decimal(v) for r in valid for v in r.data["values"].values()), Decimal(0))
            budget.append(
                {
                    "cost_center": cc_code,
                    "company": company,
                    "status": status,
                    "editable": editable,
                    "lines": len(valid),
                    "total": str(new_total),
                    "replaces_lines": len(replaced),
                    "replaces_total": str(sum((line.total_amount for line in replaced), Decimal(0))),
                }
            )
    no_changes = (
        (master["no_changes"] or not master["by_type"])
        and (actual is None or actual["no_changes"])
        and not any(b["lines"] for b in budget)
    )
    return {"kind": "TEMPLATE", "master": master, "actual": actual, "budget": budget, "no_changes": no_changes}


def compare_capex_template(db: Session, result: ParseResult, options: dict) -> dict:
    """Template CAPEX: cadastros, catálogo de ativos e, por CC, se o orçamento CAPEX aceita a carga."""
    export = result.meta.get("system_export") or {}  # exportação do sistema: substitui tudo no CC exportado
    from app.domain.workflow import EDITABLE, STATUS_LABELS
    from app.models import AssetItem, CapexProject, Company
    from app.services import opex as opex_svc

    master = compare_master(
        ParseResult(
            result.dataset_type,
            result.layout,
            [r for r in result.records if r.record_type in ("BRANCH", "COST_CENTER", "ACCOUNT")],
        )
    )
    _template_master(master)
    existing_assets = {name.upper() for name in db.scalars(select(AssetItem.name))}
    assets = [r for r in result.records if r.record_type == "ASSET_ITEM"]
    catalog = {
        "new": sum(1 for r in assets if r.data["name"] not in existing_assets),
        "existing": sum(1 for r in assets if r.data["name"] in existing_assets),
    }
    items = [r for r in result.records if r.record_type == "CAPEX_ITEM"]
    budget = []
    if items:
        try:
            ctx = opex_svc.context(db)
        except opex_svc.OpexError as exc:
            for r in items:
                r.error("NO_CYCLE", str(exc))
            ctx = None
        groups = defaultdict(list)
        for r in items:
            groups[(r.data.get("company") or "", r.data.get("cost_center") or "")].append(r)
        companies = {c.code: c.id for c in db.scalars(select(Company))}
        for (company, cc_code), recs in sorted(groups.items()):
            full_replace = _full_replace_ok(export, cc_code, recs, ctx)
            cc = db.scalar(
                select(CostCenter).where(CostCenter.company_id == companies.get(company), CostCenter.code == cc_code)
            )
            sub = (
                opex_svc.get_submission(db, ctx, cc.id, create=False, module="CAPEX")
                if (cc is not None and ctx is not None)
                else None
            )
            status = sub.status if sub else "DRAFT"
            editable = status in EDITABLE and (ctx is None or (ctx.cycle.status != "CLOSED" and not ctx.frozen))
            if not editable:
                for r in recs:
                    r.error(
                        "BUDGET_LOCKED",
                        f"O CAPEX do CC {cc_code} está '{STATUS_LABELS.get(status, status)}' e não aceita "
                        "alterações; peça à Controladoria para devolver para ajuste",
                    )
            replaced = []
            if sub is not None:
                replaced = [
                    p
                    for p in db.scalars(select(CapexProject).where(CapexProject.submission_id == sub.id))
                    if full_replace or (p.attributes or {}).get("source") == "TEMPLATE"
                ]
                if export.get("cost_center") == cc_code and not full_replace:
                    replaced = []  # exportação barrada (erros/versão): nada do CC é carregado
            valid = [r for r in recs if final_status(r) in ("VALID", "WARNING")]
            total = sum(
                (
                    (Decimal(r.data["unit_value"]) * Decimal(r.data["quantity"])).quantize(Decimal("0.01"))
                    for r in valid
                ),
                Decimal(0),
            )
            budget.append(
                {
                    "cost_center": cc_code,
                    "company": company,
                    "status": status,
                    "editable": editable,
                    "lines": len(valid),
                    "total": str(total),
                    "replaces_lines": sum(len(p.items) for p in replaced),
                    "replaces_total": str(sum((i.total_value for p in replaced for i in p.items), Decimal(0))),
                }
            )
    no_changes = (
        (master["no_changes"] or not master["by_type"]) and not catalog["new"] and not any(b["lines"] for b in budget)
    )
    return {
        "kind": "TEMPLATE",
        "module": "CAPEX",
        "master": master,
        "actual": None,
        "catalog": catalog,
        "budget": budget,
        "no_changes": no_changes,
    }


def compare(db: Session, result: ParseResult, options: dict) -> dict:
    if result.dataset_type == "OPEX_TEMPLATE":
        return compare_opex_template(db, result, options)
    if result.dataset_type == "CAPEX_TEMPLATE":
        return compare_capex_template(db, result, options)
    if result.dataset_type in ("ACTUAL", "REFERENCE_BUDGET", "PROJECTION"):
        return compare_financial(db, result, options)
    if result.dataset_type in ("MASTER_DATA", "COST_CENTERS", "ACCOUNTS"):
        return compare_master(result)
    if result.dataset_type == "EMPLOYEES":
        return compare_employees(db, result)
    if result.dataset_type == "MACRO_ASSUMPTIONS":
        return compare_macro(db, result)
    return {"kind": "NONE", "no_changes": False}
