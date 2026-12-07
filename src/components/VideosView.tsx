import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  Filter,
  Play,
  PlaySquare,
  RotateCcw,
  Search,
  Video,
} from 'lucide-react';
import {
  KHAN_COMPLEMENTARY_SOURCE,
  VIDEO_CATALOG_TOPICS,
  VIDEO_MODULES_META,
  VIDEO_RESOURCES,
  buildYouTubeSearchUrl,
} from '../data/videos';
import {
  Discipline,
  PriorityLevel,
  VideoCatalogTopic,
  VideoResource,
  VideoStudyStatus,
  VideoTopicDifficulty,
} from '../types';

interface VideosViewProps {
  watchedVideoIds: string[];
  videoTopicStatuses: Record<string, VideoStudyStatus>;
  onToggleWatched: (videoId: string) => void;
  onSetTopicStatus: (topicId: string, status: VideoStudyStatus) => void;
}

type ViewMode = 'catalog' | 'legacy';
type StatusFilter = 'all' | 'nao_estudados' | 'em_andamento' | 'assistido';

const PRIORITY_LABELS: Record<PriorityLevel, { label: string; tone: string }> = {
  essencial: { label: 'Essencial', tone: 'text-[var(--color-error)] font-bold' },
  importante: { label: 'Importante', tone: 'text-[var(--color-warning)] font-semibold' },
  complementar: { label: 'Complementar', tone: 'text-[var(--color-text-muted)] font-medium' },
};

const DIFFICULTY_LABELS: Record<VideoTopicDifficulty, string> = {
  basico: 'Básico',
  intermediario: 'Intermediário',
  aplicado: 'Aplicado',
};

const STATUS_OPTIONS: { value: VideoStudyStatus; label: string }[] = [
  { value: 'nao_iniciado', label: 'Não iniciado' },
  { value: 'em_andamento', label: 'Em andamento' },
  { value: 'assistido', label: 'Assistido' },
];

function disciplineLabel(d: Discipline): string {
  return d === 'matematica' ? 'Matemática Básica' : d === 'quimica' ? 'Química' : 'Física';
}

function disciplineTone(d: Discipline): string {
  return d === 'matematica'
    ? 'text-[var(--color-math)]'
    : d === 'quimica'
      ? 'text-[var(--color-primary)]'
      : 'text-[var(--color-secondary)]';
}

function disciplineBtnClass(d: Discipline): string {
  return d === 'matematica' ? 'btn-math' : d === 'quimica' ? 'btn-primary' : 'btn-physics';
}

export function VideosView({
  watchedVideoIds,
  videoTopicStatuses,
  onToggleWatched,
  onSetTopicStatus,
}: VideosViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('catalog');
  const [discFilter, setDiscFilter] = useState<'all' | Discipline>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [subtopicFilter, setSubtopicFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const videoResourceMap = useMemo(() => {
    const map: Record<string, VideoResource> = {};
    VIDEO_RESOURCES.forEach((v) => {
      map[v.id] = v;
    });
    return map;
  }, []);

  const availableModules = useMemo(() => {
    if (discFilter === 'all') {
      return [
        { value: '1', label: 'Módulo M1' },
        { value: '2', label: 'Módulo M2' },
        { value: '3', label: 'Módulo M3' },
        { value: '4', label: 'Módulo M4' },
        { value: '5', label: 'Módulo M5' },
      ];
    }
    return VIDEO_MODULES_META.filter((m) => m.discipline === discFilter).map((m) => ({
      value: String(m.moduleNumber),
      label: m.title,
    }));
  }, [discFilter]);

  const availableSubtopics = useMemo(() => {
    const set = new Set<string>();
    VIDEO_CATALOG_TOPICS.forEach((topic) => {
      if (discFilter !== 'all' && topic.discipline !== discFilter) return;
      if (moduleFilter !== 'all' && String(topic.moduleNumber) !== moduleFilter) return;
      set.add(topic.subtopicGroup);
    });
    return Array.from(set);
  }, [discFilter, moduleFilter]);

  const getTopicStatus = (topicId: string): VideoStudyStatus =>
    videoTopicStatuses[topicId] ?? 'nao_iniciado';

  const filteredTopics = useMemo(() => {
    const q = search.trim().toLowerCase();
    return VIDEO_CATALOG_TOPICS.filter((topic) => {
      if (discFilter !== 'all' && topic.discipline !== discFilter) return false;
      if (moduleFilter !== 'all' && String(topic.moduleNumber) !== moduleFilter) return false;
      if (subtopicFilter !== 'all' && topic.subtopicGroup !== subtopicFilter) return false;
      if (priorityFilter !== 'all' && topic.priority !== priorityFilter) return false;

      const st = getTopicStatus(topic.id);
      if (statusFilter === 'nao_estudados' && st !== 'nao_iniciado') return false;
      if (statusFilter === 'em_andamento' && st !== 'em_andamento') return false;
      if (statusFilter === 'assistido' && st !== 'assistido') return false;

      if (q) {
        const hit =
          topic.title.toLowerCase().includes(q) ||
          topic.description.toLowerCase().includes(q) ||
          topic.subtopicGroup.toLowerCase().includes(q) ||
          topic.moduleTitle.toLowerCase().includes(q) ||
          topic.youtubeQuery.toLowerCase().includes(q) ||
          topic.examCorrespondence.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [discFilter, moduleFilter, subtopicFilter, priorityFilter, statusFilter, search, videoTopicStatuses]);

  const filteredLegacy = useMemo(() => {
    const q = search.trim().toLowerCase();
    return VIDEO_RESOURCES.filter((v) => {
      if (discFilter !== 'all' && v.discipline !== discFilter) return false;
      if (statusFilter === 'nao_estudados' && watchedVideoIds.includes(v.id)) return false;
      if (statusFilter === 'assistido' && !watchedVideoIds.includes(v.id)) return false;
      if (q) {
        const hit =
          v.title.toLowerCase().includes(q) ||
          v.topic.toLowerCase().includes(q) ||
          v.channel.toLowerCase().includes(q) ||
          v.description.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [discFilter, statusFilter, search, watchedVideoIds]);

  const counts = useMemo(() => {
    const math = VIDEO_CATALOG_TOPICS.filter((t) => t.discipline === 'matematica').length;
    const chem = VIDEO_CATALOG_TOPICS.filter((t) => t.discipline === 'quimica').length;
    const phys = VIDEO_CATALOG_TOPICS.filter((t) => t.discipline === 'fisica').length;
    let assistido = 0;
    let emAndamento = 0;
    VIDEO_CATALOG_TOPICS.forEach((t) => {
      const st = videoTopicStatuses[t.id] ?? 'nao_iniciado';
      if (st === 'assistido') assistido += 1;
      else if (st === 'em_andamento') emAndamento += 1;
    });
    const naoIniciado = VIDEO_CATALOG_TOPICS.length - assistido - emAndamento;
    const legacyWatched = VIDEO_RESOURCES.filter((v) => watchedVideoIds.includes(v.id)).length;
    return { math, chem, phys, assistido, emAndamento, naoIniciado, legacyWatched };
  }, [videoTopicStatuses, watchedVideoIds]);

  const handleDisciplineChange = (next: 'all' | Discipline) => {
    setDiscFilter(next);
    setSubtopicFilter('all');
  };

  const handleModuleChange = (next: string) => {
    setModuleFilter(next);
    setSubtopicFilter('all');
  };

  const resetFilters = () => {
    setDiscFilter('all');
    setModuleFilter('all');
    setSubtopicFilter('all');
    setPriorityFilter('all');
    setStatusFilter('all');
    setSearch('');
  };

  const hasActiveFilters =
    discFilter !== 'all' ||
    moduleFilter !== 'all' ||
    subtopicFilter !== 'all' ||
    priorityFilter !== 'all' ||
    statusFilter !== 'all' ||
    search.trim() !== '';

  const handleSearchYouTube = (query: string) => {
    const url = buildYouTubeSearchUrl(query);
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    }
  };

  const handleCopyQuery = async (topicId: string, query: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(query);
      } else {
        const area = document.createElement('textarea');
        area.value = query;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopiedId(topicId);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === topicId ? null : cur));
      }, 2000);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho e Filtros */}
      <section className="surface-card p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="type-eyebrow text-[var(--color-primary)]">
              Petrobras Operação (2023.2) · Transpetro Dutos e Terminais (2026.3)
            </p>
            <h2 className="type-page-title mt-1 flex items-center gap-2">
              <PlaySquare className="h-5 w-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
              <span>BIBLIOTECA DE VIDEOAULAS</span>
            </h2>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              Encontre aulas específicas para dominar cada assunto do nivelamento.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-1">
              <button
                type="button"
                onClick={() => setViewMode('catalog')}
                aria-pressed={viewMode === 'catalog'}
                className={`min-h-10 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap tabular-nums ${
                  viewMode === 'catalog'
                    ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                }`}
              >
                Catálogo por Assunto ({VIDEO_CATALOG_TOPICS.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('legacy')}
                aria-pressed={viewMode === 'legacy'}
                className={`min-h-10 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap tabular-nums ${
                  viewMode === 'legacy'
                    ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text)]'
                }`}
              >
                Links Diretos ({VIDEO_RESOURCES.length})
              </button>
            </div>
          </div>
        </div>

        {/* Resumo numérico compacto */}
        <div className="meta-inline mt-3 tabular-nums">
          <span>
            <strong className="text-[var(--color-text)]">{VIDEO_CATALOG_TOPICS.length}</strong> assuntos organizados
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-[var(--color-success)] font-medium">
            {counts.assistido} assistido(s)
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-[var(--color-info-text)] font-medium">
            {counts.emAndamento} em andamento
          </span>
          <span aria-hidden="true">·</span>
          <span>{counts.naoIniciado} não iniciado(s)</span>
          <span aria-hidden="true">·</span>
          <span>
            Acervo direto: {counts.legacyWatched}/{VIDEO_RESOURCES.length} assistidos
          </span>
        </div>

        {/* Pesquisa geral + Disciplina */}
        <div className="mt-5 space-y-3 border-t border-[var(--color-border)] pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[230px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar assunto pelo nome, módulo ou termo..."
                aria-label="Buscar assunto na biblioteca de videoaulas"
                className="input-control pl-9"
              />
            </div>

            <button
              type="button"
              onClick={() => handleDisciplineChange('all')}
              className={`min-h-11 rounded-lg border px-3.5 py-2 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                discFilter === 'all'
                  ? 'border-[var(--color-text)] bg-[var(--color-text)] text-white'
                  : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
              }`}
            >
              Todas ({viewMode === 'catalog' ? VIDEO_CATALOG_TOPICS.length : VIDEO_RESOURCES.length})
            </button>
            <button
              type="button"
              onClick={() => handleDisciplineChange('matematica')}
              className={`${discFilter === 'matematica' ? 'btn-math' : 'btn-secondary !min-h-11'} tabular-nums`}
            >
              Matemática ({counts.math})
            </button>
            <button
              type="button"
              onClick={() => handleDisciplineChange('quimica')}
              className={`${discFilter === 'quimica' ? 'btn-primary' : 'btn-secondary !min-h-11'} tabular-nums`}
            >
              Química ({counts.chem})
            </button>
            <button
              type="button"
              onClick={() => handleDisciplineChange('fisica')}
              className={`${discFilter === 'fisica' ? 'btn-physics' : 'btn-secondary !min-h-11'} tabular-nums`}
            >
              Física ({counts.phys})
            </button>
          </div>

          {viewMode === 'catalog' && (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <select
                aria-label="Filtrar por módulo"
                value={moduleFilter}
                onChange={(e) => handleModuleChange(e.target.value)}
                className="input-control"
              >
                <option value="all">Todos os módulos (M1–M5)</option>
                {availableModules.map((mod) => (
                  <option key={mod.value} value={mod.value}>
                    {mod.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por subtópico"
                value={subtopicFilter}
                onChange={(e) => setSubtopicFilter(e.target.value)}
                className="input-control"
              >
                <option value="all">Todos os subtópicos ({availableSubtopics.length})</option>
                {availableSubtopics.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Filtros de prioridade e status */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'catalog' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-[var(--color-text-muted)] mr-1">
                    Prioridade:
                  </span>
                  {(
                    [
                      { id: 'all', label: 'Todas' },
                      { id: 'essencial', label: 'Essencial' },
                      { id: 'importante', label: 'Importante' },
                      { id: 'complementar', label: 'Complementar' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setPriorityFilter(item.id)}
                      aria-pressed={priorityFilter === item.id}
                      className={`min-h-10 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                        priorityFilter === item.id
                          ? 'border-[var(--color-text)] bg-[var(--color-text)] text-white'
                          : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--color-text-muted)] mr-1">
                  Progresso:
                </span>
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'nao_estudados', label: 'Não estudados' },
                    ...(viewMode === 'catalog' ? [{ id: 'em_andamento', label: 'Em andamento' }] : []),
                    { id: 'assistido', label: 'Já estudados' },
                  ] as { id: StatusFilter; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStatusFilter(item.id)}
                    aria-pressed={statusFilter === item.id}
                    className={`min-h-10 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                      statusFilter === item.id
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="btn-secondary !min-h-10"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <p className="meta-inline">
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">
                Exibindo{' '}
                <strong>
                  {viewMode === 'catalog' ? filteredTopics.length : filteredLegacy.length}
                </strong>{' '}
                {viewMode === 'catalog'
                  ? `de ${VIDEO_CATALOG_TOPICS.length} assuntos`
                  : `de ${VIDEO_RESOURCES.length} links diretos`}
              </span>
            </p>
          )}
        </div>
      </section>

      {/* Visualização 1: Catálogo Inteligente por Assunto (147 tópicos) */}
      {viewMode === 'catalog' ? (
        filteredTopics.length === 0 ? (
          <div className="surface-card p-8 text-center">
            <p className="text-base font-semibold text-[var(--color-text)]">
              Nenhum assunto encontrado para os filtros selecionados.
            </p>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              Limpe os filtros para visualizar todos os módulos de Matemática Básica, Química e Física.
            </p>
            <button type="button" onClick={resetFilters} className="btn-primary mt-4">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Mostrar todos os assuntos</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {filteredTopics.map((topic: VideoCatalogTopic) => {
              const status = getTopicStatus(topic.id);
              const priorityInfo = PRIORITY_LABELS[topic.priority];
              const linkedResources = (topic.linkedVideoIds ?? [])
                .map((id) => videoResourceMap[id])
                .filter((r): r is VideoResource => Boolean(r));
              const isCopied = copiedId === topic.id;

              return (
                <article
                  key={topic.id}
                  className={`surface-card flex flex-col justify-between p-5 transition ${
                    status === 'assistido' ? 'border-[var(--color-success-border)]' : ''
                  }`}
                >
                  <div>
                    <div className="meta-inline">
                      <span className={`font-semibold ${disciplineTone(topic.discipline)}`}>
                        {disciplineLabel(topic.discipline)} · {topic.moduleCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[var(--color-text-secondary)]">
                        {topic.subtopicGroup}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={priorityInfo.tone}>{priorityInfo.label}</span>
                      <span aria-hidden="true">·</span>
                      <span>Nível {DIFFICULTY_LABELS[topic.difficulty]}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {topic.pedagogicalRole === 'principal' ? 'Estudo principal' : 'Complementar'}
                      </span>
                    </div>

                    <h3 className="mt-2 font-display text-base font-bold text-[var(--color-text)]">
                      <span className="font-mono text-xs text-[var(--color-text-muted)] tabular-nums mr-1.5">
                        #{String(topic.order).padStart(2, '0')}
                      </span>
                      {topic.title}
                    </h3>

                    <p className="mt-1.5 text-sm text-[var(--color-text-secondary)] leading-relaxed">
                      {topic.description}
                    </p>

                    <p className="mt-2 text-xs text-[var(--color-text-muted)]">
                      <strong className="font-semibold text-[var(--color-text-secondary)]">
                        Correspondência:
                      </strong>{' '}
                      {topic.examCorrespondence}
                    </p>

                    {/* Pesquisa recomendada no YouTube + copiar */}
                    <div className="surface-section mt-3 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">
                            Pesquisa recomendada no YouTube
                          </p>
                          <p className="mt-0.5 text-xs font-medium text-[var(--color-text)] break-words">
                            &ldquo;{topic.youtubeQuery}&rdquo;
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyQuery(topic.id, topic.youtubeQuery)}
                          aria-label={`Copiar pesquisa de ${topic.title}`}
                          className="inline-flex min-h-9 items-center gap-1 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text)] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[var(--color-success)]" aria-hidden="true" />
                              <span className="text-[var(--color-success)]">Copiada</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copiar</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Vídeos diretos preservados vinculados quando aplicável */}
                    {linkedResources.length > 0 && (
                      <div className="mt-2.5 space-y-1">
                        {linkedResources.map((res) => (
                          <div
                            key={res.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]"
                          >
                            <a
                              href={res.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-medium text-[var(--color-primary)] hover:underline"
                            >
                              <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                {res.linkType === 'curso'
                                  ? `Fonte complementar: ${res.channel}`
                                  : `Referência cadastrada: ${res.channel}`}
                              </span>
                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Ação principal + controle manual de status */}
                  <div className="mt-4 flex flex-col gap-3 border-t border-[var(--color-border)] pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={() => handleSearchYouTube(topic.youtubeQuery)}
                      className={disciplineBtnClass(topic.discipline)}
                    >
                      <Play className="h-4 w-4 fill-current shrink-0" aria-hidden="true" />
                      <span>PESQUISAR AULA NO YOUTUBE</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </button>

                    <div
                      role="group"
                      aria-label={`Status de estudo para ${topic.title}`}
                      className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-1"
                    >
                      {STATUS_OPTIONS.map((opt) => {
                        const active = status === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => onSetTopicStatus(topic.id, opt.value)}
                            aria-pressed={active}
                            className={`inline-flex min-h-9 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                              active
                                ? opt.value === 'assistido'
                                  ? 'bg-[var(--color-success-soft)] text-[var(--color-success-text)] shadow-sm'
                                  : opt.value === 'em_andamento'
                                    ? 'bg-[var(--color-info-soft)] text-[var(--color-info-text)] shadow-sm'
                                    : 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm'
                                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
                            }`}
                          >
                            {opt.value === 'assistido' ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : opt.value === 'em_andamento' ? (
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <Circle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        /* Visualização 2: Acervo Direto Preservado (21 links originais + Khan Academy) */
        <div className="space-y-4">
          <div className="surface-card p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-[var(--color-text)]">
                {KHAN_COMPLEMENTARY_SOURCE.title}
              </p>
              <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                {KHAN_COMPLEMENTARY_SOURCE.description}
              </p>
            </div>
            <a
              href={KHAN_COMPLEMENTARY_SOURCE.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary !min-h-11 shrink-0"
            >
              <span>Abrir Khan Academy</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>

          {filteredLegacy.length === 0 ? (
            <div className="surface-card p-8 text-center">
              <p className="text-base font-semibold text-[var(--color-text)]">
                Nenhuma videoaula direta corresponde à sua busca.
              </p>
              <button type="button" onClick={resetFilters} className="btn-primary mt-4">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Mostrar todos os links diretos</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredLegacy.map((vid) => {
                const watched = watchedVideoIds.includes(vid.id);
                const isMath = vid.discipline === 'matematica';
                const isChem = vid.discipline === 'quimica';
                const labelTone = disciplineTone(vid.discipline);
                const btnTone = disciplineBtnClass(vid.discipline);

                return (
                  <article
                    key={vid.id}
                    className={`surface-card flex flex-col justify-between p-5 transition ${
                      watched ? 'border-[var(--color-success-border)]' : ''
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="meta-inline">
                          <span className={`font-semibold ${labelTone}`}>
                            {disciplineLabel(vid.discipline)} ·{' '}
                            {isMath ? `Módulo ${vid.stageNumber}` : `Etapa ${vid.stageNumber}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[var(--color-text-secondary)]">
                            {vid.topic}
                          </span>
                        </div>
                        <span className="font-mono text-xs text-[var(--color-text-muted)]">
                          {vid.linkType === 'video'
                            ? 'Vídeo YouTube'
                            : vid.linkType === 'curso'
                              ? 'Curso Externo'
                              : 'Busca YouTube'}
                        </span>
                      </div>

                      <h3 className="mt-2 font-display text-base font-bold text-[var(--color-text)] flex items-start gap-2">
                        <Video
                          className={`h-4 w-4 shrink-0 mt-1 ${labelTone}`}
                          aria-hidden="true"
                        />
                        <span>{vid.title}</span>
                      </h3>
                      <p className="mt-1 text-xs font-medium text-[var(--color-text-muted)]">
                        Canal / Fonte: {isChem ? `${vid.channel}` : vid.channel}
                      </p>
                      <p className="mt-2.5 text-sm text-[var(--color-text-secondary)] leading-relaxed">
                        {vid.description}
                      </p>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3.5">
                      <a
                        href={vid.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={btnTone}
                      >
                        <span>Abrir aula</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>

                      <button
                        type="button"
                        onClick={() => onToggleWatched(vid.id)}
                        aria-pressed={watched}
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                          watched
                            ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
                            : 'border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-muted)]'
                        }`}
                      >
                        {watched ? (
                          <>
                            <CheckCircle2
                              className="h-4 w-4 text-[var(--color-success)]"
                              aria-hidden="true"
                            />
                            <span>Assistida</span>
                          </>
                        ) : (
                          <>
                            <Circle
                              className="h-4 w-4 text-[var(--color-text-muted)]"
                              aria-hidden="true"
                            />
                            <span>Marcar como assistida</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
