import {
  DriveClientError,
  DriveFileSummary,
  DriveTransport,
  IncompleteRevisionPaginationError,
} from '../services/googleDriveClient';
import {
  DriveResetOperation,
  DriveResetRecord,
  DriveSyncMetadata,
  GoogleSessionIdentity,
  LocalSnapshotRecord,
  StudentProgressState,
  SyncConflictContext,
  SyncOutboxItem,
  SyncResolutionChoice,
  UnknownEnvelopeFields,
} from '../types';
import {
  classifySyncState,
  computeProgressHash,
  createBackupEnvelope,
  isMeaningfullyEmptyProgress,
  isResetChangeIdAcknowledged,
  mergeProgressStatesSafely,
  mergeUnknownEnvelopeFields,
  OFFICIAL_BACKUP_FILENAME,
  ParseEnvelopeResult,
  parseAndValidateBackupEnvelope,
  recordAcknowledgedReset,
  validateAccountBinding,
} from './driveSync';
import {
  clearOutboxItemsByIdsInDB,
  commitLocalStateTransaction,
  ensureSafetySnapshotInIndexedDB,
  hasSnapshotInIndexedDB,
  listOutboxItemsFromDB,
  loadFromIndexedDB,
  saveSnapshotStrictToIndexedDB,
  SnapshotPersistenceError,
  transitionOutboxStatusInDB,
} from './indexedDbStorage';
import { normalizeLoadedState } from './progressState';
import { canGuaranteeCrossTabMutex, runWithCrossTabLock } from './tabCoordinator';

export const MAX_AUTO_SYNC_RETRIES = 4;
export const AUTO_RETRY_BASE_MS = 4_000;
export const AUTO_RETRY_MAX_MS = 60_000;
export const VISIBILITY_SYNC_COOLDOWN_MS = 20_000;
export const BACKGROUND_POLL_MIN_INTERVAL_MS = 45_000;

export type SyncErrorCategory =
  | 'offline_or_network'
  | 'rate_limit_or_server'
  | 'busy_lock'
  | 'auth_expired'
  | 'permission_denied'
  | 'not_found'
  | 'cancelled'
  | 'integrity_or_schema'
  | 'snapshot_error'
  | 'permanent_other';

export interface SyncErrorClassification {
  transient: boolean;
  category: SyncErrorCategory;
  requiresReconnect: boolean;
  message: string;
}

export function classifySyncError(err: unknown): SyncErrorClassification {
  if (err instanceof SnapshotPersistenceError) {
    return {
      transient: false,
      category: 'snapshot_error',
      requiresReconnect: false,
      message: err.message,
    };
  }

  if (err instanceof DriveClientError) {
    if (err.code === 'CANCELLED') {
      return {
        transient: false,
        category: 'cancelled',
        requiresReconnect: false,
        message: err.message,
      };
    }
    if (err.code === 'AUTH_EXPIRED' || err.status === 401) {
      return {
        transient: false,
        category: 'auth_expired',
        requiresReconnect: true,
        message: err.message,
      };
    }
    if (err.code === 'PERMISSION_DENIED' || err.status === 403) {
      return {
        transient: false,
        category: 'permission_denied',
        requiresReconnect: false,
        message: err.message,
      };
    }
    if (err.code === 'NOT_FOUND' || err.status === 404) {
      return {
        transient: false,
        category: 'not_found',
        requiresReconnect: false,
        message: err.message,
      };
    }
    if (err.code === 'OFFLINE') {
      return {
        transient: true,
        category: 'offline_or_network',
        requiresReconnect: false,
        message: err.message,
      };
    }
    const status = err.status ?? 0;
    if (
      status === 408 ||
      status === 429 ||
      (status >= 500 && status <= 504) ||
      /timeout|timed out|network|fetch|temporar|429|500|502|503|504/i.test(err.message)
    ) {
      return {
        transient: true,
        category: 'rate_limit_or_server',
        requiresReconnect: false,
        message: err.message,
      };
    }
    return {
      transient: false,
      category: 'permanent_other',
      requiresReconnect: false,
      message: err.message,
    };
  }

  const msg = err instanceof Error ? err.message : String(err ?? 'Erro desconhecido na sincronização.');
  if (/SHA-256|INVALID_JSON|INVALID_SCHEMA|HASH_MISMATCH|adulterado|corrompido/i.test(msg)) {
    return {
      transient: false,
      category: 'integrity_or_schema',
      requiresReconnect: false,
      message: msg,
    };
  }
  if (/timeout|timed out|econnreset|network|failed to fetch|temporar|429|500|502|503|504/i.test(msg)) {
    return {
      transient: true,
      category: 'rate_limit_or_server',
      requiresReconnect: false,
      message: msg,
    };
  }

  return {
    transient: false,
    category: 'permanent_other',
    requiresReconnect: false,
    message: msg,
  };
}

export function computeAutoRetryDelayMs(
  attemptNumber: number,
  jitterRandom: number = Math.random()
): number {
  const safeAttempt = Math.max(1, Math.floor(attemptNumber));
  const raw = Math.min(AUTO_RETRY_MAX_MS, AUTO_RETRY_BASE_MS * Math.pow(2, safeAttempt - 1));
  const clampedRandom = Math.min(1, Math.max(0, Number.isFinite(jitterRandom) ? jitterRandom : 0.5));
  const jitterFactor = 0.8 + clampedRandom * 0.4;
  return Math.round(raw * jitterFactor);
}

export type StartupAuthPhase =
  | 'initializing'
  | 'needs_first_auth'
  | 'needs_reconnect'
  | 'connected_unbound'
  | 'ready'
  | 'local_only';

export function resolveStartupAuthPhase(params: {
  isHydrated: boolean;
  isAuthInitialized: boolean;
  isConnected: boolean;
  needsReconnect: boolean;
  hasBoundFile: boolean;
  authDismissed: boolean;
  isOnline?: boolean;
}): StartupAuthPhase {
  const {
    isHydrated,
    isAuthInitialized,
    isConnected,
    needsReconnect,
    hasBoundFile,
    authDismissed,
    isOnline = true,
  } = params;

  if (!isHydrated || !isAuthInitialized) return 'initializing';
  if (isConnected) return hasBoundFile ? 'ready' : 'connected_unbound';
  if (authDismissed || !isOnline) return 'local_only';
  if (needsReconnect || hasBoundFile) return 'needs_reconnect';
  return 'needs_first_auth';
}

export interface RemoteInspectionResult {
  meta: DriveFileSummary;
  parsed: Extract<ParseEnvelopeResult, { ok: true }>;
  rawText: string;
}

export interface IntermediateRevisionCheck {
  unexpectedOverwriteDetected: boolean;
  intermediateRevisionRecovered: boolean;
  unrecoverableIntermediateRevision: boolean;
  recoveredState: StudentProgressState | null;
  recoveredUnknownFields: UnknownEnvelopeFields | undefined;
  recoveredHash: string | null;
  recoveredRevision: number | null;
  reason?: string;
}

export async function inspectRemoteSnapshot(
  transport: DriveTransport,
  token: string,
  fileId: string
): Promise<RemoteInspectionResult> {
  const meta = await transport.getDriveFileMetadata(token, fileId);
  if (meta.trashed) {
    throw new DriveClientError(
      'NOT_FOUND',
      'O arquivo oficial vinculado está na lixeira do Google Drive.'
    );
  }
  const rawText = await transport.downloadDriveFileContent(token, fileId);
  const parsed = await parseAndValidateBackupEnvelope(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return { meta, parsed, rawText };
}

/**
 * Evidência complementar via files.revisions.list / files.revisions.get.
 * Não presume que toda revisão intermediária continuará disponível para download
 * (o Google Drive pode descartar revisões sem keepForever e possui teto de 200 protegidas).
 * Caso haja divergência sem recuperação possível da revisão intermediária,
 * interrompe o envio automático e encaminha para resolução segura de conflito.
 */
export async function investigateIntermediateRevisions(params: {
  transport: DriveTransport;
  token: string;
  fileId: string;
  baseHeadRevisionId: string | null | undefined;
  currentHeadRevisionId: string | null | undefined;
  expectedSha256: string;
}): Promise<IntermediateRevisionCheck> {
  const {
    transport,
    token,
    fileId,
    baseHeadRevisionId,
    currentHeadRevisionId,
    expectedSha256,
  } = params;

  if (!baseHeadRevisionId || !currentHeadRevisionId || baseHeadRevisionId === currentHeadRevisionId) {
    return {
      unexpectedOverwriteDetected: false,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: false,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
    };
  }

  let revisions;
  try {
    revisions = await transport.listDriveFileRevisions(token, fileId);
  } catch (err) {
    const incompleteMsg =
      err instanceof IncompleteRevisionPaginationError
        ? err.message
        : err instanceof DriveClientError
          ? `Consulta incompleta ao histórico complementar de revisões do Google Drive (${err.message}); não foi possível descartar escrita concorrente.`
          : 'Não foi possível consultar integralmente o histórico complementar de revisões do Google Drive para descartar escrita concorrente.';
    return {
      unexpectedOverwriteDetected: true,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: true,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
      reason: incompleteMsg,
    };
  }

  const baseIdx = revisions.findIndex((r) => r.id === baseHeadRevisionId);
  const headIdx = revisions.findIndex((r) => r.id === currentHeadRevisionId);

  if (baseIdx === -1) {
    // Somente com paginação completa sem erros interpretamos ausência no histórico como possível expurgo
    return {
      unexpectedOverwriteDetected: true,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: true,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
      reason:
        'A revisão base anterior não está mais disponível no histórico completo do Google Drive (possível expurgo de revisão intermediária). Sincronização automática interrompida para evitar perda de dados.',
    };
  }

  const between =
    headIdx > baseIdx ? revisions.slice(baseIdx + 1, headIdx) : revisions.slice(baseIdx + 1);

  if (between.length === 0) {
    return {
      unexpectedOverwriteDetected: false,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: false,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
    };
  }

  // Houve pelo menos uma revisão intermediária gravada entre a base lida e nosso PATCH!
  const latestIntermediate = between[between.length - 1];
  try {
    const rawRev = await transport.downloadDriveRevisionContent(
      token,
      fileId,
      latestIntermediate.id
    );
    const parsedRev = await parseAndValidateBackupEnvelope(rawRev);
    if (!parsedRev.ok) {
      return {
        unexpectedOverwriteDetected: true,
        intermediateRevisionRecovered: false,
        unrecoverableIntermediateRevision: true,
        recoveredState: null,
        recoveredUnknownFields: undefined,
        recoveredHash: null,
        recoveredRevision: null,
        reason:
          'Uma revisão intermediária concorrente foi detectada no Drive, mas seu conteúdo não passou na validação SHA-256/JSON.',
      };
    }

    if (parsedRev.sha256 === expectedSha256) {
      return {
        unexpectedOverwriteDetected: false,
        intermediateRevisionRecovered: true,
        unrecoverableIntermediateRevision: false,
        recoveredState: parsedRev.state,
        recoveredUnknownFields: parsedRev.unknownFields,
        recoveredHash: parsedRev.sha256,
        recoveredRevision: parsedRev.revision,
      };
    }

    return {
      unexpectedOverwriteDetected: true,
      intermediateRevisionRecovered: true,
      unrecoverableIntermediateRevision: false,
      recoveredState: parsedRev.state,
      recoveredUnknownFields: parsedRev.unknownFields,
      recoveredHash: parsedRev.sha256,
      recoveredRevision: parsedRev.revision,
      reason:
        'Outro dispositivo gravou uma revisão intermediária no Google Drive exatamente durante o envio. Ambas as versões foram preservadas para resolução segura.',
    };
  } catch {
    return {
      unexpectedOverwriteDetected: true,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: true,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
      reason:
        'Foi detectada uma revisão intermediária no Google Drive, mas ela já não está disponível para download. Envio automático interrompido com preservação local.',
    };
  }
}

export type PushConfirmedOutcome =
  | {
      ok: true;
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileId: string;
      fileName: string;
      confirmedOperation: DriveResetOperation | null;
      confirmedLastReset: DriveResetRecord | null;
    }
  | {
      ok: false;
      kind: 'conflict';
      context: SyncConflictContext;
      message: string;
    };

export async function executeConfirmedPatch(params: {
  transport: DriveTransport;
  token: string;
  fileId: string;
  fileName: string;
  stateToPush: StudentProgressState;
  unknownFieldsToPush: UnknownEnvelopeFields;
  metadata: DriveSyncMetadata;
  remoteBeforePatch: RemoteInspectionResult;
  nextRevision: number;
  outboxItem?: SyncOutboxItem | null;
  operation?: DriveResetOperation | null;
  lastConfirmedReset?: DriveResetRecord | null;
  keepalive?: boolean;
}): Promise<PushConfirmedOutcome> {
  const {
    transport,
    token,
    fileId,
    fileName,
    stateToPush,
    unknownFieldsToPush,
    metadata,
    remoteBeforePatch,
    nextRevision,
    outboxItem,
    operation,
    lastConfirmedReset,
    keepalive,
  } = params;

  const baseHeadRevisionId = remoteBeforePatch.meta.headRevisionId ?? null;
  const envelope = await createBackupEnvelope({
    state: stateToPush,
    installationId: metadata.installationId,
    revision: nextRevision,
    unknownFields: unknownFieldsToPush,
    parentSha256: remoteBeforePatch.parsed.sha256,
    baseHeadRevisionId,
    operation: operation ?? null,
    lastConfirmedReset: lastConfirmedReset ?? null,
  });
  const jsonText = JSON.stringify(envelope, null, 2);

  if (outboxItem) {
    await transitionOutboxStatusInDB(outboxItem.id, 'in_flight', {
      incrementAttempts: true,
      failureReason: null,
    });
  }

  let patchSummary: DriveFileSummary;
  try {
    patchSummary = await transport.updateOfficialBackupFile(token, fileId, jsonText, {
      keepalive,
    });
  } catch (err) {
    if (outboxItem) {
      const msg = err instanceof Error ? err.message : 'Falha na requisição PATCH.';
      await transitionOutboxStatusInDB(outboxItem.id, 'failed', {
        failureReason: msg,
      });
    }
    throw err;
  }

  if (outboxItem) {
    await transitionOutboxStatusInDB(outboxItem.id, 'awaiting_confirmation', {
      failureReason: null,
    });
  }

  // GET obrigatório pós-PATCH (sem cache) para confirmar SHA-256, version, headRevisionId e changeId reais
  const postGet = await inspectRemoteSnapshot(transport, token, fileId);
  const confirmedHeadRevisionId =
    postGet.meta.headRevisionId ?? patchSummary.headRevisionId ?? null;
  const confirmedServerVersion = postGet.meta.version ?? patchSummary.version ?? null;
  const confirmedAt = new Date().toISOString();

  const operationMismatch =
    Boolean(envelope.operation) &&
    (postGet.parsed.operation?.type !== envelope.operation?.type ||
      postGet.parsed.operation?.changeId !== envelope.operation?.changeId ||
      postGet.parsed.operation?.targetSha256 !== envelope.sha256);

  // 1) Se o GET posterior retornou hash, revisão ou changeId diferentes do enviado -> escrita concorrente ou falha de gravação
  if (
    postGet.parsed.sha256 !== envelope.sha256 ||
    postGet.parsed.revision !== envelope.revision ||
    operationMismatch
  ) {
    if (outboxItem) {
      await transitionOutboxStatusInDB(outboxItem.id, 'conflict', {
        failureReason:
          'O GET posterior ao PATCH retornou conteúdo ou changeId divergente do enviado (escrita concorrente ou confirmação inconsistente).',
      });
    }
    const revEvidence = await investigateIntermediateRevisions({
      transport,
      token,
      fileId,
      baseHeadRevisionId,
      currentHeadRevisionId: confirmedHeadRevisionId,
      expectedSha256: envelope.sha256,
    });

    return {
      ok: false,
      kind: 'conflict',
      message:
        'A confirmação pós-PATCH detectou que o arquivo no Google Drive possui conteúdo diferente do enviado.',
      context: {
        status: 'conflict',
        fileId,
        fileName: postGet.meta.name || fileName,
        localHash: envelope.sha256,
        remoteHash: postGet.parsed.sha256,
        remoteRevision: postGet.parsed.revision,
        remoteUpdatedAt: postGet.parsed.updatedAt ?? postGet.meta.modifiedTime ?? null,
        remoteHeadRevisionId: confirmedHeadRevisionId,
        remoteServerVersion: confirmedServerVersion,
        remoteState: postGet.parsed.state,
        remoteUnknownFields: postGet.parsed.unknownFields,
        lastSyncedHash: metadata.lastSyncedHash,
        lastSyncedRevision: metadata.lastSyncedRevision,
        intermediateRevisionRecovered: revEvidence.intermediateRevisionRecovered,
        unrecoverableIntermediateRevision: revEvidence.unrecoverableIntermediateRevision,
        remoteIntentionalReset: postGet.parsed.operation ?? postGet.parsed.lastConfirmedReset ?? null,
        conflictReason:
          revEvidence.reason ??
          'Divergência detectada no GET posterior ao PATCH entre o hash/changeId enviado e o confirmado no Google Drive.',
      },
    };
  }

  // 2) Evidência complementar: verifica se alguma revisão intermediária foi sobrescrita na janela entre GET e PATCH
  if (baseHeadRevisionId && confirmedHeadRevisionId) {
    const revCheck = await investigateIntermediateRevisions({
      transport,
      token,
      fileId,
      baseHeadRevisionId,
      currentHeadRevisionId: confirmedHeadRevisionId,
      expectedSha256: envelope.sha256,
    });

    if (revCheck.unexpectedOverwriteDetected) {
      if (outboxItem) {
        await transitionOutboxStatusInDB(outboxItem.id, 'conflict', {
          failureReason:
            revCheck.reason ??
            'Revisão intermediária concorrente detectada após o PATCH.',
        });
      }
      return {
        ok: false,
        kind: 'conflict',
        message:
          revCheck.reason ??
          'Outra atualização ocorreu durante o envio; resolução manual necessária para evitar perda.',
        context: {
          status: 'conflict',
          fileId,
          fileName: postGet.meta.name || fileName,
          localHash: envelope.sha256,
          remoteHash: revCheck.recoveredHash ?? postGet.parsed.sha256,
          remoteRevision: revCheck.recoveredRevision ?? postGet.parsed.revision,
          remoteUpdatedAt: postGet.parsed.updatedAt ?? postGet.meta.modifiedTime ?? null,
          remoteHeadRevisionId: confirmedHeadRevisionId,
          remoteServerVersion: confirmedServerVersion,
          remoteState: revCheck.recoveredState ?? postGet.parsed.state,
          remoteUnknownFields: revCheck.recoveredUnknownFields ?? postGet.parsed.unknownFields,
          lastSyncedHash: metadata.lastSyncedHash,
          lastSyncedRevision: metadata.lastSyncedRevision,
          intermediateRevisionRecovered: revCheck.intermediateRevisionRecovered,
          unrecoverableIntermediateRevision: revCheck.unrecoverableIntermediateRevision,
          conflictReason: revCheck.reason,
        },
      };
    }
  }

  return {
    ok: true,
    confirmedSha256: postGet.parsed.sha256,
    confirmedRevision: postGet.parsed.revision,
    confirmedHeadRevisionId,
    confirmedServerVersion,
    confirmedAt,
    remoteUpdatedAt: postGet.parsed.updatedAt ?? postGet.meta.modifiedTime ?? confirmedAt,
    fileId: postGet.meta.id || fileId,
    fileName: postGet.meta.name || fileName || OFFICIAL_BACKUP_FILENAME,
    confirmedOperation: postGet.parsed.operation,
    confirmedLastReset: postGet.parsed.lastConfirmedReset,
  };
}

export type OutboxReconcileResult =
  | { kind: 'none' }
  | {
      kind: 'reconciled_head';
      confirmedItem: SyncOutboxItem;
      nextMetadata: DriveSyncMetadata;
      remainingActiveOutbox: SyncOutboxItem[];
    }
  | {
      kind: 'ambiguous_conflict';
      reason: string;
    };

/**
 * Reconcilia em ordem causal estrita (da operação mais antiga para a mais nova)
 * operações pendentes/in_flight/awaiting_confirmation/failed que já foram gravadas no Drive,
 * exigindo prova por SHA-256 + linhagem (parentSha256) + revisão + deviceId/changeId,
 * sem remover operações posteriores não confirmadas e encaminhando ambiguidades para conflito.
 */
async function reconcileOutboxWithRemote(params: {
  activeOutbox: SyncOutboxItem[];
  remote: RemoteInspectionResult;
  metadata: DriveSyncMetadata;
  onOutboxChanged?: (items: SyncOutboxItem[]) => void;
}): Promise<OutboxReconcileResult> {
  const { activeOutbox, remote, metadata, onOutboxChanged } = params;
  if (activeOutbox.length === 0) return { kind: 'none' };

  const head = activeOutbox[0];
  if (head.status === 'conflict' || head.status === 'blocked_account_mismatch') {
    return { kind: 'none' };
  }

  const remoteSha = remote.parsed.sha256;
  const matchingItems = activeOutbox.filter((item) => item.localHash === remoteSha);

  // Se uma operação POSTERIOR na fila bate com o remoto enquanto a anterior (head) ainda não foi confirmada,
  // nunca ultrapassar nem ignorar a operação anterior -> conflito seguro preservando toda a fila.
  if (head.localHash !== remoteSha) {
    if (matchingItems.length > 0) {
      return {
        kind: 'ambiguous_conflict',
        reason:
          'Uma operação posterior da outbox coincide com o estado no Google Drive enquanto uma operação anterior ainda não foi confirmada. Fila preservada para decisão segura.',
      };
    }
    return { kind: 'none' };
  }

  // head.localHash === remoteSha -> validar prova de identidade/linhagem sem depender apenas do hash em caso de ambiguidade
  if (head.operationType === 'intentional_reset') {
    const resetMatches =
      remote.parsed.hasIntegrityHash &&
      remote.parsed.operation?.type === 'intentional_reset' &&
      remote.parsed.operation.changeId === head.changeId &&
      remote.parsed.operation.targetSha256 === head.localHash &&
      remote.parsed.revision > head.baseRevision &&
      (!head.baseHash || !remote.parsed.parentSha256 || remote.parsed.parentSha256 === head.baseHash) &&
      (!remote.parsed.installationId || remote.parsed.installationId === head.deviceId);

    if (!resetMatches) {
      return {
        kind: 'ambiguous_conflict',
        reason:
          'O estado remoto coincide em hash com um reset intencional pendente, mas changeId, revisão ou linhagem não confirmam a mesma operação. Conflito sinalizado sem remover a fila.',
      };
    }
  } else {
    if (remote.parsed.operation?.type === 'intentional_reset') {
      return {
        kind: 'ambiguous_conflict',
        reason:
          'O Google Drive contém uma operação intentional_reset enquanto a fila local possui operação normal com mesmo hash.',
      };
    }

    if (matchingItems.length > 1) {
      return {
        kind: 'ambiguous_conflict',
        reason:
          'Múltiplas operações pendentes na outbox possuem o mesmo hash SHA-256; não foi possível determinar com segurança qual operação foi efetivada no Google Drive.',
      };
    }

    const wasAttemptedOrSingle =
      activeOutbox.length === 1 ||
      head.attempts >= 1 ||
      head.status === 'in_flight' ||
      head.status === 'awaiting_confirmation' ||
      head.status === 'failed';

    const lineageMatches =
      !head.baseHash ||
      !remote.parsed.parentSha256 ||
      remote.parsed.parentSha256 === head.baseHash;

    const deviceMatches =
      !remote.parsed.installationId || remote.parsed.installationId === head.deviceId;

    const revisionAdvanced =
      activeOutbox.length === 1
        ? head.baseRevision === 0 || remote.parsed.revision >= head.baseRevision
        : remote.parsed.revision > head.baseRevision;

    if (!wasAttemptedOrSingle || !lineageMatches || !deviceMatches || !revisionAdvanced) {
      if (activeOutbox.length > 1) {
        return {
          kind: 'ambiguous_conflict',
          reason:
            'O estado remoto possui o mesmo SHA-256 de uma operação anterior pendente, porém sem comprovação inequívoca de envio/linhagem antes de operações posteriores. Fila preservada em conflito.',
        };
      }
      return { kind: 'none' };
    }
  }

  // Comprovado: somente head foi efetivada no Google Drive -> confirmar metadados e remover somente head
  await clearOutboxItemsByIdsInDB([head.id]);
  const allAfterClear = await listOutboxItemsFromDB();
  onOutboxChanged?.(allAfterClear);

  const remainingActiveOutbox = allAfterClear.filter(
    (item) =>
      item.status === 'pending' ||
      item.status === 'in_flight' ||
      item.status === 'awaiting_confirmation' ||
      item.status === 'failed' ||
      item.status === 'conflict'
  );

  const confirmedAt = new Date().toISOString();
  const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
    ? { ...remote.parsed.operation, revision: remote.parsed.revision }
    : (remote.parsed.lastConfirmedReset ?? null);
  const resetPatch = remoteResetRecord
    ? recordAcknowledgedReset(metadata, remoteResetRecord)
    : {};

  const nextMetadata: DriveSyncMetadata = {
    ...metadata,
    fileName: remote.meta.name || metadata.fileName || OFFICIAL_BACKUP_FILENAME,
    lastSyncedHash: remote.parsed.sha256,
    lastSyncedRevision: remote.parsed.revision,
    lastSyncedAt: confirmedAt,
    lastSyncedHeadRevisionId: remote.meta.headRevisionId ?? null,
    lastSyncedServerVersion: remote.meta.version ?? null,
    lastConfirmedAt: confirmedAt,
    lastRemoteHash: remote.parsed.sha256,
    lastRemoteRevision: remote.parsed.revision,
    lastRemoteUpdatedAt: remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
    lastRemoteHeadRevisionId: remote.meta.headRevisionId ?? null,
    lastRemoteServerVersion: remote.meta.version ?? null,
    ...resetPatch,
    lastError: null,
  };

  return {
    kind: 'reconciled_head',
    confirmedItem: head,
    nextMetadata,
    remainingActiveOutbox,
  };
}

export type SyncCycleResult =
  | { status: 'skipped_busy'; reason: string }
  | { status: 'blocked_concurrency'; reason: string }
  | { status: 'blocked_local_persistence'; message: string }
  | { status: 'blocked_account'; reason: string; message: string }
  | {
      status: 'in_sync' | 'recovered_in_sync';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileName: string;
      remainingOutboxCount?: number;
    }
  | {
      status: 'applied_remote_reset';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileName: string;
      resetChangeId: string;
      localVersion: number;
      appliedState?: StudentProgressState;
    }
  | {
      status: 'auto_restored';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileName: string;
      localVersion: number;
      hadLocalProgressReplaced: boolean;
      appliedState: StudentProgressState;
    }
  | {
      status: 'pushed_confirmed';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileName: string;
      lockMechanism: 'web_locks' | 'indexeddb_lease';
      isIntentionalReset?: boolean;
      remainingOutboxCount?: number;
    }
  | {
      status: 'needs_push_confirm';
      fileId: string;
      fileName: string;
      nextRevision: number;
      remote: RemoteInspectionResult;
      isIntentionalReset?: boolean;
    }
  | {
      status: 'remote_ahead';
      fileId: string;
      fileName: string;
      remote: RemoteInspectionResult;
      blockedEmptyLocalPush?: boolean;
    }
  | {
      status: 'conflict';
      context: SyncConflictContext;
      message?: string;
    };

export async function executeSafeSyncCycle(params: {
  transport: DriveTransport;
  token: string;
  tabId: string;
  session: GoogleSessionIdentity | null;
  metadata: DriveSyncMetadata;
  localState: StudentProgressState;
  localUnknownFields: UnknownEnvelopeFields;
  localHash: string;
  localPersistenceConfirmed: boolean;
  mode: 'auto' | 'manual';
  openConfirmOnPush?: boolean;
  autoApplySafeRemote?: boolean;
  saveLocalSnapshot?: (
    reason: LocalSnapshotRecord['reason'],
    targetState?: StudentProgressState
  ) => Promise<LocalSnapshotRecord>;
  updateSyncMetadata: (
    updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
  ) => void;
  onOutboxChanged?: (items: SyncOutboxItem[]) => void;
  onReloadFromDisk?: (
    state: StudentProgressState,
    unknownFields: UnknownEnvelopeFields,
    localVersion?: number
  ) => void;
}): Promise<SyncCycleResult> {
  const {
    transport,
    token,
    tabId,
    session,
    metadata,
    localState,
    localUnknownFields,
    localHash,
    localPersistenceConfirmed,
    mode,
    openConfirmOnPush = false,
    autoApplySafeRemote = false,
    saveLocalSnapshot,
    updateSyncMetadata,
    onOutboxChanged,
    onReloadFromDisk,
  } = params;

  if (!localPersistenceConfirmed) {
    return {
      status: 'blocked_local_persistence',
      message:
        'Sincronização suspensa: a persistência local no IndexedDB ainda não foi confirmada.',
    };
  }

  if (mode === 'auto' && !canGuaranteeCrossTabMutex()) {
    return {
      status: 'blocked_concurrency',
      reason:
        'Sincronização automática suspensa: o navegador não oferece Web Locks nem IndexedDB para coordenação segura entre abas.',
    };
  }

  const persistSafetySnapshot = async (
    reason: LocalSnapshotRecord['reason'],
    targetState: StudentProgressState,
    targetHash: string
  ): Promise<LocalSnapshotRecord> => {
    if (saveLocalSnapshot) {
      return saveLocalSnapshot(reason, targetState);
    }
    return ensureSafetySnapshotInIndexedDB({
      reason,
      hash: targetHash,
      state: targetState,
    });
  };

  const lockOutcome = await runWithCrossTabLock<SyncCycleResult>({
    lockName: 'petrolab_drive_sync_lock',
    tabId,
    ttlMs: 35_000,
    waitTimeoutMs: mode === 'manual' ? 6_000 : 1_500,
    task: async () => {
      // Recarrega estado e outbox mais recentes do IndexedDB após adquirir a trava entre abas
      const [idbSnapshot, allOutbox] = await Promise.all([
        loadFromIndexedDB(),
        listOutboxItemsFromDB(),
      ]);

      let activeOutbox = allOutbox.filter(
        (item) =>
          item.status === 'pending' ||
          item.status === 'in_flight' ||
          item.status === 'awaiting_confirmation' ||
          item.status === 'failed' ||
          item.status === 'conflict'
      );

      let workingMetadata: DriveSyncMetadata = metadata;
      const applyMetadataUpdate = (
        patch: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
      ) => {
        workingMetadata =
          typeof patch === 'function' ? patch(workingMetadata) : { ...workingMetadata, ...patch };
        updateSyncMetadata(patch);
      };

      // Validação estrita de identidade Google + UID Firebase + projectId + fileId + todos os itens da outbox
      const binding = validateAccountBinding({
        session,
        metadata: workingMetadata,
        outboxItems: allOutbox,
        expectedFileId: workingMetadata.fileId,
      });

      if (!binding.allowed) {
        if (binding.reason === 'ACCOUNT_MISMATCH') {
          for (const item of activeOutbox) {
            if (
              (item.accountUid && item.accountUid !== session?.firebaseUid) ||
              (item.googleAccountId && item.googleAccountId !== session?.googleAccountId) ||
              (item.drivePermissionId && item.drivePermissionId !== session?.drivePermissionId)
            ) {
              await transitionOutboxStatusInDB(item.id, 'blocked_account_mismatch', {
                failureReason: binding.message,
              });
            }
          }
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'blocked_account',
          reason: binding.reason,
          message: binding.message,
        };
      }

      const fileId = workingMetadata.fileId!;
      const remote = await inspectRemoteSnapshot(transport, token, fileId);
      const remoteHeadRevisionId = remote.meta.headRevisionId ?? null;
      const remoteServerVersion = remote.meta.version ?? null;
      const remoteUpdatedAt = remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null;

      const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
        ? {
            ...remote.parsed.operation,
            revision: remote.parsed.revision,
          }
        : (remote.parsed.lastConfirmedReset ?? null);

      const remoteResetPatch = remoteResetRecord
        ? recordAcknowledgedReset(workingMetadata, remoteResetRecord)
        : {};

      applyMetadataUpdate({
        fileId,
        fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
        lastRemoteHash: remote.parsed.sha256,
        lastRemoteRevision: remote.parsed.revision,
        lastRemoteUpdatedAt: remoteUpdatedAt,
        lastRemoteHeadRevisionId: remoteHeadRevisionId,
        lastRemoteServerVersion: remoteServerVersion,
        lastError: null,
      });

      // Antes de selecionar a próxima operação, reconcilia operações anteriores já efetivadas no Drive (em ordem causal)
      let reconciledAny = false;
      const reconcileRes = await reconcileOutboxWithRemote({
        activeOutbox,
        remote,
        metadata: workingMetadata,
        onOutboxChanged,
      });

      if (reconcileRes.kind === 'ambiguous_conflict') {
        const headForConflict = activeOutbox[0];
        if (headForConflict) {
          await transitionOutboxStatusInDB(headForConflict.id, 'conflict', {
            failureReason: reconcileRes.reason,
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        const fallbackHash = headForConflict?.localHash ?? localHash;
        return {
          status: 'conflict',
          message: reconcileRes.reason,
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName,
            localHash: fallbackHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason: reconcileRes.reason,
          },
        };
      }

      if (reconcileRes.kind === 'reconciled_head') {
        reconciledAny = true;
        applyMetadataUpdate(reconcileRes.nextMetadata);
        activeOutbox = reconcileRes.remainingActiveOutbox;
      }

      // Seleciona operação respeitando ordem causal: intentional_reset pendente antes de alterações posteriores, e ordem FIFO estrita nos demais casos
      const pendingResetItem =
        activeOutbox.find((item) => item.operationType === 'intentional_reset') ?? null;
      const currentOutboxItem = pendingResetItem ?? activeOutbox[0] ?? null;

      const effectiveState = pendingResetItem
        ? pendingResetItem.stateSnapshot
        : currentOutboxItem
          ? currentOutboxItem.stateSnapshot
          : (idbSnapshot.state ?? localState);
      const effectiveUnknown = pendingResetItem
        ? pendingResetItem.unknownFieldsSnapshot
        : currentOutboxItem
          ? currentOutboxItem.unknownFieldsSnapshot
          : (idbSnapshot.unknownFields ?? localUnknownFields);

      if (idbSnapshot.state && onReloadFromDisk && !(pendingResetItem && activeOutbox.length > 1)) {
        onReloadFromDisk(idbSnapshot.state, effectiveUnknown, idbSnapshot.versionMeta?.version);
      }

      const effectiveHash = pendingResetItem
        ? pendingResetItem.localHash
        : currentOutboxItem
          ? currentOutboxItem.localHash
          : localHash && !idbSnapshot.state
            ? localHash
            : await computeProgressHash(effectiveState, effectiveUnknown);

      // Se não há mais itens na fila e o estado local coincide com o remoto -> sincronizado / recuperado
      if (activeOutbox.length === 0 && effectiveHash === remote.parsed.sha256) {
        const confirmedAt = new Date().toISOString();
        applyMetadataUpdate({
          lastSyncedHash: remote.parsed.sha256,
          lastSyncedRevision: remote.parsed.revision,
          lastSyncedAt: confirmedAt,
          lastSyncedHeadRevisionId: remoteHeadRevisionId,
          lastSyncedServerVersion: remoteServerVersion,
          lastConfirmedAt: confirmedAt,
          ...remoteResetPatch,
          lastError: null,
        });

        return {
          status: reconciledAny ? 'recovered_in_sync' : 'in_sync',
          confirmedSha256: remote.parsed.sha256,
          confirmedRevision: remote.parsed.revision,
          confirmedHeadRevisionId: remoteHeadRevisionId,
          confirmedServerVersion: remoteServerVersion,
          confirmedAt,
          remoteUpdatedAt,
          fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
        };
      }

      const localEmpty = isMeaningfullyEmptyProgress(effectiveState);
      const remoteEmpty = isMeaningfullyEmptyProgress(remote.parsed.state);
      const isLocalIntentionalReset = currentOutboxItem?.operationType === 'intentional_reset';

      // Se havia item marcado em conflito anteriormente, nunca auto-envia
      if (currentOutboxItem?.status === 'conflict') {
        return {
          status: 'conflict',
          message:
            currentOutboxItem.failureReason ??
            'Há uma pendência em conflito aguardando escolha segura.',
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || metadata.fileName,
            localHash: effectiveHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: metadata.lastSyncedHash,
            lastSyncedRevision: metadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason: currentOutboxItem.failureReason ?? undefined,
          },
        };
      }

      const comparison = classifySyncState({
        fileId,
        localHash: effectiveHash,
        localIsEmpty: localEmpty,
        lastSyncedHash: workingMetadata.lastSyncedHash,
        lastSyncedRevision: workingMetadata.lastSyncedRevision,
        remoteHash: remote.parsed.sha256,
        remoteRevision: remote.parsed.revision,
        remoteIsEmpty: remoteEmpty,
        remoteParentSha256: remote.parsed.parentSha256,
      });

      // Proteção para envelopes legados sem assinatura SHA-256 original:
      // Nunca gravar automaticamente por cima nem auto-aplicar sem validação explícita do usuário.
      if (!remote.parsed.hasIntegrityHash && (comparison !== 'remote_ahead' || autoApplySafeRemote)) {
        const legacyReason =
          'O backup remoto no Google Drive usa formato legado sem assinatura SHA-256 original. A operação automática foi bloqueada; valide os dados e conclua a migração segura manualmente.';
        if (currentOutboxItem) {
          await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
            failureReason: legacyReason,
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'conflict',
          message: legacyReason,
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName,
            localHash: effectiveHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason: legacyReason,
          },
        };
      }

      const isRemoteResetAcknowledged = remoteResetRecord
        ? isResetChangeIdAcknowledged(workingMetadata, remoteResetRecord.changeId)
        : true;

      // Proteção contra ressurreição de dados por dispositivo que ficou offline antes de um reset remoto
      const devicePredatesRemoteReset = Boolean(
        remoteResetRecord &&
          !isRemoteResetAcknowledged &&
          (workingMetadata.lastSyncedHash === null ||
            workingMetadata.lastSyncedRevision < remoteResetRecord.revision ||
            (currentOutboxItem && currentOutboxItem.baseRevision < remoteResetRecord.revision))
      );

      const hasActiveLocalOutbox = Boolean(
        currentOutboxItem &&
          (currentOutboxItem.status === 'pending' ||
            currentOutboxItem.status === 'in_flight' ||
            currentOutboxItem.status === 'awaiting_confirmation' ||
            currentOutboxItem.status === 'failed')
      );

      // Se um dispositivo offline possui progresso/alterações locais anteriores a um reset remoto ainda não reconhecido,
      // NUNCA reenviar automaticamente o progresso antigo: preservar snapshot local e exigir decisão explícita em conflito.
      if (
        devicePredatesRemoteReset &&
        remoteResetRecord &&
        !localEmpty &&
        (hasActiveLocalOutbox || comparison === 'local_ahead' || comparison === 'conflict')
      ) {
        const conflictReason =
          'Um reset intencional foi confirmado no Google Drive em outro dispositivo enquanto este computador estava offline ou possuía dados locais não sincronizados. O reenvio automático foi bloqueado para evitar ressurreição de progresso antigo.';
        await persistSafetySnapshot('pre_restore', effectiveState, effectiveHash);
        if (currentOutboxItem) {
          await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
            failureReason: conflictReason,
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'conflict',
          message: conflictReason,
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName,
            localHash: effectiveHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason,
          },
        };
      }

      // Propagação multidispositivo automática e segura: outro navegador sem alterações locais reconhece
      // o intentional_reset confirmado no Drive, salva snapshot local obrigatório e aplica o reset sem loop.
      if (
        remote.parsed.operation?.type === 'intentional_reset' &&
        !isRemoteResetAcknowledged &&
        !hasActiveLocalOutbox &&
        comparison === 'remote_ahead'
      ) {
        if (!localEmpty) {
          await persistSafetySnapshot('pre_restore', effectiveState, effectiveHash);
        }

        const normalizedResetState = normalizeLoadedState(remote.parsed.state);
        const commitRes = await commitLocalStateTransaction({
          state: normalizedResetState,
          unknownFields: remote.parsed.unknownFields,
          localHash: remote.parsed.sha256,
          tabId,
          expectedLocalVersion: idbSnapshot.versionMeta?.version,
          outboxDraft: null,
        });

        if (!commitRes.ok) {
          return {
            status: 'blocked_local_persistence',
            message:
              'Falha ao aplicar o reset intencional remoto no IndexedDB local; dados locais anteriores preservados.',
          };
        }

        if (activeOutbox.length > 0) {
          await clearOutboxItemsByIdsInDB(activeOutbox.map((i) => i.id));
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }

        onReloadFromDisk?.(
          normalizedResetState,
          remote.parsed.unknownFields,
          commitRes.localVersion
        );

        const confirmedAt = new Date().toISOString();
        applyMetadataUpdate({
          fileId,
          fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
          lastSyncedHash: remote.parsed.sha256,
          lastSyncedRevision: remote.parsed.revision,
          lastSyncedAt: confirmedAt,
          lastSyncedHeadRevisionId: remoteHeadRevisionId,
          lastSyncedServerVersion: remoteServerVersion,
          lastConfirmedAt: confirmedAt,
          lastRemoteHash: remote.parsed.sha256,
          lastRemoteRevision: remote.parsed.revision,
          lastRemoteUpdatedAt: remoteUpdatedAt,
          lastRemoteHeadRevisionId: remoteHeadRevisionId,
          lastRemoteServerVersion: remoteServerVersion,
          ...remoteResetPatch,
          lastError: null,
        });

        return {
          status: 'applied_remote_reset',
          confirmedSha256: remote.parsed.sha256,
          confirmedRevision: remote.parsed.revision,
          confirmedHeadRevisionId: remoteHeadRevisionId,
          confirmedServerVersion: remoteServerVersion,
          confirmedAt,
          remoteUpdatedAt,
          fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
          resetChangeId: remote.parsed.operation.changeId,
          localVersion: commitRes.localVersion,
          appliedState: normalizedResetState,
        };
      }

      // Se a base remota mudou na cabeça (headRevisionId) desde o último sync e temos alterações locais não confirmadas, trata como conflito
      const headChangedUnexpectedly =
        Boolean(workingMetadata.lastSyncedHeadRevisionId) &&
        Boolean(remoteHeadRevisionId) &&
        workingMetadata.lastSyncedHeadRevisionId !== remoteHeadRevisionId &&
        comparison === 'local_ahead';

      if (headChangedUnexpectedly) {
        if (currentOutboxItem) {
          await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
            failureReason:
              'O headRevisionId remoto mudou desde o último sync enquanto havia alterações locais pendentes.',
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'conflict',
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName,
            localHash: effectiveHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason:
              'Outra sessão alterou o arquivo no Google Drive (headRevisionId divergente) enquanto este computador possuía alterações locais.',
          },
        };
      }

      if (comparison === 'local_ahead') {
        if (localEmpty && !remoteEmpty) {
          // Navegador novo ou estado vazio acidental: NUNCA sobrescreve o Google Drive.
          if (!isLocalIntentionalReset || !currentOutboxItem) {
            if (autoApplySafeRemote && !hasActiveLocalOutbox && remote.parsed.hasIntegrityHash) {
              const normalizedRemoteState = normalizeLoadedState(remote.parsed.state);
              const commitRes = await commitLocalStateTransaction({
                state: normalizedRemoteState,
                unknownFields: remote.parsed.unknownFields,
                localHash: remote.parsed.sha256,
                tabId,
                expectedLocalVersion: idbSnapshot.versionMeta?.version,
                outboxDraft: null,
              });
              if (!commitRes.ok) {
                return {
                  status: 'blocked_local_persistence',
                  message:
                    'Falha ao aplicar a restauração automática no IndexedDB local; dados locais anteriores preservados.',
                };
              }
              if (activeOutbox.length > 0) {
                await clearOutboxItemsByIdsInDB(activeOutbox.map((i) => i.id));
                onOutboxChanged?.(await listOutboxItemsFromDB());
              }
              onReloadFromDisk?.(
                normalizedRemoteState,
                remote.parsed.unknownFields,
                commitRes.localVersion
              );
              const confirmedAt = new Date().toISOString();
              applyMetadataUpdate({
                fileId,
                fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
                lastSyncedHash: remote.parsed.sha256,
                lastSyncedRevision: remote.parsed.revision,
                lastSyncedAt: confirmedAt,
                lastSyncedHeadRevisionId: remoteHeadRevisionId,
                lastSyncedServerVersion: remoteServerVersion,
                lastConfirmedAt: confirmedAt,
                lastRemoteHash: remote.parsed.sha256,
                lastRemoteRevision: remote.parsed.revision,
                lastRemoteUpdatedAt: remoteUpdatedAt,
                lastRemoteHeadRevisionId: remoteHeadRevisionId,
                lastRemoteServerVersion: remoteServerVersion,
                ...remoteResetPatch,
                lastError: null,
              });
              return {
                status: 'auto_restored',
                confirmedSha256: remote.parsed.sha256,
                confirmedRevision: remote.parsed.revision,
                confirmedHeadRevisionId: remoteHeadRevisionId,
                confirmedServerVersion: remoteServerVersion,
                confirmedAt,
                remoteUpdatedAt,
                fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
                localVersion: commitRes.localVersion,
                hadLocalProgressReplaced: false,
                appliedState: normalizedRemoteState,
              };
            }
            return {
              status: 'remote_ahead',
              fileId,
              fileName: remote.meta.name || workingMetadata.fileName,
              remote,
              blockedEmptyLocalPush: true,
            };
          }

          // Reset intencional explícito: exige snapshot pré-reset preservado, baseHash/baseRevision válidos e zero conflito.
          const hasResetSnapshot = Boolean(
            currentOutboxItem.snapshotId &&
              (await hasSnapshotInIndexedDB(currentOutboxItem.snapshotId))
          );
          if (!hasResetSnapshot) {
            const snapErrReason =
              'Reset intencional bloqueado antes do PATCH: snapshot local obrigatório pré-reset não foi encontrado no IndexedDB.';
            await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
              failureReason: snapErrReason,
            });
            onOutboxChanged?.(await listOutboxItemsFromDB());
            return {
              status: 'conflict',
              message: snapErrReason,
              context: {
                status: 'conflict',
                fileId,
                fileName: remote.meta.name || workingMetadata.fileName,
                localHash: effectiveHash,
                remoteHash: remote.parsed.sha256,
                remoteRevision: remote.parsed.revision,
                remoteUpdatedAt,
                remoteHeadRevisionId,
                remoteServerVersion,
                remoteState: remote.parsed.state,
                remoteUnknownFields: remote.parsed.unknownFields,
                lastSyncedHash: workingMetadata.lastSyncedHash,
                lastSyncedRevision: workingMetadata.lastSyncedRevision,
                conflictReason: snapErrReason,
              },
            };
          }

          const baseHashMismatch =
            !currentOutboxItem.baseHash ||
            currentOutboxItem.baseHash !== remote.parsed.sha256 ||
            currentOutboxItem.baseRevision !== remote.parsed.revision ||
            (Boolean(currentOutboxItem.baseHeadRevisionId) &&
              Boolean(remoteHeadRevisionId) &&
              currentOutboxItem.baseHeadRevisionId !== remoteHeadRevisionId);

          if (baseHashMismatch) {
            const baseErrReason =
              'O arquivo no Google Drive mudou ou possui base diferente da registrada quando o reset intencional foi solicitado.';
            await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
              failureReason: baseErrReason,
            });
            onOutboxChanged?.(await listOutboxItemsFromDB());
            return {
              status: 'conflict',
              message: baseErrReason,
              context: {
                status: 'conflict',
                fileId,
                fileName: remote.meta.name || workingMetadata.fileName,
                localHash: effectiveHash,
                remoteHash: remote.parsed.sha256,
                remoteRevision: remote.parsed.revision,
                remoteUpdatedAt,
                remoteHeadRevisionId,
                remoteServerVersion,
                remoteState: remote.parsed.state,
                remoteUnknownFields: remote.parsed.unknownFields,
                lastSyncedHash: workingMetadata.lastSyncedHash,
                lastSyncedRevision: workingMetadata.lastSyncedRevision,
                remoteIntentionalReset: remoteResetRecord,
                conflictReason: baseErrReason,
              },
            };
          }
        }

        const nextRevision = Math.max(workingMetadata.lastSyncedRevision, remote.parsed.revision) + 1;
        if (mode === 'manual' && openConfirmOnPush) {
          return {
            status: 'needs_push_confirm',
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName,
            nextRevision,
            remote,
            isIntentionalReset: isLocalIntentionalReset,
          };
        }

        const resetOperationPayload: DriveResetOperation | null =
          isLocalIntentionalReset && currentOutboxItem && localEmpty
            ? {
                type: 'intentional_reset',
                changeId: currentOutboxItem.changeId,
                timestamp: currentOutboxItem.operationTimestamp ?? currentOutboxItem.createdAt,
                deviceId: currentOutboxItem.deviceId,
                baseHash: currentOutboxItem.baseHash,
                baseRevision: currentOutboxItem.baseRevision,
                baseHeadRevisionId: currentOutboxItem.baseHeadRevisionId,
                targetSha256: effectiveHash,
              }
            : null;

        const nextLastConfirmedReset: DriveResetRecord | null = resetOperationPayload
          ? {
              ...resetOperationPayload,
              revision: nextRevision,
            }
          : (workingMetadata.lastConfirmedReset ?? remote.parsed.lastConfirmedReset ?? null);

        const pushOutcome = await executeConfirmedPatch({
          transport,
          token,
          fileId,
          fileName: remote.meta.name || workingMetadata.fileName,
          stateToPush: effectiveState,
          unknownFieldsToPush: effectiveUnknown,
          metadata: workingMetadata,
          remoteBeforePatch: remote,
          nextRevision,
          outboxItem: currentOutboxItem,
          operation: resetOperationPayload,
          lastConfirmedReset: nextLastConfirmedReset,
        });

        onOutboxChanged?.(await listOutboxItemsFromDB());

        if (!pushOutcome.ok) {
          return {
            status: 'conflict',
            context: pushOutcome.context,
            message: pushOutcome.message,
          };
        }

        if (currentOutboxItem) {
          const idsToRemove =
            currentOutboxItem.operationType === 'intentional_reset'
              ? activeOutbox
                  .filter(
                    (i) =>
                      i.id === currentOutboxItem.id ||
                      (i.operationType !== 'intentional_reset' &&
                        i.localVersion < currentOutboxItem.localVersion)
                  )
                  .map((i) => i.id)
              : [currentOutboxItem.id];
          await clearOutboxItemsByIdsInDB(idsToRemove);
        }
        const outboxAfterConfirm = await listOutboxItemsFromDB();
        onOutboxChanged?.(outboxAfterConfirm);

        const confirmedResetPatch = pushOutcome.confirmedOperation
          ? recordAcknowledgedReset(workingMetadata, {
              ...pushOutcome.confirmedOperation,
              revision: pushOutcome.confirmedRevision,
            })
          : pushOutcome.confirmedLastReset
            ? { lastConfirmedReset: pushOutcome.confirmedLastReset }
            : {};

        applyMetadataUpdate({
          fileId: pushOutcome.fileId,
          fileName: pushOutcome.fileName,
          lastSyncedHash: pushOutcome.confirmedSha256,
          lastSyncedRevision: pushOutcome.confirmedRevision,
          lastSyncedAt: pushOutcome.confirmedAt,
          lastSyncedHeadRevisionId: pushOutcome.confirmedHeadRevisionId,
          lastSyncedServerVersion: pushOutcome.confirmedServerVersion,
          lastConfirmedAt: pushOutcome.confirmedAt,
          lastRemoteHash: pushOutcome.confirmedSha256,
          lastRemoteRevision: pushOutcome.confirmedRevision,
          lastRemoteUpdatedAt: pushOutcome.remoteUpdatedAt,
          lastRemoteHeadRevisionId: pushOutcome.confirmedHeadRevisionId,
          lastRemoteServerVersion: pushOutcome.confirmedServerVersion,
          ...confirmedResetPatch,
          lastError: null,
        });

        return {
          status: 'pushed_confirmed',
          confirmedSha256: pushOutcome.confirmedSha256,
          confirmedRevision: pushOutcome.confirmedRevision,
          confirmedHeadRevisionId: pushOutcome.confirmedHeadRevisionId,
          confirmedServerVersion: pushOutcome.confirmedServerVersion,
          confirmedAt: pushOutcome.confirmedAt,
          remoteUpdatedAt: pushOutcome.remoteUpdatedAt,
          fileName: pushOutcome.fileName,
          lockMechanism: 'web_locks',
          isIntentionalReset: Boolean(pushOutcome.confirmedOperation),
          remainingOutboxCount: outboxAfterConfirm.length,
        };
      }

      if (comparison === 'remote_ahead') {
        // Se existe item ativo na outbox que não bate com o remoto, nunca descarta — promove para conflito
        if (hasActiveLocalOutbox && currentOutboxItem) {
          await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
            failureReason:
              'Alterações locais pendentes na outbox entraram em conflito com atualização remota.',
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
          return {
            status: 'conflict',
            context: {
              status: 'conflict',
              fileId,
              fileName: remote.meta.name || workingMetadata.fileName,
              localHash: effectiveHash,
              remoteHash: remote.parsed.sha256,
              remoteRevision: remote.parsed.revision,
              remoteUpdatedAt,
              remoteHeadRevisionId,
              remoteServerVersion,
              remoteState: remote.parsed.state,
              remoteUnknownFields: remote.parsed.unknownFields,
              lastSyncedHash: workingMetadata.lastSyncedHash,
              lastSyncedRevision: workingMetadata.lastSyncedRevision,
              remoteIntentionalReset: remoteResetRecord,
            },
          };
        }

        // Nunca sobrescrever estado local não vazio com remoto vazio sem intentional_reset validado
        if (remoteEmpty && !localEmpty && !remote.parsed.operation) {
          const emptyRemoteReason =
            'O backup remoto no Google Drive está vazio sem operação intentional_reset validada. Restauração automática bloqueada para preservar o progresso deste computador.';
          return {
            status: 'conflict',
            message: emptyRemoteReason,
            context: {
              status: 'conflict',
              fileId,
              fileName: remote.meta.name || workingMetadata.fileName,
              localHash: effectiveHash,
              remoteHash: remote.parsed.sha256,
              remoteRevision: remote.parsed.revision,
              remoteUpdatedAt,
              remoteHeadRevisionId,
              remoteServerVersion,
              remoteState: remote.parsed.state,
              remoteUnknownFields: remote.parsed.unknownFields,
              lastSyncedHash: workingMetadata.lastSyncedHash,
              lastSyncedRevision: workingMetadata.lastSyncedRevision,
              remoteIntentionalReset: remoteResetRecord,
              conflictReason: emptyRemoteReason,
            },
          };
        }

        if (autoApplySafeRemote && remote.parsed.hasIntegrityHash) {
          if (!localEmpty) {
            await persistSafetySnapshot('pre_restore', effectiveState, effectiveHash);
          }

          const normalizedRemoteState = normalizeLoadedState(remote.parsed.state);
          const commitRes = await commitLocalStateTransaction({
            state: normalizedRemoteState,
            unknownFields: remote.parsed.unknownFields,
            localHash: remote.parsed.sha256,
            tabId,
            expectedLocalVersion: idbSnapshot.versionMeta?.version,
            outboxDraft: null,
          });

          if (!commitRes.ok) {
            return {
              status: 'blocked_local_persistence',
              message:
                'Falha ao aplicar a restauração automática no IndexedDB local; dados locais anteriores preservados.',
            };
          }

          if (activeOutbox.length > 0) {
            await clearOutboxItemsByIdsInDB(activeOutbox.map((i) => i.id));
            onOutboxChanged?.(await listOutboxItemsFromDB());
          }

          onReloadFromDisk?.(
            normalizedRemoteState,
            remote.parsed.unknownFields,
            commitRes.localVersion
          );

          const confirmedAt = new Date().toISOString();
          applyMetadataUpdate({
            fileId,
            fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
            lastSyncedHash: remote.parsed.sha256,
            lastSyncedRevision: remote.parsed.revision,
            lastSyncedAt: confirmedAt,
            lastSyncedHeadRevisionId: remoteHeadRevisionId,
            lastSyncedServerVersion: remoteServerVersion,
            lastConfirmedAt: confirmedAt,
            lastRemoteHash: remote.parsed.sha256,
            lastRemoteRevision: remote.parsed.revision,
            lastRemoteUpdatedAt: remoteUpdatedAt,
            lastRemoteHeadRevisionId: remoteHeadRevisionId,
            lastRemoteServerVersion: remoteServerVersion,
            ...remoteResetPatch,
            lastError: null,
          });

          return {
            status: 'auto_restored',
            confirmedSha256: remote.parsed.sha256,
            confirmedRevision: remote.parsed.revision,
            confirmedHeadRevisionId: remoteHeadRevisionId,
            confirmedServerVersion: remoteServerVersion,
            confirmedAt,
            remoteUpdatedAt,
            fileName: remote.meta.name || workingMetadata.fileName || OFFICIAL_BACKUP_FILENAME,
            localVersion: commitRes.localVersion,
            hadLocalProgressReplaced: !localEmpty,
            appliedState: normalizedRemoteState,
          };
        }

        return {
          status: 'remote_ahead',
          fileId,
          fileName: remote.meta.name || workingMetadata.fileName,
          remote,
        };
      }

      // Conflict
      if (currentOutboxItem) {
        await transitionOutboxStatusInDB(currentOutboxItem.id, 'conflict', {
          failureReason: remoteResetRecord && !isRemoteResetAcknowledged
            ? 'Conflito entre progresso local e reset intencional confirmado no Google Drive.'
            : 'Conflito entre alterações locais e versão remota no Google Drive.',
        });
        onOutboxChanged?.(await listOutboxItemsFromDB());
      }

      const revEvidence =
        workingMetadata.lastSyncedHeadRevisionId && remoteHeadRevisionId
          ? await investigateIntermediateRevisions({
              transport,
              token,
              fileId,
              baseHeadRevisionId: workingMetadata.lastSyncedHeadRevisionId,
              currentHeadRevisionId: remoteHeadRevisionId,
              expectedSha256: effectiveHash,
            })
          : null;

      return {
        status: 'conflict',
        context: {
          status: 'conflict',
          fileId,
          fileName: remote.meta.name || workingMetadata.fileName,
          localHash: effectiveHash,
          remoteHash: remote.parsed.sha256,
          remoteRevision: remote.parsed.revision,
          remoteUpdatedAt,
          remoteHeadRevisionId,
          remoteServerVersion,
          remoteState: remote.parsed.state,
          remoteUnknownFields: remote.parsed.unknownFields,
          lastSyncedHash: workingMetadata.lastSyncedHash,
          lastSyncedRevision: workingMetadata.lastSyncedRevision,
          intermediateRevisionRecovered: revEvidence?.intermediateRevisionRecovered,
          unrecoverableIntermediateRevision: revEvidence?.unrecoverableIntermediateRevision,
          remoteIntentionalReset: remoteResetRecord,
          conflictReason:
            revEvidence?.reason ??
            (remoteResetRecord && !isRemoteResetAcknowledged
              ? 'Um reset intencional foi confirmado no Google Drive enquanto este dispositivo possui alterações ou progresso local concorrente.'
              : undefined),
        },
      };
    },
  });

  if (!lockOutcome.acquired) {
    if (lockOutcome.mechanism === 'none') {
      return { status: 'blocked_concurrency', reason: lockOutcome.reason };
    }
    return { status: 'skipped_busy', reason: lockOutcome.reason };
  }

  if (lockOutcome.result.status === 'pushed_confirmed') {
    return {
      ...lockOutcome.result,
      lockMechanism: lockOutcome.mechanism,
    };
  }
  return lockOutcome.result;
}

export type ManualPushOutcome =
  | {
      status: 'pushed_confirmed';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileId: string;
      fileName: string;
      confirmedOperation: DriveResetOperation | null;
      confirmedLastReset: DriveResetRecord | null;
      remainingOutboxCount: number;
    }
  | {
      status: 'recovered_in_sync';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileId: string;
      fileName: string;
      remainingOutboxCount: number;
    }
  | { status: 'blocked_account'; reason: string; message: string }
  | { status: 'blocked_concurrency'; reason: string }
  | { status: 'blocked_empty_local'; message: string }
  | { status: 'conflict'; message: string; context: SyncConflictContext };

/**
 * Executa a confirmação manual de envio (confirmPushToDrive) usando exatamente a mesma
 * ordem causal de executeSafeSyncCycle:
 * - Carrega toda a outbox e valida identidade Google + UID Firebase + projectId + fileId + outboxItems;
 * - Prioriza pendingResetItem (usando stateSnapshot, unknownFieldsSnapshot, localHash, changeId, snapshotId);
 * - Reconcilia operações anteriores já confirmadas no Drive antes de enviar;
 * - Bloqueia sobrescrita automática de envelope legado sem SHA-256 original;
 * - Remove da fila SOMENTE o item confirmado após o GET pós-PATCH, mantendo edições posteriores para ciclo separado.
 */
export async function executeConfirmedManualPush(params: {
  transport: DriveTransport;
  token: string;
  tabId: string;
  fileId: string;
  fileName: string;
  nextRevision: number;
  session: GoogleSessionIdentity | null;
  metadata: DriveSyncMetadata;
  localState: StudentProgressState;
  localUnknownFields: UnknownEnvelopeFields;
  localHash: string;
  updateSyncMetadata: (
    updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
  ) => void;
  onOutboxChanged?: (items: SyncOutboxItem[]) => void;
}): Promise<ManualPushOutcome> {
  const {
    transport,
    token,
    tabId,
    fileId,
    fileName,
    nextRevision,
    session,
    metadata,
    localState,
    localUnknownFields,
    localHash,
    updateSyncMetadata,
    onOutboxChanged,
  } = params;

  const lockOutcome = await runWithCrossTabLock<ManualPushOutcome>({
    lockName: 'petrolab_drive_sync_lock',
    tabId,
    ttlMs: 35_000,
    waitTimeoutMs: 6_000,
    task: async () => {
      const [idbSnapshot, allOutbox] = await Promise.all([
        loadFromIndexedDB(),
        listOutboxItemsFromDB(),
      ]);

      let workingMetadata: DriveSyncMetadata = metadata;
      const applyMetadataUpdate = (
        patch: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
      ) => {
        workingMetadata =
          typeof patch === 'function' ? patch(workingMetadata) : { ...workingMetadata, ...patch };
        updateSyncMetadata(patch);
      };

      const binding = validateAccountBinding({
        session,
        metadata: workingMetadata,
        outboxItems: allOutbox,
        expectedFileId: fileId,
      });

      if (!binding.allowed) {
        return {
          status: 'blocked_account',
          reason: binding.reason,
          message: binding.message,
        };
      }

      let activeOutbox = allOutbox.filter(
        (item) =>
          item.status === 'pending' ||
          item.status === 'in_flight' ||
          item.status === 'awaiting_confirmation' ||
          item.status === 'failed' ||
          item.status === 'conflict'
      );

      const remote = await inspectRemoteSnapshot(transport, token, fileId);
      const remoteHeadRevisionId = remote.meta.headRevisionId ?? null;
      const remoteServerVersion = remote.meta.version ?? null;
      const remoteUpdatedAt = remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null;
      const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
        ? { ...remote.parsed.operation, revision: remote.parsed.revision }
        : (remote.parsed.lastConfirmedReset ?? null);

      const reconcileRes = await reconcileOutboxWithRemote({
        activeOutbox,
        remote,
        metadata: workingMetadata,
        onOutboxChanged,
      });

      if (reconcileRes.kind === 'ambiguous_conflict') {
        const headForConflict = activeOutbox[0];
        if (headForConflict) {
          await transitionOutboxStatusInDB(headForConflict.id, 'conflict', {
            failureReason: reconcileRes.reason,
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'conflict',
          message: reconcileRes.reason,
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || fileName,
            localHash: headForConflict?.localHash ?? localHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason: reconcileRes.reason,
          },
        };
      }

      if (reconcileRes.kind === 'reconciled_head') {
        applyMetadataUpdate(reconcileRes.nextMetadata);
        activeOutbox = reconcileRes.remainingActiveOutbox;

        // Se o item reconciliado era um reset intencional e ainda há mutações posteriores,
        // retornamos para que as alterações posteriores sejam enviadas em um ciclo separado após nova confirmação.
        if (reconcileRes.confirmedItem.operationType === 'intentional_reset' || activeOutbox.length === 0) {
          return {
            status: 'recovered_in_sync',
            confirmedSha256: remote.parsed.sha256,
            confirmedRevision: remote.parsed.revision,
            confirmedHeadRevisionId: remoteHeadRevisionId,
            confirmedServerVersion: remoteServerVersion,
            confirmedAt: new Date().toISOString(),
            remoteUpdatedAt,
            fileId,
            fileName: remote.meta.name || fileName,
            remainingOutboxCount: activeOutbox.length,
          };
        }
      }

      const pendingReset =
        activeOutbox.find((item) => item.operationType === 'intentional_reset') ?? null;
      const currentOutbox = pendingReset ?? activeOutbox[0] ?? null;
      const isIntentionalReset = currentOutbox?.operationType === 'intentional_reset';

      const stateToPush = pendingReset
        ? pendingReset.stateSnapshot
        : currentOutbox
          ? currentOutbox.stateSnapshot
          : (idbSnapshot.state ?? localState);
      const unknownToPush = pendingReset
        ? pendingReset.unknownFieldsSnapshot
        : currentOutbox
          ? currentOutbox.unknownFieldsSnapshot
          : (idbSnapshot.unknownFields ?? localUnknownFields);
      const currentHash = pendingReset
        ? pendingReset.localHash
        : currentOutbox
          ? currentOutbox.localHash
          : localHash || (await computeProgressHash(stateToPush, unknownToPush));

      const localEmpty = isMeaningfullyEmptyProgress(stateToPush);
      const remoteEmpty = isMeaningfullyEmptyProgress(remote.parsed.state);
      const isRemoteResetAck = remoteResetRecord
        ? isResetChangeIdAcknowledged(workingMetadata, remoteResetRecord.changeId)
        : true;

      if (!remote.parsed.hasIntegrityHash) {
        const legacyReason =
          'O arquivo remoto está em formato legado sem assinatura SHA-256 original. Valide e migre explicitamente pela resolução segura antes de gravar.';
        return {
          status: 'conflict',
          message: legacyReason,
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || fileName,
            localHash: currentHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
            conflictReason: legacyReason,
          },
        };
      }

      const comparison = classifySyncState({
        fileId,
        localHash: currentHash,
        localIsEmpty: localEmpty,
        lastSyncedHash: workingMetadata.lastSyncedHash,
        lastSyncedRevision: workingMetadata.lastSyncedRevision,
        remoteHash: remote.parsed.sha256,
        remoteRevision: remote.parsed.revision,
        remoteIsEmpty: remoteEmpty,
        remoteParentSha256: remote.parsed.parentSha256,
      });

      const devicePredatesRemoteReset = Boolean(
        remoteResetRecord &&
          !isRemoteResetAck &&
          (workingMetadata.lastSyncedHash === null ||
            workingMetadata.lastSyncedRevision < remoteResetRecord.revision ||
            (currentOutbox && currentOutbox.baseRevision < remoteResetRecord.revision))
      );

      if (
        comparison === 'conflict' ||
        comparison === 'remote_ahead' ||
        (devicePredatesRemoteReset && !localEmpty)
      ) {
        return {
          status: 'conflict',
          message:
            'O arquivo no Google Drive foi atualizado por outro computador antes do envio. Escolha como resolver.',
          context: {
            status: 'conflict',
            fileId,
            fileName: remote.meta.name || fileName,
            localHash: currentHash,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt,
            remoteHeadRevisionId,
            remoteServerVersion,
            remoteState: remote.parsed.state,
            remoteUnknownFields: remote.parsed.unknownFields,
            lastSyncedHash: workingMetadata.lastSyncedHash,
            lastSyncedRevision: workingMetadata.lastSyncedRevision,
            remoteIntentionalReset: remoteResetRecord,
          },
        };
      }

      if (localEmpty && !remoteEmpty && !isIntentionalReset) {
        return {
          status: 'blocked_empty_local',
          message:
            'Envio bloqueado por segurança: este computador está sem progresso enquanto o Google Drive possui dados salvos.',
        };
      }

      if (isIntentionalReset && currentOutbox && localEmpty) {
        const hasSnap = Boolean(
          currentOutbox.snapshotId && (await hasSnapshotInIndexedDB(currentOutbox.snapshotId))
        );
        const baseMismatch =
          !currentOutbox.baseHash ||
          currentOutbox.baseHash !== remote.parsed.sha256 ||
          currentOutbox.baseRevision !== remote.parsed.revision ||
          (Boolean(currentOutbox.baseHeadRevisionId) &&
            Boolean(remoteHeadRevisionId) &&
            currentOutbox.baseHeadRevisionId !== remoteHeadRevisionId);

        if (!hasSnap || baseMismatch) {
          const reasonMsg = !hasSnap
            ? 'Reset intencional bloqueado: snapshot local pré-reset obrigatório não encontrado.'
            : 'O arquivo no Google Drive mudou desde que o reset intencional foi solicitado.';
          return {
            status: 'conflict',
            message: reasonMsg,
            context: {
              status: 'conflict',
              fileId,
              fileName: remote.meta.name || fileName,
              localHash: currentHash,
              remoteHash: remote.parsed.sha256,
              remoteRevision: remote.parsed.revision,
              remoteUpdatedAt,
              remoteHeadRevisionId,
              remoteServerVersion,
              remoteState: remote.parsed.state,
              remoteUnknownFields: remote.parsed.unknownFields,
              lastSyncedHash: workingMetadata.lastSyncedHash,
              lastSyncedRevision: workingMetadata.lastSyncedRevision,
              remoteIntentionalReset: remoteResetRecord,
              conflictReason: reasonMsg,
            },
          };
        }
      }

      const safeRevision = Math.max(nextRevision, remote.parsed.revision + 1);
      const resetOperationPayload: DriveResetOperation | null =
        isIntentionalReset && currentOutbox && localEmpty
          ? {
              type: 'intentional_reset',
              changeId: currentOutbox.changeId,
              timestamp: currentOutbox.operationTimestamp ?? currentOutbox.createdAt,
              deviceId: currentOutbox.deviceId,
              baseHash: currentOutbox.baseHash,
              baseRevision: currentOutbox.baseRevision,
              baseHeadRevisionId: currentOutbox.baseHeadRevisionId,
              targetSha256: currentHash,
            }
          : null;

      const nextLastConfirmedReset: DriveResetRecord | null = resetOperationPayload
        ? { ...resetOperationPayload, revision: safeRevision }
        : (workingMetadata.lastConfirmedReset ?? remote.parsed.lastConfirmedReset ?? null);

      const outcome = await executeConfirmedPatch({
        transport,
        token,
        fileId,
        fileName: remote.meta.name || fileName,
        stateToPush,
        unknownFieldsToPush: unknownToPush,
        metadata: workingMetadata,
        remoteBeforePatch: remote,
        nextRevision: safeRevision,
        outboxItem: currentOutbox,
        operation: resetOperationPayload,
        lastConfirmedReset: nextLastConfirmedReset,
      });

      if (!outcome.ok) {
        onOutboxChanged?.(await listOutboxItemsFromDB());
        return {
          status: 'conflict',
          message: outcome.message,
          context: outcome.context,
        };
      }

      if (currentOutbox) {
        const idsToRemove =
          currentOutbox.operationType === 'intentional_reset'
            ? activeOutbox
                .filter(
                  (i) =>
                    i.id === currentOutbox.id ||
                    (i.operationType !== 'intentional_reset' &&
                      i.localVersion < currentOutbox.localVersion)
                )
                .map((i) => i.id)
            : [currentOutbox.id];
        await clearOutboxItemsByIdsInDB(idsToRemove);
      } else {
        await clearOutboxItemsByIdsInDB(allOutbox.map((i) => i.id));
      }
      const outboxAfterConfirm = await listOutboxItemsFromDB();
      onOutboxChanged?.(outboxAfterConfirm);

      const confirmedResetPatch = outcome.confirmedOperation
        ? recordAcknowledgedReset(workingMetadata, {
            ...outcome.confirmedOperation,
            revision: outcome.confirmedRevision,
          })
        : outcome.confirmedLastReset
          ? { lastConfirmedReset: outcome.confirmedLastReset }
          : {};

      applyMetadataUpdate({
        fileId: outcome.fileId,
        fileName: outcome.fileName,
        lastSyncedHash: outcome.confirmedSha256,
        lastSyncedRevision: outcome.confirmedRevision,
        lastSyncedAt: outcome.confirmedAt,
        lastSyncedHeadRevisionId: outcome.confirmedHeadRevisionId,
        lastSyncedServerVersion: outcome.confirmedServerVersion,
        lastConfirmedAt: outcome.confirmedAt,
        lastRemoteHash: outcome.confirmedSha256,
        lastRemoteRevision: outcome.confirmedRevision,
        lastRemoteUpdatedAt: outcome.remoteUpdatedAt,
        lastRemoteHeadRevisionId: outcome.confirmedHeadRevisionId,
        lastRemoteServerVersion: outcome.confirmedServerVersion,
        ...confirmedResetPatch,
        lastError: null,
      });

      return {
        status: 'pushed_confirmed',
        confirmedSha256: outcome.confirmedSha256,
        confirmedRevision: outcome.confirmedRevision,
        confirmedHeadRevisionId: outcome.confirmedHeadRevisionId,
        confirmedServerVersion: outcome.confirmedServerVersion,
        confirmedAt: outcome.confirmedAt,
        remoteUpdatedAt: outcome.remoteUpdatedAt,
        fileId: outcome.fileId,
        fileName: outcome.fileName,
        confirmedOperation: outcome.confirmedOperation,
        confirmedLastReset: outcome.confirmedLastReset,
        remainingOutboxCount: outboxAfterConfirm.length,
      };
    },
  });

  if (!lockOutcome.acquired) {
    return {
      status: 'blocked_concurrency',
      reason: lockOutcome.reason,
    };
  }
  return lockOutcome.result;
}

export async function executeSafeConflictResolution(params: {
  choice: SyncResolutionChoice;
  context: SyncConflictContext;
  transport: DriveTransport;
  token: string | null;
  tabId: string;
  session: GoogleSessionIdentity | null;
  metadata: DriveSyncMetadata;
  localState: StudentProgressState;
  localUnknownFields: UnknownEnvelopeFields;
  saveLocalSnapshot: (
    reason: LocalSnapshotRecord['reason'],
    targetState?: StudentProgressState
  ) => Promise<LocalSnapshotRecord>;
  applySyncedState: (params: {
    nextState: StudentProgressState;
    unknownFields?: UnknownEnvelopeFields;
    snapshotReason?: LocalSnapshotRecord['reason'];
    clearOutbox?: boolean;
  }) => Promise<void>;
  updateSyncMetadata: (
    updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
  ) => void;
  onOutboxChanged?: (items: SyncOutboxItem[]) => void;
}): Promise<
  | { ok: true; appliedChoice: SyncResolutionChoice; message: string }
  | { ok: false; kind: 'snapshot_error' | 'blocked_account' | 'blocked_concurrency' | 'conflict'; message: string; context?: SyncConflictContext }
> {
  const {
    choice,
    context,
    transport,
    token,
    tabId,
    session,
    metadata,
    localState,
    localUnknownFields,
    saveLocalSnapshot,
    applySyncedState,
    updateSyncMetadata,
    onOutboxChanged,
  } = params;

  if (!context.remoteState) {
    return {
      ok: false,
      kind: 'conflict',
      message: 'Estado remoto ausente para resolução de conflito.',
    };
  }

  const lockOutcome = await runWithCrossTabLock({
    lockName: 'petrolab_drive_sync_lock',
    tabId,
    ttlMs: 35_000,
    waitTimeoutMs: 6_000,
    task: async () => {
      const allOutbox = await listOutboxItemsFromDB();

      if (choice === 'use_drive') {
        const bindingForRestore = validateAccountBinding({
          session,
          metadata,
          outboxItems: allOutbox,
          expectedFileId: context.fileId,
        });
        if (!bindingForRestore.allowed && (session !== null || bindingForRestore.reason === 'ACCOUNT_MISMATCH')) {
          return {
            ok: false as const,
            kind: 'blocked_account' as const,
            message: bindingForRestore.message,
          };
        }

        const remoteIsEmpty = isMeaningfullyEmptyProgress(context.remoteState!);
        const localIsEmpty = isMeaningfullyEmptyProgress(localState);
        if (remoteIsEmpty && !localIsEmpty && !context.remoteIntentionalReset) {
          return {
            ok: false as const,
            kind: 'conflict' as const,
            message:
              'Aplicação bloqueada por segurança: o backup remoto está vazio sem operação intentional_reset validada.',
            context,
          };
        }

        try {
          await applySyncedState({
            nextState: context.remoteState!,
            unknownFields: context.remoteUnknownFields,
            snapshotReason: 'pre_restore',
            clearOutbox: true,
          });
        } catch (err) {
          if (err instanceof SnapshotPersistenceError) {
            return { ok: false as const, kind: 'snapshot_error' as const, message: err.message };
          }
          throw err;
        }

        await clearOutboxItemsByIdsInDB(allOutbox.map((i) => i.id));
        onOutboxChanged?.(await listOutboxItemsFromDB());

        const nowIso = new Date().toISOString();
        const resetPatch =
          context.remoteIntentionalReset && context.remoteRevision
            ? recordAcknowledgedReset(metadata, {
                changeId: context.remoteIntentionalReset.changeId,
                timestamp: context.remoteIntentionalReset.timestamp,
                deviceId: context.remoteIntentionalReset.deviceId,
                revision:
                  'revision' in context.remoteIntentionalReset
                    ? context.remoteIntentionalReset.revision
                    : context.remoteRevision,
                baseHash: context.remoteIntentionalReset.baseHash,
                baseRevision: context.remoteIntentionalReset.baseRevision,
                baseHeadRevisionId: context.remoteIntentionalReset.baseHeadRevisionId,
                targetSha256: context.remoteIntentionalReset.targetSha256,
              })
            : {};

        updateSyncMetadata({
          lastSyncedHash: context.remoteHash,
          lastSyncedRevision: context.remoteRevision ?? metadata.lastSyncedRevision,
          lastSyncedAt: nowIso,
          lastSyncedHeadRevisionId: context.remoteHeadRevisionId ?? metadata.lastSyncedHeadRevisionId,
          lastSyncedServerVersion: context.remoteServerVersion ?? metadata.lastSyncedServerVersion,
          lastConfirmedAt: nowIso,
          lastRemoteHash: context.remoteHash,
          lastRemoteRevision: context.remoteRevision,
          lastRemoteUpdatedAt: context.remoteUpdatedAt,
          lastRemoteHeadRevisionId: context.remoteHeadRevisionId ?? metadata.lastRemoteHeadRevisionId,
          lastRemoteServerVersion: context.remoteServerVersion ?? metadata.lastRemoteServerVersion,
          ...resetPatch,
          lastError: null,
        });
        return {
          ok: true as const,
          appliedChoice: choice,
          message: context.remoteIntentionalReset
            ? 'Reset intencional do Google Drive aplicado. Snapshot anterior salvo no IndexedDB.'
            : 'Dados do Google Drive aplicados. Snapshot anterior salvo no IndexedDB.',
        };
      }

      if (!token) {
        throw new DriveClientError('AUTH_EXPIRED', 'Sessão Google expirada durante a resolução.');
      }

      const binding = validateAccountBinding({
        session,
        metadata,
        outboxItems: allOutbox,
        expectedFileId: context.fileId,
      });
      if (!binding.allowed) {
        return {
          ok: false as const,
          kind: 'blocked_account' as const,
          message: binding.message,
        };
      }

      // Snapshot obrigatório ANTES de qualquer modificação local ou envio
      try {
        await saveLocalSnapshot('pre_merge', localState);
      } catch (err) {
        if (err instanceof SnapshotPersistenceError) {
          return { ok: false as const, kind: 'snapshot_error' as const, message: err.message };
        }
        throw err;
      }

      const liveRemote = await inspectRemoteSnapshot(transport, token, context.fileId);

      const targetState =
        choice === 'keep_local'
          ? localState
          : mergeProgressStatesSafely(localState, liveRemote.parsed.state);
      const targetUnknown =
        choice === 'keep_local'
          ? localUnknownFields
          : mergeUnknownEnvelopeFields(localUnknownFields, liveRemote.parsed.unknownFields);

      if (choice === 'merge_safe') {
        await applySyncedState({
          nextState: targetState,
          unknownFields: targetUnknown,
          clearOutbox: false,
        });
      }

      const nextRevision =
        Math.max(metadata.lastSyncedRevision, liveRemote.parsed.revision) + 1;

      const activeOutbox = allOutbox[allOutbox.length - 1] ?? null;

      const targetIsEmpty = isMeaningfullyEmptyProgress(targetState);
      const isKeepingLocalReset =
        choice === 'keep_local' &&
        targetIsEmpty &&
        activeOutbox?.operationType === 'intentional_reset';

      const targetHash = await computeProgressHash(targetState, targetUnknown);
      const resetOp: DriveResetOperation | null =
        isKeepingLocalReset && activeOutbox
          ? {
              type: 'intentional_reset',
              changeId: activeOutbox.changeId,
              timestamp: activeOutbox.operationTimestamp ?? activeOutbox.createdAt,
              deviceId: activeOutbox.deviceId,
              baseHash: liveRemote.parsed.sha256,
              baseRevision: liveRemote.parsed.revision,
              baseHeadRevisionId: liveRemote.meta.headRevisionId ?? null,
              targetSha256: targetHash,
            }
          : null;

      const liveRemoteReset: DriveResetRecord | null = liveRemote.parsed.operation
        ? { ...liveRemote.parsed.operation, revision: liveRemote.parsed.revision }
        : (liveRemote.parsed.lastConfirmedReset ?? null);

      const durableLastReset: DriveResetRecord | null = resetOp
        ? { ...resetOp, revision: nextRevision }
        : (liveRemoteReset ?? metadata.lastConfirmedReset ?? null);

      const pushOutcome = await executeConfirmedPatch({
        transport,
        token,
        fileId: context.fileId,
        fileName: context.fileName,
        stateToPush: targetState,
        unknownFieldsToPush: targetUnknown,
        metadata,
        remoteBeforePatch: liveRemote,
        nextRevision,
        outboxItem: activeOutbox,
        operation: resetOp,
        lastConfirmedReset: durableLastReset,
      });

      if (!pushOutcome.ok) {
        onOutboxChanged?.(await listOutboxItemsFromDB());
        return {
          ok: false as const,
          kind: 'conflict' as const,
          message: pushOutcome.message,
          context: pushOutcome.context,
        };
      }

      await clearOutboxItemsByIdsInDB(allOutbox.map((i) => i.id));
      onOutboxChanged?.(await listOutboxItemsFromDB());

      const ackResetPatch = durableLastReset
        ? recordAcknowledgedReset(metadata, durableLastReset)
        : {};

      updateSyncMetadata({
        lastSyncedHash: pushOutcome.confirmedSha256,
        lastSyncedRevision: pushOutcome.confirmedRevision,
        lastSyncedAt: pushOutcome.confirmedAt,
        lastSyncedHeadRevisionId: pushOutcome.confirmedHeadRevisionId,
        lastSyncedServerVersion: pushOutcome.confirmedServerVersion,
        lastConfirmedAt: pushOutcome.confirmedAt,
        lastRemoteHash: pushOutcome.confirmedSha256,
        lastRemoteRevision: pushOutcome.confirmedRevision,
        lastRemoteUpdatedAt: pushOutcome.remoteUpdatedAt,
        lastRemoteHeadRevisionId: pushOutcome.confirmedHeadRevisionId,
        lastRemoteServerVersion: pushOutcome.confirmedServerVersion,
        ...ackResetPatch,
        lastError: null,
      });

      return {
        ok: true as const,
        appliedChoice: choice,
        message:
          choice === 'keep_local'
            ? 'Dados deste computador mantidos e confirmados por GET após o PATCH no Google Drive.'
            : 'Dados locais e do Google Drive mesclados sem perda e confirmados por GET no Google Drive.',
      };
    },
  });

  if (!lockOutcome.acquired) {
    return {
      ok: false,
      kind: 'blocked_concurrency',
      message: lockOutcome.reason,
    };
  }
  return lockOutcome.result;
}
