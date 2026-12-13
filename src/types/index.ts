export type Discipline = 'matematica' | 'quimica' | 'fisica';

export type TabId =
  | 'dashboard'
  | 'mathematics'
  | 'chemistry'
  | 'physics'
  | 'exam-bridge'
  | 'atlas'
  | 'periodic-table'
  | 'lab'
  | 'questions'
  | 'videos'
  | 'formulas'
  | 'maps'
  | 'correlations'
  | 'performance';

export type QuestionLevel = 'basico' | 'intermediario' | 'avancado' | 'cesgranrio';

export type MasteryStatus = 'nao_iniciado' | 'em_aprendizado' | 'em_revisao' | 'dominado';

export type PriorityLevel = 'essencial' | 'importante' | 'complementar';

export type ExamFocus = 'ambas' | 'operacao' | 'dutos';

export type ExamClassificationOrigin =
  | 'edital Petrobras 2023.2 — Ênfase 8'
  | 'edital Transpetro 2026.3 — Ênfase 4'
  | 'pré-requisito matemático/físico/químico'
  | 'aplicação complementar';

export interface OptionItem {
  letter: 'A' | 'B' | 'C' | 'D' | 'E';
  text: string;
  justification: string;
}

export interface Question {
  id: string;
  discipline: Discipline;
  stageNumber: number;
  subtopicId: string;
  subtopicTitle: string;
  level: QuestionLevel;
  isDiagnostic?: boolean;
  prompt: string;
  options: OptionItem[];
  correctLetter: 'A' | 'B' | 'C' | 'D' | 'E';
  detailedExplanation: string;
  trapWarning: string;
  conceptToReview: string;
  pdfReference?: string;
  skill?: string;
  sourceLabel?: string;
}

export interface WorkedExample {
  title: string;
  problem: string;
  steps: string[];
  finalAnswer: string;
}

export interface FormulaSnippet {
  expression: string;
  description: string;
  variables: { symbol: string; meaning: string; unit: string }[];
}

export interface VisualModelConfig {
  type: '3d-atom' | '3d-molecule' | '3d-em-wave' | '3d-inclined-plane' | 'svg-diagram';
  preset: string;
  caption: string;
}

export interface StageSubtopicMeta {
  id: string;
  title: string;
  objective?: string;
  prerequisite?: string;
  priorityOperacao?: PriorityLevel;
  priorityDutos?: PriorityLevel;
  originOperacao?: ExamClassificationOrigin;
  originDutos?: ExamClassificationOrigin;
  depthNote?: string;
  secondExplanation?: {
    triggerHint: string;
    explanation: string;
    example: string;
  };
}

export interface StageContent {
  id: string;
  discipline: Discipline;
  stageNumber: number;
  title: string;
  subtitle: string;
  whyNow: string;
  pdfPages: string;
  pdfComparisonNote: string;
  subtopics: StageSubtopicMeta[];
  // 10-step Intelligent Professor Methodology
  step1DiagnosticIntro: string;
  step2SimpleExplanation: string[];
  step3TechnicalConcept: string[];
  step4WorkedExamples: WorkedExample[];
  step5IndustryApplication: {
    dailyLife: string;
    petrobrasTranspetro: string;
  };
  step6FormulasAndUnits: FormulaSnippet[];
  step7VisualModel: VisualModelConfig;
  step8ExamTraps: string[];
  step9PracticePrompt: string;
  step10SelfExplanationPrompt: string;
  reviewChecklist?: string[];
}

export interface PeriodicElement {
  atomicNumber: number;
  symbol: string;
  namePt: string;
  atomicMass: string;
  atomicMassNumeric: number | null;
  isEstimatedMass: boolean;
  group: number | null;
  gridCol: number;
  gridRow: number;
  period: number;
  block: 's' | 'p' | 'd' | 'f';
  category:
    | 'nao-metal'
    | 'gas-nobre'
    | 'metal-alcalino'
    | 'metal-alcalino-terroso'
    | 'semimetal'
    | 'halogenio'
    | 'metal-transicao'
    | 'metal-pos-transicao'
    | 'lantanideo'
    | 'actinideo';
  electronConfiguration: string;
  shells: number[];
  standardState: 'solido' | 'liquido' | 'gasoso' | 'desconhecido';
  electronegativity: number | null;
  atomicRadiusPm: number | null;
  ionizationEnergyEv: number | null;
  electronAffinityEv: number | null;
  commonOxidationStates: string;
  industrialApplications: string;
  discoveryAndCuriosity: string;
  dataSource: string;
}

export interface FormulaLibraryItem {
  id: string;
  discipline: Discipline;
  stageNumber: number;
  title: string;
  expression: string;
  variables: { symbol: string; meaning: string; unit: string }[];
  whenToUse: string;
  solvedExample: {
    statement: string;
    steps: string[];
    result: string;
  };
  commonMistakes: string[];
  quickQuestion: {
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
  pdfReference: string;
}

export type VideoStudyStatus = 'nao_iniciado' | 'em_andamento' | 'assistido';

export type VideoTopicDifficulty = 'basico' | 'intermediario' | 'aplicado';

export type VideoExamCorrespondence =
  | 'Petrobras 2023.2 — Operação'
  | 'Transpetro 2026.3 — Dutos e Terminais'
  | 'Petrobras 2023.2 e Transpetro 2026.3'
  | 'Fundamento de Matemática para Química e Física'
  | 'Aplicação industrial complementar';

export interface VideoResource {
  id: string;
  discipline: Discipline;
  stageNumber: number;
  topic: string;
  title: string;
  channel: string;
  url: string;
  linkType: 'video' | 'busca' | 'curso';
  description: string;
}

export interface VideoCatalogTopic {
  id: string;
  order: number;
  discipline: Discipline;
  moduleNumber: number;
  moduleCode: 'M1' | 'M2' | 'M3' | 'M4' | 'M5';
  moduleTitle: string;
  subtopicGroup: string;
  title: string;
  description: string;
  priority: PriorityLevel;
  difficulty: VideoTopicDifficulty;
  examCorrespondence: VideoExamCorrespondence;
  pedagogicalRole: 'principal' | 'complementar';
  youtubeQuery: string;
  linkedVideoIds?: string[];
}

export interface AttemptRecord {
  id: string;
  questionId: string;
  discipline: Discipline;
  stageNumber: number;
  subtopicId: string;
  subtopicTitle: string;
  selectedLetter: 'A' | 'B' | 'C' | 'D' | 'E';
  correctLetter: 'A' | 'B' | 'C' | 'D' | 'E';
  isCorrect: boolean;
  timestamp: string;
  mode: 'diagnostico' | 'fixacao' | 'avaliacao' | 'banco' | 'formula';
}

export interface EvaluationRecord {
  id: string;
  discipline: Discipline;
  stageNumber: number;
  scorePercent: number;
  totalQuestions: number;
  correctCount: number;
  passed: boolean;
  selfExplanation: string;
  weakSubtopics: string[];
  timestamp: string;
}

export interface StageProgress {
  diagnosticCompleted: boolean;
  diagnosticScorePercent: number | null;
  studiedSubtopics: string[];
  masteredSubtopics: string[];
  selfExplanation: string;
  evaluationCompleted: boolean;
  bestEvaluationPercent: number | null;
  unlocked: boolean;
  completed: boolean;
  lastStudiedAt: string | null;
}

export interface SubtopicStats {
  subtopicId: string;
  subtopicTitle: string;
  discipline: Discipline;
  stageNumber: number;
  generatedCount: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  attempts: number;
  lastReviewedAt: string | null;
  status: MasteryStatus;
}

export interface StudentProfile {
  name: string;
  targetExam: string;
  createdAt: string;
}

export interface LearningModeResult {
  challengeType: string;
  correct: boolean;
  timestamp: string;
  elementSymbol: string;
}

export interface MathInitialDiagnosticState {
  completed: boolean;
  scorePercent: number | null;
  recommendedModules: number[];
  weakSkills: string[];
  completedAt: string | null;
}

export interface StudentProgressState {
  profile: StudentProfile | null;
  examFocus?: ExamFocus;
  mathStages: Record<number, StageProgress>;
  chemistryStages: Record<number, StageProgress>;
  physicsStages: Record<number, StageProgress>;
  attempts: AttemptRecord[];
  evaluations: EvaluationRecord[];
  subtopicStats: Record<string, SubtopicStats>;
  generatedQuestionIds: string[];
  watchedVideoIds: string[];
  videoTopicStatuses?: Record<string, VideoStudyStatus>;
  favoriteFormulaIds: string[];
  completedBridgeIds?: string[];
  mathInitialDiagnostic?: MathInitialDiagnosticState;
  studySeconds: {
    matematica: number;
    quimica: number;
    fisica: number;
  };
  periodicLearningStats: LearningModeResult[];
  lastRecommended: {
    discipline: Discipline;
    stageNumber: number;
  };
}

export interface BridgeLesson {
  id: string;
  track: 'operacao' | 'dutos';
  order: number;
  title: string;
  summary: string;
  prerequisiteFoundations: string[];
  originLabel: ExamClassificationOrigin;
  keyPoints: string[];
  practicalExample: string;
  quickCheck: {
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
}

// Prepared interface for future AI integration (Section 13)
export interface AITutorBridge {
  isConfigured: boolean;
  generateTargetedFeedback: (context: {
    discipline: Discipline;
    stageNumber: number;
    weakSubtopics: string[];
    studentExplanation: string;
  }) => Promise<string>;
}

export interface UnknownEnvelopeFields {
  topLevel: Record<string, unknown>;
  data: Record<string, unknown>;
}

export type SyncOperationType = 'normal' | 'intentional_reset';

export interface DriveResetOperation {
  type: 'intentional_reset';
  changeId: string;
  timestamp: string;
  deviceId: string;
  baseHash: string | null;
  baseRevision: number;
  baseHeadRevisionId: string | null;
  targetSha256: string;
}

export interface DriveResetRecord {
  changeId: string;
  timestamp: string;
  deviceId: string;
  revision: number;
  baseHash: string | null;
  baseRevision: number;
  baseHeadRevisionId: string | null;
  targetSha256: string;
}

export interface DriveBackupEnvelope {
  app: 'PetroLab';
  schemaVersion: number;
  revision: number;
  updatedAt: string;
  installationId: string;
  sha256: string;
  parentSha256?: string | null;
  baseHeadRevisionId?: string | null;
  operation?: DriveResetOperation;
  lastConfirmedReset?: DriveResetRecord | null;
  data: StudentProgressState & Record<string, unknown>;
  [key: string]: unknown;
}

export interface GoogleSessionIdentity {
  firebaseUid: string;
  googleAccountId: string | null;
  drivePermissionId: string | null;
  email: string | null;
  displayName: string | null;
  projectId: string;
}

export interface DriveSyncMetadata {
  installationId: string;
  fileId: string | null;
  fileName: string;
  boundAccountUid: string | null;
  boundGoogleAccountId: string | null;
  boundDrivePermissionId: string | null;
  boundAccountEmail: string | null;
  boundProjectId: string | null;
  lastSyncedHash: string | null;
  lastSyncedRevision: number;
  lastSyncedAt: string | null;
  lastSyncedHeadRevisionId: string | null;
  lastSyncedServerVersion: string | null;
  lastConfirmedAt: string | null;
  lastRemoteRevision: number | null;
  lastRemoteHash: string | null;
  lastRemoteUpdatedAt: string | null;
  lastRemoteHeadRevisionId: string | null;
  lastRemoteServerVersion: string | null;
  lastAppliedResetChangeId?: string | null;
  lastConfirmedReset?: DriveResetRecord | null;
  appliedResetChangeIds?: string[];
  autoSyncEnabled: boolean;
  lastError: string | null;
}

export type SyncOutboxStatus =
  | 'pending'
  | 'in_flight'
  | 'awaiting_confirmation'
  | 'conflict'
  | 'blocked_account_mismatch'
  | 'failed';

export interface SyncOutboxItem {
  id: string;
  operationType?: SyncOperationType;
  accountUid: string | null;
  googleAccountId: string | null;
  drivePermissionId: string | null;
  deviceId: string;
  tabId: string;
  changeId: string;
  baseHash: string | null;
  baseRevision: number;
  baseHeadRevisionId: string | null;
  previousHash?: string | null;
  snapshotId?: string | null;
  operationTimestamp?: string | null;
  localHash: string;
  localVersion: number;
  stateSnapshot: StudentProgressState;
  unknownFieldsSnapshot: UnknownEnvelopeFields;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  status: SyncOutboxStatus;
  failureReason: string | null;
}

export interface LocalSnapshotRecord {
  id: string;
  createdAt: string;
  reason: 'pre_reset' | 'pre_restore' | 'pre_merge' | 'pre_import' | 'manual';
  hash: string;
  state: StudentProgressState;
}

export type SyncComparisonStatus =
  | 'unlinked'
  | 'in_sync'
  | 'local_ahead'
  | 'remote_ahead'
  | 'conflict'
  | 'bootstrap_required';

export type SyncResolutionChoice = 'keep_local' | 'use_drive' | 'merge_safe';

export type DriveSyncSituation =
  | 'sincronizado'
  | 'pendente'
  | 'verificando'
  | 'recuperando'
  | 'offline'
  | 'conflito'
  | 'bloqueado_conta'
  | 'bloqueado_concorrencia'
  | 'nao_vinculado'
  | 'desconectado'
  | 'erro';

export interface SyncConflictContext {
  status: 'conflict' | 'remote_ahead' | 'bootstrap_required';
  fileId: string;
  fileName: string;
  localHash: string;
  remoteHash: string | null;
  remoteRevision: number | null;
  remoteUpdatedAt: string | null;
  remoteHeadRevisionId?: string | null;
  remoteServerVersion?: string | null;
  remoteState: StudentProgressState | null;
  remoteUnknownFields?: UnknownEnvelopeFields;
  lastSyncedHash: string | null;
  lastSyncedRevision: number;
  intermediateRevisionRecovered?: boolean;
  unrecoverableIntermediateRevision?: boolean;
  remoteIntentionalReset?: DriveResetRecord | DriveResetOperation | null;
  conflictReason?: string;
}
