import { Link, useNavigate } from "react-router-dom";
import {
  api,
  type Inventory,
  type ReviewQueueItem,
} from "../api";
import { PlotlyChart, type Figure } from "./PlotlyChart";
import { Alert, Badge, Card, Stat, useLoad } from "./ui";
import { fmtCompact, fmtDateTime, fmtInt, REVIEW_STATUS, fmtMoneyPref } from "../labels";

/* Blocos do Painel que não são gráficos Plotly do overview: validações GMD e, no fim, a base
   importada (quadro de pessoal com o gráfico por CC e premissas). */


/** Base importada no fim do Painel: quadro de pessoal (com o gráfico por CC) e premissas. A manutenção da base
 *  (cadastros, qualidade, importações, versões) fica na página de consulta "Situação da base" (`pages/BaseStatus`). */
export function PainelBase() {
  const inventory = useLoad(() => api<Inventory>("/dashboard/inventory"));
  const inv = inventory.data;
  const people = inv?.figures?.people_by_cost_center as Figure | null | undefined;

  return (
    <>
      {inv && inv.personnel.headcount > 0 && (
        <>
          <h2 className="section-title">Quadro de pessoal (base importada)</h2>
          <div className="stats">
            <Stat label="Colaboradores ativos" value={fmtInt(inv.personnel.headcount)} />
            <Stat label="Folha mensal (salário base)" value={fmtCompact(inv.personnel.monthly_payroll)} hint={fmtMoneyPref(inv.personnel.monthly_payroll)} />
            <Stat label="Custo mensal estimado" value={fmtCompact(inv.personnel.monthly_estimated_cost)} hint="salário × multiplicador do contrato" />
            <Stat label="Custo anual estimado" value={fmtCompact(inv.personnel.annual_estimated_cost)} hint="12 × custo mensal, sem reajuste" />
          </div>
          {people && (
            <Card title="Maiores centros de custo em pessoas">
              <PlotlyChart figure={people} ariaLabel="Maiores centros de custo em pessoas" />
            </Card>
          )}
        </>
      )}

      {inv && inv.macro.rows.length > 0 && (
        <Card title="Premissas macroeconômicas e de negócio (versão vigente)">
          <div className="table-wrap scroll-y">
            <table className="table table-compact">
              <thead>
                <tr>
                  <th>Indicador</th>
                  <th>Fonte</th>
                  {inv.macro.years.map((y) => <th key={y} className="right">{y}</th>)}
                </tr>
              </thead>
              <tbody>
                {inv.macro.rows.map((r, i) => (
                  <tr key={i}>
                    <td className={r.segment ? "indent" : undefined}>{r.segment ?? r.indicator}</td>
                    <td className="muted small wrap">{r.source ?? ""}</td>
                    {inv.macro.years.map((y) => {
                      const v = r.values[String(y)];
                      const n = Number(v);
                      const pct = r.indicator.includes("%") || (!r.segment && ["IPCA", "PIB Brasil", "PIB Norte", "CDI"].includes(r.indicator));
                      return (
                        <td key={y} className="right">
                          {v === undefined ? "—" : pct ? `${(n * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%` : n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

    </>
  );
}



interface QuestionsCount { counts: { to_answer: number; answered_mine: number; open: number } }

/** Perguntas da defesa do orçamento: para o gestor responder e respostas que chegaram para quem perguntou. */
export function QuestionsInbox() {
  const q = useLoad(() => api<QuestionsCount>("/questions"));
  const c = q.data?.counts;
  if (!c || (!c.to_answer && !c.answered_mine)) return null;
  return (
    <Alert tone={c.to_answer ? "warn" : "info"}>
      {c.to_answer > 0 && <>{c.to_answer} pergunta(s) sobre o orçamento aguardando a sua resposta. </>}
      {c.answered_mine > 0 && <>{c.answered_mine} pergunta(s) sua(s) já respondida(s). </>}
      <Link to="/perguntas" className="link">Abrir Perguntas</Link>
    </Alert>
  );
}

export function PackageReviews() {
  const navigate = useNavigate();
  const queue = useLoad(() => api<ReviewQueueItem[]>("/opex/review-queue"));
  const items = queue.data ?? [];
  if (!items.length) return null;
  const pending = items.filter((r) => r.review_status === "PENDING").length;
  return (
    <Card title="Pacotes aguardando sua validação" actions={pending ? <Badge tone="warn">{fmtInt(pending)} pendente(s)</Badge> : undefined}>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Centro de custo</th><th>Pacote</th><th className="right">Valor do pacote</th><th>Enviado em</th><th>Situação</th></tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={`${r.submission_id}-${r.package_id}`} className="clickable" onClick={() => navigate(`/orcamento/${r.cost_center_id}?pacote=${r.package_id}`)}>
                <td>{r.cost_center}</td>
                <td>{r.package}</td>
                <td className="right">{fmtMoneyPref(r.package_total)}</td>
                <td>{fmtDateTime(r.submitted_at)}</td>
                <td><Badge tone={REVIEW_STATUS[r.review_status]?.tone ?? "neutral"}>{REVIEW_STATUS[r.review_status]?.label}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

