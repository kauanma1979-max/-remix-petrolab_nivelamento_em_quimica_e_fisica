import { useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Compass,
  ExternalLink,
  Filter,
  GitBranch,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import {
  BRIDGE_LESSONS,
  EXAM_MATRIX_ROWS,
  EXAM_TRACKS,
  UPCOMING_EDITAL_MATH_TOPICS,
} from '../data/examMatrix';
import { Discipline, ExamClassificationOrigin, ExamFocus, PriorityLevel, TabId } from '../types';

interface IndustrialBridgeViewProps {
  examFocus: ExamFocus;
  completedBridgeIds: string[];
  onSetExamFocus: (focus: ExamFocus) => void;
  onToggleBridgeCompleted: (id: string) => void;
  onNavigate: (tab: TabId) => void;
  onOpenStage: (discipline: Discipline, stageNumber: number) => void;
}

function PriorityText({ level }: { level: PriorityLevel }) {
  if (level === 'essencial') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-success)] whitespace-nowrap">
        Essencial
      </span>
    );
  }
  if (level === 'importante') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-secondary-vivid)] whitespace-nowrap">
        Importante
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-text-muted)] whitespace-nowrap">
      Complementar
    </span>
  );
}

function OriginText({ origin }: { origin: ExamClassificationOrigin }) {
  return (
    <span className="text-xs text-[var(--color-text-muted)]">
      Origem: <span className="text-[var(--color-text-secondary)] font-medium">{origin}</span>
    </span>
  );
}

export function IndustrialBridgeView({
  examFocus,
  completedBridgeIds,
  onSetExamFocus,
  onToggleBridgeCompleted,
  onNavigate,
  onOpenStage,
}: IndustrialBridgeViewProps) {
  const [subTab, setSubTab] = useState<'bridge' | 'matrix' | 'upcoming-math'>('bridge');
  const [selectedBridgeTrack, setSelectedBridgeTrack] = useState<'operacao' | 'dutos'>(
    examFocus === 'dutos' ? 'dutos' : 'operacao'
  );
  const [areaFilter, setAreaFilter] = useState<'all' | Discipline | 'ponte' | 'edital-futuro'>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [answers, setAnswers] = useState<Record<string, number>>({});

  const visibleLessons = BRIDGE_LESSONS.filter((l) => l.track === selectedBridgeTrack);
  const completedInTrack = visibleLessons.filter((l) => completedBridgeIds.includes(l.id)).length;

  const filteredMatrixRows = EXAM_MATRIX_ROWS.filter((row) => {
    if (areaFilter !== 'all' && row.area !== areaFilter) return false;
    if (priorityFilter !== 'all') {
      if (examFocus === 'operacao' && row.priorityOperacao !== priorityFilter) return false;
      if (examFocus === 'dutos' && row.priorityDutos !== priorityFilter) return false;
      if (
        examFocus === 'ambas' &&
        row.priorityOperacao !== priorityFilter &&
        row.priorityDutos !== priorityFilter
      ) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Cabeçalho & Seletor de Foco de Prova */}
      <section className="surface-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5 max-w-3xl">
            <p className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--color-primary)]">
              <GitBranch className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Transição Técnica · Matriz Oficial dos Editais</span>
            </p>
            <h1 className="type-page-title">
              Ponte Industrial &amp; Correspondência de Editais
            </h1>
            <p className="type-body">
              Conecte o nivelamento de Matemática, Química e Física aos conteúdos específicos sem misturar os
              programas de <strong className="text-[var(--color-text)]">Petrobras — Operação (Cebraspe)</strong> e{' '}
              <strong className="text-[var(--color-text)]">Transpetro — Dutos e Terminais (Cesgranrio)</strong>.
            </p>
          </div>

          <div className="flex flex-col gap-1.5 sm:min-w-[300px]">
            <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
              Foco de concurso ativo nas trilhas:
            </span>
            <div
              role="group"
              aria-label="Foco de concurso ativo nas trilhas"
              className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-1"
            >
              {(
                [
                  { id: 'ambas', label: 'Ambas' },
                  { id: 'operacao', label: 'Operação' },
                  { id: 'dutos', label: 'Dutos/Term.' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={examFocus === opt.id}
                  onClick={() => {
                    onSetExamFocus(opt.id);
                    if (opt.id === 'operacao' || opt.id === 'dutos') {
                      setSelectedBridgeTrack(opt.id);
                    }
                  }}
                  className={`min-h-10 rounded-md px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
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
        </div>

        {/* Sub-navegação interna */}
        <div
          role="tablist"
          aria-label="Seções da Ponte Industrial"
          className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'bridge'}
            onClick={() => setSubTab('bridge')}
            className={
              subTab === 'bridge'
                ? 'btn-primary !min-h-10 text-xs sm:text-sm'
                : 'btn-secondary !min-h-10 text-xs sm:text-sm'
            }
          >
            <Compass className="h-4 w-4" aria-hidden="true" />
            <span>Ponte Industrial (Percursos A e B)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'matrix'}
            onClick={() => setSubTab('matrix')}
            className={
              subTab === 'matrix'
                ? 'btn-primary !min-h-10 text-xs sm:text-sm'
                : 'btn-secondary !min-h-10 text-xs sm:text-sm'
            }
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            <span>Matriz dos Editais (Sem Mistura)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'upcoming-math'}
            onClick={() => setSubTab('upcoming-math')}
            className={
              subTab === 'upcoming-math'
                ? 'btn-math !min-h-10 text-xs sm:text-sm'
                : 'btn-secondary !min-h-10 text-xs sm:text-sm'
            }
          >
            <Award className="h-4 w-4" aria-hidden="true" />
            <span>Próxima etapa: Matemática do edital</span>
          </button>
        </div>
      </section>

      {/* TAB 1: PONTE INDUSTRIAL */}
      {subTab === 'bridge' && (
        <div className="space-y-5">
          {/* Seletor Percurso A vs Percurso B (acessível por teclado e sem elementos interativos aninhados) */}
          <div className="grid gap-4 md:grid-cols-2">
            {(['operacao', 'dutos'] as const).map((trackId) => {
              const info = EXAM_TRACKS[trackId];
              const isSelected = selectedBridgeTrack === trackId;
              const trackLessons = BRIDGE_LESSONS.filter((l) => l.track === trackId);
              const doneCount = trackLessons.filter((l) => completedBridgeIds.includes(l.id)).length;

              return (
                <div
                  key={trackId}
                  className={`surface-card flex flex-col justify-between p-5 transition-colors ${
                    isSelected
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]/35'
                      : 'hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedBridgeTrack(trackId)}
                    className="text-left cursor-pointer space-y-2 focus-visible:rounded-md"
                  >
                    <div className="meta-inline justify-between">
                      <span className="font-semibold text-[var(--color-primary)]">
                        {trackId === 'operacao'
                          ? 'Percurso A · Operação Petrobras'
                          : 'Percurso B · Dutos e Terminais Transpetro'}
                      </span>
                      <span className="font-mono text-[var(--color-text-secondary)]">
                        Banca: {info.board}
                      </span>
                    </div>
                    <h2 className="font-display text-base font-bold text-[var(--color-text)]">
                      {info.title}
                    </h2>
                    <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                      {info.summary}
                    </p>
                  </button>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3 text-xs">
                    <span className="font-semibold text-[var(--color-text)] tabular-nums">
                      Progresso: {doneCount}/{trackLessons.length} módulos introdutórios
                    </span>
                    <a
                      href={info.editalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-9 items-center gap-1 font-semibold text-[var(--color-primary)] hover:underline underline-offset-4"
                    >
                      <span>Edital oficial</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Lista de Aulas Introdutórias do Percurso Selecionado */}
          <div className="surface-card p-5 sm:p-6">
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[var(--color-border)] pb-4">
              <div>
                <h3 className="type-section-title">
                  {selectedBridgeTrack === 'operacao'
                    ? 'Percurso A — Transição para Operação (Petrobras)'
                    : 'Percurso B — Transição para Dutos e Terminais (Transpetro)'}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
                  Aulas introdutórias vinculadas diretamente ao programa da ênfase ({completedInTrack}/
                  {visibleLessons.length} concluídas).
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenStage('fisica', 5)}
                className="btn-secondary !min-h-10 text-xs"
              >
                Revisar Fluidos (Física E5)
              </button>
            </div>

            <div className="divide-y divide-[var(--color-border)]">
              {visibleLessons.map((lesson) => {
                const isDone = completedBridgeIds.includes(lesson.id);
                const selectedAnswer = answers[lesson.id];
                const hasAnswered = selectedAnswer !== undefined;
                const isCorrect = selectedAnswer === lesson.quickCheck.correctIndex;

                return (
                  <article
                    key={lesson.id}
                    className={`py-5 first:pt-0 last:pb-0 transition-colors ${
                      isDone ? 'rounded-lg bg-[var(--color-success-soft)]/30 px-4 my-2' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1.5">
                        <div className="meta-inline">
                          <span className="font-mono font-bold text-[var(--color-primary)] tabular-nums">
                            Módulo {String(lesson.order).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <OriginText origin={lesson.originLabel} />
                        </div>
                        <h4 className="font-display text-base font-bold text-[var(--color-text)]">
                          {lesson.title}
                        </h4>
                        <p className="text-sm text-[var(--color-text-secondary)] leading-relaxed">
                          {lesson.summary}
                        </p>
                        <p className="text-xs text-[var(--color-math)]">
                          <strong>Base recomendada:</strong>{' '}
                          <span className="text-[var(--color-text-secondary)]">
                            {lesson.prerequisiteFoundations.join(' · ')}
                          </span>
                        </p>
                      </div>

                      <button
                        type="button"
                        aria-pressed={isDone}
                        onClick={() => onToggleBridgeCompleted(lesson.id)}
                        className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          isDone
                            ? 'border-[var(--color-success)] bg-[var(--color-success)] text-white hover:opacity-95'
                            : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-muted)]'
                        }`}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{isDone ? 'Concluído' : 'Marcar como estudado'}</span>
                      </button>
                    </div>

                    <div className="mt-4 grid gap-4 lg:grid-cols-2">
                      <div className="surface-section p-4 space-y-2.5">
                        <p className="text-xs font-semibold text-[var(--color-text)]">
                          Conceitos-chave para o edital
                        </p>
                        <ul className="space-y-1.5 text-xs sm:text-sm text-[var(--color-text-secondary)] leading-relaxed">
                          {lesson.keyPoints.map((pt, i) => (
                            <li key={i} className="flex gap-2">
                              <span className="font-bold text-[var(--color-primary)]" aria-hidden="true">
                                •
                              </span>
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="border-t border-[var(--color-border)] pt-2.5 text-xs text-[var(--color-text-secondary)] leading-relaxed">
                          <strong className="text-[var(--color-text)]">Exemplo aplicado: </strong>
                          {lesson.practicalExample}
                        </p>
                      </div>

                      <div className="surface-section border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-2.5">
                        <p className="text-xs font-semibold text-[var(--color-primary)]">
                          Checagem rápida
                        </p>
                        <p className="text-xs sm:text-sm font-medium text-[var(--color-text)] leading-relaxed">
                          {lesson.quickCheck.prompt}
                        </p>
                        <div className="space-y-1.5">
                          {lesson.quickCheck.options.map((opt, idx) => {
                            const picked = selectedAnswer === idx;
                            const correct = idx === lesson.quickCheck.correctIndex;
                            let cls =
                              'border-[var(--color-border)] bg-[var(--color-surface-muted)] text-[var(--color-text)] hover:bg-[var(--color-surface)]';
                            if (hasAnswered) {
                              if (correct) {
                                cls =
                                  'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)] font-semibold';
                              } else if (picked) {
                                cls =
                                  'border-[var(--color-error-border)] bg-[var(--color-error-soft)] text-[var(--color-error-text)]';
                              }
                            }
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setAnswers((prev) => ({ ...prev, [lesson.id]: idx }))}
                                className={`w-full min-h-10 rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${cls}`}
                              >
                                <span className="font-mono font-bold mr-1.5">
                                  {String.fromCharCode(65 + idx)})
                                </span>
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                        {hasAnswered && (
                          <div
                            role="status"
                            className={`rounded-md border p-2.5 text-xs leading-relaxed ${
                              isCorrect
                                ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
                                : 'border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] text-[var(--color-warning-text)]'
                            }`}
                          >
                            <strong>{isCorrect ? 'Correto! ' : 'Atenção: '}</strong>
                            {lesson.quickCheck.explanation}
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MATRIZ DOS EDITAIS */}
      {subTab === 'matrix' && (
        <div className="space-y-4">
          <div className="surface-card p-4 sm:p-5 space-y-3">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <Filter className="h-4 w-4 text-[var(--color-text-muted)] mr-1" aria-hidden="true" />
                <span className="text-xs font-semibold text-[var(--color-text-secondary)] mr-1">Área:</span>
                {(
                  [
                    { id: 'all', label: 'Todas' },
                    { id: 'matematica', label: 'Matemática' },
                    { id: 'quimica', label: 'Química' },
                    { id: 'fisica', label: 'Física' },
                    { id: 'ponte', label: 'Ponte Industrial' },
                    { id: 'edital-futuro', label: 'Matemática Edital' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={areaFilter === item.id}
                    onClick={() => setAreaFilter(item.id)}
                    className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                      areaFilter === item.id
                        ? 'bg-[var(--color-primary)] text-white'
                        : 'border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--color-text-secondary)] mr-1">Prioridade:</span>
                {(['all', 'essencial', 'importante', 'complementar'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={priorityFilter === p}
                    onClick={() => setPriorityFilter(p)}
                    className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                      priorityFilter === p
                        ? 'bg-[var(--color-surface-dark)] text-white'
                        : 'border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    {p === 'all' ? 'Todas' : p.charAt(0).toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] p-3 text-xs text-[var(--color-warning-text)] leading-relaxed">
              <strong>Critério qualitativo transparente:</strong> Esta matriz não inventa percentuais de
              incidência em prova. Cada classificação explicita se o conteúdo consta no programa específico
              do edital vigente de referência ou se atua como pré-requisito / aplicação complementar.
            </div>
          </div>

          {filteredMatrixRows.length === 0 ? (
            <div className="surface-card p-8 text-center">
              <p className="text-sm font-semibold text-[var(--color-text)]">
                Nenhum item da matriz corresponde aos filtros selecionados.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAreaFilter('all');
                  setPriorityFilter('all');
                }}
                className="btn-secondary mt-3 text-xs"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMatrixRows.map((row) => (
                <div key={row.id} className="surface-card p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="font-display text-base font-bold text-[var(--color-text)]">
                        {row.topic}
                      </h3>
                      <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                        {row.description}
                      </p>
                    </div>
                    {(row.area === 'matematica' || row.area === 'quimica' || row.area === 'fisica') &&
                      row.stageNumber && (
                        <button
                          type="button"
                          onClick={() => onOpenStage(row.area as Discipline, row.stageNumber!)}
                          className="btn-secondary !min-h-10 shrink-0 text-xs"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Abrir módulo</span>
                        </button>
                      )}
                  </div>

                  <div className="grid gap-3 md:grid-cols-2 border-t border-[var(--color-border)] pt-3">
                    <div
                      className={`rounded-lg border p-3 ${
                        examFocus === 'operacao'
                          ? 'border-[var(--color-primary-border)] bg-[var(--color-primary-soft)]/35'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--color-text)]">
                          Petrobras — Operação (Cebraspe 2023.2)
                        </span>
                        <PriorityText level={row.priorityOperacao} />
                      </div>
                      <div className="mt-1">
                        <OriginText origin={row.originOperacao} />
                      </div>
                      <p className="mt-1.5 text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        {row.noteOperacao}
                      </p>
                    </div>

                    <div
                      className={`rounded-lg border p-3 ${
                        examFocus === 'dutos'
                          ? 'border-[var(--color-primary-border)] bg-[var(--color-primary-soft)]/35'
                          : 'border-[var(--color-border)] bg-[var(--color-surface-muted)]/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--color-text)]">
                          Transpetro — Dutos e Terminais (Cesgranrio 2026.3)
                        </span>
                        <PriorityText level={row.priorityDutos} />
                      </div>
                      <div className="mt-1">
                        <OriginText origin={row.originDutos} />
                      </div>
                      <p className="mt-1.5 text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        {row.noteDutos}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Fontes oficiais */}
          <div className="surface-card p-4 sm:p-5 text-xs text-[var(--color-text-secondary)] space-y-2">
            <div className="font-bold text-[var(--color-text)]">Fontes oficiais de referência:</div>
            <ul className="space-y-1.5">
              {(['operacao', 'dutos'] as const).map((k) => (
                <li key={k} className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
                  <span>{EXAM_TRACKS[k].editalTitle}:</span>
                  <a
                    href={EXAM_TRACKS[k].editalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[var(--color-primary)] hover:underline"
                  >
                    <span>Acessar documento oficial</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-[var(--color-text-muted)]">
              Observação: confira sempre eventuais retificações oficiais antes de considerar um tópico vigente.
              Esta matriz reflete exclusivamente os editais citados acima.
            </p>
          </div>
        </div>
      )}

      {/* TAB 3: PRÓXIMA ETAPA: MATEMÁTICA DO EDITAL */}
      {subTab === 'upcoming-math' && (
        <div className="space-y-5">
          <div className="surface-card border-[var(--color-math-border)] bg-[var(--color-math-soft)]/40 p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-math)]">
                  <Award className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Separação Pedagógica · Fora do Escopo M1–M5</span>
                </p>
                <h2 className="type-section-title">
                  Próxima etapa: Matemática do edital (Conhecimentos Gerais)
                </h2>
                <p className="max-w-3xl text-sm text-[var(--color-text-secondary)] leading-relaxed">
                  A trilha de <strong className="text-[var(--color-text)]">Matemática Básica (M1–M5)</strong> recupera os fundamentos indispensáveis
                  para você estudar Química, Física e cálculos operacionais sem travar em frações, potências,
                  regra de três, conversões ou equações. Ela <strong className="text-[var(--color-text)]">não substitui</strong> todo o programa
                  de Matemática de Conhecimentos Gerais da Transpetro 2026.3.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('mathematics')}
                className="btn-math shrink-0 text-xs"
              >
                Ir para Matemática Básica (M1–M5)
              </button>
            </div>
          </div>

          <div className="surface-card p-5 sm:p-6">
            <h3 className="type-section-title">
              Tópicos previstos além do nivelamento inicial M1–M5
            </h3>
            <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
              Estrutura preparada para futura expansão do currículo de Conhecimentos Gerais, sem misturar com
              a recuperação inicial de base:
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {UPCOMING_EDITAL_MATH_TOPICS.map((topic) => (
                <div
                  key={topic.title}
                  className="surface-section border border-[var(--color-border)] p-4"
                >
                  <div className="text-sm font-bold text-[var(--color-text)]">{topic.title}</div>
                  <p className="mt-1 text-xs text-[var(--color-text-secondary)] leading-relaxed">
                    {topic.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
