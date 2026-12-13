import {
  DriveClientError,
  DriveFileSummary,
  DriveTransport,
} from '../services/googleDriveClient';
import {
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
  mergeProgressStatesSafely,
  mergeUnknownEnvelopeFields,
  OFFICIAL_BACKUP_FILENAME,
  ParseEnvelopeResult,
  parseAndValidateBackupEnvelope,
  validateAccountBinding,
} from './driveSync';
import {
  clearOutboxItemsByIdsInDB,
  listOutboxItemsFromDB,
  loadFromIndexedDB,
  SnapshotPersistenceError,
  transitionOutboxStatusInDB,
} from './indexedDbStorage';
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

  // GET obrigatório pós-PATCH (sem cache) para confirmar SHA-256, version e headRevisionId reais
  const postGet = await inspectRemoteSnapshot(transport, token, fileId);
  const confirmedHeadRevisionId =
    postGet.meta.headRevisionId ?? patchSummary.headRevisionId ?? null;
  const confirmedServerVersion = postGet.meta.version ?? patchSummary.version ?? null;
  const confirmedAt = new Date().toISOString();

  // 1) Se o GET posterior retornou hash ou revisão diferentes do enviado -> escrita concorrente ou falha de gravação
  if (
    postGet.parsed.sha256 !== envelope.sha256 ||
    postGet.parsed.revision !== envelope.revision
  ) {
    if (outboxItem) {
      await transitionOutboxStatusInDB(outboxItem.id, 'conflict', {
        failureReason:
          'O GET posterior ao PATCH retornou conteúdo divergente do enviado (escrita concorrente ou confirmação inconsistente).',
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
        conflictReason:
          revEvidence.reason ??
          'Divergência detectada no GET posterior ao PATCH entre o hash enviado e o hash confirmado no Google Drive.',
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
      status: 'pushed_confirmed';
      confirmedSha256: string;
      confirmedRevision: number;
      confirmedHeadRevisionId: string | null;
      confirmedServerVersion: string | null;
      confirmedAt: string;
      remoteUpdatedAt: string | null;
      fileName: string;
      lockMechanism: 'web_locks' | 'indexeddb_lease';
    }
  | {
      status: 'needs_push_confirm';
      fileId: string;
      fileName: string;
      nextRevision: number;
      remote: RemoteInspectionResult;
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
  updateSyncMetadata: (
    updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
  ) => void;
  onOutboxChanged?: (items: SyncOutboxItem[]) => void;
  onReloadFromDisk?: (state: StudentProgressState, unknownFields: UnknownEnvelopeFields) => void;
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

      const effectiveState = idbSnapshot.state ?? localState;
      const effectiveUnknown = idbSnapshot.unknownFields ?? localUnknownFields;
      if (idbSnapshot.state && onReloadFromDisk) {
        onReloadFromDisk(idbSnapshot.state, effectiveUnknown);
      }

      const effectiveHash =
        localHash && !idbSnapshot.state
          ? localHash
          : await computeProgressHash(effectiveState, effectiveUnknown);

      const activeOutbox = allOutbox.filter(
        (item) =>
          item.status === 'pending' ||
          item.status === 'in_flight' ||
          item.status === 'awaiting_confirmation' ||
          item.status === 'failed' ||
          item.status === 'conflict'
      );
      const currentOutboxItem = activeOutbox[activeOutbox.length - 1] ?? null;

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
            conflictReason:
              'Outra sessão alterou o arquivo no Google Drive (headRevisionId divergente) enquanto este computador possuía alterações locais.',
          },
        };
      }

      if (comparison === 'local_ahead') {
        if (localEmpty && !remoteEmpty) {
          return {
            status: 'remote_ahead',
            fileId,
            fileName: remote.meta.name || metadata.fileName,
            remote,
            blockedEmptyLocalPush: true,
          };
        }

        const nextRevision = Math.max(metadata.lastSyncedRevision, remote.parsed.revision) + 1;
        if (mode === 'manual' && openConfirmOnPush) {
          return {
            status: 'needs_push_confirm',
            fileId,
            fileName: remote.meta.name || metadata.fileName,
            nextRevision,
            remote,
          };
        }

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
        };
      }

      if (comparison === 'remote_ahead') {
        // Se existe item ativo na outbox que não bate com o remoto, nunca descarta — promove para conflito
        if (
          currentOutboxItem &&
          (currentOutboxItem.status === 'pending' ||
            currentOutboxItem.status === 'in_flight' ||
            currentOutboxItem.status === 'awaiting_confirmation')
        ) {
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
          failureReason: 'Conflito entre alterações locais e versão remota no Google Drive.',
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
          conflictReason: revEvidence?.reason,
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
          lastError: null,
        });
        return {
          ok: true as const,
          appliedChoice: choice,
          message: 'Dados do Google Drive aplicados. Snapshot anterior salvo no IndexedDB.',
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
