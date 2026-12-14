# ATEM · Orçamento 2027 — guia para sessões de desenvolvimento

Sistema web (FastAPI + SQLAlchemy 2 + PostgreSQL 16 | React 18 + Vite) que substitui os templates Excel do ciclo
orçamentário da ATEM. Leia `README.md` (estado e deploy), `docs/02-especificacao-tecnica.md` (regras por fase,
seções 12–15) e `docs/design-system.md` (visual) antes de alterar algo.

## Comandos

```bash
scripts/dev-db.sh                                   # PostgreSQL local (/tmp:5433; bancos atem e atem_test)
cd backend && pip install -r requirements-dev.txt
cd backend && alembic upgrade head && python -m app.seed   # DATABASE_URL, SECRET_KEY, ADMIN_EMAIL, ADMIN_PASSWORD no ambiente
cd backend && pytest -q                              # suíte completa (~2 min); conftest usa atem_test por padrão
cd backend && ruff check . && ruff format --check .  # obrigatório antes de commitar
cd frontend && npm ci && npm run build               # tsc -b + vite; o Docker copia dist para backend/frontend_dist
cd backend && FRONTEND_DIST=../frontend/dist uvicorn app.main:app --port 8077   # app completo local
cd frontend && E2E_BASE_URL=http://localhost:8077 E2E_EMAIL=... E2E_PASSWORD=... npm run e2e   # Playwright (app no ar)
```

## Convenções

- Idioma: código em inglês, textos de interface, mensagens de erro, commits e docs em pt-BR.
- Dinheiro é `Decimal` (`domain/rules/common.money`), nunca float; a API devolve valores como string decimal.
- Regras de negócio puras ficam em `app/domain/rules/` (sem banco); orquestração em `app/services/`; rotas finas em `app/api/v1/`.
- Toda mutação relevante grava em `audit_logs` via `services.audit.record` (before/after).
- Versão do orçamento: `services.opex.context()`; `ctx.frozen` = só leitura (verificar em qualquer nova mutação).
- Importação: parser (`imports/parsers`) → `resolver.validate` → `compare` → `loaders` (chamados pelo worker). Novos tipos
  entram em `DatasetType`, `detector.PARSERS/AUTO_ORDER`, `resolver.validate`, `compare.compare`, `loaders.LOADERS` e nos
  rótulos do frontend (`labels.ts`).
- Esquema: alterar o modelo **e** criar migração Alembic numerada (`alembic/versions/000N_*.py`); conferir drift com
  `alembic.autogenerate.compare_metadata` (ver testes anteriores) — up e down devem funcionar.
- Novos parâmetros do ciclo entram em `seed_data.CYCLE_PARAMETERS` (o seed acrescenta aos ciclos existentes) e em
  `PARAM_LABELS` no frontend.
- Frontend: tokens de cor/fonte em `styles.css` (`:root`, claro e escuro); gráficos em `components/charts.tsx` com a paleta
  `SERIES`; casca no padrão da Prévia de Resultados (06/11/2026: creme, tinta na ação primária, Sofia Sans, laranja só nos pontinhos da casca). Toda tabela nova vai dentro de `.table-wrap`; conferir celular (390px) sem overflow.
- Gráficos analíticos: figuras Plotly são montadas **no backend** (`services/analytics.py` — figuras e `dashboard()`; constantes,
  formatação pt-BR, filtros, `build` e agregações em `services/analytics_base.py` —, uma base filtrada por request,
  formatação pt-BR em rótulos/tooltips) e renderizadas por `components/PlotlyChart.tsx` (bundle `plotly.js-basic-dist-min`:
  barras, linhas e pizza; carregado só na Análise e no Painel). Novos gráficos: nova função `fig_*` + chave em `dashboard()['figures']`.
- Módulos grandes foram divididos em 13/10/2026 sem mudar comportamento: Painel = `api/v1/dashboard.py` (rotas) +
  `services/painel_facts.py` (Period/Facts) + `services/painel_metrics.py`; consolidação = `services/consolidation.py` +
  `services/personnel_premises.py` (premissas e what-if de pessoal); Pessoal = `api/v1/personnel.py` + `api/v1/personnel_scenarios.py`
  (cenários, what-if, premissas; mesmo prefixo, router próprio em `main.py`). Arquivo novo acima de ~700 linhas: dividir por assunto.
- Painel (`pages/Painel2.tsx`, rota `/`; `/painel-2` redireciona): gráficos em Plotly com os números de `/dashboard/overview`,
  figuras em `services/painel_figures.py` (`overview?figures=true`, filtro extra `account_id`); tooltip próprio via `meta.tooltip`
  + linhas no fim do `customdata`; clique nos visuais filtra (o visual clicado destaca em vez de se filtrar — séries sem o
  próprio filtro e `heatmap_all`; novo clique desmarca) e "Limpar filtros" reseta. O Painel antigo em SVG (`Home.tsx`) saiu em
  07/10/2026; os blocos que não são gráfico (validações GMD, perguntas, quadro de pessoal e premissas; o quadro "Suas tarefas" saiu em 02/12/2026) estão em
  `components/PainelBlocks.tsx`. Cadastros, contratos, qualidade da base, importações e versões ficam na página de consulta
  "Situação da base" (`pages/BaseStatus.tsx`, rota `/base`, só Controladoria).
- Justificativas (08/10/2026, "justificar tudo"): toda conta OPEX orçada (ou zerada com histórico ≥ `alert.min_relevant_amount`),
  toda movimentação de pessoal e toda solicitação de CAPEX precisam de justificativa — críticas em Apontamentos e bloqueiam o envio.
  Tela `pages/Justifications.tsx` (`/justificativas`) sobre `services/justifications.py` + `api/v1/justifications.py` (salvar grava
  auditoria e, se faltava, a correção em Apontamentos; `export.xlsx`). O template OPEX exportado leva a justificativa da conta
  nas linhas sem justificativa própria.
- Defesa do orçamento (08/10/2026): botão "por quê?" em cada linha da tabela do Painel (`components/WhyPanel.tsx`: resumo no
  hover, painel lateral no clique) sobre `GET /dashboard/why` (`api/v1/defense.py`: orçamento do ciclo × realizado do ano anterior
  anualizado, decomposição por conta/CC, justificativas, alertas). Pergunta-se sobre o **lançamento** (09/10/2026): o painel lista as
  linhas OPEX do recorte (`GET /dashboard/why/lines`, maiores primeiro, busca) e as movimentações/CAPEX, cada uma com "Questionar";
  também na grade de linhas do orçamento do CC (`permissions.ask`). `BudgetQuestion` (migrações 0007 e 0012: `item_type` + FK do
  item com SET NULL + `item_snapshot`) vai ao gestor do CC do lançamento (e do CC atual, se foi movido) ou à Controladoria; perguntas
  antigas por recorte continuam valendo; auditoria — página `pages/Questions.tsx` (`/perguntas`, valor na pergunta × atual).
- Contratos PJ (08/10/2026, confidencial; `docs/06-contratos-pj.md`): página `pages/ContratosPj.tsx` (`/pj`) sobre
  `domain/rules/pj.py` (CNPJ inclusive alfanumérico, bonificação proporcional) + `services/pj.py` + `api/v1/pj.py`
  (migração 0009; 0011: nada obrigatório — vazios viram pendência `missing`, "Falta preencher"). Acesso por flags do
  usuário, não por perfil: `users.can_view_pj`/`can_view_all_pj` ("Vê contratos PJ: Não / Da área / Todos" no editor de Usuários; `/auth/me` expõe `pj_access`); "Da área" = CCs das áreas dos CCs da própria
  pessoa, mesmo com perfil global. Toda rota exige `core.deps.require_pj`; auditoria sem valores em R$ e escondida de quem
  não tem acesso (`api/v1/audit_logs.py`).
- Central de dados (10/10/2026, "o Power Query do sistema"): `pages/ControlCenter.tsx` (`/central`) sobre `services/control.py`
  + `api/v1/control.py` — linhagem de cada número (fontes vigentes, componentes do orçamento, versões), fontes com histórico,
  etapas do ETL por layout (`control.LAYOUTS` + colunas aceitas lidas dos `*_ALIASES` dos parsers), parâmetros do ciclo com
  motivo obrigatório (reusa `cycles.apply_parameter`) e histórico. Acesso pessoal `users.can_control_data` (migração 0014;
  `core.deps.require_data_control`), concedido só por quem já o tem. Novo layout de importação entra também em `control.LAYOUTS`.
- Integração SAP HANA (13/10/2026): aba SAP da Central de dados sobre `services/hana.py` + `api/v1/sap.py`. Lê a view do KSB1
  (`HANA_SCHEMA`.`HANA_VIEW`, padrão `FD_S4HANA_PRD.VWG_FD_KSB1`) só com `SELECT` e filtros por parâmetro, monta uma planilha no
  layout KSB1 e cria um lote em Importações (mesma validação/prévia/confirmação; nada grava antes). Credenciais só por variável
  de ambiente (`HANA_HOST`, `HANA_USER`, `HANA_PASSWORD`; usuário somente leitura) — nunca em código, log, auditoria ou resposta.
  Colunas da view detectadas por `KSB1_ALIASES` + nomes técnicos do SAP; o parâmetro `sap.ksb1_columns` corrige o que errar.
  Driver `hdbcli` importado só na conexão; testes usam conexão simulada (`tests/test_sap.py`).
  O HANA Cloud só aceita IPs liberados (o Railway é bloqueado, "socket closed by peer"): o caminho em uso é o **script local**
  `python -m app.sap_push` (atalho `scripts/sap-ksb1.cmd`), que lê o HANA no computador de quem tem acesso e envia a planilha a
  `POST /api/v1/sap/ksb1/push` com o token `SAP_PUSH_TOKEN` (cabeçalho `X-Push-Token`, comparação em tempo constante, 5 falhas
  por IP bloqueiam 15 min; sem o token configurado a rota não existe). Cria o mesmo lote em Importações; auditoria `SAP_PUSH`.
  Versão leve para outro computador da rede (sem o projeto): `scripts/sap-ksb1-leve/` (um arquivo `sap_ksb1.py` + `.cmd` + LEIA-ME;
  só `hdbcli` e `openpyxl`). Duplica os nomes de coluna de `KSB1_ALIASES`/`hana.TECHNICAL`; `tests/test_sap.py` falha se divergirem.
- Projetos (14/10/2026): `pages/Projects.tsx` (`/projetos`) + `pages/ProjectDetail.tsx` (`/projetos/:id`) sobre `services/projects.py`
  (+ `services/project_numbers.py`, números/farol/figura; `services/project_portfolio.py`, resumo da carteira: Gantt,
  realizado × orçado, curva S e cartões) + `api/v1/projects.py` (migração 0015). Números **lidos do sistema**, nunca digitados nem importados: realizado/projeção/orçado de
  referência pelos vínculos CC × conta (`ProjectFactKey`; ex.: TDC 600561 = VP de Controladoria × 6090201002) e orçamento do ciclo
  pelas solicitações de CAPEX vinculadas (`ProjectCapexLink`, CC + "CPX-001" na versão vigente). O orçamento não é alterado.
  Acesso: Controladoria cria/exclui; responsável (`owner_user_id`) e gestor do CC responsável veem e editam. Marcos, riscos, links e
  diário auditados (`entity_type="project"`); farol = % gasto × % do prazo; apontamentos na própria página.
  Orçado próprio do projeto (15/10/2026, migração 0016): `ProjectBudgetEntry` por ano × mês, gravado só pela Controladoria em
  `PUT /projects/{id}/budget` (motivo obrigatório, auditado); fica só no projeto (o Painel não muda) e, quando existe, substitui
  o orçado de referência nos números do projeto — o % gasto passa a ser o realizado acumulado sobre o orçado total do projeto.
- Projeção do gestor (05/11/2026): `pages/Projection.tsx` (`/projecao`, lista de CCs) + `pages/ProjectionGrid.tsx` (`/projecao/:ccId`,
  grade conta × mês de OPEX, Pessoal e CAPEX) sobre `services/projection_entry.py` + `api/v1/projection.py`. Meses até o último
  realizado da empresa ficam travados; os abertos vêm só com a projeção vigente (06/11/2026: o orçado nunca preenche sozinho,
  aparece só como referência "orç." sob o campo; origem P = importada, G = gravada na tela, `ActualEntry.source="GESTOR"`).
  Padrão "Foco nos meses abertos" (meses fechados numa coluna; "Ano completo" mostra mês a mês); a coluna do ano chama-se
  "Projeção {ano}" (realizado + projeção). "Revisar e gravar" chama `compare` (antiga × nova por mês, natureza e célula); gravar cria nova versão de
  `PROJECTION:{ano}:{empresa}` trocando só as células alteradas do CC (versão lida ≠ vigente → 409), auditoria
  `entity_type="projection"` com antes × depois; perfil VIEWER não grava.
- Revisão do Planejamento (10/11/2026): cartão na Consolidação (`components/PlanningRevision.tsx`) sobre
  `services/planning_revision.py` + `POST /consolidation/planning-revision/{preview,apply}` (Controladoria). Lê o
  "Prévia Orçamento OPEX" do Planejamento (aba com Empresa, Denominação do CC, Denominação da Conta e os meses do ano do
  ciclo; sem códigos — CC e conta casam pelo nome, com prefixo: "PLANEJ." = "PLANEJAMENTO"), compara com a versão em
  elaboração célula a célula e só grava com o `digest` da prévia. Linhas existentes são preservadas e ajustadas na
  proporção (OPEX não aceita negativo); mês sem linha ganha "Ajuste da revisão do Planejamento". O que não veio no arquivo
  é zerado (`absent=zero`) ou mantido (`keep`) e vira apontamento `PLANNING_ZEROED`; PJ (calculado dos contratos) fica
  e vira `PLANNING_PJ_ABSENT` (resumo na auditoria `PLANNING_REVISION` da versão). Subs alterados voltam a IN_PROGRESS.
- Defesa do orçamento para o VP (10/11/2026): `pages/BudgetDefense.tsx` (`/defesa`, só Controladoria) sobre
  `services/budget_defense.py` + `api/v1/budget_defense.py` (`/defense`, `/defense/items`, `/defense/export.xlsx`).
  Base = versão `is_base` × proposta = versão em elaboração (`rows_for`), chave CC × módulo × conta; realizado do ano
  anterior e do de referência (com projeção; anualizado se faltar mês), justificativas, perguntas em aberto e
  apontamentos `PLANNING_*`. Prioridade sugerida (Alta: termos de `defense.mandatory_terms` ou PJ, ou zerada com
  realizado; Média: abaixo do realizado ou justificada; Baixa: resto); o ajuste da Controladoria fica em
  `BudgetDefenseItem` (migração 0018, auditoria `budget_defense`, proposta congelada = só consulta) e não altera o
  orçamento. PDF = impressão do navegador (`@media print` em `styles.css`).
- Co-gestores do CC (19/11/2026, migração 0019): além de `cost_centers.manager_user_id` (principal), `cost_center_managers`
  guarda outras pessoas com o mesmo acesso de gestor (`CostCenter.co_manager_user_ids`, `is_managed_by`;
  `core.deps.managed_cost_center_ids`). Nunca testar só `manager_user_id == user.id`. No editor de usuário, marcar "Gestor"
  num CC que já tem gestor acrescenta como co-gestor; desmarcar o principal promove o primeiro co-gestor.
- Apresentação RxO (14/12/2026): `pages/Rxo.tsx` (`/rxo`) sobre `services/rxo.py` + `GET /dashboard/rxo` e `/dashboard/rxo/ledger`.
  Fora da casca, como a apresentação da Prévia de Resultados: tela de escolha (ano, empresa, tipo, meses, roteiro) e player em
  tela cheia (palco 1280×720 escalado, setas ← →, barra que some sozinha, PDF pela impressão do navegador), com o
  conteúdo do Power BI "Despesas RxO" (Cigás): visão geral, pacotes/contas, variações, ranking, setores, RxR e razão.
  Realizado contábil (sem projeção) até o último mês do KSB1 × orçado do mesmo período; variação = **orçado − realizado**
  (RxR: ano anterior − realizado), vermelho quando negativo. Gráficos em SVG (`components/rxo/charts.tsx`), CSS em `styles/rxo.css`.
- Contas desconsideradas por ano (14/12/2026): parâmetro `data.excluded_accounts` ({"2026": ["6010401001", "6010401003"]},
  depreciação e amortização) lido por `imports/exclusions.py`. Nas cargas financeiras do ano as linhas dessas contas não
  entram e as da versão vigente não passam para a nova; a prévia (`compare_financial`, chave `excluded`) mostra os dois valores.
- Exportação de template (`services/template_export.py`) deve continuar legível pelos parsers (`tests/test_template_export.py`
  faz a ida e volta); A1 de `Instruções` leva `EXPORT_MARKER`, que faz a reimportação substituir todos os lançamentos do CC.
- Modais usam portal (`ui.Modal`); toda tabela dentro de `.table-wrap` — o smoke E2E falha com rolagem horizontal a 390px.
- O Painel é único: período = anos somados × meses × tipos de orçamento (`api/v1/dashboard._period` e `Facts`);
  verde = orçado/orçamento (inclui o orçamento proposto do ano do ciclo, via consolidação), azul = realizado, roxo = ano anterior.
  "Comparar com revisão" (13/10/2026): `base_version_id` em overview/breakdown/deviations → `Period.base_kind == "version"`, base = foto
  da versão congelada (`Facts.version_sums`, série "prev" roxa rotulada "Revisão N (congelada)"); só com o ano do ciclo no filtro.
- Filtros de página sempre via `components/FilterBar` (desktop: selects; celular: grade + folha "Aplicar"); opções podem depender do rascunho (`options: (draft) => …`).
  Estado dos filtros com `usePersistentState` (`src/persist.ts`: guardado no navegador e apagado no login/logout) e botão
  "Resetar filtros" via `onReset`/`resetCount` do FilterBar.
- Celular: navegação na barra de abas inferior (`Layout.MobileTabs`, lista `TABS`) + folha "Mais"; nova página entra em `NAV` e aparece em "Mais".
- Testes: esquema + seed criados uma vez por sessão; cada teste roda numa transação desfeita no fim (toda
  `SessionLocal()` usa a mesma conexão, `commit()` vira savepoint) e as sequências de id voltam a max+1. Teste que
  mexe no esquema (migrações) leva `@pytest.mark.rebuild_schema`. Planilhas sintéticas de `tests/builders.py`. **Nunca** commitar `.xlsx` reais (dados pessoais) — já no `.gitignore`.
- Branch de trabalho: `claude/atem-budget-planning-2027-1ril6s`; o Railway publica a cada push. Não abrir PR sem pedido.

## Dados sensíveis

Não pedir nem registrar `SECRET_KEY`/`ADMIN_PASSWORD`; os templates reais ficam fora do repositório.
