import { useCallback, useEffect, useState } from 'react';
import {
  AITutorBridge,
  AttemptRecord,
  Discipline,
  EvaluationRecord,
  ExamFocus,
  LearningModeResult,
  MasteryStatus,
  StageContent,
  StageProgress,
  StudentProfile,
  StudentProgressState,
  SubtopicStats,
  VideoStudyStatus,
} from '../types';
import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { MATH_TRACK } from '../data/mathTrack';
import { PHYSICS_TRACK } from '../data/physicsTrack';

const STORAGE_KEY = 'petrolab_nivelamento_v1';
const LEGACY_STORAGE_KEY = 'petralab_nivelamento_v1';
const IDB_NAME = 'petrolab_db';
const IDB_STORE = 'progress_backup';
const IDB_KEY = 'state_v1';

type StageMapKey = 'mathStages' | 'chemistryStages' | 'physicsStages';

function stageKeyForDiscipline(discipline: Discipline): StageMapKey {
  if (discipline === 'matematica') return 'mathStages';
  if (discipline === 'quimica') return 'chemistryStages';
  return 'physicsStages';
}

function trackForDiscipline(discipline: Discipline): StageContent[] {
  if (discipline === 'matematica') return MATH_TRACK;
  if (discipline === 'quimica') return CHEMISTRY_TRACK;
  return PHYSICS_TRACK;
}

function createInitialStageProgress(unlocked: boolean): StageProgress {
  return {
    diagnosticCompleted: false,
    diagnosticScorePercent: null,
    studiedSubtopics: [],
    masteredSubtopics: [],
    selfExplanation: '',
    evaluationCompleted: false,
    bestEvaluationPercent: null,
    unlocked,
    completed: false,
    lastStudiedAt: null,
  };
}

export function createDefaultState(): StudentProgressState {
  const mathStages: Record<number, StageProgress> = {};
  MATH_TRACK.forEach((stage) => {
    mathStages[stage.stageNumber] = createInitialStageProgress(stage.stageNumber === 1);
  });

  const chemistryStages: Record<number, StageProgress> = {};
  CHEMISTRY_TRACK.forEach((stage) => {
    chemistryStages[stage.stageNumber] = createInitialStageProgress(stage.stageNumber === 1);
  });

  const physicsStages: Record<number, StageProgress> = {};
  PHYSICS_TRACK.forEach((stage) => {
    physicsStages[stage.stageNumber] = createInitialStageProgress(stage.stageNumber === 1);
  });

  const subtopicStats: Record<string, SubtopicStats> = {};
  [...MATH_TRACK, ...CHEMISTRY_TRACK, ...PHYSICS_TRACK].forEach((stage) => {
    stage.subtopics.forEach((sub) => {
      subtopicStats[sub.id] = {
        subtopicId: sub.id,
        subtopicTitle: sub.title,
        discipline: stage.discipline,
        stageNumber: stage.stageNumber,
        generatedCount: 0,
        answeredCount: 0,
        correctCount: 0,
        wrongCount: 0,
        attempts: 0,
        lastReviewedAt: null,
        status: 'nao_iniciado',
      };
    });
  });

  return {
    profile: null,
    examFocus: 'ambas',
    mathStages,
    chemistryStages,
    physicsStages,
    attempts: [],
    evaluations: [],
    subtopicStats,
    generatedQuestionIds: [],
    watchedVideoIds: [],
    videoTopicStatuses: {},
    favoriteFormulaIds: [],
    completedBridgeIds: [],
    mathInitialDiagnostic: {
      completed: false,
      scorePercent: null,
      recommendedModules: [],
      weakSkills: [],
      completedAt: null,
    },
    studySeconds: {
      matematica: 0,
      quimica: 0,
      fisica: 0,
    },
    periodicLearningStats: [],
    lastRecommended: {
      discipline: 'matematica',
      stageNumber: 1,
    },
  };
}

function normalizeVideoTopicStatuses(
  raw: unknown
): Record<string, VideoStudyStatus> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, VideoStudyStatus> = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, val]) => {
    if (val === 'nao_iniciado' || val === 'em_andamento' || val === 'assistido') {
      result[key] = val;
    }
  });
  return result;
}

export function normalizeLoadedState(raw: Partial<StudentProgressState> | null): StudentProgressState {
  const defaults = createDefaultState();
  if (!raw) return defaults;

  const mergeStages = (
    defaultMap: Record<number, StageProgress>,
    rawMap?: Record<number, StageProgress>
  ): Record<number, StageProgress> => {
    const merged: Record<number, StageProgress> = { ...defaultMap };
    if (rawMap && typeof rawMap === 'object') {
      Object.keys(defaultMap).forEach((k) => {
        const num = Number(k);
        if (rawMap[num]) {
          merged[num] = {
            ...defaultMap[num],
            ...rawMap[num],
          };
        }
      });
    }
    if (merged[1]) {
      merged[1].unlocked = true;
    }
    return merged;
  };

  const mergedMath = mergeStages(defaults.mathStages, raw.mathStages);
  const mergedChem = mergeStages(defaults.chemistryStages, raw.chemistryStages);
  const mergedPhys = mergeStages(defaults.physicsStages, raw.physicsStages);

  const mergedSubtopics: Record<string, SubtopicStats> = { ...defaults.subtopicStats };
  if (raw.subtopicStats && typeof raw.subtopicStats === 'object') {
    // Preserva quaisquer chaves históricas mesmo além dos padrões atuais
    Object.keys(raw.subtopicStats).forEach((subId) => {
      const existing = raw.subtopicStats?.[subId];
      if (existing) {
        mergedSubtopics[subId] = defaults.subtopicStats[subId]
          ? { ...defaults.subtopicStats[subId], ...existing }
          : existing;
      }
    });
  }

  const rawStudy = (raw.studySeconds ?? {}) as Partial<StudentProgressState['studySeconds']>;
  const safeStudySeconds = {
    matematica: typeof rawStudy.matematica === 'number' && Number.isFinite(rawStudy.matematica) ? rawStudy.matematica : 0,
    quimica: typeof rawStudy.quimica === 'number' && Number.isFinite(rawStudy.quimica) ? rawStudy.quimica : 0,
    fisica: typeof rawStudy.fisica === 'number' && Number.isFinite(rawStudy.fisica) ? rawStudy.fisica : 0,
  };

  // Se o usuário já tinha progresso salvo (Química/Física), preserva integralmente sua recomendação anterior
  const preservedLastRecommended =
    raw.lastRecommended &&
    (raw.lastRecommended.discipline === 'matematica' ||
      raw.lastRecommended.discipline === 'quimica' ||
      raw.lastRecommended.discipline === 'fisica')
      ? raw.lastRecommended
      : raw.chemistryStages || raw.physicsStages
        ? { discipline: 'quimica' as Discipline, stageNumber: 1 }
        : defaults.lastRecommended;

  return {
    profile: raw.profile ?? null,
    examFocus: raw.examFocus ?? 'ambas',
    mathStages: mergedMath,
    chemistryStages: mergedChem,
    physicsStages: mergedPhys,
    attempts: Array.isArray(raw.attempts) ? raw.attempts : [],
    evaluations: Array.isArray(raw.evaluations) ? raw.evaluations : [],
    subtopicStats: mergedSubtopics,
    generatedQuestionIds: Array.isArray(raw.generatedQuestionIds) ? raw.generatedQuestionIds : [],
    watchedVideoIds: Array.isArray(raw.watchedVideoIds) ? raw.watchedVideoIds : [],
    videoTopicStatuses: normalizeVideoTopicStatuses(raw.videoTopicStatuses),
    favoriteFormulaIds: Array.isArray(raw.favoriteFormulaIds) ? raw.favoriteFormulaIds : [],
    completedBridgeIds: Array.isArray(raw.completedBridgeIds) ? raw.completedBridgeIds : [],
    mathInitialDiagnostic: raw.mathInitialDiagnostic
      ? { ...defaults.mathInitialDiagnostic!, ...raw.mathInitialDiagnostic }
      : defaults.mathInitialDiagnostic,
    studySeconds: safeStudySeconds,
    periodicLearningStats: Array.isArray(raw.periodicLearningStats) ? raw.periodicLearningStats : [],
    lastRecommended: preservedLastRecommended,
  };
}

function loadFromLocalStorage(): { state: StudentProgressState; warning: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return { state: createDefaultState(), warning: null };
    const parsed = JSON.parse(raw) as Partial<StudentProgressState> | null;
    if (!parsed || typeof parsed !== 'object') {
      return {
        state: createDefaultState(),
        warning: 'Dados locais antigos estavam ilegíveis; estado inicial seguro carregado sem apagar backups.',
      };
    }
    return { state: normalizeLoadedState(parsed), warning: null };
  } catch {
    return {
      state: createDefaultState(),
      warning: 'Não foi possível ler o armazenamento local (localStorage). Tente restaurar um backup JSON se necessário.',
    };
  }
}

async function saveToIndexedDB(state: StudentProgressState): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return true;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(state, IDB_KEY);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      };
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function loadFromIndexedDB(): Promise<StudentProgressState | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
          getReq.onsuccess = () => {
            resolve(getReq.result ? normalizeLoadedState(getReq.result) : null);
          };
          getReq.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function computeStatus(stats: SubtopicStats): MasteryStatus {
  if (stats.answeredCount === 0) {
    return stats.generatedCount > 0 ? 'em_aprendizado' : 'nao_iniciado';
  }
  const accuracy = stats.correctCount / stats.answeredCount;
  if (accuracy >= 0.8 && stats.correctCount >= 1) {
    return 'dominado';
  }
  if (stats.wrongCount > 0) {
    return 'em_revisao';
  }
  return 'em_aprendizado';
}

// Ponte preparada para futura conexão com tutor inteligente em nuvem
export const aiTutorBridge: AITutorBridge = {
  isConfigured: false,
  async generateTargetedFeedback({ discipline, stageNumber, weakSubtopics, studentExplanation }) {
    const discName =
      discipline === 'matematica' ? 'Matemática' : discipline === 'quimica' ? 'Química' : 'Física';
    const weakText =
      weakSubtopics.length > 0
        ? `Subtópicos prioritários para revisão imediata: ${weakSubtopics.join(', ')}.`
        : 'Revise os exemplos passo a passo e as pegadinhas da etapa.';
    const explHint =
      studentExplanation.trim().length < 25
        ? 'Sua autoexplicação ficou muito curta — tente reescrever com causa, conceito e exemplo prático.'
        : 'Sua autoexplicação foi registrada no histórico pedagógico.';
    return `Diagnóstico do Tutor Local (${discName} · Etapa ${stageNumber}): ${weakText} ${explHint}`;
  },
};

export function useProgressStore() {
  const [initialLoad] = useState(() => loadFromLocalStorage());
  const [state, setState] = useState<StudentProgressState>(initialLoad.state);
  const [storageWarning, setStorageWarning] = useState<string | null>(initialLoad.warning);

  // Hidrata do IndexedDB caso localStorage esteja vazio (ex.: cache limpo parcialmente)
  useEffect(() => {
    let mounted = true;
    if (!localStorage.getItem(STORAGE_KEY) && !localStorage.getItem(LEGACY_STORAGE_KEY)) {
      loadFromIndexedDB().then((idbState) => {
        if (mounted && idbState) {
          setState(idbState);
        }
      });
    }
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const serialized = JSON.stringify(state);
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      setStorageWarning(
        'Limite de armazenamento local atingido (QuotaExceededError). Exporte seu backup JSON para não perder alterações.'
      );
    }
    void saveToIndexedDB(state).then((ok) => {
      if (!ok && typeof indexedDB !== 'undefined') {
        setStorageWarning((prev) =>
          prev ?? 'Aviso: não foi possível espelhar no IndexedDB; mantenha um backup JSON exportado.'
        );
      }
    });
  }, [state]);

  const dismissStorageWarning = useCallback(() => setStorageWarning(null), []);

  const setProfile = useCallback((profile: StudentProfile | null) => {
    setState((prev) => ({ ...prev, profile }));
  }, []);

  const setExamFocus = useCallback((examFocus: ExamFocus) => {
    setState((prev) => ({ ...prev, examFocus }));
  }, []);

  const addStudySeconds = useCallback((discipline: Discipline, seconds: number) => {
    setState((prev) => ({
      ...prev,
      studySeconds: {
        ...prev.studySeconds,
        [discipline]: (prev.studySeconds[discipline] ?? 0) + seconds,
      },
    }));
  }, []);

  const registerGeneratedQuestions = useCallback((questionIds: string[], subtopicIds: string[]) => {
    setState((prev) => {
      const idSet = new Set(prev.generatedQuestionIds);
      let changed = false;
      questionIds.forEach((id) => {
        if (!idSet.has(id)) {
          idSet.add(id);
          changed = true;
        }
      });

      const nextSubtopics = { ...prev.subtopicStats };
      subtopicIds.forEach((subId) => {
        const cur = nextSubtopics[subId];
        if (cur && cur.generatedCount === 0) {
          nextSubtopics[subId] = {
            ...cur,
            generatedCount: cur.generatedCount + 1,
          };
          changed = true;
        }
      });

      if (!changed) return prev;
      return {
        ...prev,
        generatedQuestionIds: Array.from(idSet),
        subtopicStats: nextSubtopics,
      };
    });
  }, []);

  const markSubtopicStudied = useCallback(
    (discipline: Discipline, stageNumber: number, subtopicId: string) => {
      setState((prev) => {
        const key = stageKeyForDiscipline(discipline);
        const stages = prev[key];
        const stage = stages[stageNumber];
        if (!stage) return prev;

        const studied = stage.studiedSubtopics.includes(subtopicId)
          ? stage.studiedSubtopics
          : [...stage.studiedSubtopics, subtopicId];

        const curStat = prev.subtopicStats[subtopicId];
        const nextSubtopics = { ...prev.subtopicStats };
        if (curStat && curStat.status === 'nao_iniciado') {
          nextSubtopics[subtopicId] = {
            ...curStat,
            status: 'em_aprendizado',
            lastReviewedAt: new Date().toISOString(),
          };
        }

        return {
          ...prev,
          [key]: {
            ...stages,
            [stageNumber]: {
              ...stage,
              studiedSubtopics: studied,
              lastStudiedAt: new Date().toISOString(),
            },
          },
          subtopicStats: nextSubtopics,
          lastRecommended: { discipline, stageNumber },
        };
      });
    },
    []
  );

  const recordQuestionAttempt = useCallback(
    (attempt: Omit<AttemptRecord, 'id' | 'timestamp'>) => {
      const now = new Date().toISOString();
      const newAttempt: AttemptRecord = {
        ...attempt,
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
      };

      setState((prev) => {
        const nextSubtopics = { ...prev.subtopicStats };
        const existing = nextSubtopics[attempt.subtopicId];
        if (existing) {
          const updated: SubtopicStats = {
            ...existing,
            answeredCount: existing.answeredCount + 1,
            correctCount: existing.correctCount + (attempt.isCorrect ? 1 : 0),
            wrongCount: existing.wrongCount + (attempt.isCorrect ? 0 : 1),
            attempts: existing.attempts + 1,
            lastReviewedAt: now,
            status: existing.status,
          };
          updated.status = computeStatus(updated);
          nextSubtopics[attempt.subtopicId] = updated;
        }

        const key = stageKeyForDiscipline(attempt.discipline);
        const stages = { ...prev[key] };
        const stage = stages[attempt.stageNumber];
        if (stage) {
          const studied = stage.studiedSubtopics.includes(attempt.subtopicId)
            ? stage.studiedSubtopics
            : [...stage.studiedSubtopics, attempt.subtopicId];
          const mastered =
            attempt.isCorrect && !stage.masteredSubtopics.includes(attempt.subtopicId)
              ? [...stage.masteredSubtopics, attempt.subtopicId]
              : stage.masteredSubtopics;
          stages[attempt.stageNumber] = {
            ...stage,
            studiedSubtopics: studied,
            masteredSubtopics: mastered,
            lastStudiedAt: now,
          };
        }

        const genIds = prev.generatedQuestionIds.includes(attempt.questionId)
          ? prev.generatedQuestionIds
          : [...prev.generatedQuestionIds, attempt.questionId];

        return {
          ...prev,
          attempts: [...prev.attempts, newAttempt],
          subtopicStats: nextSubtopics,
          [key]: stages,
          generatedQuestionIds: genIds,
        };
      });
    },
    []
  );

  const completeDiagnostic = useCallback(
    (discipline: Discipline, stageNumber: number, scorePercent: number) => {
      setState((prev) => {
        const key = stageKeyForDiscipline(discipline);
        const stages = prev[key];
        const stage = stages[stageNumber];
        if (!stage) return prev;
        return {
          ...prev,
          [key]: {
            ...stages,
            [stageNumber]: {
              ...stage,
              diagnosticCompleted: true,
              diagnosticScorePercent: scorePercent,
              lastStudiedAt: new Date().toISOString(),
            },
          },
          lastRecommended: { discipline, stageNumber },
        };
      });
    },
    []
  );

  const completeMathInitialDiagnostic = useCallback(
    (params: { scorePercent: number; recommendedModules: number[]; weakSkills: string[] }) => {
      const now = new Date().toISOString();
      setState((prev) => {
        const nextMathStages = { ...prev.mathStages };
        // Desbloqueia automaticamente os módulos recomendados sem bloquear a trilha inteira
        params.recommendedModules.forEach((modNum) => {
          if (nextMathStages[modNum]) {
            nextMathStages[modNum] = {
              ...nextMathStages[modNum],
              unlocked: true,
            };
          }
        });
        const firstRecommended = params.recommendedModules[0] ?? 1;
        return {
          ...prev,
          mathStages: nextMathStages,
          mathInitialDiagnostic: {
            completed: true,
            scorePercent: params.scorePercent,
            recommendedModules: params.recommendedModules,
            weakSkills: params.weakSkills,
            completedAt: now,
          },
          lastRecommended: {
            discipline: 'matematica',
            stageNumber: firstRecommended,
          },
        };
      });
    },
    []
  );

  const unlockStage = useCallback((discipline: Discipline, stageNumber: number) => {
    setState((prev) => {
      const key = stageKeyForDiscipline(discipline);
      const stages = prev[key];
      const stage = stages[stageNumber];
      if (!stage || stage.unlocked) return prev;
      return {
        ...prev,
        [key]: {
          ...stages,
          [stageNumber]: {
            ...stage,
            unlocked: true,
          },
        },
      };
    });
  }, []);

  const submitStageEvaluation = useCallback(
    (params: {
      discipline: Discipline;
      stageNumber: number;
      correctCount: number;
      totalQuestions: number;
      selfExplanation: string;
      weakSubtopics: string[];
    }): { passed: boolean; scorePercent: number } => {
      const { discipline, stageNumber, correctCount, totalQuestions, selfExplanation, weakSubtopics } =
        params;
      const scorePercent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
      const hasValidExplanation = selfExplanation.trim().length >= 25;
      const passed = scorePercent >= 80 && hasValidExplanation;
      const now = new Date().toISOString();

      const evalRecord: EvaluationRecord = {
        id: `eval-${Date.now()}`,
        discipline,
        stageNumber,
        scorePercent,
        totalQuestions,
        correctCount,
        passed,
        selfExplanation: selfExplanation.trim(),
        weakSubtopics,
        timestamp: now,
      };

      setState((prev) => {
        const key = stageKeyForDiscipline(discipline);
        const stages = { ...prev[key] };
        const currentStage = stages[stageNumber];
        const track = trackForDiscipline(discipline);
        const maxStage = track.length;

        if (currentStage) {
          const prevBest = currentStage.bestEvaluationPercent ?? 0;
          const trackStage = track.find((s) => s.stageNumber === stageNumber);
          const allStageSubtopics = trackStage ? trackStage.subtopics.map((s) => s.id) : [];

          stages[stageNumber] = {
            ...currentStage,
            selfExplanation: selfExplanation.trim() || currentStage.selfExplanation,
            evaluationCompleted: currentStage.evaluationCompleted || passed,
            bestEvaluationPercent: Math.max(prevBest, scorePercent),
            completed: currentStage.completed || passed,
            studiedSubtopics: Array.from(
              new Set([...currentStage.studiedSubtopics, ...allStageSubtopics])
            ),
            masteredSubtopics: passed
              ? Array.from(new Set([...currentStage.masteredSubtopics, ...allStageSubtopics]))
              : currentStage.masteredSubtopics,
            lastStudiedAt: now,
          };
        }

        if (passed && stageNumber < maxStage && stages[stageNumber + 1]) {
          stages[stageNumber + 1] = {
            ...stages[stageNumber + 1],
            unlocked: true,
          };
        }

        const nextSubtopics = { ...prev.subtopicStats };
        if (passed) {
          Object.values(nextSubtopics).forEach((stat) => {
            if (stat.discipline === discipline && stat.stageNumber === stageNumber) {
              nextSubtopics[stat.subtopicId] = {
                ...stat,
                status: 'dominado',
                lastReviewedAt: now,
              };
            }
          });
        }

        const nextStageNum = passed && stageNumber < maxStage ? stageNumber + 1 : stageNumber;

        return {
          ...prev,
          [key]: stages,
          evaluations: [...prev.evaluations, evalRecord],
          subtopicStats: nextSubtopics,
          lastRecommended: {
            discipline,
            stageNumber: nextStageNum,
          },
        };
      });

      return { passed, scorePercent };
    },
    []
  );

  const toggleVideoWatched = useCallback((videoId: string) => {
    setState((prev) => {
      const exists = prev.watchedVideoIds.includes(videoId);
      return {
        ...prev,
        watchedVideoIds: exists
          ? prev.watchedVideoIds.filter((id) => id !== videoId)
          : [...prev.watchedVideoIds, videoId],
      };
    });
  }, []);

  const setVideoTopicStatus = useCallback((topicId: string, status: VideoStudyStatus) => {
    setState((prev) => {
      const current = prev.videoTopicStatuses ?? {};
      if (status === 'nao_iniciado') {
        if (!(topicId in current)) return prev;
        const next = { ...current };
        delete next[topicId];
        return {
          ...prev,
          videoTopicStatuses: next,
        };
      }
      if (current[topicId] === status) return prev;
      return {
        ...prev,
        videoTopicStatuses: {
          ...current,
          [topicId]: status,
        },
      };
    });
  }, []);

  const toggleFavoriteFormula = useCallback((formulaId: string) => {
    setState((prev) => {
      const exists = prev.favoriteFormulaIds.includes(formulaId);
      return {
        ...prev,
        favoriteFormulaIds: exists
          ? prev.favoriteFormulaIds.filter((id) => id !== formulaId)
          : [...prev.favoriteFormulaIds, formulaId],
      };
    });
  }, []);

  const toggleBridgeCompleted = useCallback((lessonId: string) => {
    setState((prev) => {
      const list = prev.completedBridgeIds ?? [];
      const exists = list.includes(lessonId);
      return {
        ...prev,
        completedBridgeIds: exists ? list.filter((id) => id !== lessonId) : [...list, lessonId],
      };
    });
  }, []);

  const recordPeriodicLearning = useCallback((result: Omit<LearningModeResult, 'timestamp'>) => {
    setState((prev) => ({
      ...prev,
      periodicLearningStats: [
        ...prev.periodicLearningStats,
        { ...result, timestamp: new Date().toISOString() },
      ],
    }));
  }, []);

  const exportBackupJSON = useCallback(() => {
    return JSON.stringify(
      {
        app: 'PetroLab',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        data: state,
      },
      null,
      2
    );
  }, [state]);

  const importBackupJSON = useCallback((jsonText: string): boolean => {
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown> | null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;

      const isWrappedPetroLab =
        (parsed.app === 'PetroLab' || parsed.app === 'PetraLab') &&
        parsed.data &&
        typeof parsed.data === 'object';

      const candidate = isWrappedPetroLab
        ? (parsed.data as Partial<StudentProgressState>)
        : (parsed as Partial<StudentProgressState>);

      const hasValidDomainKeys =
        Boolean(candidate.chemistryStages && typeof candidate.chemistryStages === 'object') &&
        Boolean(candidate.physicsStages && typeof candidate.physicsStages === 'object') &&
        Boolean(candidate.subtopicStats && typeof candidate.subtopicStats === 'object');

      if (!hasValidDomainKeys) return false;

      const normalized = normalizeLoadedState(candidate);
      setState(normalized);
      return true;
    } catch {
      return false;
    }
  }, []);

  const restoreSnapshot = useCallback((snapshot: StudentProgressState) => {
    setState(normalizeLoadedState(snapshot));
  }, []);

  const resetProgressWithConfirm = useCallback(() => {
    const fresh = createDefaultState();
    setState(fresh);
  }, []);

  return {
    state,
    storageWarning,
    dismissStorageWarning,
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
    exportBackupJSON,
    importBackupJSON,
    restoreSnapshot,
    resetProgressWithConfirm,
  };
}
