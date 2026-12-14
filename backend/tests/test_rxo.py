"""Apresentação RxO (14/12/2026): realizado × orçado no período fechado, variação = orçado − realizado."""

from tests.test_painel_execution import _projection, _with_budget


def _rxo(client, admin, query="year=2026"):
    resp = client.get(f"/api/v1/dashboard/rxo?{query}", headers=admin)
    assert resp.status_code == 200, resp.text[:300]
    return resp.json()


def test_rxo_kpis_months_packages_and_ranking(client, admin, run_worker):
    _with_budget(client, admin, run_worker)  # realizado até AGO: Hospedagem 350, Telefonia 80; orçado 40 e 20/mês
    d = _rxo(client, admin)
    assert (d["year"], d["closed"], d["closed_label"]) == (2026, 8, "Ago")
    k = d["kpis"]
    # orçado até AGO 480 − realizado 430 = +50 (economia); % sobre o orçado
    assert (k["actual"], k["budget"], k["var"], k["var_pct"]) == ("430.00", "480.00", "50.00", "0.1042")
    assert k["budget_year"] == "720.00" and k["executed_pct"] == "0.5972"

    months = d["monthly"]
    assert len(months) == 12 and [m["closed"] for m in months].count(True) == 8
    assert months[8]["actual"] is None and months[8]["budget"] == "60.00"  # set: só orçado
    assert months[7]["acc_actual"] == "430.00" and months[7]["acc_budget"] == "480.00"
    assert months[-1]["acc_budget"] == "720.00"

    # ranking por conta: Hospedagem estourou (320 − 350 = −30); Telefonia economizou (160 − 80 = +80)
    r = d["ranking"]
    assert [(x["code"], x["var"]) for x in r["overruns"]] == [("6010301001", "-30.00")]
    assert [(x["code"], x["var"]) for x in r["savings"]] == [("6010301002", "80.00")]
    assert r["overruns"][0]["cum_share"] == "1.0000"

    pkg_total = sum(float(p["actual"]) for p in d["packages"])
    assert pkg_total == 430.0
    assert sum(len(p["accounts"]) for p in d["packages"]) == 2

    # a projeção do gestor não entra no realizado da apresentação
    _projection(client, admin, run_worker, [9, 10, 11, 12], "PROJETADO.xlsx")
    again = _rxo(client, admin)
    assert again["kpis"]["actual"] == "430.00" and again["monthly"][8]["actual"] is None

    # filtro de meses
    jan_fev = _rxo(client, admin, "year=2026&months=1,2")
    assert [m["month"] for m in jan_fev["monthly"]] == [1, 2]
    assert jan_fev["kpis"]["budget"] == "120.00"


def test_rxo_ledger_lists_entries_with_search(client, admin, run_worker):
    _with_budget(client, admin, run_worker)
    resp = client.get("/api/v1/dashboard/rxo/ledger?year=2026", headers=admin)
    assert resp.status_code == 200, resp.text[:300]
    items = resp.json()["items"]
    assert items and all(i["month"] <= 8 for i in items)
    amounts = [float(i["amount"]) for i in items]
    assert amounts == sorted(amounts, reverse=True)
    tel = client.get("/api/v1/dashboard/rxo/ledger?year=2026&q=6010301002", headers=admin).json()["items"]
    assert tel and all(i["account"].startswith("6010301002") for i in tel)
