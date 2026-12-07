import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { MATH_TRACK } from '../data/mathTrack';
import { PHYSICS_TRACK } from '../data/physicsTrack';
import {
  Discipline,
  StageContent,
  StageProgress,
  StudentProgressState,
  SubtopicStats,
  VideoStudyStatus,
} from '../types';

export type StageMapKey = 'mathStages' | 'chemistryStages' | 'physicsStages';

export function stageKeyForDiscipline(discipline: Discipline): StageMapKey {
  if (discipline === 'matematica') return 'mathStages';
  if (discipline === 'quimica') return 'chemistryStages';
  return 'physicsStages';
}

export function trackForDiscipline(discipline: Discipline): StageContent[] {
  if (discipline === 'matematica') return MATH_TRACK;
  if (discipline === 'quimica') return CHEMISTRY_TRACK;
  return PHYSICS_TRACK;
}

export function createInitialStageProgress(unlocked: boolean): StageProgress {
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

function normalizeVideoTopicStatuses(raw: unknown): Record<string, VideoStudyStatus> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, VideoStudyStatus> = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, val]) => {
    if (val === 'nao_iniciado' || val === 'em_andamento' || val === 'assistido') {
      result[key] = val;
    }
  });
  return result;
}

export function normalizeLoadedState(
  raw: Partial<StudentProgressState> | null
): StudentProgressState {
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
    matematica:
      typeof rawStudy.matematica === 'number' && Number.isFinite(rawStudy.matematica)
        ? rawStudy.matematica
        : 0,
    quimica:
      typeof rawStudy.quimica === 'number' && Number.isFinite(rawStudy.quimica)
        ? rawStudy.quimica
        : 0,
    fisica:
      typeof rawStudy.fisica === 'number' && Number.isFinite(rawStudy.fisica) ? rawStudy.fisica : 0,
  };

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
