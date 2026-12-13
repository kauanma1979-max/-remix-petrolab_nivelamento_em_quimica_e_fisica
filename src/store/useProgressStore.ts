import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AITutorBridge,
  AttemptRecord,
  Discipline,
  DriveResetRecord,
  DriveSyncMetadata,
  EvaluationRecord,
  ExamFocus,
  LearningModeResult,
  LocalSnapshotRecord,
  MasteryStatus,
  StudentProfile,
  StudentProgressState,
  SubtopicStats,
  SyncOutboxItem,
  UnknownEnvelopeFields,
  VideoStudyStatus,
} from '../types';
import {
  COMPACT_RESET_HISTORY_LIMIT,
  computeProgressHash,
  createBackupEnvelope,
  isMeaningfullyEmptyProgress,
  OFFICIAL_BACKUP_FILENAME,
  parseAndValidateBackupEnvelope,
} from '../utils/driveSync';
import {
  CommitLocalStateParams,
  commitLocalStateTransaction,
  listOutboxItemsFromDB,
  listSnapshotsFromIndexedDB,
  loadFromIndexedDB,
  openPetroLabDB,
  saveSnapshotStrictToIndexedDB,
  SnapshotPersistenceError,
} from '../utils/indexedDbStorage';
import {
  createDefaultState,
  normalizeLoadedState,
  stageKeyForDiscipline,
  trackForDiscipline,
} from '../utils/progressState';
import { createTabId, createTabSyncBus } from '../utils/tabCoordinator';

export { createDefaultState, normalizeLoadedState };

const LEGACY_STORAGE_KEY = 'petrolab_nivelamento_v1';
const LEGACY_TYPO_STORAGE_KEY = 'petralab_nivelamento_v1';
const SYNC_META_STORAGE_KEY = 'petrolab_sync_meta_v1';
const STORAGE_POINTER_KEY = 'petrolab_storage_meta_v1';

function generateInstallationId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `inst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function generateResetChangeId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `reset-${globalThis.crypto.randomUUID()}`;
  }
  return `reset-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface IntentionalResetTransactionResult {
  ok: true;
  state: StudentProgressState;
  unknownFields: UnknownEnvelopeFields;
  localHash: string;
  localVersion: number;
  outboxItem: SyncOutboxItem | null;
  snapshot: LocalSnapshotRecord;
  changeId: string;
}

export type IntentionalResetTransactionOutcome =
  | IntentionalResetTransactionResult
  | {
      ok: false;
      reason: 'SNAPSHOT_FAILED' | 'CONCURRENT_TAB_WRITE' | 'IDB_UNAVAILABLE' | 'TRANSACTION_FAILED';
      error: string;
      currentVersion?: number;
      currentState?: StudentProgressState | null;
      currentUnknownFields?: UnknownEnvelopeFields | null;
    };

/**
 * Executa o reset intencional de progresso com garantia transacional:
 * 1) Salva obrigatoriamente um snapshot local pré-reset no IndexedDB;
 * 2) Em caso de falha no snapshot, aborta sem alterar progresso nem outbox;
 * 3) Grava estado zerado, incrementa localVersion e registra operationType: 'intentional_reset'
 *    na sync_outbox em UMA única transação IndexedDB.
 */
export async function executeIntentionalProgressResetTransaction(params: {
  currentState: StudentProgressState;
  currentUnknownFields: UnknownEnvelopeFields;
  metadata: DriveSyncMetadata;
  tabId: string;
  expectedLocalVersion?: number | null;
  saveSnapshotStrict?: (record: LocalSnapshotRecord) => Promise<void>;
}): Promise<IntentionalResetTransactionOutcome> {
  const {
    currentState,
    currentUnknownFields,
    metadata,
    tabId,
    expectedLocalVersion,
    saveSnapshotStrict = saveSnapshotStrictToIndexedDB,
  } = params;

  const previousHash = await computeProgressHash(currentState, currentUnknownFields);
  const nowIso = new Date().toISOString();
  const changeId = generateResetChangeId();

  const preResetSnapshot: LocalSnapshotRecord = {
    id: `snap-reset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: nowIso,
    reason: 'pre_reset',
    hash: previousHash,
    state: normalizeLoadedState(currentState),
  };

  try {
    await saveSnapshotStrict(preResetSnapshot);
  } catch (err) {
    return {
      ok: false,
      reason: 'SNAPSHOT_FAILED',
      error:
        err instanceof SnapshotPersistenceError
          ? err.message
          : 'Não foi possível salvar o snapshot local obrigatório antes de zerar o progresso. Operação abortada sem alterações.',
    };
  }

  const freshState = createDefaultState();
  const freshUnknownFields: UnknownEnvelopeFields = { topLevel: {}, data: {} };
  const resetHash = await computeProgressHash(freshState, freshUnknownFields);

  const commitRes = await commitLocalStateTransaction({
    state: freshState,
    unknownFields: freshUnknownFields,
    localHash: resetHash,
    tabId,
    expectedLocalVersion,
    outboxDraft: {
      operationType: 'intentional_reset',
      accountUid: metadata.boundAccountUid,
      googleAccountId: metadata.boundGoogleAccountId,
      drivePermissionId: metadata.boundDrivePermissionId,
      deviceId: metadata.installationId,
      tabId,
      changeId,
      baseHash: metadata.lastSyncedHash,
      baseRevision: metadata.lastSyncedRevision,
      baseHeadRevisionId: metadata.lastSyncedHeadRevisionId,
      previousHash,
      snapshotId: preResetSnapshot.id,
      operationTimestamp: nowIso,
      localHash: resetHash,
      stateSnapshot: freshState,
      unknownFieldsSnapshot: freshUnknownFields,
    },
  });

  if (!commitRes.ok) {
    return {
      ok: false,
      reason: commitRes.reason,
      error:
        commitRes.reason === 'CONCURRENT_TAB_WRITE'
          ? 'Outra aba do PetroLab alterou os dados antes do reset. O progresso atual foi recarregado sem sobrescrita.'
          : 'Falha ao gravar o reset intencional na transação do IndexedDB. O progresso anterior foi preservado.',
      currentVersion: commitRes.currentVersion,
      currentState: commitRes.currentState,
      currentUnknownFields: commitRes.currentUnknownFields,
    };
  }

  return {
    ok: true,
    state: freshState,
    unknownFields: freshUnknownFields,
    localHash: resetHash,
    localVersion: commitRes.localVersion,
    outboxItem: commitRes.outboxItem,
    snapshot: preResetSnapshot,
    changeId,
  };
}

export class LocalPersistenceCommitError extends Error {
  readonly reason: 'CONCURRENT_TAB_WRITE' | 'IDB_UNAVAILABLE' | 'TRANSACTION_FAILED';
  readonly currentVersion?: number;
  readonly currentState?: StudentProgressState | null;
  readonly currentUnknownFields?: UnknownEnvelopeFields | null;

  constructor(
    reason: 'CONCURRENT_TAB_WRITE' | 'IDB_UNAVAILABLE' | 'TRANSACTION_FAILED',
    message: string,
    concurrent?: {
      currentVersion?: number;
      currentState?: StudentProgressState | null;
      currentUnknownFields?: UnknownEnvelopeFields | null;
    }
  ) {
    super(message);
    this.name = 'LocalPersistenceCommitError';
    this.reason = reason;
    this.currentVersion = concurrent?.currentVersion;
    this.currentState = concurrent?.currentState;
    this.currentUnknownFields = concurrent?.currentUnknownFields;
  }
}

export interface ApplySyncedStateTransactionResult {
  ok: true;
  state: StudentProgressState;
  unknownFields: UnknownEnvelopeFields;
  localHash: string;
  localVersion: number;
  outboxItem: SyncOutboxItem | null;
}

/**
 * Aplica estado sincronizado (restauração ou merge) com persistência atômica direta no IndexedDB:
 * 1) Grava snapshot obrigatório se snapshotReason for informado; em falha, aborta sem alterações;
 * 2) Executa e aguarda commitLocalStateTransaction (estado + unknownFields + localVersion + limpeza atômica de outbox se aplicável);
 * 3) Em qualquer falha no commit, lança erro preservando estado local anterior e impedindo atualização de lastSyncedHash.
 */
export async function executeApplySyncedStateTransaction(params: {
  nextState: StudentProgressState;
  unknownFields?: UnknownEnvelopeFields;
  snapshotReason?: LocalSnapshotRecord['reason'];
  currentState: StudentProgressState;
  currentUnknownFields: UnknownEnvelopeFields;
  tabId: string;
  expectedLocalVersion?: number | null;
  enqueueOutbox?: boolean;
  clearOutbox?: boolean;
  outboxDraft?: CommitLocalStateParams['outboxDraft'];
  saveSnapshotStrict?: (record: LocalSnapshotRecord) => Promise<void>;
  commitTransaction?: typeof commitLocalStateTransaction;
}): Promise<ApplySyncedStateTransactionResult> {
  const {
    nextState,
    unknownFields,
    snapshotReason,
    currentState,
    currentUnknownFields,
    tabId,
    expectedLocalVersion,
    enqueueOutbox = false,
    clearOutbox,
    outboxDraft = null,
    saveSnapshotStrict = saveSnapshotStrictToIndexedDB,
    commitTransaction = commitLocalStateTransaction,
  } = params;

  if (snapshotReason) {
    let prevHash = '';
    try {
      prevHash = await computeProgressHash(currentState, currentUnknownFields);
    } catch {
      prevHash = `snap-${Date.now()}`;
    }
    const snapRecord: LocalSnapshotRecord = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      reason: snapshotReason,
      hash: prevHash,
      state: normalizeLoadedState(currentState),
    };
    try {
      await saveSnapshotStrict(snapRecord);
    } catch (err) {
      if (err instanceof SnapshotPersistenceError) throw err;
      throw new SnapshotPersistenceError(
        'Não foi possível salvar o snapshot local obrigatório antes de aplicar dados remotos.'
      );
    }
  }

  const normalizedNext = normalizeLoadedState(nextState);
  const nextUnknown: UnknownEnvelopeFields = unknownFields ?? currentUnknownFields;
  const nextHash = await computeProgressHash(normalizedNext, nextUnknown);
  const shouldClearOutbox = !enqueueOutbox && (clearOutbox ?? true);

  const commitRes = await commitTransaction({
    state: normalizedNext,
    unknownFields: nextUnknown,
    localHash: nextHash,
    tabId,
    expectedLocalVersion,
    clearOutbox: shouldClearOutbox,
    outboxDraft: enqueueOutbox ? outboxDraft : null,
  });

  if (!commitRes.ok) {
    const msg =
      commitRes.reason === 'CONCURRENT_TAB_WRITE'
        ? 'Outra aba do PetroLab salvou alterações primeiro; aplicação abortada para preservar o estado mais recente.'
        : 'Não foi possível confirmar a gravação no IndexedDB ao aplicar os dados sincronizados. Estado anterior preservado.';
    throw new LocalPersistenceCommitError(commitRes.reason, msg, {
      currentVersion: commitRes.currentVersion,
      currentState: commitRes.currentState,
      currentUnknownFields: commitRes.currentUnknownFields,
    });
  }

  return {
    ok: true,
    state: normalizedNext,
    unknownFields: nextUnknown,
    localHash: nextHash,
    localVersion: commitRes.localVersion,
    outboxItem: commitRes.outboxItem,
  };
}

function createDefaultSyncMetadata(installationId?: string): DriveSyncMetadata {
  return {
    installationId: installationId || generateInstallationId(),
    fileId: null,
    fileName: OFFICIAL_BACKUP_FILENAME,
    boundAccountUid: null,
    boundGoogleAccountId: null,
    boundDrivePermissionId: null,
    boundAccountEmail: null,
    boundProjectId: null,
    lastSyncedHash: null,
    lastSyncedRevision: 0,
    lastSyncedAt: null,
    lastSyncedHeadRevisionId: null,
    lastSyncedServerVersion: null,
    lastConfirmedAt: null,
    lastRemoteRevision: null,
    lastRemoteHash: null,
    lastRemoteUpdatedAt: null,
    lastRemoteHeadRevisionId: null,
    lastRemoteServerVersion: null,
    lastAppliedResetChangeId: null,
    lastConfirmedReset: null,
    appliedResetChangeIds: [],
    autoSyncEnabled: true,
    lastError: null,
  };
}

function readNullableString(val: unknown): string | null {
  return typeof val === 'string' && val.trim() ? val : null;
}

function readDriveResetRecord(val: unknown): DriveResetRecord | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const rec = val as Record<string, unknown>;
  if (
    typeof rec.changeId !== 'string' ||
    !rec.changeId.trim() ||
    typeof rec.timestamp !== 'string' ||
    !rec.timestamp.trim() ||
    typeof rec.deviceId !== 'string' ||
    typeof rec.revision !== 'number' ||
    !Number.isInteger(rec.revision) ||
    rec.revision < 1 ||
    typeof rec.targetSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(rec.targetSha256.trim())
  ) {
    return null;
  }
  return {
    changeId: rec.changeId.trim(),
    timestamp: rec.timestamp,
    deviceId: rec.deviceId,
    revision: rec.revision,
    baseHash: readNullableString(rec.baseHash),
    baseRevision:
      typeof rec.baseRevision === 'number' && Number.isInteger(rec.baseRevision) && rec.baseRevision >= 0
        ? rec.baseRevision
        : 0,
    baseHeadRevisionId: readNullableString(rec.baseHeadRevisionId),
    targetSha256: rec.targetSha256.trim().toLowerCase(),
  };
}

function readStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(-COMPACT_RESET_HISTORY_LIMIT);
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
        fileId: readNullableString(parsed.fileId),
        fileName:
          typeof parsed.fileName === 'string' && parsed.fileName.trim()
            ? parsed.fileName
            : OFFICIAL_BACKUP_FILENAME,
        boundAccountUid: readNullableString(parsed.boundAccountUid),
        boundGoogleAccountId: readNullableString(parsed.boundGoogleAccountId),
        boundDrivePermissionId: readNullableString(parsed.boundDrivePermissionId),
        boundAccountEmail: readNullableString(parsed.boundAccountEmail),
        boundProjectId: readNullableString(parsed.boundProjectId),
        lastSyncedHash: readNullableString(parsed.lastSyncedHash),
        lastSyncedRevision:
          typeof parsed.lastSyncedRevision === 'number' && Number.isFinite(parsed.lastSyncedRevision)
            ? parsed.lastSyncedRevision
            : 0,
        lastSyncedAt: readNullableString(parsed.lastSyncedAt),
        lastSyncedHeadRevisionId: readNullableString(parsed.lastSyncedHeadRevisionId),
        lastSyncedServerVersion: readNullableString(parsed.lastSyncedServerVersion),
        lastConfirmedAt: readNullableString(parsed.lastConfirmedAt),
        lastRemoteRevision:
          typeof parsed.lastRemoteRevision === 'number' && Number.isFinite(parsed.lastRemoteRevision)
            ? parsed.lastRemoteRevision
            : null,
        lastRemoteHash: readNullableString(parsed.lastRemoteHash),
        lastRemoteUpdatedAt: readNullableString(parsed.lastRemoteUpdatedAt),
        lastRemoteHeadRevisionId: readNullableString(parsed.lastRemoteHeadRevisionId),
        lastRemoteServerVersion: readNullableString(parsed.lastRemoteServerVersion),
        lastAppliedResetChangeId: readNullableString(parsed.lastAppliedResetChangeId),
        lastConfirmedReset: readDriveResetRecord(parsed.lastConfirmedReset),
        appliedResetChangeIds: readStringArray(parsed.appliedResetChangeIds),
        autoSyncEnabled:
          typeof parsed.autoSyncEnabled === 'boolean' ? parsed.autoSyncEnabled : true,
        lastError: readNullableString(parsed.lastError),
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
      boundAccountUid: meta.boundAccountUid,
      boundGoogleAccountId: meta.boundGoogleAccountId,
      boundDrivePermissionId: meta.boundDrivePermissionId,
      boundAccountEmail: meta.boundAccountEmail,
      boundProjectId: meta.boundProjectId,
      lastSyncedHash: meta.lastSyncedHash,
      lastSyncedRevision: meta.lastSyncedRevision,
      lastSyncedAt: meta.lastSyncedAt,
      lastSyncedHeadRevisionId: meta.lastSyncedHeadRevisionId,
      lastSyncedServerVersion: meta.lastSyncedServerVersion,
      lastConfirmedAt: meta.lastConfirmedAt,
      lastRemoteRevision: meta.lastRemoteRevision,
      lastRemoteHash: meta.lastRemoteHash,
      lastRemoteUpdatedAt: meta.lastRemoteUpdatedAt,
      lastRemoteHeadRevisionId: meta.lastRemoteHeadRevisionId,
      lastRemoteServerVersion: meta.lastRemoteServerVersion,
      lastAppliedResetChangeId: meta.lastAppliedResetChangeId ?? null,
      lastConfirmedReset: meta.lastConfirmedReset ?? null,
      appliedResetChangeIds: (meta.appliedResetChangeIds ?? []).slice(-COMPACT_RESET_HISTORY_LIMIT),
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
        db: 'petrolab_db',
        store: 'progress_backup',
        version: 3,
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
  const [tabId] = useState<string>(() => createTabId());
  const [initialLegacy] = useState(() => readLegacyLocalStorage());
  const [initialMeta] = useState(() => loadSyncMetadataFromStorage());

  const [state, setState] = useState<StudentProgressState>(initialLegacy.state);
  const [syncMetadata, setSyncMetadata] = useState<DriveSyncMetadata>(initialMeta.meta);
  const [unknownFields, setUnknownFields] = useState<UnknownEnvelopeFields>({
    topLevel: {},
    data: {},
  });
  const [localHash, setLocalHash] = useState<string>('');
  const [localVersion, setLocalVersion] = useState<number>(0);
  const [localPersistenceConfirmed, setLocalPersistenceConfirmed] = useState<boolean>(false);
  const [outboxItems, setOutboxItems] = useState<SyncOutboxItem[]>([]);
  const [snapshots, setSnapshots] = useState<LocalSnapshotRecord[]>([]);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(
    initialLegacy.warning || initialMeta.warning
  );

  const hydratedRef = useRef<boolean>(false);
  const stateRef = useRef<StudentProgressState>(state);
  const unknownFieldsRef = useRef<UnknownEnvelopeFields>(unknownFields);
  const syncMetaRef = useRef<DriveSyncMetadata>(syncMetadata);
  const localVersionRef = useRef<number>(localVersion);
  const commitModeRef = useRef<'hydrate' | 'mutation' | 'sync_apply' | 'external_reload'>('hydrate');
  const tabBusRef = useRef<ReturnType<typeof createTabSyncBus> | null>(null);

  stateRef.current = state;
  unknownFieldsRef.current = unknownFields;
  syncMetaRef.current = syncMetadata;
  localVersionRef.current = localVersion;

  const refreshOutboxFromDB = useCallback(async () => {
    const items = await listOutboxItemsFromDB();
    setOutboxItems(items);
    return items;
  }, []);

  const reloadStateFromIndexedDB = useCallback(async () => {
    const [{ state: idbState, unknownFields: idbUnknown, versionMeta }, items, loadedSnapshots] =
      await Promise.all([
        loadFromIndexedDB(),
        listOutboxItemsFromDB(),
        listSnapshotsFromIndexedDB(),
      ]);
    if (idbState) {
      commitModeRef.current = 'external_reload';
      setState(idbState);
    }
    if (idbUnknown) {
      setUnknownFields(idbUnknown);
    }
    if (versionMeta) {
      localVersionRef.current = versionMeta.version;
      setLocalVersion(versionMeta.version);
    }
    setOutboxItems(items);
    setSnapshots(loadedSnapshots);
  }, []);

  // Canal de coordenação entre abas (BroadcastChannel + fallback storage)
  useEffect(() => {
    const bus = createTabSyncBus(tabId, (msg) => {
      if (msg.type === 'STATE_PERSISTED' && msg.localVersion > localVersionRef.current) {
        void reloadStateFromIndexedDB();
      } else if (msg.type === 'OUTBOX_UPDATED') {
        void refreshOutboxFromDB();
      } else if (msg.type === 'SYNC_COMPLETED') {
        const loaded = loadSyncMetadataFromStorage();
        syncMetaRef.current = loaded.meta;
        setSyncMetadata(loaded.meta);
        void refreshOutboxFromDB();
      }
    });
    tabBusRef.current = bus;
    return () => {
      bus.close();
      tabBusRef.current = null;
    };
  }, [refreshOutboxFromDB, reloadStateFromIndexedDB, tabId]);

  const broadcastSyncCompleted = useCallback(
    (hash: string, revision: number) => {
      tabBusRef.current?.post({
        type: 'SYNC_COMPLETED',
        sourceTabId: tabId,
        hash,
        revision,
      });
    },
    [tabId]
  );

  // Hidratação segura do IndexedDB e migração limpa do localStorage legado
  useEffect(() => {
    let mounted = true;

    async function hydrateStorage() {
      if (initialLegacy.hasLegacy) {
        let legacyHash = '';
        try {
          legacyHash = await computeProgressHash(initialLegacy.state, { topLevel: {}, data: {} });
        } catch {
          legacyHash = `legacy-${Date.now()}`;
        }
        const meta = syncMetaRef.current;
        const commitRes = await commitLocalStateTransaction({
          state: initialLegacy.state,
          unknownFields: { topLevel: {}, data: {} },
          localHash: legacyHash,
          tabId,
          expectedLocalVersion: 0,
          outboxDraft: !isMeaningfullyEmptyProgress(initialLegacy.state)
            ? {
                accountUid: meta.boundAccountUid,
                googleAccountId: meta.boundGoogleAccountId,
                drivePermissionId: meta.boundDrivePermissionId,
                deviceId: meta.installationId,
                tabId,
                changeId: `change-${legacyHash.slice(0, 16)}`,
                baseHash: meta.lastSyncedHash,
                baseRevision: meta.lastSyncedRevision,
                baseHeadRevisionId: meta.lastSyncedHeadRevisionId,
                localHash: legacyHash,
                stateSnapshot: initialLegacy.state,
                unknownFieldsSnapshot: { topLevel: {}, data: {} },
              }
            : null,
        });

        if (commitRes.ok) {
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
          if (mounted) {
            localVersionRef.current = commitRes.localVersion;
            setLocalVersion(commitRes.localVersion);
            setLocalPersistenceConfirmed(true);
            setOutboxItems(await listOutboxItemsFromDB());
          }
        } else if (mounted) {
          setLocalPersistenceConfirmed(false);
          setStorageWarning(
            'IndexedDB indisponível neste modo do navegador; sincronização automática suspensa para evitar perda de dados.'
          );
        }

        if (mounted) {
          commitModeRef.current = 'hydrate';
          hydratedRef.current = true;
          setIsHydrated(true);
        }
      } else {
        const [{ state: idbState, unknownFields: idbUnknown, versionMeta }, items, dbProbe] =
          await Promise.all([loadFromIndexedDB(), listOutboxItemsFromDB(), openPetroLabDB()]);

        const idbAvailable = Boolean(dbProbe);
        dbProbe?.close();

        if (mounted) {
          if (idbState) {
            commitModeRef.current = 'hydrate';
            setState(idbState);
          }
          if (idbUnknown) {
            setUnknownFields(idbUnknown);
          }
          if (versionMeta) {
            localVersionRef.current = versionMeta.version;
            setLocalVersion(versionMeta.version);
          }
          setOutboxItems(items);
          setLocalPersistenceConfirmed(idbAvailable);
          if (!idbAvailable) {
            setStorageWarning(
              'IndexedDB indisponível neste ambiente. A sincronização automática foi suspensa por segurança.'
            );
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
  }, [initialLegacy, tabId]);

  // Persistência local atômica: estado + localVersion + sync_outbox numa única transação IDB
  useEffect(() => {
    if (!hydratedRef.current) return;

    let active = true;
    const mode = commitModeRef.current;
    commitModeRef.current = 'hydrate';

    async function persistAtomically() {
      let hash = '';
      try {
        hash = await computeProgressHash(state, unknownFields);
        if (active) setLocalHash(hash);
      } catch {
        if (active) setLocalPersistenceConfirmed(false);
        return;
      }

      if (mode === 'hydrate' || mode === 'external_reload') {
        return;
      }

      const meta = syncMetaRef.current;
      const shouldEnqueueOutbox =
        mode === 'mutation' &&
        (meta.lastSyncedHash !== null
          ? hash !== meta.lastSyncedHash
          : !isMeaningfullyEmptyProgress(state));

      const result = await commitLocalStateTransaction({
        state,
        unknownFields,
        localHash: hash,
        tabId,
        expectedLocalVersion: localVersionRef.current,
        outboxDraft: shouldEnqueueOutbox
          ? {
              accountUid: meta.boundAccountUid,
              googleAccountId: meta.boundGoogleAccountId,
              drivePermissionId: meta.boundDrivePermissionId,
              deviceId: meta.installationId,
              tabId,
              changeId: `change-${hash.slice(0, 16)}`,
              baseHash: meta.lastSyncedHash,
              baseRevision: meta.lastSyncedRevision,
              baseHeadRevisionId: meta.lastSyncedHeadRevisionId,
              localHash: hash,
              stateSnapshot: state,
              unknownFieldsSnapshot: unknownFields,
            }
          : null,
      });

      if (!active) return;

      if (result.ok) {
        localVersionRef.current = result.localVersion;
        setLocalVersion(result.localVersion);
        setLocalPersistenceConfirmed(true);
        const latestOutbox = await listOutboxItemsFromDB();
        if (active) {
          setOutboxItems(latestOutbox);
        }
        tabBusRef.current?.post({
          type: 'STATE_PERSISTED',
          sourceTabId: tabId,
          localVersion: result.localVersion,
          localHash: hash,
        });
      } else if (result.reason === 'CONCURRENT_TAB_WRITE') {
        setLocalPersistenceConfirmed(true);
        if (result.currentState) {
          commitModeRef.current = 'external_reload';
          setState(result.currentState);
        }
        if (result.currentUnknownFields) {
          setUnknownFields(result.currentUnknownFields);
        }
        if (typeof result.currentVersion === 'number') {
          localVersionRef.current = result.currentVersion;
          setLocalVersion(result.currentVersion);
        }
        const latestOutbox = await listOutboxItemsFromDB();
        if (active) {
          setOutboxItems(latestOutbox);
        }
        setStorageWarning(
          'Outra aba do PetroLab salvou alterações primeiro. O estado mais recente no IndexedDB foi recarregado sem sobrescrever dados.'
        );
      } else {
        setLocalPersistenceConfirmed(false);
        if (typeof indexedDB !== 'undefined') {
          setStorageWarning((prev) =>
            prev ??
            'Não foi possível confirmar a gravação no IndexedDB. A sincronização automática foi suspensa até confirmação local.'
          );
        }
      }
    }

    void persistAtomically();

    return () => {
      active = false;
    };
  }, [state, unknownFields, isHydrated, tabId]);

  // Persiste apenas metadados compactos de sincronização no localStorage
  useEffect(() => {
    const result = saveCompactMetadataToLocalStorage(syncMetadata);
    if (!result.ok && result.quotaError) {
      setStorageWarning(
        'Limite de armazenamento local atingido (QuotaExceededError). Os dados de estudo continuam no IndexedDB; exporte seu backup.'
      );
    }
  }, [syncMetadata]);

  // Sincroniza metadados caso outra aba atualize a revisão/hash do Google Drive
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SYNC_META_STORAGE_KEY || !e.newValue) return;
      const loaded = loadSyncMetadataFromStorage();
      syncMetaRef.current = loaded.meta;
      setSyncMetadata(loaded.meta);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const updateSyncMetadata = useCallback(
    (updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)) => {
      setSyncMetadata((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
        syncMetaRef.current = next;
        saveCompactMetadataToLocalStorage(next);
        return next;
      });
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
      await saveSnapshotStrictToIndexedDB(record);
      const updated = await listSnapshotsFromIndexedDB();
      setSnapshots(updated);
      return record;
    },
    [localHash]
  );

  const applyMutation = useCallback(
    (updater: (prev: StudentProgressState) => StudentProgressState) => {
      setState((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          commitModeRef.current = 'mutation';
        }
        return next;
      });
    },
    []
  );

  const setProfile = useCallback(
    (profile: StudentProfile | null) => {
      applyMutation((prev) => ({ ...prev, profile }));
    },
    [applyMutation]
  );

  const setExamFocus = useCallback(
    (examFocus: ExamFocus) => {
      applyMutation((prev) => ({ ...prev, examFocus }));
    },
    [applyMutation]
  );

  const addStudySeconds = useCallback(
    (discipline: Discipline, seconds: number) => {
      applyMutation((prev) => ({
        ...prev,
        studySeconds: {
          ...prev.studySeconds,
          [discipline]: (prev.studySeconds[discipline] ?? 0) + seconds,
        },
      }));
    },
    [applyMutation]
  );

  const registerGeneratedQuestions = useCallback(
    (questionIds: string[], subtopicIds: string[]) => {
      applyMutation((prev) => {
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
    },
    [applyMutation]
  );

  const markSubtopicStudied = useCallback(
    (discipline: Discipline, stageNumber: number, subtopicId: string) => {
      applyMutation((prev) => {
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
    [applyMutation]
  );

  const recordQuestionAttempt = useCallback(
    (attempt: Omit<AttemptRecord, 'id' | 'timestamp'>) => {
      const now = new Date().toISOString();
      const newAttempt: AttemptRecord = {
        ...attempt,
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
      };

      applyMutation((prev) => {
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
    [applyMutation]
  );

  const completeDiagnostic = useCallback(
    (discipline: Discipline, stageNumber: number, scorePercent: number) => {
      applyMutation((prev) => {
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
    [applyMutation]
  );

  const completeMathInitialDiagnostic = useCallback(
    (params: { scorePercent: number; recommendedModules: number[]; weakSkills: string[] }) => {
      const now = new Date().toISOString();
      applyMutation((prev) => {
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
    [applyMutation]
  );

  const unlockStage = useCallback(
    (discipline: Discipline, stageNumber: number) => {
      applyMutation((prev) => {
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
    },
    [applyMutation]
  );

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

      applyMutation((prev) => {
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
    [applyMutation]
  );

  const toggleVideoWatched = useCallback(
    (videoId: string) => {
      applyMutation((prev) => {
        const exists = prev.watchedVideoIds.includes(videoId);
        return {
          ...prev,
          watchedVideoIds: exists
            ? prev.watchedVideoIds.filter((id) => id !== videoId)
            : [...prev.watchedVideoIds, videoId],
        };
      });
    },
    [applyMutation]
  );

  const setVideoTopicStatus = useCallback(
    (topicId: string, status: VideoStudyStatus) => {
      applyMutation((prev) => {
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
    },
    [applyMutation]
  );

  const toggleFavoriteFormula = useCallback(
    (formulaId: string) => {
      applyMutation((prev) => {
        const exists = prev.favoriteFormulaIds.includes(formulaId);
        return {
          ...prev,
          favoriteFormulaIds: exists
            ? prev.favoriteFormulaIds.filter((id) => id !== formulaId)
            : [...prev.favoriteFormulaIds, formulaId],
        };
      });
    },
    [applyMutation]
  );

  const toggleBridgeCompleted = useCallback(
    (lessonId: string) => {
      applyMutation((prev) => {
        const list = prev.completedBridgeIds ?? [];
        const exists = list.includes(lessonId);
        return {
          ...prev,
          completedBridgeIds: exists ? list.filter((id) => id !== lessonId) : [...list, lessonId],
        };
      });
    },
    [applyMutation]
  );

  const recordPeriodicLearning = useCallback(
    (result: Omit<LearningModeResult, 'timestamp'>) => {
      applyMutation((prev) => ({
        ...prev,
        periodicLearningStats: [
          ...prev.periodicLearningStats,
          { ...result, timestamp: new Date().toISOString() },
        ],
      }));
    },
    [applyMutation]
  );

  const buildBackupEnvelopeText = useCallback(
    async (
      revisionOverride?: number,
      lineage?: { parentSha256?: string | null; baseHeadRevisionId?: string | null }
    ): Promise<{ jsonText: string; sha256: string; revision: number }> => {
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
        parentSha256: lineage?.parentSha256 ?? meta.lastSyncedHash,
        baseHeadRevisionId: lineage?.baseHeadRevisionId ?? meta.lastSyncedHeadRevisionId,
        lastConfirmedReset: meta.lastConfirmedReset ?? null,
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
      lastConfirmedReset: meta.lastConfirmedReset ?? null,
    });
    return JSON.stringify(envelope, null, 2);
  }, []);

  const importBackupJSON = useCallback(
    async (jsonText: string): Promise<{ ok: boolean; error?: string }> => {
      const parsed = await parseAndValidateBackupEnvelope(jsonText);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }

      try {
        await saveLocalSnapshot('pre_import', stateRef.current);
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof SnapshotPersistenceError
              ? err.message
              : 'Não foi possível salvar o snapshot local obrigatório antes da importação.',
        };
      }
      commitModeRef.current = 'mutation';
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
      enqueueOutbox?: boolean;
      clearOutbox?: boolean;
    }) => {
      const meta = syncMetaRef.current;
      let txRes: ApplySyncedStateTransactionResult;
      try {
        let draftHash = '';
        let outboxDraft: CommitLocalStateParams['outboxDraft'] = null;
        if (params.enqueueOutbox) {
          const normalized = normalizeLoadedState(params.nextState);
          const nextUnknown = params.unknownFields ?? unknownFieldsRef.current;
          draftHash = await computeProgressHash(normalized, nextUnknown);
          outboxDraft = {
            accountUid: meta.boundAccountUid,
            googleAccountId: meta.boundGoogleAccountId,
            drivePermissionId: meta.boundDrivePermissionId,
            deviceId: meta.installationId,
            tabId,
            changeId: `change-${draftHash.slice(0, 16)}`,
            baseHash: meta.lastSyncedHash,
            baseRevision: meta.lastSyncedRevision,
            baseHeadRevisionId: meta.lastSyncedHeadRevisionId,
            localHash: draftHash,
            stateSnapshot: normalized,
            unknownFieldsSnapshot: nextUnknown,
          };
        }

        txRes = await executeApplySyncedStateTransaction({
          nextState: params.nextState,
          unknownFields: params.unknownFields,
          snapshotReason: params.snapshotReason,
          currentState: stateRef.current,
          currentUnknownFields: unknownFieldsRef.current,
          tabId,
          expectedLocalVersion: localVersionRef.current,
          enqueueOutbox: Boolean(params.enqueueOutbox),
          clearOutbox: params.clearOutbox,
          outboxDraft,
        });
      } catch (err) {
        if (err instanceof LocalPersistenceCommitError) {
          if (err.reason === 'CONCURRENT_TAB_WRITE') {
            if (err.currentState) {
              commitModeRef.current = 'external_reload';
              setState(err.currentState);
            }
            if (err.currentUnknownFields) {
              setUnknownFields(err.currentUnknownFields);
            }
            if (typeof err.currentVersion === 'number') {
              localVersionRef.current = err.currentVersion;
              setLocalVersion(err.currentVersion);
            }
          } else {
            setLocalPersistenceConfirmed(false);
          }
          setStorageWarning(err.message);
        } else if (err instanceof SnapshotPersistenceError) {
          setStorageWarning(err.message);
        }
        throw err;
      }

      commitModeRef.current = 'external_reload';
      localVersionRef.current = txRes.localVersion;
      stateRef.current = txRes.state;
      unknownFieldsRef.current = txRes.unknownFields;

      setLocalVersion(txRes.localVersion);
      setLocalHash(txRes.localHash);
      setLocalPersistenceConfirmed(true);
      setUnknownFields(txRes.unknownFields);
      setState(txRes.state);

      const [latestOutbox, latestSnapshots] = await Promise.all([
        listOutboxItemsFromDB(),
        listSnapshotsFromIndexedDB(),
      ]);
      setOutboxItems(latestOutbox);
      setSnapshots(latestSnapshots);

      tabBusRef.current?.post({
        type: 'STATE_PERSISTED',
        sourceTabId: tabId,
        localVersion: txRes.localVersion,
        localHash: txRes.localHash,
      });
    },
    [tabId]
  );

  const restoreSnapshot = useCallback(
    async (snapshot: StudentProgressState): Promise<{ ok: boolean; error?: string }> => {
      try {
        await saveLocalSnapshot('pre_restore', stateRef.current);
      } catch (err) {
        const msg =
          err instanceof SnapshotPersistenceError
            ? err.message
            : 'Falha ao salvar snapshot de segurança antes de reverter.';
        setStorageWarning(msg);
        return { ok: false, error: msg };
      }
      commitModeRef.current = 'mutation';
      setState(normalizeLoadedState(snapshot));
      return { ok: true };
    },
    [saveLocalSnapshot]
  );

  const resetProgressWithConfirm = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
    changeId?: string;
  }> => {
    const txResult = await executeIntentionalProgressResetTransaction({
      currentState: stateRef.current,
      currentUnknownFields: unknownFieldsRef.current,
      metadata: syncMetaRef.current,
      tabId,
      expectedLocalVersion: localVersionRef.current,
    });

    if (!txResult.ok) {
      setStorageWarning(txResult.error);
      if (txResult.reason === 'CONCURRENT_TAB_WRITE') {
        if (txResult.currentState) {
          commitModeRef.current = 'external_reload';
          setState(txResult.currentState);
        }
        if (txResult.currentUnknownFields) {
          setUnknownFields(txResult.currentUnknownFields);
        }
        if (typeof txResult.currentVersion === 'number') {
          localVersionRef.current = txResult.currentVersion;
          setLocalVersion(txResult.currentVersion);
        }
      }
      return { ok: false, error: txResult.error };
    }

    commitModeRef.current = 'external_reload';
    localVersionRef.current = txResult.localVersion;
    setLocalVersion(txResult.localVersion);
    setLocalHash(txResult.localHash);
    setLocalPersistenceConfirmed(true);
    setUnknownFields(txResult.unknownFields);
    setState(txResult.state);

    const [latestOutbox, latestSnapshots] = await Promise.all([
      listOutboxItemsFromDB(),
      listSnapshotsFromIndexedDB(),
    ]);
    setOutboxItems(latestOutbox);
    setSnapshots(latestSnapshots);

    tabBusRef.current?.post({
      type: 'STATE_PERSISTED',
      sourceTabId: tabId,
      localVersion: txResult.localVersion,
      localHash: txResult.localHash,
    });

    return { ok: true, changeId: txResult.changeId };
  }, [tabId]);

  const activeOutboxCount = useMemo(
    () => outboxItems.length,
    [outboxItems]
  );

  const hasPendingChanges = useMemo(() => {
    if (outboxItems.length > 0) return true;
    if (!localHash) return false;
    if (syncMetadata.lastSyncedHash) {
      return localHash !== syncMetadata.lastSyncedHash;
    }
    return !isMeaningfullyEmptyProgress(state);
  }, [localHash, outboxItems.length, state, syncMetadata.lastSyncedHash]);

  return {
    tabId,
    state,
    isHydrated,
    localHash,
    localVersion,
    localPersistenceConfirmed,
    outboxItems,
    activeOutboxCount,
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
  };
}
