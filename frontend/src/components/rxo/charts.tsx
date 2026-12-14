/** Gráficos da apresentação RxO em SVG, desenhados na grade fixa do slide (1280×720): sem biblioteca, nítidos no
 * zoom e na tela cheia. Valores em R$ mil nos rótulos (como o "Valores em R$/mil" do Power BI de referência). */

export const COR = {
  real: "#4472c4",
  realInk: "#3a64b4",
  orc: "#4fa894",
  orcInk: "#2b7a68",
  ant: "#8a6bbf",
  antInk: "#6a4c9c",
  good: "#1f7a1f",
  bad: "#b8321a",
  grid: "#e6e1db",
  mute: "#696969",
  ink: "#141413",
};

/** R$ mil sem a unidade (a unidade vai no título do painel): 1.234 · 3,4 */
export function mil(v: number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const n = v / 1000;
  const d = Math.abs(n) < 10 && n !== 0 ? 1 : 0;
  return n.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export interface Serie {
  nome: string;
  cor: string;
  tinta: string;
  valores: (number | null)[];
}

function escala(max: number, altura: number) {
  return (v: number) => (max > 0 ? (Math.max(0, v) / max) * altura : 0);
}

/** Colunas agrupadas por mês (realizado × orçado, ou realizado × ano anterior). */
export function Colunas({ cats, series, largura, altura, onClick }: { cats: string[]; series: Serie[]; largura: number; altura: number; onClick?: (i: number) => void }) {
  const topo = 18;
  const base = altura - 20;
  const h = base - topo;
  const max = Math.max(1, ...series.flatMap((s) => s.valores.map((v) => v ?? 0)));
  const y = escala(max, h);
  const passo = largura / Math.max(1, cats.length);
  const gap = Math.min(10, passo * 0.18);
  const bw = Math.min(34, (passo - gap * 2) / series.length);
  const rotular = bw >= 22;
  return (
    <svg width={largura} height={altura} role="img">
      <line x1={0} x2={largura} y1={base} y2={base} stroke={COR.grid} />
      {cats.map((c, i) => {
        const x0 = i * passo + (passo - bw * series.length) / 2;
        return (
          <g key={c} onClick={onClick ? () => onClick(i) : undefined} style={onClick ? { cursor: "pointer" } : undefined}>
            <rect x={i * passo} y={0} width={passo} height={altura} fill="transparent" />
            {series.map((s, k) => {
              const v = s.valores[i];
              if (v === null || v === undefined) return null;
              const hh = y(v);
              return (
                <g key={s.nome}>
                  <rect x={x0 + k * bw + 1} y={base - hh} width={bw - 2} height={hh} rx={2} fill={s.cor}>
                    <title>{`${s.nome} · ${c}: R$ ${mil(v)} mil`}</title>
                  </rect>
                  {rotular && v !== 0 && (
                    <text x={x0 + k * bw + bw / 2} y={base - hh - 4} textAnchor="middle" fontSize={9.5} fontWeight={600} fill={s.tinta}>
                      {mil(v)}
                    </text>
                  )}
                </g>
              );
            })}
            <text x={i * passo + passo / 2} y={altura - 5} textAnchor="middle" fontSize={11} fill={COR.mute}>
              {c}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Linhas do acumulado (realizado × orçado), com o valor no último ponto de cada série. */
export function Linhas({ cats, series, largura, altura }: { cats: string[]; series: Serie[]; largura: number; altura: number }) {
  const topo = 16;
  const base = altura - 20;
  const dir = 54;
  const max = Math.max(1, ...series.flatMap((s) => s.valores.map((v) => v ?? 0)));
  const y = (v: number) => base - (Math.max(0, v) / max) * (base - topo);
  const passo = (largura - dir) / Math.max(1, cats.length - 1 || 1);
  const x = (i: number) => (cats.length === 1 ? (largura - dir) / 2 : i * passo);
  return (
    <svg width={largura} height={altura} role="img">
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={0} x2={largura - dir} y1={base - f * (base - topo)} y2={base - f * (base - topo)} stroke={COR.grid} strokeDasharray="2 4" />
      ))}
      <line x1={0} x2={largura - dir} y1={base} y2={base} stroke={COR.grid} />
      {series.map((s) => {
        const pts = s.valores.map((v, i) => (v === null || v === undefined ? null : ([x(i), y(v)] as const))).filter(Boolean) as (readonly [number, number])[];
        if (!pts.length) return null;
        const last = pts[pts.length - 1];
        const lastV = [...s.valores].reverse().find((v) => v !== null && v !== undefined) ?? 0;
        return (
          <g key={s.nome}>
            <path d={`M${pts[0][0]},${base} ${pts.map((p) => `L${p[0]},${p[1]}`).join(" ")} L${last[0]},${base} Z`} fill={s.cor} opacity={0.12} />
            <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={s.cor} strokeWidth={2.5} />
            {pts.map((p, i) => (
              <circle key={i} cx={p[0]} cy={p[1]} r={3} fill={s.cor}>
                <title>{`${s.nome} · ${cats[i]}: R$ ${mil(s.valores[i])} mil`}</title>
              </circle>
            ))}
            <text x={last[0] + 6} y={last[1] + 4} fontSize={11} fontWeight={700} fill={s.tinta}>
              {mil(lastV)}
            </text>
          </g>
        );
      })}
      {cats.map((c, i) => (
        <text key={c} x={x(i)} y={altura - 5} textAnchor="middle" fontSize={10.5} fill={COR.mute}>
          {c}
        </text>
      ))}
    </svg>
  );
}

/** Variação mensal em % (orçado − realizado sobre o orçado): verde = economia, vermelho = acima do orçado. */
export function VariacaoMensal({ cats, valores, largura, altura }: { cats: string[]; valores: (number | null)[]; largura: number; altura: number }) {
  const meio = altura / 2 - 6;
  const amp = meio - 18;
  const max = Math.max(0.01, ...valores.map((v) => Math.abs(v ?? 0)));
  const passo = largura / Math.max(1, cats.length);
  const bw = Math.min(40, passo * 0.6);
  const pct = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return (
    <svg width={largura} height={altura} role="img">
      <line x1={0} x2={largura} y1={meio} y2={meio} stroke="#d1cdc7" />
      {cats.map((c, i) => {
        const v = valores[i];
        const cx = i * passo + passo / 2;
        if (v === null || v === undefined)
          return (
            <text key={c} x={cx} y={altura - 5} textAnchor="middle" fontSize={11} fill="#b5b0a9">
              {c}
            </text>
          );
        const hh = (Math.abs(v) / max) * amp;
        const cor = v >= 0 ? COR.good : COR.bad;
        return (
          <g key={c}>
            <rect x={cx - bw / 2} y={v >= 0 ? meio - hh : meio} width={bw} height={Math.max(1, hh)} rx={2} fill={cor} opacity={0.85} />
            <text x={cx} y={v >= 0 ? meio - hh - 4 : meio + hh + 12} textAnchor="middle" fontSize={10} fontWeight={700} fill={cor}>
              {pct(v)}
            </text>
            <text x={cx} y={altura - 5} textAnchor="middle" fontSize={11} fill={COR.mute}>
              {c}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Barras horizontais (ranking): rótulo à esquerda, barra proporcional ao valor absoluto, valor no fim. */
export function BarrasH({ itens, largura, cor, altura }: { itens: { rotulo: string; sub?: string; valor: number }[]; largura: number; cor: string; altura: number }) {
  const linha = Math.min(30, altura / Math.max(1, itens.length));
  const rot = Math.min(250, largura * 0.45);
  const max = Math.max(1, ...itens.map((i) => Math.abs(i.valor)));
  const w = largura - rot - 64;
  return (
    <svg width={largura} height={Math.max(linha * itens.length, 10)} role="img">
      {itens.map((it, i) => {
        const bw = (Math.abs(it.valor) / max) * w;
        const yy = i * linha;
        const nome = it.rotulo.length > 38 ? `${it.rotulo.slice(0, 37)}…` : it.rotulo;
        return (
          <g key={`${it.rotulo}-${i}`}>
            <text x={rot - 8} y={yy + linha / 2 + (it.sub ? -1 : 4)} textAnchor="end" fontSize={11} fill={COR.ink}>
              {nome}
              <title>{it.rotulo}</title>
            </text>
            {it.sub && (
              <text x={rot - 8} y={yy + linha / 2 + 10} textAnchor="end" fontSize={8.5} fill={COR.mute}>
                {it.sub}
              </text>
            )}
            <rect x={rot} y={yy + 5} width={Math.max(2, bw)} height={linha - 10} rx={2} fill={cor} opacity={0.88} />
            <text x={rot + bw + 6} y={yy + linha / 2 + 4} fontSize={10.5} fontWeight={700} fill={cor}>
              {mil(it.valor)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Pares de barras horizontais por categoria (setor): duas séries lado a lado. */
export function ParesH({ itens, series, largura, altura }: { itens: string[]; series: Serie[]; largura: number; altura: number }) {
  const linha = Math.min(36, altura / Math.max(1, itens.length));
  const rot = 150;
  const max = Math.max(1, ...series.flatMap((s) => s.valores.map((v) => v ?? 0)));
  const w = largura - rot - 58;
  const bh = (linha - 8) / series.length;
  return (
    <svg width={largura} height={Math.max(linha * itens.length, 10)} role="img">
      {itens.map((nome, i) => (
        <g key={`${nome}-${i}`}>
          <text x={rot - 8} y={i * linha + linha / 2 + 4} textAnchor="end" fontSize={11} fill={COR.ink}>
            {nome.length > 22 ? `${nome.slice(0, 21)}…` : nome}
            <title>{nome}</title>
          </text>
          {series.map((s, k) => {
            const v = s.valores[i] ?? 0;
            const bw = (Math.max(0, v) / max) * w;
            const yy = i * linha + 4 + k * bh;
            return (
              <g key={s.nome}>
                <rect x={rot} y={yy} width={Math.max(1, bw)} height={bh - 2} rx={2} fill={s.cor}>
                  <title>{`${s.nome} · ${nome}: R$ ${mil(v)} mil`}</title>
                </rect>
                <text x={rot + bw + 5} y={yy + bh / 2 + 2} fontSize={9.5} fontWeight={600} fill={s.tinta}>
                  {mil(v)}
                </text>
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
}

/** Composição em 100% (realizado × orçado por tipo: Pessoal, OPEX, CAPEX). */
export function Empilhado100({ colunas, largura, altura }: { colunas: { rotulo: string; partes: { nome: string; valor: number; cor: string }[] }[]; largura: number; altura: number }) {
  const base = altura - 22;
  const passo = largura / Math.max(1, colunas.length);
  const bw = Math.min(110, passo * 0.55);
  return (
    <svg width={largura} height={altura} role="img">
      {colunas.map((c, i) => {
        const total = c.partes.reduce((a, p) => a + Math.max(0, p.valor), 0) || 1;
        let acc = 0;
        const cx = i * passo + passo / 2;
        return (
          <g key={c.rotulo}>
            {c.partes.map((p) => {
              const hh = (Math.max(0, p.valor) / total) * (base - 4);
              const yy = base - acc - hh;
              acc += hh;
              const pct = (Math.max(0, p.valor) / total) * 100;
              return (
                <g key={p.nome}>
                  <rect x={cx - bw / 2} y={yy} width={bw} height={hh} fill={p.cor}>
                    <title>{`${c.rotulo} · ${p.nome}: ${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% (R$ ${mil(p.valor)} mil)`}</title>
                  </rect>
                  {hh > 16 && (
                    <text x={cx} y={yy + hh / 2 + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">
                      {`${p.nome} ${pct.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%`}
                    </text>
                  )}
                </g>
              );
            })}
            <text x={cx} y={altura - 6} textAnchor="middle" fontSize={11.5} fontWeight={600} fill={COR.ink}>
              {c.rotulo}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
