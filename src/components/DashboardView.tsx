import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Atom,
  BarChart2,
  BookOpen,
  Calculator,
  CheckCircle2,
  Clock,
  Flame,
  FlaskConical,
  GitBranch,
  HelpCircle,
  Lock,
  Network,
  RotateCcw,
  Target,
  TrendingUp,
  Unlock,
  Zap,
} from 'lucide-react';
import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { MATH_STAGE1_GUIDE, MATH_TRACK } from '../data/mathTrack';
import { PHYSICS_TRACK } from '../data/physicsTrack';
import { Discipline, ExamFocus, StageContent, StudentProgressState, TabId } from '../types';

interface DashboardViewProps {
  state: StudentProgressState;
  onNavigate: (tab: TabId) => void;
  onOpenStage: (discipline: Discipline, stageNumber: number) => void;
  onSetExamFocus: (focus: ExamFocus) => void;
}

function formatDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0 min';
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}min`;
  if (mins > 0) return `${mins} min`;
  return `${totalSeconds} s`;
}

export function DashboardView({ state, onNavigate, onOpenStage, onSetExamFocus }: DashboardViewProps) {
  const [selectedHeatCell, setSelectedHeatCell] = useState<{
    discipline: Discipline;
    stageNumber: number;
    title: string;
    unlocked: boolean;
    completed: boolean;
    accuracy: number | null;
    attempts: number;
    bestEval: number | null;
  } | null>(null);

  const analytics = useMemo(() => {
    const mathCompleted = Object.values(state.mathStages).filter((s) => s.completed).length;
    const chemCompleted = Object.values(state.chemistryStages).filter((s) => s.completed).length;
    const physCompleted = Object.values(state.physicsStages).filter((s) => s.completed).length;
    const mathInProgress = Object.values(state.mathStages).filter(
      (s) => s.unlocked && !s.completed && (s.studiedSubtopics.length > 0 || s.diagnosticCompleted)
    ).length;
    const chemInProgress = Object.values(state.chemistryStages).filter(
      (s) => s.unlocked && !s.completed && (s.studiedSubtopics.length > 0 || s.diagnosticCompleted)
    ).length;
    const physInProgress = Object.values(state.physicsStages).filter(
      (s) => s.unlocked && !s.completed && (s.studiedSubtopics.length > 0 || s.diagnosticCompleted)
    ).length;

    const allSubtopics = Object.values(state.subtopicStats);
    const totalSubtopics = allSubtopics.length;
    const studiedCount = allSubtopics.filter((s) => s.status !== 'nao_iniciado').length;
    const masteredCount = allSubtopics.filter((s) => s.status === 'dominado').length;
    const learningCount = allSubtopics.filter((s) => s.status === 'em_aprendizado').length;
    const notStartedCount = allSubtopics.filter((s) => s.status === 'nao_iniciado').length;
    const pendingReviewList = allSubtopics.filter((s) => s.status === 'em_revisao');

    const answeredCount = state.attempts.length;
    const correctCount = state.attempts.filter((a) => a.isCorrect).length;
    const wrongCount = state.attempts.filter((a) => !a.isCorrect).length;
    const accuracyPercent = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0;

    const mathAttempts = state.attempts.filter((a) => a.discipline === 'matematica');
    const chemAttempts = state.attempts.filter((a) => a.discipline === 'quimica');
    const physAttempts = state.attempts.filter((a) => a.discipline === 'fisica');
    const mathAccuracyPct =
      mathAttempts.length > 0
        ? Math.round((mathAttempts.filter((a) => a.isCorrect).length / mathAttempts.length) * 100)
        : 0;
    const chemAccuracyPct =
      chemAttempts.length > 0
        ? Math.round((chemAttempts.filter((a) => a.isCorrect).length / chemAttempts.length) * 100)
        : 0;
    const physAccuracyPct =
      physAttempts.length > 0
        ? Math.round((physAttempts.filter((a) => a.isCorrect).length / physAttempts.length) * 100)
        : 0;

    const mathSubtopics = allSubtopics.filter((s) => s.discipline === 'matematica');
    const chemSubtopics = allSubtopics.filter((s) => s.discipline === 'quimica');
    const physSubtopics = allSubtopics.filter((s) => s.discipline === 'fisica');
    const mathMasteryPct =
      mathSubtopics.length > 0
        ? Math.round(
            (mathSubtopics.filter((s) => s.status === 'dominado').length / mathSubtopics.length) * 100
          )
        : 0;
    const chemMasteryPct =
      chemSubtopics.length > 0
        ? Math.round(
            (chemSubtopics.filter((s) => s.status === 'dominado').length / chemSubtopics.length) * 100
          )
        : 0;
    const physMasteryPct =
      physSubtopics.length > 0
        ? Math.round(
            (physSubtopics.filter((s) => s.status === 'dominado').length / physSubtopics.length) * 100
          )
        : 0;

    const buildStageCells = (track: StageContent[]) =>
      track.map((st) => {
        const progMap =
          st.discipline === 'matematica'
            ? state.mathStages
            : st.discipline === 'quimica'
              ? state.chemistryStages
              : state.physicsStages;
        const prog = progMap[st.stageNumber];
        const attempts = state.attempts.filter(
          (a) => a.discipline === st.discipline && a.stageNumber === st.stageNumber
        );
        const right = attempts.filter((a) => a.isCorrect).length;
        const accuracy = attempts.length > 0 ? Math.round((right / attempts.length) * 100) : null;
        return {
          discipline: st.discipline,
          stageNumber: st.stageNumber,
          code: `${st.discipline === 'matematica' ? 'M' : st.discipline === 'quimica' ? 'Q' : 'F'}${st.stageNumber}`,
          title: st.title,
          unlocked: Boolean(prog?.unlocked ?? st.stageNumber === 1),
          completed: Boolean(prog?.completed),
          bestEval: prog?.bestEvaluationPercent ?? null,
          attempts: attempts.length,
          accuracy,
        };
      });

    const mathStageCells = buildStageCells(MATH_TRACK);
    const chemStageCells = buildStageCells(CHEMISTRY_TRACK);
    const physStageCells = buildStageCells(PHYSICS_TRACK);

    const hotspots = allSubtopics
      .filter((s) => s.answeredCount > 0 && (s.wrongCount > 0 || s.correctCount / s.answeredCount < 0.8))
      .sort((a, b) => {
        const rateA = a.correctCount / a.answeredCount;
        const rateB = b.correctCount / b.answeredCount;
        if (rateA !== rateB) return rateA - rateB;
        return b.wrongCount - a.wrongCount;
      })
      .slice(0, 5);

    const nextMath = MATH_TRACK.find((st) => !state.mathStages[st.stageNumber]?.completed);
    const nextChem = CHEMISTRY_TRACK.find((st) => !state.chemistryStages[st.stageNumber]?.completed);
    const nextPhys = PHYSICS_TRACK.find((st) => !state.physicsStages[st.stageNumber]?.completed);

    const recentAttempts = [...state.attempts].reverse().slice(0, 6);

    const nowMs = Date.now();
    const reviewReminders = allSubtopics
      .filter((s) => {
        if (s.status === 'em_revisao') return true;
        if (!s.lastReviewedAt) return false;
        const ageHours = (nowMs - new Date(s.lastReviewedAt).getTime()) / (1000 * 60 * 60);
        return ageHours >= 24 && s.status !== 'nao_iniciado';
      })
      .slice(0, 4);

    return {
      mathCompleted,
      chemCompleted,
      physCompleted,
      mathInProgress,
      chemInProgress,
      physInProgress,
      mathPct: Math.round((mathCompleted / MATH_TRACK.length) * 100),
      chemPct: Math.round((chemCompleted / CHEMISTRY_TRACK.length) * 100),
      physPct: Math.round((physCompleted / PHYSICS_TRACK.length) * 100),
      mathAccuracyPct,
      chemAccuracyPct,
      physAccuracyPct,
      mathAttemptsCount: mathAttempts.length,
      chemAttemptsCount: chemAttempts.length,
      physAttemptsCount: physAttempts.length,
      mathMasteryPct,
      chemMasteryPct,
      physMasteryPct,
      totalSubtopics,
      studiedCount,
      masteredCount,
      learningCount,
      notStartedCount,
      pendingReviewList,
      answeredCount,
      correctCount,
      wrongCount,
      accuracyPercent,
      mathStageCells,
      chemStageCells,
      physStageCells,
      hotspots,
      nextMath,
      nextChem,
      nextPhys,
      recentAttempts,
      reviewReminders,
    };
  }, [state]);

  const isBrandNewStudent =
    analytics.answeredCount === 0 &&
    analytics.chemCompleted === 0 &&
    analytics.physCompleted === 0 &&
    analytics.studiedCount === 0;

  const recommended = (() => {
    if (isBrandNewStudent && analytics.nextMath) {
      return { discipline: 'matematica' as const, stage: analytics.nextMath };
    }
    if (state.lastRecommended.discipline === 'matematica' && analytics.nextMath) {
      return { discipline: 'matematica' as const, stage: analytics.nextMath };
    }
    if (state.lastRecommended.discipline === 'fisica' && analytics.nextPhys) {
      return { discipline: 'fisica' as const, stage: analytics.nextPhys };
    }
    if (analytics.nextChem) {
      return { discipline: 'quimica' as const, stage: analytics.nextChem };
    }
    if (analytics.nextPhys) {
      return { discipline: 'fisica' as const, stage: analytics.nextPhys };
    }
    if (analytics.nextMath) {
      return { discipline: 'matematica' as const, stage: analytics.nextMath };
    }
    return null;
  })();

  const examFocus = state.examFocus ?? 'ambas';

  return (
    <div className="space-y-6">
      {/* Cabeçalho Principal + Foco de Concurso + Próxima Aula Recomendada */}
      <section className="surface-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-semibold text-[var(--color-primary)]">
              Nivelamento Progressivo · Petrobras Operação · Transpetro Dutos e Terminais
            </p>
            <h1 className="type-page-title">
              {state.profile?.name
                ? `Painel de estudos de ${state.profile.name}`
                : 'Painel de nivelamento'}
            </h1>
            <p className="type-body">
              Consolide a base matemática, avance por Química e Física e conecte o estudo à{' '}
              <button
                type="button"
                onClick={() => onNavigate('exam-bridge')}
                className="font-semibold text-[var(--color-primary)] hover:underline underline-offset-4 cursor-pointer"
              >
                Ponte Industrial &amp; Matriz dos Editais
              </button>
              . Meta sugerida de domínio:{' '}
              <strong className="font-semibold text-[var(--color-text)] tabular-nums">80%</strong> + autoexplicação.
            </p>
          </div>

          {recommended && (
            <div className="surface-section p-4 sm:p-5 lg:min-w-84 space-y-3 border border-[var(--color-border)]">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]">
                <span>
                  {isBrandNewStudent ? 'Primeiro passo recomendado' : 'Próxima aula recomendada'}
                </span>
                <span
                  className={`font-semibold ${
                    recommended.discipline === 'matematica'
                      ? 'text-[var(--color-math)]'
                      : recommended.discipline === 'quimica'
                        ? 'text-[var(--color-primary)]'
                        : 'text-[var(--color-secondary)]'
                  }`}
                >
                  {recommended.discipline === 'matematica'
                    ? `Matemática · Módulo ${recommended.stage.stageNumber}`
                    : recommended.discipline === 'quimica'
                      ? `Química · Etapa ${recommended.stage.stageNumber}`
                      : `Física · Etapa ${recommended.stage.stageNumber}`}
                </span>
              </div>
              <p className="font-display text-base font-bold text-[var(--color-text)]">
                {recommended.stage.title}
              </p>
              <button
                type="button"
                onClick={() => onOpenStage(recommended.discipline, recommended.stage.stageNumber)}
                className={
                  recommended.discipline === 'matematica'
                    ? 'btn-math w-full'
                    : recommended.discipline === 'quimica'
                      ? 'btn-primary w-full'
                      : 'btn-physics w-full'
                }
              >
                <span>Estudar agora</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Seletor de Foco de Concurso + Ações Rápidas */}
        <div className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Foco de concurso:
            </span>
            <div
              role="group"
              aria-label="Selecionar foco de concurso"
              className="inline-flex flex-wrap gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-1"
            >
              {(
                [
                  { id: 'ambas', label: 'Ambas as ênfases' },
                  { id: 'operacao', label: 'Operação (Petrobras 2023.2)' },
                  { id: 'dutos', label: 'Dutos e Terminais (Transpetro 2026.3)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={examFocus === opt.id}
                  onClick={() => onSetExamFocus(opt.id)}
                  className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    examFocus === opt.id
                      ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!state.mathInitialDiagnostic?.completed && (
              <button
                type="button"
                onClick={() => onOpenStage('matematica', 1)}
                className="btn-secondary !min-h-10 text-xs !border-[var(--color-math-border)] !text-[var(--color-math)] hover:!bg-[var(--color-math-soft)]"
              >
                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Diagnóstico Inicial de Matemática (9 q.)</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('exam-bridge')}
              className="btn-secondary !min-h-10 text-xs"
            >
              <GitBranch className="h-3.5 w-3.5 text-[var(--color-cyan-text)]" aria-hidden="true" />
              <span>Matriz &amp; Ponte Industrial</span>
            </button>
          </div>
        </div>
      </section>

      {/* Bloco Guia: Etapa 1 — Fundamentos matemáticos (Essencial) */}
      <section
        className="surface-card p-5 sm:p-6 space-y-4"
        aria-label="Etapa 1 — Fundamentos matemáticos"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[var(--color-border)] pb-4">
          <div className="space-y-1">
            <div className="meta-inline">
              <span className="font-semibold text-[var(--color-math)]">{MATH_STAGE1_GUIDE.priority}</span>
              <span aria-hidden="true">·</span>
              <span>Base para Química (Q1–Q8) e Física (F1–F9)</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{analytics.mathCompleted}/5 módulos concluídos</span>
            </div>
            <h2 className="type-section-title flex items-center gap-2">
              <Calculator className="h-4.5 w-4.5 text-[var(--color-math)] shrink-0" aria-hidden="true" />
              <span>{MATH_STAGE1_GUIDE.title}</span>
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)]">
              <strong className="font-semibold text-[var(--color-text)]">Objetivo:</strong>{' '}
              {MATH_STAGE1_GUIDE.objective}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onOpenStage('matematica', 1)}
            className="btn-math text-xs self-start sm:self-auto"
          >
            <span>Abrir trilha matemática</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {MATH_STAGE1_GUIDE.topics.map((topic, index) => {
            const prog = state.mathStages[topic.moduleNumber];
            const isCompleted = Boolean(prog?.completed);
            const isUnlocked = Boolean(prog?.unlocked ?? topic.moduleNumber === 1);
            const statusText = isCompleted ? 'Concluído' : isUnlocked ? 'Disponível' : 'Pré-requisito';

            return (
              <li key={topic.id}>
                <button
                  type="button"
                  onClick={() => onOpenStage('matematica', topic.moduleNumber)}
                  className={`flex w-full min-h-14 items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition cursor-pointer ${
                    isCompleted
                      ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)]/60 hover:border-[var(--color-success)]'
                      : 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/60 hover:border-[var(--color-math-border)] hover:bg-[var(--color-math-soft)]/50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--color-text)] leading-snug">
                      <span className="font-mono text-xs text-[var(--color-math)] mr-1.5 tabular-nums">
                        0{index + 1}.
                      </span>
                      {topic.label}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                      Módulo {topic.moduleCode} · {statusText}
                    </p>
                  </div>
                  {isCompleted ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--color-success)] shrink-0" aria-hidden="true" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Mapa Visual Compacto de Rotas (22 Etapas sem cartões aninhados) */}
      <section className="surface-card p-5 sm:p-6 space-y-4" aria-label="Mapa visual das trilhas de aprendizagem">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="type-section-title flex items-center gap-2">
              <Network className="h-4.5 w-4.5 text-[var(--color-cyan-text)]" aria-hidden="true" />
              <span>Mapa de Nivelamento Científico (22 Etapas)</span>
            </h2>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              Fundamentos matemáticos (M1–M5) · Química (Q1–Q8) · Física (F1–F9)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('atlas')}
            className="btn-secondary !min-h-10 text-xs"
          >
            <Network className="h-3.5 w-3.5 text-[var(--color-cyan-text)]" aria-hidden="true" />
            <span>Abrir Atlas Completo</span>
          </button>
        </div>

        <div className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
          {/* Rota Matemática Básica */}
          <div className="py-3.5 first:pt-3">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-math)]">
                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Matemática Básica — Módulos M1–M5</span>
              </span>
              <span className="font-mono font-semibold text-[var(--color-text-muted)] tabular-nums">
                {analytics.mathCompleted}/5 concluídos
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {analytics.mathStageCells.map((cell, idx) => (
                <div key={cell.code} className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenStage('matematica', cell.stageNumber)}
                    title={`${cell.code}: ${cell.title}`}
                    className={`flex min-h-12 min-w-[126px] max-w-[152px] flex-col justify-center gap-0.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer ${
                      cell.completed
                        ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)] hover:border-[var(--color-success)]'
                        : cell.unlocked
                          ? 'border-[var(--color-math-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-math)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-muted)] opacity-85 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono font-bold">
                      <span>{cell.code}</span>
                      {cell.completed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success)]" aria-hidden="true" />
                      ) : cell.unlocked ? (
                        <Unlock className="h-3.5 w-3.5 text-[var(--color-math)]" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 text-[var(--color-text-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <span className="truncate text-[11px] font-medium">{cell.title}</span>
                  </button>
                  {idx < analytics.mathStageCells.length - 1 && (
                    <div
                      className={`h-0.5 w-3 shrink-0 ${
                        cell.completed ? 'bg-[var(--color-success)]' : 'bg-[var(--color-border-strong)]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Rota Química */}
          <div className="py-3.5">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-primary)]">
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trilha de Química (Q1–Q8)</span>
              </span>
              <span className="font-mono font-semibold text-[var(--color-text-muted)] tabular-nums">
                {analytics.chemCompleted}/8 concluídas
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {analytics.chemStageCells.map((cell, idx) => (
                <div key={cell.code} className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenStage('quimica', cell.stageNumber)}
                    title={`${cell.code}: ${cell.title}`}
                    className={`flex min-h-12 min-w-[116px] max-w-[138px] flex-col justify-center gap-0.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer ${
                      cell.completed
                        ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)] hover:border-[var(--color-success)]'
                        : cell.unlocked
                          ? 'border-[var(--color-primary-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-primary)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-muted)] opacity-80 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono font-bold">
                      <span>{cell.code}</span>
                      {cell.completed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success)]" aria-hidden="true" />
                      ) : cell.unlocked ? (
                        <Unlock className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 text-[var(--color-text-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <span className="truncate text-[11px] font-medium">{cell.title}</span>
                  </button>
                  {idx < analytics.chemStageCells.length - 1 && (
                    <div
                      className={`h-0.5 w-3 shrink-0 ${
                        cell.completed ? 'bg-[var(--color-success)]' : 'bg-[var(--color-border-strong)]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Rota Física */}
          <div className="py-3.5 last:pb-0">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-[var(--color-secondary)]">
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Trilha de Física (F1–F9)</span>
              </span>
              <span className="font-mono font-semibold text-[var(--color-text-muted)] tabular-nums">
                {analytics.physCompleted}/9 concluídas
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {analytics.physStageCells.map((cell, idx) => (
                <div key={cell.code} className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenStage('fisica', cell.stageNumber)}
                    title={`${cell.code}: ${cell.title}`}
                    className={`flex min-h-12 min-w-[116px] max-w-[138px] flex-col justify-center gap-0.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer ${
                      cell.completed
                        ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)] hover:border-[var(--color-success)]'
                        : cell.unlocked
                          ? 'border-[var(--color-secondary-border)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-secondary)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-muted)] opacity-80 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono font-bold">
                      <span>{cell.code}</span>
                      {cell.completed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-success)]" aria-hidden="true" />
                      ) : cell.unlocked ? (
                        <Unlock className="h-3.5 w-3.5 text-[var(--color-secondary-vivid)]" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 text-[var(--color-text-muted)]" aria-hidden="true" />
                      )}
                    </div>
                    <span className="truncate text-[11px] font-medium">{cell.title}</span>
                  </button>
                  {idx < analytics.physStageCells.length - 1 && (
                    <div
                      className={`h-0.5 w-3 shrink-0 ${
                        cell.completed ? 'bg-[var(--color-success)]' : 'bg-[var(--color-border-strong)]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Progresso das 3 Frentes (Matemática Básica, Química e Física) */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3" aria-label="Progresso por disciplina">
        <div className="surface-card p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--color-math-soft)] text-[var(--color-math)] shrink-0">
                <Calculator className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="type-section-title">Matemática Básica</h2>
                <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                  {analytics.mathCompleted} de {MATH_TRACK.length} módulos · {analytics.mathInProgress} em andamento
                </p>
              </div>
            </div>
            <span className="font-mono text-lg font-bold text-[var(--color-math)] tabular-nums">
              {analytics.mathPct}%
            </span>
          </div>

          <div
            className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={analytics.mathPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progresso em Matemática Básica"
          >
            <div
              className="h-full rounded-full bg-[var(--color-math)] transition-[width] duration-300"
              style={{ width: `${analytics.mathPct}%` }}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
              Tempo:{' '}
              <strong className="font-mono text-[var(--color-text)] tabular-nums">
                {formatDuration(state.studySeconds.matematica)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('mathematics')}
              className="font-semibold text-[var(--color-math)] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
            >
              Abrir trilha →
            </button>
          </div>
        </div>

        <div className="surface-card p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--color-primary-soft)] text-[var(--color-primary)] shrink-0">
                <FlaskConical className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="type-section-title">Trilha de Química</h2>
                <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                  {analytics.chemCompleted} de {CHEMISTRY_TRACK.length} etapas · {analytics.chemInProgress} em andamento
                </p>
              </div>
            </div>
            <span className="font-mono text-lg font-bold text-[var(--color-primary)] tabular-nums">
              {analytics.chemPct}%
            </span>
          </div>

          <div
            className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={analytics.chemPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progresso em Química"
          >
            <div
              className="h-full rounded-full bg-[var(--color-primary)] transition-[width] duration-300"
              style={{ width: `${analytics.chemPct}%` }}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
              Tempo:{' '}
              <strong className="font-mono text-[var(--color-text)] tabular-nums">
                {formatDuration(state.studySeconds.quimica)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('chemistry')}
              className="font-semibold text-[var(--color-primary)] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
            >
              Abrir trilha →
            </button>
          </div>
        </div>

        <div className="surface-card p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--color-secondary-soft)] text-[var(--color-secondary)] shrink-0">
                <Zap className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="type-section-title">Trilha de Física</h2>
                <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                  {analytics.physCompleted} de {PHYSICS_TRACK.length} etapas · {analytics.physInProgress} em andamento
                </p>
              </div>
            </div>
            <span className="font-mono text-lg font-bold text-[var(--color-secondary)] tabular-nums">
              {analytics.physPct}%
            </span>
          </div>

          <div
            className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={analytics.physPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progresso em Física"
          >
            <div
              className="h-full rounded-full bg-[var(--color-secondary)] transition-[width] duration-300"
              style={{ width: `${analytics.physPct}%` }}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
              Tempo:{' '}
              <strong className="font-mono text-[var(--color-text)] tabular-nums">
                {formatDuration(state.studySeconds.fisica)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('physics')}
              className="font-semibold text-[var(--color-secondary)] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
            >
              Abrir trilha →
            </button>
          </div>
        </div>
      </section>

      {/* Painel Unificado de Indicadores Reais */}
      <section className="surface-card overflow-hidden" aria-label="Indicadores de estudo">
        <div className="grid grid-cols-2 divide-y divide-x divide-[var(--color-border)] sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Conteúdo estudado</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-text)] tabular-nums">
              {analytics.studiedCount}
              <span className="text-xs font-normal text-[var(--color-text-muted)]">
                /{analytics.totalSubtopics}
              </span>
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Efetivamente dominado</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-success)] tabular-nums">
              {analytics.masteredCount}
              <span className="text-xs font-normal text-[var(--color-text-muted)]">
                /{analytics.totalSubtopics}
              </span>
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Questões respondidas</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-text)] tabular-nums">
              {analytics.answeredCount}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Questões acertadas</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-success)] tabular-nums">
              {analytics.correctCount}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Questões erradas</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-error)] tabular-nums">
              {analytics.wrongCount}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)]">Taxa de acertos</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--color-text)] tabular-nums">
              {analytics.answeredCount > 0 ? `${analytics.accuracyPercent}%` : '—'}
            </p>
          </div>
        </div>
      </section>

      {/* Gráficos Dinâmicos do Painel: Comparação Disciplinar, Distribuição de Domínio e Heatmap */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12" aria-label="Visualizações analíticas reais">
        {/* Comparação Matemática × Química × Física + Distribuição de Domínio */}
        <div className="surface-card p-5 lg:col-span-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="type-section-title flex items-center gap-2">
                <BarChart2 className="h-4.5 w-4.5 text-[var(--color-primary)]" aria-hidden="true" />
                <span>Comparação Mat × Quím × Fís</span>
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Comparativo direto entre conclusão, acurácia e domínio de subtópicos nas 3 trilhas.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('correlations')}
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer shrink-0"
            >
              Ver correlações →
            </button>
          </div>

          <div className="space-y-3.5 text-xs">
            {[
              {
                label: 'Etapas concluídas',
                math: analytics.mathPct,
                chem: analytics.chemPct,
                phys: analytics.physPct,
                mathDetail: `${analytics.mathCompleted}/5`,
                chemDetail: `${analytics.chemCompleted}/8`,
                physDetail: `${analytics.physCompleted}/9`,
              },
              {
                label: 'Taxa de acertos',
                math: analytics.mathAccuracyPct,
                chem: analytics.chemAccuracyPct,
                phys: analytics.physAccuracyPct,
                mathDetail: analytics.mathAttemptsCount > 0 ? `${analytics.mathAccuracyPct}%` : '—',
                chemDetail: analytics.chemAttemptsCount > 0 ? `${analytics.chemAccuracyPct}%` : '—',
                physDetail: analytics.physAttemptsCount > 0 ? `${analytics.physAccuracyPct}%` : '—',
              },
              {
                label: 'Subtópicos dominados',
                math: analytics.mathMasteryPct,
                chem: analytics.chemMasteryPct,
                phys: analytics.physMasteryPct,
                mathDetail: `${analytics.mathMasteryPct}%`,
                chemDetail: `${analytics.chemMasteryPct}%`,
                physDetail: `${analytics.physMasteryPct}%`,
              },
            ].map((row) => (
              <div key={row.label} className="space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-[var(--color-text)]">
                  <span>{row.label}</span>
                  <span className="font-mono text-[11px] text-[var(--color-text-muted)] tabular-nums">
                    Mat: {row.mathDetail} · Quím: {row.chemDetail} · Fís: {row.physDetail}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-[11px] font-semibold text-[var(--color-math)]">Mat</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[var(--color-math)] transition-[width] duration-300"
                        style={{ width: `${row.math}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-[11px] font-semibold text-[var(--color-primary)]">Quím</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[var(--color-primary)] transition-[width] duration-300"
                        style={{ width: `${row.chem}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-[11px] font-semibold text-[var(--color-secondary)]">Fís</span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[var(--color-secondary)] transition-[width] duration-300"
                        style={{ width: `${row.phys}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Distribuição de Domínio dos Subtópicos */}
          <div className="border-t border-[var(--color-border)] pt-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--color-text)]">
                Distribuição de Domínio ({analytics.totalSubtopics} subtópicos)
              </span>
              <span className="font-mono text-[11px] text-[var(--color-text-muted)] tabular-nums">
                {analytics.masteredCount} dominados
              </span>
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
              {analytics.totalSubtopics > 0 && (
                <>
                  <div
                    className="bg-[var(--color-success-vivid)]"
                    style={{ width: `${(analytics.masteredCount / analytics.totalSubtopics) * 100}%` }}
                    title={`Dominados: ${analytics.masteredCount}`}
                  />
                  <div
                    className="bg-[var(--color-warning-vivid)]"
                    style={{
                      width: `${(analytics.pendingReviewList.length / analytics.totalSubtopics) * 100}%`,
                    }}
                    title={`Em revisão: ${analytics.pendingReviewList.length}`}
                  />
                  <div
                    className="bg-[var(--color-cyan)]"
                    style={{ width: `${(analytics.learningCount / analytics.totalSubtopics) * 100}%` }}
                    title={`Em aprendizado: ${analytics.learningCount}`}
                  />
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4 tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-success-vivid)]" />
                Dominado: <strong>{analytics.masteredCount}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-warning-vivid)]" />
                Revisão: <strong>{analytics.pendingReviewList.length}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-cyan)]" />
                Aprendendo: <strong>{analytics.learningCount}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text-secondary)]">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                Pendente: <strong>{analytics.notStartedCount}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Mapa de Calor de Desempenho por Etapa (22 Etapas) */}
        <div className="surface-card p-5 lg:col-span-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="type-section-title flex items-center gap-2">
                <TrendingUp className="h-4.5 w-4.5 text-[var(--color-secondary)]" aria-hidden="true" />
                <span>Mapa de Calor (M1–M5 / Q1–Q8 / F1–F9)</span>
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Toque ou clique em uma célula para inspecionar acurácia e nota de avaliação.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {[...analytics.mathStageCells, ...analytics.chemStageCells, ...analytics.physStageCells].map((cell) => {
              const score = cell.bestEval ?? cell.accuracy;
              let toneCls = 'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text-muted)]';
              if (cell.completed || (score !== null && score >= 80)) {
                toneCls =
                  'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)]';
              } else if (score !== null && score >= 60) {
                toneCls =
                  'border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]';
              } else if (score !== null) {
                toneCls =
                  'border-[var(--color-error-border)] bg-[var(--color-error-soft)] text-[var(--color-error-text)]';
              } else if (cell.unlocked) {
                toneCls =
                  cell.discipline === 'matematica'
                    ? 'border-[var(--color-math-border)] bg-[var(--color-math-soft)] text-[var(--color-math)]'
                    : cell.discipline === 'quimica'
                      ? 'border-[var(--color-primary-border)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                      : 'border-[var(--color-secondary-border)] bg-[var(--color-secondary-soft)] text-[var(--color-secondary)]';
              }

              return (
                <button
                  key={cell.code}
                  type="button"
                  onClick={() => setSelectedHeatCell(cell)}
                  className={`flex flex-col items-center justify-center rounded-lg border p-2 text-center transition hover:scale-[1.02] cursor-pointer ${toneCls}`}
                  title={`${cell.code} — ${cell.title}`}
                >
                  <span className="font-mono text-xs font-bold">{cell.code}</span>
                  <span className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums">
                    {score !== null ? `${score}%` : cell.unlocked ? 'Disp.' : 'Bloq.'}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedHeatCell ? (
            <div className="surface-inset flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
              <div>
                <p className="font-semibold text-[var(--color-text)]">
                  {selectedHeatCell.discipline === 'matematica'
                    ? 'Matemática Básica'
                    : selectedHeatCell.discipline === 'quimica'
                      ? 'Química'
                      : 'Física'}{' '}
                  · {selectedHeatCell.discipline === 'matematica' ? 'Módulo' : 'Etapa'}{' '}
                  {selectedHeatCell.stageNumber}: {selectedHeatCell.title}
                </p>
                <p className="mt-0.5 text-[var(--color-text-muted)] tabular-nums">
                  {selectedHeatCell.attempts} questão(ões) · Acurácia:{' '}
                  {selectedHeatCell.accuracy !== null ? `${selectedHeatCell.accuracy}%` : '—'} · Melhor avaliação:{' '}
                  {selectedHeatCell.bestEval !== null ? `${selectedHeatCell.bestEval}%` : '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStage(selectedHeatCell.discipline, selectedHeatCell.stageNumber)}
                className="btn-secondary !min-h-9 text-xs"
              >
                Abrir →
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--color-text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-success-soft)] border border-[var(--color-success-border)]" />
                ≥ 80% / Concluída
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-warning-soft)] border border-[var(--color-warning-border)]" />
                60–79%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-error-soft)] border border-[var(--color-error-border)]" />
                &lt; 60%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[var(--color-primary-soft)] border border-[var(--color-primary-border)]" />
                Disponível
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Dificuldades, Revisão e Histórico Real */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="surface-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--color-text)] flex items-center gap-2">
              <Flame className="h-4 w-4 text-[var(--color-error)]" aria-hidden="true" />
              <span>Maior dificuldade</span>
            </h2>
            <span className="font-mono text-xs text-[var(--color-text-muted)] tabular-nums">
              {analytics.hotspots.length}
            </span>
          </div>

          {analytics.hotspots.length === 0 ? (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                Nenhuma lacuna registrada ainda. Conforme responder às questões, seus pontos fracos aparecerão aqui.
              </p>
              <button
                type="button"
                onClick={() => onOpenStage('quimica', 1)}
                className="btn-secondary w-full text-xs"
              >
                Iniciar diagnóstico de Química
              </button>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--color-border)]">
              {analytics.hotspots.map((item) => {
                const pct = Math.round((item.correctCount / item.answeredCount) * 100);
                return (
                  <li key={item.subtopicId} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--color-text)]">
                        {item.subtopicTitle}
                      </p>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {item.discipline === 'matematica'
                          ? 'Matemática'
                          : item.discipline === 'quimica'
                            ? 'Química'
                            : 'Física'}{' '}
                        · {item.discipline === 'matematica' ? `Módulo ${item.stageNumber}` : `Etapa ${item.stageNumber}`} ·{' '}
                        {item.wrongCount} erro(s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenStage(item.discipline, item.stageNumber)}
                      className="font-mono text-xs font-semibold text-[var(--color-error)] hover:underline shrink-0 cursor-pointer tabular-nums"
                    >
                      {pct}% · Revisar
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="surface-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--color-text)] flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-[var(--color-warning)]" aria-hidden="true" />
              <span>Pendentes de revisão (24h / 7d / 15d)</span>
            </h2>
            <span className="font-mono text-xs text-[var(--color-text-muted)] tabular-nums">
              {analytics.pendingReviewList.length}
            </span>
          </div>

          {analytics.reviewReminders.length === 0 ? (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                Nenhum tópico pendente de revisão neste momento. Tópicos com erros ou estudados há mais de 24h entram aqui.
              </p>
              <button
                type="button"
                onClick={() => onOpenStage('matematica', 1)}
                className="btn-secondary w-full text-xs"
              >
                Iniciar Matemática Básica — Módulo 1
              </button>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--color-border)]">
              {analytics.reviewReminders.map((item) => (
                <li key={item.subtopicId} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--color-text)]">
                      {item.subtopicTitle}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {item.discipline === 'matematica'
                        ? 'Matemática'
                        : item.discipline === 'quimica'
                          ? 'Química'
                          : 'Física'}{' '}
                      · {item.discipline === 'matematica' ? `Módulo ${item.stageNumber}` : `Etapa ${item.stageNumber}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenStage(item.discipline, item.stageNumber)}
                    className="text-xs font-semibold text-[var(--color-warning)] hover:underline shrink-0 cursor-pointer"
                  >
                    Revisar →
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="surface-card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--color-text)] flex items-center gap-2">
              <Target className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
              <span>Histórico recente</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('performance')}
              className="text-xs font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              Ver tudo
            </button>
          </div>

          {analytics.recentAttempts.length === 0 ? (
            <p className="mt-4 text-xs text-[var(--color-text-muted)] leading-relaxed">
              Seu histórico está zerado porque nenhuma questão foi respondida ainda. Comece pelo Módulo 1 de Matemática ou Etapa 1 para construir seu registro real.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--color-border)]">
              {analytics.recentAttempts.map((att) => (
                <li key={att.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--color-text)]">
                      {att.subtopicTitle}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {att.discipline === 'matematica'
                        ? 'Matemática'
                        : att.discipline === 'quimica'
                          ? 'Química'
                          : 'Física'}{' '}
                      · {att.discipline === 'matematica' ? `Módulo ${att.stageNumber}` : `Etapa ${att.stageNumber}`} ·{' '}
                      {att.mode}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold shrink-0 ${
                      att.isCorrect ? 'text-[var(--color-success)]' : 'text-[var(--color-error)]'
                    }`}
                  >
                    {att.isCorrect ? 'Acertou' : 'Errou'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Próxima etapa: Matemática do edital (seção separada de M1–M5) */}
      <section className="surface-card border-[var(--color-math-border)] bg-[var(--color-math-soft)]/35 p-5 sm:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[var(--color-math)]">
            Próxima etapa: Matemática do edital · Conhecimentos Gerais
          </p>
          <p className="text-sm text-[var(--color-text-secondary)] max-w-3xl leading-relaxed">
            A trilha <strong className="text-[var(--color-text)]">Matemática Básica (M1–M5)</strong> cobre os pré-requisitos de cálculo para Química e Física.
            Conjuntos, funções, combinatória, probabilidade, estatística, matemática financeira e geometria (Transpetro 2026.3)
            ficam separados na <strong className="text-[var(--color-text)]">Ponte &amp; Matriz dos Editais</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('exam-bridge')}
          className="btn-math text-xs shrink-0"
        >
          <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Abrir Matriz &amp; Ponte</span>
        </button>
      </section>

      {/* Atalhos para Ferramentas Científicas */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Atalhos das ferramentas">
        <button
          type="button"
          onClick={() => onNavigate('periodic-table')}
          className="surface-card flex items-center gap-3 p-4 text-left transition hover:border-[var(--color-primary-border)] hover:bg-[var(--color-primary-soft)] cursor-pointer min-h-16"
        >
          <Atom className="h-5 w-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-[var(--color-text)]">Tabela Periódica 118</p>
            <p className="text-xs text-[var(--color-text-muted)]">Tendências, íons e 7 desafios</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('lab')}
          className="surface-card flex items-center gap-3 p-4 text-left transition hover:border-[var(--color-secondary-border)] hover:bg-[var(--color-secondary-soft)] cursor-pointer min-h-16"
        >
          <FlaskConical className="h-5 w-5 text-[var(--color-secondary)] shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-[var(--color-text)]">Laboratório Virtual</p>
            <p className="text-xs text-[var(--color-text-muted)]">Simulações e modelos 3D</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('questions')}
          className="surface-card flex items-center gap-3 p-4 text-left transition hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-muted)] cursor-pointer min-h-16"
        >
          <HelpCircle className="h-5 w-5 text-[var(--color-text-secondary)] shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-[var(--color-text)]">Banco de Questões</p>
            <p className="text-xs text-[var(--color-text-muted)]">Mat, Quím e Fís até CESGRANRIO</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('formulas')}
          className="surface-card flex items-center gap-3 p-4 text-left transition hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-muted)] cursor-pointer min-h-16"
        >
          <BookOpen className="h-5 w-5 text-[var(--color-text-secondary)] shrink-0" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-[var(--color-text)]">Fórmulas e Resumos</p>
            <p className="text-xs text-[var(--color-text-muted)]">Unidades SI, erros e exemplos</p>
          </div>
        </button>
      </section>

      <div className="surface-inset flex items-start gap-2.5 px-4 py-3 text-xs text-[var(--color-text-secondary)]">
        <CheckCircle2 className="h-4 w-4 text-[var(--color-primary)] shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          Todos os indicadores refletem exclusivamente suas ações registradas neste aplicativo. Questões geradas e não respondidas não contam como erro.
        </p>
      </div>
    </div>
  );
}
