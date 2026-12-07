import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AITutorBridge,
  AttemptRecord,
  Discipline,
  DriveSyncMetadata,
  EvaluationRecord,
  ExamFocus,
  LearningModeResult,
  LocalSnapshotRecord,
  MasteryStatus,
  StudentProfile,
  StudentProgressState,
  SubtopicStats,
  UnknownEnvelopeFields,
  VideoStudyStatus,
} from '../types';
import {
  computeProgressHash,
  createBackupEnvelope,
  isMeaningfullyEmptyProgress,
  OFFICIAL_BACKUP_FILENAME,
  parseAndValidateBackupEnvelope,
} from '../utils/driveSync';
import {
  createDefaultState,
  normalizeLoadedState,
  stageKeyForDiscipline,
  trackForDiscipline,
} from '../utils/progressState';

export { createDefaultState, normalizeLoadedState };

const LEGACY_STORAGE_KEY = 'petrolab_nivelamento_v1';
const LEGACY_TYPO_STORAGE_KEY = 'petralab_nivelamento_v1';
const SYNC_META_STORAGE_KEY = 'petrolab_sync_meta_v1';
const STORAGE_POINTER_KEY = 'petrolab_storage_meta_v1';

const IDB_NAME = 'petrolab_db';
const IDB_VERSION = 2;
const IDB_STORE = 'progress_backup';
const IDB_SNAPSHOTS_STORE = 'local_snapshots';
const IDB_KEY = 'state_v1';
const IDB_UNKNOWN_KEY = 'unknown_fields_v1';
const MAX_LOCAL_SNAPSHOTS = 10;

function generateInstallationId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `inst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createDefaultSyncMetadata(installationId?: string): DriveSyncMetadata {
  return {
    installationId: installationId || generateInstallationId(),
    fileId: null,
    fileName: OFFICIAL_BACKUP_FILENAME,
    lastSyncedHash: null,
    lastSyncedRevision: 0,
    lastSyncedAt: null,
    lastRemoteRevision: null,
    lastRemoteHash: null,
    lastRemoteUpdatedAt: null,
    autoSyncEnabled: true,
    lastError: null,
  };
}

function loadSyncMetadataFromStorage(): { meta: DriveSyncMetadata; warning: string | null } {
  try {
    const raw = localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) {
      const fresh = createDefaultSyncMetadata();
      try {
        localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(fresh));
      } catch {
        // Ignore quota errors on initial write; warning handled on explicit save
      }
      return { meta: fresh, warning: null };
    }
    const parsed = JSON.parse(raw) as Partial<DriveSyncMetadata> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { meta: createDefaultSyncMetadata(), warning: null };
    }
    const defaults = createDefaultSyncMetadata(
      typeof parsed.installationId === 'string' && parsed.installationId.trim()
        ? parsed.installationId
        : undefined
    );
    return {
      meta: {
        ...defaults,
        fileId: typeof parsed.fileId === 'string' && parsed.fileId.trim() ? parsed.fileId : null,
        fileName:
          typeof parsed.fileName === 'string' && parsed.fileName.trim()
            ? parsed.fileName
            : OFFICIAL_BACKUP_FILENAME,
        lastSyncedHash:
          typeof parsed.lastSyncedHash === 'string' ? parsed.lastSyncedHash : null,
        lastSyncedRevision:
          typeof parsed.lastSyncedRevision === 'number' && Number.isFinite(parsed.lastSyncedRevision)
            ? parsed.lastSyncedRevision
            : 0,
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
        lastRemoteRevision:
          typeof parsed.lastRemoteRevision === 'number' && Number.isFinite(parsed.lastRemoteRevision)
            ? parsed.lastRemoteRevision
            : null,
        lastRemoteHash:
          typeof parsed.lastRemoteHash === 'string' ? parsed.lastRemoteHash : null,
        lastRemoteUpdatedAt:
          typeof parsed.lastRemoteUpdatedAt === 'string' ? parsed.lastRemoteUpdatedAt : null,
        autoSyncEnabled:
          typeof parsed.autoSyncEnabled === 'boolean' ? parsed.autoSyncEnabled : true,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
      },
      warning: null,
    };
  } catch {
    return { meta: createDefaultSyncMetadata(), warning: null };
  }
}

function saveCompactMetadataToLocalStorage(meta: DriveSyncMetadata): { ok: boolean; quotaError: boolean } {
  try {
    // Store ONLY compact metadata, never tokens or full study state JSON
    const compact: DriveSyncMetadata = {
      installationId: meta.installationId,
      fileId: meta.fileId,
      fileName: meta.fileName || OFFICIAL_BACKUP_FILENAME,
      lastSyncedHash: meta.lastSyncedHash,
      lastSyncedRevision: meta.lastSyncedRevision,
      lastSyncedAt: meta.lastSyncedAt,
      lastRemoteRevision: meta.lastRemoteRevision,
      lastRemoteHash: meta.lastRemoteHash,
      lastRemoteUpdatedAt: meta.lastRemoteUpdatedAt,
      autoSyncEnabled: meta.autoSyncEnabled,
      lastError: meta.lastError,
    };
    localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(compact));
    return { ok: true, quotaError: false };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return { ok: false, quotaError: isQuota };
  }
}

function writeStoragePointer(): { ok: boolean; quotaError: boolean } {
  try {
    localStorage.setItem(
      STORAGE_POINTER_KEY,
      JSON.stringify({
        engine: 'indexeddb',
        db: IDB_NAME,
        store: IDB_STORE,
        version: IDB_VERSION,
        updatedAt: new Date().toISOString(),
      })
    );
    return { ok: true, quotaError: false };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return { ok: false, quotaError: isQuota };
  }
}

function readLegacyLocalStorage(): {
  hasLegacy: boolean;
  state: StudentProgressState;
  warning: string | null;
} {
  try {
    const raw =
      localStorage.getItem(LEGACY_STORAGE_KEY) || localStorage.getItem(LEGACY_TYPO_STORAGE_KEY);
    if (!raw) {
      return { hasLegacy: false, state: createDefaultState(), warning: null };
    }
    const parsed = JSON.parse(raw) as Partial<StudentProgressState> | null;
    if (!parsed || typeof parsed !== 'object') {
      return {
        hasLegacy: false,
        state: createDefaultState(),
        warning:
          'Dados locais antigos estavam ilegíveis; estado inicial seguro carregado sem apagar backups.',
      };
    }
    return { hasLegacy: true, state: normalizeLoadedState(parsed), warning: null };
  } catch {
    return {
      hasLegacy: false,
      state: createDefaultState(),
      warning:
        'Não foi possível ler o armazenamento local legado. Caso necessário, restaure um backup JSON.',
    };
  }
}

function openPetroLabDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_SNAPSHOTS_STORE)) {
          db.createObjectStore(IDB_SNAPSHOTS_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveToIndexedDB(
  state: StudentProgressState,
  unknownFields?: UnknownEnvelopeFields | null
): Promise<boolean> {
  const db = await openPetroLabDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(state, IDB_KEY);
      if (unknownFields) {
        store.put(unknownFields, IDB_UNKNOWN_KEY);
      }
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function loadFromIndexedDB(): Promise<{
  state: StudentProgressState | null;
  unknownFields: UnknownEnvelopeFields | null;
}> {
  const db = await openPetroLabDB();
  if (!db) return { state: null, unknownFields: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const stateReq = store.get(IDB_KEY);
      const unknownReq = store.get(IDB_UNKNOWN_KEY);
      let resolvedState: StudentProgressState | null = null;
      let resolvedUnknown: UnknownEnvelopeFields | null = null;

      stateReq.onsuccess = () => {
        resolvedState = stateReq.result ? normalizeLoadedState(stateReq.result) : null;
      };
      unknownReq.onsuccess = () => {
        const val = unknownReq.result as UnknownEnvelopeFields | undefined;
        if (val && typeof val === 'object') {
          resolvedUnknown = {
            topLevel: val.topLevel ?? {},
            data: val.data ?? {},
          };
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve({ state: resolvedState, unknownFields: resolvedUnknown });
      };
      tx.onerror = () => {
        db.close();
        resolve({ state: null, unknownFields: null });
      };
    } catch {
      db.close();
      resolve({ state: null, unknownFields: null });
    }
  });
}

async function saveSnapshotToIndexedDB(record: LocalSnapshotRecord): Promise<boolean> {
  const db = await openPetroLabDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOTS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_SNAPSHOTS_STORE);
      store.put(record);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const list = (allReq.result as LocalSnapshotRecord[] | undefined) ?? [];
        if (list.length > MAX_LOCAL_SNAPSHOTS) {
          const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          sorted.slice(MAX_LOCAL_SNAPSHOTS).forEach((oldItem) => {
            store.delete(oldItem.id);
          });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function listSnapshotsFromIndexedDB(): Promise<LocalSnapshotRecord[]> {
  const db = await openPetroLabDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOTS_STORE, 'readonly');
      const req = tx.objectStore(IDB_SNAPSHOTS_STORE).getAll();
      req.onsuccess = () => {
        const list = ((req.result as LocalSnapshotRecord[] | undefined) ?? []).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        );
        resolve(list);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve([]);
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
  const [initialLegacy] = useState(() => readLegacyLocalStorage());
  const [initialMeta] = useState(() => loadSyncMetadataFromStorage());

  const [state, setState] = useState<StudentProgressState>(initialLegacy.state);
  const [syncMetadata, setSyncMetadata] = useState<DriveSyncMetadata>(initialMeta.meta);
  const [unknownFields, setUnknownFields] = useState<UnknownEnvelopeFields>({
    topLevel: {},
    data: {},
  });
  const [localHash, setLocalHash] = useState<string>('');
  const [snapshots, setSnapshots] = useState<LocalSnapshotRecord[]>([]);
  const [isHydrated, setIsHydrated] = useState<boolean>(initialLegacy.hasLegacy);
  const [storageWarning, setStorageWarning] = useState<string | null>(
    initialLegacy.warning || initialMeta.warning
  );

  const hydratedRef = useRef<boolean>(initialLegacy.hasLegacy);
  const stateRef = useRef<StudentProgressState>(state);
  const unknownFieldsRef = useRef<UnknownEnvelopeFields>(unknownFields);
  const syncMetaRef = useRef<DriveSyncMetadata>(syncMetadata);

  stateRef.current = state;
  unknownFieldsRef.current = unknownFields;
  syncMetaRef.current = syncMetadata;

  // Hidratação segura do IndexedDB e migração limpa do localStorage legado
  useEffect(() => {
    let mounted = true;

    async function hydrateStorage() {
      if (initialLegacy.hasLegacy) {
        const savedOk = await saveToIndexedDB(initialLegacy.state, { topLevel: {}, data: {} });
        if (savedOk) {
          // Remove somente as chaves legadas gigantes; nunca usa localStorage.clear()
          try {
            localStorage.removeItem(LEGACY_STORAGE_KEY);
            localStorage.removeItem(LEGACY_TYPO_STORAGE_KEY);
          } catch {
            // Ignora falha não-crítica de remoção
          }
          const ptr = writeStoragePointer();
          if (ptr.quotaError && mounted) {
            setStorageWarning(
              'Armazenamento local (localStorage) sem espaço para metadados. Exporte seu backup JSON.'
            );
          }
        } else if (mounted) {
          setStorageWarning(
            'IndexedDB indisponível neste modo do navegador; dados mantidos com segurança.'
          );
        }
        if (mounted) {
          hydratedRef.current = true;
          setIsHydrated(true);
        }
      } else {
        const { state: idbState, unknownFields: idbUnknown } = await loadFromIndexedDB();
        if (mounted) {
          if (idbState) {
            setState(idbState);
          }
          if (idbUnknown) {
            setUnknownFields(idbUnknown);
          }
          hydratedRef.current = true;
          setIsHydrated(true);
          const ptr = writeStoragePointer();
          if (ptr.quotaError) {
            setStorageWarning(
              'Armazenamento local (localStorage) sem espaço para metadados. Exporte seu backup JSON.'
            );
          }
        }
      }

      const loadedSnapshots = await listSnapshotsFromIndexedDB();
      if (mounted) {
        setSnapshots(loadedSnapshots);
      }
    }

    void hydrateStorage();
    return () => {
      mounted = false;
    };
  }, [initialLegacy]);

  // Persiste estado completo exclusivamente no IndexedDB (sem duplicar JSON inteiro no localStorage)
  useEffect(() => {
    if (!hydratedRef.current) return;

    let active = true;
    void saveToIndexedDB(state, unknownFields).then((ok) => {
      if (!ok && active && typeof indexedDB !== 'undefined') {
        setStorageWarning((prev) =>
          prev ??
          'Não foi possível gravar o progresso no IndexedDB. Exporte um backup JSON ou sincronize com o Google Drive.'
        );
      }
    });

    void computeProgressHash(state, unknownFields)
      .then((hash) => {
        if (active) setLocalHash(hash);
      })
      .catch(() => {
        // Fallback silencioso se Web Crypto falhar em contexto inseguro
      });

    return () => {
      active = false;
    };
  }, [state, unknownFields, isHydrated]);

  // Persiste apenas metadados compactos de sincronização no localStorage
  useEffect(() => {
    const result = saveCompactMetadataToLocalStorage(syncMetadata);
    if (!result.ok && result.quotaError) {
      setStorageWarning(
        'Limite de armazenamento local atingido (QuotaExceededError). Os dados de estudo continuam no IndexedDB; exporte seu backup.'
      );
    }
  }, [syncMetadata]);

  const updateSyncMetadata = useCallback(
    (updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)) => {
      setSyncMetadata((prev) =>
        typeof updater === 'function' ? updater(prev) : { ...prev, ...updater }
      );
    },
    []
  );

  const dismissStorageWarning = useCallback(() => setStorageWarning(null), []);

  const saveLocalSnapshot = useCallback(
    async (reason: LocalSnapshotRecord['reason'], targetState?: StudentProgressState) => {
      const snapshotState = targetState ?? stateRef.current;
      let hash = localHash;
      try {
        hash = await computeProgressHash(snapshotState, unknownFieldsRef.current);
      } catch {
        hash = `snap-${Date.now()}`;
      }
      const record: LocalSnapshotRecord = {
        id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        reason,
        hash,
        state: normalizeLoadedState(snapshotState),
      };
      const ok = await saveSnapshotToIndexedDB(record);
      if (ok) {
        const updated = await listSnapshotsFromIndexedDB();
        setSnapshots(updated);
      }
      return record;
    },
    [localHash]
  );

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
      const {
        discipline,
        stageNumber,
        correctCount,
        totalQuestions,
        selfExplanation,
        weakSubtopics,
      } = params;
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

  const buildBackupEnvelopeText = useCallback(
    async (revisionOverride?: number): Promise<{ jsonText: string; sha256: string; revision: number }> => {
      const meta = syncMetaRef.current;
      const revision =
        typeof revisionOverride === 'number'
          ? revisionOverride
          : Math.max(meta.lastSyncedRevision, meta.lastRemoteRevision ?? 0) + 1;
      const envelope = await createBackupEnvelope({
        state: stateRef.current,
        installationId: meta.installationId,
        revision,
        unknownFields: unknownFieldsRef.current,
      });
      return {
        jsonText: JSON.stringify(envelope, null, 2),
        sha256: envelope.sha256,
        revision,
      };
    },
    []
  );

  const exportBackupJSON = useCallback(async (): Promise<string> => {
    const meta = syncMetaRef.current;
    const envelope = await createBackupEnvelope({
      state: stateRef.current,
      installationId: meta.installationId,
      revision: Math.max(1, meta.lastSyncedRevision),
      unknownFields: unknownFieldsRef.current,
    });
    return JSON.stringify(envelope, null, 2);
  }, []);

  const importBackupJSON = useCallback(
    async (jsonText: string): Promise<{ ok: boolean; error?: string }> => {
      const parsed = await parseAndValidateBackupEnvelope(jsonText);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }

      await saveLocalSnapshot('pre_import', stateRef.current);
      setUnknownFields(parsed.unknownFields);
      setState(parsed.state);
      return { ok: true };
    },
    [saveLocalSnapshot]
  );

  const applySyncedState = useCallback(
    async (params: {
      nextState: StudentProgressState;
      unknownFields?: UnknownEnvelopeFields;
      snapshotReason?: LocalSnapshotRecord['reason'];
    }) => {
      if (params.snapshotReason) {
        await saveLocalSnapshot(params.snapshotReason, stateRef.current);
      }
      if (params.unknownFields) {
        setUnknownFields(params.unknownFields);
      }
      setState(normalizeLoadedState(params.nextState));
    },
    [saveLocalSnapshot]
  );

  const restoreSnapshot = useCallback((snapshot: StudentProgressState) => {
    setState(normalizeLoadedState(snapshot));
  }, []);

  const resetProgressWithConfirm = useCallback(async () => {
    await saveLocalSnapshot('manual', stateRef.current);
    const fresh = createDefaultState();
    setUnknownFields({ topLevel: {}, data: {} });
    setState(fresh);
  }, [saveLocalSnapshot]);

  const hasPendingChanges = useMemo(() => {
    if (!localHash) return false;
    if (syncMetadata.lastSyncedHash) {
      return localHash !== syncMetadata.lastSyncedHash;
    }
    return !isMeaningfullyEmptyProgress(state);
  }, [localHash, state, syncMetadata.lastSyncedHash]);

  return {
    state,
    isHydrated,
    localHash,
    hasPendingChanges,
    syncMetadata,
    unknownFields,
    snapshots,
    storageWarning,
    dismissStorageWarning,
    updateSyncMetadata,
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
  };
}
