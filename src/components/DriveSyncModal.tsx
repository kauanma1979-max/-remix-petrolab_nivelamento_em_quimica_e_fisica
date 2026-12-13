import { AlertTriangle, CheckCircle2, Cloud, FolderSearch, GitMerge, HardDrive, Plus, ShieldCheck, X } from 'lucide-react';
import { DriveFileSummary } from '../services/googleDriveClient';
import { DriveModalState } from '../hooks/useDriveSync';
import { StudentProgressState, SyncResolutionChoice } from '../types';
import { OFFICIAL_BACKUP_FILENAME } from '../utils/driveSync';

interface DriveSyncModalProps {
  modalState: DriveModalState;
  localState: StudentProgressState;
  isBusy: boolean;
  onClose: () => void;
  onBindFile: (file: DriveFileSummary) => void;
  onPickWithGooglePicker: () => void;
  onRequestCreateOfficial: () => void;
  onConfirmCreateOfficial: () => void;
  onConfirmPush: () => void;
  onConfirmRestore: () => void;
  onResolveConflict: (choice: SyncResolutionChoice) => void;
}

function summarizeProgress(s: StudentProgressState) {
  const completedStages =
    Object.values(s.mathStages).filter((st) => st.completed).length +
    Object.values(s.chemistryStages).filter((st) => st.completed).length +
    Object.values(s.physicsStages).filter((st) => st.completed).length;

  return {
    attempts: s.attempts.length,
    evaluations: s.evaluations.length,
    completedStages,
    watchedVideos: s.watchedVideoIds.length + Object.keys(s.videoTopicStatuses ?? {}).length,
  };
}

function formatIsoPtBr(iso: string | null): string {
  if (!iso) return 'Data indisponível';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR');
}

export function DriveSyncModal({
  modalState,
  localState,
  isBusy,
  onClose,
  onBindFile,
  onPickWithGooglePicker,
  onRequestCreateOfficial,
  onConfirmCreateOfficial,
  onConfirmPush,
  onConfirmRestore,
  onResolveConflict,
}: DriveSyncModalProps) {
  if (!modalState) return null;

  const localSummary = summarizeProgress(localState);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-sync-modal-title"
    >
      <div className="surface-card max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
          <div className="flex items-start gap-3">
            <Cloud className="mt-0.5 h-5 w-5 text-[var(--color-primary)] shrink-0" aria-hidden="true" />
            <div>
              <p className="type-eyebrow text-[var(--color-primary)]">
                Sincronização Google Drive · Arquivo Único
              </p>
              <h3 id="drive-sync-modal-title" className="type-section-title mt-0.5">
                {modalState.kind === 'link_or_create' && 'Vincular arquivo oficial no Google Drive'}
                {modalState.kind === 'confirm_create' && `Criar ${OFFICIAL_BACKUP_FILENAME}`}
                {modalState.kind === 'confirm_push' && 'Confirmar envio para o Google Drive'}
                {modalState.kind === 'confirm_restore' && 'Confirmar restauração do Google Drive'}
                {modalState.kind === 'conflict' && 'Conflito entre este computador e o Google Drive'}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-text)] cursor-pointer"
            aria-label="Fechar janela de sincronização"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 1. Vincular arquivo existente ou criar pela primeira vez */}
        {modalState.kind === 'link_or_create' && (
          <div className="space-y-4 text-sm text-[var(--color-text-secondary)]">
            {modalState.foundFiles.length > 0 ? (
              <div className="space-y-3">
                <p>
                  Foi encontrado o arquivo oficial{' '}
                  <strong className="font-mono text-[var(--color-text)]">{OFFICIAL_BACKUP_FILENAME}</strong>{' '}
                  no seu Google Drive. Vincule-o para continuar estudando sem criar duplicatas:
                </p>
                <ul className="divide-y divide-[var(--color-border)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]">
                  {modalState.foundFiles.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-[var(--color-text)] truncate">
                          {file.name}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--color-text-muted)] tabular-nums">
                          ID: <span className="font-mono">{file.id}</span> · Atualizado em{' '}
                          {formatIsoPtBr(file.modifiedTime ?? null)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onBindFile(file)}
                        className="btn-primary !min-h-11"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Vincular este arquivo</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 space-y-2">
                <p className="font-semibold text-[var(--color-text)]">
                  Nenhum arquivo <span className="font-mono">{OFFICIAL_BACKUP_FILENAME}</span> encontrado automaticamente.
                </p>
                <p className="text-xs text-[var(--color-text-muted)]">
                  Se você já criou ou copiou o backup em outro computador, selecione-o no Google Picker. Caso este seja o primeiro computador, crie o arquivo oficial uma única vez.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[var(--color-border)]">
              <button
                type="button"
                disabled={isBusy}
                onClick={onPickWithGooglePicker}
                className="btn-secondary !min-h-11"
              >
                <FolderSearch className="h-4 w-4 text-[var(--color-secondary)]" aria-hidden="true" />
                <span>Selecionar no Google Picker</span>
              </button>

              {modalState.foundFiles.length === 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRequestCreateOfficial}
                  className="btn-primary !min-h-11"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Criar arquivo oficial único</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2. Confirmação explícita para criação do arquivo oficial */}
        {modalState.kind === 'confirm_create' && (
          <div className="space-y-4 text-sm text-[var(--color-text-secondary)]">
            <p>
              Esta ação criará o arquivo oficial único{' '}
              <strong className="font-mono text-[var(--color-text)]">{OFFICIAL_BACKUP_FILENAME}</strong>{' '}
              no seu Google Drive com o progresso atual deste computador:
            </p>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 text-xs space-y-1 tabular-nums">
              <p>
                <strong>Questões registradas:</strong> {localSummary.attempts}
              </p>
              <p>
                <strong>Avaliações concluídas:</strong> {localSummary.evaluations}
              </p>
              <p>
                <strong>Etapas concluídas:</strong> {localSummary.completedStages}
              </p>
              <p>
                <strong>Integridade:</strong> Envelope JSON v3 com verificação SHA-256 (sem tokens ou senhas)
              </p>
            </div>
            <div className="flex justify-end gap-2.5 pt-2 border-t border-[var(--color-border)]">
              <button type="button" onClick={onClose} disabled={isBusy} className="btn-secondary !min-h-11">
                Cancelar
              </button>
              <button
                type="button"
                onClick={onConfirmCreateOfficial}
                disabled={isBusy}
                className="btn-primary !min-h-11"
              >
                Confirmar criação no Drive
              </button>
            </div>
          </div>
        )}

        {/* 3. Confirmação explícita de envio/atualização */}
        {modalState.kind === 'confirm_push' && (
          <div className="space-y-4 text-sm text-[var(--color-text-secondary)]">
            {modalState.isIntentionalReset && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] p-3.5 text-xs text-[var(--color-warning-text)]">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                <p>
                  <strong>Envio de reset intencional:</strong> este computador executou um reset explícito de progresso (com snapshot pré-reset salvo no IndexedDB). Ao confirmar, o backup no Google Drive será atualizado como zerado e poderá zerar outros dispositivos vinculados.
                </p>
              </div>
            )}
            <p>
              Deseja atualizar o arquivo{' '}
              <strong className="font-mono text-[var(--color-text)]">{modalState.fileName}</strong>{' '}
              (ID <span className="font-mono text-xs">{modalState.fileId}</span>) no Google Drive para a{' '}
              <strong className="tabular-nums">Revisão {modalState.nextRevision}</strong>?
            </p>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 text-xs space-y-1 tabular-nums">
              <p>
                <strong>Progresso deste computador:</strong> {localSummary.attempts} questão(ões),{' '}
                {localSummary.evaluations} avaliação(ões), {localSummary.completedStages} etapa(s) concluída(s)
              </p>
            </div>
            <div className="flex justify-end gap-2.5 pt-2 border-t border-[var(--color-border)]">
              <button type="button" onClick={onClose} disabled={isBusy} className="btn-secondary !min-h-11">
                Cancelar
              </button>
              <button
                type="button"
                onClick={onConfirmPush}
                disabled={isBusy}
                className="btn-primary !min-h-11"
              >
                {modalState.isIntentionalReset ? 'Confirmar reset no Drive' : 'Atualizar arquivo no Drive'}
              </button>
            </div>
          </div>
        )}

        {/* 4. Confirmação explícita de restauração */}
        {modalState.kind === 'confirm_restore' && (
          <div className="space-y-4 text-sm text-[var(--color-text-secondary)]">
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-info-border)] bg-[var(--color-info-soft)] p-3.5 text-xs text-[var(--color-info-text)]">
              <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <p>
                {modalState.remoteIntentionalReset ? (
                  <>
                    O backup do Google Drive contém um <strong>reset intencional confirmado</strong>{' '}
                    (Revisão <strong className="tabular-nums">{modalState.remoteRevision}</strong>, registrado em{' '}
                    {formatIsoPtBr(modalState.remoteIntentionalReset.timestamp)}). Antes de zerar este computador, o PetroLab salvará uma cópia automática do estado atual no IndexedDB.
                  </>
                ) : (
                  <>
                    O backup do Google Drive possui alterações mais recentes (Revisão{' '}
                    <strong className="tabular-nums">{modalState.remoteRevision}</strong>, atualizado em{' '}
                    {formatIsoPtBr(modalState.remoteUpdatedAt)}). Antes de restaurar, o PetroLab salvará uma cópia automática do estado atual deste computador no IndexedDB.
                  </>
                )}
              </p>
            </div>

            {(() => {
              const remoteSummary = summarizeProgress(modalState.remoteState);
              return (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs tabular-nums">
                  <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3.5 space-y-1">
                    <p className="font-semibold text-[var(--color-text)]">Este computador</p>
                    <p>Questões: {localSummary.attempts}</p>
                    <p>Avaliações: {localSummary.evaluations}</p>
                    <p>Etapas concluídas: {localSummary.completedStages}</p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-primary-border)] bg-[var(--color-primary-soft)] p-3.5 space-y-1">
                    <p className="font-semibold text-[var(--color-primary)]">Google Drive (Rev. {modalState.remoteRevision})</p>
                    <p>Questões: {remoteSummary.attempts}</p>
                    <p>Avaliações: {remoteSummary.evaluations}</p>
                    <p>Etapas concluídas: {remoteSummary.completedStages}</p>
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-[var(--color-border)]">
              <button type="button" onClick={onClose} disabled={isBusy} className="btn-secondary !min-h-11">
                Manter como está agora
              </button>
              <button
                type="button"
                onClick={onConfirmRestore}
                disabled={isBusy}
                className="btn-primary !min-h-11"
              >
                Restaurar dados do Google Drive
              </button>
            </div>
          </div>
        )}

        {/* 5. Tela de Conflito com 3 opções obrigatórias */}
        {modalState.kind === 'conflict' && (
          <div className="space-y-4 text-sm text-[var(--color-text-secondary)]">
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--color-warning-border)] bg-[var(--color-warning-soft)] p-3.5 text-xs text-[var(--color-warning-text)]">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p>
                  {modalState.context.conflictReason
                    ? modalState.context.conflictReason
                    : (
                      <>
                        Tanto este computador quanto o arquivo <span className="font-mono font-semibold">{modalState.context.fileName}</span> no Google Drive possuem alterações diferentes desde a última sincronização. Nenhum dado foi sobrescrito automaticamente.
                      </>
                    )}
                </p>
                {modalState.context.unrecoverableIntermediateRevision && (
                  <p className="font-semibold text-[var(--color-error)]">
                    Atenção: uma revisão intermediária no Google Drive não pôde ser recuperada. O envio automático foi interrompido e suas alterações locais foram preservadas na fila.
                  </p>
                )}
                {modalState.context.intermediateRevisionRecovered && (
                  <p className="font-semibold text-[var(--color-primary)]">
                    Uma revisão intermediária concorrente foi recuperada pelo histórico complementar do Google Drive para comparação segura.
                  </p>
                )}
              </div>
            </div>

            {modalState.context.remoteState && (() => {
              const remoteSummary = summarizeProgress(modalState.context.remoteState);
              return (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs tabular-nums">
                  <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-3.5 space-y-1">
                    <p className="font-semibold text-[var(--color-text)]">Este computador</p>
                    <p>Questões: {localSummary.attempts}</p>
                    <p>Avaliações: {localSummary.evaluations}</p>
                    <p>Etapas concluídas: {localSummary.completedStages}</p>
                    <p className="font-mono text-[11px] text-[var(--color-text-muted)] truncate">
                      Hash: {modalState.context.localHash.slice(0, 14)}…
                    </p>
                  </div>
                  <div className="rounded-xl border border-[var(--color-secondary-border)] bg-[var(--color-secondary-soft)] p-3.5 space-y-1">
                    <p className="font-semibold text-[var(--color-secondary)]">
                      Google Drive (Rev. {modalState.context.remoteRevision ?? '?'})
                    </p>
                    <p>Questões: {remoteSummary.attempts}</p>
                    <p>Avaliações: {remoteSummary.evaluations}</p>
                    <p>Etapas concluídas: {remoteSummary.completedStages}</p>
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Atualizado: {formatIsoPtBr(modalState.context.remoteUpdatedAt)}
                    </p>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-2.5 pt-2 border-t border-[var(--color-border)]">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onResolveConflict('merge_safe')}
                className="btn-primary w-full !min-h-11 justify-start px-4"
              >
                <GitMerge className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Mesclar quando for seguro (combina questões, etapas, vídeos e progresso dos dois)</span>
              </button>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onResolveConflict('keep_local')}
                  className="btn-secondary !min-h-11 w-full"
                >
                  <HardDrive className="h-4 w-4 text-[var(--color-text-muted)]" aria-hidden="true" />
                  <span>Manter dados deste computador</span>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onResolveConflict('use_drive')}
                  className="btn-secondary !min-h-11 w-full"
                >
                  <Cloud className="h-4 w-4 text-[var(--color-secondary)]" aria-hidden="true" />
                  <span>
                    {modalState.context.remoteIntentionalReset
                      ? 'Aplicar reset do Google Drive (salva snapshot antes)'
                      : 'Utilizar dados do Google Drive'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
