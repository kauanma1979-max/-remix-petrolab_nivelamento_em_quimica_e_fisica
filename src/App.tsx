import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Atom,
  BarChart3,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  FileText,
  FlaskConical,
  GitBranch,
  HelpCircle,
  Images,
  LayoutDashboard,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PlaySquare,
  TestTube2,
  TrendingUp,
  Upload,
  User,
  X,
  Zap,
} from 'lucide-react';
import { CorrelationsDashboardView } from './components/CorrelationsDashboardView';
import { DashboardView } from './components/DashboardView';
import { DriveSyncModal } from './components/DriveSyncModal';
import { DriveSyncPanel } from './components/DriveSyncPanel';
import { FormulasView } from './components/FormulasView';
import { IndustrialBridgeView } from './components/IndustrialBridgeView';
import { KnowledgeAtlasView } from './components/KnowledgeAtlasView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PerformanceView } from './components/PerformanceView';
import { PeriodicTableView } from './components/PeriodicTableView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QuestionBankView } from './components/QuestionBankView';
import { TrackView } from './components/TrackView';
import { VideosView } from './components/VideosView';
import { VirtualLabView } from './components/VirtualLabView';
import { VisualMapsView } from './components/VisualMapsView';
import { CHEMISTRY_TRACK } from './data/chemistryTrack';
import { MATH_TRACK } from './data/mathTrack';
import { PHYSICS_TRACK } from './data/physicsTrack';
import { useDriveSync } from './hooks/useDriveSync';
import { useProgressStore } from './store/useProgressStore';
import { Discipline, TabId, VideoStudyStatus } from './types';
import { OFFICIAL_BACKUP_FILENAME } from './utils/driveSync';

type NavGroupId = 'overview' | 'tracks' | 'practice' | 'intelligence';

const NAV_GROUPS: { id: NavGroupId; title: string }[] = [
  { id: 'overview', title: 'Visão Geral' },
  { id: 'tracks', title: 'Trilhas & Atlas' },
  { id: 'practice', title: 'Laboratório & Prática' },
  { id: 'intelligence', title: 'Inteligência & Dados' },
];

const NAV_ITEMS: {
  id: TabId;
  group: NavGroupId;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
  accent?: 'math' | 'chem' | 'phys' | 'cyan';
}[] = [
  { id: 'dashboard', group: 'overview', label: 'Painel de estudos', shortLabel: 'Painel', icon: LayoutDashboard },
  { id: 'atlas', group: 'overview', label: 'Atlas do Conhecimento', shortLabel: 'Atlas', icon: Network, accent: 'cyan' },
  { id: 'exam-bridge', group: 'overview', label: 'Ponte & Matriz Editais', shortLabel: 'Editais', icon: GitBranch, accent: 'cyan' },
  { id: 'mathematics', group: 'tracks', label: 'Trilha de Matemática (M1–M5)', shortLabel: 'Matemática', icon: Calculator, accent: 'math' },
  { id: 'chemistry', group: 'tracks', label: 'Trilha de Química (Q1–Q8)', shortLabel: 'Química', icon: FlaskConical, accent: 'chem' },
  { id: 'physics', group: 'tracks', label: 'Trilha de Física (F1–F9)', shortLabel: 'Física', icon: Zap, accent: 'phys' },
  { id: 'maps', group: 'tracks', label: 'Mapas Visuais (PDF)', shortLabel: 'Mapas PDF', icon: Images, accent: 'chem' },
  { id: 'periodic-table', group: 'practice', label: 'Tabela Periódica 118', shortLabel: 'Tabela 118', icon: Atom, accent: 'chem' },
  { id: 'lab', group: 'practice', label: 'Laboratório Virtual', shortLabel: 'Laboratório', icon: TestTube2 },
  { id: 'questions', group: 'practice', label: 'Banco de Questões', shortLabel: 'Questões', icon: HelpCircle },
  { id: 'videos', group: 'practice', label: 'Videoaulas', shortLabel: 'Vídeos', icon: PlaySquare },
  { id: 'formulas', group: 'practice', label: 'Fórmulas e Resumos', shortLabel: 'Fórmulas', icon: BookOpen },
  { id: 'correlations', group: 'intelligence', label: 'Correlações & Evolução', shortLabel: 'Correlações', icon: TrendingUp, accent: 'cyan' },
  { id: 'performance', group: 'intelligence', label: 'Meu Desempenho', shortLabel: 'Desempenho', icon: BarChart3 },
];

export default function App() {
  const {
    tabId,
    state,
    isHydrated,
    localHash,
    localPersistenceConfirmed,
    outboxItems,
    hasPendingChanges,
    syncMetadata,
    unknownFields,
    snapshots,
    storageWarning,
    dismissStorageWarning,
    updateSyncMetadata,
    refreshOutboxFromDB,
    reloadStateFromIndexedDB,
    broadcastSyncCompleted,
    saveLocalSnapshot,
    setProfile,
    setExamFocus,
    addStudySeconds,
    registerGeneratedQuestions,
    markSubtopicStudied,
    recordQuestionAttempt,
    completeDiagnostic,
    completeMathInitialDiagnostic,
    unlockStage,
    submitStageEvaluation,
    toggleVideoWatched,
    setVideoTopicStatus,
    toggleFavoriteFormula,
    toggleBridgeCompleted,
    recordPeriodicLearning,
    buildBackupEnvelopeText,
    exportBackupJSON,
    importBackupJSON,
    applySyncedState,
    restoreSnapshot,
    resetProgressWithConfirm,
  } = useProgressStore();

  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [mathStageJump, setMathStageJump] = useState<number>(1);
  const [chemStageJump, setChemStageJump] = useState<number>(1);
  const [physStageJump, setPhysStageJump] = useState<number>(1);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [utilitiesMenuOpen, setUtilitiesMenuOpen] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);

  const [profileName, setProfileName] = useState(state.profile?.name ?? '');
  const [profileTarget, setProfileTarget] = useState(
    state.profile?.targetExam ?? 'Petrobras / Transpetro — CESGRANRIO'
  );

  // Toast global de feedback imediato com opção de desfazer quando aplicável
  const [toast, setToast] = useState<{ message: string; undoLabel?: string; onUndo?: () => void } | null>(
    null
  );
  const toastTimerRef = useRef<number | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const utilitiesMenuRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback(
    (message: string, undo?: { label: string; action: () => void }) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ message, undoLabel: undo?.label, onUndo: undo?.action });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 4500);
    },
    []
  );

  const driveSync = useDriveSync({
    tabId,
    state,
    isHydrated,
    localHash,
    localPersistenceConfirmed,
    hasPendingChanges,
    outboxItems,
    syncMetadata,
    unknownFields,
    updateSyncMetadata,
    saveLocalSnapshot,
    buildBackupEnvelopeText,
    applySyncedState,
    refreshOutboxFromDB,
    reloadStateFromIndexedDB,
    broadcastSyncCompleted,
    notify,
  });

  const handleGlobalBackupDownload = useCallback(async () => {
    try {
      const json = await exportBackupJSON();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = OFFICIAL_BACKUP_FILENAME;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify(`Backup ${OFFICIAL_BACKUP_FILENAME} baixado com sucesso.`);
    } catch {
      notify('Não foi possível gerar o backup JSON.');
    }
  }, [exportBackupJSON, notify]);

  const handleGlobalRestoreFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const previousSnapshot = state;
      const reader = new FileReader();
      reader.onload = async () => {
        const res = await importBackupJSON(String(reader.result || ''));
        if (res.ok) {
          setMobileMenuOpen(false);
          notify('Progresso restaurado e validado com SHA-256.', {
            label: 'Desfazer',
            action: () => {
              void restoreSnapshot(previousSnapshot).then((undoRes) => {
                if (!undoRes.ok) {
                  notify(undoRes.error || 'Falha ao salvar snapshot antes de desfazer.');
                }
              });
            },
          });
        } else {
          notify(res.error || 'Arquivo inválido. Use um backup JSON válido do PetroLab.');
        }
      };
      reader.onerror = () => {
        notify('Não foi possível ler o arquivo selecionado.');
      };
      reader.readAsText(file);
    },
    [importBackupJSON, notify, restoreSnapshot, state]
  );

  useEffect(() => {
    setProfileName(state.profile?.name ?? '');
    setProfileTarget(state.profile?.targetExam ?? 'Petrobras / Transpetro — CESGRANRIO');
  }, [state.profile]);

  // Fechar modais/drawer/menu com Escape ou clique fora
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (driveSync.modalState) {
          if (!driveSync.isBusy) {
            if (driveSync.modalState.kind === 'auth_prompt') {
              driveSync.dismissAuthPrompt();
            } else {
              driveSync.setModalState(null);
            }
          }
          return;
        }
        setMobileMenuOpen(false);
        setUtilitiesMenuOpen(false);
        setShowPdfModal(false);
        setShowProfileModal(false);
        if (!driveSync.isBusy) {
          setShowBackupModal(false);
        }
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        utilitiesMenuOpen &&
        utilitiesMenuRef.current &&
        !utilitiesMenuRef.current.contains(e.target as Node)
      ) {
        setUtilitiesMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [
    utilitiesMenuOpen,
    driveSync.modalState,
    driveSync.isBusy,
    driveSync.setModalState,
    driveSync.dismissAuthPrompt,
  ]);

  // Cronômetro real de dedicação por disciplina
  useEffect(() => {
    const activeDisc: Discipline | null =
      activeTab === 'mathematics'
        ? 'matematica'
        : activeTab === 'chemistry' || activeTab === 'periodic-table'
          ? 'quimica'
          : activeTab === 'physics'
            ? 'fisica'
            : null;
    if (!activeDisc) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        addStudySeconds(activeDisc, 5);
      }
    }, 5000);

    return () => window.clearInterval(timer);
  }, [activeTab, addStudySeconds]);

  const handleNavigate = (tab: TabId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenStage = (discipline: Discipline, stageNumber: number) => {
    if (discipline === 'matematica') {
      setMathStageJump(stageNumber);
      setActiveTab('mathematics');
    } else if (discipline === 'quimica') {
      setChemStageJump(stageNumber);
      setActiveTab('chemistry');
    } else {
      setPhysStageJump(stageNumber);
      setActiveTab('physics');
    }
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) {
      setProfile(null);
      notify('Perfil removido.');
    } else {
      setProfile({
        name: profileName.trim(),
        targetExam: profileTarget.trim() || 'Petrobras / Transpetro (CESGRANRIO)',
        createdAt: state.profile?.createdAt ?? new Date().toISOString(),
      });
      notify('Perfil local atualizado.');
    }
    setShowProfileModal(false);
  };

  const handleToggleVideoWithFeedback = (videoId: string) => {
    const wasWatched = state.watchedVideoIds.includes(videoId);
    toggleVideoWatched(videoId);
    notify(wasWatched ? 'Aula removida das concluídas.' : 'Aula marcada como assistida.', {
      label: 'Desfazer',
      action: () => toggleVideoWatched(videoId),
    });
  };

  const handleSetVideoTopicStatusWithFeedback = (topicId: string, status: VideoStudyStatus) => {
    const previousStatus: VideoStudyStatus = state.videoTopicStatuses?.[topicId] ?? 'nao_iniciado';
    if (previousStatus === status) return;
    setVideoTopicStatus(topicId, status);
    const label =
      status === 'assistido'
        ? 'Assunto marcado como assistido.'
        : status === 'em_andamento'
          ? 'Assunto marcado como em andamento.'
          : 'Assunto voltou para não iniciado.';
    notify(label, {
      label: 'Desfazer',
      action: () => setVideoTopicStatus(topicId, previousStatus),
    });
  };

  const handleToggleFavoriteWithFeedback = (formulaId: string) => {
    const wasFav = state.favoriteFormulaIds.includes(formulaId);
    toggleFavoriteFormula(formulaId);
    notify(wasFav ? 'Fórmula removida das favoritas.' : 'Fórmula salva nas favoritas.', {
      label: 'Desfazer',
      action: () => toggleFavoriteFormula(formulaId),
    });
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const completedStagesTotal =
    Object.values(state.mathStages).filter((s) => s.completed).length +
    Object.values(state.chemistryStages).filter((s) => s.completed).length +
    Object.values(state.physicsStages).filter((s) => s.completed).length;
  const totalStagesCount = MATH_TRACK.length + CHEMISTRY_TRACK.length + PHYSICS_TRACK.length;
  const overallStagePct = Math.round((completedStagesTotal / totalStagesCount) * 100);
  const totalAnsweredCount = state.attempts.length;
  const totalAccuracyPct =
    totalAnsweredCount > 0
      ? Math.round(
          (state.attempts.filter((a) => a.isCorrect).length / totalAnsweredCount) * 100
        )
      : null;

  if (!isHydrated || !driveSync.isAuthInitialized) {
    return (
      <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex items-center justify-center p-6">
        <div className="surface-card max-w-md w-full p-6 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
            <Cloud className="h-6 w-6 animate-pulse" aria-hidden="true" />
          </div>
          <h1 className="type-section-title">PetroLab</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Carregando seus estudos e verificando sincronização…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <a href="#conteudo-principal" className="skip-link">
        Ir para o conteúdo principal
      </a>

      <OfflineIndicator />

      {/* Top Bar enxuta em linha única */}
      <header className="sticky top-0 z-30 h-15 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)] lg:hidden cursor-pointer shrink-0"
            aria-label="Abrir menu de navegação"
          >
            <Menu className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)] cursor-pointer shrink-0"
            aria-label={sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            title={sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4.5 w-4.5" />
            ) : (
              <PanelLeftClose className="h-4.5 w-4.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-2 text-left cursor-pointer min-w-0 rounded-lg py-1 lg:hidden"
          >
            <img src="/icon.svg" alt="PetroLab" className="h-7 w-7 rounded-md shrink-0" />
            <span className="font-display text-base font-extrabold tracking-tight text-[var(--color-text)] whitespace-nowrap shrink-0">
              PetroLab
            </span>
          </button>

          <span className="text-[var(--color-border-strong)] lg:hidden" aria-hidden="true">
            /
          </span>
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="text-sm sm:text-base font-display font-bold text-[var(--color-text)] truncate">
              {currentNav.label}
            </span>
            <span className="hidden xl:inline text-xs text-[var(--color-text-muted)] font-mono tabular-nums whitespace-nowrap">
              · {completedStagesTotal}/{totalStagesCount} etapas
              {totalAccuracyPct !== null ? ` · ${totalAccuracyPct}% acertos` : ''}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleGlobalRestoreFile}
            className="hidden"
            aria-label="Selecionar arquivo JSON para restaurar progresso"
          />

          <PWAInstallButton />

          <button
            type="button"
            onClick={() => setShowBackupModal(true)}
            className="btn-secondary min-h-10 px-3 text-xs"
            aria-label="Abrir configurações de backup e sincronização automática Google Drive"
            title={
              driveSync.needsReconnect && !driveSync.isConnected && syncMetadata.fileId
                ? 'Sessão do Google expirada — clique para reconectar e retomar a sincronização automática'
                : 'Backup e sincronização automática com Google Drive'
            }
          >
            <Cloud
              className={`h-4 w-4 ${
                driveSync.syncSituation === 'conflito' ||
                driveSync.syncSituation === 'bloqueado_conta' ||
                driveSync.syncSituation === 'bloqueado_concorrencia' ||
                driveSync.syncSituation === 'erro'
                  ? 'text-[var(--color-error)]'
                  : driveSync.needsReconnect && !driveSync.isConnected && syncMetadata.fileId
                    ? 'text-[var(--color-warning)]'
                    : driveSync.syncSituation === 'verificando'
                      ? 'text-[var(--color-primary)] animate-pulse'
                      : driveSync.syncSituation === 'recuperando' ||
                          driveSync.syncSituation === 'pendente' ||
                          driveSync.syncSituation === 'offline'
                        ? 'text-[var(--color-warning)]'
                        : driveSync.syncSituation === 'sincronizado'
                          ? 'text-[var(--color-success)]'
                          : driveSync.isConnected
                            ? 'text-[var(--color-primary)]'
                            : 'text-[var(--color-text-muted)]'
              }`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Backup &amp; Drive</span>
            {(() => {
              if (
                driveSync.syncSituation === 'bloqueado_conta' ||
                driveSync.syncSituation === 'bloqueado_concorrencia' ||
                driveSync.syncSituation === 'conflito' ||
                driveSync.syncSituation === 'erro'
              ) {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-error)]">
                    · Atenção necessária
                  </span>
                );
              }
              if (driveSync.syncSituation === 'recuperando') {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-warning)]">
                    · Recuperando dados
                  </span>
                );
              }
              if (driveSync.syncSituation === 'offline') {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-warning)]">
                    · Aguardando conexão
                  </span>
                );
              }
              if (driveSync.syncSituation === 'verificando' || driveSync.syncSituation === 'pendente') {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-primary)]">
                    · Sincronizando
                  </span>
                );
              }
              if (driveSync.syncSituation === 'nao_vinculado' && driveSync.isConnected) {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-primary)]">
                    · Conectado
                  </span>
                );
              }
              if (driveSync.syncSituation === 'sincronizado') {
                return (
                  <span className="hidden md:inline font-semibold text-[var(--color-success)]">
                    · Sincronizado
                  </span>
                );
              }
              return null;
            })()}
          </button>

          {!driveSync.isConnected && (
            <button
              type="button"
              onClick={() => void driveSync.connectGoogle()}
              disabled={driveSync.isBusy}
              className="gsi-material-button !h-10 !min-h-10 !px-3 !text-xs shadow-xs"
              aria-label="Conectar com Google"
              title="Conectar com Google"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon !mr-2 !h-4 !w-4 !min-w-4">
                  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">Conectar com Google</span>
              </div>
            </button>
          )}

          <div ref={utilitiesMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setUtilitiesMenuOpen((open) => !open)}
              aria-expanded={utilitiesMenuOpen}
              aria-haspopup="menu"
              className="btn-secondary min-h-10 px-3 text-xs"
              aria-label="Abrir opções de backup e mapa do PDF"
            >
              <FileText className="h-4 w-4 text-[var(--color-text-muted)]" aria-hidden="true" />
              <span className="hidden sm:inline">Dados &amp; PDF</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[var(--color-text-muted)] transition-transform ${
                  utilitiesMenuOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {utilitiesMenuOpen && (
              <div
                role="menu"
                aria-label="Opções de dados e PDF"
                className="absolute right-0 mt-2 w-64 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 shadow-lg z-40"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUtilitiesMenuOpen(false);
                    setShowBackupModal(true);
                  }}
                  className="flex w-full min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                >
                  <Cloud className="h-4 w-4 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
                  <span>Backup &amp; Google Drive</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUtilitiesMenuOpen(false);
                    setShowPdfModal(true);
                  }}
                  className="flex w-full min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                >
                  <FileText className="h-4 w-4 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  <span>Mapa do PDF (119 páginas)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUtilitiesMenuOpen(false);
                    handleGlobalBackupDownload();
                  }}
                  className="flex w-full min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                >
                  <Download className="h-4 w-4 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
                  <span>Baixar backup JSON</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUtilitiesMenuOpen(false);
                    restoreInputRef.current?.click();
                  }}
                  className="flex w-full min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                >
                  <Upload className="h-4 w-4 text-[var(--color-secondary-vivid)] shrink-0" aria-hidden="true" />
                  <span>Restaurar backup JSON</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            className="btn-secondary min-h-10 px-3 text-xs"
            aria-label="Configurar perfil do estudante"
          >
            <User className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
            <span className="hidden sm:inline max-w-28 truncate">
              {state.profile?.name || 'Estudante'}
            </span>
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Menu Lateral Recolhível Navy (#14213D) — Desktop */}
        <aside
          className={`hidden lg:flex lg:flex-col lg:border-r lg:border-[var(--color-sidebar-border)] lg:bg-[var(--color-sidebar-bg)] lg:text-[var(--color-sidebar-text)] lg:shrink-0 transition-[width] duration-200 ${
            sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-[264px]'
          }`}
        >
          {/* Identidade PetroLab no topo da sidebar */}
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className={`flex items-center gap-3 border-b border-[var(--color-sidebar-border)] px-4 py-3.5 text-left cursor-pointer hover:bg-[var(--color-sidebar-surface)] transition ${
              sidebarCollapsed ? 'justify-center px-2' : ''
            }`}
          >
            <img src="/icon.svg" alt="PetroLab" className="h-8 w-8 rounded-lg shrink-0" />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="font-display text-base font-extrabold tracking-tight text-white leading-tight">
                  PetroLab
                </p>
                <p className="truncate text-[11px] font-medium text-[var(--color-sidebar-muted)]">
                  Mat, Quím &amp; Fís · Petrobras/Transpetro
                </p>
              </div>
            )}
          </button>

          <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4" aria-label="Menu principal">
            {NAV_GROUPS.map((group) => {
              const items = NAV_ITEMS.filter((i) => i.group === group.id);
              return (
                <div key={group.id} className="space-y-1">
                  {!sidebarCollapsed && (
                    <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--color-sidebar-muted)]">
                      {group.title}
                    </p>
                  )}
                  {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    const activeAccent =
                      item.accent === 'math'
                        ? 'text-violet-300'
                        : item.accent === 'chem'
                          ? 'text-teal-300'
                          : item.accent === 'phys'
                            ? 'text-blue-300'
                            : item.accent === 'cyan'
                              ? 'text-cyan-300'
                              : 'text-white';

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        title={sidebarCollapsed ? item.label : undefined}
                        className={`flex w-full min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-left text-[13.5px] transition cursor-pointer ${
                          sidebarCollapsed ? 'justify-center px-2' : ''
                        } ${
                          isActive
                            ? 'bg-[var(--color-sidebar-active)] text-white font-semibold'
                            : 'text-[var(--color-sidebar-text)]/85 hover:bg-[var(--color-sidebar-surface)] hover:text-white'
                        }`}
                      >
                        <Icon
                          className={`h-4.5 w-4.5 shrink-0 ${
                            isActive ? activeAccent : 'text-[var(--color-sidebar-muted)]'
                          }`}
                          aria-hidden="true"
                        />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          {/* Resumo Real do Estudante no rodapé da Sidebar */}
          {!sidebarCollapsed && (
            <div className="border-t border-[var(--color-sidebar-border)] p-3.5">
              <div className="rounded-xl border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-surface)] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white truncate">
                    {state.profile?.name || 'Estudante PetroLab'}
                  </span>
                  <span className="font-mono font-bold text-cyan-300 tabular-nums shrink-0">
                    {overallStagePct}%
                  </span>
                </div>
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-[#14213d]"
                  role="progressbar"
                  aria-valuenow={overallStagePct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Progresso geral das etapas"
                >
                  <div
                    className="h-full rounded-full bg-cyan-400 transition-[width] duration-300"
                    style={{ width: `${overallStagePct}%` }}
                  />
                </div>
                <p className="text-[11px] text-[var(--color-sidebar-muted)] tabular-nums leading-snug">
                  {completedStagesTotal}/{totalStagesCount} etapas · {totalAnsweredCount} questões
                  {totalAccuracyPct !== null ? ` (${totalAccuracyPct}% acerto)` : ''}
                </p>
              </div>
            </div>
          )}
        </aside>

        {/* Drawer Mobile Navy (#14213D) com alvos de toque >= 44px */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu de navegação">
            <div
              className="fixed inset-0 bg-slate-950/60"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-10 flex w-76 max-w-[85vw] flex-col bg-[var(--color-sidebar-bg)] text-[var(--color-sidebar-text)] shadow-xl">
              <div className="flex items-center justify-between border-b border-[var(--color-sidebar-border)] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <img src="/icon.svg" alt="PetroLab" className="h-7 w-7 rounded-md" />
                  <div>
                    <span className="font-display text-base font-extrabold text-white block leading-tight">
                      PetroLab
                    </span>
                    <span className="text-[11px] text-[var(--color-sidebar-muted)]">
                      {completedStagesTotal}/{totalStagesCount} etapas concluídas
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--color-sidebar-muted)] hover:bg-[var(--color-sidebar-surface)] hover:text-white cursor-pointer"
                  aria-label="Fechar menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 space-y-4 overflow-y-auto p-3" aria-label="Menu móvel">
                {NAV_GROUPS.map((group) => {
                  const items = NAV_ITEMS.filter((i) => i.group === group.id);
                  return (
                    <div key={group.id} className="space-y-1">
                      <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--color-sidebar-muted)]">
                        {group.title}
                      </p>
                      {items.map((item) => {
                        const Icon = item.icon;
                        const isActive = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleNavigate(item.id)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`flex w-full min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm cursor-pointer ${
                              isActive
                                ? 'bg-[var(--color-sidebar-active)] font-semibold text-white'
                                : 'text-[var(--color-sidebar-text)]/85 hover:bg-[var(--color-sidebar-surface)]'
                            }`}
                          >
                            <Icon
                              className={`h-4.5 w-4.5 shrink-0 ${
                                isActive ? 'text-cyan-300' : 'text-[var(--color-sidebar-muted)]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </nav>
              <div className="border-t border-[var(--color-sidebar-border)] p-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleGlobalBackupDownload();
                    setMobileMenuOpen(false);
                  }}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-surface)] px-2.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="h-4 w-4 text-teal-300" aria-hidden="true" />
                  <span>Backup JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[var(--color-sidebar-border)] bg-[var(--color-sidebar-surface)] px-2.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Upload className="h-4 w-4 text-blue-300" aria-hidden="true" />
                  <span>Restaurar</span>
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Área Principal + Rodapé Organizado */}
        <div className="flex flex-1 flex-col min-w-0">
          <main id="conteudo-principal" className="flex-1 p-4 sm:p-6 lg:p-8">
            {storageWarning && (
              <div
                role="alert"
                className="mx-auto mb-4 flex max-w-6xl items-center justify-between gap-3 rounded-xl border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] px-4 py-3 text-xs font-medium text-[var(--color-warning-text)]"
              >
                <span>{storageWarning}</span>
                <button
                  type="button"
                  onClick={dismissStorageWarning}
                  className="rounded-md px-2 py-1 font-semibold hover:bg-amber-200/50 cursor-pointer shrink-0"
                >
                  Dispensar
                </button>
              </div>
            )}

            <div key={activeTab} className="mx-auto max-w-6xl animate-view-enter">
              {activeTab === 'dashboard' && (
                <DashboardView
                  state={state}
                  onNavigate={handleNavigate}
                  onOpenStage={handleOpenStage}
                  onSetExamFocus={setExamFocus}
                />
              )}

              {activeTab === 'atlas' && (
                <KnowledgeAtlasView
                  state={state}
                  onOpenStage={handleOpenStage}
                  onNavigate={handleNavigate}
                />
              )}

              {activeTab === 'exam-bridge' && (
                <IndustrialBridgeView
                  examFocus={state.examFocus ?? 'ambas'}
                  completedBridgeIds={state.completedBridgeIds ?? []}
                  onSetExamFocus={setExamFocus}
                  onToggleBridgeCompleted={(id) => {
                    toggleBridgeCompleted(id);
                    notify('Progresso da Ponte Industrial atualizado.');
                  }}
                  onNavigate={handleNavigate}
                  onOpenStage={handleOpenStage}
                />
              )}

              {activeTab === 'mathematics' && (
                <TrackView
                  discipline="matematica"
                  state={state}
                  initialStageNumber={mathStageJump}
                  onMarkSubtopicStudied={(d, s, sub) => {
                    markSubtopicStudied(d, s, sub);
                    notify('Subtópico marcado como estudado.');
                  }}
                  onCompleteDiagnostic={completeDiagnostic}
                  onCompleteMathInitialDiagnostic={completeMathInitialDiagnostic}
                  onUnlockStage={unlockStage}
                  onRecordAttempt={recordQuestionAttempt}
                  onRegisterGenerated={registerGeneratedQuestions}
                  onSubmitEvaluation={submitStageEvaluation}
                />
              )}

              {activeTab === 'chemistry' && (
                <TrackView
                  discipline="quimica"
                  state={state}
                  initialStageNumber={chemStageJump}
                  onMarkSubtopicStudied={(d, s, sub) => {
                    markSubtopicStudied(d, s, sub);
                    notify('Subtópico marcado como estudado.');
                  }}
                  onCompleteDiagnostic={completeDiagnostic}
                  onUnlockStage={unlockStage}
                  onRecordAttempt={recordQuestionAttempt}
                  onRegisterGenerated={registerGeneratedQuestions}
                  onSubmitEvaluation={submitStageEvaluation}
                />
              )}

              {activeTab === 'physics' && (
                <TrackView
                  discipline="fisica"
                  state={state}
                  initialStageNumber={physStageJump}
                  onMarkSubtopicStudied={(d, s, sub) => {
                    markSubtopicStudied(d, s, sub);
                    notify('Subtópico marcado como estudado.');
                  }}
                  onCompleteDiagnostic={completeDiagnostic}
                  onUnlockStage={unlockStage}
                  onRecordAttempt={recordQuestionAttempt}
                  onRegisterGenerated={registerGeneratedQuestions}
                  onSubmitEvaluation={submitStageEvaluation}
                />
              )}

              {activeTab === 'periodic-table' && (
                <PeriodicTableView
                  learningStats={state.periodicLearningStats}
                  onRecordPeriodicLearning={recordPeriodicLearning}
                />
              )}

              {activeTab === 'lab' && <VirtualLabView />}

              {activeTab === 'questions' && (
                <QuestionBankView state={state} onRecordAttempt={recordQuestionAttempt} />
              )}

              {activeTab === 'videos' && (
                <VideosView
                  watchedVideoIds={state.watchedVideoIds}
                  videoTopicStatuses={state.videoTopicStatuses ?? {}}
                  onToggleWatched={handleToggleVideoWithFeedback}
                  onSetTopicStatus={handleSetVideoTopicStatusWithFeedback}
                />
              )}

              {activeTab === 'formulas' && (
                <FormulasView
                  favoriteFormulaIds={state.favoriteFormulaIds}
                  onToggleFavorite={handleToggleFavoriteWithFeedback}
                />
              )}

              {activeTab === 'maps' && (
                <VisualMapsView onOpenStage={handleOpenStage} />
              )}

              {activeTab === 'correlations' && (
                <CorrelationsDashboardView
                  state={state}
                  onNavigate={handleNavigate}
                  onOpenStage={handleOpenStage}
                />
              )}

              {activeTab === 'performance' && (
                <PerformanceView
                  state={state}
                  onOpenStage={handleOpenStage}
                  onResetProgress={async () => {
                    const res = await resetProgressWithConfirm();
                    if (res.ok) {
                      notify('Progresso reiniciado com snapshot de segurança.');
                    } else {
                      notify(res.error || 'Reset abortado: progresso preservado.');
                    }
                    return res;
                  }}
                />
              )}
            </div>
          </main>

          <footer className="border-t border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-4 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-6xl flex-col gap-2 text-xs text-[var(--color-text-muted)] sm:flex-row sm:items-center sm:justify-between">
              <p>
                <strong className="font-semibold text-[var(--color-text)]">PetroLab</strong> · Nivelamento em Matemática Básica, Química e Física (Petrobras / Transpetro)
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => handleNavigate('dashboard')}
                  className="hover:text-[var(--color-text)] underline-offset-4 hover:underline cursor-pointer"
                >
                  Painel
                </button>
                <button
                  type="button"
                  onClick={() => setShowPdfModal(true)}
                  className="hover:text-[var(--color-text)] underline-offset-4 hover:underline cursor-pointer"
                >
                  Mapa do PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowBackupModal(true)}
                  className="hover:text-[var(--color-text)] underline-offset-4 hover:underline cursor-pointer"
                >
                  Backup &amp; Google Drive
                </button>
              </div>
            </div>
          </footer>
        </div>
      </div>

      {/* Toast de feedback imediato + desfazer */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl border border-slate-700 bg-[var(--color-surface-dark)] px-4 py-3 text-xs font-medium text-white shadow-lg"
        >
          <CheckCircle2 className="h-4 w-4 text-teal-400 shrink-0" aria-hidden="true" />
          <span>{toast.message}</span>
          {toast.undoLabel && toast.onUndo && (
            <button
              type="button"
              onClick={() => {
                toast.onUndo?.();
                setToast(null);
              }}
              className="rounded-md bg-slate-800 px-2.5 py-1 font-semibold text-teal-300 hover:bg-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              {toast.undoLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-300 hover:text-white cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Modal de Rastreabilidade do PDF Base */}
      {showPdfModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pdf-modal-title"
        >
          <div className="surface-card max-h-[88vh] w-full max-w-3xl overflow-y-auto p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
              <div>
                <p className="text-xs font-semibold text-[var(--color-primary)]">
                  Rastreabilidade Pedagógica
                </p>
                <h3 id="pdf-modal-title" className="type-section-title mt-0.5">
                  Mapeamento do PDF &ldquo;Mapas Transpetro Reta Final 2026&rdquo; (119 páginas)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPdfModal(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)] cursor-pointer"
                aria-label="Fechar mapa do PDF"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-primary-border)] bg-[var(--color-primary-soft)] p-3.5 text-xs">
              <p className="text-[var(--color-text)] font-medium">
                As 81 páginas técnicas e de revisão (Módulos 03–10) estão extraídas para consulta rápida com zoom.
              </p>
              <button
                type="button"
                onClick={() => {
                  setShowPdfModal(false);
                  handleNavigate('maps');
                }}
                className="btn-primary"
              >
                <Images className="h-4 w-4" aria-hidden="true" />
                <span>Abrir Galeria dos 81 Mapas</span>
              </button>
            </div>

            <div className="mt-4 space-y-5 text-sm text-[var(--color-text-secondary)]">
              <div className="rounded-lg border border-[var(--color-math-border)] bg-[var(--color-math-soft)] p-3 text-xs text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-math)]">Nota sobre Matemática Básica (M1–M5):</strong> Os 5 módulos
                de Matemática Básica funcionam como pré-requisito estruturado de cálculo antes de Química (Q1–Q8) e Física
                (F1–F9). As 81 páginas visuais extraídas do PDF base cobrem os Módulos 03–10 de Química e Física.
              </div>

              <div>
                <h4 className="font-display text-sm font-bold text-[var(--color-primary)] mb-2">
                  Trilha de Química (8 Etapas vs PDF p. 88–106 e Refino p. 108–111)
                </h4>
                <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)]">
                  {CHEMISTRY_TRACK.map((s) => (
                    <li key={s.id} className="p-3 text-xs">
                      <p className="font-semibold text-[var(--color-text)]">
                        Etapa {s.stageNumber}: {s.title} ·{' '}
                        <span className="font-mono text-[var(--color-primary)]">{s.pdfPages}</span>
                      </p>
                      <p className="mt-1 text-[var(--color-text-muted)] leading-relaxed">
                        {s.pdfComparisonNote}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h4 className="font-display text-sm font-bold text-[var(--color-secondary)] mb-2">
                  Trilha de Física (9 Etapas vs PDF Módulos 03, 04, 05, 08 e 10)
                </h4>
                <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)]">
                  {PHYSICS_TRACK.map((s) => (
                    <li key={s.id} className="p-3 text-xs">
                      <p className="font-semibold text-[var(--color-text)]">
                        Etapa {s.stageNumber}: {s.title} ·{' '}
                        <span className="font-mono text-[var(--color-secondary)]">{s.pdfPages}</span>
                      </p>
                      <p className="mt-1 text-[var(--color-text-muted)] leading-relaxed">
                        {s.pdfComparisonNote}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Perfil Local do Estudante */}
      {showProfileModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-modal-title"
        >
          <form
            onSubmit={handleSaveProfile}
            className="surface-card w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="profile-modal-title" className="type-section-title">
                  Perfil Local do Estudante
                </h3>
                <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                  Opcional. Personaliza o painel e permanece salvo apenas no seu dispositivo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                aria-label="Fechar perfil"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold text-[var(--color-text-secondary)]">
                  Seu nome (opcional)
                </span>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="Ex.: Carlos Silva"
                  className="input-control mt-1.5"
                />
              </label>
              <label className="block">
                <span className="font-semibold text-[var(--color-text-secondary)]">
                  Objetivo / Concurso
                </span>
                <input
                  type="text"
                  value={profileTarget}
                  onChange={(e) => setProfileTarget(e.target.value)}
                  className="input-control mt-1.5"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="btn-secondary"
              >
                Cancelar
              </button>
              <button type="submit" className="btn-primary">
                Salvar perfil
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de Configurações de Backup e Google Drive */}
      {showBackupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-sync-section-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !driveSync.isBusy) {
              setShowBackupModal(false);
            }
          }}
        >
          <div className="surface-card max-h-[90vh] w-full max-w-4xl overflow-y-auto p-5 sm:p-6 shadow-xl">
            <DriveSyncPanel
              embedded
              onClose={() => {
                if (!driveSync.isBusy) setShowBackupModal(false);
              }}
              syncMetadata={syncMetadata}
              syncSituation={driveSync.syncSituation}
              localHash={localHash}
              hasPendingChanges={hasPendingChanges}
              localPersistenceConfirmed={localPersistenceConfirmed}
              outboxItems={outboxItems}
              accountBlockedReason={driveSync.accountBlockedReason}
              concurrencyBlockedReason={driveSync.concurrencyBlockedReason}
              isConnected={driveSync.isConnected}
              needsReconnect={driveSync.needsReconnect}
              googleUserEmail={driveSync.googleUser?.email ?? null}
              isBusy={driveSync.isBusy}
              busyLabel={driveSync.busyLabel}
              statusFeedback={driveSync.statusFeedback}
              autosaveCountdownLabel={driveSync.autosaveCountdownLabel}
              snapshots={snapshots}
              onConnectGoogle={driveSync.connectGoogle}
              onLinkOfficialFile={driveSync.linkOfficialFile}
              onSyncNow={driveSync.syncNow}
              onRestoreBackup={driveSync.requestRestoreFromDrive}
              onDisconnectGoogle={driveSync.disconnectGoogle}
              onToggleAutoSync={driveSync.toggleAutoSync}
              onExportJSON={async () => {
                const json = await exportBackupJSON();
                notify('Backup JSON gerado com verificação SHA-256.');
                return json;
              }}
              onImportJSON={async (json) => {
                const res = await importBackupJSON(json);
                if (res.ok) notify('Backup restaurado e validado com sucesso.');
                return res;
              }}
              onRestoreLocalSnapshot={async (snapState) => {
                const res = await restoreSnapshot(snapState);
                if (res.ok) {
                  notify('Snapshot local restaurado.');
                } else {
                  notify(res.error || 'Falha ao salvar snapshot de segurança.');
                }
                return res;
              }}
            />
          </div>
        </div>
      )}

      <DriveSyncModal
        modalState={driveSync.modalState}
        localState={state}
        isBusy={driveSync.isBusy}
        onClose={() => {
          if (!driveSync.isBusy) {
            if (driveSync.modalState?.kind === 'auth_prompt') {
              driveSync.dismissAuthPrompt();
            } else {
              driveSync.setModalState(null);
            }
          }
        }}
        onConnectGoogle={driveSync.connectGoogle}
        onDismissAuthPrompt={driveSync.dismissAuthPrompt}
        onBindFile={driveSync.bindSpecificFile}
        onPickWithGooglePicker={driveSync.pickFileWithGooglePicker}
        onRequestCreateOfficial={driveSync.requestCreateOfficialFile}
        onConfirmCreateOfficial={driveSync.confirmCreateOfficialFile}
        onConfirmPush={driveSync.confirmPushToDrive}
        onConfirmRestore={driveSync.confirmRestoreFromDrive}
        onResolveConflict={driveSync.resolveConflict}
      />
    </div>
  );
}
