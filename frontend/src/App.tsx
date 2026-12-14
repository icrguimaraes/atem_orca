import { Suspense, lazy, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import Layout from "./components/Layout";
import { Loading } from "./components/ui";
// Plotly (~1 MB) só é baixado quando a Análise é aberta
const Analytics = lazy(() => import("./pages/Analytics"));
// Painel (Plotly): só baixa o Plotly quando aberto
const Painel2 = lazy(() => import("./pages/Painel2"));
const Rxo = lazy(() => import("./pages/Rxo"));
// Projeto: o comparativo mensal é Plotly
const ProjectDetail = lazy(() => import("./pages/ProjectDetail"));
const Projects = lazy(() => import("./pages/Projects"));
// Projeção do gestor (05/11/2026): lista de CCs e grade conta × mês
const Projection = lazy(() => import("./pages/Projection"));
const ProjectionGrid = lazy(() => import("./pages/ProjectionGrid"));
import Audit from "./pages/Audit";
import ControlCenter from "./pages/ControlCenter";
import ContratosPj from "./pages/ContratosPj";
import BaseStatus from "./pages/BaseStatus";
import BudgetDefense from "./pages/BudgetDefense";
import CapexCostCenter from "./pages/CapexCostCenter";
import Consolidation from "./pages/Consolidation";
import CyclePage from "./pages/CyclePage";
import Findings from "./pages/Findings";
import Justifications from "./pages/Justifications";
import Questions from "./pages/Questions";
import Validation from "./pages/Validation";
import ImportDetail from "./pages/ImportDetail";
import Imports from "./pages/Imports";
import Login from "./pages/Login";
import MasterData from "./pages/MasterData";
import OpexCostCenter from "./pages/OpexCostCenter";
import PersonnelCostCenter from "./pages/PersonnelCostCenter";
import PersonnelPremises from "./pages/PersonnelPremises";
import PersonnelSimulation from "./pages/PersonnelSimulation";
import Structure from "./pages/Structure";
import Trace from "./pages/Trace";
import Users from "./pages/Users";

function Protected({ children, roles, pj, data }: { children: ReactNode; roles?: string[]; pj?: boolean; data?: boolean }) {
  const { user, loading, can } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !can(...roles)) return <Navigate to="/" replace />;
  if (pj && (user.pj_access ?? "NONE") === "NONE") return <Navigate to="/" replace />; // Contratos PJ: flag do usuário
  if (data && !user.can_control_data) return <Navigate to="/" replace />; // Central de dados: acesso pessoal
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          {/* apresentação em tela cheia, fora da casca (como a da Prévia de Resultados) */}
          <Route path="/rxo" element={<Protected><Suspense fallback={<Loading />}><Rxo /></Suspense></Protected>} />
          <Route
            element={
              <Protected>
                <Layout />
              </Protected>
            }
          >
            <Route index element={<Suspense fallback={<Loading />}><Painel2 /></Suspense>} />
            <Route path="analise" element={<Suspense fallback={<Loading />}><Analytics /></Suspense>} />
            <Route path="rastro" element={<Trace />} />
            <Route path="painel-2" element={<Navigate to="/" replace />} />
            <Route path="importacoes" element={<Protected roles={["CONTROLLER"]}><Imports /></Protected>} />
            <Route path="importacoes/:id" element={<Protected roles={["CONTROLLER"]}><ImportDetail /></Protected>} />
            <Route path="orcamento" element={<Navigate to="/?tipo=OPEX" replace />} />
            <Route path="orcamento/:ccId" element={<OpexCostCenter />} />
            <Route path="capex" element={<Navigate to="/?tipo=CAPEX" replace />} />
            <Route path="capex/:ccId" element={<CapexCostCenter />} />
            <Route path="pessoal" element={<Navigate to="/?tipo=PERSONNEL" replace />} />
            <Route path="pessoal/simulacao" element={<PersonnelSimulation />} />
            <Route path="pessoal/:ccId" element={<PersonnelCostCenter />} />
            <Route path="consolidacao" element={<Consolidation />} />
            <Route path="apontamentos" element={<Findings />} />
            <Route path="justificativas" element={<Justifications />} />
            <Route path="perguntas" element={<Questions />} />
            <Route path="defesa" element={<Protected roles={["CONTROLLER"]}><BudgetDefense /></Protected>} />
            <Route path="projetos" element={<Suspense fallback={<Loading />}><Projects /></Suspense>} />
            <Route path="projetos/:id" element={<Suspense fallback={<Loading />}><ProjectDetail /></Suspense>} />
            <Route path="projecao" element={<Suspense fallback={<Loading />}><Projection /></Suspense>} />
            <Route path="projecao/:ccId" element={<Suspense fallback={<Loading />}><ProjectionGrid /></Suspense>} />
            <Route path="pj" element={<Protected pj><ContratosPj /></Protected>} />
            <Route path="base" element={<Protected roles={["CONTROLLER"]}><BaseStatus /></Protected>} />
            <Route path="validacao" element={<Protected roles={["CONTROLLER"]}><Validation /></Protected>} />
            <Route path="validacao/:id" element={<Protected roles={["CONTROLLER"]}><Validation /></Protected>} />
            <Route path="cadastros" element={<MasterData />} />
            <Route path="estrutura" element={<Protected roles={["CONTROLLER"]}><Structure /></Protected>} />
            <Route path="ciclo" element={<CyclePage />} />
            <Route path="premissas-pessoal" element={<Protected roles={["CONTROLLER"]}><PersonnelPremises /></Protected>} />
            <Route path="usuarios" element={<Protected roles={["CONTROLLER"]}><Users /></Protected>} />
            <Route path="auditoria" element={<Protected roles={["CONTROLLER"]}><Audit /></Protected>} />
            <Route path="central" element={<Protected data><ControlCenter /></Protected>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
