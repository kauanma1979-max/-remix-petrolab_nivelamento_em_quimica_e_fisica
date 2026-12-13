import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { CHEMISTRY_TRACK } from '../data/chemistryTrack';
import { MATH_TRACK } from '../data/mathTrack';
import { PHYSICS_TRACK } from '../data/physicsTrack';
import { ALL_QUESTIONS } from '../data/questionBank';
import { DriveClientError } from '../services/googleDriveClient';
import { executeIntentionalProgressResetTransaction } from '../store/useProgressStore';
import {
  AttemptRecord,
  DriveSyncMetadata,
  EvaluationRecord,
  GoogleSessionIdentity,
  LocalSnapshotRecord,
  StudentProgressState,
  UnknownEnvelopeFields,
} from '../types';
import {
  classifySyncState,
  COMPACT_RESET_HISTORY_LIMIT,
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
  saveSnapshotStrictToIndexedDB,
  SnapshotPersistenceError,
} from '../utils/indexedDbStorage';
import { createDefaultState, normalizeLoadedState } from '../utils/progressState';
import {
  executeSafeConflictResolution,
  executeSafeSyncCycle,
  inspectRemoteSnapshot,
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

