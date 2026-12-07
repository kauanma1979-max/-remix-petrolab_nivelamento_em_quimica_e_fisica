import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  ExternalLink,
  FlaskConical,
  GitBranch,
  HelpCircle,
  Images,
  Lock,
  Maximize2,
  Minimize2,
  Network,
  PlaySquare,
  RotateCcw,
  Search,
  Unlock,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { FORMULA_LIBRARY } from '../data/formulas';
import { MATH_TRACK } from '../data/mathTrack';
import { getMapsForStage } from '../data/pdfMaps';
import { PHYSICS_TRACK } from '../data/physicsTrack';
import { ALL_QUESTIONS } from '../data/questionBank';
import { VIDEO_RESOURCES } from '../data/videos';
import { Discipline, StageContent, StudentProgressState, TabId } from '../types';
import { formatScienceNotation } from '../utils/scienceText';
import { LightboxMapItem, MapLightboxModal } from './MapLightboxModal';
import { PackedMapImage } from './PackedMapImage';

interface KnowledgeAtlasViewProps {
  state: StudentProgressState;
  onOpenStage: (discipline: Discipline, stageNumber: number) => void;
  onNavigate: (tab: TabId) => void;
}

type AtlasFilter = 'all' | Discipline;
type StatusFilter = 'all' | 'completed' | 'unlocked' | 'review' | 'locked';

interface SelectedNode {
  discipline: Discipline;
  stageNumber: number;
  subtopicId?: string;
}

export function KnowledgeAtlasView({
  state,
  onOpenStage,
  onNavigate,
}: KnowledgeAtlasViewProps) {
  const [discFilter, setDiscFilter] = useState<AtlasFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [zoom, setZoom] = useState<number>(1);
  const [expandedMath, setExpandedMath] = useState<boolean>(true);
  const [expandedChem, setExpandedChem] = useState<boolean>(true);
  const [expandedPhys, setExpandedPhys] = useState<boolean>(true);
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({
    'matematica-1': true,
    'quimica-1': true,
    'fisica-1': true,
  });
  const [selected, setSelected] = useState<SelectedNode>({
    discipline: 'matematica',
    stageNumber: 1,
  });
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Panning state with mouse drag on desktop canvas
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number }>({
    active: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });

  const allStages = useMemo(() => {
    const mapStage = (stage: StageContent) => {
      const progMap =
        stage.discipline === 'matematica'
          ? state.mathStages
          : stage.discipline === 'quimica'
            ? state.chemistryStages
            : state.physicsStages;
      const prog = progMap[stage.stageNumber];
      const unlocked = prog?.unlocked ?? stage.stageNumber === 1;
      const completed = prog?.completed ?? false;

      const subStats = stage.subtopics.map((sub) => {
        const stat = state.subtopicStats[sub.id];
        return {
          ...sub,
          stat,
          isStudied:
            Boolean(prog?.studiedSubtopics.includes(sub.id)) ||
            Boolean(stat && stat.status !== 'nao_iniciado'),
          isMastered: stat?.status === 'dominado',
          needsReview: stat?.status === 'em_revisao',
        };
      });

      const hasReview = subStats.some((s) => s.needsReview);
      const maps = getMapsForStage(stage.discipline, stage.stageNumber);
      const formulas = FORMULA_LIBRARY.filter(
        (f) => f.discipline === stage.discipline && f.stageNumber === stage.stageNumber
      );
      const videos = VIDEO_RESOURCES.filter(
        (v) => v.discipline === stage.discipline && v.stageNumber === stage.stageNumber
      );
      const questions = ALL_QUESTIONS.filter(
        (q) => q.discipline === stage.discipline && q.stageNumber === stage.stageNumber
      );

      const stageAttempts = state.attempts.filter(
        (a) => a.discipline === stage.discipline && a.stageNumber === stage.stageNumber
      );
      const stageAccuracy =
        stageAttempts.length > 0
          ? Math.round(
              (stageAttempts.filter((a) => a.isCorrect).length / stageAttempts.length) * 100
            )
          : null;

      return {
        stage,
        key: `${stage.discipline}-${stage.stageNumber}`,
        code: `${stage.discipline === 'matematica' ? 'M' : stage.discipline === 'quimica' ? 'Q' : 'F'}${stage.stageNumber}`,
        unlocked,
        completed,
        hasReview,
        prog,
        subStats,
        maps,
        formulas,
        videos,
        watchedVideosCount: videos.filter((v) => state.watchedVideoIds.includes(v.id)).length,
        questions,
        stageAccuracy,
        attemptsCount: stageAttempts.length,
      };
    };

    return {
      matematica: MATH_TRACK.map(mapStage),
      quimica: CHEMISTRY_TRACK.map(mapStage),
      fisica: PHYSICS_TRACK.map(mapStage),
    };
  }, [state]);

  const filterMatches = (item: (typeof allStages.quimica)[number]) => {
    if (statusFilter === 'completed' && !item.completed) return false;
    if (statusFilter === 'unlocked' && (!item.unlocked || item.completed)) return false;
    if (statusFilter === 'review' && !item.hasReview) return false;
    if (statusFilter === 'locked' && item.unlocked) return false;

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const inStage =
        item.stage.title.toLowerCase().includes(q) ||
        item.stage.subtitle.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q);
      const inSub = item.subStats.some((s) => s.title.toLowerCase().includes(q));
      if (!inStage && !inSub) return false;
    }
    return true;
  };

  const visibleMath = useMemo(
    () => (discFilter === 'all' || discFilter === 'matematica' ? allStages.matematica.filter(filterMatches) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allStages.matematica, discFilter, statusFilter, search]
  );

  const visibleChem = useMemo(
    () => (discFilter === 'all' || discFilter === 'quimica' ? allStages.quimica.filter(filterMatches) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allStages.quimica, discFilter, statusFilter, search]
  );

  const visiblePhys = useMemo(
    () => (discFilter === 'all' || discFilter === 'fisica' ? allStages.fisica.filter(filterMatches) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allStages.fisica, discFilter, statusFilter, search]
  );

  const selectedStageItem = useMemo(() => {
    const list =
      selected.discipline === 'matematica'
        ? allStages.matematica
        : selected.discipline === 'quimica'
          ? allStages.quimica
          : allStages.fisica;
    return list.find((s) => s.stage.stageNumber === selected.stageNumber) ?? allStages.matematica[0];
  }, [allStages, selected]);

  const selectedSubtopicItem = useMemo(() => {
    if (!selected.subtopicId) return null;
    return selectedStageItem.subStats.find((s) => s.id === selected.subtopicId) ?? null;
  }, [selectedStageItem, selected.subtopicId]);

  const inspectorLightboxItems: LightboxMapItem[] = useMemo(
    () =>
      selectedStageItem.maps.map((m) => ({
        id: `atlas-map-${m.pageNumber}`,
        pageNumber: m.pageNumber,
        title: m.title,
        subtitle: m.subtitle,
        moduleLabel: `${m.moduleCode} · ${m.moduleTitle}`,
        packedPageNumber: m.pageNumber,
        downloadName: `petrolab-mapa-p${String(m.pageNumber).padStart(3, '0')}.jpg`,
        stageLinks: m.stageLinks,
      })),
    [selectedStageItem.maps]
  );

  const toggleStageExpand = (key: string) => {
    setExpandedStages((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    [...allStages.matematica, ...allStages.quimica, ...allStages.fisica].forEach((s) => {
      next[s.key] = true;
    });
    setExpandedMath(true);
    setExpandedChem(true);
    setExpandedPhys(true);
    setExpandedStages(next);
  };

  const collapseAll = () => {
    setExpandedStages({});
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input, select')) return;
    const el = viewportRef.current;
    if (!el) return;
    panStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!panStateRef.current.active || !viewportRef.current) return;
    const dx = e.clientX - panStateRef.current.startX;
    const dy = e.clientY - panStateRef.current.startY;
    viewportRef.current.scrollLeft = panStateRef.current.scrollLeft - dx;
    viewportRef.current.scrollTop = panStateRef.current.scrollTop - dy;
  };

  const stopPan = () => {
    panStateRef.current.active = false;
  };

  const totalCompleted =
    allStages.matematica.filter((s) => s.completed).length +
    allStages.quimica.filter((s) => s.completed).length +
    allStages.fisica.filter((s) => s.completed).length;
  const totalReview =
    allStages.matematica.filter((s) => s.hasReview).length +
    allStages.quimica.filter((s) => s.hasReview).length +
    allStages.fisica.filter((s) => s.hasReview).length;

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Controles do Atlas */}
      <section className="surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="type-eyebrow text-[var(--color-cyan-text)] flex items-center gap-1.5">
              <Network className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Arquitetura Curricular Conectada</span>
            </p>
            <h1 className="type-page-title mt-1">
              Atlas Interativo de Conhecimento
            </h1>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              Explore a hierarquia completa <strong>Base Matemática → Química → Física → Ponte dos Editais</strong>, filtre por status e clique em qualquer nó para abrir o inspetor lateral.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="surface-inset px-3 py-2 font-mono tabular-nums">
              <span className="text-[var(--color-text-muted)]">Domínio: </span>
              <strong className="text-[var(--color-success)]">{totalCompleted}/22 etapas</strong>
            </div>
            <div className="surface-inset px-3 py-2 font-mono tabular-nums">
              <span className="text-[var(--color-text-muted)]">Em revisão: </span>
              <strong className="text-[var(--color-warning)]">{totalReview} etapa(s)</strong>
            </div>
          </div>
        </div>

        {/* Barra de Filtros, Busca e Zoom */}
        <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--color-border)] pt-4 lg:grid-cols-12">
          <div className="relative lg:col-span-4">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar tema, fórmula ou subtópico..."
              aria-label="Buscar tema ou subtópico no Atlas"
              className="input-control pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 lg:col-span-4">
            {(
              [
                { id: 'all', label: 'Todas (22)' },
                { id: 'matematica', label: 'Mat (5)' },
                { id: 'quimica', label: 'Quím (8)' },
                { id: 'fisica', label: 'Fís (9)' },
              ] as const
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDiscFilter(d.id)}
                className={`min-h-10 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  discFilter === d.id
                    ? d.id === 'matematica'
                      ? 'border-[var(--color-math)] bg-[var(--color-math)] text-white'
                      : d.id === 'fisica'
                        ? 'border-[var(--color-secondary)] bg-[var(--color-secondary)] text-white'
                        : d.id === 'quimica'
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-white'
                          : 'border-[var(--color-sidebar-bg)] bg-[var(--color-sidebar-bg)] text-white'
                    : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                }`}
              >
                {d.label}
              </button>
            ))}

            <select
              aria-label="Filtrar etapas por status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="input-control !w-auto !min-h-10 text-xs font-semibold"
            >
              <option value="all">Todos os status</option>
              <option value="unlocked">Disponíveis agora</option>
              <option value="completed">Concluídas (≥ 80%)</option>
              <option value="review">Com revisão pendente</option>
              <option value="locked">Bloqueadas</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-start gap-1.5 lg:col-span-4 lg:justify-end">
            <button
              type="button"
              onClick={expandAll}
              className="btn-secondary !min-h-10 !px-2.5 text-xs"
              title="Expandir todos os subtópicos"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Expandir</span>
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="btn-secondary !min-h-10 !px-2.5 text-xs"
              title="Recolher subtópicos"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Recolher</span>
            </button>

            <div className="inline-flex items-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)]">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.15).toFixed(2)))}
                className="inline-flex h-10 w-9 items-center justify-center text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)] cursor-pointer rounded-l-lg"
                aria-label="Reduzir zoom do mapa"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="px-2 font-mono text-xs font-semibold text-[var(--color-text)] tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.45, +(z + 0.15).toFixed(2)))}
                className="inline-flex h-10 w-9 items-center justify-center text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)] cursor-pointer"
                aria-label="Aumentar zoom do mapa"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  if (viewportRef.current) {
                    viewportRef.current.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
                  }
                }}
                className="inline-flex h-10 w-9 items-center justify-center border-l border-[var(--color-border)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] cursor-pointer rounded-r-lg"
                aria-label="Resetar zoom e posição"
                title="Resetar visualização"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Legenda acessível (Ícone + Texto) */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--color-text-muted)]">
          <span className="inline-flex items-center gap-1.5 text-[var(--color-success)] font-medium">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Concluída (≥80%)
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--color-primary)] font-medium">
            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
            Disponível (Química)
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--color-secondary-vivid)] font-medium">
            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
            Disponível (Física)
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--color-warning)] font-medium">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Revisão recomendada
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Bloqueada (pré-requisito)
          </span>
        </div>
      </section>

      {/* Canvas do Atlas + Inspetor Lateral */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Área do Grafo Hierárquico Interativo */}
        <section className="surface-card xl:col-span-8 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface-muted)] px-4 py-2.5 text-xs text-[var(--color-text-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Compass className="h-3.5 w-3.5 text-[var(--color-cyan-text)]" aria-hidden="true" />
              <span>Arraste o painel ou role para explorar os ramos · Clique em qualquer etapa ou subtópico</span>
            </span>
            {(search || statusFilter !== 'all' || discFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setDiscFilter('all');
                }}
                className="font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
              >
                Limpar filtros
              </button>
            )}
          </div>

          <div
            ref={viewportRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={stopPan}
            onMouseLeave={stopPan}
            className="relative max-h-[680px] overflow-auto bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:20px_20px] p-4 sm:p-6 cursor-grab active:cursor-grabbing"
          >
            <div
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
                width: zoom < 1 ? `${100 / zoom}%` : '100%',
              }}
              className="space-y-6 transition-transform duration-150"
            >
              {/* Nó Raiz PetroLab */}
              <div className="inline-flex items-center gap-3 rounded-xl border border-[#263a62] bg-[#14213d] px-4 py-3 text-white shadow-sm">
                <img src="/icon.svg" alt="" className="h-7 w-7 rounded-md shrink-0" />
                <div>
                  <p className="font-display text-sm font-bold leading-tight">
                    Núcleo Científico PetroLab · Petrobras &amp; Transpetro
                  </p>
                  <p className="text-xs text-slate-300 tabular-nums">
                    22 Etapas (M1–M5, Q1–Q8, F1–F9) · {Object.keys(state.subtopicStats).length} Subtópicos · 81 Mapas do PDF
                  </p>
                </div>
              </div>

              {visibleMath.length === 0 && visibleChem.length === 0 && visiblePhys.length === 0 ? (
                <div className="surface-card p-8 text-center">
                  <p className="font-semibold text-[var(--color-text)]">
                    Nenhuma etapa encontrada para o filtro atual.
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Ajuste a busca ou restaure a visualização completa do Atlas.
                  </p>
                </div>
              ) : (
                <div className="space-y-6 pl-2 sm:pl-5 border-l-2 border-[var(--color-border-strong)]">
                  {/* RAMO MATEMÁTICA BÁSICA */}
                  {visibleMath.length > 0 && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setExpandedMath((e) => !e)}
                        className="inline-flex items-center gap-2.5 rounded-xl border border-[var(--color-math-border)] bg-[var(--color-math-soft)] px-4 py-2.5 text-left transition hover:border-[var(--color-math)] cursor-pointer"
                      >
                        {expandedMath ? (
                          <ChevronDown className="h-4 w-4 text-[var(--color-math)]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[var(--color-math)]" />
                        )}
                        <Calculator className="h-4.5 w-4.5 text-[var(--color-math)]" aria-hidden="true" />
                        <span className="font-display text-sm font-bold text-[var(--color-math)]">
                          Base Recomendada: Matemática Básica ({visibleMath.length}/5)
                        </span>
                      </button>

                      {expandedMath && (
                        <div className="space-y-3 pl-3 sm:pl-6 border-l-2 border-[var(--color-math-border)]">
                          {visibleMath.map((item) => (
                            <AtlasStageBranch
                              key={item.key}
                              item={item}
                              isExpanded={Boolean(expandedStages[item.key] || search.trim())}
                              isSelected={
                                selected.discipline === item.stage.discipline &&
                                selected.stageNumber === item.stage.stageNumber
                              }
                              selectedSubtopicId={selected.subtopicId}
                              onToggleExpand={() => toggleStageExpand(item.key)}
                              onSelectStage={() =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                })
                              }
                              onSelectSubtopic={(subId) =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                  subtopicId: subId,
                                })
                              }
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* RAMO QUÍMICA */}
                  {visibleChem.length > 0 && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setExpandedChem((e) => !e)}
                        className="inline-flex items-center gap-2.5 rounded-xl border border-[var(--color-primary-border)] bg-[var(--color-primary-soft)] px-4 py-2.5 text-left transition hover:border-[var(--color-primary)] cursor-pointer"
                      >
                        {expandedChem ? (
                          <ChevronDown className="h-4 w-4 text-[var(--color-primary)]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[var(--color-primary)]" />
                        )}
                        <FlaskConical className="h-4.5 w-4.5 text-[var(--color-primary)]" aria-hidden="true" />
                        <span className="font-display text-sm font-bold text-[var(--color-primary)]">
                          Disciplina: Química Fundamental &amp; Processos ({visibleChem.length}/8)
                        </span>
                      </button>

                      {expandedChem && (
                        <div className="space-y-3 pl-3 sm:pl-6 border-l-2 border-[var(--color-primary-border)]">
                          {visibleChem.map((item) => (
                            <AtlasStageBranch
                              key={item.key}
                              item={item}
                              isExpanded={Boolean(expandedStages[item.key] || search.trim())}
                              isSelected={
                                selected.discipline === item.stage.discipline &&
                                selected.stageNumber === item.stage.stageNumber
                              }
                              selectedSubtopicId={selected.subtopicId}
                              onToggleExpand={() => toggleStageExpand(item.key)}
                              onSelectStage={() =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                })
                              }
                              onSelectSubtopic={(subId) =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                  subtopicId: subId,
                                })
                              }
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* RAMO FÍSICA */}
                  {visiblePhys.length > 0 && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setExpandedPhys((e) => !e)}
                        className="inline-flex items-center gap-2.5 rounded-xl border border-[var(--color-secondary-border)] bg-[var(--color-secondary-soft)] px-4 py-2.5 text-left transition hover:border-[var(--color-secondary)] cursor-pointer"
                      >
                        {expandedPhys ? (
                          <ChevronDown className="h-4 w-4 text-[var(--color-secondary)]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[var(--color-secondary)]" />
                        )}
                        <Zap className="h-4.5 w-4.5 text-[var(--color-secondary)]" aria-hidden="true" />
                        <span className="font-display text-sm font-bold text-[var(--color-secondary)]">
                          Disciplina: Física Aplicada, Termodinâmica &amp; Eletricidade ({visiblePhys.length}/9)
                        </span>
                      </button>

                      {expandedPhys && (
                        <div className="space-y-3 pl-3 sm:pl-6 border-l-2 border-[var(--color-secondary-border)]">
                          {visiblePhys.map((item) => (
                            <AtlasStageBranch
                              key={item.key}
                              item={item}
                              isExpanded={Boolean(expandedStages[item.key] || search.trim())}
                              isSelected={
                                selected.discipline === item.stage.discipline &&
                                selected.stageNumber === item.stage.stageNumber
                              }
                              selectedSubtopicId={selected.subtopicId}
                              onToggleExpand={() => toggleStageExpand(item.key)}
                              onSelectStage={() =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                })
                              }
                              onSelectSubtopic={(subId) =>
                                setSelected({
                                  discipline: item.stage.discipline,
                                  stageNumber: item.stage.stageNumber,
                                  subtopicId: subId,
                                })
                              }
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* RAMO PONTE & PRÓXIMA ETAPA */}
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('exam-bridge')}
                      className="inline-flex items-center gap-2.5 rounded-xl border border-[var(--color-cyan-border)] bg-[var(--color-cyan-soft)] px-4 py-2.5 text-left transition hover:border-[var(--color-cyan)] cursor-pointer"
                    >
                      <GitBranch className="h-4.5 w-4.5 text-[var(--color-cyan-text)]" aria-hidden="true" />
                      <span className="font-display text-sm font-bold text-[var(--color-cyan-text)]">
                        Ponte Industrial, Matriz dos Editais &amp; Próxima etapa: Matemática do edital →
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Painel Inspetor Lateral (Detalhes reais da Etapa / Subtópico selecionado) */}
        <aside className="surface-card xl:col-span-4 xl:sticky xl:top-20 p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 border-b border-[var(--color-border)] pb-3.5">
            <div>
              <p
                className={`text-xs font-bold ${
                  selectedStageItem.stage.discipline === 'matematica'
                    ? 'text-[var(--color-math)]'
                    : selectedStageItem.stage.discipline === 'quimica'
                      ? 'text-[var(--color-primary)]'
                      : 'text-[var(--color-secondary)]'
                }`}
              >
                {selectedStageItem.stage.discipline === 'matematica'
                  ? 'Matemática Básica'
                  : selectedStageItem.stage.discipline === 'quimica'
                    ? 'Química'
                    : 'Física'}{' '}
                · {selectedStageItem.stage.discipline === 'matematica' ? 'Módulo' : 'Etapa'}{' '}
                {selectedStageItem.stage.stageNumber} · {selectedStageItem.stage.pdfPages}
              </p>
              <h2 className="type-section-title mt-0.5">{selectedStageItem.stage.title}</h2>
              <p className="mt-1 text-xs text-[var(--color-text-muted)] leading-relaxed">
                {selectedStageItem.stage.subtitle}
              </p>
            </div>

            {selected.subtopicId && (
              <button
                type="button"
                onClick={() =>
                  setSelected({
                    discipline: selectedStageItem.stage.discipline,
                    stageNumber: selectedStageItem.stage.stageNumber,
                  })
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] cursor-pointer shrink-0"
                title="Voltar à visão da etapa"
                aria-label="Limpar seleção de subtópico"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Status & Indicadores Reais */}
          <div className="surface-inset grid grid-cols-3 gap-2 p-3 text-center text-xs">
            <div>
              <p className="text-[var(--color-text-muted)]">Status</p>
              <p
                className={`mt-0.5 font-semibold ${
                  selectedStageItem.completed
                    ? 'text-[var(--color-success)]'
                    : selectedStageItem.unlocked
                      ? 'text-[var(--color-primary)]'
                      : 'text-[var(--color-text-muted)]'
                }`}
              >
                {selectedStageItem.completed
                  ? 'Concluída'
                  : selectedStageItem.unlocked
                    ? 'Disponível'
                    : 'Bloqueada'}
              </p>
            </div>
            <div>
              <p className="text-[var(--color-text-muted)]">Avaliação</p>
              <p className="mt-0.5 font-mono font-bold text-[var(--color-text)] tabular-nums">
                {selectedStageItem.prog?.bestEvaluationPercent !== null &&
                selectedStageItem.prog?.bestEvaluationPercent !== undefined
                  ? `${selectedStageItem.prog.bestEvaluationPercent}%`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[var(--color-text-muted)]">Questões</p>
              <p className="mt-0.5 font-mono font-bold text-[var(--color-text)] tabular-nums">
                {selectedStageItem.stageAccuracy !== null
                  ? `${selectedStageItem.stageAccuracy}% (${selectedStageItem.attemptsCount})`
                  : `${selectedStageItem.questions.length} disp.`}
              </p>
            </div>
          </div>

          {/* Foco no Subtópico Selecionado */}
          {selectedSubtopicItem && (
            <div className="rounded-xl border border-[var(--color-cyan-border)] bg-[var(--color-cyan-soft)] p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-[var(--color-cyan-text)]">Subtópico selecionado</p>
              <p className="font-semibold text-sm text-[var(--color-text)]">
                {selectedSubtopicItem.title}
              </p>
              <p className="text-[var(--color-text-secondary)] tabular-nums">
                Respondidas: {selectedSubtopicItem.stat?.answeredCount ?? 0} · Acertos:{' '}
                {selectedSubtopicItem.stat?.correctCount ?? 0} · Erros:{' '}
                {selectedSubtopicItem.stat?.wrongCount ?? 0}
              </p>
            </div>
          )}

          {/* Por que estudar agora */}
          <div className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
            <p className="font-semibold text-[var(--color-text)]">Ordem pedagógica:</p>
            <p className="mt-0.5">{selectedStageItem.stage.whyNow}</p>
          </div>

          {/* Recursos reais conectados */}
          <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
            <p className="text-xs font-bold text-[var(--color-text)]">
              Recursos conectados a esta etapa
            </p>

            {/* Mapas do PDF */}
            {selectedStageItem.maps.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-text)]">
                    <Images className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
                    <span>Mapas visuais do PDF ({selectedStageItem.maps.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('maps')}
                    className="font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
                  >
                    Ver galeria
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {selectedStageItem.maps.slice(0, 3).map((m, idx) => (
                    <button
                      key={m.pageNumber}
                      type="button"
                      onClick={() => setLightboxIdx(idx)}
                      className="group overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-left hover:border-[var(--color-primary)] cursor-pointer"
                    >
                      <div className="aspect-[1520/1075] w-full overflow-hidden">
                        <PackedMapImage
                          pageNumber={m.pageNumber}
                          alt={m.title}
                          className="h-full w-full object-cover transition group-hover:scale-105"
                        />
                      </div>
                      <p className="truncate px-1.5 py-1 font-mono text-[10px] font-semibold text-[var(--color-text)]">
                        p. {m.pageNumber}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Fórmulas conectadas */}
            {selectedStageItem.formulas.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-text)]">
                    <BookOpen className="h-3.5 w-3.5 text-[var(--color-secondary)]" aria-hidden="true" />
                    <span>Fórmulas ({selectedStageItem.formulas.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('formulas')}
                    className="font-semibold text-[var(--color-secondary)] hover:underline cursor-pointer"
                  >
                    Abrir biblioteca
                  </button>
                </div>
                <div className="space-y-1">
                  {selectedStageItem.formulas.slice(0, 2).map((f) => (
                    <div key={f.id} className="surface-inset px-2.5 py-1.5 text-xs">
                      <p className="font-semibold text-[var(--color-text)]">{f.title}</p>
                      <p className="font-mono text-[11px] text-[var(--color-secondary)]">
                        {formatScienceNotation(f.expression)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Videoaulas conectadas */}
            {selectedStageItem.videos.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-text)]">
                    <PlaySquare className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
                    <span>
                      Videoaulas ({selectedStageItem.watchedVideosCount}/{selectedStageItem.videos.length})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('videos')}
                    className="font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
                  >
                    Todas
                  </button>
                </div>
                <ul className="space-y-1 text-xs">
                  {selectedStageItem.videos.slice(0, 2).map((v) => (
                    <li key={v.id}>
                      <a
                        href={v.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="surface-inset flex items-center justify-between gap-2 px-2.5 py-1.5 hover:border-[var(--color-primary)] transition"
                      >
                        <span className="truncate font-medium text-[var(--color-text)]">{v.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-[var(--color-primary)]" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Ação Principal (não bloqueante) */}
          <div className="border-t border-[var(--color-border)] pt-3 space-y-2">
            <button
              type="button"
              onClick={() =>
                onOpenStage(
                  selectedStageItem.stage.discipline,
                  selectedStageItem.stage.stageNumber
                )
              }
              className={
                selectedStageItem.stage.discipline === 'matematica'
                  ? 'btn-math w-full'
                  : selectedStageItem.stage.discipline === 'quimica'
                    ? 'btn-primary w-full'
                    : 'btn-physics w-full'
              }
            >
              <span>
                {selectedStageItem.completed
                  ? 'Revisar na Trilha'
                  : selectedStageItem.unlocked
                    ? 'Estudar agora'
                    : 'Abrir para estudo livre'}
              </span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('questions')}
              className="btn-secondary w-full text-xs"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Praticar no Banco de Questões ({selectedStageItem.questions.length} da etapa)</span>
            </button>
          </div>
        </aside>
      </div>

      {lightboxIdx !== null && inspectorLightboxItems.length > 0 && (
        <MapLightboxModal
          items={inspectorLightboxItems}
          currentIndex={lightboxIdx}
          onChangeIndex={setLightboxIdx}
          onClose={() => setLightboxIdx(null)}
          onOpenStage={onOpenStage}
        />
      )}
    </div>
  );
}

interface AtlasStageBranchProps {
  item: {
    stage: StageContent;
    key: string;
    code: string;
    unlocked: boolean;
    completed: boolean;
    hasReview: boolean;
    subStats: {
      id: string;
      title: string;
      isStudied: boolean;
      isMastered: boolean;
      needsReview: boolean;
    }[];
    maps: unknown[];
    formulas: unknown[];
    videos: unknown[];
    questions: unknown[];
  };
  isExpanded: boolean;
  isSelected: boolean;
  selectedSubtopicId?: string;
  onToggleExpand: () => void;
  onSelectStage: () => void;
  onSelectSubtopic: (subId: string) => void;
}

function AtlasStageBranch({
  item,
  isExpanded,
  isSelected,
  selectedSubtopicId,
  onToggleExpand,
  onSelectStage,
  onSelectSubtopic,
}: AtlasStageBranchProps) {
  const isMath = item.stage.discipline === 'matematica';
  const isChem = item.stage.discipline === 'quimica';

  return (
    <div className="space-y-2">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 transition ${
          isSelected && !selectedSubtopicId
            ? isMath
              ? 'border-[var(--color-math)] bg-[var(--color-math-soft)] ring-1 ring-[var(--color-math)]'
              : isChem
                ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] ring-1 ring-[var(--color-primary)]'
                : 'border-[var(--color-secondary)] bg-[var(--color-secondary-soft)] ring-1 ring-[var(--color-secondary)]'
            : item.completed
              ? 'border-[var(--color-success-border)] bg-[var(--color-surface)]'
              : item.unlocked
                ? 'border-[var(--color-border-strong)] bg-[var(--color-surface)]'
                : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] opacity-80'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onToggleExpand}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] cursor-pointer shrink-0"
            aria-label={isExpanded ? `Recolher ${item.stage.title}` : `Expandir ${item.stage.title}`}
          >
            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onSelectStage}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
          >
            {item.completed ? (
              <CheckCircle2 className="h-4.5 w-4.5 text-[var(--color-success)] shrink-0" aria-hidden="true" />
            ) : item.hasReview ? (
              <AlertTriangle className="h-4.5 w-4.5 text-[var(--color-warning)] shrink-0" aria-hidden="true" />
            ) : item.unlocked ? (
              <Unlock
                className={`h-4.5 w-4.5 shrink-0 ${
                  isMath
                    ? 'text-[var(--color-math)]'
                    : isChem
                      ? 'text-[var(--color-primary)]'
                      : 'text-[var(--color-secondary-vivid)]'
                }`}
                aria-hidden="true"
              />
            ) : (
              <Lock className="h-4 w-4 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`font-mono text-xs font-bold ${
                    isMath
                      ? 'text-[var(--color-math)]'
                      : isChem
                        ? 'text-[var(--color-primary)]'
                        : 'text-[var(--color-secondary)]'
                  }`}
                >
                  {item.code}
                </span>
                <span className="text-sm font-semibold text-[var(--color-text)] truncate">
                  {item.stage.title}
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)] tabular-nums">
                {item.subStats.length} subtópicos · {item.maps.length} mapas PDF · {item.formulas.length} fórmulas ·{' '}
                {item.videos.length} vídeos · {item.questions.length} questões
              </p>
            </div>
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="grid grid-cols-1 gap-1.5 pl-6 sm:grid-cols-2 sm:pl-10">
          {item.subStats.map((sub) => {
            const activeSub = selectedSubtopicId === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectSubtopic(sub.id)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition cursor-pointer ${
                  activeSub
                    ? 'border-[var(--color-cyan)] bg-[var(--color-cyan-soft)] text-[var(--color-text)] font-semibold'
                    : sub.isMastered
                      ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
                      : sub.needsReview
                        ? 'border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]'
                        : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                }`}
              >
                <span className="truncate">{sub.title}</span>
                <span className="font-mono text-[10px] font-semibold shrink-0">
                  {sub.isMastered
                    ? 'Dominado'
                    : sub.needsReview
                      ? 'Revisar'
                      : sub.isStudied
                        ? 'Estudado'
                        : 'Pendente'}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
