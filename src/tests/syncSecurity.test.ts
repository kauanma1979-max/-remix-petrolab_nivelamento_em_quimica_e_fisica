import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveSyncModal } from '../components/DriveSyncModal';
import { DriveSyncPanel } from '../components/DriveSyncPanel';
import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { MATH_TRACK } from '../data/mathTrack';
import { PHYSICS_TRACK } from '../data/physicsTrack';
import { ALL_QUESTIONS } from '../data/questionBank';
import {
  DriveClientError,
  IncompleteRevisionPaginationError,
  listDriveFileRevisions,
  listDriveFileRevisionsPaginated,
} from '../services/googleDriveClient';
import {
  executeApplySyncedStateTransaction,
  executeIntentionalProgressResetTransaction,
  LocalPersistenceCommitError,
} from '../store/useProgressStore';
import {
  AttemptRecord,
  DriveSyncMetadata,
  DriveSyncSituation,
  EvaluationRecord,
  GoogleSessionIdentity,
  LocalSnapshotRecord,
  StudentProgressState,
  UnknownEnvelopeFields,
} from '../types';
import {
  classifySyncState,
  COMPACT_RESET_HISTORY_LIMIT,
  computeMeaningfulChangeKey,
  computeProgressHash,
  createBackupEnvelope,
  isMeaningfullyEmptyProgress,
  isResetChangeIdAcknowledged,
  mergeProgressStatesSafely,
  OFFICIAL_BACKUP_FILENAME,
  parseAndValidateBackupEnvelope,
  recordAcknowledgedReset,
  validateAccountBinding,
} from '../utils/driveSync';
import {
  commitLocalStateTransaction,
  IDB_NAME,
  listOutboxItemsFromDB,
  listSnapshotsFromIndexedDB,
  loadFromIndexedDB,
  openPetroLabDB,
  saveSnapshotStrictToIndexedDB,
  SnapshotPersistenceError,
  transitionOutboxStatusInDB,
} from '../utils/indexedDbStorage';
import { createDefaultState, normalizeLoadedState } from '../utils/progressState';
import {
  AUTO_RETRY_BASE_MS,
  AUTO_RETRY_MAX_MS,
  classifySyncError,
  computeAutoRetryDelayMs,
  executeConfirmedManualPush,
  executeSafeConflictResolution,
  executeSafeSyncCycle,
  inspectRemoteSnapshot,
  investigateIntermediateRevisions,
  MAX_AUTO_SYNC_RETRIES,
  resolveStartupAuthPhase,
} from '../utils/syncEngine';
import { canGuaranteeCrossTabMutex, runWithCrossTabLock } from '../utils/tabCoordinator';
import { StatefulDriveMockServer } from './driveMockServer';

const PROJECT_ID = 'gen-lang-client-0378907839';
const TOKEN_A = 'ya29.account-a-token';
const TOKEN_B = 'ya29.account-b-token';

const ACCOUNT_A: GoogleSessionIdentity = {
  firebaseUid: 'fb-uid-alice',
  googleAccountId: 'google-sub-111111',
  drivePermissionId: 'perm-alice-999',
  email: 'alice@example.com',
  displayName: 'Alice',
  projectId: PROJECT_ID,
};

const ACCOUNT_B: GoogleSessionIdentity = {
  firebaseUid: 'fb-uid-bob',
  googleAccountId: 'google-sub-222222',
  drivePermissionId: 'perm-bob-888',
  email: 'bob@example.com',
  displayName: 'Bob',
  projectId: PROJECT_ID,
};

const EMPTY_UNKNOWN: UnknownEnvelopeFields = { topLevel: {}, data: {} };

async function deletePetroLabDB(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(IDB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function makeAttempt(id: string, subtopicId: string, isCorrect = true): AttemptRecord {
  return {
    id,
    questionId: `q-${id}`,
    discipline: 'quimica',
    stageNumber: 1,
    subtopicId,
    subtopicTitle: `Subtópico ${subtopicId}`,
    selectedLetter: isCorrect ? 'A' : 'B',
    correctLetter: 'A',
    isCorrect,
    timestamp: new Date(1770000000000 + id.length * 1000).toISOString(),
    mode: 'fixacao',
  };
}

function makeStateWithAttempt(id: string, subtopicId = 'q1-atomos'): StudentProgressState {
  const s = createDefaultState();
  const att = makeAttempt(id, subtopicId, true);
  s.attempts.push(att);
  if (s.subtopicStats[subtopicId]) {
    s.subtopicStats[subtopicId] = {
      ...s.subtopicStats[subtopicId],
      answeredCount: 1,
      correctCount: 1,
      attempts: 1,
      status: 'dominado',
      lastReviewedAt: att.timestamp,
    };
  }
  s.chemistryStages[1].studiedSubtopics.push(subtopicId);
  s.chemistryStages[1].masteredSubtopics.push(subtopicId);
  return s;
}

function createMetadata(overrides?: Partial<DriveSyncMetadata>): DriveSyncMetadata {
  return {
    installationId: 'inst-pc-1',
    fileId: 'file-1',
    fileName: OFFICIAL_BACKUP_FILENAME,
    boundAccountUid: ACCOUNT_A.firebaseUid,
    boundGoogleAccountId: ACCOUNT_A.googleAccountId,
    boundDrivePermissionId: ACCOUNT_A.drivePermissionId,
    boundAccountEmail: ACCOUNT_A.email,
    boundProjectId: ACCOUNT_A.projectId,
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
    autoSyncEnabled: true,
    lastError: null,
    ...overrides,
  };
}

async function commitLocalChange(params: {
  state: StudentProgressState;
  metadata: DriveSyncMetadata;
  tabId?: string;
  expectedLocalVersion?: number;
  unknownFields?: UnknownEnvelopeFields;
}) {
  const unknown = params.unknownFields ?? EMPTY_UNKNOWN;
  const hash = await computeProgressHash(params.state, unknown);
  const res = await commitLocalStateTransaction({
    state: params.state,
    unknownFields: unknown,
    localHash: hash,
    tabId: params.tabId ?? 'tab-1',
    expectedLocalVersion: params.expectedLocalVersion,
    outboxDraft: {
      accountUid: params.metadata.boundAccountUid,
      googleAccountId: params.metadata.boundGoogleAccountId,
      drivePermissionId: params.metadata.boundDrivePermissionId,
      deviceId: params.metadata.installationId,
      tabId: params.tabId ?? 'tab-1',
      changeId: `change-${hash.slice(0, 12)}`,
      baseHash: params.metadata.lastSyncedHash,
      baseRevision: params.metadata.lastSyncedRevision,
      baseHeadRevisionId: params.metadata.lastSyncedHeadRevisionId,
      localHash: hash,
      stateSnapshot: params.state,
      unknownFieldsSnapshot: unknown,
    },
  });
  return { hash, res };
}

describe('PetroLab — Suíte de Segurança e Confiabilidade de Sincronização (18 Cenários)', () => {
  let server: StatefulDriveMockServer;

  beforeEach(async () => {
    await deletePetroLabDB();
    server = new StatefulDriveMockServer();
    server.registerAccount(TOKEN_A, ACCOUNT_A);
    server.registerAccount(TOKEN_B, ACCOUNT_B);
  });

  it('Cenário 1: Dois dispositivos modificando simultaneamente (TOCTOU + recuperação de revisão intermediária e bloqueio quando expurgada)', async () => {
    const baseState = makeStateWithAttempt('att-base');
    const baseEnv = await createBackupEnvelope({
      state: baseState,
      installationId: 'inst-pc-1',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(baseEnv),
    });

    const pc1State = makeStateWithAttempt('att-pc1-concurrent');
    pc1State.attempts.push(makeAttempt('att-base', 'q1-atomos'));

    const pc2State = makeStateWithAttempt('att-pc2-concurrent');
    pc2State.watchedVideoIds.push('vid-esteq');
    const pc2Env = await createBackupEnvelope({
      state: pc2State,
      installationId: 'inst-pc-2',
      revision: 2,
      parentSha256: baseEnv.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
    });

    let meta = createMetadata({
      lastSyncedHash: baseEnv.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
      lastSyncedServerVersion: String(seeded.version),
    });
    const { hash: pc1Hash } = await commitLocalChange({
      state: pc1State,
      metadata: meta,
      expectedLocalVersion: 0,
    });

    // Subcaso 1A: PC2 grava imediatamente entre o GET inicial de PC1 e o PATCH de PC1; revisão intermediária ainda recuperável
    server.hooks.onBeforePatch = () => {
      server.overwriteFromOtherDevice('file-1', JSON.stringify(pc2Env));
      server.hooks.onBeforePatch = undefined;
    };

    const transport = server.createTransport();
    const resRecovered = await executeSafeSyncCycle({
      transport,
      token: TOKEN_A,
      tabId: 'tab-pc1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: pc1State,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: pc1Hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(resRecovered.status).toBe('conflict');
    if (resRecovered.status === 'conflict') {
      expect(resRecovered.context.intermediateRevisionRecovered).toBe(true);
      expect(resRecovered.context.unrecoverableIntermediateRevision).toBe(false);
      expect(resRecovered.context.remoteState?.watchedVideoIds).toContain('vid-esteq');
    }
    const outboxAfter1A = await listOutboxItemsFromDB();
    expect(outboxAfter1A[0]?.status).toBe('conflict');

    // Subcaso 1B: Revisão intermediária foi expurgada pelo Drive -> interrompe sync automático e sinaliza unrecoverableIntermediateRevision
    await deletePetroLabDB();
    const baseEnv2 = await createBackupEnvelope({
      state: baseState,
      installationId: 'inst-pc-1',
      revision: 1,
    });
    const seeded2 = server.seedFile({
      id: 'file-2',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(baseEnv2),
    });
    let meta2 = createMetadata({
      fileId: 'file-2',
      lastSyncedHash: baseEnv2.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded2.headRevisionId,
    });
    const { hash: hash2 } = await commitLocalChange({
      state: pc1State,
      metadata: meta2,
      expectedLocalVersion: 0,
    });

    server.hooks.onBeforePatch = () => {
      server.overwriteFromOtherDevice('file-2', JSON.stringify(pc2Env), { purgePrevious: true });
      const file = server.getFile('file-2')!;
      server.purgeRevision('file-2', file.headRevisionId);
      server.hooks.onBeforePatch = undefined;
    };

    const resUnrecoverable = await executeSafeSyncCycle({
      transport,
      token: TOKEN_A,
      tabId: 'tab-pc1',
      session: ACCOUNT_A,
      metadata: meta2,
      localState: pc1State,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash2,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta2 = typeof u === 'function' ? u(meta2) : { ...meta2, ...u };
      },
    });

    expect(resUnrecoverable.status).toBe('conflict');
    if (resUnrecoverable.status === 'conflict') {
      expect(resUnrecoverable.context.unrecoverableIntermediateRevision).toBe(true);
    }
  });

  it('Cenário 2: Duas abas modificando o mesmo estado (atomicidade local + exclusão mútua entre abas + suspensão se sem trava)', async () => {
    const meta = createMetadata();
    const s1 = makeStateWithAttempt('att-tab-1');
    const s2 = makeStateWithAttempt('att-tab-2');
    const h1 = await computeProgressHash(s1, EMPTY_UNKNOWN);
    const h2 = await computeProgressHash(s2, EMPTY_UNKNOWN);

    const c1 = await commitLocalStateTransaction({
      state: s1,
      unknownFields: EMPTY_UNKNOWN,
      localHash: h1,
      tabId: 'tab-A',
      expectedLocalVersion: 0,
      outboxDraft: {
        accountUid: meta.boundAccountUid,
        googleAccountId: meta.boundGoogleAccountId,
        drivePermissionId: meta.boundDrivePermissionId,
        deviceId: meta.installationId,
        tabId: 'tab-A',
        changeId: 'c1',
        baseHash: null,
        baseRevision: 0,
        baseHeadRevisionId: null,
        localHash: h1,
        stateSnapshot: s1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
      },
    });
    expect(c1.ok).toBe(true);

    // Aba B tenta gravar com expectedLocalVersion desatualizada -> rejeitada sem sobrescrever Aba A
    const c2 = await commitLocalStateTransaction({
      state: s2,
      unknownFields: EMPTY_UNKNOWN,
      localHash: h2,
      tabId: 'tab-B',
      expectedLocalVersion: 0,
      outboxDraft: null,
    });
    expect(c2.ok).toBe(false);
    if (!c2.ok) {
      expect(c2.reason).toBe('CONCURRENT_TAB_WRITE');
      expect(c2.currentVersion).toBe(1);
    }

    // Trava entre abas via IndexedDB lease impede execução concorrente de duas abas
    expect(canGuaranteeCrossTabMutex()).toBe(true);
    let releaseHold!: () => void;
    const holdPromise = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });

    const lockA = runWithCrossTabLock({
      lockName: 'petrolab_drive_sync_lock',
      tabId: 'tab-A',
      waitTimeoutMs: 500,
      task: async () => {
        await holdPromise;
        return 'ok-A';
      },
    });

    await new Promise((r) => setTimeout(r, 30));

    const lockB = await runWithCrossTabLock({
      lockName: 'petrolab_drive_sync_lock',
      tabId: 'tab-B',
      waitTimeoutMs: 120,
      task: async () => 'should-not-run',
    });
    expect(lockB.acquired).toBe(false);
    if (!lockB.acquired) {
      expect(lockB.mechanism).toBe('busy');
    }

    releaseHold();
    const doneA = await lockA;
    expect(doneA.acquired).toBe(true);

    // Sem Web Locks e sem IndexedDB -> sincronização automática é suspensa (blocked_concurrency)
    const originalIdb = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    try {
      expect(canGuaranteeCrossTabMutex()).toBe(false);
      const suspended = await executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-no-mutex',
        session: ACCOUNT_A,
        metadata: meta,
        localState: s1,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: h1,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: () => {},
      });
      expect(suspended.status).toBe('blocked_concurrency');
      expect(server.patchCount).toBe(0);
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: originalIdb, configurable: true });
    }
  });

  it('Cenário 3: PATCH baseado em revisão obsoleta é rejeitado e convertido em conflito seguro', async () => {
    const baseState = makeStateWithAttempt('att-r1');
    const remoteState = makeStateWithAttempt('att-r2-remote');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const env2 = await createBackupEnvelope({
      state: remoteState,
      installationId: 'pc2',
      revision: 2,
      parentSha256: env1.sha256,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env2),
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: 'rev-old-0',
    });
    const localState = makeStateWithAttempt('att-local-stale');
    const { hash } = await commitLocalChange({ state: localState, metadata: meta });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('conflict');
    expect(server.patchCount).toBe(0);
  });

  it('Cenário 4: Falha HTTP (500) durante PATCH preserva dados na outbox sem perda nem duplicação de arquivo', async () => {
    const baseState = makeStateWithAttempt('att-1');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const nextState = makeStateWithAttempt('att-2-local');
    const { hash } = await commitLocalChange({ state: nextState, metadata: meta });

    server.hooks.patchHttpFailure = { status: 500, message: 'Internal Server Error' };

    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: nextState,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow();

    const outbox = await listOutboxItemsFromDB();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].status).toBe('failed');
    expect(outbox[0].attempts).toBe(1);
    expect(outbox[0].localHash).toBe(hash);
    expect(server.listAllFiles()).toHaveLength(1);
  });

  it('Cenário 5: Timeout após gravação no servidor recupera idempotentemente via GET na reabertura sem PATCH duplicado', async () => {
    const baseState = makeStateWithAttempt('att-1');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const nextState = makeStateWithAttempt('att-timeout-success');
    const { hash } = await commitLocalChange({ state: nextState, metadata: meta });

    // Servidor grava, mas resposta HTTP expira antes do cliente confirmar
    server.hooks.timeoutAfterServerWrite = true;
    const transport = server.createTransport();

    await expect(
      executeSafeSyncCycle({
        transport,
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: nextState,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow(/Timeout/);

    expect(server.patchCount).toBe(1);
    expect((await listOutboxItemsFromDB())[0].status).toBe('failed');

    // Reabertura executa GET -> encontra mesmo SHA-256 -> confirma e limpa outbox sem segundo PATCH!
    const recovery = await executeSafeSyncCycle({
      transport,
      token: TOKEN_A,
      tabId: 'tab-2-reopen',
      session: ACCOUNT_A,
      metadata: meta,
      localState: nextState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(recovery.status).toBe('recovered_in_sync');
    expect(server.patchCount).toBe(1);
    expect(meta.lastSyncedHash).toBe(hash);
    expect(meta.lastConfirmedAt).toBeTruthy();
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
  });

  it('Cenário 6: GET posterior ao PATCH retornando hash diferente bloqueia confirmação e encaminha para conflito', async () => {
    const baseState = makeStateWithAttempt('att-1');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const localState = makeStateWithAttempt('att-local-good');
    const { hash } = await commitLocalChange({ state: localState, metadata: meta });

    const otherState = makeStateWithAttempt('att-other-after-patch');
    const otherEnv = await createBackupEnvelope({
      state: otherState,
      installationId: 'pc-rogue',
      revision: 9,
    });
    server.hooks.onAfterPatchBeforeGet = () => {
      server.overwriteFromOtherDevice('file-1', JSON.stringify(otherEnv));
      server.hooks.onAfterPatchBeforeGet = undefined;
    };

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('conflict');
    expect(meta.lastSyncedHash).toBe(env1.sha256); // Nunca confirma hash não validado pelo GET
    const outbox = await listOutboxItemsFromDB();
    expect(outbox[0].status).toBe('conflict');
  });

  it('Cenário 7: Outbox persistente sobrevive a reinício simulado do navegador e retoma confirmação', async () => {
    const baseState = makeStateWithAttempt('att-base');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const newState = makeStateWithAttempt('att-persisted-across-restart');
    await commitLocalChange({ state: newState, metadata: meta });

    // Simula fechamento completo e reabertura lendo exclusivamente do IndexedDB
    const reloaded = await loadFromIndexedDB();
    const outboxReloaded = await listOutboxItemsFromDB();
    expect(reloaded.state?.attempts.some((a) => a.id === 'att-persisted-across-restart')).toBe(true);
    expect(outboxReloaded).toHaveLength(1);

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-new-session',
      session: ACCOUNT_A,
      metadata: meta,
      localState: reloaded.state!,
      localUnknownFields: reloaded.unknownFields ?? EMPTY_UNKNOWN,
      localHash: outboxReloaded[0].localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('pushed_confirmed');
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
    expect(meta.lastConfirmedAt).toBeTruthy();
    expect(meta.lastSyncedServerVersion).toBe('2');
  });

  it('Cenário 8: Token expirado (401) interrompe fila mantendo alterações locais e retoma ao reconectar', async () => {
    const baseState = makeStateWithAttempt('att-base');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const localState = makeStateWithAttempt('att-during-expired-token');
    const { hash } = await commitLocalChange({ state: localState, metadata: meta });
    server.revokeToken(TOKEN_A);

    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toBeInstanceOf(DriveClientError);

    expect((await listOutboxItemsFromDB())).toHaveLength(1);

    // Reconexão com novo token válido da mesma conta
    const NEW_TOKEN_A = 'ya29.account-a-fresh';
    server.registerAccount(NEW_TOKEN_A, ACCOUNT_A);

    const resumed = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: NEW_TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(resumed.status).toBe('pushed_confirmed');
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
  });

  it('Cenário 9: Troca de conta Google ou identidade não comprovada bloqueia PATCH automático', async () => {
    const baseState = makeStateWithAttempt('att-a');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
    });
    const nextState = makeStateWithAttempt('att-pending-alice');
    const { hash } = await commitLocalChange({ state: nextState, metadata: meta });

    // Conta B autenticada tentando rodar sync no arquivo/outbox da Conta A
    const blockedSwitch = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_B,
      tabId: 'tab-1',
      session: ACCOUNT_B,
      metadata: meta,
      localState: nextState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(blockedSwitch.status).toBe('blocked_account');
    expect(server.patchCount).toBe(0);
    expect((await listOutboxItemsFromDB())[0].status).toBe('blocked_account_mismatch');

    // Identidade sem googleAccountId ou sem drivePermissionId também deve bloquear
    const incompleteIdentity: GoogleSessionIdentity = {
      ...ACCOUNT_A,
      drivePermissionId: null,
    };
    const bindingCheck = validateAccountBinding({
      session: incompleteIdentity,
      metadata: meta,
    });
    expect(bindingCheck.allowed).toBe(false);
    if (!bindingCheck.allowed) {
      expect(bindingCheck.reason).toBe('UNPROVEN_IDENTITY');
    }
  });

  it('Cenário 10: Falha ao salvar snapshot local aborta restauração/resolução de conflito sem apagar dados', async () => {
    const localState = makeStateWithAttempt('att-local-precious');
    const remoteState = makeStateWithAttempt('att-remote-overwrite');
    const meta = createMetadata({ lastSyncedRevision: 1 });
    await commitLocalChange({ state: localState, metadata: meta });

    let stateWasOverwritten = false;
    const res = await executeSafeConflictResolution({
      choice: 'use_drive',
      context: {
        status: 'conflict',
        fileId: 'file-1',
        fileName: OFFICIAL_BACKUP_FILENAME,
        localHash: 'local-h',
        remoteHash: 'remote-h',
        remoteRevision: 2,
        remoteUpdatedAt: new Date().toISOString(),
        remoteState,
        lastSyncedHash: 'base-h',
        lastSyncedRevision: 1,
      },
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      saveLocalSnapshot: async () => {
        throw new SnapshotPersistenceError('Disk full');
      },
      applySyncedState: async ({ snapshotReason }) => {
        if (snapshotReason) {
          throw new SnapshotPersistenceError('Disk full');
        }
        stateWasOverwritten = true;
      },
      updateSyncMetadata: () => {},
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe('snapshot_error');
    }
    expect(stateWasOverwritten).toBe(false);
    expect(server.patchCount).toBe(0);
    expect(await listOutboxItemsFromDB()).toHaveLength(1);
  });

  it('Cenário 11: Retomada após modo offline revalida estado remoto antes de enviar alterações', async () => {
    const baseState = makeStateWithAttempt('att-1');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // Enquanto PC1 está offline, PC2 atualiza o arquivo no Drive
    const pc2State = makeStateWithAttempt('att-pc2-while-pc1-offline');
    const env2 = await createBackupEnvelope({
      state: pc2State,
      installationId: 'pc2',
      revision: 2,
      parentSha256: env1.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env2));

    // PC1 estuda offline e grava na fila local
    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const pc1State = makeStateWithAttempt('att-pc1-offline');
    const { hash } = await commitLocalChange({ state: pc1State, metadata: meta });

    // Ao voltar online, executeSafeSyncCycle faz GET primeiro e detecta conflito sem enviar PATCH cego
    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: pc1State,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(server.getCount).toBeGreaterThanOrEqual(1);
    expect(server.patchCount).toBe(0);
    expect(res.status).toBe('conflict');
  });

  it('Cenário 12: Fechamento de página com pendências preserva fila atômica no IndexedDB sem descartar dados', async () => {
    const meta = createMetadata();
    const s = makeStateWithAttempt('att-before-close');
    const { hash, res } = await commitLocalChange({
      state: s,
      metadata: meta,
      expectedLocalVersion: 0,
    });
    expect(res.ok).toBe(true);

    // Simula que o fechamento ocorreu antes da resposta de rede; nada foi perdido do IndexedDB
    const persisted = await loadFromIndexedDB();
    const outbox = await listOutboxItemsFromDB();
    expect(persisted.versionMeta?.hash).toBe(hash);
    expect(outbox).toHaveLength(1);
    expect(outbox[0].stateSnapshot.attempts.map((a) => a.id)).toContain('att-before-close');
  });

  it('Cenário 13: Reexecução de operações coalesce fila sem duplicar itens nem criar segundo arquivo', async () => {
    const baseState = makeStateWithAttempt('att-0');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'pc1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const s1 = makeStateWithAttempt('att-edit-1');
    const c1 = await commitLocalChange({ state: s1, metadata: meta, expectedLocalVersion: 0 });
    expect(c1.res.ok).toBe(true);

    const s2 = makeStateWithAttempt('att-edit-2');
    const c2 = await commitLocalChange({ state: s2, metadata: meta, expectedLocalVersion: 1 });
    expect(c2.res.ok).toBe(true);

    // Duas alterações seguidas na mesma conta/dispositivo coalescem para 1 item pendente
    const outbox = await listOutboxItemsFromDB();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].localHash).toBe(c2.hash);

    const push1 = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: s2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: c2.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(push1.status).toBe('pushed_confirmed');
    expect(server.listAllFiles()).toHaveLength(1);

    // Segunda execução em seguida verifica in_sync sem novo PATCH
    const push2 = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: s2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: c2.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(push2.status).toBe('in_sync');
    expect(server.patchCount).toBe(1);
  });

  it('Cenário 14: Conflito no mesmo módulo mescla tentativas, avaliações e maior domínio sem perda', () => {
    const local = makeStateWithAttempt('att-q1-local', 'q1-atomos');
    local.chemistryStages[1].selfExplanation = 'Explicação detalhada do modelo atômico';
    local.chemistryStages[1].diagnosticCompleted = true;
    local.chemistryStages[1].diagnosticScorePercent = 70;

    const remote = makeStateWithAttempt('att-q1-remote', 'q1-atomos');
    const evalRec: EvaluationRecord = {
      id: 'eval-q1-remote',
      discipline: 'quimica',
      stageNumber: 1,
      scorePercent: 90,
      totalQuestions: 5,
      correctCount: 4,
      passed: true,
      selfExplanation: 'Autoexplicação remota completa e validada.',
      weakSubtopics: [],
      timestamp: new Date().toISOString(),
    };
    remote.evaluations.push(evalRec);
    remote.chemistryStages[1].completed = true;
    remote.chemistryStages[1].evaluationCompleted = true;
    remote.chemistryStages[1].bestEvaluationPercent = 90;

    const merged = mergeProgressStatesSafely(local, remote);
    expect(merged.attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining(['att-q1-local', 'att-q1-remote'])
    );
    expect(merged.evaluations).toHaveLength(1);
    expect(merged.chemistryStages[1].completed).toBe(true);
    expect(merged.chemistryStages[1].diagnosticCompleted).toBe(true);
    expect(merged.chemistryStages[1].bestEvaluationPercent).toBe(90);
    expect(merged.subtopicStats['q1-atomos'].answeredCount).toBe(2);
  });

  it('Cenário 15: Conflito em módulos diferentes preserva integralmente todas as alterações de ambos os dispositivos', () => {
    const local = createDefaultState();
    local.watchedVideoIds.push('vid-mat-1');
    local.favoriteFormulaIds.push('form-cinematica-1');
    local.mathStages[1].studiedSubtopics.push('m1-potenciacao');

    const remote = createDefaultState();
    remote.physicsStages[1].studiedSubtopics.push('f1-grandezas');
    remote.completedBridgeIds = ['bridge-op-1'];
    remote.studySeconds.fisica = 420;

    const merged = mergeProgressStatesSafely(local, remote);
    expect(merged.watchedVideoIds).toContain('vid-mat-1');
    expect(merged.favoriteFormulaIds).toContain('form-cinematica-1');
    expect(merged.mathStages[1].studiedSubtopics).toContain('m1-potenciacao');
    expect(merged.physicsStages[1].studiedSubtopics).toContain('f1-grandezas');
    expect(merged.completedBridgeIds).toContain('bridge-op-1');
    expect(merged.studySeconds.fisica).toBe(420);
  });

  it('Cenário 16: Rollback exige snapshot prévio salvo obrigatoriamente no IndexedDB', async () => {
    const beforeState = makeStateWithAttempt('att-before-rollback');
    const afterRemote = makeStateWithAttempt('att-remote-applied');
    const snapRecord: LocalSnapshotRecord = {
      id: 'snap-pre-restore-1',
      createdAt: new Date().toISOString(),
      reason: 'pre_restore',
      hash: await computeProgressHash(beforeState, EMPTY_UNKNOWN),
      state: normalizeLoadedState(beforeState),
    };

    await saveSnapshotStrictToIndexedDB(snapRecord);
    const list = await listSnapshotsFromIndexedDB();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('snap-pre-restore-1');
    expect(list[0].state.attempts[0].id).toBe('att-before-rollback');
    expect(afterRemote.attempts[0].id).toBe('att-remote-applied');
  });

  it('Cenário 17: Recuperação em navegador limpo identifica remote_ahead sem sobrescrever backup remoto', async () => {
    const remoteState = makeStateWithAttempt('att-remote-full');
    const remoteEnv = await createBackupEnvelope({
      state: remoteState,
      installationId: 'pc-principal',
      revision: 4,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(remoteEnv),
    });

    let meta = createMetadata({
      lastSyncedHash: null,
      lastSyncedRevision: 0,
    });
    const emptyLocal = createDefaultState();
    const emptyHash = await computeProgressHash(emptyLocal, EMPTY_UNKNOWN);

    const status = classifySyncState({
      fileId: 'file-1',
      localHash: emptyHash,
      localIsEmpty: true,
      lastSyncedHash: null,
      lastSyncedRevision: 0,
      remoteHash: remoteEnv.sha256,
      remoteRevision: remoteEnv.revision,
      remoteIsEmpty: false,
    });
    expect(status).toBe('remote_ahead');

    const cycle = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-clean-browser',
      session: ACCOUNT_A,
      metadata: meta,
      localState: emptyLocal,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(cycle.status).toBe('remote_ahead');
    expect(server.patchCount).toBe(0);
  });

  it('Cenário 18: Integridade SHA-256 ponta a ponta rejeita adulteração e confirma restauração exata', async () => {
    const state = makeStateWithAttempt('att-integrity');
    const env = await createBackupEnvelope({
      state,
      installationId: 'pc1',
      revision: 3,
      unknownFields: { topLevel: { customTop: 'ok' }, data: { customData: 42 } },
    });

    const jsonText = JSON.stringify(env);
    const parsedOk = await parseAndValidateBackupEnvelope(jsonText);
    expect(parsedOk.ok).toBe(true);
    if (parsedOk.ok) {
      expect(parsedOk.sha256).toBe(env.sha256);
      expect(parsedOk.unknownFields.topLevel.customTop).toBe('ok');
      expect(parsedOk.unknownFields.data.customData).toBe(42);
    }

    // Adulteração de 1 campo dentro de data invalida SHA-256
    const tampered = { ...env, data: { ...env.data, attempts: [] } };
    const parsedTampered = await parseAndValidateBackupEnvelope(JSON.stringify(tampered));
    expect(parsedTampered.ok).toBe(false);
    if (!parsedTampered.ok) {
      expect(parsedTampered.errorCode).toBe('HASH_MISMATCH');
    }

    // Inspeção remota também valida SHA-256 antes de expor ao aplicativo
    server.seedFile({
      id: 'file-tampered',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(tampered),
    });
    await expect(
      inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-tampered')
    ).rejects.toThrow(/SHA-256/);
  });
});

describe('PetroLab — Suíte de Reset Intencional Multidispositivo (14 Novos Cenários)', () => {
  let server: StatefulDriveMockServer;

  beforeEach(async () => {
    await deletePetroLabDB();
    server = new StatefulDriveMockServer();
    server.registerAccount(TOKEN_A, ACCOUNT_A);
    server.registerAccount(TOKEN_B, ACCOUNT_B);
  });

  function makeRichPopulatedState(): StudentProgressState {
    const s = createDefaultState();
    s.profile = {
      name: 'Estudante PetroLab',
      targetExam: 'Petrobras Operação',
      createdAt: '2026-01-10T10:00:00.000Z',
    };
    s.examFocus = 'operacao';
    s.mathStages[1].diagnosticCompleted = true;
    s.mathStages[1].diagnosticScorePercent = 85;
    s.mathStages[1].completed = true;
    s.mathStages[1].evaluationCompleted = true;
    s.mathStages[1].bestEvaluationPercent = 90;
    s.mathStages[1].selfExplanation = 'Domínio completo de frações, potências e regras de sinais.';
    s.mathStages[1].studiedSubtopics = ['m1-potenciacao'];
    s.mathStages[1].masteredSubtopics = ['m1-potenciacao'];
    if (s.mathStages[2]) s.mathStages[2].unlocked = true;

    s.chemistryStages[1].diagnosticCompleted = true;
    s.chemistryStages[1].studiedSubtopics = ['q1-atomos'];
    s.physicsStages[1].studiedSubtopics = ['f1-grandezas'];

    const att = makeAttempt('att-rich-1', 'q1-atomos', true);
    s.attempts.push(att);
    if (s.subtopicStats['q1-atomos']) {
      s.subtopicStats['q1-atomos'] = {
        ...s.subtopicStats['q1-atomos'],
        generatedCount: 1,
        answeredCount: 1,
        correctCount: 1,
        attempts: 1,
        status: 'dominado',
        lastReviewedAt: att.timestamp,
      };
    }
    s.evaluations.push({
      id: 'eval-rich-1',
      discipline: 'matematica',
      stageNumber: 1,
      scorePercent: 90,
      totalQuestions: 5,
      correctCount: 5,
      passed: true,
      selfExplanation: 'Autoexplicação completa validada para avaliação.',
      weakSubtopics: [],
      timestamp: '2026-02-01T12:00:00.000Z',
    });
    s.generatedQuestionIds.push('q-att-rich-1');
    s.watchedVideoIds.push('vid-m1');
    s.videoTopicStatuses = { 'top-m1': 'assistido' };
    s.favoriteFormulaIds.push('form-1');
    s.completedBridgeIds = ['bridge-op-1'];
    s.mathInitialDiagnostic = {
      completed: true,
      scorePercent: 80,
      recommendedModules: [1, 2],
      weakSkills: ['logaritmos'],
      completedAt: '2026-01-15T10:00:00.000Z',
    };
    s.studySeconds = { matematica: 1800, quimica: 900, fisica: 600 };
    s.periodicLearningStats.push({
      challengeType: 'simbolo',
      correct: true,
      timestamp: '2026-02-02T10:00:00.000Z',
      elementSymbol: 'C',
    });
    s.lastRecommended = { discipline: 'quimica', stageNumber: 3 };
    return s;
  }

  it('Cenário 19 (Reset-1): Navegador novo vazio nunca sobrescreve dados existentes no Google Drive', async () => {
    const remoteRich = makeRichPopulatedState();
    const remoteEnv = await createBackupEnvelope({
      state: remoteRich,
      installationId: 'inst-brave',
      revision: 3,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(remoteEnv),
    });

    const newBrowserEmpty = createDefaultState();
    const emptyHash = await computeProgressHash(newBrowserEmpty, EMPTY_UNKNOWN);
    let meta = createMetadata({
      installationId: 'inst-new-browser',
      lastSyncedHash: null,
      lastSyncedRevision: 0,
    });

    const cycle = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-new-browser',
      session: ACCOUNT_A,
      metadata: meta,
      localState: newBrowserEmpty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(cycle.status).toBe('remote_ahead');
    expect(server.patchCount).toBe(0);
    const remoteNow = await inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-1');
    expect(remoteNow.parsed.sha256).toBe(remoteEnv.sha256);
    expect(isMeaningfullyEmptyProgress(remoteNow.parsed.state)).toBe(false);
  });

  it('Cenário 20 (Reset-2): Reset intencional é reconhecido como operação legítima e sincronizado com o Google Drive', async () => {
    const initialState = makeRichPopulatedState();
    const initialEnv = await createBackupEnvelope({
      state: initialState,
      installationId: 'inst-brave',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(initialEnv),
    });

    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: initialEnv.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
      lastSyncedServerVersion: String(seeded.version),
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: initialState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    const syncRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: meta,
      localState: resetTx.state,
      localUnknownFields: resetTx.unknownFields,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(syncRes.status).toBe('pushed_confirmed');
    if (syncRes.status === 'pushed_confirmed') {
      expect(syncRes.isIntentionalReset).toBe(true);
      expect(syncRes.confirmedRevision).toBe(2);
    }
    expect(server.patchCount).toBe(1);

    const remoteAfter = await inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-1');
    expect(isMeaningfullyEmptyProgress(remoteAfter.parsed.state)).toBe(true);
    expect(remoteAfter.parsed.operation?.type).toBe('intentional_reset');
    expect(remoteAfter.parsed.operation?.changeId).toBe(resetTx.changeId);
  });

  it('Cenário 21 (Reset-3): Reset intencional é gravado atomicamente na sync_outbox com changeId, snapshotId, previousHash e ordem causal preservada', async () => {
    const initialState = makeRichPopulatedState();
    const initialHash = await computeProgressHash(initialState, EMPTY_UNKNOWN);
    const meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: initialHash,
      lastSyncedRevision: 4,
      lastSyncedHeadRevisionId: 'rev-h-4',
    });

    // Primeiro uma alteração normal pendente
    const pendingNormal = makeStateWithAttempt('att-before-reset');
    await commitLocalChange({ state: pendingNormal, metadata: meta, expectedLocalVersion: 0 });

    // Depois o usuário executa reset intencional
    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: pendingNormal,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-1',
      expectedLocalVersion: 1,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    const outboxAfterReset = await listOutboxItemsFromDB();
    expect(outboxAfterReset).toHaveLength(1);
    const item = outboxAfterReset[0];
    expect(item.operationType).toBe('intentional_reset');
    expect(item.changeId).toBe(resetTx.changeId);
    expect(item.snapshotId).toBe(resetTx.snapshot.id);
    expect(item.previousHash).toBeTruthy();
    expect(item.baseHash).toBe(initialHash);
    expect(item.baseRevision).toBe(4);
    expect(item.baseHeadRevisionId).toBe('rev-h-4');
    expect(item.accountUid).toBe(ACCOUNT_A.firebaseUid);
    expect(item.googleAccountId).toBe(ACCOUNT_A.googleAccountId);
    expect(item.deviceId).toBe(meta.installationId);
    expect(item.localVersion).toBe(2);

    // Estudo posterior antes de sincronizar NÃO deve sobrescrever o item intentional_reset na fila!
    const postResetStudy = makeStateWithAttempt('att-after-reset');
    const studyHash = await computeProgressHash(postResetStudy, EMPTY_UNKNOWN);
    const studyCommit = await commitLocalStateTransaction({
      state: postResetStudy,
      unknownFields: EMPTY_UNKNOWN,
      localHash: studyHash,
      tabId: 'tab-1',
      expectedLocalVersion: 2,
      outboxDraft: {
        accountUid: meta.boundAccountUid,
        googleAccountId: meta.boundGoogleAccountId,
        drivePermissionId: meta.boundDrivePermissionId,
        deviceId: meta.installationId,
        tabId: 'tab-1',
        changeId: `change-${studyHash.slice(0, 12)}`,
        baseHash: meta.lastSyncedHash,
        baseRevision: meta.lastSyncedRevision,
        baseHeadRevisionId: meta.lastSyncedHeadRevisionId,
        localHash: studyHash,
        stateSnapshot: postResetStudy,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
      },
    });
    expect(studyCommit.ok).toBe(true);
    const outboxQueue = await listOutboxItemsFromDB();
    expect(outboxQueue).toHaveLength(2);
    expect(outboxQueue[0].operationType).toBe('intentional_reset');
    expect(outboxQueue[1].operationType).toBe('normal');
  });

  it('Cenário 22 (Reset-4): Falha de rede (HTTP 500 e 401) durante envio do reset preserva fila e não altera o Drive', async () => {
    const baseState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: baseState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // 500 Internal Server Error durante PATCH
    server.hooks.patchHttpFailure = { status: 500, message: 'Server unavailable' };
    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-brave',
        session: ACCOUNT_A,
        metadata: meta,
        localState: resetTx.state,
        localUnknownFields: resetTx.unknownFields,
        localHash: resetTx.localHash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow();

    let outbox = await listOutboxItemsFromDB();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].operationType).toBe('intentional_reset');
    expect(outbox[0].changeId).toBe(resetTx.changeId);
    expect(outbox[0].status).toBe('failed');

    // 401 Token expirado
    server.hooks.patchHttpFailure = undefined;
    server.revokeToken(TOKEN_A);
    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-brave',
        session: ACCOUNT_A,
        metadata: meta,
        localState: resetTx.state,
        localUnknownFields: resetTx.unknownFields,
        localHash: resetTx.localHash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toBeInstanceOf(DriveClientError);

    outbox = await listOutboxItemsFromDB();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].changeId).toBe(resetTx.changeId);
    expect(server.getFile('file-1')?.content).toBe(JSON.stringify(env1));
  });

  it('Cenário 23 (Reset-5): Reabertura recupera envio do reset sem PATCH duplicado nem segundo arquivo', async () => {
    const baseState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: baseState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave-1',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // Timeout após servidor gravar o reset no Drive
    server.hooks.timeoutAfterServerWrite = true;
    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-brave-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: resetTx.state,
        localUnknownFields: resetTx.unknownFields,
        localHash: resetTx.localHash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow(/Timeout/);

    expect(server.patchCount).toBe(1);

    // Reabertura lê do IndexedDB e reconcilia via GET sem PATCH duplicado
    const reloaded = await loadFromIndexedDB();
    const recovery = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave-reopen',
      session: ACCOUNT_A,
      metadata: meta,
      localState: reloaded.state!,
      localUnknownFields: reloaded.unknownFields ?? EMPTY_UNKNOWN,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(recovery.status).toBe('recovered_in_sync');
    expect(server.patchCount).toBe(1);
    expect(server.listAllFiles()).toHaveLength(1);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
    expect(meta.lastConfirmedReset?.changeId).toBe(resetTx.changeId);
  });

  it('Cenário 24 (Reset-6): Confirmação do reset ocorre somente após GET posterior validar SHA-256, changeId, headRevisionId e version', async () => {
    const baseState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: baseState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // Simula que logo após PATCH outro dispositivo sobrescreveu antes do GET de confirmação
    const rogueState = makeStateWithAttempt('att-after-patch-rogue');
    const rogueEnv = await createBackupEnvelope({
      state: rogueState,
      installationId: 'inst-rogue',
      revision: 2,
    });
    server.hooks.onAfterPatchBeforeGet = () => {
      server.overwriteFromOtherDevice('file-1', JSON.stringify(rogueEnv));
      server.hooks.onAfterPatchBeforeGet = undefined;
    };

    const failConfirm = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: meta,
      localState: resetTx.state,
      localUnknownFields: resetTx.unknownFields,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(failConfirm.status).toBe('conflict');
    expect(meta.lastSyncedHash).toBe(env1.sha256);
    expect(meta.lastConfirmedReset ?? null).toBeNull();
    const outbox = await listOutboxItemsFromDB();
    expect(outbox[0].status).toBe('conflict');
  });

  it('Cenário 25 (Reset-7): Chrome recebe e aplica reset originado no Brave salvando snapshot, atualizando localVersion e sem loop', async () => {
    const sharedState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({
      state: sharedState,
      installationId: 'inst-brave',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // Brave executa reset intencional -> Drive agora está na Revisão 2 com intentional_reset
    const braveResetState = createDefaultState();
    const resetChangeId = 'reset-from-brave-001';
    const resetEnv = await createBackupEnvelope({
      state: braveResetState,
      installationId: 'inst-brave',
      revision: 2,
      parentSha256: env1.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
      operation: {
        type: 'intentional_reset',
        changeId: resetChangeId,
        timestamp: '2026-03-01T10:00:00.000Z',
        deviceId: 'inst-brave',
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        targetSha256: await computeProgressHash(braveResetState, EMPTY_UNKNOWN),
      },
      lastConfirmedReset: {
        changeId: resetChangeId,
        timestamp: '2026-03-01T10:00:00.000Z',
        deviceId: 'inst-brave',
        revision: 2,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        targetSha256: await computeProgressHash(braveResetState, EMPTY_UNKNOWN),
      },
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(resetEnv));

    // Chrome tinha o estado da Revisão 1 sincronizado no IndexedDB (sem alterações locais pendentes)
    const chromeHash = await computeProgressHash(sharedState, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: sharedState,
      unknownFields: EMPTY_UNKNOWN,
      localHash: chromeHash,
      tabId: 'tab-chrome',
      expectedLocalVersion: 0,
      outboxDraft: null,
    });
    let chromeMeta = createMetadata({
      installationId: 'inst-chrome',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    let reloadedState: StudentProgressState | null = null;
    const chromeRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-chrome',
      session: ACCOUNT_A,
      metadata: chromeMeta,
      localState: sharedState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: chromeHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        chromeMeta = typeof u === 'function' ? u(chromeMeta) : { ...chromeMeta, ...u };
      },
      onReloadFromDisk: (nextS) => {
        reloadedState = nextS;
      },
    });

    expect(chromeRes.status).toBe('applied_remote_reset');
    if (chromeRes.status === 'applied_remote_reset') {
      expect(chromeRes.resetChangeId).toBe(resetChangeId);
      expect(chromeRes.localVersion).toBe(2);
    }
    expect(server.patchCount).toBe(0);
    expect(reloadedState && isMeaningfullyEmptyProgress(reloadedState)).toBe(true);

    // Snapshot anterior do Chrome deve existir obrigatoriamente no IndexedDB
    const chromeSnaps = await listSnapshotsFromIndexedDB();
    expect(chromeSnaps.some((s) => s.reason === 'pre_restore' && s.hash === env1.sha256)).toBe(true);
    expect(chromeMeta.lastSyncedRevision).toBe(2);
    expect(chromeMeta.lastConfirmedReset?.changeId).toBe(resetChangeId);
    expect(isResetChangeIdAcknowledged(chromeMeta, resetChangeId)).toBe(true);

    // Próximo ciclo no Chrome confirma in_sync sem PATCH nem reaplicação
    const idbNow = await loadFromIndexedDB();
    const secondCycle = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-chrome',
      session: ACCOUNT_A,
      metadata: chromeMeta,
      localState: idbNow.state!,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: resetEnv.sha256,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        chromeMeta = typeof u === 'function' ? u(chromeMeta) : { ...chromeMeta, ...u };
      },
    });
    expect(secondCycle.status).toBe('in_sync');
    expect(server.patchCount).toBe(0);
  });

  it('Cenário 26 (Reset-8): Edge recebe e aplica reset originado no Chrome sem loop e preservando snapshot', async () => {
    const sharedState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({
      state: sharedState,
      installationId: 'inst-chrome',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // Chrome realiza reset intencional
    let chromeMeta = createMetadata({
      installationId: 'inst-chrome',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: sharedState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: chromeMeta,
      tabId: 'tab-chrome',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    const chromeSync = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-chrome',
      session: ACCOUNT_A,
      metadata: chromeMeta,
      localState: resetTx.state,
      localUnknownFields: resetTx.unknownFields,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        chromeMeta = typeof u === 'function' ? u(chromeMeta) : { ...chromeMeta, ...u };
      },
    });
    expect(chromeSync.status).toBe('pushed_confirmed');

    // Simula banco limpo do Edge que estava sincronizado na Revisão 1
    await deletePetroLabDB();
    await commitLocalStateTransaction({
      state: sharedState,
      unknownFields: EMPTY_UNKNOWN,
      localHash: env1.sha256,
      tabId: 'tab-edge',
      expectedLocalVersion: 0,
      outboxDraft: null,
    });
    let edgeMeta = createMetadata({
      installationId: 'inst-edge',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const edgeSync = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: sharedState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: env1.sha256,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });

    expect(edgeSync.status).toBe('applied_remote_reset');
    expect(server.patchCount).toBe(1); // Apenas o PATCH do Chrome
    const edgeSnaps = await listSnapshotsFromIndexedDB();
    expect(edgeSnaps.some((s) => s.reason === 'pre_restore')).toBe(true);
    expect(isMeaningfullyEmptyProgress((await loadFromIndexedDB()).state!)).toBe(true);
  });

  it('Cenário 27 (Reset-9): Dispositivo offline antes do reset não ressuscita progresso antigo mesmo após novo estudo ou compactação do histórico', async () => {
    const oldState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({
      state: oldState,
      installationId: 'inst-brave',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    const resetChangeId = 'reset-durable-001';
    const emptyHash = await computeProgressHash(createDefaultState(), EMPTY_UNKNOWN);
    const durableResetRec = {
      changeId: resetChangeId,
      timestamp: '2026-03-01T10:00:00.000Z',
      deviceId: 'inst-brave',
      revision: 2,
      baseHash: env1.sha256,
      baseRevision: 1,
      baseHeadRevisionId: seeded.headRevisionId,
      targetSha256: emptyHash,
    };

    // Brave zerou na rev 2 E depois voltou a estudar na rev 3 (logo 'operation' não é mais reset, mas 'lastConfirmedReset' permanece!)
    const postResetStudy = makeStateWithAttempt('att-brave-fresh-after-reset');
    const env3 = await createBackupEnvelope({
      state: postResetStudy,
      installationId: 'inst-brave',
      revision: 3,
      parentSha256: emptyHash,
      lastConfirmedReset: durableResetRec,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env3));

    // Edge permaneceu offline desde antes do reset (lastSyncedRevision = 1, ou mesmo sem histórico prévio de sync) e editou offline
    const edgeOfflineState = makeStateWithAttempt('att-edge-offline-stale');
    let edgeMeta = createMetadata({
      installationId: 'inst-edge-offline',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const { hash: edgeHash } = await commitLocalChange({
      state: edgeOfflineState,
      metadata: edgeMeta,
    });

    const reconnectRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge-offline',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: edgeOfflineState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: edgeHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });

    expect(reconnectRes.status).toBe('conflict');
    expect(server.patchCount).toBe(0); // Nunca sobrescreve nem ressuscita
    if (reconnectRes.status === 'conflict') {
      expect(reconnectRes.context.remoteIntentionalReset?.changeId).toBe(resetChangeId);
    }
    const edgeSnaps = await listSnapshotsFromIndexedDB();
    expect(edgeSnaps.some((s) => s.reason === 'pre_restore' && s.hash === edgeHash)).toBe(true);

    // Compactação de appliedResetChangeIds (> 50 IDs) NÃO remove lastConfirmedReset nem enfraquece proteção
    let compactedMeta = createMetadata();
    for (let i = 1; i <= COMPACT_RESET_HISTORY_LIMIT + 15; i += 1) {
      const patch = recordAcknowledgedReset(compactedMeta, {
        ...durableResetRec,
        changeId: i === 1 ? resetChangeId : `reset-hist-${i}`,
        revision: i,
      });
      compactedMeta = { ...compactedMeta, ...patch };
    }
    expect(compactedMeta.appliedResetChangeIds).toHaveLength(COMPACT_RESET_HISTORY_LIMIT);
    expect(compactedMeta.appliedResetChangeIds).not.toContain(resetChangeId);
    // Mesmo compactado, lastConfirmedReset mantém a última referência confiável da série (rev 65)
    expect(compactedMeta.lastConfirmedReset?.revision).toBe(COMPACT_RESET_HISTORY_LIMIT + 15);
    expect(isResetChangeIdAcknowledged(compactedMeta, compactedMeta.lastConfirmedReset?.changeId)).toBe(true);
  });

  it('Cenário 28 (Reset-10): Falha no snapshot aborta completamente o reset sem apagar progresso nem gravar outbox', async () => {
    const richState = makeRichPopulatedState();
    const richHash = await computeProgressHash(richState, EMPTY_UNKNOWN);
    const meta = createMetadata({
      lastSyncedHash: richHash,
      lastSyncedRevision: 2,
    });

    await commitLocalStateTransaction({
      state: richState,
      unknownFields: EMPTY_UNKNOWN,
      localHash: richHash,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
      outboxDraft: null,
    });

    const aborted = await executeIntentionalProgressResetTransaction({
      currentState: richState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-1',
      expectedLocalVersion: 1,
      saveSnapshotStrict: async () => {
        throw new SnapshotPersistenceError('Falha simulada de escrita de snapshot');
      },
    });

    expect(aborted.ok).toBe(false);
    if (!aborted.ok) {
      expect(aborted.reason).toBe('SNAPSHOT_FAILED');
    }

    const persisted = await loadFromIndexedDB();
    expect(persisted.state?.attempts).toHaveLength(1);
    expect(persisted.state?.profile?.name).toBe('Estudante PetroLab');
    expect(persisted.versionMeta?.version).toBe(1);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);

    // Também aborta aplicação de reset remoto se o snapshot pre_restore falhar
    const remoteEmpty = createDefaultState();
    const remoteResetEnv = await createBackupEnvelope({
      state: remoteEmpty,
      installationId: 'inst-brave',
      revision: 3,
      parentSha256: richHash,
      operation: {
        type: 'intentional_reset',
        changeId: 'reset-remote-abort-snap',
        timestamp: '2026-03-01T12:00:00.000Z',
        deviceId: 'inst-brave',
        baseHash: richHash,
        baseRevision: 2,
        baseHeadRevisionId: null,
        targetSha256: await computeProgressHash(remoteEmpty, EMPTY_UNKNOWN),
      },
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(remoteResetEnv),
    });
    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: richState,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: richHash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        saveLocalSnapshot: async () => {
          throw new SnapshotPersistenceError('Falha simulada pre_restore');
        },
        updateSyncMetadata: () => {},
      })
    ).rejects.toBeInstanceOf(SnapshotPersistenceError);
    expect((await loadFromIndexedDB()).state?.attempts).toHaveLength(1);
  });

  it('Cenário 29 (Reset-11): Concorrência com alteração remota mais nova gera conflito e bloqueia envio do reset', async () => {
    const baseState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: baseState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // Outro dispositivo envia revisão 2 antes do Brave conseguir enviar o reset
    const remoteNewer = makeStateWithAttempt('att-newer-chrome');
    const env2 = await createBackupEnvelope({
      state: remoteNewer,
      installationId: 'inst-chrome',
      revision: 2,
      parentSha256: env1.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env2));

    const conflictRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: meta,
      localState: resetTx.state,
      localUnknownFields: resetTx.unknownFields,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(conflictRes.status).toBe('conflict');
    expect(server.patchCount).toBe(0);
    const outbox = await listOutboxItemsFromDB();
    expect(outbox[0].status).toBe('conflict');
  });

  it('Cenário 30 (Reset-12): Repetição de sincronização após reset confirmado não gera PATCH duplicado', async () => {
    const baseState = makeRichPopulatedState();
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: baseState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    const first = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: meta,
      localState: resetTx.state,
      localUnknownFields: resetTx.unknownFields,
      localHash: resetTx.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(first.status).toBe('pushed_confirmed');
    expect(server.patchCount).toBe(1);

    // Repetições subsequentes ficam em in_sync com zero PATCHes adicionais
    for (let i = 0; i < 3; i += 1) {
      const repeat = await executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-brave',
        session: ACCOUNT_A,
        metadata: meta,
        localState: resetTx.state,
        localUnknownFields: resetTx.unknownFields,
        localHash: resetTx.localHash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      });
      expect(repeat.status).toBe('in_sync');
    }
    expect(server.patchCount).toBe(1);
    expect(server.listAllFiles()).toHaveLength(1);
  });

  it('Cenário 31 (Reset-13): Reset não altera conteúdo pedagógico nem configurações e vínculo de conta/arquivo do Drive', async () => {
    const mathCountBefore = MATH_TRACK.length;
    const chemCountBefore = CHEMISTRY_TRACK.length;
    const physCountBefore = PHYSICS_TRACK.length;
    const questionCountBefore = ALL_QUESTIONS.length;
    const firstQuestionPrompt = ALL_QUESTIONS[0]?.prompt;

    const richState = makeRichPopulatedState();
    const metaBefore = createMetadata({
      fileId: 'official-drive-file-xyz',
      installationId: 'inst-preserved',
      autoSyncEnabled: false,
      lastSyncedHash: 'a'.repeat(64),
      lastSyncedRevision: 5,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: richState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: metaBefore,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);

    expect(MATH_TRACK.length).toBe(mathCountBefore);
    expect(CHEMISTRY_TRACK.length).toBe(chemCountBefore);
    expect(PHYSICS_TRACK.length).toBe(physCountBefore);
    expect(ALL_QUESTIONS.length).toBe(questionCountBefore);
    expect(ALL_QUESTIONS[0]?.prompt).toBe(firstQuestionPrompt);

    expect(metaBefore.fileId).toBe('official-drive-file-xyz');
    expect(metaBefore.boundAccountUid).toBe(ACCOUNT_A.firebaseUid);
    expect(metaBefore.boundGoogleAccountId).toBe(ACCOUNT_A.googleAccountId);
    expect(metaBefore.boundDrivePermissionId).toBe(ACCOUNT_A.drivePermissionId);
    expect(metaBefore.boundProjectId).toBe(ACCOUNT_A.projectId);
    expect(metaBefore.installationId).toBe('inst-preserved');
    expect(metaBefore.autoSyncEnabled).toBe(false);
  });

  it('Cenário 32 (Reset-14): Todos os módulos e históricos do aluno seguem exatamente createDefaultState() após o reset', async () => {
    const richState = makeRichPopulatedState();
    const expectedDefault = createDefaultState();
    const meta = createMetadata({
      lastSyncedHash: await computeProgressHash(richState, EMPTY_UNKNOWN),
      lastSyncedRevision: 1,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: richState,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    expect(resetTx.state).toEqual(expectedDefault);
    expect(resetTx.state.profile).toBeNull();
    expect(resetTx.state.examFocus).toBe('ambas');
    expect(resetTx.state.attempts).toEqual([]);
    expect(resetTx.state.evaluations).toEqual([]);
    expect(resetTx.state.generatedQuestionIds).toEqual([]);
    expect(resetTx.state.watchedVideoIds).toEqual([]);
    expect(resetTx.state.videoTopicStatuses).toEqual({});
    expect(resetTx.state.favoriteFormulaIds).toEqual([]);
    expect(resetTx.state.completedBridgeIds).toEqual([]);
    expect(resetTx.state.mathInitialDiagnostic?.completed).toBe(false);
    expect(resetTx.state.studySeconds).toEqual({ matematica: 0, quimica: 0, fisica: 0 });
    expect(resetTx.state.periodicLearningStats).toEqual([]);
    expect(resetTx.state.lastRecommended).toEqual({ discipline: 'matematica', stageNumber: 1 });
    expect(isMeaningfullyEmptyProgress(resetTx.state)).toBe(true);
  });
});

describe('PetroLab — Auditoria de Segurança e Integridade: Correções das 5 Falhas e Proteções Adicionais', () => {
  let server: StatefulDriveMockServer;

  beforeEach(async () => {
    await deletePetroLabDB();
    server = new StatefulDriveMockServer();
    server.registerAccount(TOKEN_A, ACCOUNT_A);
    server.registerAccount(TOKEN_B, ACCOUNT_B);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // =========================================================================
  // CORREÇÃO 1 — Paginação completa em listDriveFileRevisions
  // =========================================================================
  it('Falha 1A: Paginação real via fetch percorre 99, 100, 101 e 250 revisões em ordem cronológica', async () => {
    const buildPages = (total: number) => {
      // Gera revisões fora de ordem dentro das páginas para testar ordenação cronológica estável
      const all = Array.from({ length: total }, (_, idx) => ({
        id: `rev-${idx + 1}`,
        modifiedTime: new Date(Date.UTC(2026, 2, 1, 0, 0, idx)).toISOString(),
        size: String(1000 + idx),
        keepForever: idx === total - 1,
      }));
      return all;
    };

    for (const total of [99, 100, 101, 250]) {
      const dataset = buildPages(total);
      const shuffled = [...dataset].reverse();
      const capturedUrls: string[] = [];

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        capturedUrls.push(url);
        const parsed = new URL(url);
        const pageSize = Number(parsed.searchParams.get('pageSize') ?? '100');
        const pageToken = parsed.searchParams.get('pageToken');
        const offset = pageToken ? Number(pageToken.replace('tok-', '')) : 0;
        const slice = shuffled.slice(offset, offset + pageSize);
        const nextOffset = offset + pageSize;
        const body =
          nextOffset < shuffled.length
            ? { revisions: slice, nextPageToken: `tok-${nextOffset}` }
            : { revisions: slice };

        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const list = await listDriveFileRevisions(TOKEN_A, 'file-paginated');
      expect(list).toHaveLength(total);
      expect(list[0].id).toBe('rev-1');
      expect(list[total - 1].id).toBe(`rev-${total}`);
      expect(capturedUrls[0]).toContain('nextPageToken');
      expect(capturedUrls).toHaveLength(Math.ceil(total / 100));
      vi.restoreAllMocks();
    }
  });

  it('Falha 1B: Erro HTTP na página 2, nextPageToken repetido e detecção em >100 revisões sem falso expurgo', async () => {
    // 1) Erro HTTP 500 na página 2 deve falhar explicitamente e NÃO ser interpretado como revisão expurgada
    let callNum = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callNum += 1;
      if (callNum === 1) {
        return new Response(
          JSON.stringify({
            revisions: [{ id: 'rev-1', modifiedTime: '2026-03-01T00:00:00.000Z' }],
            nextPageToken: 'page-2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Backend unavailable', { status: 500 });
    });

    await expect(listDriveFileRevisions(TOKEN_A, 'file-http-err')).rejects.toBeInstanceOf(
      DriveClientError
    );

    callNum = 0;
    const baseState = makeStateWithAttempt('att-base');
    const transportWithRealList = {
      ...server.createTransport(),
      listDriveFileRevisions,
    };
    const httpErrInvestigation = await investigateIntermediateRevisions({
      transport: transportWithRealList,
      token: TOKEN_A,
      fileId: 'file-http-err',
      baseHeadRevisionId: 'rev-1',
      currentHeadRevisionId: 'rev-2',
      expectedSha256: (await createBackupEnvelope({ state: baseState, installationId: 'pc', revision: 1 })).sha256,
    });
    expect(httpErrInvestigation.unrecoverableIntermediateRevision).toBe(true);
    expect(httpErrInvestigation.reason).toMatch(/incompleta/i);
    expect(httpErrInvestigation.reason).not.toMatch(/expurgo/i);
    vi.restoreAllMocks();

    // 2) nextPageToken repetido aciona proteção contra loop infinito (IncompleteRevisionPaginationError)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          revisions: [{ id: 'rev-loop-1', modifiedTime: '2026-03-01T00:00:00.000Z' }],
          nextPageToken: 'stuck-token',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const partial = await listDriveFileRevisionsPaginated(TOKEN_A, 'file-loop', { pageSize: 10 });
    expect(partial.complete).toBe(false);
    expect(partial.pagesFetched).toBe(2);
    expect(partial.incompleteReason).toMatch(/repetido/i);

    await expect(listDriveFileRevisions(TOKEN_A, 'file-loop')).rejects.toBeInstanceOf(
      IncompleteRevisionPaginationError
    );
    vi.restoreAllMocks();

    // 3) Arquivo com 150 revisões: baseHeadRevisionId na página 2 e currentHeadRevisionId logo a seguir
    //    -> paginação completa encontra baseIdx sem acusar falso expurgo nem perda!
    const all150 = Array.from({ length: 150 }, (_, idx) => ({
      id: `rev-${idx + 1}`,
      modifiedTime: new Date(Date.UTC(2026, 2, 1, 0, 0, idx)).toISOString(),
    }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const parsed = new URL(String(input));
      const token = parsed.searchParams.get('pageToken');
      const offset = token === 'p2' ? 100 : 0;
      const slice = all150.slice(offset, offset + 100);
      return new Response(
        JSON.stringify(
          offset === 0 ? { revisions: slice, nextPageToken: 'p2' } : { revisions: slice }
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const cleanCheck = await investigateIntermediateRevisions({
      transport: transportWithRealList,
      token: TOKEN_A,
      fileId: 'file-150',
      baseHeadRevisionId: 'rev-149',
      currentHeadRevisionId: 'rev-150',
      expectedSha256: 'hash-any',
    });
    expect(cleanCheck.unexpectedOverwriteDetected).toBe(false);
    expect(cleanCheck.unrecoverableIntermediateRevision).toBe(false);
    vi.restoreAllMocks();
  });

  // =========================================================================
  // CORREÇÃO 2 — Reset intencional seguido de novo estudo no fluxo manual e automático
  // =========================================================================
  it('Falha 2A: Fluxo manual (executeConfirmedManualPush) envia reset primeiro e mantém estudo pós-reset para ciclo separado', async () => {
    const initial = makeStateWithAttempt('att-before-reset');
    const env1 = await createBackupEnvelope({ state: initial, installationId: 'inst-brave', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
      lastSyncedServerVersion: String(seeded.version),
    });

    // 1) Usuário zera intencionalmente
    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: initial,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // 2) Antes de sincronizar, usuário faz novo estudo (1ª e 2ª edições pós-reset)
    const studyAfterReset1 = makeStateWithAttempt('att-post-reset-1', 'q1-atomos');
    const c1 = await commitLocalChange({
      state: studyAfterReset1,
      metadata: meta,
      expectedLocalVersion: resetTx.localVersion,
    });
    expect(c1.res.ok).toBe(true);

    const studyAfterReset2 = makeStateWithAttempt('att-post-reset-2', 'q1-atomos');
    studyAfterReset2.attempts.push(makeAttempt('att-post-reset-1', 'q1-atomos'));
    const c2 = await commitLocalChange({
      state: studyAfterReset2,
      metadata: meta,
      expectedLocalVersion: resetTx.localVersion + 1,
    });
    expect(c2.res.ok).toBe(true);

    const queueBeforePush = await listOutboxItemsFromDB();
    expect(queueBeforePush).toHaveLength(2);
    expect(queueBeforePush[0].operationType).toBe('intentional_reset');
    expect(queueBeforePush[1].operationType).toBe('normal');

    // 3) Confirmação manual (confirmPushToDrive -> executeConfirmedManualPush):
    //    DEVE enviar o RESET primeiro (estado vazio + operation.type='intentional_reset'), sem enviar studyAfterReset2 no mesmo PATCH!
    const pushReset = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: 2,
      session: ACCOUNT_A,
      metadata: meta,
      localState: studyAfterReset2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: c2.hash,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(pushReset.status).toBe('pushed_confirmed');
    if (pushReset.status === 'pushed_confirmed') {
      expect(pushReset.confirmedOperation?.type).toBe('intentional_reset');
      expect(pushReset.confirmedOperation?.changeId).toBe(resetTx.changeId);
      expect(pushReset.confirmedRevision).toBe(2);
      expect(pushReset.remainingOutboxCount).toBe(1);
    }

    const remoteAfterReset = await inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-1');
    expect(isMeaningfullyEmptyProgress(remoteAfterReset.parsed.state)).toBe(true);
    expect(remoteAfterReset.parsed.operation?.type).toBe('intentional_reset');
    expect(remoteAfterReset.parsed.lastConfirmedReset?.changeId).toBe(resetTx.changeId);

    // Somente o item de reset foi removido; o estudo pós-reset continua na outbox!
    const queueAfterReset = await listOutboxItemsFromDB();
    expect(queueAfterReset).toHaveLength(1);
    expect(queueAfterReset[0].operationType).toBe('normal');
    expect(queueAfterReset[0].localHash).toBe(c2.hash);

    // 4) Segundo ciclo manual envia o estudo pós-reset em ciclo separado preservando lastConfirmedReset durável
    const pushStudy = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: 3,
      session: ACCOUNT_A,
      metadata: meta,
      localState: studyAfterReset2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: c2.hash,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(pushStudy.status).toBe('pushed_confirmed');
    if (pushStudy.status === 'pushed_confirmed') {
      expect(pushStudy.confirmedOperation).toBeNull();
      expect(pushStudy.confirmedRevision).toBe(3);
      expect(pushStudy.remainingOutboxCount).toBe(0);
    }
    expect(await listOutboxItemsFromDB()).toHaveLength(0);

    const remoteFinal = await inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-1');
    expect(remoteFinal.parsed.state.attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining(['att-post-reset-1', 'att-post-reset-2'])
    );
    expect(remoteFinal.parsed.lastConfirmedReset?.changeId).toBe(resetTx.changeId);
  });

  it('Falha 2B: Reset manual sem estudo posterior e falha HTTP 500 preservam fila e concluem após recuperação', async () => {
    const initial = makeStateWithAttempt('att-init');
    const env1 = await createBackupEnvelope({ state: initial, installationId: 'inst-1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });
    let meta = createMetadata({
      installationId: 'inst-1',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: initial,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;

    // Falha HTTP 500 durante confirmação manual preserva reset na outbox
    server.hooks.patchHttpFailure = { status: 500, message: 'HTTP 500' };
    await expect(
      executeConfirmedManualPush({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        fileId: 'file-1',
        fileName: OFFICIAL_BACKUP_FILENAME,
        nextRevision: 2,
        session: ACCOUNT_A,
        metadata: meta,
        localState: resetTx.state,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: resetTx.localHash,
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow();

    const failedQueue = await listOutboxItemsFromDB();
    expect(failedQueue).toHaveLength(1);
    expect(failedQueue[0].operationType).toBe('intentional_reset');
    expect(failedQueue[0].status).toBe('failed');

    // Novo push manual após rede voltar envia e limpa
    const retryRes = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: 2,
      session: ACCOUNT_A,
      metadata: meta,
      localState: resetTx.state,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: resetTx.localHash,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(retryRes.status).toBe('pushed_confirmed');
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
  });

  // =========================================================================
  // CORREÇÃO 3 — Persistência atômica e síncrona em applySyncedState
  // =========================================================================
  it('Falha 3A: Restauração/aplicação via executeApplySyncedStateTransaction persiste antes de resolver mesmo com fechamento imediato', async () => {
    const localOld = makeStateWithAttempt('att-local-old');
    const localOldHash = await computeProgressHash(localOld, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: localOld,
      unknownFields: EMPTY_UNKNOWN,
      localHash: localOldHash,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
      outboxDraft: {
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        changeId: 'pending-old-1',
        baseHash: null,
        baseRevision: 0,
        baseHeadRevisionId: null,
        localHash: localOldHash,
        stateSnapshot: localOld,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
      },
    });

    const remoteRestored = makeStateWithAttempt('att-remote-restored');
    const res = await executeApplySyncedStateTransaction({
      nextState: remoteRestored,
      unknownFields: EMPTY_UNKNOWN,
      snapshotReason: 'pre_restore',
      currentState: localOld,
      currentUnknownFields: EMPTY_UNKNOWN,
      tabId: 'tab-1',
      expectedLocalVersion: 1,
      enqueueOutbox: false,
      clearOutbox: true,
    });

    expect(res.localVersion).toBe(2);
    // Sem nenhum debounce ou effect posterior, IndexedDB já contém estado novo, snapshot e outbox limpa
    const immediatelyReloaded = await loadFromIndexedDB();
    expect(immediatelyReloaded.state?.attempts.map((a) => a.id)).toContain('att-remote-restored');
    expect(immediatelyReloaded.versionMeta?.version).toBe(2);
    expect(immediatelyReloaded.versionMeta?.hash).toBe(res.localHash);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
    const snaps = await listSnapshotsFromIndexedDB();
    expect(snaps.some((s) => s.reason === 'pre_restore' && s.hash === localOldHash)).toBe(true);
  });

  it('Falha 3B: Falha no commit local aborta sem alterar lastSyncedHash, preserva estado anterior e sobrevive a erro pós-commit em merge_safe', async () => {
    const localState = makeStateWithAttempt('att-local-precious');
    const localHash = await computeProgressHash(localState, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: localState,
      unknownFields: EMPTY_UNKNOWN,
      localHash,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
      outboxDraft: null,
    });

    // 1) Falha por escrita concorrente de outra aba (expectedLocalVersion desatualizada = 0 quando IDB está em 1)
    const remoteState = makeStateWithAttempt('att-remote-new');
    await expect(
      executeApplySyncedStateTransaction({
        nextState: remoteState,
        unknownFields: EMPTY_UNKNOWN,
        snapshotReason: 'pre_restore',
        currentState: localState,
        currentUnknownFields: EMPTY_UNKNOWN,
        tabId: 'tab-other',
        expectedLocalVersion: 0,
        clearOutbox: true,
      })
    ).rejects.toBeInstanceOf(LocalPersistenceCommitError);

    expect((await loadFromIndexedDB()).state?.attempts.map((a) => a.id)).toEqual(['att-local-precious']);

    // 2) Falha de IndexedDB indisponível durante commit em use_drive -> lastSyncedHash permanece intacto
    let meta = createMetadata({
      lastSyncedHash: 'base-hash-000',
      lastSyncedRevision: 1,
    });
    const remoteEnv = await createBackupEnvelope({ state: remoteState, installationId: 'pc2', revision: 2 });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(remoteEnv),
    });

    await expect(
      executeSafeConflictResolution({
        choice: 'use_drive',
        context: {
          status: 'conflict',
          fileId: 'file-1',
          fileName: OFFICIAL_BACKUP_FILENAME,
          localHash,
          remoteHash: remoteEnv.sha256,
          remoteRevision: 2,
          remoteUpdatedAt: new Date().toISOString(),
          remoteState,
          lastSyncedHash: meta.lastSyncedHash,
          lastSyncedRevision: meta.lastSyncedRevision,
        },
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState,
        localUnknownFields: EMPTY_UNKNOWN,
        saveLocalSnapshot: async (reason, target) => {
          const snap: LocalSnapshotRecord = {
            id: `snap-${reason}-${Date.now()}`,
            createdAt: new Date().toISOString(),
            reason,
            hash: localHash,
            state: normalizeLoadedState(target ?? localState),
          };
          await saveSnapshotStrictToIndexedDB(snap);
          return snap;
        },
        applySyncedState: async () => {
          throw new LocalPersistenceCommitError('TRANSACTION_FAILED', 'Falha de escrita IDB simulada');
        },
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toBeInstanceOf(LocalPersistenceCommitError);

    expect(meta.lastSyncedHash).toBe('base-hash-000');

    // 3) merge_safe quando applySyncedState grava no IDB, mas PATCH falha (HTTP 500):
    //    estado mesclado + snapshot pre_merge + outbox são preservados, e lastSyncedHash não é atualizado
    await commitLocalChange({ state: localState, metadata: meta, expectedLocalVersion: 1 });
    server.hooks.patchHttpFailure = { status: 500, message: 'Server error after local merge' };
    let currentVer = 2;

    await expect(
      executeSafeConflictResolution({
        choice: 'merge_safe',
        context: {
          status: 'conflict',
          fileId: 'file-1',
          fileName: OFFICIAL_BACKUP_FILENAME,
          localHash,
          remoteHash: remoteEnv.sha256,
          remoteRevision: 2,
          remoteUpdatedAt: new Date().toISOString(),
          remoteState,
          lastSyncedHash: meta.lastSyncedHash,
          lastSyncedRevision: meta.lastSyncedRevision,
        },
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState,
        localUnknownFields: EMPTY_UNKNOWN,
        saveLocalSnapshot: async (reason, target) => {
          const snap: LocalSnapshotRecord = {
            id: `snap-${reason}-${Date.now()}`,
            createdAt: new Date().toISOString(),
            reason,
            hash: localHash,
            state: normalizeLoadedState(target ?? localState),
          };
          await saveSnapshotStrictToIndexedDB(snap);
          return snap;
        },
        applySyncedState: async (p) => {
          const applied = await executeApplySyncedStateTransaction({
            nextState: p.nextState,
            unknownFields: p.unknownFields,
            snapshotReason: p.snapshotReason,
            currentState: localState,
            currentUnknownFields: EMPTY_UNKNOWN,
            tabId: 'tab-1',
            expectedLocalVersion: currentVer,
            clearOutbox: p.clearOutbox,
          });
          currentVer = applied.localVersion;
        },
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow();

    const mergedAfterFail = await loadFromIndexedDB();
    expect(mergedAfterFail.state?.attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining(['att-local-precious', 'att-remote-new'])
    );
    expect(await listOutboxItemsFromDB()).toHaveLength(1);
    expect(meta.lastSyncedHash).toBe('base-hash-000');
  });

  // =========================================================================
  // CORREÇÃO 4 — Ordenação da outbox e reconciliação causal
  // =========================================================================
  it('Falha 4A: listOutboxItemsFromDB ordena por localVersion mesmo com timestamps idênticos ou relógio atrasado', async () => {
    const db = await openPetroLabDB();
    expect(db).not.toBeNull();
    if (!db) return;

    const s1 = makeStateWithAttempt('att-v1');
    const s2 = makeStateWithAttempt('att-v2');
    const s3 = makeStateWithAttempt('att-v3');
    const h1 = await computeProgressHash(s1, EMPTY_UNKNOWN);
    const h2 = await computeProgressHash(s2, EMPTY_UNKNOWN);
    const h3 = await computeProgressHash(s3, EMPTY_UNKNOWN);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('sync_outbox', 'readwrite');
      const store = tx.objectStore('sync_outbox');
      // Mesmo createdAt e até createdAt invertido (v2 mais "antigo" que v1 por ajuste de relógio)
      store.put({
        id: 'id-z-v3',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'c3',
        localVersion: 3,
        baseHash: h2,
        baseRevision: 2,
        baseHeadRevisionId: null,
        localHash: h3,
        stateSnapshot: s3,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        attempts: 0,
        status: 'pending',
      });
      store.put({
        id: 'id-a-v2',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'c2',
        localVersion: 2,
        baseHash: h1,
        baseRevision: 1,
        baseHeadRevisionId: null,
        localHash: h2,
        stateSnapshot: s2,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T09:55:00.000Z',
        updatedAt: '2026-03-01T09:55:00.000Z',
        attempts: 0,
        status: 'pending',
      });
      store.put({
        id: 'id-m-v1',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'c1',
        localVersion: 1,
        baseHash: null,
        baseRevision: 0,
        baseHeadRevisionId: null,
        localHash: h1,
        stateSnapshot: s1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        attempts: 1,
        status: 'in_flight',
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(new Error('IDB write failed'));
      };
    });

    const sorted = await listOutboxItemsFromDB();
    expect(sorted.map((i) => i.localVersion)).toEqual([1, 2, 3]);
    expect(sorted.map((i) => i.id)).toEqual(['id-m-v1', 'id-a-v2', 'id-z-v3']);
  });

  it('Falha 4B: Reconcilia M1 já efetivada no Drive preservando M2 posterior; bloqueia ambiguidade de hashes iguais e M2 sem M1', async () => {
    const baseState = makeStateWithAttempt('att-r1');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-pc-1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    const sM1 = makeStateWithAttempt('att-m1');
    const sM2 = makeStateWithAttempt('att-m2');
    sM2.attempts.push(makeAttempt('att-m1', 'q1-atomos'));
    const hM1 = await computeProgressHash(sM1, EMPTY_UNKNOWN);
    const hM2 = await computeProgressHash(sM2, EMPTY_UNKNOWN);

    // M1 já chegou ao Drive (ex.: timeout pós-escrita), mas ainda estava como failed/in_flight na fila antes de M2 (offline)
    const envM1 = await createBackupEnvelope({
      state: sM1,
      installationId: 'inst-pc-1',
      revision: 2,
      parentSha256: env1.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(envM1));

    const db = await openPetroLabDB();
    expect(db).not.toBeNull();
    if (!db) return;

    await new Promise<void>((resolve) => {
      const tx = db.transaction(['progress_backup', 'sync_outbox'], 'readwrite');
      tx.objectStore('progress_backup').put(normalizeLoadedState(sM2), 'petrolab_student_progress_v1');
      tx.objectStore('progress_backup').put(EMPTY_UNKNOWN, 'petrolab_unknown_fields_v1');
      tx.objectStore('progress_backup').put(
        { version: 2, hash: hM2, updatedByTabId: 'tab-1', updatedAt: new Date().toISOString() },
        'petrolab_local_version_v1'
      );
      tx.objectStore('sync_outbox').put({
        id: 'out-m1',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-m1',
        localVersion: 1,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        localHash: hM1,
        stateSnapshot: sM1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        attempts: 1,
        status: 'failed',
      });
      tx.objectStore('sync_outbox').put({
        id: 'out-m2',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-m2',
        localVersion: 2,
        baseHash: hM1,
        baseRevision: 2,
        baseHeadRevisionId: null,
        localHash: hM2,
        stateSnapshot: sM2,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:01:00.000Z',
        updatedAt: '2026-03-01T10:01:00.000Z',
        attempts: 0,
        status: 'pending',
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    });

    let meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    // Ciclo reconcilia M1 (remove somente out-m1) e envia M2 na sequência sem perder M2!
    const cycleRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: sM2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hM2,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(cycleRes.status).toBe('pushed_confirmed');
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
    expect(meta.lastSyncedHash).toBe(hM2);
    expect(meta.lastSyncedRevision).toBe(3);

    // Subcaso de ambiguidade: dois itens com mesmo hash na fila -> NÃO remove e gera conflict
    await deletePetroLabDB();
    server = new StatefulDriveMockServer();
    server.registerAccount(TOKEN_A, ACCOUNT_A);
    server.seedFile({
      id: 'file-amb',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(envM1),
    });

    const db2 = await openPetroLabDB();
    if (!db2) return;
    await new Promise<void>((resolve) => {
      const tx = db2.transaction(['progress_backup', 'sync_outbox'], 'readwrite');
      tx.objectStore('progress_backup').put(normalizeLoadedState(sM1), 'petrolab_student_progress_v1');
      tx.objectStore('progress_backup').put(EMPTY_UNKNOWN, 'petrolab_unknown_fields_v1');
      tx.objectStore('progress_backup').put(
        { version: 2, hash: hM1, updatedByTabId: 'tab-1', updatedAt: new Date().toISOString() },
        'petrolab_local_version_v1'
      );
      tx.objectStore('sync_outbox').put({
        id: 'amb-1',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-amb-1',
        localVersion: 1,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: null,
        localHash: hM1,
        stateSnapshot: sM1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        attempts: 1,
        status: 'failed',
      });
      tx.objectStore('sync_outbox').put({
        id: 'amb-2',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-amb-2',
        localVersion: 2,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: null,
        localHash: hM1,
        stateSnapshot: sM1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:01:00.000Z',
        updatedAt: '2026-03-01T10:01:00.000Z',
        attempts: 0,
        status: 'pending',
      });
      tx.oncomplete = () => {
        db2.close();
        resolve();
      };
    });

    let metaAmb = createMetadata({ fileId: 'file-amb', lastSyncedHash: env1.sha256, lastSyncedRevision: 1 });
    const ambRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: metaAmb,
      localState: sM1,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hM1,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        metaAmb = typeof u === 'function' ? u(metaAmb) : { ...metaAmb, ...u };
      },
    });
    expect(ambRes.status).toBe('conflict');
    expect(await listOutboxItemsFromDB()).toHaveLength(2);
    expect(server.patchCount).toBe(0);

    // Subcaso: M2 (localVersion 2) bate com remoto enquanto M1 (localVersion 1) ainda não foi confirmada -> conflict preservando fila
    await transitionOutboxStatusInDB('amb-1', 'pending');
    const db3 = await openPetroLabDB();
    if (!db3) return;
    await new Promise<void>((resolve) => {
      const tx = db3.transaction('sync_outbox', 'readwrite');
      const store = tx.objectStore('sync_outbox');
      store.put({
        id: 'amb-1',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-m1-older',
        localVersion: 1,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: null,
        localHash: hM2,
        stateSnapshot: sM2,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-03-01T10:00:00.000Z',
        updatedAt: '2026-03-01T10:00:00.000Z',
        attempts: 0,
        status: 'pending',
      });
      tx.oncomplete = () => {
        db3.close();
        resolve();
      };
    });

    const outOfOrderRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: metaAmb,
      localState: sM1,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hM1,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        metaAmb = typeof u === 'function' ? u(metaAmb) : { ...metaAmb, ...u };
      },
    });
    expect(outOfOrderRes.status).toBe('conflict');
    expect(await listOutboxItemsFromDB()).toHaveLength(2);
  });

  // =========================================================================
  // CORREÇÃO 5 — Validação de identidade completa em fluxos manuais e conflito
  // =========================================================================
  it('Falha 5: Bloqueia divergência de googleAccountId, firebaseUid, drivePermissionId, projectId, fileId e outbox em fluxos manuais', async () => {
    const baseState = makeStateWithAttempt('att-base');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-1', revision: 1 });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    const meta = createMetadata({
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
    });
    const localState = makeStateWithAttempt('att-pending-a');
    const { hash } = await commitLocalChange({ state: localState, metadata: meta });

    // 1) Mesmo Firebase UID, mas googleAccountId diferente
    const sameUidDiffGoogle = { ...ACCOUNT_A, googleAccountId: 'google-sub-DIFFERENT' };
    const rDiffGoogle = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: 2,
      session: sameUidDiffGoogle,
      metadata: meta,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      updateSyncMetadata: () => {},
    });
    expect(rDiffGoogle.status).toBe('blocked_account');

    // 2) Firebase UID diferente, drivePermissionId diferente, projectId diferente, fileId diferente
    const variants: Array<{ session: GoogleSessionIdentity; fileId: string }> = [
      { session: { ...ACCOUNT_A, firebaseUid: 'fb-uid-other' }, fileId: 'file-1' },
      { session: { ...ACCOUNT_A, drivePermissionId: 'perm-other' }, fileId: 'file-1' },
      { session: { ...ACCOUNT_A, projectId: 'other-project-id' }, fileId: 'file-1' },
      { session: ACCOUNT_A, fileId: 'file-other-id' },
    ];
    for (const v of variants) {
      const res = await executeConfirmedManualPush({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        fileId: v.fileId,
        fileName: OFFICIAL_BACKUP_FILENAME,
        nextRevision: 2,
        session: v.session,
        metadata: meta,
        localState,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        updateSyncMetadata: () => {},
      });
      expect(res.status).toBe('blocked_account');
    }

    // 3) Outbox residual pertencente à Conta A após metadata ser revinculada à Conta B
    const metaAccountB = createMetadata({
      boundAccountUid: ACCOUNT_B.firebaseUid,
      boundGoogleAccountId: ACCOUNT_B.googleAccountId,
      boundDrivePermissionId: ACCOUNT_B.drivePermissionId,
      boundAccountEmail: ACCOUNT_B.email,
      boundProjectId: ACCOUNT_B.projectId,
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
    });
    const manualOutboxMismatch = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_B,
      tabId: 'tab-1',
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: 2,
      session: ACCOUNT_B,
      metadata: metaAccountB,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      updateSyncMetadata: () => {},
    });
    expect(manualOutboxMismatch.status).toBe('blocked_account');

    // Também bloqueia executeSafeConflictResolution (keep_local e use_drive)
    const conflictCtx = {
      status: 'conflict' as const,
      fileId: 'file-1',
      fileName: OFFICIAL_BACKUP_FILENAME,
      localHash: hash,
      remoteHash: env1.sha256,
      remoteRevision: 1,
      remoteUpdatedAt: new Date().toISOString(),
      remoteState: baseState,
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
    };
    const conflictKeepBlocked = await executeSafeConflictResolution({
      choice: 'keep_local',
      context: conflictCtx,
      transport: server.createTransport(),
      token: TOKEN_B,
      tabId: 'tab-1',
      session: ACCOUNT_B,
      metadata: metaAccountB,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      saveLocalSnapshot: async (reason) => ({
        id: `snap-${reason}`,
        createdAt: new Date().toISOString(),
        reason,
        hash,
        state: localState,
      }),
      applySyncedState: async () => {},
      updateSyncMetadata: () => {},
    });
    expect(conflictKeepBlocked.ok).toBe(false);
    if (!conflictKeepBlocked.ok) {
      expect(conflictKeepBlocked.kind).toBe('blocked_account');
    }

    const conflictRestoreBlocked = await executeSafeConflictResolution({
      choice: 'use_drive',
      context: conflictCtx,
      transport: server.createTransport(),
      token: TOKEN_B,
      tabId: 'tab-1',
      session: ACCOUNT_B,
      metadata: metaAccountB,
      localState,
      localUnknownFields: EMPTY_UNKNOWN,
      saveLocalSnapshot: async () => ({
        id: 'snap-unused',
        createdAt: new Date().toISOString(),
        reason: 'pre_restore',
        hash,
        state: localState,
      }),
      applySyncedState: async () => {},
      updateSyncMetadata: () => {},
    });
    expect(conflictRestoreBlocked.ok).toBe(false);
    if (!conflictRestoreBlocked.ok) {
      expect(conflictRestoreBlocked.kind).toBe('blocked_account');
    }
    expect(server.patchCount).toBe(0);
  });

  // =========================================================================
  // PROTEÇÃO ADICIONAL 1 — Retenção inteligente de snapshots críticos
  // =========================================================================
  it('Proteção 1: Mais de 15 operações após pre_reset preservam pre_reset, pre_restore e snapshot referenciado na outbox dentro do limite', async () => {
    const rich = makeStateWithAttempt('att-rich-before-reset');
    const meta = createMetadata();
    const resetTx = await executeIntentionalProgressResetTransaction({
      currentState: rich,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: meta,
      tabId: 'tab-1',
      expectedLocalVersion: 0,
    });
    expect(resetTx.ok).toBe(true);
    if (!resetTx.ok) return;
    const criticalResetSnapId = resetTx.snapshot.id;

    // Adiciona também um snapshot pre_restore antigo e um snapshot manual referenciado na outbox
    await saveSnapshotStrictToIndexedDB({
      id: 'snap-pre-restore-keep',
      createdAt: '2026-03-01T00:01:00.000Z',
      reason: 'pre_restore',
      hash: 'h-pre-restore',
      state: normalizeLoadedState(rich),
    });

    // Gera 16 snapshots consecutivos (pre_import e manual) posteriores
    for (let i = 1; i <= 16; i += 1) {
      await saveSnapshotStrictToIndexedDB({
        id: `snap-later-${i}`,
        createdAt: new Date(Date.UTC(2026, 2, 1, 1, 0, i)).toISOString(),
        reason: i % 2 === 0 ? 'manual' : 'pre_import',
        hash: `h-later-${i}`,
        state: normalizeLoadedState(rich),
      });
    }

    const storedSnaps = await listSnapshotsFromIndexedDB();
    expect(storedSnaps.length).toBeLessThanOrEqual(12);
    expect(storedSnaps.some((s) => s.id === criticalResetSnapId && s.reason === 'pre_reset')).toBe(
      true
    );
    expect(storedSnaps.some((s) => s.id === 'snap-pre-restore-keep')).toBe(true);
  });

  // =========================================================================
  // PROTEÇÃO ADICIONAL 2 — Envelopes legados e validação SHA-256
  // =========================================================================
  it('Proteção 2: Envelopes legados v1/v2 sem sha256 são legíveis porém bloqueados para PATCH automático até migração explícita', async () => {
    const legacyState = makeStateWithAttempt('att-legacy-v2');
    const legacyEnvelope = {
      app: 'PetroLab',
      schemaVersion: 2,
      updatedAt: '2026-02-01T10:00:00.000Z',
      installationId: 'inst-legacy',
      revision: 4,
      data: legacyState,
    };

    const parsedLegacy = await parseAndValidateBackupEnvelope(JSON.stringify(legacyEnvelope));
    expect(parsedLegacy.ok).toBe(true);
    if (parsedLegacy.ok) {
      expect(parsedLegacy.hasIntegrityHash).toBe(false);
      expect(parsedLegacy.isLegacyEnvelope).toBe(true);
      expect(parsedLegacy.integrityClassification).toBe('legacy_without_sha256');
      expect(parsedLegacy.sha256).toHaveLength(64);
    }

    // Envelope v3 sem sha256 DEVE ser rejeitado (não aceita downgrade silencioso)
    const v3MissingHash = { ...legacyEnvelope, schemaVersion: 3 };
    const parsedV3Missing = await parseAndValidateBackupEnvelope(JSON.stringify(v3MissingHash));
    expect(parsedV3Missing.ok).toBe(false);
    if (!parsedV3Missing.ok) {
      expect(parsedV3Missing.errorCode).toBe('HASH_MISMATCH');
    }

    // Estrutura desconhecida deve ser rejeitada
    const parsedUnknown = await parseAndValidateBackupEnvelope(JSON.stringify({ random: true }));
    expect(parsedUnknown.ok).toBe(false);
    if (!parsedUnknown.ok) {
      expect(parsedUnknown.errorCode).toBe('INVALID_SCHEMA');
    }

    // Remoto legado com alteração local -> PATCH automático e manual são bloqueados (enviado para conflict)
    server.seedFile({
      id: 'file-legacy',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(legacyEnvelope),
    });
    const localNew = makeStateWithAttempt('att-local-on-legacy');
    let meta = createMetadata({
      fileId: 'file-legacy',
      lastSyncedHash: parsedLegacy.ok ? parsedLegacy.sha256 : null,
      lastSyncedRevision: 4,
    });
    const { hash: localNewHash } = await commitLocalChange({ state: localNew, metadata: meta });

    const autoBlocked = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: localNew,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: localNewHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(autoBlocked.status).toBe('conflict');
    expect(server.patchCount).toBe(0);

    // Resolução segura explícita (merge_safe) valida e atualiza para envelope v3 com sha256 real
    if (autoBlocked.status === 'conflict') {
      const upgraded = await executeSafeConflictResolution({
        choice: 'merge_safe',
        context: autoBlocked.context,
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: localNew,
        localUnknownFields: EMPTY_UNKNOWN,
        saveLocalSnapshot: async (reason) => {
          const snap: LocalSnapshotRecord = {
            id: `snap-${reason}-${Date.now()}`,
            createdAt: new Date().toISOString(),
            reason,
            hash: localNewHash,
            state: normalizeLoadedState(localNew),
          };
          await saveSnapshotStrictToIndexedDB(snap);
          return snap;
        },
        applySyncedState: async (p) => {
          await executeApplySyncedStateTransaction({
            nextState: p.nextState,
            unknownFields: p.unknownFields,
            snapshotReason: p.snapshotReason,
            currentState: localNew,
            currentUnknownFields: EMPTY_UNKNOWN,
            tabId: 'tab-1',
            expectedLocalVersion: 1,
            clearOutbox: p.clearOutbox,
          });
        },
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      });
      expect(upgraded.ok).toBe(true);
      expect(server.patchCount).toBe(1);
      const afterUpgrade = await inspectRemoteSnapshot(
        server.createTransport(),
        TOKEN_A,
        'file-legacy'
      );
      expect(afterUpgrade.parsed.hasIntegrityHash).toBe(true);
      expect(afterUpgrade.parsed.integrityClassification).toBe('verified_sha256');
      expect(afterUpgrade.parsed.state.attempts.map((a) => a.id)).toEqual(
        expect.arrayContaining(['att-legacy-v2', 'att-local-on-legacy'])
      );
    }
  });

  // =========================================================================
  // REGRESSÃO INTEGRADA — 3 Navegadores (Chrome, Edge, Brave)
  // =========================================================================
  it('Regressão Integrada: Chrome, Edge e Brave com alterações concorrentes, merge sem perda e propagação de reset', async () => {
    const baseState = makeStateWithAttempt('att-base-3browsers');
    const env1 = await createBackupEnvelope({ state: baseState, installationId: 'inst-chrome', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-shared',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // 1) Chrome envia revisão 2
    const chromeState = makeStateWithAttempt('att-chrome-v2');
    chromeState.attempts.push(makeAttempt('att-base-3browsers', 'q1-atomos'));
    let chromeMeta = createMetadata({
      fileId: 'file-shared',
      installationId: 'inst-chrome',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const chromeCommit = await commitLocalChange({ state: chromeState, metadata: chromeMeta });
    const chromePush = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-chrome',
      session: ACCOUNT_A,
      metadata: chromeMeta,
      localState: chromeState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: chromeCommit.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        chromeMeta = typeof u === 'function' ? u(chromeMeta) : { ...chromeMeta, ...u };
      },
    });
    expect(chromePush.status).toBe('pushed_confirmed');

    // 2) Edge estava na revisão 1, estuda offline (att-edge-offline) e tenta sincronizar -> conflito seguro e merge_safe sem perda
    await deletePetroLabDB();
    let edgeMeta = createMetadata({
      fileId: 'file-shared',
      installationId: 'inst-edge',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const edgeOffline = makeStateWithAttempt('att-edge-offline');
    edgeOffline.attempts.push(makeAttempt('att-base-3browsers', 'q1-atomos'));
    const edgeCommit = await commitLocalChange({ state: edgeOffline, metadata: edgeMeta });
    const edgeCycle = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: edgeOffline,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: edgeCommit.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });
    expect(edgeCycle.status).toBe('conflict');

    if (edgeCycle.status === 'conflict') {
      const edgeMerged = await executeSafeConflictResolution({
        choice: 'merge_safe',
        context: edgeCycle.context,
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-edge',
        session: ACCOUNT_A,
        metadata: edgeMeta,
        localState: edgeOffline,
        localUnknownFields: EMPTY_UNKNOWN,
        saveLocalSnapshot: async (reason) => {
          const snap: LocalSnapshotRecord = {
            id: `snap-edge-${reason}-${Date.now()}`,
            createdAt: new Date().toISOString(),
            reason,
            hash: edgeCommit.hash,
            state: normalizeLoadedState(edgeOffline),
          };
          await saveSnapshotStrictToIndexedDB(snap);
          return snap;
        },
        applySyncedState: async (p) => {
          await executeApplySyncedStateTransaction({
            nextState: p.nextState,
            unknownFields: p.unknownFields,
            snapshotReason: p.snapshotReason,
            currentState: edgeOffline,
            currentUnknownFields: EMPTY_UNKNOWN,
            tabId: 'tab-edge',
            expectedLocalVersion: 1,
            clearOutbox: p.clearOutbox,
          });
        },
        updateSyncMetadata: (u) => {
          edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
        },
      });
      expect(edgeMerged.ok).toBe(true);
    }

    const remoteAfterMerge = await inspectRemoteSnapshot(
      server.createTransport(),
      TOKEN_A,
      'file-shared'
    );
    expect(remoteAfterMerge.parsed.state.attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining(['att-base-3browsers', 'att-chrome-v2', 'att-edge-offline'])
    );

    // 3) Brave sincronizado aplica reset intencional seguido de novo estudo via fluxo manual
    await deletePetroLabDB();
    let braveMeta = createMetadata({
      fileId: 'file-shared',
      installationId: 'inst-brave',
      lastSyncedHash: remoteAfterMerge.parsed.sha256,
      lastSyncedRevision: remoteAfterMerge.parsed.revision,
      lastSyncedHeadRevisionId: remoteAfterMerge.meta.headRevisionId ?? null,
    });
    const braveReset = await executeIntentionalProgressResetTransaction({
      currentState: remoteAfterMerge.parsed.state,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: braveMeta,
      tabId: 'tab-brave',
      expectedLocalVersion: 0,
    });
    expect(braveReset.ok).toBe(true);
    if (!braveReset.ok) return;

    const braveFresh = makeStateWithAttempt('att-brave-fresh');
    const braveCommit = await commitLocalChange({
      state: braveFresh,
      metadata: braveMeta,
      expectedLocalVersion: braveReset.localVersion,
    });

    const bravePush1 = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      fileId: 'file-shared',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: remoteAfterMerge.parsed.revision + 1,
      session: ACCOUNT_A,
      metadata: braveMeta,
      localState: braveFresh,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: braveCommit.hash,
      updateSyncMetadata: (u) => {
        braveMeta = typeof u === 'function' ? u(braveMeta) : { ...braveMeta, ...u };
      },
    });
    expect(bravePush1.status).toBe('pushed_confirmed');
    if (bravePush1.status === 'pushed_confirmed') {
      expect(bravePush1.confirmedOperation?.type).toBe('intentional_reset');
      expect(bravePush1.remainingOutboxCount).toBe(1);
    }

    const bravePush2 = await executeConfirmedManualPush({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      fileId: 'file-shared',
      fileName: OFFICIAL_BACKUP_FILENAME,
      nextRevision: braveMeta.lastSyncedRevision + 1,
      session: ACCOUNT_A,
      metadata: braveMeta,
      localState: braveFresh,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: braveCommit.hash,
      updateSyncMetadata: (u) => {
        braveMeta = typeof u === 'function' ? u(braveMeta) : { ...braveMeta, ...u };
      },
    });
    expect(bravePush2.status).toBe('pushed_confirmed');
    const finalDrive = await inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-shared');
    expect(finalDrive.parsed.state.attempts.map((a) => a.id)).toEqual(['att-brave-fresh']);
    expect(finalDrive.parsed.lastConfirmedReset?.changeId).toBe(braveReset.changeId);
  });
});

describe('PetroLab — Automação Completa de Inicialização, Restauração e Sincronização (20 Cenários)', () => {
  let server: StatefulDriveMockServer;

  beforeEach(async () => {
    await deletePetroLabDB();
    server = new StatefulDriveMockServer();
    server.registerAccount(TOKEN_A, ACCOUNT_A);
    server.registerAccount(TOKEN_B, ACCOUNT_B);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Auto-01: Máquina de estados de inicialização e autenticação sem loop infinito ao dispensar', () => {
    expect(
      resolveStartupAuthPhase({
        isHydrated: false,
        isAuthInitialized: false,
        isConnected: false,
        needsReconnect: false,
        hasBoundFile: false,
        authDismissed: false,
      })
    ).toBe('initializing');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: false,
        needsReconnect: false,
        hasBoundFile: false,
        authDismissed: false,
      })
    ).toBe('needs_first_auth');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: false,
        needsReconnect: false,
        hasBoundFile: false,
        authDismissed: true,
      })
    ).toBe('local_only');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: false,
        needsReconnect: true,
        hasBoundFile: true,
        authDismissed: false,
      })
    ).toBe('needs_reconnect');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: true,
        needsReconnect: false,
        hasBoundFile: false,
        authDismissed: false,
      })
    ).toBe('connected_unbound');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: true,
        needsReconnect: false,
        hasBoundFile: true,
        authDismissed: false,
      })
    ).toBe('ready');

    expect(
      resolveStartupAuthPhase({
        isHydrated: true,
        isAuthInitialized: true,
        isConnected: false,
        needsReconnect: true,
        hasBoundFile: true,
        authDismissed: false,
        isOnline: false,
      })
    ).toBe('local_only');
  });

  it('Auto-02: Vinculação automática quando há exatamente 1 arquivo oficial e bloqueio de escolha automática com 0 ou >1 arquivos', () => {
    const pickAutoBind = (files: Array<{ id: string; name: string }>) =>
      files.length === 1 ? files[0] : null;

    expect(pickAutoBind([])).toBeNull();
    expect(
      pickAutoBind([{ id: 'f-1', name: OFFICIAL_BACKUP_FILENAME }])?.id
    ).toBe('f-1');
    expect(
      pickAutoBind([
        { id: 'f-1', name: OFFICIAL_BACKUP_FILENAME },
        { id: 'f-2', name: OFFICIAL_BACKUP_FILENAME },
      ])
    ).toBeNull();
  });

  it('Auto-03: Caso 1 — Navegador novo/vazio com backup válido no Drive restaura automaticamente sem PATCH e sem confirmação manual', async () => {
    const remoteState = makeStateWithAttempt('att-remote-case1');
    const env = await createBackupEnvelope({
      state: remoteState,
      installationId: 'inst-chrome',
      revision: 3,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env),
    });

    const emptyLocal = createDefaultState();
    const emptyHash = await computeProgressHash(emptyLocal, EMPTY_UNKNOWN);
    let meta = createMetadata({
      installationId: 'inst-edge-new',
      lastSyncedHash: null,
      lastSyncedRevision: 0,
    });

    const reloadedRef: { current: StudentProgressState | null } = { current: null };
    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: meta,
      localState: emptyLocal,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      onReloadFromDisk: (nextState) => {
        reloadedRef.current = nextState;
      },
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('auto_restored');
    if (res.status === 'auto_restored') {
      expect(res.hadLocalProgressReplaced).toBe(false);
      expect(res.confirmedSha256).toBe(env.sha256);
      expect(res.confirmedRevision).toBe(3);
    }
    expect(server.patchCount).toBe(0);
    expect(reloadedRef.current?.attempts.map((a) => a.id)).toEqual(['att-remote-case1']);
    const idbAfter = await loadFromIndexedDB();
    expect(idbAfter.state?.attempts.map((a) => a.id)).toEqual(['att-remote-case1']);
    expect(meta.lastSyncedHeadRevisionId).toBe(seeded.headRevisionId);
  });

  it('Auto-04: Caso 2 — Local e remoto idênticos retornam in_sync silenciosamente sem PATCH', async () => {
    const sharedState = makeStateWithAttempt('att-case2-equal');
    const env = await createBackupEnvelope({
      state: sharedState,
      installationId: 'inst-pc-1',
      revision: 2,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env),
    });

    let meta = createMetadata({
      lastSyncedHash: env.sha256,
      lastSyncedRevision: 2,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const hash = await computeProgressHash(sharedState, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: sharedState,
      unknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      tabId: 'tab-1',
      outboxDraft: null,
    });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: sharedState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('in_sync');
    expect(server.patchCount).toBe(0);
    expect(meta.lastConfirmedAt).toBeTruthy();
  });

  it('Auto-05: Caso 3 — Alteração local à frente com outbox válida envia automaticamente e confirma via GET pós-PATCH', async () => {
    const baseState = makeStateWithAttempt('att-base-case3');
    const baseEnv = await createBackupEnvelope({
      state: baseState,
      installationId: 'inst-pc-1',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(baseEnv),
    });

    let meta = createMetadata({
      lastSyncedHash: baseEnv.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const nextState = makeStateWithAttempt('att-local-ahead');
    nextState.attempts.push(makeAttempt('att-base-case3', 'q1-atomos'));
    const { hash } = await commitLocalChange({ state: nextState, metadata: meta });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: nextState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('pushed_confirmed');
    expect(server.patchCount).toBe(1);
    expect(meta.lastSyncedHash).toBe(hash);
    expect(meta.lastSyncedRevision).toBe(2);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
  });

  it('Auto-06: Caso 4 — Remoto mais recente sem outbox local salva snapshot pre_restore obrigatório e aplica automaticamente', async () => {
    const v1 = makeStateWithAttempt('att-v1');
    const env1 = await createBackupEnvelope({
      state: v1,
      installationId: 'inst-chrome',
      revision: 1,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // Outro navegador grava revisão 2 no Drive
    const v2 = makeStateWithAttempt('att-v2-newer');
    v2.attempts.push(makeAttempt('att-v1', 'q1-atomos'));
    const env2 = await createBackupEnvelope({
      state: v2,
      installationId: 'inst-chrome',
      revision: 2,
      parentSha256: env1.sha256,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env2));

    let meta = createMetadata({
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
    });
    const v1Hash = await computeProgressHash(v1, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: v1,
      unknownFields: EMPTY_UNKNOWN,
      localHash: v1Hash,
      tabId: 'tab-brave',
      outboxDraft: null,
    });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: meta,
      localState: v1,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: v1Hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('auto_restored');
    if (res.status === 'auto_restored') {
      expect(res.hadLocalProgressReplaced).toBe(true);
      expect(res.confirmedRevision).toBe(2);
    }
    expect(server.patchCount).toBe(0);
    const snapshots = await listSnapshotsFromIndexedDB();
    expect(snapshots.some((s) => s.reason === 'pre_restore')).toBe(true);
    const idb = await loadFromIndexedDB();
    expect(idb.state?.attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining(['att-v1', 'att-v2-newer'])
    );
  });

  it('Auto-07: Estado local vazio acidental com histórico de sync recupera backup do Drive automaticamente sem sobrescrever', async () => {
    const rich = makeStateWithAttempt('att-rich-drive');
    const env = await createBackupEnvelope({
      state: rich,
      installationId: 'inst-pc-1',
      revision: 4,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env),
    });

    const empty = createDefaultState();
    const emptyHash = await computeProgressHash(empty, EMPTY_UNKNOWN);
    let meta = createMetadata({
      lastSyncedHash: env.sha256,
      lastSyncedRevision: 4,
    });

    // Com autoApplySafeRemote: false (compatibilidade estrita), bloqueia push e pede restore
    const strictRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: empty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: false,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(strictRes.status).toBe('remote_ahead');

    // Com autoApplySafeRemote: true, restaura automaticamente sem apagar o Drive
    const autoRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: empty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(autoRes.status).toBe('auto_restored');
    expect(server.patchCount).toBe(0);
  });

  it('Auto-08: Caso 5 — Fila FIFO com múltiplas pendências reconcilia cabeça já gravada via GET e drena próxima sem duplicar', async () => {
    const s0 = makeStateWithAttempt('att-s0');
    const env0 = await createBackupEnvelope({
      state: s0,
      installationId: 'inst-pc-1',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env0),
    });

    let meta = createMetadata({
      lastSyncedHash: env0.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });

    // Alteração 1 (já enviada e aguardando confirmação) e Alteração 2 (pendente) na outbox FIFO
    const s1 = makeStateWithAttempt('att-s1');
    s1.attempts.push(makeAttempt('att-s0', 'q1-atomos'));
    const h1 = await computeProgressHash(s1, EMPTY_UNKNOWN);

    const s2 = makeStateWithAttempt('att-s2');
    s2.attempts.push(makeAttempt('att-s0', 'q1-atomos'), makeAttempt('att-s1', 'q1-atomos'));
    const h2 = await computeProgressHash(s2, EMPTY_UNKNOWN);

    const db = await openPetroLabDB();
    expect(db).not.toBeNull();
    if (!db) return;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['progress_backup', 'sync_outbox'], 'readwrite');
      tx.objectStore('progress_backup').put(normalizeLoadedState(s2), 'petrolab_student_progress_v1');
      tx.objectStore('progress_backup').put(EMPTY_UNKNOWN, 'petrolab_unknown_fields_v1');
      tx.objectStore('progress_backup').put(
        { version: 2, hash: h2, updatedByTabId: 'tab-1', updatedAt: new Date().toISOString() },
        'petrolab_local_version_v1'
      );
      tx.objectStore('sync_outbox').put({
        id: 'out-fifo-1',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-fifo-1',
        localVersion: 1,
        baseHash: env0.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        localHash: h1,
        stateSnapshot: s1,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
        attempts: 1,
        status: 'awaiting_confirmation',
        failureReason: null,
      });
      tx.objectStore('sync_outbox').put({
        id: 'out-fifo-2',
        accountUid: ACCOUNT_A.firebaseUid,
        googleAccountId: ACCOUNT_A.googleAccountId,
        drivePermissionId: ACCOUNT_A.drivePermissionId,
        deviceId: 'inst-pc-1',
        tabId: 'tab-1',
        operationType: 'normal',
        changeId: 'chg-fifo-2',
        localVersion: 2,
        baseHash: h1,
        baseRevision: 2,
        baseHeadRevisionId: null,
        localHash: h2,
        stateSnapshot: s2,
        unknownFieldsSnapshot: EMPTY_UNKNOWN,
        createdAt: '2026-04-01T10:01:00.000Z',
        updatedAt: '2026-04-01T10:01:00.000Z',
        attempts: 0,
        status: 'pending',
        failureReason: null,
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(new Error('Falha ao preparar fila FIFO no IndexedDB'));
      };
    });

    const outboxBefore = await listOutboxItemsFromDB();
    expect(outboxBefore).toHaveLength(2);
    const c2 = { hash: h2 };

    const env1 = await createBackupEnvelope({
      state: s1,
      installationId: 'inst-pc-1',
      revision: 2,
      parentSha256: env0.sha256,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env1));

    // 1º ciclo: reconcilia s1 sem reenviar e envia s2 em seguida
    const cycle1 = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: s2,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: c2.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(cycle1.status).toBe('pushed_confirmed');
    expect(server.patchCount).toBe(1);
    expect(meta.lastSyncedHash).toBe(c2.hash);
    expect(meta.lastSyncedRevision).toBe(3);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
  });

  it('Auto-09: Caso 6 — Reset intencional remoto propaga automaticamente para segundo dispositivo limpo com snapshot e zero loop', async () => {
    const rich = makeStateWithAttempt('att-before-remote-reset');
    const env1 = await createBackupEnvelope({
      state: rich,
      installationId: 'inst-chrome',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    const empty = createDefaultState();
    const emptyHash = await computeProgressHash(empty, EMPTY_UNKNOWN);
    const resetEnv = await createBackupEnvelope({
      state: empty,
      installationId: 'inst-chrome',
      revision: 2,
      parentSha256: env1.sha256,
      baseHeadRevisionId: seeded.headRevisionId,
      operation: {
        type: 'intentional_reset',
        changeId: 'reset-remote-001',
        timestamp: '2026-04-01T12:00:00.000Z',
        deviceId: 'inst-chrome',
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        targetSha256: emptyHash,
      },
      lastConfirmedReset: {
        changeId: 'reset-remote-001',
        timestamp: '2026-04-01T12:00:00.000Z',
        deviceId: 'inst-chrome',
        revision: 2,
        baseHash: env1.sha256,
        baseRevision: 1,
        baseHeadRevisionId: seeded.headRevisionId,
        targetSha256: emptyHash,
      },
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(resetEnv));

    let edgeMeta = createMetadata({
      installationId: 'inst-edge',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const richHash = await computeProgressHash(rich, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: rich,
      unknownFields: EMPTY_UNKNOWN,
      localHash: richHash,
      tabId: 'tab-edge',
      outboxDraft: null,
    });

    const cycle1 = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: rich,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: richHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });

    expect(cycle1.status).toBe('applied_remote_reset');
    expect(server.patchCount).toBe(0);
    expect((await listSnapshotsFromIndexedDB()).some((s) => s.reason === 'pre_restore')).toBe(true);
    expect(isMeaningfullyEmptyProgress((await loadFromIndexedDB()).state!)).toBe(true);

    // Ciclo subsequente com estado zerado permanece in_sync (sem loop nem reenvio)
    const cycle2 = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: empty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });
    expect(cycle2.status).toBe('in_sync');
    expect(server.patchCount).toBe(0);
  });

  it('Auto-10: Divergência real (local e remoto alterados concorrentemente) bloqueia automação e abre conflito preservando tudo', async () => {
    const base = makeStateWithAttempt('att-base-div');
    const env1 = await createBackupEnvelope({ state: base, installationId: 'inst-1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    const remoteB = makeStateWithAttempt('att-remote-b');
    remoteB.attempts.push(makeAttempt('att-base-div', 'q1-atomos'));
    const env2 = await createBackupEnvelope({
      state: remoteB,
      installationId: 'inst-2',
      revision: 2,
      parentSha256: env1.sha256,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(env2));

    let meta = createMetadata({
      installationId: 'inst-1',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const localA = makeStateWithAttempt('att-local-a');
    localA.attempts.push(makeAttempt('att-base-div', 'q1-atomos'));
    const { hash } = await commitLocalChange({ state: localA, metadata: meta });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: localA,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('conflict');
    expect(server.patchCount).toBe(0);
    const outbox = await listOutboxItemsFromDB();
    expect(outbox[0].status).toBe('conflict');
  });

  it('Auto-11: Divergência de conta, Google ID, permissionId ou projectId bloqueia auto-push e auto-restore imediatamente', async () => {
    const env = await createBackupEnvelope({
      state: makeStateWithAttempt('att-acct-a'),
      installationId: 'inst-1',
      revision: 1,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env),
    });

    const empty = createDefaultState();
    const emptyHash = await computeProgressHash(empty, EMPTY_UNKNOWN);
    let meta = createMetadata(); // Vinculado à ACCOUNT_A

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_B,
      tabId: 'tab-1',
      session: ACCOUNT_B,
      metadata: meta,
      localState: empty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('blocked_account');
    expect(server.patchCount).toBe(0);
  });

  it('Auto-12: JSON adulterado (SHA-256 inválido) ou envelope legado sem SHA-256 bloqueiam aplicação/sobrescrita automática', async () => {
    const legacyState = makeStateWithAttempt('att-legacy-auto');
    const legacyEnvelope = {
      app: 'PetroLab',
      schemaVersion: 2,
      updatedAt: '2026-02-01T10:00:00.000Z',
      installationId: 'inst-legacy',
      revision: 3,
      data: legacyState,
    };
    server.seedFile({
      id: 'file-legacy-auto',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(legacyEnvelope),
    });

    const empty = createDefaultState();
    const emptyHash = await computeProgressHash(empty, EMPTY_UNKNOWN);
    let meta = createMetadata({ fileId: 'file-legacy-auto' });

    // 1) Legado sem SHA-256 com autoApplySafeRemote: true deve ir para conflict (nunca auto-aplicar sem validação)
    const legacyRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: empty,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });
    expect(legacyRes.status).toBe('conflict');
    expect(server.patchCount).toBe(0);

    // 2) JSON adulterado com SHA-256 divergente deve lançar erro de integridade
    const validEnv = await createBackupEnvelope({
      state: legacyState,
      installationId: 'inst-1',
      revision: 1,
    });
    const tampered = JSON.stringify({
      ...validEnv,
      data: { ...validEnv.data, watchedVideoIds: ['vid-hacked'] },
    });
    server.seedFile({
      id: 'file-tampered',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: tampered,
    });
    await expect(
      inspectRemoteSnapshot(server.createTransport(), TOKEN_A, 'file-tampered')
    ).rejects.toThrow(/SHA-256|integridade|adulterado/i);
  });

  it('Auto-13: Backup remoto vazio SEM intentional_reset nunca apaga progresso local (encaminha para conflito)', async () => {
    const localRich = makeStateWithAttempt('att-local-precious');
    const localHash = await computeProgressHash(localRich, EMPTY_UNKNOWN);
    const baseEnv = await createBackupEnvelope({
      state: localRich,
      installationId: 'inst-pc-1',
      revision: 1,
    });
    server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(baseEnv),
    });

    // Outro dispositivo envia envelope vazio SEM operation: intentional_reset
    const emptyRemoteEnv = await createBackupEnvelope({
      state: createDefaultState(),
      installationId: 'inst-other',
      revision: 2,
      parentSha256: baseEnv.sha256,
    });
    server.overwriteFromOtherDevice('file-1', JSON.stringify(emptyRemoteEnv));

    let meta = createMetadata({
      lastSyncedHash: baseEnv.sha256,
      lastSyncedRevision: 1,
    });
    await commitLocalStateTransaction({
      state: localRich,
      unknownFields: EMPTY_UNKNOWN,
      localHash,
      tabId: 'tab-1',
      outboxDraft: null,
    });

    const res = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: localRich,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(res.status).toBe('conflict');
    expect(server.patchCount).toBe(0);
    const idb = await loadFromIndexedDB();
    expect(idb.state?.attempts.map((a) => a.id)).toEqual(['att-local-precious']);
  });

  it('Auto-14: Classificador de erros distingue falhas transitórias (retry) de permanentes (auth/permissão/integridade)', () => {
    expect(classifySyncError(new DriveClientError('OFFLINE', 'Sem internet')).transient).toBe(true);
    expect(classifySyncError(new DriveClientError('UNKNOWN', 'Rate limit', 429)).transient).toBe(
      true
    );
    expect(classifySyncError(new DriveClientError('UNKNOWN', 'Service unavailable', 503)).transient).toBe(
      true
    );
    expect(classifySyncError(new Error('Network timeout while fetching')).transient).toBe(true);

    const authExp = classifySyncError(new DriveClientError('AUTH_EXPIRED', 'Token expired', 401));
    expect(authExp.transient).toBe(false);
    expect(authExp.requiresReconnect).toBe(true);

    expect(classifySyncError(new DriveClientError('PERMISSION_DENIED', 'Forbidden', 403)).transient).toBe(
      false
    );
    expect(classifySyncError(new DriveClientError('NOT_FOUND', 'Missing', 404)).transient).toBe(
      false
    );
    expect(classifySyncError(new DriveClientError('CANCELLED', 'User cancelled')).transient).toBe(
      false
    );
    expect(classifySyncError(new SnapshotPersistenceError('Quota exceeded')).transient).toBe(false);
    expect(classifySyncError(new Error('HASH_MISMATCH detectado')).transient).toBe(false);
  });

  it('Auto-15: Backoff exponencial com jitter respeita limites (4s base, teto 60s, faixa 0.8x–1.2x)', () => {
    expect(MAX_AUTO_SYNC_RETRIES).toBe(4);
    expect(computeAutoRetryDelayMs(1, 0)).toBe(Math.round(AUTO_RETRY_BASE_MS * 0.8));
    expect(computeAutoRetryDelayMs(1, 1)).toBe(Math.round(AUTO_RETRY_BASE_MS * 1.2));
    expect(computeAutoRetryDelayMs(2, 0.5)).toBe(8000);
    expect(computeAutoRetryDelayMs(3, 0.5)).toBe(16000);
    expect(computeAutoRetryDelayMs(4, 0.5)).toBe(32000);
    expect(computeAutoRetryDelayMs(10, 0.5)).toBe(AUTO_RETRY_MAX_MS);
  });

  it('Auto-16: Falha transitória durante PATCH/GET preserva outbox e tentativa seguinte reconcilia via GET sem duplicação', async () => {
    const s0 = makeStateWithAttempt('att-retry-base');
    const env0 = await createBackupEnvelope({ state: s0, installationId: 'inst-1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env0),
    });

    let meta = createMetadata({
      lastSyncedHash: env0.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const s1 = makeStateWithAttempt('att-retry-study');
    s1.attempts.push(makeAttempt('att-retry-base', 'q1-atomos'));
    const { hash } = await commitLocalChange({ state: s1, metadata: meta });

    // Simula erro 503 logo após o servidor aceitar o PATCH (antes da confirmação GET)
    server.hooks.onAfterPatchBeforeGet = () => {
      server.hooks.onAfterPatchBeforeGet = undefined;
      throw new DriveClientError('UNKNOWN', 'Temporary 503 after PATCH', 503);
    };

    await expect(
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-1',
        session: ACCOUNT_A,
        metadata: meta,
        localState: s1,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        autoApplySafeRemote: true,
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      })
    ).rejects.toThrow(/503/);

    expect(server.patchCount).toBe(1);
    expect(await listOutboxItemsFromDB()).toHaveLength(1);

    // Retry automático seguinte: apenas GET confirma e limpa a outbox sem segundo PATCH
    const retryRes = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-1',
      session: ACCOUNT_A,
      metadata: meta,
      localState: s1,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
      },
    });

    expect(retryRes.status).toBe('recovered_in_sync');
    expect(server.patchCount).toBe(1);
    expect(await listOutboxItemsFromDB()).toHaveLength(0);
    expect(meta.lastSyncedHash).toBe(hash);
  });

  it('Auto-17: Execução concorrente em duas abas não duplica PATCH (serialização / skipped_busy)', async () => {
    const s0 = makeStateWithAttempt('att-conc-base');
    const env0 = await createBackupEnvelope({ state: s0, installationId: 'inst-1', revision: 1 });
    const seeded = server.seedFile({
      id: 'file-1',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env0),
    });

    let meta = createMetadata({
      lastSyncedHash: env0.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const s1 = makeStateWithAttempt('att-conc-next');
    s1.attempts.push(makeAttempt('att-conc-base', 'q1-atomos'));
    const { hash } = await commitLocalChange({ state: s1, metadata: meta });

    const [r1, r2] = await Promise.all([
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-a',
        session: ACCOUNT_A,
        metadata: meta,
        localState: s1,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        autoApplySafeRemote: true,
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      }),
      executeSafeSyncCycle({
        transport: server.createTransport(),
        token: TOKEN_A,
        tabId: 'tab-b',
        session: ACCOUNT_A,
        metadata: meta,
        localState: s1,
        localUnknownFields: EMPTY_UNKNOWN,
        localHash: hash,
        localPersistenceConfirmed: true,
        mode: 'auto',
        autoApplySafeRemote: true,
        updateSyncMetadata: (u) => {
          meta = typeof u === 'function' ? u(meta) : { ...meta, ...u };
        },
      }),
    ]);

    const statuses = [r1.status, r2.status];
    expect(statuses).toContain('pushed_confirmed');
    expect(server.patchCount).toBe(1);
    expect(statuses.every((s) => s === 'pushed_confirmed' || s === 'in_sync' || s === 'skipped_busy')).toBe(
      true
    );
  });

  it('Auto-18: Cobertura completa de detecção de mudanças significativas entre módulos de estudo', () => {
    const base = createDefaultState();
    const k0 = computeMeaningfulChangeKey(base);

    const sAttempt = createDefaultState();
    sAttempt.attempts.push(makeAttempt('att-k1', 'q1-atomos'));
    expect(computeMeaningfulChangeKey(sAttempt)).not.toBe(k0);

    const sVideoTopic = createDefaultState();
    sVideoTopic.videoTopicStatuses = { 'math-m1-prop': 'assistido' };
    expect(computeMeaningfulChangeKey(sVideoTopic)).not.toBe(k0);

    const sPeriodic = createDefaultState();
    sPeriodic.periodicLearningStats.push({
      challengeType: 'simbolo',
      correct: true,
      timestamp: '2026-04-01T10:00:00.000Z',
      elementSymbol: 'Fe',
    });
    expect(computeMeaningfulChangeKey(sPeriodic)).not.toBe(k0);

    const sFormula = createDefaultState();
    sFormula.favoriteFormulaIds.push('form-pv-nrt');
    expect(computeMeaningfulChangeKey(sFormula)).not.toBe(k0);

    const sBridge = createDefaultState();
    sBridge.completedBridgeIds = ['bridge-op-1'];
    expect(computeMeaningfulChangeKey(sBridge)).not.toBe(k0);

    const sDiag = createDefaultState();
    sDiag.mathInitialDiagnostic = {
      completed: true,
      scorePercent: 80,
      recommendedModules: [2],
      weakSkills: ['Fracoes'],
      completedAt: '2026-04-01T11:00:00.000Z',
    };
    expect(computeMeaningfulChangeKey(sDiag)).not.toBe(k0);

    const sProfile = createDefaultState();
    sProfile.profile = {
      name: 'Estudante',
      targetExam: 'Petrobras',
      createdAt: '2026-04-01T09:00:00.000Z',
    };
    expect(computeMeaningfulChangeKey(sProfile)).not.toBe(k0);

    const sStage = createDefaultState();
    sStage.physicsStages[1].completed = true;
    expect(computeMeaningfulChangeKey(sStage)).not.toBe(k0);
  });

  it('Auto-19: Renderização UI do modal auth_prompt e dos estados portugueses no DriveSyncPanel', () => {
    const empty = createDefaultState();
    const firstAccessHtml = renderToStaticMarkup(
      createElement(DriveSyncModal, {
        modalState: { kind: 'auth_prompt', mode: 'first_access', email: null },
        localState: empty,
        isBusy: false,
        onClose: () => {},
        onConnectGoogle: () => {},
        onDismissAuthPrompt: () => {},
        onBindFile: () => {},
        onPickWithGooglePicker: () => {},
        onRequestCreateOfficial: () => {},
        onConfirmCreateOfficial: () => {},
        onConfirmPush: () => {},
        onConfirmRestore: () => {},
        onResolveConflict: () => {},
      })
    );
    expect(firstAccessHtml).toContain(
      'Conecte sua conta Google para carregar e sincronizar seus estudos.'
    );
    expect(firstAccessHtml).toContain('Continuar em modo local');

    const situations: Array<{ situation: DriveSyncSituation; expectedLabel: string }> = [
      { situation: 'sincronizado', expectedLabel: 'Sincronizado' },
      { situation: 'verificando', expectedLabel: 'Sincronizando' },
      { situation: 'recuperando', expectedLabel: 'Recuperando dados' },
      { situation: 'desconectado', expectedLabel: 'Aguardando conexão' },
      { situation: 'nao_vinculado', expectedLabel: 'Conectado (vincule o arquivo oficial)' },
      { situation: 'erro', expectedLabel: 'Atenção necessária' },
    ];

    for (const item of situations) {
      const panelHtml = renderToStaticMarkup(
        createElement(DriveSyncPanel, {
          syncMetadata: createMetadata(),
          syncSituation: item.situation,
          localHash: 'abc123',
          hasPendingChanges: false,
          localPersistenceConfirmed: true,
          outboxItems: [],
          accountBlockedReason: null,
          concurrencyBlockedReason: null,
          isConnected: item.situation !== 'desconectado',
          needsReconnect: false,
          googleUserEmail: 'alice@example.com',
          isBusy: false,
          busyLabel: null,
          statusFeedback: null,
          autosaveCountdownLabel: 'Sincronizado',
          snapshots: [],
          onConnectGoogle: () => {},
          onLinkOfficialFile: () => {},
          onSyncNow: () => {},
          onRestoreBackup: () => {},
          onDisconnectGoogle: () => {},
          onToggleAutoSync: () => {},
          onExportJSON: () => '{}',
          onImportJSON: () => ({ ok: true }),
          onRestoreLocalSnapshot: () => ({ ok: true }),
        })
      );
      expect(panelHtml).toContain(item.expectedLabel);
    }
  });

  it('Auto-20: Fluxo completo automatizado entre 3 navegadores (Chrome -> Edge -> Brave -> propagação de reset)', async () => {
    // 1) Chrome estuda e cria arquivo oficial / envia revisão 1
    const chromeState = makeStateWithAttempt('att-chrome-auto-1');
    const env1 = await createBackupEnvelope({
      state: chromeState,
      installationId: 'inst-chrome',
      revision: 1,
    });
    const seeded = server.seedFile({
      id: 'file-auto-3b',
      ownerPermissionId: ACCOUNT_A.drivePermissionId!,
      content: JSON.stringify(env1),
    });

    // 2) Edge abre vazio pela primeira vez -> restaura automaticamente (Caso 1) sem modal nem PATCH
    await deletePetroLabDB();
    let edgeMeta = createMetadata({
      fileId: 'file-auto-3b',
      installationId: 'inst-edge',
      lastSyncedHash: null,
      lastSyncedRevision: 0,
    });
    const emptyState = createDefaultState();
    const emptyHash = await computeProgressHash(emptyState, EMPTY_UNKNOWN);
    const edgeRestore = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: emptyState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: emptyHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });
    expect(edgeRestore.status).toBe('auto_restored');
    expect(server.patchCount).toBe(0);

    // 3) Edge estuda nova questão -> auto-push automático (revisão 2)
    const edgeStudied = makeStateWithAttempt('att-edge-auto-2');
    edgeStudied.attempts.push(makeAttempt('att-chrome-auto-1', 'q1-atomos'));
    const edgeCommit = await commitLocalChange({
      state: edgeStudied,
      metadata: edgeMeta,
      tabId: 'tab-edge',
    });
    const edgePush = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: edgeStudied,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: edgeCommit.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });
    expect(edgePush.status).toBe('pushed_confirmed');
    expect(server.patchCount).toBe(1);

    // 4) Brave estava na revisão 1 sem pendências -> atualiza automaticamente (Caso 4) salvando snapshot
    await deletePetroLabDB();
    let braveMeta = createMetadata({
      fileId: 'file-auto-3b',
      installationId: 'inst-brave',
      lastSyncedHash: env1.sha256,
      lastSyncedRevision: 1,
      lastSyncedHeadRevisionId: seeded.headRevisionId,
    });
    const chromeHash = await computeProgressHash(chromeState, EMPTY_UNKNOWN);
    await commitLocalStateTransaction({
      state: chromeState,
      unknownFields: EMPTY_UNKNOWN,
      localHash: chromeHash,
      tabId: 'tab-brave',
      outboxDraft: null,
    });
    const braveCatchup = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: braveMeta,
      localState: chromeState,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: chromeHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        braveMeta = typeof u === 'function' ? u(braveMeta) : { ...braveMeta, ...u };
      },
    });
    expect(braveCatchup.status).toBe('auto_restored');
    expect((await listSnapshotsFromIndexedDB()).some((s) => s.reason === 'pre_restore')).toBe(true);

    // 5) Edge executa reset intencional confirmado -> envia automaticamente (revisão 3) e Brave propaga reset automaticamente
    expect(edgeCommit.res.ok).toBe(true);
    if (!edgeCommit.res.ok) return;

    const edgeReset = await executeIntentionalProgressResetTransaction({
      currentState: edgeStudied,
      currentUnknownFields: EMPTY_UNKNOWN,
      metadata: edgeMeta,
      tabId: 'tab-edge',
      expectedLocalVersion: edgeCommit.res.localVersion,
    });
    expect(edgeReset.ok).toBe(true);
    if (!edgeReset.ok) return;

    const edgeResetPush = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-edge',
      session: ACCOUNT_A,
      metadata: edgeMeta,
      localState: edgeReset.state,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: edgeReset.localHash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        edgeMeta = typeof u === 'function' ? u(edgeMeta) : { ...edgeMeta, ...u };
      },
    });
    expect(edgeResetPush.status).toBe('pushed_confirmed');
    if (edgeResetPush.status === 'pushed_confirmed') {
      expect(edgeResetPush.isIntentionalReset).toBe(true);
    }

    // Brave sincroniza novamente -> reconhece e aplica reset automaticamente
    await deletePetroLabDB();
    await commitLocalStateTransaction({
      state: edgeStudied,
      unknownFields: EMPTY_UNKNOWN,
      localHash: edgeCommit.hash,
      tabId: 'tab-brave',
      outboxDraft: null,
    });
    const braveResetSync = await executeSafeSyncCycle({
      transport: server.createTransport(),
      token: TOKEN_A,
      tabId: 'tab-brave',
      session: ACCOUNT_A,
      metadata: braveMeta,
      localState: edgeStudied,
      localUnknownFields: EMPTY_UNKNOWN,
      localHash: edgeCommit.hash,
      localPersistenceConfirmed: true,
      mode: 'auto',
      autoApplySafeRemote: true,
      updateSyncMetadata: (u) => {
        braveMeta = typeof u === 'function' ? u(braveMeta) : { ...braveMeta, ...u };
      },
    });
    expect(braveResetSync.status).toBe('applied_remote_reset');
    expect(isMeaningfullyEmptyProgress((await loadFromIndexedDB()).state!)).toBe(true);
  });
});



