import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createOfficialBackupFile,
  DriveClientError,
  DriveFileSummary,
  findOfficialBackupFiles,
  getInMemoryAccessToken,
  googleDriveTransport,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
  openDriveJsonPicker,
  resolveGoogleSessionIdentity,
} from '../services/googleDriveClient';
import {
  DriveResetRecord,
  DriveSyncMetadata,
  DriveSyncSituation,
  GoogleSessionIdentity,
  LocalSnapshotRecord,
  StudentProgressState,
  SyncConflictContext,
  SyncOutboxItem,
  SyncResolutionChoice,
  UnknownEnvelopeFields,
} from '../types';
import {
  AUTO_SYNC_DEBOUNCE_MS,
  AUTOSAVE_INTERVAL_MS,
  computeMeaningfulChangeKey,
  isMeaningfullyEmptyProgress,
  OFFICIAL_BACKUP_FILENAME,
  recordAcknowledgedReset,
  validateAccountBinding,
} from '../utils/driveSync';
import {
  clearOutboxItemsByIdsInDB,
  listOutboxItemsFromDB,
  SnapshotPersistenceError,
} from '../utils/indexedDbStorage';
import { useOnlineStatus } from '../utils/pwa';
import {
  BACKGROUND_POLL_MIN_INTERVAL_MS,
  classifySyncError,
  computeAutoRetryDelayMs,
  executeConfirmedManualPush,
  executeSafeConflictResolution,
  executeSafeSyncCycle,
  inspectRemoteSnapshot,
  MAX_AUTO_SYNC_RETRIES,
  resolveStartupAuthPhase,
  StartupAuthPhase,
  SyncCycleResult,
  VISIBILITY_SYNC_COOLDOWN_MS,
} from '../utils/syncEngine';
import { canGuaranteeCrossTabMutex } from '../utils/tabCoordinator';

export type DriveModalState =
  | null
  | {
      kind: 'auth_prompt';
      mode: 'first_access' | 'reconnect';
      email?: string | null;
    }
  | {
      kind: 'link_or_create';
      foundFiles: DriveFileSummary[];
    }
  | {
      kind: 'confirm_create';
    }
  | {
      kind: 'confirm_push';
      fileId: string;
      fileName: string;
      nextRevision: number;
      isIntentionalReset?: boolean;
    }
  | {
      kind: 'confirm_restore';
      fileId: string;
      fileName: string;
      remoteState: StudentProgressState;
      remoteHash: string;
      remoteRevision: number;
      remoteUpdatedAt: string | null;
      remoteHeadRevisionId?: string | null;
      remoteServerVersion?: string | null;
      remoteUnknownFields: UnknownEnvelopeFields;
      remoteIntentionalReset?: DriveResetRecord | null;
    }
  | {
      kind: 'conflict';
      context: SyncConflictContext;
    };

interface UseDriveSyncParams {
  tabId: string;
  state: StudentProgressState;
  isHydrated: boolean;
  localHash: string;
  localPersistenceConfirmed: boolean;
  hasPendingChanges: boolean;
  outboxItems: SyncOutboxItem[];
  syncMetadata: DriveSyncMetadata;
  unknownFields: UnknownEnvelopeFields;
  updateSyncMetadata: (
    updater: Partial<DriveSyncMetadata> | ((prev: DriveSyncMetadata) => DriveSyncMetadata)
  ) => void;
  saveLocalSnapshot: (
    reason: LocalSnapshotRecord['reason'],
    targetState?: StudentProgressState
  ) => Promise<LocalSnapshotRecord>;
  buildBackupEnvelopeText: (
    revisionOverride?: number,
    lineage?: { parentSha256?: string | null; baseHeadRevisionId?: string | null }
  ) => Promise<{ jsonText: string; sha256: string; revision: number }>;
  applySyncedState: (params: {
    nextState: StudentProgressState;
    unknownFields?: UnknownEnvelopeFields;
    snapshotReason?: LocalSnapshotRecord['reason'];
    enqueueOutbox?: boolean;
    clearOutbox?: boolean;
  }) => Promise<void>;
  refreshOutboxFromDB: () => Promise<SyncOutboxItem[]>;
  reloadStateFromIndexedDB: () => Promise<void>;
  broadcastSyncCompleted: (hash: string, revision: number) => void;
  notify: (message: string) => void;
}

function formatCountdown(msRemaining: number | null): string {
  if (msRemaining === null) return 'Inativo';
  if (msRemaining <= 0) return 'Sincronizando…';
  const totalSec = Math.ceil(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function isIdentityProven(identity: GoogleSessionIdentity | null): identity is GoogleSessionIdentity {
  return Boolean(
    identity &&
      identity.firebaseUid &&
      identity.googleAccountId &&
      identity.drivePermissionId &&
      identity.projectId
  );
}

export function useDriveSync({
  tabId,
  state,
  isHydrated,
  localHash,
  localPersistenceConfirmed,
  hasPendingChanges,
  outboxItems,
  syncMetadata,
  unknownFields,
  updateSyncMetadata,
  saveLocalSnapshot,
  buildBackupEnvelopeText,
  applySyncedState,
  refreshOutboxFromDB,
  reloadStateFromIndexedDB,
  broadcastSyncCompleted,
  notify,
}: UseDriveSyncParams) {
  const [googleUser, setGoogleUser] = useState<{
    email: string | null;
    displayName: string | null;
  } | null>(null);
  const [isAuthInitialized, setIsAuthInitialized] = useState<boolean>(false);
  const [authPromptDismissed, setAuthPromptDismissed] = useState<boolean>(false);
  const [sessionIdentity, setSessionIdentity] = useState<GoogleSessionIdentity | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(() => Boolean(getInMemoryAccessToken()));
  const [needsReconnect, setNeedsReconnect] = useState<boolean>(false);
  const [accountBlockedReason, setAccountBlockedReason] = useState<string | null>(null);
  const [concurrencyBlockedReason, setConcurrencyBlockedReason] = useState<string | null>(() =>
    canGuaranteeCrossTabMutex()
      ? null
      : 'Sincronização automática suspensa: o navegador não oferece Web Locks nem IndexedDB para coordenação entre abas.'
  );
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [modalState, setModalState] = useState<DriveModalState>(null);
  const [nextDebounceSyncAt, setNextDebounceSyncAt] = useState<number | null>(null);
  const [nextPeriodicSyncAt, setNextPeriodicSyncAt] = useState<number | null>(null);
  const [recoveryAttemptCount, setRecoveryAttemptCount] = useState<number>(0);
  const [nextRetryAt, setNextRetryAt] = useState<number | null>(null);
  const [autosaveCycle, setAutosaveCycle] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isOnline = useOnlineStatus();

  const stateRef = useRef(state);
  const localHashRef = useRef(localHash);
  const localPersistenceRef = useRef(localPersistenceConfirmed);
  const hasPendingRef = useRef(hasPendingChanges);
  const syncMetaRef = useRef(syncMetadata);
  const unknownRef = useRef(unknownFields);
  const sessionIdentityRef = useRef(sessionIdentity);
  const isBusyRef = useRef(isBusy);
  const isOnlineRef = useRef(isOnline);
  const syncLockRef = useRef<boolean>(false);
  const modalRef = useRef(modalState);
  const appOpenCheckedRef = useRef<string | null>(null);
  const lastMeaningfulKeyRef = useRef<string | null>(null);
  const wasOnlineRef = useRef<boolean>(isOnline);
  const authPromptDismissedRef = useRef<boolean>(authPromptDismissed);
  const recoveryAttemptCountRef = useRef<number>(recoveryAttemptCount);
  const retryTimerRef = useRef<number | null>(null);
  const fifoDrainTimerRef = useRef<number | null>(null);
  const lastSyncCompletedAtRef = useRef<number>(0);
  const isConnectedRef = useRef<boolean>(isConnected);

  stateRef.current = state;
  localHashRef.current = localHash;
  localPersistenceRef.current = localPersistenceConfirmed;
  hasPendingRef.current = hasPendingChanges;
  syncMetaRef.current = syncMetadata;
  unknownRef.current = unknownFields;
  sessionIdentityRef.current = sessionIdentity;
  isBusyRef.current = isBusy;
  isOnlineRef.current = isOnline;
  modalRef.current = modalState;
  authPromptDismissedRef.current = authPromptDismissed;
  recoveryAttemptCountRef.current = recoveryAttemptCount;
  isConnectedRef.current = isConnected;

  const clearScheduledRetries = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (fifoDrainTimerRef.current !== null) {
      window.clearTimeout(fifoDrainTimerRef.current);
      fifoDrainTimerRef.current = null;
    }
    recoveryAttemptCountRef.current = 0;
    setRecoveryAttemptCount(0);
    setNextRetryAt(null);
  }, []);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
      if (fifoDrainTimerRef.current !== null) window.clearTimeout(fifoDrainTimerRef.current);
    };
  }, []);

  const pendingResetKey = useMemo(() => {
    const resetItem = outboxItems.find((item) => item.operationType === 'intentional_reset');
    return resetItem ? resetItem.changeId : '';
  }, [outboxItems]);

  const meaningfulChangeKey = useMemo(
    () => `${computeMeaningfulChangeKey(state)}::${pendingResetKey}`,
    [pendingResetKey, state]
  );

  const startupAuthPhase: StartupAuthPhase = useMemo(
    () =>
      resolveStartupAuthPhase({
        isHydrated,
        isAuthInitialized,
        isConnected,
        needsReconnect,
        hasBoundFile: Boolean(syncMetadata.fileId),
        authDismissed: authPromptDismissed,
        isOnline,
      }),
    [
      authPromptDismissed,
      isAuthInitialized,
      isConnected,
      isHydrated,
      isOnline,
      needsReconnect,
      syncMetadata.fileId,
    ]
  );

  // Não abre modal automático de login na inicialização; o botão "Conectar com Google" fica visível ao lado do ícone de backup
  useEffect(() => {
    if (isConnected && modalRef.current?.kind === 'auth_prompt') {
      setModalState(null);
    }
  }, [isConnected]);

  const dismissAuthPrompt = useCallback(() => {
    authPromptDismissedRef.current = true;
    setAuthPromptDismissed(true);
    if (modalRef.current?.kind === 'auth_prompt') {
      setModalState(null);
    }
  }, []);

  // Verifica continuamente incompatibilidade de conta quando conectado + arquivo vinculado
  useEffect(() => {
    if (!isConnected || !syncMetadata.fileId) {
      setAccountBlockedReason(null);
      return;
    }
    const binding = validateAccountBinding({
      session: sessionIdentity,
      metadata: syncMetadata,
      outboxItems,
      expectedFileId: syncMetadata.fileId,
    });
    if (!binding.allowed && binding.reason !== 'NOT_BOUND') {
      setAccountBlockedReason(binding.message);
    } else {
      setAccountBlockedReason(null);
    }
  }, [isConnected, outboxItems, sessionIdentity, syncMetadata]);

  // Inicializa listener do Firebase Auth (sem guardar token em storage)
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      async (user, token) => {
        setGoogleUser({ email: user.email, displayName: user.displayName });
        setIsConnected(true);
        setNeedsReconnect(false);
        setIsAuthInitialized(true);
        try {
          const identity = await resolveGoogleSessionIdentity(user, token);
          setSessionIdentity(identity);
        } catch {
          setSessionIdentity(null);
        }
      },
      (user) => {
        setIsAuthInitialized(true);
        if (user) {
          setGoogleUser({ email: user.email, displayName: user.displayName });
          setSessionIdentity(null);
          setIsConnected(false);
          setNeedsReconnect(true);
        } else {
          setGoogleUser(null);
          setSessionIdentity(null);
          setIsConnected(false);
          setNeedsReconnect(false);
        }
      },
      () => {
        setIsAuthInitialized(true);
      }
    );
    return unsubscribe;
  }, []);

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      const classified = classifySyncError(err);
      if (classified.category === 'cancelled') {
        authPromptDismissedRef.current = true;
        setAuthPromptDismissed(true);
        if (modalRef.current?.kind === 'auth_prompt') {
          setModalState(null);
        }
        setStatusFeedback({ ok: false, text: 'Autenticação cancelada. Você pode continuar estudando no modo local.' });
        return classified;
      }
      if (classified.requiresReconnect) {
        clearScheduledRetries();
        appOpenCheckedRef.current = null;
        setIsConnected(false);
        setSessionIdentity(null);
        setNeedsReconnect(true);
      }
      const msg = classified.message || fallbackMessage;
      updateSyncMetadata({ lastError: msg });
      setStatusFeedback({ ok: false, text: msg });
      return classified;
    },
    [clearScheduledRetries, updateSyncMetadata]
  );

  const applySyncCycleResult = useCallback(
    (
      result: SyncCycleResult,
      options?: { silentIfInSync?: boolean }
    ): SyncCycleResult => {
      if (result.status === 'blocked_concurrency') {
        clearScheduledRetries();
        setConcurrencyBlockedReason(result.reason);
        updateSyncMetadata({ lastError: result.reason });
        setStatusFeedback({ ok: false, text: result.reason });
        return result;
      }

      if (result.status === 'blocked_local_persistence') {
        clearScheduledRetries();
        updateSyncMetadata({ lastError: result.message });
        setStatusFeedback({ ok: false, text: result.message });
        return result;
      }

      if (result.status === 'blocked_account') {
        clearScheduledRetries();
        setAccountBlockedReason(result.message);
        updateSyncMetadata({ lastError: result.message });
        setStatusFeedback({ ok: false, text: result.message });
        return result;
      }

      if (result.status === 'skipped_busy') {
        return result;
      }

      if (result.status === 'in_sync' || result.status === 'recovered_in_sync') {
        clearScheduledRetries();
        lastSyncCompletedAtRef.current = Date.now();
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        if (result.status === 'recovered_in_sync') {
          setStatusFeedback({
            ok: true,
            text: 'Alteração pendente confirmada no Google Drive via GET; fila limpa sem duplicação.',
          });
        } else if (!options?.silentIfInSync) {
          setStatusFeedback({
            ok: true,
            text: 'Os dados deste computador já estão sincronizados com o Google Drive.',
          });
        }
        return result;
      }

      if (result.status === 'auto_restored') {
        clearScheduledRetries();
        lastSyncCompletedAtRef.current = Date.now();
        lastMeaningfulKeyRef.current = `${computeMeaningfulChangeKey(result.appliedState)}::`;
        setNextDebounceSyncAt(null);
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        setStatusFeedback({
          ok: true,
          text: result.hadLocalProgressReplaced
            ? 'Progresso atualizado automaticamente a partir do Google Drive (snapshot anterior preservado).'
            : 'Estudos carregados automaticamente do Google Drive.',
        });
        return result;
      }

      if (result.status === 'applied_remote_reset') {
        clearScheduledRetries();
        lastSyncCompletedAtRef.current = Date.now();
        if (result.appliedState) {
          lastMeaningfulKeyRef.current = `${computeMeaningfulChangeKey(result.appliedState)}::`;
        }
        setNextDebounceSyncAt(null);
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        setStatusFeedback({
          ok: true,
          text: 'Progresso zerado neste computador conforme reset intencional confirmado no Google Drive. Snapshot anterior salvo no IndexedDB.',
        });
        notify('Reset intencional aplicado a partir do Google Drive.');
        return result;
      }

      if (result.status === 'pushed_confirmed') {
        clearScheduledRetries();
        lastSyncCompletedAtRef.current = Date.now();
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        const hasMoreQueued = (result.remainingOutboxCount ?? 0) > 0;
        setStatusFeedback({
          ok: true,
          text: result.isIntentionalReset
            ? hasMoreQueued
              ? 'Reset intencional confirmado no Drive; novas alterações pós-reset serão enviadas em seguida.'
              : 'Reset intencional enviado e confirmado no Google Drive.'
            : hasMoreQueued
              ? 'Etapa sincronizada no Drive; enviando próxima pendência da fila…'
              : 'Sincronização automática concluída e confirmada no Google Drive.',
        });
        return result;
      }

      if (result.status === 'needs_push_confirm') {
        clearScheduledRetries();
        setModalState({
          kind: 'confirm_push',
          fileId: result.fileId,
          fileName: result.fileName,
          nextRevision: result.nextRevision,
          isIntentionalReset: result.isIntentionalReset,
        });
        return result;
      }

      if (result.status === 'remote_ahead') {
        clearScheduledRetries();
        if (result.blockedEmptyLocalPush) {
          setStatusFeedback({
            ok: false,
            text: 'Envio bloqueado por segurança: este computador está sem progresso enquanto o Google Drive possui dados salvos.',
          });
        }
        const remoteResetRecord: DriveResetRecord | null = result.remote.parsed.operation
          ? {
              ...result.remote.parsed.operation,
              revision: result.remote.parsed.revision,
            }
          : (result.remote.parsed.lastConfirmedReset ?? null);
        setModalState({
          kind: 'confirm_restore',
          fileId: result.fileId,
          fileName: result.fileName,
          remoteState: result.remote.parsed.state,
          remoteHash: result.remote.parsed.sha256,
          remoteRevision: result.remote.parsed.revision,
          remoteUpdatedAt:
            result.remote.parsed.updatedAt ?? result.remote.meta.modifiedTime ?? null,
          remoteHeadRevisionId: result.remote.meta.headRevisionId ?? null,
          remoteServerVersion: result.remote.meta.version ?? null,
          remoteUnknownFields: result.remote.parsed.unknownFields,
          remoteIntentionalReset: remoteResetRecord,
        });
        return result;
      }

      if (result.status === 'conflict') {
        clearScheduledRetries();
        setModalState({
          kind: 'conflict',
          context: result.context,
        });
        if (result.message) {
          setStatusFeedback({ ok: false, text: result.message });
        }
      }
      return result;
    },
    [broadcastSyncCompleted, clearScheduledRetries, notify, updateSyncMetadata]
  );

  const runSyncCycleWithUI = useCallback(
    async (
      mode: 'auto' | 'manual',
      options?: {
        silentIfInSync?: boolean;
        openConfirmOnPush?: boolean;
        autoApplySafeRemote?: boolean;
      }
    ) => {
      const token = getInMemoryAccessToken();
      const fileId = syncMetaRef.current.fileId;
      if (!token || !fileId) return null;

      const result = await executeSafeSyncCycle({
        transport: googleDriveTransport,
        token,
        tabId,
        session: sessionIdentityRef.current,
        metadata: syncMetaRef.current,
        localState: stateRef.current,
        localUnknownFields: unknownRef.current,
        localHash: localHashRef.current,
        localPersistenceConfirmed: localPersistenceRef.current,
        mode,
        openConfirmOnPush: options?.openConfirmOnPush ?? false,
        autoApplySafeRemote: options?.autoApplySafeRemote ?? true,
        saveLocalSnapshot,
        updateSyncMetadata,
        onOutboxChanged: () => {
          void refreshOutboxFromDB();
        },
        onReloadFromDisk: () => {
          void reloadStateFromIndexedDB();
        },
      });

      return applySyncCycleResult(result, { silentIfInSync: options?.silentIfInSync });
    },
    [
      applySyncCycleResult,
      refreshOutboxFromDB,
      reloadStateFromIndexedDB,
      saveLocalSnapshot,
      tabId,
      updateSyncMetadata,
    ]
  );

  const scheduleRetryRef = useRef<(reasonText?: string) => void>(() => {});

  // Núcleo único e seguro de sincronização automática com backoff exponencial e drenagem FIFO
  const runSafeAutoSync = useCallback(
    async (reason: 'open' | 'debounced' | 'periodic' | 'online' | 'visibility' | 'retry') => {
      if (
        syncLockRef.current ||
        isBusyRef.current ||
        (modalRef.current !== null && modalRef.current.kind !== 'auth_prompt') ||
        !syncMetaRef.current.autoSyncEnabled ||
        !isOnlineRef.current ||
        !localPersistenceRef.current
      ) {
        return;
      }

      const token = getInMemoryAccessToken();
      const fileId = syncMetaRef.current.fileId;
      if (!token || !fileId) return;

      if (reason !== 'retry' && retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (fifoDrainTimerRef.current !== null) {
        window.clearTimeout(fifoDrainTimerRef.current);
        fifoDrainTimerRef.current = null;
      }

      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel(
        reason === 'open'
          ? 'Verificando e sincronizando estudos no Google Drive...'
          : reason === 'retry'
            ? 'Recuperando sincronização automática com segurança...'
            : 'Sincronizando alterações automaticamente com o Google Drive...'
      );

      let shouldDrainNextFifo = false;
      try {
        const result = await runSyncCycleWithUI('auto', {
          silentIfInSync: true,
          openConfirmOnPush: false,
          autoApplySafeRemote: true,
        });
        if (result?.status === 'skipped_busy') {
          scheduleRetryRef.current('Outra aba está sincronizando no momento; tentando novamente…');
        } else if (
          result?.status === 'pushed_confirmed' &&
          (result.remainingOutboxCount ?? 0) > 0
        ) {
          shouldDrainNextFifo = true;
        }
      } catch (err) {
        const classified = handleDriveError(
          err,
          'Falha na sincronização automática com o Google Drive.'
        );
        if (classified.transient && !classified.requiresReconnect && isOnlineRef.current) {
          scheduleRetryRef.current(classified.message);
        } else {
          clearScheduledRetries();
        }
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
        setNextDebounceSyncAt(null);
        if (hasPendingRef.current) {
          setAutosaveCycle((c) => c + 1);
        }
        if (shouldDrainNextFifo) {
          fifoDrainTimerRef.current = window.setTimeout(() => {
            fifoDrainTimerRef.current = null;
            void runSafeAutoSync('retry');
          }, 450);
        }
      }
    },
    [clearScheduledRetries, handleDriveError, runSyncCycleWithUI]
  );

  scheduleRetryRef.current = (reasonText?: string) => {
    if (
      !syncMetaRef.current.autoSyncEnabled ||
      !isOnlineRef.current ||
      !isConnectedRef.current ||
      !syncMetaRef.current.fileId
    ) {
      return;
    }
    const nextAttempt = recoveryAttemptCountRef.current + 1;
    if (nextAttempt > MAX_AUTO_SYNC_RETRIES) {
      setNextRetryAt(null);
      updateSyncMetadata({
        lastError:
          reasonText ??
          'Não foi possível concluir a sincronização automática após novas tentativas. Suas alterações seguem protegidas na fila local.',
      });
      return;
    }
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
    }
    const delayMs = computeAutoRetryDelayMs(nextAttempt);
    recoveryAttemptCountRef.current = nextAttempt;
    setRecoveryAttemptCount(nextAttempt);
    setNextRetryAt(Date.now() + delayMs);
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      void runSafeAutoSync('retry');
    }, delayMs);
  };

  // Trigger 1 (automático): Verificação e restauração/envio seguro ao abrir o app ou reconectar
  useEffect(() => {
    const fileId = syncMetadata.fileId;
    if (
      !isHydrated ||
      !localPersistenceConfirmed ||
      !isConnected ||
      !sessionIdentity ||
      !fileId ||
      !isOnline ||
      syncLockRef.current
    ) {
      return;
    }
    const token = getInMemoryAccessToken();
    if (!token) return;

    const checkKey = `${fileId}:${sessionIdentity.firebaseUid}:${sessionIdentity.drivePermissionId ?? ''}:${token.slice(-10)}`;
    if (appOpenCheckedRef.current === checkKey) return;
    appOpenCheckedRef.current = checkKey;

    if (syncMetadata.autoSyncEnabled) {
      void runSafeAutoSync('open');
      return;
    }

    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Verificando arquivo oficial no Google Drive...');
    void runSyncCycleWithUI('manual', {
      silentIfInSync: true,
      openConfirmOnPush: false,
      autoApplySafeRemote: true,
    })
      .catch((err) => {
        handleDriveError(err, 'Não foi possível verificar o backup ao abrir o PetroLab.');
      })
      .finally(() => {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
      });
  }, [
    handleDriveError,
    isConnected,
    isHydrated,
    isOnline,
    localPersistenceConfirmed,
    runSafeAutoSync,
    runSyncCycleWithUI,
    sessionIdentity,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  // Trigger 2 (automático inteligente): Debounce de 12s após alterações reais de estudo
  useEffect(() => {
    if (!isHydrated) return;

    if (lastMeaningfulKeyRef.current === null) {
      lastMeaningfulKeyRef.current = meaningfulChangeKey;
      return;
    }

    if (lastMeaningfulKeyRef.current === meaningfulChangeKey) {
      return;
    }
    lastMeaningfulKeyRef.current = meaningfulChangeKey;

    if (
      !localPersistenceConfirmed ||
      !isConnected ||
      !syncMetadata.fileId ||
      !syncMetadata.autoSyncEnabled ||
      !isOnline ||
      Boolean(accountBlockedReason) ||
      Boolean(concurrencyBlockedReason)
    ) {
      setNextDebounceSyncAt(null);
      return;
    }

    const target = Date.now() + AUTO_SYNC_DEBOUNCE_MS;
    setNextDebounceSyncAt(target);

    const timeoutId = window.setTimeout(() => {
      if (hasPendingRef.current) {
        void runSafeAutoSync('debounced');
      } else {
        setNextDebounceSyncAt(null);
      }
    }, AUTO_SYNC_DEBOUNCE_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    accountBlockedReason,
    concurrencyBlockedReason,
    isConnected,
    isHydrated,
    isOnline,
    localPersistenceConfirmed,
    meaningfulChangeKey,
    runSafeAutoSync,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  // Trigger 3 (automático periódico a cada 3 minutos): envia pendências E consulta novidades remotas entre navegadores
  useEffect(() => {
    if (
      !localPersistenceConfirmed ||
      !isConnected ||
      !syncMetadata.fileId ||
      !syncMetadata.autoSyncEnabled ||
      !isOnline ||
      Boolean(accountBlockedReason) ||
      Boolean(concurrencyBlockedReason)
    ) {
      setNextPeriodicSyncAt(null);
      return;
    }

    const target = Date.now() + AUTOSAVE_INTERVAL_MS;
    setNextPeriodicSyncAt(target);

    const timeoutId = window.setTimeout(() => {
      const elapsedSinceLast = Date.now() - lastSyncCompletedAtRef.current;
      if (
        hasPendingRef.current ||
        (document.visibilityState === 'visible' && elapsedSinceLast >= BACKGROUND_POLL_MIN_INTERVAL_MS)
      ) {
        void runSafeAutoSync('periodic');
      } else {
        setAutosaveCycle((c) => c + 1);
      }
    }, AUTOSAVE_INTERVAL_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    accountBlockedReason,
    autosaveCycle,
    concurrencyBlockedReason,
    isConnected,
    isOnline,
    localPersistenceConfirmed,
    runSafeAutoSync,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  // Trigger 4 (automático): Retomada segura com revalidação remota ao voltar a ficar online
  useEffect(() => {
    const wasOnline = wasOnlineRef.current;
    wasOnlineRef.current = isOnline;
    if (!isOnline) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setNextRetryAt(null);
      return;
    }
    if (
      !wasOnline &&
      isOnline &&
      isHydrated &&
      localPersistenceConfirmed &&
      isConnected &&
      syncMetadata.fileId &&
      syncMetadata.autoSyncEnabled
    ) {
      clearScheduledRetries();
      void runSafeAutoSync('online');
    }
  }, [
    clearScheduledRetries,
    isConnected,
    isHydrated,
    isOnline,
    localPersistenceConfirmed,
    runSafeAutoSync,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  // Contador regressivo para UI
  const nextAutoSyncAt = useMemo(() => {
    if (nextRetryAt) return nextRetryAt;
    if (nextDebounceSyncAt && nextPeriodicSyncAt) {
      return Math.min(nextDebounceSyncAt, nextPeriodicSyncAt);
    }
    return nextDebounceSyncAt ?? nextPeriodicSyncAt;
  }, [nextDebounceSyncAt, nextPeriodicSyncAt, nextRetryAt]);

  useEffect(() => {
    if (!nextAutoSyncAt) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [nextAutoSyncAt]);

  // Trigger 5 (ao ocultar ou retornar à aba): flush seguro ao ocultar e revalidação automática ao retornar (com cooldown)
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (hasPendingRef.current) {
          void runSafeAutoSync('visibility');
        }
        return;
      }

      if (document.visibilityState === 'visible') {
        const elapsedSinceLast = Date.now() - lastSyncCompletedAtRef.current;
        if (hasPendingRef.current || elapsedSinceLast >= VISIBILITY_SYNC_COOLDOWN_MS) {
          void runSafeAutoSync('visibility');
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [runSafeAutoSync]);

  const bindSpecificFile = useCallback(
    async (file: DriveFileSummary, options?: { autoMode?: boolean }) => {
      if (syncLockRef.current) return;
      const token = getInMemoryAccessToken();
      const identity = sessionIdentityRef.current;
      if (!token) return;
      if (!isIdentityProven(identity)) {
        setStatusFeedback({
          ok: false,
          text: 'Não foi possível comprovar a identidade Google da sessão atual. Reconecte antes de vincular.',
        });
        return;
      }

      const autoMode = options?.autoMode ?? true;
      setModalState(null);
      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel(`Validando e vinculando ${file.name}...`);
      let shouldDrainNextFifo = false;
      try {
        const remote = await inspectRemoteSnapshot(googleDriveTransport, token, file.id);

        const nextMeta: DriveSyncMetadata = {
          ...syncMetaRef.current,
          fileId: remote.meta.id || file.id,
          fileName: remote.meta.name || file.name || OFFICIAL_BACKUP_FILENAME,
          boundAccountUid: identity.firebaseUid,
          boundGoogleAccountId: identity.googleAccountId,
          boundDrivePermissionId: identity.drivePermissionId,
          boundAccountEmail: identity.email,
          boundProjectId: identity.projectId,
          lastRemoteHash: remote.parsed.sha256,
          lastRemoteRevision: remote.parsed.revision,
          lastRemoteUpdatedAt: remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
          lastRemoteHeadRevisionId: remote.meta.headRevisionId ?? null,
          lastRemoteServerVersion: remote.meta.version ?? null,
          lastError: null,
        };
        updateSyncMetadata(nextMeta);
        syncMetaRef.current = nextMeta;
        setAccountBlockedReason(null);

        const result = await executeSafeSyncCycle({
          transport: googleDriveTransport,
          token,
          tabId,
          session: identity,
          metadata: nextMeta,
          localState: stateRef.current,
          localUnknownFields: unknownRef.current,
          localHash: localHashRef.current,
          localPersistenceConfirmed: localPersistenceRef.current,
          mode: autoMode ? 'auto' : 'manual',
          openConfirmOnPush: false,
          autoApplySafeRemote: true,
          saveLocalSnapshot,
          updateSyncMetadata,
          onOutboxChanged: () => {
            void refreshOutboxFromDB();
          },
          onReloadFromDisk: () => {
            void reloadStateFromIndexedDB();
          },
        });

        applySyncCycleResult(result, { silentIfInSync: false });
        if (result.status === 'pushed_confirmed' && (result.remainingOutboxCount ?? 0) > 0) {
          shouldDrainNextFifo = true;
        }
        appOpenCheckedRef.current = `${nextMeta.fileId}:${identity.firebaseUid}:${identity.drivePermissionId ?? ''}:${token.slice(-10)}`;
      } catch (err) {
        handleDriveError(err, 'Não foi possível ler ou validar o arquivo selecionado.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
        if (shouldDrainNextFifo) {
          fifoDrainTimerRef.current = window.setTimeout(() => {
            fifoDrainTimerRef.current = null;
            void runSafeAutoSync('retry');
          }, 450);
        }
      }
    },
    [
      applySyncCycleResult,
      handleDriveError,
      refreshOutboxFromDB,
      reloadStateFromIndexedDB,
      runSafeAutoSync,
      saveLocalSnapshot,
      tabId,
      updateSyncMetadata,
    ]
  );

  const connectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Conectando conta Google e validando identidade...');
    setStatusFeedback(null);
    let autoBindCandidate: DriveFileSummary | null = null;
    try {
      const { user, accessToken, identity } = await googleSignIn();
      authPromptDismissedRef.current = false;
      setAuthPromptDismissed(false);
      setGoogleUser({ email: user.email, displayName: user.displayName });
      setSessionIdentity(identity);
      sessionIdentityRef.current = identity;
      setIsConnected(true);
      setNeedsReconnect(false);
      setIsAuthInitialized(true);
      clearScheduledRetries();
      updateSyncMetadata({ lastError: null });

      if (modalRef.current?.kind === 'auth_prompt') {
        setModalState(null);
      }

      if (!isIdentityProven(identity)) {
        const msg =
          'Conta autenticada, porém não foi possível comprovar integralmente o Google ID e o Drive permissionId. O PATCH automático permanecerá bloqueado.';
        setAccountBlockedReason(msg);
        setStatusFeedback({ ok: false, text: msg });
        return;
      }

      const currentMeta = syncMetaRef.current;
      if (currentMeta.fileId) {
        const currentOutbox = await listOutboxItemsFromDB();
        const binding = validateAccountBinding({
          session: identity,
          metadata: currentMeta,
          outboxItems: currentOutbox,
          expectedFileId: currentMeta.fileId,
        });
        if (!binding.allowed && binding.reason === 'ACCOUNT_MISMATCH') {
          setAccountBlockedReason(binding.message);
          updateSyncMetadata({ lastError: binding.message });
          setStatusFeedback({ ok: false, text: binding.message });
          notify('Troca de conta detectada: envio automático bloqueado.');
          return;
        }
        // Limpa marcador de checagem inicial para garantir verificação imediata na reconexão
        appOpenCheckedRef.current = null;
      }

      setStatusFeedback({
        ok: true,
        text: `Conta Google conectada (${identity.email ?? user.email ?? 'usuário autenticado'}).`,
      });

      if (!currentMeta.fileId) {
        setBusyLabel('Procurando PETROLAB_NIVELAMENTO_BACKUP.json no Google Drive...');
        const foundFiles = await findOfficialBackupFiles(accessToken);
        if (foundFiles.length === 1) {
          // Vinculação e restauração/sincronização automática quando há exatamente 1 arquivo oficial
          autoBindCandidate = foundFiles[0];
        } else {
          // 0 ou múltiplos arquivos exigem decisão explícita para evitar duplicatas ou escolha errada
          setModalState({ kind: 'link_or_create', foundFiles });
        }
      }
    } catch (err) {
      handleDriveError(err, 'Não foi possível conectar com o Google.');
    } finally {
      setIsBusy(false);
      setBusyLabel(null);
    }

    if (autoBindCandidate) {
      await bindSpecificFile(autoBindCandidate, { autoMode: true });
    }
  }, [bindSpecificFile, clearScheduledRetries, handleDriveError, notify, updateSyncMetadata]);

  const disconnectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Desconectando conta Google...');
    clearScheduledRetries();
    try {
      await googleSignOut();
      authPromptDismissedRef.current = true;
      setAuthPromptDismissed(true);
      setGoogleUser(null);
      setSessionIdentity(null);
      setIsConnected(false);
      setNeedsReconnect(false);
      setAccountBlockedReason(null);
      appOpenCheckedRef.current = null;
      setNextDebounceSyncAt(null);
      setNextPeriodicSyncAt(null);
      if (modalRef.current?.kind === 'auth_prompt') {
        setModalState(null);
      }
      setStatusFeedback({
        ok: true,
        text: 'Conta Google desconectada. Seus dados locais e a fila de sincronização permanecem preservados no IndexedDB.',
      });
      notify('Conta Google desconectada.');
    } catch (err) {
      handleDriveError(err, 'Erro ao desconectar conta Google.');
    } finally {
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [clearScheduledRetries, handleDriveError, notify]);

  const linkOfficialFile = useCallback(async () => {
    if (syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    if (!token) {
      setStatusFeedback({
        ok: false,
        text: 'Conecte sua conta Google antes de vincular o arquivo oficial.',
      });
      return;
    }

    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Procurando PETROLAB_NIVELAMENTO_BACKUP.json no Google Drive...');
    setStatusFeedback(null);
    let singleCandidate: DriveFileSummary | null = null;
    try {
      const foundFiles = await findOfficialBackupFiles(token);
      if (foundFiles.length === 1 && !syncMetaRef.current.fileId) {
        singleCandidate = foundFiles[0];
      } else {
        setModalState({ kind: 'link_or_create', foundFiles });
      }
    } catch (err) {
      handleDriveError(err, 'Não foi possível consultar o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }

    if (singleCandidate) {
      await bindSpecificFile(singleCandidate, { autoMode: true });
    }
  }, [bindSpecificFile, handleDriveError]);

  const pickFileWithGooglePicker = useCallback(async () => {
    if (syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    if (!token) return;
    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Abrindo Google Picker...');
    let picked: DriveFileSummary | null = null;
    try {
      picked = await openDriveJsonPicker(token);
      if (!picked) {
        setStatusFeedback({ ok: false, text: 'Seleção no Google Picker cancelada.' });
      }
    } catch (err) {
      handleDriveError(err, 'Não foi possível selecionar o arquivo pelo Google Picker.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
    if (picked) {
      await bindSpecificFile(picked);
    }
  }, [bindSpecificFile, handleDriveError]);

  const requestCreateOfficialFile = useCallback(() => {
    setModalState({ kind: 'confirm_create' });
  }, []);

  const confirmCreateOfficialFile = useCallback(async () => {
    if (syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    const identity = sessionIdentityRef.current;
    if (!token) return;
    if (!isIdentityProven(identity)) {
      setModalState(null);
      setStatusFeedback({
        ok: false,
        text: 'Criação bloqueada: identidade Google (UID, Google ID e Drive permissionId) não pôde ser comprovada.',
      });
      return;
    }

    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel(`Criando ${OFFICIAL_BACKUP_FILENAME} e confirmando via GET...`);
    try {
      const existing = await findOfficialBackupFiles(token);
      if (existing.length > 0) {
        setModalState({ kind: 'link_or_create', foundFiles: existing });
        setStatusFeedback({
          ok: false,
          text: 'Já existe um arquivo oficial no Google Drive. Vincule o existente para evitar duplicatas.',
        });
        return;
      }

      const { jsonText, sha256 } = await buildBackupEnvelopeText(1, {
        parentSha256: null,
        baseHeadRevisionId: null,
      });
      const created = await createOfficialBackupFile(token, jsonText);
      const confirmed = await inspectRemoteSnapshot(googleDriveTransport, token, created.id);
      if (confirmed.parsed.sha256 !== sha256) {
        throw new Error(
          'O GET posterior à criação do arquivo retornou SHA-256 divergente do enviado.'
        );
      }

      const allOutbox = await listOutboxItemsFromDB();
      if (allOutbox.length > 0) {
        await clearOutboxItemsByIdsInDB(allOutbox.map((i) => i.id));
        await refreshOutboxFromDB();
      }

      const nowIso = new Date().toISOString();
      updateSyncMetadata({
        fileId: confirmed.meta.id || created.id,
        fileName: confirmed.meta.name || OFFICIAL_BACKUP_FILENAME,
        boundAccountUid: identity.firebaseUid,
        boundGoogleAccountId: identity.googleAccountId,
        boundDrivePermissionId: identity.drivePermissionId,
        boundAccountEmail: identity.email,
        boundProjectId: identity.projectId,
        lastSyncedHash: confirmed.parsed.sha256,
        lastSyncedRevision: confirmed.parsed.revision,
        lastSyncedAt: nowIso,
        lastSyncedHeadRevisionId: confirmed.meta.headRevisionId ?? null,
        lastSyncedServerVersion: confirmed.meta.version ?? null,
        lastConfirmedAt: nowIso,
        lastRemoteHash: confirmed.parsed.sha256,
        lastRemoteRevision: confirmed.parsed.revision,
        lastRemoteUpdatedAt:
          confirmed.parsed.updatedAt ?? confirmed.meta.modifiedTime ?? nowIso,
        lastRemoteHeadRevisionId: confirmed.meta.headRevisionId ?? null,
        lastRemoteServerVersion: confirmed.meta.version ?? null,
        lastError: null,
      });
      broadcastSyncCompleted(confirmed.parsed.sha256, confirmed.parsed.revision);
      setStatusFeedback({
        ok: true,
        text: `Arquivo oficial ${OFFICIAL_BACKUP_FILENAME} criado, vinculado e confirmado por GET posterior.`,
      });
      notify('Backup oficial criado e confirmado no Google Drive.');
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar o arquivo oficial no Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [
    broadcastSyncCompleted,
    buildBackupEnvelopeText,
    handleDriveError,
    notify,
    refreshOutboxFromDB,
    updateSyncMetadata,
  ]);

  const syncNow = useCallback(async () => {
    if (syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    if (!token) {
      setStatusFeedback({
        ok: false,
        text: 'Conecte sua conta Google antes de sincronizar.',
      });
      return;
    }
    const fileId = syncMetaRef.current.fileId;
    if (!fileId) {
      await linkOfficialFile();
      return;
    }

    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Sincronizando e validando dados com o Google Drive...');
    setStatusFeedback(null);
    let shouldDrainNextFifo = false;
    try {
      const result = await runSyncCycleWithUI('manual', {
        silentIfInSync: false,
        openConfirmOnPush: false,
        autoApplySafeRemote: true,
      });
      if (result?.status === 'pushed_confirmed' && (result.remainingOutboxCount ?? 0) > 0) {
        shouldDrainNextFifo = true;
      }
    } catch (err) {
      handleDriveError(err, 'Erro ao sincronizar com o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
      if (shouldDrainNextFifo) {
        fifoDrainTimerRef.current = window.setTimeout(() => {
          fifoDrainTimerRef.current = null;
          void runSafeAutoSync('retry');
        }, 450);
      }
    }
  }, [handleDriveError, linkOfficialFile, runSafeAutoSync, runSyncCycleWithUI]);

  const confirmPushToDrive = useCallback(async () => {
    if (modalRef.current?.kind !== 'confirm_push' || syncLockRef.current) return;
    const { fileId, fileName, nextRevision } = modalRef.current;
    const token = getInMemoryAccessToken();
    if (!token) {
      setStatusFeedback({
        ok: false,
        text: 'Sessão expirada. Conecte sua conta Google novamente.',
      });
      return;
    }

    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Revalidando estado remoto, enviando PATCH e confirmando via GET...');
    try {
      const outcome = await executeConfirmedManualPush({
        transport: googleDriveTransport,
        token,
        tabId,
        fileId,
        fileName,
        nextRevision,
        session: sessionIdentityRef.current,
        metadata: syncMetaRef.current,
        localState: stateRef.current,
        localUnknownFields: unknownRef.current,
        localHash: localHashRef.current,
        updateSyncMetadata,
        onOutboxChanged: () => {
          void refreshOutboxFromDB();
        },
      });

      if (outcome.status === 'blocked_account') {
        setAccountBlockedReason(outcome.message);
        updateSyncMetadata({ lastError: outcome.message });
        setStatusFeedback({ ok: false, text: outcome.message });
        return;
      }

      if (outcome.status === 'blocked_concurrency') {
        setConcurrencyBlockedReason(outcome.reason);
        setStatusFeedback({ ok: false, text: outcome.reason });
        return;
      }

      if (outcome.status === 'blocked_empty_local') {
        setStatusFeedback({ ok: false, text: outcome.message });
        return;
      }

      if (outcome.status === 'conflict') {
        setModalState({ kind: 'conflict', context: outcome.context });
        setStatusFeedback({ ok: false, text: outcome.message });
        return;
      }

      if (outcome.status === 'recovered_in_sync') {
        broadcastSyncCompleted(outcome.confirmedSha256, outcome.confirmedRevision);
        setStatusFeedback({
          ok: true,
          text:
            outcome.remainingOutboxCount > 0
              ? 'Operação anterior já estava confirmada no Google Drive via GET; alterações posteriores permanecem na fila para envio separado.'
              : 'Alteração pendente já estava confirmada no Google Drive após verificação GET; fila limpa sem duplicação.',
        });
        notify('Estado no Google Drive confirmado via GET.');
        return;
      }

      broadcastSyncCompleted(outcome.confirmedSha256, outcome.confirmedRevision);
      const hasRemaining = outcome.remainingOutboxCount > 0;
      setStatusFeedback({
        ok: true,
        text: outcome.confirmedOperation
          ? hasRemaining
            ? 'Reset intencional confirmado por GET posterior ao PATCH; novas alterações pós-reset permanecem na fila para o próximo ciclo.'
            : 'Reset intencional confirmado por GET posterior ao PATCH no Google Drive.'
          : 'Backup oficial atualizado e confirmado por GET posterior no Google Drive.',
      });
      notify(
        outcome.confirmedOperation
          ? 'Reset intencional sincronizado com o Google Drive.'
          : 'Progresso sincronizado e confirmado no Google Drive.'
      );
    } catch (err) {
      handleDriveError(err, 'Falha ao enviar atualização para o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [
    broadcastSyncCompleted,
    handleDriveError,
    notify,
    refreshOutboxFromDB,
    tabId,
    updateSyncMetadata,
  ]);

  const requestRestoreFromDrive = useCallback(async () => {
    if (syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    if (!token) {
      setStatusFeedback({
        ok: false,
        text: 'Conecte sua conta Google antes de restaurar do Drive.',
      });
      return;
    }
    const fileId = syncMetaRef.current.fileId;
    if (!fileId) {
      await linkOfficialFile();
      return;
    }

    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Baixando e validando backup do Google Drive...');
    setStatusFeedback(null);
    try {
      const remote = await inspectRemoteSnapshot(googleDriveTransport, token, fileId);
      const isValidatedRemoteReset = remote.parsed.operation?.type === 'intentional_reset';
      if (
        !isMeaningfullyEmptyProgress(stateRef.current) &&
        isMeaningfullyEmptyProgress(remote.parsed.state) &&
        !isValidatedRemoteReset
      ) {
        setStatusFeedback({
          ok: false,
          text: 'Restauração bloqueada por segurança: o backup remoto está vazio sem operação de reset intencional validada.',
        });
        return;
      }
      const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
        ? {
            ...remote.parsed.operation,
            revision: remote.parsed.revision,
          }
        : (remote.parsed.lastConfirmedReset ?? null);
      setModalState({
        kind: 'confirm_restore',
        fileId,
        fileName: remote.meta.name || syncMetaRef.current.fileName,
        remoteState: remote.parsed.state,
        remoteHash: remote.parsed.sha256,
        remoteRevision: remote.parsed.revision,
        remoteUpdatedAt: remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
        remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
        remoteServerVersion: remote.meta.version ?? null,
        remoteUnknownFields: remote.parsed.unknownFields,
        remoteIntentionalReset: remoteResetRecord,
      });
    } catch (err) {
      handleDriveError(err, 'Não foi possível baixar ou validar o backup do Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError, linkOfficialFile]);

  const confirmRestoreFromDrive = useCallback(async () => {
    if (modalRef.current?.kind !== 'confirm_restore' || syncLockRef.current) return;
    const {
      fileId,
      fileName,
      remoteState,
      remoteHash,
      remoteRevision,
      remoteUpdatedAt,
      remoteHeadRevisionId,
      remoteServerVersion,
      remoteUnknownFields,
      remoteIntentionalReset,
    } = modalRef.current;
    if (
      !isMeaningfullyEmptyProgress(stateRef.current) &&
      isMeaningfullyEmptyProgress(remoteState) &&
      !remoteIntentionalReset
    ) {
      setModalState(null);
      setStatusFeedback({
        ok: false,
        text: 'Restauração bloqueada por segurança: o backup remoto está vazio sem reset intencional validado.',
      });
      return;
    }
    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Salvando cópia local obrigatória de segurança e restaurando backup...');
    try {
      await applySyncedState({
        nextState: remoteState,
        unknownFields: remoteUnknownFields,
        snapshotReason: 'pre_restore',
        clearOutbox: true,
      });
      const nowIso = new Date().toISOString();
      const ackPatch = remoteIntentionalReset
        ? recordAcknowledgedReset(syncMetaRef.current, remoteIntentionalReset)
        : {};
      updateSyncMetadata({
        fileId,
        fileName,
        lastSyncedHash: remoteHash,
        lastSyncedRevision: remoteRevision,
        lastSyncedAt: nowIso,
        lastSyncedHeadRevisionId: remoteHeadRevisionId ?? syncMetaRef.current.lastSyncedHeadRevisionId,
        lastSyncedServerVersion: remoteServerVersion ?? syncMetaRef.current.lastSyncedServerVersion,
        lastConfirmedAt: nowIso,
        lastRemoteHash: remoteHash,
        lastRemoteRevision: remoteRevision,
        lastRemoteUpdatedAt: remoteUpdatedAt,
        lastRemoteHeadRevisionId: remoteHeadRevisionId ?? syncMetaRef.current.lastRemoteHeadRevisionId,
        lastRemoteServerVersion: remoteServerVersion ?? syncMetaRef.current.lastRemoteServerVersion,
        ...ackPatch,
        lastError: null,
      });
      broadcastSyncCompleted(remoteHash, remoteRevision);
      setStatusFeedback({
        ok: true,
        text: remoteIntentionalReset
          ? 'Reset intencional do Google Drive aplicado. Snapshot local anterior preservado obrigatoriamente no IndexedDB.'
          : 'Backup restaurado do Google Drive. Snapshot local anterior preservado obrigatoriamente no IndexedDB.',
      });
      notify(
        remoteIntentionalReset
          ? 'Reset intencional restaurado do Google Drive.'
          : 'Progresso restaurado do Google Drive.'
      );
    } catch (err) {
      handleDriveError(err, 'Erro ao aplicar o backup restaurado.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [applySyncedState, broadcastSyncCompleted, handleDriveError, notify, updateSyncMetadata]);

  const resolveConflict = useCallback(
    async (choice: SyncResolutionChoice) => {
      if (modalRef.current?.kind !== 'conflict' || syncLockRef.current) return;
      const ctx = modalRef.current.context;

      setModalState(null);
      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel('Resolvendo conflito com snapshot obrigatório e confirmação pós-PATCH...');
      try {
        const res = await executeSafeConflictResolution({
          choice,
          context: ctx,
          transport: googleDriveTransport,
          token: getInMemoryAccessToken(),
          tabId,
          session: sessionIdentityRef.current,
          metadata: syncMetaRef.current,
          localState: stateRef.current,
          localUnknownFields: unknownRef.current,
          saveLocalSnapshot,
          applySyncedState,
          updateSyncMetadata,
          onOutboxChanged: () => {
            void refreshOutboxFromDB();
          },
        });

        if (res.ok) {
          setStatusFeedback({ ok: true, text: res.message });
          notify('Conflito resolvido com segurança.');
        } else {
          if (res.kind === 'conflict' && res.context) {
            setModalState({ kind: 'conflict', context: res.context });
          } else if (res.kind === 'blocked_account') {
            setAccountBlockedReason(res.message);
          } else if (res.kind === 'blocked_concurrency') {
            setConcurrencyBlockedReason(res.message);
          }
          setStatusFeedback({ ok: false, text: res.message });
        }
      } catch (err) {
        handleDriveError(err, 'Falha ao resolver conflito de sincronização.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
      }
    },
    [
      applySyncedState,
      handleDriveError,
      notify,
      refreshOutboxFromDB,
      saveLocalSnapshot,
      tabId,
      updateSyncMetadata,
    ]
  );

  const toggleAutoSync = useCallback(() => {
    const enabling = !syncMetaRef.current.autoSyncEnabled;
    updateSyncMetadata((prev) => ({ ...prev, autoSyncEnabled: !prev.autoSyncEnabled }));
    if (
      enabling &&
      hasPendingRef.current &&
      getInMemoryAccessToken() &&
      syncMetaRef.current.fileId &&
      localPersistenceRef.current
    ) {
      window.setTimeout(() => {
        void runSafeAutoSync('debounced');
      }, 250);
    }
  }, [runSafeAutoSync, updateSyncMetadata]);

  const isRecovering = nextRetryAt !== null;

  const autosaveCountdownLabel = useMemo(() => {
    if (concurrencyBlockedReason) return 'Suspensa (sem trava segura entre abas)';
    if (!localPersistenceConfirmed) return 'Suspensa (IndexedDB não confirmado)';
    if (accountBlockedReason) return 'Atenção necessária (conta divergente / não comprovada)';
    if (needsReconnect && !isConnected && syncMetadata.fileId) return 'Aguardando reconexão Google';
    if (!isConnected || !syncMetadata.fileId) return 'Aguardando conexão Google';
    if (!isOnline) return 'Aguardando conexão (fila preservada no IndexedDB)';
    if (!syncMetadata.autoSyncEnabled) return 'Sincronização automática pausada';
    if (isBusy) return 'Sincronizando agora…';
    if (nextRetryAt) {
      return `Recuperando dados (${recoveryAttemptCount}/${MAX_AUTO_SYNC_RETRIES}) em ${formatCountdown(
        Math.max(0, nextRetryAt - nowMs)
      )}`;
    }
    if (!hasPendingChanges) return 'Sincronizado (verificação contínua ativa)';
    return formatCountdown(nextAutoSyncAt ? Math.max(0, nextAutoSyncAt - nowMs) : null);
  }, [
    accountBlockedReason,
    concurrencyBlockedReason,
    hasPendingChanges,
    isBusy,
    isConnected,
    isOnline,
    localPersistenceConfirmed,
    needsReconnect,
    nextAutoSyncAt,
    nextRetryAt,
    nowMs,
    recoveryAttemptCount,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  const syncSituation: DriveSyncSituation = useMemo(() => {
    if (concurrencyBlockedReason || !localPersistenceConfirmed) return 'bloqueado_concorrencia';
    if (accountBlockedReason) return 'bloqueado_conta';
    if (modalState?.kind === 'conflict') return 'conflito';
    if (!isOnline) return 'offline';
    if (!isConnected) return 'desconectado';
    if (isRecovering) return 'recuperando';
    if (isBusy) return 'verificando';
    if (!syncMetadata.fileId) return 'nao_vinculado';
    if (syncMetadata.lastError) return 'erro';
    if (!isHydrated || !localHash || !syncMetadata.lastSyncedHash || hasPendingChanges) {
      return 'pendente';
    }
    if (syncMetadata.lastRemoteHash && syncMetadata.lastRemoteHash !== localHash) {
      return 'pendente';
    }
    return 'sincronizado';
  }, [
    accountBlockedReason,
    concurrencyBlockedReason,
    hasPendingChanges,
    isBusy,
    isConnected,
    isHydrated,
    isOnline,
    isRecovering,
    localHash,
    localPersistenceConfirmed,
    modalState?.kind,
    syncMetadata.fileId,
    syncMetadata.lastError,
    syncMetadata.lastRemoteHash,
    syncMetadata.lastSyncedHash,
  ]);

  return {
    googleUser,
    sessionIdentity,
    isAuthInitialized,
    startupAuthPhase,
    authPromptDismissed,
    isConnected,
    needsReconnect,
    accountBlockedReason,
    concurrencyBlockedReason,
    isBusy,
    busyLabel,
    statusFeedback,
    modalState,
    syncSituation,
    autosaveCountdownLabel,
    recoveryAttemptCount,
    nextRetryAt,
    isRecovering,
    setModalState,
    dismissAuthPrompt,
    connectGoogle,
    disconnectGoogle,
    linkOfficialFile,
    bindSpecificFile,
    pickFileWithGooglePicker,
    requestCreateOfficialFile,
    confirmCreateOfficialFile,
    syncNow,
    confirmPushToDrive,
    requestRestoreFromDrive,
    confirmRestoreFromDrive,
    resolveConflict,
    toggleAutoSync,
  };
}
