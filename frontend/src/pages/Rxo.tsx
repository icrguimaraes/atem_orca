import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, type Company } from "../api";
import { fmtCompact, fmtMoney } from "../labels";
import { usePersistentState } from "../persist";
import { Empty, Loading, PageHeader, useLoad } from "../components/ui";
import { BarrasH, COR, Colunas, Empilhado100, Linhas, ParesH, VariacaoMensal, mil, type Serie } from "../components/rxo/charts";
import "../styles/rxo.css";

/* Apresentação RxO (14/12/2026): deck 16:9 no estilo da apresentação da Prévia de Resultados, com o conteúdo do
   Power BI "Despesas RxO" (Cigás): visão geral, pacotes, variações, ranking, setores, RxR e razão.
   Variação = orçado − realizado (ou ano anterior − realizado): verde quando cobre, vermelho quando o realizado passa. */

interface Linha { id: number | null; name: string; code?: string | null; actual: string; budget: string; share_actual: string | null; share_budget: string | null; var: string; var_pct: string | null }
interface Pacote extends Linha { accounts: Linha[] }
interface Mes { month: number; label: string; closed: boolean; actual: string | null; budget: string; prev: string | null; var: string | null; var_pct: string | null; acc_actual: string | null; acc_budget: string; acc_prev: string | null }
interface ItemRanking { id: number | null; code: string | null; name: string; package: string | null; actual: string; budget: string; var: string; share: string | null; cum_share: string | null }
interface Ranking { overruns: ItemRanking[]; savings: ItemRanking[]; overruns_total: string; savings_total: string; overruns_count: number; savings_count: number }
interface Setor { id: number | null; name: string; actual: string; budget: string; prev: string | null; var: string; var_pct: string | null }
interface Rxo {
  year: number; years_available: number[]; prev_year: number | null; closed: number | null; closed_label: string | null; months: number[];
  companies_label: string; modules: string[];
  kpis: { actual: string; budget: string; var: string; var_pct: string | null; budget_year: string; executed_pct: string | null; prev: string | null; rxr_var: string | null; rxr_pct: string | null };
  monthly: Mes[]; packages: Pacote[]; packages_rxr: Pacote[]; by_module: { module: string; label: string; actual: string; budget: string }[];
  areas: Setor[]; ranking: Ranking; ranking_rxr: Ranking | null;
}
interface Lancamento { id: number; date: string | null; month: number; document: string | null; account: string; cost_center: string; vendor: string | null; text: string | null; amount: string }

const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const TIPOS: [string, string][] = [["", "Todos os tipos"], ["OPEX", "OPEX"], ["PERSONNEL", "Pessoal"], ["CAPEX", "CAPEX"]];
const PAGINAS = ["Capa", "Custeio RxO", "Pacotes e contas", "Variações", "Ranking", "Setores", "Custeio RxR", "Razão"];
const W = 1280;
const H = 720;

const n = (v: string | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const tom = (v: string | null | undefined) => (v === null || v === undefined ? "" : Number(v) < 0 ? "bad" : "good");
const sinal = (v: string | null | undefined) => (v === null || v === undefined ? "—" : `${Number(v) > 0 ? "+" : Number(v) < 0 ? "−" : ""}${mil(Math.abs(Number(v)))}`);
const pct = (v: string | null | undefined) =>
  v === null || v === undefined ? "—" : `${Number(v) > 0 ? "+" : Number(v) < 0 ? "−" : ""}${Math.abs(Number(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const av = (v: string | null | undefined) => (v === null || v === undefined ? "—" : `${(Number(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
const compacto = (v: string | number) => fmtCompact(Math.abs(Number(v)));

// ------------------------------------------------------------------------------------------------ palco

function Palco({ cheio, children }: { cheio: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState({ s: 1, x: 0, y: 0, h: H });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => {
      const w = el.clientWidth;
      if (!cheio) return setM({ s: w / W, x: 0, y: 0, h: (H * w) / W });
      const hh = el.clientHeight;
      const s = Math.min(w / W, hh / H);
      setM({ s, x: (w - W * s) / 2, y: (hh - H * s) / 2, h: hh });
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cheio]);
  return (
    <div ref={ref} className="rx-palco" style={cheio ? undefined : { height: m.h }}>
      <div className="rx-palco-slide" style={{ transform: `translate(${m.x}px, ${m.y}px) scale(${m.s})` }}>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ moldura e blocos

function Slide({ d, eyebrow, titulo, apoio, numero, children }: { d: Rxo; eyebrow: string; titulo: string; apoio?: string; numero: number; children: ReactNode }) {
  return (
    <div className="rx">
      <header className="rx-cab">
        <div>
          <div className="rx-eyebrow">
            <i className="pt" />
            <b>Despesas RxO</b> · {eyebrow}
          </div>
          <h2 className="rx-titulo" title={titulo}>{titulo}</h2>
          {apoio && <p className="rx-apoio" title={apoio}>{apoio}</p>}
        </div>
        <div>
          <img className="rx-logo" src="/brand/logo-atem.png" alt="Grupo ATEM" style={{ marginLeft: "auto" }} />
          <div className="rx-selos">
            <span className="rx-selo">{periodo(d)}</span>
            <span className="rx-selo">{d.companies_label}</span>
          </div>
        </div>
      </header>
      <main className="rx-corpo">{children}</main>
      <footer className="rx-rod">
        <span className="num">{numero}</span>
        <span className="fonte">Valores em R$ mil · variação = orçado − realizado · Fonte: sistema de orçamento (KSB1 do SAP e orçado vigente)</span>
        <span className="conf">Controladoria · Confidencial</span>
      </footer>
    </div>
  );
}

function periodo(d: Rxo): string {
  if (!d.closed) return `${d.year} · sem realizado`;
  if (d.months.length) return `${d.months.map((m) => MESES[m - 1]).join(", ")}/${d.year}`;
  return `Jan–${d.closed_label}/${d.year}`;
}

function Painel({ titulo, nota, style, children }: { titulo: ReactNode; nota?: ReactNode; style?: React.CSSProperties; children: ReactNode }) {
  return (
    <section className="rx-painel" style={style}>
      <div className="rx-painel-t">
        <span>{titulo}</span>
        {nota && <small>{nota}</small>}
      </div>
      <div className="rx-painel-c">{children}</div>
    </section>
  );
}

function Legenda({ series }: { series: { nome: string; cor: string }[] }) {
  return (
    <span className="rx-legenda">
      {series.map((s) => (
        <span key={s.nome}>
          <i style={{ background: s.cor }} />
          {s.nome}
        </span>
      ))}
    </span>
  );
}

function Cartoes({ d, rxr = false }: { d: Rxo; rxr?: boolean }) {
  const k = d.kpis;
  const base = rxr ? k.prev : k.budget;
  const v = rxr ? k.rxr_var : k.var;
  const vp = rxr ? k.rxr_pct : k.var_pct;
  const nomeBase = rxr ? `Realizado ${d.prev_year ?? ""}` : "Orçado";
  return (
    <div className="rx-cards">
      <div className="rx-card">
        <div className="r">Período</div>
        <div className="v" style={{ fontSize: 17 }}>{periodo(d)}</div>
        <div className="s">{d.modules.length ? d.modules.map((m) => TIPOS.find((t) => t[0] === m)?.[1] ?? m).join(" + ") : "Todos os tipos"}</div>
      </div>
      <div className="rx-card real" title={fmtMoney(k.actual)}>
        <div className="r">Realizado</div>
        <div className="v">{compacto(k.actual)}</div>
        {!rxr && <div className="s">{av(k.executed_pct)} do orçado do ano</div>}
      </div>
      <div className={`rx-card ${rxr ? "ant" : "orc"}`} title={base ? fmtMoney(base) : ""}>
        <div className="r">{nomeBase}</div>
        <div className="v">{base ? compacto(base) : "—"}</div>
        {!rxr && <div className="s">Ano: {compacto(k.budget_year)}</div>}
      </div>
      <div className="rx-card" title={v ? fmtMoney(v) : ""}>
        <div className="r">Variação ({rxr ? "A − R" : "O − R"})</div>
        <div className={`v ${tom(v)}`}>{v === null ? "—" : `${n(v) < 0 ? "−" : n(v) > 0 ? "+" : ""}${compacto(v)}`}</div>
        <div className="s">{v === null ? "" : n(v) < 0 ? `realizado acima do ${rxr ? "ano anterior" : "orçado"}` : `realizado abaixo do ${rxr ? "ano anterior" : "orçado"}`}</div>
      </div>
      <div className="rx-card">
        <div className="r">Variação %</div>
        <div className={`v ${tom(vp)}`}>
          {vp !== null && <span className={`rx-dot ${tom(vp)}`} />}
          {pct(vp)}
        </div>
        <div className="s">sobre o {rxr ? "ano anterior" : "orçado"}</div>
      </div>
    </div>
  );
}

function TabelaPacotes({ pacotes, rotuloBase, abertos, alternar }: { pacotes: Pacote[]; rotuloBase: string; abertos: Set<string>; alternar: (k: string) => void }) {
  const ta = pacotes.reduce((a, p) => a + n(p.actual), 0);
  const tb = pacotes.reduce((a, p) => a + n(p.budget), 0);
  const tv = tb - ta;
  return (
    <div className="rx-tab-wrap">
      <table className="rx-tab">
        <thead>
          <tr>
            <th>Pacote / conta</th>
            <th>Realizado</th>
            <th>AV%</th>
            <th>{rotuloBase}</th>
            <th>AV%</th>
            <th>Variação</th>
            <th>AH%</th>
          </tr>
        </thead>
        <tbody>
          {pacotes.flatMap((p) => {
            const k = `${p.id ?? "sem"}`;
            const aberto = abertos.has(k);
            const linha = (
              <tr key={k} className="grupo">
                <td onClick={() => alternar(k)} title={aberto ? "Recolher" : "Ver as contas"}>
                  <span className="seta">{aberto ? "−" : "+"}</span>
                  {p.name}
                </td>
                <td>{mil(n(p.actual))}</td>
                <td className="mute">{av(p.share_actual)}</td>
                <td>{mil(n(p.budget))}</td>
                <td className="mute">{av(p.share_budget)}</td>
                <td className={tom(p.var)}>{sinal(p.var)}</td>
                <td className={tom(p.var_pct)}>
                  {p.var_pct !== null && <span className={`rx-dot ${tom(p.var_pct)}`} />}
                  {pct(p.var_pct)}
                </td>
              </tr>
            );
            if (!aberto) return [linha];
            return [
              linha,
              ...p.accounts.map((c) => (
                <tr key={`${k}-${c.id}`} className="sub">
                  <td title={`${c.code ?? ""} ${c.name}`}>
                    {c.code && <span className="mute">{c.code} </span>}
                    {c.name}
                  </td>
                  <td>{mil(n(c.actual))}</td>
                  <td className="mute">{av(c.share_actual)}</td>
                  <td>{mil(n(c.budget))}</td>
                  <td className="mute">{av(c.share_budget)}</td>
                  <td className={tom(c.var)}>{sinal(c.var)}</td>
                  <td className={tom(c.var_pct)}>{pct(c.var_pct)}</td>
                </tr>
              )),
            ];
          })}
          <tr className="tot">
            <td>Total</td>
            <td>{mil(ta)}</td>
            <td className="mute">100%</td>
            <td>{mil(tb)}</td>
            <td className="mute">100%</td>
            <td className={tv < 0 ? "bad" : "good"}>{sinal(String(tv))}</td>
            <td className={tv < 0 ? "bad" : "good"}>{tb ? pct(String(tv / tb)) : "—"}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ páginas

function Capa({ d, iniciar }: { d: Rxo; iniciar: () => void }) {
  return (
    <div className="rx">
      <div className="rx-capa">
        <div className="moldura" />
        <h1>
          <i className="pt" />
          ORÇAMENTO | <b>DESPESAS RxO</b>
        </h1>
        <div className="periodo">
          Realizado × orçado · {periodo(d)} · {d.companies_label}
        </div>
        <p>
          Painel lido direto do <b>sistema de orçamento</b>: realizado contábil do <b>KSB1 do SAP</b> até o último mês fechado e o
          <b> orçado vigente</b> do ano, por pacote, conta, setor e lançamento. Variação sempre como <b>orçado − realizado</b>.
        </p>
        <button type="button" onClick={iniciar}>
          INICIAR →
        </button>
        <img src="/brand/logo-atem-claro.png" alt="Grupo ATEM" />
      </div>
    </div>
  );
}

function manchete(d: Rxo): [string, string] {
  const k = d.kpis;
  if (!d.closed) return [`Sem realizado carregado em ${d.year}`, "Carregue o KSB1 para comparar com o orçado."];
  const v = n(k.var);
  const t = v < 0 ? `Realizado ${compacto(k.var)} acima do orçado no período (${pct(k.var_pct)})` : `Realizado ${compacto(k.var)} abaixo do orçado no período (${pct(k.var_pct)})`;
  return [t, `Executado ${av(k.executed_pct)} do orçado de ${d.year}; ${d.ranking.overruns_count} contas acima do orçado, ${d.ranking.savings_count} abaixo.`];
}

function PaginaRxo({ d, numero, abertos, alternar }: { d: Rxo; numero: number; abertos: Set<string>; alternar: (k: string) => void }) {
  const [t, a] = manchete(d);
  const cats = d.monthly.map((m) => m.label);
  const series: Serie[] = [
    { nome: "Realizado", cor: COR.real, tinta: COR.realInk, valores: d.monthly.map((m) => (m.actual === null ? null : n(m.actual))) },
    { nome: "Orçado", cor: COR.orc, tinta: COR.orcInk, valores: d.monthly.map((m) => n(m.budget)) },
  ];
  const acc: Serie[] = [
    { nome: "Realizado", cor: COR.real, tinta: COR.realInk, valores: d.monthly.map((m) => (m.acc_actual === null ? null : n(m.acc_actual))) },
    { nome: "Orçado", cor: COR.orc, tinta: COR.orcInk, valores: d.monthly.map((m) => n(m.acc_budget)) },
  ];
  return (
    <Slide d={d} eyebrow="Visão geral" titulo={t} apoio={a} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 210px", gap: 14, height: "100%" }}>
        <div style={{ display: "grid", gridTemplateRows: "236px 1fr", gap: 12, minHeight: 0 }}>
          <Painel titulo="Comparativo mensal" nota={<Legenda series={series} />}>
            <Colunas cats={cats} series={series} largura={940} altura={186} />
          </Painel>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 380px", gap: 12, minHeight: 0 }}>
            <Painel titulo="Pacotes" nota="clique no pacote para ver as contas">
              <TabelaPacotes pacotes={d.packages} rotuloBase="Orçado" abertos={abertos} alternar={alternar} />
            </Painel>
            <Painel titulo="Total acumulado" nota={<Legenda series={acc} />}>
              <Linhas cats={cats} series={acc} largura={348} altura={262} />
            </Painel>
          </div>
        </div>
        <Cartoes d={d} />
      </div>
    </Slide>
  );
}

function PaginaPacotes({ d, numero, abertos, alternar, todos }: { d: Rxo; numero: number; abertos: Set<string>; alternar: (k: string) => void; todos: (abrir: boolean) => void }) {
  const piores = [...d.packages].sort((x, y) => n(x.var) - n(y.var)).filter((p) => n(p.var) < 0);
  const t = piores.length ? `${piores.length} pacote${piores.length > 1 ? "s" : ""} com realizado acima do orçado` : "Todos os pacotes dentro do orçado no período";
  const a = piores.length ? `Maior diferença: ${piores[0].name} (${compacto(piores[0].var)} acima do orçado).` : "";
  return (
    <Slide d={d} eyebrow="Pacotes e contas" titulo={t} apoio={a} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 210px", gap: 14, height: "100%" }}>
        <Painel
          titulo="Realizado × orçado por pacote e conta"
          nota={
            <span style={{ display: "inline-flex", gap: 10 }}>
              <a href="#" onClick={(e) => { e.preventDefault(); todos(true); }}>abrir todos</a>
              <a href="#" onClick={(e) => { e.preventDefault(); todos(false); }}>recolher</a>
            </span>
          }
        >
          <TabelaPacotes pacotes={d.packages} rotuloBase="Orçado" abertos={abertos} alternar={alternar} />
        </Painel>
        <Cartoes d={d} />
      </div>
    </Slide>
  );
}

function PaginaVariacoes({ d, numero }: { d: Rxo; numero: number }) {
  const cats = d.monthly.map((m) => m.label);
  const fechados = d.monthly.filter((m) => m.closed);
  const acima = fechados.filter((m) => n(m.var) < 0);
  const t = acima.length ? `${acima.length} de ${fechados.length} meses com realizado acima do orçado` : `Realizado dentro do orçado em todos os ${fechados.length} meses`;
  const pior = [...acima].sort((x, y) => n(x.var) - n(y.var))[0];
  const a = pior ? `Maior estouro em ${pior.label}: ${compacto(pior.var ?? "0")} acima do orçado (${pct(pior.var_pct)}).` : "";
  const cores: Record<string, string> = { PERSONNEL: "#3a64b4", OPEX: "#4fa894", CAPEX: "#c8ad5e" };
  const comp = [
    { rotulo: "Realizado", partes: d.by_module.map((m) => ({ nome: m.label, valor: n(m.actual), cor: cores[m.module] ?? "#999" })) },
    { rotulo: "Orçado", partes: d.by_module.map((m) => ({ nome: m.label, valor: n(m.budget), cor: cores[m.module] ?? "#999" })) },
  ];
  return (
    <Slide d={d} eyebrow="Variações" titulo={t} apoio={a} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 210px", gap: 14, height: "100%" }}>
        <div style={{ display: "grid", gridTemplateRows: "250px 1fr", gap: 12, minHeight: 0 }}>
          <Painel titulo="Variação mensal (orçado − realizado) / orçado" nota={<Legenda series={[{ nome: "economia", cor: COR.good }, { nome: "acima do orçado", cor: COR.bad }]} />}>
            <VariacaoMensal cats={cats} valores={d.monthly.map((m) => (m.var_pct === null ? null : n(m.var_pct)))} largura={940} altura={200} />
          </Painel>
          <div style={{ display: "grid", gridTemplateColumns: "360px 1fr", gap: 12, minHeight: 0 }}>
            <Painel titulo="Composição por tipo">
              <Empilhado100 colunas={comp} largura={326} altura={250} />
            </Painel>
            <Painel titulo="Por tipo de orçamento">
              <table className="rx-tab">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Realizado</th>
                    <th>Orçado</th>
                    <th>Variação</th>
                    <th>%</th>
                  </tr>
                </thead>
                <tbody>
                  {d.by_module.map((m) => {
                    const v = n(m.budget) - n(m.actual);
                    const p = n(m.budget) ? String(v / n(m.budget)) : null;
                    return (
                      <tr key={m.module} className="grupo">
                        <td>{m.label}</td>
                        <td>{mil(n(m.actual))}</td>
                        <td>{mil(n(m.budget))}</td>
                        <td className={v < 0 ? "bad" : "good"}>{sinal(String(v))}</td>
                        <td className={tom(p)}>
                          {p !== null && <span className={`rx-dot ${tom(p)}`} />}
                          {pct(p)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Painel>
          </div>
        </div>
        <Cartoes d={d} />
      </div>
    </Slide>
  );
}

function PaginaRanking({ d, r, numero, rxr = false }: { d: Rxo; r: Ranking; numero: number; rxr?: boolean }) {
  const base = rxr ? `realizado ${d.prev_year}` : "orçado";
  const t = r.overruns.length
    ? `${r.overruns_count} contas acima do ${base}: ${compacto(r.overruns_total)}`
    : `Nenhuma conta acima do ${base} no período`;
  const top = r.overruns[r.overruns.length - 1];
  const a = top ? `As ${r.overruns.length} maiores somam ${av(top.cum_share)} do total acima do ${base}; economias somam ${compacto(r.savings_total)}.` : "";
  const itens = (xs: ItemRanking[]) => xs.map((x) => ({ rotulo: `${x.code ?? ""} ${x.name}`.trim(), sub: x.package ?? undefined, valor: n(x.var) }));
  return (
    <Slide d={d} eyebrow={rxr ? "Ranking RxR" : "Ranking de variações"} titulo={t} apoio={a} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, height: "100%" }}>
        <Painel titulo={`Acima do ${base} (${rxr ? "A" : "O"} − R < 0)`} nota={`${r.overruns_count} contas · ${compacto(r.overruns_total)}`}>
          {r.overruns.length ? <BarrasH itens={itens(r.overruns)} largura={560} altura={300} cor={COR.bad} /> : <div className="rx-vazio">Nenhuma conta.</div>}
          <TabelaPareto itens={r.overruns} />
        </Painel>
        <Painel titulo={`Abaixo do ${base} (economia)`} nota={`${r.savings_count} contas · ${compacto(r.savings_total)}`}>
          {r.savings.length ? <BarrasH itens={itens(r.savings)} largura={560} altura={300} cor={COR.good} /> : <div className="rx-vazio">Nenhuma conta.</div>}
          <TabelaPareto itens={r.savings} />
        </Painel>
      </div>
    </Slide>
  );
}

function TabelaPareto({ itens }: { itens: ItemRanking[] }) {
  if (!itens.length) return null;
  return (
    <table className="rx-tab" style={{ marginTop: 10, fontSize: 10.5 }}>
      <thead>
        <tr>
          <th>#</th>
          <th>Realizado</th>
          <th>Base</th>
          <th>Variação</th>
          <th>% do total</th>
          <th>Acumulado</th>
        </tr>
      </thead>
      <tbody>
        {itens.slice(0, 5).map((x, i) => (
          <tr key={`${x.id}-${i}`}>
            <td title={`${x.code ?? ""} ${x.name}`}>
              {i + 1}. {x.name.length > 26 ? `${x.name.slice(0, 25)}…` : x.name}
            </td>
            <td>{mil(n(x.actual))}</td>
            <td>{mil(n(x.budget))}</td>
            <td className={tom(x.var)}>{sinal(x.var)}</td>
            <td>{av(x.share)}</td>
            <td>{av(x.cum_share)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PaginaSetores({ d, numero }: { d: Rxo; numero: number }) {
  const top = d.areas.slice(0, 13);
  const acima = d.areas.filter((s) => n(s.var) < 0);
  const t = acima.length ? `${acima.length} setor${acima.length > 1 ? "es" : ""} com realizado acima do orçado` : "Todos os setores dentro do orçado no período";
  const pior = [...acima].sort((x, y) => n(x.var) - n(y.var))[0];
  const a = pior ? `Maior diferença: ${pior.name} (${compacto(pior.var)} acima do orçado, ${pct(pior.var_pct)}).` : "";
  const series: Serie[] = [
    { nome: "Realizado", cor: COR.real, tinta: COR.realInk, valores: top.map((s) => n(s.actual)) },
    { nome: "Orçado", cor: COR.orc, tinta: COR.orcInk, valores: top.map((s) => n(s.budget)) },
  ];
  return (
    <Slide d={d} eyebrow="Setores" titulo={t} apoio={a} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 470px", gap: 14, height: "100%" }}>
        <Painel titulo="Realizado × orçado por setor" nota={<Legenda series={series} />}>
          <ParesH itens={top.map((s) => s.name)} series={series} largura={680} altura={500} />
        </Painel>
        <Painel titulo="Variação por setor">
          <div className="rx-tab-wrap">
            <table className="rx-tab">
              <thead>
                <tr>
                  <th>Setor</th>
                  <th>Realizado</th>
                  <th>Orçado</th>
                  <th>Variação</th>
                  <th>%</th>
                </tr>
              </thead>
              <tbody>
                {d.areas.map((s) => (
                  <tr key={`${s.id}`}>
                    <td title={s.name}>{s.name}</td>
                    <td>{mil(n(s.actual))}</td>
                    <td>{mil(n(s.budget))}</td>
                    <td className={tom(s.var)}>{sinal(s.var)}</td>
                    <td className={tom(s.var_pct)}>
                      {s.var_pct !== null && <span className={`rx-dot ${tom(s.var_pct)}`} />}
                      {pct(s.var_pct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Painel>
      </div>
    </Slide>
  );
}

function PaginaRxr({ d, numero, abertos, alternar }: { d: Rxo; numero: number; abertos: Set<string>; alternar: (k: string) => void }) {
  if (!d.prev_year)
    return (
      <Slide d={d} eyebrow="Custeio RxR" titulo={`Sem realizado de ${d.year - 1} para comparar`} numero={numero}>
        <div className="rx-vazio">O ano anterior não está carregado no sistema.</div>
      </Slide>
    );
  const k = d.kpis;
  const v = n(k.rxr_var);
  const t = v < 0 ? `Realizado ${compacto(k.rxr_var ?? "0")} acima de ${d.prev_year} no mesmo período (${pct(k.rxr_pct)})` : `Realizado ${compacto(k.rxr_var ?? "0")} abaixo de ${d.prev_year} no mesmo período (${pct(k.rxr_pct)})`;
  const cats = d.monthly.map((m) => m.label);
  const series: Serie[] = [
    { nome: `Realizado ${d.year}`, cor: COR.real, tinta: COR.realInk, valores: d.monthly.map((m) => (m.actual === null ? null : n(m.actual))) },
    { nome: `Realizado ${d.prev_year}`, cor: COR.ant, tinta: COR.antInk, valores: d.monthly.map((m) => (m.prev === null ? null : n(m.prev))) },
  ];
  const top = [...d.areas].filter((s) => n(s.actual) || n(s.prev)).slice(0, 9);
  const porSetor: Serie[] = [
    { nome: `${d.year}`, cor: COR.real, tinta: COR.realInk, valores: top.map((s) => n(s.actual)) },
    { nome: `${d.prev_year}`, cor: COR.ant, tinta: COR.antInk, valores: top.map((s) => n(s.prev)) },
  ];
  return (
    <Slide d={d} eyebrow="Custeio RxR" titulo={t} apoio={`Variação = realizado ${d.prev_year} − realizado ${d.year}, até ${d.closed_label}.`} numero={numero}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 210px", gap: 14, height: "100%" }}>
        <div style={{ display: "grid", gridTemplateRows: "220px 1fr", gap: 12, minHeight: 0 }}>
          <Painel titulo="Comparativo mensal" nota={<Legenda series={series} />}>
            <Colunas cats={cats} series={series} largura={940} altura={170} />
          </Painel>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 400px", gap: 12, minHeight: 0 }}>
            <Painel titulo="Pacotes">
              <TabelaPacotes pacotes={d.packages_rxr} rotuloBase={`Real. ${d.prev_year}`} abertos={abertos} alternar={alternar} />
            </Painel>
            <Painel titulo="Por setor" nota={<Legenda series={porSetor} />}>
              <ParesH itens={top.map((s) => s.name)} series={porSetor} largura={368} altura={270} />
            </Painel>
          </div>
        </div>
        <Cartoes d={d} rxr />
      </div>
    </Slide>
  );
}

function PaginaRazao({ d, numero, qs }: { d: Rxo; numero: number; qs: string }) {
  const [busca, setBusca] = useState("");
  const [q, setQ] = useState("");
  const [itens, setItens] = useState<Lancamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(busca.trim()), 350);
    return () => clearTimeout(t);
  }, [busca]);
  useEffect(() => {
    let vivo = true;
    setItens(null);
    api<{ items: Lancamento[] }>(`/dashboard/rxo/ledger?${qs}&limit=60${q ? `&q=${encodeURIComponent(q)}` : ""}`)
      .then((r) => vivo && (setItens(r.items), setErro(null)))
      .catch((e: Error) => vivo && setErro(e.message));
    return () => {
      vivo = false;
    };
  }, [qs, q]);
  const total = (itens ?? []).reduce((a, i) => a + n(i.amount), 0);
  return (
    <Slide d={d} eyebrow="Razão" titulo="Maiores lançamentos do realizado no período" apoio="Busque por conta, centro de custo, fornecedor, documento ou histórico." numero={numero}>
      <Painel
        titulo={<span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}>Lançamentos <input className="rx-busca" style={{ width: 360 }} value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Pesquisar conta, histórico, fornecedor…" aria-label="Pesquisar lançamentos" /></span>}
        nota={itens ? `${itens.length} maiores · soma R$ ${mil(total)} mil` : ""}
        style={{ height: "100%" }}
      >
        {erro ? (
          <div className="rx-vazio">{erro}</div>
        ) : !itens ? (
          <div className="rx-vazio">Carregando…</div>
        ) : !itens.length ? (
          <div className="rx-vazio">Nenhum lançamento.</div>
        ) : (
          <div className="rx-tab-wrap">
            <table className="rx-tab">
              <thead>
                <tr>
                  <th>Data</th>
                  <th style={{ textAlign: "left" }}>Documento</th>
                  <th style={{ textAlign: "left" }}>Conta</th>
                  <th style={{ textAlign: "left" }}>Centro de custo</th>
                  <th style={{ textAlign: "left" }}>Fornecedor / histórico</th>
                  <th>Valor</th>
                </tr>
              </thead>
              <tbody>
                {itens.map((i) => (
                  <tr key={i.id}>
                    <td>{i.date ? `${i.date.slice(8, 10)}/${i.date.slice(5, 7)}` : MESES[i.month - 1]}</td>
                    <td style={{ textAlign: "left" }}>{i.document ?? "—"}</td>
                    <td style={{ textAlign: "left", maxWidth: 250, overflow: "hidden", textOverflow: "ellipsis" }} title={i.account}>{i.account}</td>
                    <td style={{ textAlign: "left", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }} title={i.cost_center}>{i.cost_center}</td>
                    <td style={{ textAlign: "left", maxWidth: 330, overflow: "hidden", textOverflow: "ellipsis" }} title={[i.vendor, i.text].filter(Boolean).join(" · ")}>
                      {[i.vendor, i.text].filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td>{mil(n(i.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Painel>
    </Slide>
  );
}

// ------------------------------------------------------------------------------------------------ página

export default function RxoPage() {
  const companies = useLoad(() => api<Company[]>("/companies"));
  const [ano, setAno] = usePersistentState<number | null>("rxo.ano", null);
  const [empresa, setEmpresa] = usePersistentState<string>("rxo.empresa", "");
  const [tipo, setTipo] = usePersistentState<string>("rxo.tipo", "");
  const [meses, setMeses] = usePersistentState<number[]>("rxo.meses", []);
  const [idx, setIdx] = useState(0);
  const [cheio, setCheio] = useState(false);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const qs = [ano ? `year=${ano}` : "", empresa ? `company_id=${empresa}` : "", tipo ? `modules=${tipo}` : "", meses.length ? `months=${meses.join(",")}` : ""].filter(Boolean).join("&");
  const dados = useLoad(() => api<Rxo>(`/dashboard/rxo${qs ? `?${qs}` : ""}`), [qs]);
  const d = dados.data;
  const total = PAGINAS.length;
  const ir = useCallback((i: number) => setIdx(Math.max(0, Math.min(total - 1, i))), [total]);
  const alternar = (k: string) => setAbertos((s) => {
    const x = new Set(s);
    if (x.has(k)) x.delete(k);
    else x.add(k);
    return x;
  });
  const todos = (abrir: boolean) => setAbertos(abrir && d ? new Set(d.packages.map((p) => `${p.id ?? "sem"}`)) : new Set());

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement | null;
      if (alvo && ["INPUT", "SELECT", "TEXTAREA"].includes(alvo.tagName)) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && cheio)) {
        e.preventDefault();
        setIdx((i) => Math.min(total - 1, i + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        setIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Home") setIdx(0);
      else if (e.key === "End") setIdx(total - 1);
      else if (e.key.toLowerCase() === "f") alternarCheio();
      else if (e.key === "Escape" && cheio) setCheio(false);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  });

  useEffect(() => {
    const sair = () => !document.fullscreenElement && setCheio(false);
    document.addEventListener("fullscreenchange", sair);
    return () => document.removeEventListener("fullscreenchange", sair);
  }, []);

  function alternarCheio() {
    setCheio((c) => {
      const novo = !c;
      try {
        if (novo && !document.fullscreenElement) void document.documentElement.requestFullscreen?.();
        if (!novo && document.fullscreenElement) void document.exitFullscreen?.();
      } catch {
        /* sem tela cheia do navegador: o palco ocupa a janela */
      }
      return novo;
    });
  }

  function pagina(): ReactNode {
    if (!d) return null;
    const numero = idx + 1;
    switch (idx) {
      case 0:
        return <Capa d={d} iniciar={() => ir(1)} />;
      case 1:
        return <PaginaRxo d={d} numero={numero} abertos={abertos} alternar={alternar} />;
      case 2:
        return <PaginaPacotes d={d} numero={numero} abertos={abertos} alternar={alternar} todos={todos} />;
      case 3:
        return <PaginaVariacoes d={d} numero={numero} />;
      case 4:
        return <PaginaRanking d={d} r={d.ranking} numero={numero} />;
      case 5:
        return <PaginaSetores d={d} numero={numero} />;
      case 6:
        return <PaginaRxr d={d} numero={numero} abertos={abertos} alternar={alternar} />;
      default:
        return <PaginaRazao d={d} numero={numero} qs={[`year=${d.year}`, qs.replace(/(^|&)year=\d+/, "")].filter(Boolean).join("&").replace(/&&/g, "&")} />;
    }
  }

  const anos = d?.years_available ?? [];
  const palco = d ? (
    <Palco cheio={cheio}>{pagina()}</Palco>
  ) : null;

  return (
    <div className="rx-page">
      <PageHeader title="Apresentação RxO" subtitle="Realizado × orçado em formato de apresentação (modelo Despesas RxO). Setas ← → navegam; F abre em tela cheia." />
      <div className="rx-bar">
        <div className="grp">
          <label>
            Ano
            <select value={ano ?? d?.year ?? ""} onChange={(e) => setAno(e.target.value ? Number(e.target.value) : null)}>
              {anos.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label>
            Empresa
            <select value={empresa} onChange={(e) => setEmpresa(e.target.value)}>
              <option value="">Todas</option>
              {(companies.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.short_name || c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tipo
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
              {TIPOS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <span className="rx-months" role="group" aria-label="Meses">
            {MESES.map((m, i) => (
              <button
                key={m}
                type="button"
                className={meses.includes(i + 1) ? "on" : ""}
                onClick={() => setMeses((s) => (s.includes(i + 1) ? s.filter((x) => x !== i + 1) : [...s, i + 1].sort((a, b) => a - b)))}
              >
                {m}
              </button>
            ))}
            {meses.length > 0 && (
              <button type="button" onClick={() => setMeses([])} title="Todos os meses">
                ×
              </button>
            )}
          </span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={alternarCheio}>
          Tela cheia (F)
        </button>
      </div>
      <nav className="rx-nav" aria-label="Páginas da apresentação">
        {PAGINAS.map((p, i) => (
          <button key={p} type="button" className={i === idx ? "on" : ""} onClick={() => ir(i)}>
            {i + 1}. {p}
          </button>
        ))}
      </nav>
      {dados.error ? <Empty>{dados.error}</Empty> : !d ? <Loading /> : cheio ? (
        <div className="rx-full">
          {palco}
          <div className="rx-hud">
            <button type="button" onClick={() => ir(idx - 1)} aria-label="Página anterior">←</button>
            <button type="button" onClick={() => ir(idx + 1)} aria-label="Próxima página">→</button>
            <button type="button" onClick={alternarCheio}>Sair (Esc)</button>
          </div>
        </div>
      ) : (
        palco
      )}
    </div>
  );
}
