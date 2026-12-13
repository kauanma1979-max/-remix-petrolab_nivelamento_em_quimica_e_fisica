import {
  DriveClientError,
  DriveFileSummary,
  DriveTransport,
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
        'Não foi possível consultar o histórico complementar de revisões do Google Drive para descartar escrita concorrente.',
    };
  }

  const baseIdx = revisions.findIndex((r) => r.id === baseHeadRevisionId);
  const headIdx = revisions.findIndex((r) => r.id === currentHeadRevisionId);

  if (baseIdx === -1) {
    // A revisão base não aparece mais no histórico (pode ter sido expurgada pelo Drive)
    return {
      unexpectedOverwriteDetected: true,
      intermediateRevisionRecovered: false,
      unrecoverableIntermediateRevision: true,
      recoveredState: null,
      recoveredUnknownFields: undefined,
      recoveredHash: null,
      recoveredRevision: null,
      reason:
        'A revisão base anterior não está mais disponível no histórico do Google Drive (possível expurgo de revisão intermediária). Sincronização automática interrompida para evitar perda de dados.',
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

      const activeOutbox = allOutbox.filter(
        (item) =>
          item.status === 'pending' ||
          item.status === 'in_flight' ||
          item.status === 'awaiting_confirmation' ||
          item.status === 'failed' ||
          item.status === 'conflict'
      );

      // Se há um intentional_reset pendente antes de alterações posteriores, processa o reset em ordem causal primeiro
      const pendingResetItem =
        activeOutbox.find((item) => item.operationType === 'intentional_reset') ?? null;
      const currentOutboxItem = pendingResetItem ?? activeOutbox[activeOutbox.length - 1] ?? null;

      const effectiveState =
        pendingResetItem && activeOutbox.length > 1
          ? pendingResetItem.stateSnapshot
          : (idbSnapshot.state ?? localState);
      const effectiveUnknown =
        pendingResetItem && activeOutbox.length > 1
          ? pendingResetItem.unknownFieldsSnapshot
          : (idbSnapshot.unknownFields ?? localUnknownFields);

      if (idbSnapshot.state && onReloadFromDisk && !(pendingResetItem && activeOutbox.length > 1)) {
        onReloadFromDisk(idbSnapshot.state, effectiveUnknown, idbSnapshot.versionMeta?.version);
      }

      const effectiveHash =
        pendingResetItem && activeOutbox.length > 1
          ? pendingResetItem.localHash
          : localHash && !idbSnapshot.state
            ? localHash
            : await computeProgressHash(effectiveState, effectiveUnknown);

      // Validação estrita de identidade Google + UID Firebase + projectId + fileId + dono da outbox
      const binding = validateAccountBinding({
        session,
        metadata,
        outboxItem: currentOutboxItem,
      });

      if (!binding.allowed) {
        if (currentOutboxItem && binding.reason === 'ACCOUNT_MISMATCH') {
          await transitionOutboxStatusInDB(currentOutboxItem.id, 'blocked_account_mismatch', {
            failureReason: binding.message,
          });
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }
        return {
          status: 'blocked_account',
          reason: binding.reason,
          message: binding.message,
        };
      }

      const fileId = metadata.fileId!;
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
        ? recordAcknowledgedReset(metadata, remoteResetRecord)
        : {};

      updateSyncMetadata({
        fileId,
        fileName: remote.meta.name || metadata.fileName || OFFICIAL_BACKUP_FILENAME,
        lastRemoteHash: remote.parsed.sha256,
        lastRemoteRevision: remote.parsed.revision,
        lastRemoteUpdatedAt: remoteUpdatedAt,
        lastRemoteHeadRevisionId: remoteHeadRevisionId,
        lastRemoteServerVersion: remoteServerVersion,
        lastError: null,
      });

      // Recuperação idempotente após timeout de rede: se o servidor já gravou exatamente o hash pendente da outbox/local
      if (effectiveHash === remote.parsed.sha256) {
        const confirmedAt = new Date().toISOString();
        const matchingIds = activeOutbox
          .filter((item) => item.localHash === effectiveHash)
          .map((item) => item.id);
        if (matchingIds.length > 0) {
          await clearOutboxItemsByIdsInDB(matchingIds);
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }

        const wasPendingOutbox = activeOutbox.some(
          (item) =>
            item.localHash === effectiveHash &&
            (item.status === 'in_flight' ||
              item.status === 'awaiting_confirmation' ||
              item.status === 'pending' ||
              item.status === 'failed')
        );

        updateSyncMetadata({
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
          status: wasPendingOutbox ? 'recovered_in_sync' : 'in_sync',
          confirmedSha256: remote.parsed.sha256,
          confirmedRevision: remote.parsed.revision,
          confirmedHeadRevisionId: remoteHeadRevisionId,
          confirmedServerVersion: remoteServerVersion,
          confirmedAt,
          remoteUpdatedAt,
          fileName: remote.meta.name || metadata.fileName || OFFICIAL_BACKUP_FILENAME,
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
        lastSyncedHash: metadata.lastSyncedHash,
        lastSyncedRevision: metadata.lastSyncedRevision,
        remoteHash: remote.parsed.sha256,
        remoteRevision: remote.parsed.revision,
        remoteIsEmpty: remoteEmpty,
        remoteParentSha256: remote.parsed.parentSha256,
      });

      const isRemoteResetAcknowledged = remoteResetRecord
        ? isResetChangeIdAcknowledged(metadata, remoteResetRecord.changeId)
        : true;

      // Proteção contra ressurreição de dados por dispositivo que ficou offline antes de um reset remoto
      const devicePredatesRemoteReset = Boolean(
        remoteResetRecord &&
          !isRemoteResetAcknowledged &&
          (metadata.lastSyncedHash === null ||
            metadata.lastSyncedRevision < remoteResetRecord.revision ||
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
        updateSyncMetadata({
          fileId,
          fileName: remote.meta.name || metadata.fileName || OFFICIAL_BACKUP_FILENAME,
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
          fileName: remote.meta.name || metadata.fileName || OFFICIAL_BACKUP_FILENAME,
          resetChangeId: remote.parsed.operation.changeId,
          localVersion: commitRes.localVersion,
        };
      }

      // Se a base remota mudou na cabeça (headRevisionId) desde o último sync e temos alterações locais não confirmadas, trata como conflito
      const headChangedUnexpectedly =
        Boolean(metadata.lastSyncedHeadRevisionId) &&
        Boolean(remoteHeadRevisionId) &&
        metadata.lastSyncedHeadRevisionId !== remoteHeadRevisionId &&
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
            conflictReason:
              'Outra sessão alterou o arquivo no Google Drive (headRevisionId divergente) enquanto este computador possuía alterações locais.',
          },
        };
      }

      if (comparison === 'local_ahead') {
        if (localEmpty && !remoteEmpty) {
          // Navegador novo ou estado vazio acidental: NUNCA sobrescreve o Google Drive.
          if (!isLocalIntentionalReset || !currentOutboxItem) {
            return {
              status: 'remote_ahead',
              fileId,
              fileName: remote.meta.name || metadata.fileName,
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
                conflictReason: baseErrReason,
              },
            };
          }
        }

        const nextRevision = Math.max(metadata.lastSyncedRevision, remote.parsed.revision) + 1;
        if (mode === 'manual' && openConfirmOnPush) {
          return {
            status: 'needs_push_confirm',
            fileId,
            fileName: remote.meta.name || metadata.fileName,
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
          : (metadata.lastConfirmedReset ?? remote.parsed.lastConfirmedReset ?? null);

        const pushOutcome = await executeConfirmedPatch({
          transport,
          token,
          fileId,
          fileName: remote.meta.name || metadata.fileName,
          stateToPush: effectiveState,
          unknownFieldsToPush: effectiveUnknown,
          metadata,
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
          await clearOutboxItemsByIdsInDB([currentOutboxItem.id]);
          onOutboxChanged?.(await listOutboxItemsFromDB());
        }

        const confirmedResetPatch = pushOutcome.confirmedOperation
          ? recordAcknowledgedReset(metadata, {
              ...pushOutcome.confirmedOperation,
              revision: pushOutcome.confirmedRevision,
            })
          : pushOutcome.confirmedLastReset
            ? { lastConfirmedReset: pushOutcome.confirmedLastReset }
            : {};

        updateSyncMetadata({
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
            },
          };
        }

        return {
          status: 'remote_ahead',
          fileId,
          fileName: remote.meta.name || metadata.fileName,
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
        metadata.lastSyncedHeadRevisionId && remoteHeadRevisionId
          ? await investigateIntermediateRevisions({
              transport,
              token,
              fileId,
              baseHeadRevisionId: metadata.lastSyncedHeadRevisionId,
              currentHeadRevisionId: remoteHeadRevisionId,
              expectedSha256: effectiveHash,
            })
          : null;

      return {
        status: 'conflict',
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
      if (choice === 'use_drive') {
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
          });
        } catch (err) {
          if (err instanceof SnapshotPersistenceError) {
            return { ok: false as const, kind: 'snapshot_error' as const, message: err.message };
          }
          throw err;
        }

        const allOutbox = await listOutboxItemsFromDB();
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

      const binding = validateAccountBinding({ session, metadata });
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
        });
      }

      const nextRevision =
        Math.max(metadata.lastSyncedRevision, liveRemote.parsed.revision) + 1;

      const allOutbox = await listOutboxItemsFromDB();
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
