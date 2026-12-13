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
  DriveResetOperation,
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
  classifySyncState,
  computeMeaningfulChangeKey,
  computeProgressHash,
  isMeaningfullyEmptyProgress,
  isResetChangeIdAcknowledged,
  OFFICIAL_BACKUP_FILENAME,
  recordAcknowledgedReset,
  validateAccountBinding,
} from '../utils/driveSync';
import {
  clearOutboxItemsByIdsInDB,
  hasSnapshotInIndexedDB,
  listOutboxItemsFromDB,
  SnapshotPersistenceError,
} from '../utils/indexedDbStorage';
import { useOnlineStatus } from '../utils/pwa';
import {
  executeConfirmedPatch,
  executeSafeConflictResolution,
  executeSafeSyncCycle,
  inspectRemoteSnapshot,
} from '../utils/syncEngine';
import { canGuaranteeCrossTabMutex, runWithCrossTabLock } from '../utils/tabCoordinator';

export type DriveModalState =
  | null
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

  const pendingResetKey = useMemo(() => {
    const resetItem = outboxItems.find((item) => item.operationType === 'intentional_reset');
    return resetItem ? resetItem.changeId : '';
  }, [outboxItems]);

  const meaningfulChangeKey = useMemo(
    () => `${computeMeaningfulChangeKey(state)}::${pendingResetKey}`,
    [pendingResetKey, state]
  );

  // Verifica continuamente incompatibilidade de conta quando conectado + arquivo vinculado
  useEffect(() => {
    if (!isConnected || !syncMetadata.fileId) {
      setAccountBlockedReason(null);
      return;
    }
    const activeOutbox = outboxItems[outboxItems.length - 1] ?? null;
    const binding = validateAccountBinding({
      session: sessionIdentity,
      metadata: syncMetadata,
      outboxItem: activeOutbox,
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
        try {
          const identity = await resolveGoogleSessionIdentity(user, token);
          setSessionIdentity(identity);
        } catch {
          setSessionIdentity(null);
        }
      },
      (user) => {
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
      }
    );
    return unsubscribe;
  }, []);

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof SnapshotPersistenceError) {
        updateSyncMetadata({ lastError: err.message });
        setStatusFeedback({ ok: false, text: err.message });
        return;
      }
      if (err instanceof DriveClientError) {
        if (err.code === 'CANCELLED') {
          setStatusFeedback({ ok: false, text: 'Operação cancelada pelo usuário.' });
          return;
        }
        if (err.code === 'AUTH_EXPIRED') {
          setIsConnected(false);
          setSessionIdentity(null);
          setNeedsReconnect(true);
        }
        updateSyncMetadata({ lastError: err.message });
        setStatusFeedback({ ok: false, text: err.message });
        return;
      }
      const msg = err instanceof Error ? err.message : fallbackMessage;
      updateSyncMetadata({ lastError: msg });
      setStatusFeedback({ ok: false, text: msg });
    },
    [updateSyncMetadata]
  );

  const runSyncCycleWithUI = useCallback(
    async (
      mode: 'auto' | 'manual',
      options?: { silentIfInSync?: boolean; openConfirmOnPush?: boolean }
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
        openConfirmOnPush: options?.openConfirmOnPush,
        saveLocalSnapshot,
        updateSyncMetadata,
        onOutboxChanged: () => {
          void refreshOutboxFromDB();
        },
        onReloadFromDisk: () => {
          void reloadStateFromIndexedDB();
        },
      });

      if (result.status === 'blocked_concurrency') {
        setConcurrencyBlockedReason(result.reason);
        updateSyncMetadata({ lastError: result.reason });
        setStatusFeedback({ ok: false, text: result.reason });
        return result;
      }

      if (result.status === 'blocked_local_persistence') {
        updateSyncMetadata({ lastError: result.message });
        setStatusFeedback({ ok: false, text: result.message });
        return result;
      }

      if (result.status === 'blocked_account') {
        setAccountBlockedReason(result.message);
        updateSyncMetadata({ lastError: result.message });
        setStatusFeedback({ ok: false, text: result.message });
        return result;
      }

      if (result.status === 'skipped_busy') {
        return result;
      }

      if (result.status === 'in_sync' || result.status === 'recovered_in_sync') {
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        if (result.status === 'recovered_in_sync') {
          setStatusFeedback({
            ok: true,
            text: 'Alteração pendente já estava confirmada no Google Drive após verificação GET; fila limpa sem duplicação.',
          });
        } else if (!options?.silentIfInSync) {
          setStatusFeedback({
            ok: true,
            text: 'Os dados deste computador já estão sincronizados com o Google Drive (confirmado via GET).',
          });
        }
        return result;
      }

      if (result.status === 'applied_remote_reset') {
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        setStatusFeedback({
          ok: true,
          text: 'Progresso zerado neste computador conforme reset intencional confirmado no Google Drive. Snapshot anterior salvo no IndexedDB.',
        });
        notify('Reset intencional aplicado a partir do Google Drive.');
        return result;
      }

      if (result.status === 'pushed_confirmed') {
        broadcastSyncCompleted(result.confirmedSha256, result.confirmedRevision);
        setStatusFeedback({
          ok: true,
          text: result.isIntentionalReset
            ? 'Reset intencional enviado e confirmado por GET posterior ao PATCH no Google Drive.'
            : 'Sincronização automática concluída e confirmada por GET posterior ao PATCH.',
        });
        return result;
      }

      if (result.status === 'needs_push_confirm') {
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
    [
      broadcastSyncCompleted,
      notify,
      refreshOutboxFromDB,
      reloadStateFromIndexedDB,
      saveLocalSnapshot,
      tabId,
      updateSyncMetadata,
    ]
  );

  // Núcleo único e seguro de sincronização automática
  const runSafeAutoSync = useCallback(
    async (reason: 'open' | 'debounced' | 'periodic' | 'online' | 'visibility') => {
      if (
        syncLockRef.current ||
        isBusyRef.current ||
        modalRef.current !== null ||
        !syncMetaRef.current.autoSyncEnabled ||
        !isOnlineRef.current ||
        !localPersistenceRef.current
      ) {
        return;
      }

      const token = getInMemoryAccessToken();
      const fileId = syncMetaRef.current.fileId;
      if (!token || !fileId) return;

      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel(
        reason === 'open'
          ? 'Verificando arquivo oficial no Google Drive...'
          : 'Sincronizando com segurança (leitura, trava e confirmação pós-PATCH)...'
      );

      try {
        await runSyncCycleWithUI('auto', { silentIfInSync: true });
      } catch (err) {
        handleDriveError(err, 'Falha na sincronização automática com o Google Drive.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
        setNextDebounceSyncAt(null);
        if (hasPendingRef.current) {
          setAutosaveCycle((c) => c + 1);
        }
      }
    },
    [handleDriveError, runSyncCycleWithUI]
  );

  // Trigger 1 (automático): Verificação ao abrir o app / conectar sessão quando já há arquivo vinculado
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

  // Trigger 3 (automático periódico): Garantia a cada 3 minutos para pendências restantes
  useEffect(() => {
    if (
      !localPersistenceConfirmed ||
      !isConnected ||
      !syncMetadata.fileId ||
      !syncMetadata.autoSyncEnabled ||
      !hasPendingChanges ||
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
      void runSafeAutoSync('periodic');
    }, AUTOSAVE_INTERVAL_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    accountBlockedReason,
    autosaveCycle,
    concurrencyBlockedReason,
    hasPendingChanges,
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
    if (
      !wasOnline &&
      isOnline &&
      isHydrated &&
      localPersistenceConfirmed &&
      isConnected &&
      syncMetadata.fileId &&
      syncMetadata.autoSyncEnabled
    ) {
      if (hasPendingRef.current) {
        void runSafeAutoSync('online');
      }
    }
  }, [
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
    if (nextDebounceSyncAt && nextPeriodicSyncAt) {
      return Math.min(nextDebounceSyncAt, nextPeriodicSyncAt);
    }
    return nextDebounceSyncAt ?? nextPeriodicSyncAt;
  }, [nextDebounceSyncAt, nextPeriodicSyncAt]);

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

  // Trigger 5 (seguro ao ocultar aba): executa ciclo completo; nunca descarta fila em caso de fechamento
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && hasPendingRef.current) {
        void runSafeAutoSync('visibility');
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [runSafeAutoSync]);

  const connectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Conectando conta Google e validando identidade...');
    setStatusFeedback(null);
    try {
      const { user, accessToken, identity } = await googleSignIn();
      setGoogleUser({ email: user.email, displayName: user.displayName });
      setSessionIdentity(identity);
      setIsConnected(true);
      setNeedsReconnect(false);
      updateSyncMetadata({ lastError: null });

      if (!isIdentityProven(identity)) {
        const msg =
          'Conta autenticada, porém não foi possível comprovar integralmente o Google ID e o Drive permissionId. O PATCH automático permanecerá bloqueado.';
        setAccountBlockedReason(msg);
        setStatusFeedback({ ok: false, text: msg });
        return;
      }

      const currentMeta = syncMetaRef.current;
      if (currentMeta.fileId) {
        const binding = validateAccountBinding({
          session: identity,
          metadata: currentMeta,
          outboxItem: outboxItems[outboxItems.length - 1] ?? null,
        });
        if (!binding.allowed && binding.reason === 'ACCOUNT_MISMATCH') {
          setAccountBlockedReason(binding.message);
          updateSyncMetadata({ lastError: binding.message });
          setStatusFeedback({ ok: false, text: binding.message });
          notify('Troca de conta detectada: envio automático bloqueado.');
          return;
        }
      }

      setStatusFeedback({
        ok: true,
        text: `Conta Google conectada e verificada (${identity.email ?? user.email ?? 'usuário autenticado'}).`,
      });
      notify('Conta Google conectada e verificada.');

      if (!currentMeta.fileId) {
        setBusyLabel('Procurando PETROLAB_NIVELAMENTO_BACKUP.json no Google Drive...');
        const foundFiles = await findOfficialBackupFiles(accessToken);
        setModalState({ kind: 'link_or_create', foundFiles });
      }
    } catch (err) {
      handleDriveError(err, 'Não foi possível conectar com o Google.');
    } finally {
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError, notify, outboxItems, updateSyncMetadata]);

  const disconnectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Desconectando conta Google...');
    try {
      await googleSignOut();
      setGoogleUser(null);
      setSessionIdentity(null);
      setIsConnected(false);
      setNeedsReconnect(false);
      setAccountBlockedReason(null);
      appOpenCheckedRef.current = null;
      setNextDebounceSyncAt(null);
      setNextPeriodicSyncAt(null);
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
  }, [handleDriveError, notify]);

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
    try {
      const foundFiles = await findOfficialBackupFiles(token);
      setModalState({ kind: 'link_or_create', foundFiles });
    } catch (err) {
      handleDriveError(err, 'Não foi possível consultar o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError]);

  const bindSpecificFile = useCallback(
    async (file: DriveFileSummary) => {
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

      setModalState(null);
      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel(`Validando e vinculando ${file.name}...`);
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

        const currentOutboxList = await listOutboxItemsFromDB();
        const pendingReset = currentOutboxList.find(
          (item) => item.operationType === 'intentional_reset'
        );
        const hasPendingLocal = currentOutboxList.length > 0;

        // Executa verificação completa segura após vínculo explícito com identidade comprovada
        const currentHash =
          localHashRef.current || (await computeProgressHash(stateRef.current, unknownRef.current));
        const localEmpty = isMeaningfullyEmptyProgress(stateRef.current);
        const remoteEmpty = isMeaningfullyEmptyProgress(remote.parsed.state);
        const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
          ? {
              ...remote.parsed.operation,
              revision: remote.parsed.revision,
            }
          : (remote.parsed.lastConfirmedReset ?? null);
        const isRemoteResetAcknowledged = remoteResetRecord
          ? isResetChangeIdAcknowledged(nextMeta, remoteResetRecord.changeId)
          : true;

        const comparison = classifySyncState({
          fileId: nextMeta.fileId,
          localHash: currentHash,
          localIsEmpty: localEmpty,
          lastSyncedHash: nextMeta.lastSyncedHash,
          lastSyncedRevision: nextMeta.lastSyncedRevision,
          remoteHash: remote.parsed.sha256,
          remoteRevision: remote.parsed.revision,
          remoteIsEmpty: remoteEmpty,
          remoteParentSha256: remote.parsed.parentSha256,
        });

        const devicePredatesRemoteReset = Boolean(
          remoteResetRecord &&
            !isRemoteResetAcknowledged &&
            (nextMeta.lastSyncedHash === null ||
              nextMeta.lastSyncedRevision < remoteResetRecord.revision)
        );

        if (comparison === 'in_sync') {
          const nowIso = new Date().toISOString();
          const ackPatch = remoteResetRecord
            ? recordAcknowledgedReset(nextMeta, remoteResetRecord)
            : {};
          updateSyncMetadata({
            lastSyncedHash: remote.parsed.sha256,
            lastSyncedRevision: remote.parsed.revision,
            lastSyncedAt: nextMeta.lastSyncedAt ?? nowIso,
            lastSyncedHeadRevisionId: remote.meta.headRevisionId ?? null,
            lastSyncedServerVersion: remote.meta.version ?? null,
            lastConfirmedAt: nowIso,
            ...ackPatch,
          });
          setStatusFeedback({
            ok: true,
            text: 'Arquivo oficial vinculado e confirmado em sincronia com o Google Drive.',
          });
        } else if (
          devicePredatesRemoteReset &&
          remoteResetRecord &&
          !localEmpty &&
          (hasPendingLocal || comparison === 'local_ahead' || comparison === 'conflict')
        ) {
          await saveLocalSnapshot('pre_restore', stateRef.current);
          setModalState({
            kind: 'conflict',
            context: {
              status: 'conflict',
              fileId: nextMeta.fileId!,
              fileName: nextMeta.fileName,
              localHash: currentHash,
              remoteHash: remote.parsed.sha256,
              remoteRevision: remote.parsed.revision,
              remoteUpdatedAt:
                remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
              remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
              remoteServerVersion: remote.meta.version ?? null,
              remoteState: remote.parsed.state,
              remoteUnknownFields: remote.parsed.unknownFields,
              lastSyncedHash: nextMeta.lastSyncedHash,
              lastSyncedRevision: nextMeta.lastSyncedRevision,
              remoteIntentionalReset: remoteResetRecord,
              conflictReason:
                'Um reset intencional foi confirmado no Google Drive enquanto este dispositivo possui progresso local. Escolha se deseja aplicar o reset remoto (preservando snapshot local) ou manter os dados deste computador.',
            },
          });
        } else if (
          comparison === 'local_ahead' &&
          (!(localEmpty && !remoteEmpty) ||
            Boolean(pendingReset && pendingReset.baseHash === remote.parsed.sha256))
        ) {
          const nextRevision =
            Math.max(nextMeta.lastSyncedRevision, remote.parsed.revision) + 1;
          setModalState({
            kind: 'confirm_push',
            fileId: nextMeta.fileId!,
            fileName: nextMeta.fileName,
            nextRevision,
            isIntentionalReset: Boolean(pendingReset && localEmpty),
          });
        } else if (comparison === 'remote_ahead' || (localEmpty && !remoteEmpty)) {
          setModalState({
            kind: 'confirm_restore',
            fileId: nextMeta.fileId!,
            fileName: nextMeta.fileName,
            remoteState: remote.parsed.state,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteUpdatedAt:
              remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
            remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
            remoteServerVersion: remote.meta.version ?? null,
            remoteUnknownFields: remote.parsed.unknownFields,
            remoteIntentionalReset: remoteResetRecord,
          });
        } else {
          setModalState({
            kind: 'conflict',
            context: {
              status: 'conflict',
              fileId: nextMeta.fileId!,
              fileName: nextMeta.fileName,
              localHash: currentHash,
              remoteHash: remote.parsed.sha256,
              remoteRevision: remote.parsed.revision,
              remoteUpdatedAt:
                remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
              remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
              remoteServerVersion: remote.meta.version ?? null,
              remoteState: remote.parsed.state,
              remoteUnknownFields: remote.parsed.unknownFields,
              lastSyncedHash: nextMeta.lastSyncedHash,
              lastSyncedRevision: nextMeta.lastSyncedRevision,
              remoteIntentionalReset: remoteResetRecord,
            },
          });
        }
        notify('Arquivo oficial vinculado com identidade Google verificada.');
      } catch (err) {
        handleDriveError(err, 'Não foi possível ler ou validar o arquivo selecionado.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
      }
    },
    [handleDriveError, notify, saveLocalSnapshot, updateSyncMetadata]
  );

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
    setBusyLabel('Comparando progresso local com o Google Drive...');
    setStatusFeedback(null);
    try {
      await runSyncCycleWithUI('manual', {
        silentIfInSync: false,
        openConfirmOnPush: true,
      });
    } catch (err) {
      handleDriveError(err, 'Erro ao sincronizar com o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError, linkOfficialFile, runSyncCycleWithUI]);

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

    const binding = validateAccountBinding({
      session: sessionIdentityRef.current,
      metadata: syncMetaRef.current,
    });
    if (!binding.allowed) {
      setModalState(null);
      setAccountBlockedReason(binding.message);
      setStatusFeedback({ ok: false, text: binding.message });
      return;
    }

    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Revalidando estado remoto, enviando PATCH e confirmando via GET...');
    try {
      const lockOutcome = await runWithCrossTabLock({
        lockName: 'petrolab_drive_sync_lock',
        tabId,
        ttlMs: 35_000,
        waitTimeoutMs: 6_000,
        task: async () => {
          const currentHash =
            localHashRef.current ||
            (await computeProgressHash(stateRef.current, unknownRef.current));
          const remote = await inspectRemoteSnapshot(googleDriveTransport, token, fileId);
          const localEmpty = isMeaningfullyEmptyProgress(stateRef.current);
          const remoteEmpty = isMeaningfullyEmptyProgress(remote.parsed.state);
          const remoteResetRecord: DriveResetRecord | null = remote.parsed.operation
            ? { ...remote.parsed.operation, revision: remote.parsed.revision }
            : (remote.parsed.lastConfirmedReset ?? null);
          const isRemoteResetAck = remoteResetRecord
            ? isResetChangeIdAcknowledged(syncMetaRef.current, remoteResetRecord.changeId)
            : true;

          const status = classifySyncState({
            fileId,
            localHash: currentHash,
            localIsEmpty: localEmpty,
            lastSyncedHash: syncMetaRef.current.lastSyncedHash,
            lastSyncedRevision: syncMetaRef.current.lastSyncedRevision,
            remoteHash: remote.parsed.sha256,
            remoteRevision: remote.parsed.revision,
            remoteIsEmpty: remoteEmpty,
            remoteParentSha256: remote.parsed.parentSha256,
          });

          const allOutbox = await listOutboxItemsFromDB();
          const pendingReset =
            allOutbox.find((item) => item.operationType === 'intentional_reset') ?? null;
          const currentOutbox = pendingReset ?? allOutbox[allOutbox.length - 1] ?? null;
          const isIntentionalReset = currentOutbox?.operationType === 'intentional_reset';

          const devicePredatesRemoteReset = Boolean(
            remoteResetRecord &&
              !isRemoteResetAck &&
              (syncMetaRef.current.lastSyncedHash === null ||
                syncMetaRef.current.lastSyncedRevision < remoteResetRecord.revision ||
                (currentOutbox && currentOutbox.baseRevision < remoteResetRecord.revision))
          );

          if (
            status === 'conflict' ||
            status === 'remote_ahead' ||
            (devicePredatesRemoteReset && !localEmpty)
          ) {
            setModalState({
              kind: 'conflict',
              context: {
                status: 'conflict',
                fileId,
                fileName: remote.meta.name || fileName,
                localHash: currentHash,
                remoteHash: remote.parsed.sha256,
                remoteRevision: remote.parsed.revision,
                remoteUpdatedAt:
                  remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
                remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
                remoteServerVersion: remote.meta.version ?? null,
                remoteState: remote.parsed.state,
                remoteUnknownFields: remote.parsed.unknownFields,
                lastSyncedHash: syncMetaRef.current.lastSyncedHash,
                lastSyncedRevision: syncMetaRef.current.lastSyncedRevision,
                remoteIntentionalReset: remoteResetRecord,
              },
            });
            setStatusFeedback({
              ok: false,
              text: 'O arquivo no Google Drive foi atualizado por outro computador antes do envio. Escolha como resolver.',
            });
            return;
          }

          if (localEmpty && !remoteEmpty && !isIntentionalReset) {
            setStatusFeedback({
              ok: false,
              text: 'Envio bloqueado por segurança: este computador está sem progresso enquanto o Google Drive possui dados salvos.',
            });
            return;
          }

          if (isIntentionalReset && currentOutbox && localEmpty) {
            const hasSnap = Boolean(
              currentOutbox.snapshotId && (await hasSnapshotInIndexedDB(currentOutbox.snapshotId))
            );
            const baseMismatch =
              !currentOutbox.baseHash ||
              currentOutbox.baseHash !== remote.parsed.sha256 ||
              currentOutbox.baseRevision !== remote.parsed.revision;

            if (!hasSnap || baseMismatch) {
              setModalState({
                kind: 'conflict',
                context: {
                  status: 'conflict',
                  fileId,
                  fileName: remote.meta.name || fileName,
                  localHash: currentHash,
                  remoteHash: remote.parsed.sha256,
                  remoteRevision: remote.parsed.revision,
                  remoteUpdatedAt:
                    remote.parsed.updatedAt ?? remote.meta.modifiedTime ?? null,
                  remoteHeadRevisionId: remote.meta.headRevisionId ?? null,
                  remoteServerVersion: remote.meta.version ?? null,
                  remoteState: remote.parsed.state,
                  remoteUnknownFields: remote.parsed.unknownFields,
                  lastSyncedHash: syncMetaRef.current.lastSyncedHash,
                  lastSyncedRevision: syncMetaRef.current.lastSyncedRevision,
                  remoteIntentionalReset: remoteResetRecord,
                  conflictReason: !hasSnap
                    ? 'Reset intencional bloqueado: snapshot local pré-reset obrigatório não encontrado.'
                    : 'O arquivo no Google Drive mudou desde que o reset intencional foi solicitado.',
                },
              });
              return;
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
            : (syncMetaRef.current.lastConfirmedReset ?? remote.parsed.lastConfirmedReset ?? null);

          const outcome = await executeConfirmedPatch({
            transport: googleDriveTransport,
            token,
            fileId,
            fileName: remote.meta.name || fileName,
            stateToPush: stateRef.current,
            unknownFieldsToPush: unknownRef.current,
            metadata: syncMetaRef.current,
            remoteBeforePatch: remote,
            nextRevision: safeRevision,
            outboxItem: currentOutbox,
            operation: resetOperationPayload,
            lastConfirmedReset: nextLastConfirmedReset,
          });

          if (!outcome.ok) {
            await refreshOutboxFromDB();
            setModalState({ kind: 'conflict', context: outcome.context });
            setStatusFeedback({ ok: false, text: outcome.message });
            return;
          }

          if (currentOutbox) {
            await clearOutboxItemsByIdsInDB([currentOutbox.id]);
          } else {
            await clearOutboxItemsByIdsInDB(allOutbox.map((i) => i.id));
          }
          await refreshOutboxFromDB();

          const confirmedResetPatch = outcome.confirmedOperation
            ? recordAcknowledgedReset(syncMetaRef.current, {
                ...outcome.confirmedOperation,
                revision: outcome.confirmedRevision,
              })
            : outcome.confirmedLastReset
              ? { lastConfirmedReset: outcome.confirmedLastReset }
              : {};

          updateSyncMetadata({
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
          broadcastSyncCompleted(outcome.confirmedSha256, outcome.confirmedRevision);
          setStatusFeedback({
            ok: true,
            text: outcome.confirmedOperation
              ? 'Reset intencional confirmado por GET posterior ao PATCH no Google Drive.'
              : 'Backup oficial atualizado e confirmado por GET posterior no Google Drive.',
          });
          notify(
            outcome.confirmedOperation
              ? 'Reset intencional sincronizado com o Google Drive.'
              : 'Progresso sincronizado e confirmado no Google Drive.'
          );
        },
      });

      if (!lockOutcome.acquired) {
        setStatusFeedback({ ok: false, text: lockOutcome.reason });
      }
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

  const autosaveCountdownLabel = useMemo(() => {
    if (concurrencyBlockedReason) return 'Suspensa (sem trava segura entre abas)';
    if (!localPersistenceConfirmed) return 'Suspensa (IndexedDB não confirmado)';
    if (accountBlockedReason) return 'Bloqueada (conta divergente / não comprovada)';
    if (needsReconnect && !isConnected && syncMetadata.fileId) return 'Reconecte sua conta Google';
    if (!isConnected || !syncMetadata.fileId) return 'Conecte e vincule o arquivo';
    if (!isOnline) return 'Aguardando internet (salvo na fila IndexedDB)';
    if (!syncMetadata.autoSyncEnabled) return 'Sincronização automática pausada';
    if (isBusy) return 'Sincronizando agora…';
    if (!hasPendingChanges) return 'Tudo sincronizado';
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
    nowMs,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  const syncSituation: DriveSyncSituation = useMemo(() => {
    if (concurrencyBlockedReason || !localPersistenceConfirmed) return 'bloqueado_concorrencia';
    if (accountBlockedReason) return 'bloqueado_conta';
    if (!isOnline) return 'offline';
    if (isBusy) return 'verificando';
    if (modalState?.kind === 'conflict') return 'conflito';
    if (!isConnected) return 'desconectado';
    if (!syncMetadata.fileId) return 'nao_vinculado';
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
    localHash,
    localPersistenceConfirmed,
    modalState?.kind,
    syncMetadata.fileId,
    syncMetadata.lastRemoteHash,
    syncMetadata.lastSyncedHash,
  ]);

  return {
    googleUser,
    sessionIdentity,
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
    setModalState,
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
