import { useState } from 'react';
import {
  Cloud,
  CloudOff,
  Download,
  FolderCog,
  History,
  LogOut,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  DriveSyncMetadata,
  DriveSyncSituation,
  LocalSnapshotRecord,
  StudentProgressState,
  SyncOutboxItem,
} from '../types';
import { OFFICIAL_BACKUP_FILENAME } from '../utils/driveSync';

interface DriveSyncPanelProps {
  syncMetadata: DriveSyncMetadata;
  syncSituation: DriveSyncSituation;
  localHash: string;
  hasPendingChanges: boolean;
  localPersistenceConfirmed: boolean;
  outboxItems: SyncOutboxItem[];
  accountBlockedReason: string | null;
  concurrencyBlockedReason: string | null;
  isConnected: boolean;
  needsReconnect: boolean;
  googleUserEmail: string | null;
  isBusy: boolean;
  busyLabel: string | null;
  statusFeedback: { ok: boolean; text: string } | null;
  autosaveCountdownLabel: string;
  snapshots: LocalSnapshotRecord[];
  onConnectGoogle: () => void;
  onLinkOfficialFile: () => void;
  onSyncNow: () => void;
  onRestoreBackup: () => void;
  onDisconnectGoogle: () => void;
  onToggleAutoSync: () => void;
  onExportJSON: () => Promise<string> | string;
  onImportJSON: (
    json: string
  ) => Promise<{ ok: boolean; error?: string } | boolean> | { ok: boolean; error?: string } | boolean;
  onRestoreLocalSnapshot: (
    snapshot: StudentProgressState
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  embedded?: boolean;
  onClose?: () => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Nunca sincronizado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR');
}

function snapshotReasonLabel(reason: LocalSnapshotRecord['reason']): string {
  if (reason === 'pre_reset') return 'Antes de zerar progresso';
  if (reason === 'pre_restore') return 'Antes de restaurar Drive';
  if (reason === 'pre_merge') return 'Antes de mesclar conflito';
  if (reason === 'pre_import') return 'Antes de importar JSON';
  return 'Snapshot manual';
}

export function DriveSyncPanel({
  syncMetadata,
  syncSituation,
  localHash,
  hasPendingChanges,
  localPersistenceConfirmed,
  outboxItems,
  accountBlockedReason,
  concurrencyBlockedReason,
  isConnected,
  needsReconnect,
  googleUserEmail,
  isBusy,
  busyLabel,
  statusFeedback,
  autosaveCountdownLabel,
  snapshots,
  onConnectGoogle,
  onLinkOfficialFile,
  onSyncNow,
  onRestoreBackup,
  onDisconnectGoogle,
  onToggleAutoSync,
  onExportJSON,
  onImportJSON,
  onRestoreLocalSnapshot,
  embedded = false,
  onClose,
}: DriveSyncPanelProps) {
  const [localFeedback, setLocalFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showSnapshots, setShowSnapshots] = useState(false);

  const handleExport = async () => {
    try {
      const json = await onExportJSON();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = OFFICIAL_BACKUP_FILENAME;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setLocalFeedback({ ok: true, text: `Arquivo ${OFFICIAL_BACKUP_FILENAME} exportado com SHA-256.` });
    } catch {
      setLocalFeedback({ ok: false, text: 'Não foi possível gerar o arquivo JSON de exportação.' });
    }
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = await onImportJSON(String(reader.result || ''));
      if (typeof result === 'boolean') {
        setLocalFeedback({
          ok: result,
          text: result
            ? 'Backup JSON importado e validado com sucesso.'
            : 'Arquivo JSON inválido para o PetroLab.',
        });
      } else {
        setLocalFeedback({
          ok: result.ok,
          text: result.ok
            ? 'Backup JSON importado e validado com SHA-256. Snapshot anterior salvo no IndexedDB.'
            : result.error || 'Arquivo JSON inválido para o PetroLab.',
        });
      }
    };
    reader.onerror = () => {
      setLocalFeedback({ ok: false, text: 'Erro ao ler o arquivo selecionado.' });
    };
    reader.readAsText(file);
  };

  const googleStatusLabel = isConnected
    ? `Conectado${googleUserEmail ? ` (${googleUserEmail})` : ''}`
    : needsReconnect
      ? `Reconexão necessária${googleUserEmail ? ` (${googleUserEmail})` : ''}`
      : 'Desconectado';

  const situationMeta: Record<DriveSyncSituation, { label: string; tone: string }> = {
    sincronizado: { label: 'Sincronizado', tone: 'text-[var(--color-success)]' },
    pendente: { label: 'Pendente de envio', tone: 'text-[var(--color-warning)]' },
    verificando: { label: 'Sincronizando', tone: 'text-[var(--color-primary)]' },
    recuperando: { label: 'Recuperando dados', tone: 'text-[var(--color-warning)]' },
    offline: { label: 'Aguardando conexão (fila salva no IndexedDB)', tone: 'text-[var(--color-warning)]' },
    conflito: { label: 'Atenção necessária (conflito)', tone: 'text-[var(--color-error)]' },
    bloqueado_conta: { label: 'Atenção necessária (conta divergente)', tone: 'text-[var(--color-error)]' },
    bloqueado_concorrencia: { label: 'Atenção necessária (trava/persistência local)', tone: 'text-[var(--color-error)]' },
    nao_vinculado: { label: 'Conectado (vincule o arquivo oficial)', tone: 'text-[var(--color-primary)]' },
    desconectado: { label: 'Aguardando conexão', tone: 'text-[var(--color-text-secondary)]' },
    erro: { label: 'Atenção necessária', tone: 'text-[var(--color-error)]' },
  };
  const currentSituation = situationMeta[syncSituation];

  return (
    <section
      className={embedded ? 'space-y-5' : 'surface-card p-5 sm:p-6 space-y-5'}
      aria-labelledby="drive-sync-section-title"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="type-eyebrow text-[var(--color-primary)]">
            Persistência IndexedDB · Sincronização Multidispositivo
          </p>
          <h3 id="drive-sync-section-title" className="type-section-title mt-1 flex items-center gap-2">
            {isConnected ? (
              <Cloud className="h-5 w-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
            ) : (
              <CloudOff className="h-5 w-5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
            )}
            <span>BACKUP E SINCRONIZAÇÃO GOOGLE DRIVE</span>
          </h3>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Sincronização automática segura entre dispositivos usando um único arquivo oficial (
            <span className="font-mono text-xs text-[var(--color-text-secondary)]">
              {OFFICIAL_BACKUP_FILENAME}
            </span>
            ) com verificação SHA-256 e proteção contra sobrescrita.
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 lg:justify-end">
          <button
            type="button"
            onClick={onToggleAutoSync}
            className="btn-secondary !min-h-11 text-xs"
            aria-pressed={syncMetadata.autoSyncEnabled}
          >
            <RefreshCw className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
            <span>
              Sincronização automática: {syncMetadata.autoSyncEnabled ? 'Ativa' : 'Pausada'}
            </span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)] cursor-pointer shrink-0"
              aria-label="Fechar configurações de backup"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {/* Painel objetivo de status sem caixas decorativas */}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">Situação atual</dt>
          <dd className={`mt-0.5 font-bold ${currentSituation.tone}`}>
            {currentSituation.label}
          </dd>
        </div>

        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">Conexão Google</dt>
          <dd
            className={`mt-0.5 font-semibold ${
              isConnected
                ? 'text-[var(--color-success)]'
                : needsReconnect
                  ? 'text-[var(--color-warning)]'
                  : 'text-[var(--color-text-secondary)]'
            }`}
          >
            {googleStatusLabel}
          </dd>
        </div>

        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">Arquivo oficial</dt>
          <dd className="mt-0.5 font-mono font-semibold text-[var(--color-text)] truncate">
            {syncMetadata.fileName || OFFICIAL_BACKUP_FILENAME}
          </dd>
        </div>

        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">File ID vinculado</dt>
          <dd className="mt-0.5 font-mono text-[var(--color-text-secondary)] truncate">
            {syncMetadata.fileId ?? 'Não vinculado'}
          </dd>
        </div>

        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">Última confirmação pós-PATCH (GET)</dt>
          <dd className="mt-0.5 font-semibold text-[var(--color-text)] tabular-nums">
            {formatDateTime(syncMetadata.lastConfirmedAt ?? syncMetadata.lastSyncedAt)}
            {syncMetadata.lastSyncedRevision > 0 ? ` · Rev. ${syncMetadata.lastSyncedRevision}` : ''}
            {syncMetadata.lastSyncedServerVersion ? ` · v${syncMetadata.lastSyncedServerVersion}` : ''}
          </dd>
        </div>

        <div>
          <dt className="text-[var(--color-text-muted)] font-medium">Fila persistente (Outbox)</dt>
          <dd
            className={`mt-0.5 font-semibold ${
              hasPendingChanges || outboxItems.length > 0
                ? 'text-[var(--color-warning)]'
                : 'text-[var(--color-success)]'
            }`}
          >
            {outboxItems.length > 0
              ? `${outboxItems.length} pendência(s) na fila IndexedDB`
              : hasPendingChanges
                ? 'Alteração local pendente'
                : 'Fila vazia (sem pendências)'}
          </dd>
        </div>

        <div className="sm:col-span-2">
          <dt className="text-[var(--color-text-muted)] font-medium">
            Próxima sincronização automática segura
          </dt>
          <dd className="mt-0.5 font-mono font-semibold text-[var(--color-text)] tabular-nums">
            {autosaveCountdownLabel}
          </dd>
        </div>
      </dl>

      {accountBlockedReason && (
        <p className="rounded-lg border border-[var(--color-error-border)] bg-[var(--color-error-soft)] px-4 py-2.5 text-xs font-medium text-[var(--color-error-text)]">
          {accountBlockedReason}
        </p>
      )}

      {(concurrencyBlockedReason || !localPersistenceConfirmed) && (
        <p className="rounded-lg border border-[var(--color-error-border)] bg-[var(--color-error-soft)] px-4 py-2.5 text-xs font-medium text-[var(--color-error-text)]">
          {concurrencyBlockedReason ??
            'Persistência local no IndexedDB não confirmada; a sincronização automática está suspensa.'}
        </p>
      )}

      {needsReconnect && !isConnected && syncMetadata.fileId && (
        <p className="rounded-lg border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] px-4 py-2.5 text-xs font-medium text-[var(--color-warning-text)]">
          Sessão do Google Drive recarregada ou expirada. Clique em <strong>Conectar Google</strong> para verificar alterações remotas e retomar o salvamento automático (seus estudos locais e fila pendente estão preservados no IndexedDB).
        </p>
      )}

      {/* Ações principais */}
      <div className="flex flex-wrap items-center gap-2.5">
        {!isConnected ? (
          <button
            type="button"
            onClick={onConnectGoogle}
            disabled={isBusy}
            className="gsi-material-button"
          >
            <div className="gsi-material-button-state" />
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">Conectar Google</span>
            </div>
          </button>
        ) : null}

        <button
          type="button"
          onClick={onLinkOfficialFile}
          disabled={!isConnected || isBusy}
          className="btn-secondary !min-h-11"
        >
          <FolderCog className="h-4 w-4 text-[var(--color-secondary)]" aria-hidden="true" />
          <span>Vincular arquivo oficial</span>
        </button>

        <button
          type="button"
          onClick={onSyncNow}
          disabled={!isConnected || isBusy}
          className="btn-primary !min-h-11"
        >
          <RefreshCw className={`h-4 w-4 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Sincronizar agora</span>
        </button>

        <button
          type="button"
          onClick={onRestoreBackup}
          disabled={!isConnected || !syncMetadata.fileId || isBusy}
          className="btn-secondary !min-h-11"
        >
          <RotateCcw className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
          <span>Restaurar backup</span>
        </button>

        <button
          type="button"
          onClick={handleExport}
          disabled={isBusy}
          className="btn-secondary !min-h-11"
        >
          <Download className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
          <span>Exportar JSON</span>
        </button>

        <label className="btn-secondary !min-h-11">
          <Upload className="h-4 w-4 text-[var(--color-secondary)]" aria-hidden="true" />
          <span>Importar JSON</span>
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleImport}
            className="hidden"
          />
        </label>

        {isConnected && (
          <button
            type="button"
            onClick={onDisconnectGoogle}
            disabled={isBusy}
            className="btn-secondary !min-h-11"
          >
            <LogOut className="h-4 w-4 text-[var(--color-text-muted)]" aria-hidden="true" />
            <span>Desconectar Google</span>
          </button>
        )}
      </div>

      {busyLabel && (
        <p role="status" className="text-xs font-medium text-[var(--color-primary)]">
          {busyLabel}
        </p>
      )}

      {(statusFeedback || localFeedback) && (
        <p
          role="status"
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
            (statusFeedback ?? localFeedback)!.ok
              ? 'border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
              : 'border-[var(--color-error-border)] bg-[var(--color-error-soft)] text-[var(--color-error-text)]'
          }`}
        >
          {(statusFeedback ?? localFeedback)!.text}
        </p>
      )}

      {/* Rodapé técnico limpo com snapshots locais de segurança */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-muted)]">
        <span className="font-mono tabular-nums">
          Instalação: {syncMetadata.installationId.slice(0, 12)} · Hash local:{' '}
          {localHash ? `${localHash.slice(0, 12)}…` : 'calculando'}
        </span>

        {snapshots.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSnapshots((v) => !v)}
            className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-primary)] hover:underline cursor-pointer"
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {showSnapshots
                ? 'Ocultar snapshots locais'
                : `Snapshots locais de segurança (${snapshots.length})`}
            </span>
          </button>
        )}
      </div>

      {showSnapshots && snapshots.length > 0 && (
        <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] text-xs">
          {snapshots.map((snap) => (
            <li key={snap.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="tabular-nums">
                <p className="font-semibold text-[var(--color-text)]">
                  {snapshotReasonLabel(snap.reason)} · {formatDateTime(snap.createdAt)}
                </p>
                <p className="text-[var(--color-text-muted)]">
                  {snap.state.attempts.length} questão(ões) · {snap.state.evaluations.length} avaliação(ões)
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await onRestoreLocalSnapshot(snap.state);
                  if (res && !res.ok) {
                    setLocalFeedback({
                      ok: false,
                      text:
                        res.error ||
                        'Não foi possível salvar o snapshot obrigatório antes de reverter.',
                    });
                  } else {
                    setLocalFeedback({
                      ok: true,
                      text: 'Snapshot local restaurado com preservação do estado anterior no IndexedDB.',
                    });
                  }
                }}
                className="btn-secondary !min-h-10 !px-3"
              >
                Reverter para este ponto
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
