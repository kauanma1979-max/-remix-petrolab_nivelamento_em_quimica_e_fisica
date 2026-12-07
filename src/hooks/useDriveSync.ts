import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createOfficialBackupFile,
  downloadDriveFileContent,
  DriveClientError,
  DriveFileSummary,
  findOfficialBackupFiles,
  getDriveFileMetadata,
  getInMemoryAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
  openDriveJsonPicker,
  updateOfficialBackupFile,
} from '../services/googleDriveClient';
import {
  DriveSyncMetadata,
  DriveSyncSituation,
  LocalSnapshotRecord,
  StudentProgressState,
  SyncConflictContext,
  SyncResolutionChoice,
  UnknownEnvelopeFields,
} from '../types';
import {
  AUTOSAVE_INTERVAL_MS,
  classifySyncState,
  computeProgressHash,
  createBackupEnvelope,
  isMeaningfullyEmptyProgress,
  mergeProgressStatesSafely,
  mergeUnknownEnvelopeFields,
  OFFICIAL_BACKUP_FILENAME,
  parseAndValidateBackupEnvelope,
} from '../utils/driveSync';
import { useOnlineStatus } from '../utils/pwa';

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
    }
  | {
      kind: 'confirm_restore';
      fileId: string;
      fileName: string;
      remoteState: StudentProgressState;
      remoteHash: string;
      remoteRevision: number;
      remoteUpdatedAt: string | null;
      remoteUnknownFields: UnknownEnvelopeFields;
    }
  | {
      kind: 'conflict';
      context: SyncConflictContext;
    };

interface UseDriveSyncParams {
  state: StudentProgressState;
  isHydrated: boolean;
  localHash: string;
  hasPendingChanges: boolean;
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
    revisionOverride?: number
  ) => Promise<{ jsonText: string; sha256: string; revision: number }>;
  applySyncedState: (params: {
    nextState: StudentProgressState;
    unknownFields?: UnknownEnvelopeFields;
    snapshotReason?: LocalSnapshotRecord['reason'];
  }) => Promise<void>;
  notify: (message: string) => void;
}

function formatCountdown(msRemaining: number | null): string {
  if (msRemaining === null) return 'Inativo';
  if (msRemaining <= 0) return 'Pronto para salvar';
  const totalSec = Math.ceil(msRemaining / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function useDriveSync({
  state,
  isHydrated,
  localHash,
  hasPendingChanges,
  syncMetadata,
  unknownFields,
  updateSyncMetadata,
  saveLocalSnapshot,
  buildBackupEnvelopeText,
  applySyncedState,
  notify,
}: UseDriveSyncParams) {
  const [googleUser, setGoogleUser] = useState<{
    email: string | null;
    displayName: string | null;
  } | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(() => Boolean(getInMemoryAccessToken()));
  const [needsReconnect, setNeedsReconnect] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [modalState, setModalState] = useState<DriveModalState>(null);
  const [nextAutosaveAt, setNextAutosaveAt] = useState<number | null>(null);
  const [autosaveCycle, setAutosaveCycle] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isOnline = useOnlineStatus();

  const stateRef = useRef(state);
  const localHashRef = useRef(localHash);
  const hasPendingRef = useRef(hasPendingChanges);
  const syncMetaRef = useRef(syncMetadata);
  const unknownRef = useRef(unknownFields);
  const isBusyRef = useRef(isBusy);
  const syncLockRef = useRef<boolean>(false);
  const modalRef = useRef(modalState);
  const appOpenCheckedRef = useRef<string | null>(null);

  stateRef.current = state;
  localHashRef.current = localHash;
  hasPendingRef.current = hasPendingChanges;
  syncMetaRef.current = syncMetadata;
  unknownRef.current = unknownFields;
  isBusyRef.current = isBusy;
  modalRef.current = modalState;

  // Inicializa listener do Firebase Auth (sem guardar token em storage)
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user) => {
        setGoogleUser({ email: user.email, displayName: user.displayName });
        setIsConnected(true);
        setNeedsReconnect(false);
      },
      (user) => {
        if (user) {
          setGoogleUser({ email: user.email, displayName: user.displayName });
          setIsConnected(false);
          setNeedsReconnect(true);
        } else {
          setGoogleUser(null);
          setIsConnected(false);
          setNeedsReconnect(false);
        }
      }
    );
    return unsubscribe;
  }, []);

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof DriveClientError) {
        if (err.code === 'CANCELLED') {
          setStatusFeedback({ ok: false, text: 'Operação cancelada pelo usuário.' });
          return;
        }
        if (err.code === 'AUTH_EXPIRED') {
          setIsConnected(false);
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

  const inspectRemoteFile = useCallback(
    async (token: string, fileId: string) => {
      const meta = await getDriveFileMetadata(token, fileId);
      if (meta.trashed) {
        throw new DriveClientError(
          'NOT_FOUND',
          'O arquivo vinculado está na lixeira do Google Drive.'
        );
      }
      const rawText = await downloadDriveFileContent(token, fileId);
      const parsed = await parseAndValidateBackupEnvelope(rawText);
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      return { meta, parsed };
    },
    []
  );

  const checkSyncOnFile = useCallback(
    async (
      token: string,
      fileId: string,
      fileName: string,
      options?: { silentIfInSync?: boolean; openConfirmOnPush?: boolean }
    ) => {
      const currentMeta = syncMetaRef.current;
      const currentHash =
        localHashRef.current || (await computeProgressHash(stateRef.current, unknownRef.current));
      const localEmpty = isMeaningfullyEmptyProgress(stateRef.current);

      const { meta, parsed } = await inspectRemoteFile(token, fileId);
      const remoteEmpty = isMeaningfullyEmptyProgress(parsed.state);

      const status = classifySyncState({
        fileId,
        localHash: currentHash,
        localIsEmpty: localEmpty,
        lastSyncedHash: currentMeta.lastSyncedHash,
        lastSyncedRevision: currentMeta.lastSyncedRevision,
        remoteHash: parsed.sha256,
        remoteRevision: parsed.revision,
        remoteIsEmpty: remoteEmpty,
      });

      updateSyncMetadata({
        fileId,
        fileName: meta.name || fileName || OFFICIAL_BACKUP_FILENAME,
        lastRemoteHash: parsed.sha256,
        lastRemoteRevision: parsed.revision,
        lastRemoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
        lastError: null,
      });

      if (status === 'in_sync') {
        updateSyncMetadata({
          lastSyncedHash: currentHash,
          lastSyncedRevision: parsed.revision,
          lastSyncedAt: currentMeta.lastSyncedAt ?? new Date().toISOString(),
        });
        if (!options?.silentIfInSync) {
          setStatusFeedback({
            ok: true,
            text: 'Os dados deste computador já estão sincronizados com o Google Drive.',
          });
        }
        return status;
      }

      if (status === 'local_ahead') {
        if (options?.openConfirmOnPush) {
          const nextRevision = Math.max(currentMeta.lastSyncedRevision, parsed.revision) + 1;
          setModalState({
            kind: 'confirm_push',
            fileId,
            fileName: meta.name || fileName,
            nextRevision,
          });
        } else {
          setStatusFeedback({
            ok: true,
            text: 'Há alterações locais pendentes prontas para envio ao Google Drive.',
          });
        }
        return status;
      }

      if (status === 'remote_ahead') {
        setModalState({
          kind: 'confirm_restore',
          fileId,
          fileName: meta.name || fileName,
          remoteState: parsed.state,
          remoteHash: parsed.sha256,
          remoteRevision: parsed.revision,
          remoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
          remoteUnknownFields: parsed.unknownFields,
        });
        return status;
      }

      setModalState({
        kind: 'conflict',
        context: {
          status: 'conflict',
          fileId,
          fileName: meta.name || fileName,
          localHash: currentHash,
          remoteHash: parsed.sha256,
          remoteRevision: parsed.revision,
          remoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
          remoteState: parsed.state,
          remoteUnknownFields: parsed.unknownFields,
          lastSyncedHash: currentMeta.lastSyncedHash,
          lastSyncedRevision: currentMeta.lastSyncedRevision,
        },
      });
      return status;
    },
    [inspectRemoteFile, updateSyncMetadata]
  );

  // Trigger 4: Verificação ao abrir o app / conectar sessão quando já há arquivo vinculado
  useEffect(() => {
    const fileId = syncMetadata.fileId;
    if (!isHydrated || !isConnected || !fileId || syncLockRef.current) return;
    const token = getInMemoryAccessToken();
    if (!token) return;

    const checkKey = `${fileId}:${token.slice(-10)}`;
    if (appOpenCheckedRef.current === checkKey) return;
    appOpenCheckedRef.current = checkKey;
    syncLockRef.current = true;

    setIsBusy(true);
    setBusyLabel('Verificando arquivo oficial no Google Drive...');
    void checkSyncOnFile(token, fileId, syncMetadata.fileName, {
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
    checkSyncOnFile,
    handleDriveError,
    isConnected,
    isHydrated,
    syncMetadata.fileId,
    syncMetadata.fileName,
  ]);

  const executePushToExistingFile = useCallback(
    async (fileId: string, revisionOverride?: number, options?: { keepalive?: boolean }) => {
      const token = getInMemoryAccessToken();
      if (!token) {
        throw new DriveClientError(
          'AUTH_EXPIRED',
          'Conecte sua conta Google para enviar o backup.'
        );
      }
      const { jsonText, sha256, revision } = await buildBackupEnvelopeText(revisionOverride);
      const updatedFile = await updateOfficialBackupFile(token, fileId, jsonText, options);
      const nowIso = new Date().toISOString();
      updateSyncMetadata({
        fileId: updatedFile.id || fileId,
        fileName: updatedFile.name || OFFICIAL_BACKUP_FILENAME,
        lastSyncedHash: sha256,
        lastSyncedRevision: revision,
        lastSyncedAt: nowIso,
        lastRemoteHash: sha256,
        lastRemoteRevision: revision,
        lastRemoteUpdatedAt: updatedFile.modifiedTime ?? nowIso,
        lastError: null,
      });
      return { sha256, revision };
    },
    [buildBackupEnvelopeText, updateSyncMetadata]
  );

  // Trigger 2: Autosave a cada 20 minutos somente quando houver alterações reais
  useEffect(() => {
    if (!isConnected || !syncMetadata.fileId || !syncMetadata.autoSyncEnabled || !hasPendingChanges) {
      setNextAutosaveAt(null);
      return;
    }

    const target = Date.now() + AUTOSAVE_INTERVAL_MS;
    setNextAutosaveAt(target);

    const timeoutId = window.setTimeout(async () => {
      if (
        syncLockRef.current ||
        isBusyRef.current ||
        modalRef.current !== null ||
        !hasPendingRef.current
      ) {
        return;
      }
      const token = getInMemoryAccessToken();
      const fileId = syncMetaRef.current.fileId;
      if (!token || !fileId) return;

      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel('Salvamento automático no Google Drive...');
      try {
        const currentHash =
          localHashRef.current ||
          (await computeProgressHash(stateRef.current, unknownRef.current));
        const { meta, parsed } = await inspectRemoteFile(token, fileId);
        const status = classifySyncState({
          fileId,
          localHash: currentHash,
          localIsEmpty: isMeaningfullyEmptyProgress(stateRef.current),
          lastSyncedHash: syncMetaRef.current.lastSyncedHash,
          lastSyncedRevision: syncMetaRef.current.lastSyncedRevision,
          remoteHash: parsed.sha256,
          remoteRevision: parsed.revision,
          remoteIsEmpty: isMeaningfullyEmptyProgress(parsed.state),
        });

        if (status === 'local_ahead') {
          const nextRev = Math.max(syncMetaRef.current.lastSyncedRevision, parsed.revision) + 1;
          await executePushToExistingFile(fileId, nextRev);
          setStatusFeedback({
            ok: true,
            text: 'Salvamento automático concluído no Google Drive.',
          });
        } else if (status === 'in_sync') {
          updateSyncMetadata({
            lastSyncedHash: currentHash,
            lastSyncedRevision: parsed.revision,
            lastRemoteHash: parsed.sha256,
            lastRemoteRevision: parsed.revision,
          });
        } else if (status === 'remote_ahead') {
          setModalState({
            kind: 'confirm_restore',
            fileId,
            fileName: meta.name || OFFICIAL_BACKUP_FILENAME,
            remoteState: parsed.state,
            remoteHash: parsed.sha256,
            remoteRevision: parsed.revision,
            remoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
            remoteUnknownFields: parsed.unknownFields,
          });
        } else {
          setModalState({
            kind: 'conflict',
            context: {
              status: 'conflict',
              fileId,
              fileName: meta.name || OFFICIAL_BACKUP_FILENAME,
              localHash: currentHash,
              remoteHash: parsed.sha256,
              remoteRevision: parsed.revision,
              remoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
              remoteState: parsed.state,
              remoteUnknownFields: parsed.unknownFields,
              lastSyncedHash: syncMetaRef.current.lastSyncedHash,
              lastSyncedRevision: syncMetaRef.current.lastSyncedRevision,
            },
          });
        }
      } catch (err) {
        handleDriveError(err, 'Falha no salvamento automático para o Google Drive.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
        if (hasPendingRef.current) {
          setAutosaveCycle((c) => c + 1);
        }
      }
    }, AUTOSAVE_INTERVAL_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    autosaveCycle,
    executePushToExistingFile,
    handleDriveError,
    hasPendingChanges,
    inspectRemoteFile,
    isConnected,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
    updateSyncMetadata,
  ]);

  // Contador regressivo para UI (atualiza a cada segundo somente quando há autosave agendado)
  useEffect(() => {
    if (!nextAutosaveAt) return;
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [nextAutosaveAt]);

  // Trigger 3: Melhor esforço ao ocultar/sair da página (sem prometer envio garantido pelo navegador)
  useEffect(() => {
    const attemptBestEffortOnHide = () => {
      const token = getInMemoryAccessToken();
      const meta = syncMetaRef.current;
      if (
        !token ||
        !meta.fileId ||
        !meta.autoSyncEnabled ||
        !meta.lastSyncedHash ||
        !hasPendingRef.current ||
        syncLockRef.current ||
        isBusyRef.current ||
        modalRef.current !== null ||
        isMeaningfullyEmptyProgress(stateRef.current)
      ) {
        return;
      }

      syncLockRef.current = true;
      // Envia atualização em segundo plano usando keepalive quando tamanho permite; nunca confirma antes do retorno HTTP 200
      const nextRev = Math.max(meta.lastSyncedRevision, meta.lastRemoteRevision ?? 0) + 1;
      void buildBackupEnvelopeText(nextRev)
        .then(({ jsonText, sha256, revision }) =>
          updateOfficialBackupFile(token, meta.fileId!, jsonText, { keepalive: true }).then(
            (updated) => {
              const nowIso = new Date().toISOString();
              updateSyncMetadata({
                lastSyncedHash: sha256,
                lastSyncedRevision: revision,
                lastSyncedAt: nowIso,
                lastRemoteHash: sha256,
                lastRemoteRevision: revision,
                lastRemoteUpdatedAt: updated.modifiedTime ?? nowIso,
              });
            }
          )
        )
        .catch(() => {
          // Melhor esforço silencioso; alterações permanecem pendentes no IndexedDB
        })
        .finally(() => {
          syncLockRef.current = false;
        });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        attemptBestEffortOnHide();
      }
    };
    const onPageHide = () => {
      attemptBestEffortOnHide();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [buildBackupEnvelopeText, updateSyncMetadata]);

  const connectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Conectando conta Google...');
    setStatusFeedback(null);
    try {
      const { user } = await googleSignIn();
      setGoogleUser({ email: user.email, displayName: user.displayName });
      setIsConnected(true);
      setNeedsReconnect(false);
      updateSyncMetadata({ lastError: null });
      setStatusFeedback({
        ok: true,
        text: `Conta Google conectada (${user.email ?? 'usuário autenticado'}).`,
      });
      notify('Conta Google conectada para sincronização.');
    } catch (err) {
      handleDriveError(err, 'Não foi possível conectar com o Google.');
    } finally {
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError, notify, updateSyncMetadata]);

  const disconnectGoogle = useCallback(async () => {
    setIsBusy(true);
    setBusyLabel('Desconectando conta Google...');
    try {
      await googleSignOut();
      setGoogleUser(null);
      setIsConnected(false);
      setNeedsReconnect(false);
      appOpenCheckedRef.current = null;
      setStatusFeedback({
        ok: true,
        text: 'Conta Google desconectada. Seus dados locais no IndexedDB foram preservados.',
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
      if (!token) return;
      setModalState(null);
      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel(`Verificando ${file.name}...`);
      try {
        await checkSyncOnFile(token, file.id, file.name, {
          silentIfInSync: false,
          openConfirmOnPush: true,
        });
        notify('Arquivo oficial vinculado ao PetroLab.');
      } catch (err) {
        handleDriveError(err, 'Não foi possível ler ou validar o arquivo selecionado.');
      } finally {
        syncLockRef.current = false;
        setIsBusy(false);
        setBusyLabel(null);
      }
    },
    [checkSyncOnFile, handleDriveError, notify]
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
    if (!token) return;
    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel(`Criando ${OFFICIAL_BACKUP_FILENAME} no Google Drive...`);
    try {
      // Proteção extra contra duplicatas antes de criar
      const existing = await findOfficialBackupFiles(token);
      if (existing.length > 0) {
        setModalState({ kind: 'link_or_create', foundFiles: existing });
        setStatusFeedback({
          ok: false,
          text: 'Já existe um arquivo oficial no Google Drive. Vincule o existente para evitar duplicatas.',
        });
        return;
      }

      const { jsonText, sha256, revision } = await buildBackupEnvelopeText(1);
      const created = await createOfficialBackupFile(token, jsonText);
      const nowIso = new Date().toISOString();
      updateSyncMetadata({
        fileId: created.id,
        fileName: created.name || OFFICIAL_BACKUP_FILENAME,
        lastSyncedHash: sha256,
        lastSyncedRevision: revision,
        lastSyncedAt: nowIso,
        lastRemoteHash: sha256,
        lastRemoteRevision: revision,
        lastRemoteUpdatedAt: created.modifiedTime ?? nowIso,
        lastError: null,
      });
      setStatusFeedback({
        ok: true,
        text: `Arquivo oficial ${OFFICIAL_BACKUP_FILENAME} criado e vinculado com sucesso.`,
      });
      notify('Backup oficial criado no Google Drive.');
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar o arquivo oficial no Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [buildBackupEnvelopeText, handleDriveError, notify, updateSyncMetadata]);

  // Trigger 1: Sincronização manual ("Sincronizar agora")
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
      await checkSyncOnFile(token, fileId, syncMetaRef.current.fileName, {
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
  }, [checkSyncOnFile, handleDriveError, linkOfficialFile]);

  const confirmPushToDrive = useCallback(async () => {
    if (modalRef.current?.kind !== 'confirm_push' || syncLockRef.current) return;
    const { fileId, nextRevision } = modalRef.current;
    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Enviando alterações para o Google Drive...');
    try {
      await executePushToExistingFile(fileId, nextRevision);
      setStatusFeedback({
        ok: true,
        text: 'Backup oficial atualizado no Google Drive com sucesso.',
      });
      notify('Progresso sincronizado com o Google Drive.');
    } catch (err) {
      handleDriveError(err, 'Falha ao enviar atualização para o Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [executePushToExistingFile, handleDriveError, notify]);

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
      const { meta, parsed } = await inspectRemoteFile(token, fileId);
      if (
        !isMeaningfullyEmptyProgress(stateRef.current) &&
        isMeaningfullyEmptyProgress(parsed.state)
      ) {
        setStatusFeedback({
          ok: false,
          text: 'Restauração bloqueada por segurança: o backup remoto está vazio e não pode substituir seu progresso local.',
        });
        return;
      }
      setModalState({
        kind: 'confirm_restore',
        fileId,
        fileName: meta.name || syncMetaRef.current.fileName,
        remoteState: parsed.state,
        remoteHash: parsed.sha256,
        remoteRevision: parsed.revision,
        remoteUpdatedAt: parsed.updatedAt ?? meta.modifiedTime ?? null,
        remoteUnknownFields: parsed.unknownFields,
      });
    } catch (err) {
      handleDriveError(err, 'Não foi possível baixar ou validar o backup do Google Drive.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [handleDriveError, inspectRemoteFile, linkOfficialFile]);

  const confirmRestoreFromDrive = useCallback(async () => {
    if (modalRef.current?.kind !== 'confirm_restore' || syncLockRef.current) return;
    const { fileId, fileName, remoteState, remoteHash, remoteRevision, remoteUpdatedAt, remoteUnknownFields } =
      modalRef.current;
    if (!isMeaningfullyEmptyProgress(stateRef.current) && isMeaningfullyEmptyProgress(remoteState)) {
      setModalState(null);
      setStatusFeedback({
        ok: false,
        text: 'Restauração bloqueada por segurança: o backup remoto está vazio e não pode substituir seu progresso local.',
      });
      return;
    }
    setModalState(null);
    syncLockRef.current = true;
    setIsBusy(true);
    setBusyLabel('Salvando cópia local de segurança e restaurando backup...');
    try {
      await applySyncedState({
        nextState: remoteState,
        unknownFields: remoteUnknownFields,
        snapshotReason: 'pre_restore',
      });
      const nowIso = new Date().toISOString();
      updateSyncMetadata({
        fileId,
        fileName,
        lastSyncedHash: remoteHash,
        lastSyncedRevision: remoteRevision,
        lastSyncedAt: nowIso,
        lastRemoteHash: remoteHash,
        lastRemoteRevision: remoteRevision,
        lastRemoteUpdatedAt: remoteUpdatedAt,
        lastError: null,
      });
      setStatusFeedback({
        ok: true,
        text: 'Backup restaurado do Google Drive. Um snapshot local anterior foi preservado no IndexedDB.',
      });
      notify('Progresso restaurado do Google Drive.');
    } catch (err) {
      handleDriveError(err, 'Erro ao aplicar o backup restaurado.');
    } finally {
      syncLockRef.current = false;
      setIsBusy(false);
      setBusyLabel(null);
    }
  }, [applySyncedState, handleDriveError, notify, updateSyncMetadata]);

  const resolveConflict = useCallback(
    async (choice: SyncResolutionChoice) => {
      if (modalRef.current?.kind !== 'conflict' || syncLockRef.current) return;
      const ctx = modalRef.current.context;
      if (!ctx.remoteState) return;

      setModalState(null);
      syncLockRef.current = true;
      setIsBusy(true);
      setBusyLabel('Resolvendo conflito com proteção de dados...');
      try {
        if (choice === 'use_drive') {
          await applySyncedState({
            nextState: ctx.remoteState,
            unknownFields: ctx.remoteUnknownFields,
            snapshotReason: 'pre_restore',
          });
          const nowIso = new Date().toISOString();
          updateSyncMetadata({
            lastSyncedHash: ctx.remoteHash,
            lastSyncedRevision: ctx.remoteRevision ?? syncMetaRef.current.lastSyncedRevision,
            lastSyncedAt: nowIso,
            lastRemoteHash: ctx.remoteHash,
            lastRemoteRevision: ctx.remoteRevision,
            lastRemoteUpdatedAt: ctx.remoteUpdatedAt,
            lastError: null,
          });
          setStatusFeedback({
            ok: true,
            text: 'Dados do Google Drive aplicados. Snapshot anterior salvo no IndexedDB.',
          });
          notify('Dados do Google Drive restaurados.');
          return;
        }

        const nextRevision =
          Math.max(syncMetaRef.current.lastSyncedRevision, ctx.remoteRevision ?? 0) + 1;

        if (choice === 'keep_local') {
          await saveLocalSnapshot('pre_merge', stateRef.current);
          await executePushToExistingFile(ctx.fileId, nextRevision);
          setStatusFeedback({
            ok: true,
            text: 'Dados deste computador mantidos e enviados para o Google Drive.',
          });
          notify('Dados locais mantidos e sincronizados.');
          return;
        }

        // choice === 'merge_safe'
        const token = getInMemoryAccessToken();
        if (!token) {
          throw new DriveClientError('AUTH_EXPIRED', 'Sessão expirada durante a mesclagem.');
        }

        await saveLocalSnapshot('pre_merge', stateRef.current);
        const mergedState = mergeProgressStatesSafely(stateRef.current, ctx.remoteState);
        const mergedUnknown = mergeUnknownEnvelopeFields(
          unknownRef.current,
          ctx.remoteUnknownFields
        );

        await applySyncedState({
          nextState: mergedState,
          unknownFields: mergedUnknown,
        });

        const envelope = await createBackupEnvelope({
          state: mergedState,
          installationId: syncMetaRef.current.installationId,
          revision: nextRevision,
          unknownFields: mergedUnknown,
        });
        const updated = await updateOfficialBackupFile(
          token,
          ctx.fileId,
          JSON.stringify(envelope, null, 2)
        );
        const nowIso = new Date().toISOString();
        updateSyncMetadata({
          lastSyncedHash: envelope.sha256,
          lastSyncedRevision: nextRevision,
          lastSyncedAt: nowIso,
          lastRemoteHash: envelope.sha256,
          lastRemoteRevision: nextRevision,
          lastRemoteUpdatedAt: updated.modifiedTime ?? nowIso,
          lastError: null,
        });
        setStatusFeedback({
          ok: true,
          text: 'Dados locais e do Google Drive mesclados sem perda e sincronizados.',
        });
        notify('Mesclagem segura concluída e salva no Google Drive.');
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
      executePushToExistingFile,
      handleDriveError,
      notify,
      saveLocalSnapshot,
      updateSyncMetadata,
    ]
  );

  const toggleAutoSync = useCallback(() => {
    updateSyncMetadata((prev) => ({ ...prev, autoSyncEnabled: !prev.autoSyncEnabled }));
  }, [updateSyncMetadata]);

  const autosaveCountdownLabel = useMemo(() => {
    if (!isConnected || !syncMetadata.fileId) return 'Conecte e vincule o arquivo';
    if (!syncMetadata.autoSyncEnabled) return 'Automação pausada';
    if (!hasPendingChanges) return 'Sem alterações pendentes';
    return formatCountdown(nextAutosaveAt ? Math.max(0, nextAutosaveAt - nowMs) : null);
  }, [
    hasPendingChanges,
    isConnected,
    nextAutosaveAt,
    nowMs,
    syncMetadata.autoSyncEnabled,
    syncMetadata.fileId,
  ]);

  const syncSituation: DriveSyncSituation = useMemo(() => {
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
    hasPendingChanges,
    isBusy,
    isConnected,
    isHydrated,
    isOnline,
    localHash,
    modalState?.kind,
    syncMetadata.fileId,
    syncMetadata.lastRemoteHash,
    syncMetadata.lastSyncedHash,
  ]);

  return {
    googleUser,
    isConnected,
    needsReconnect,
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
