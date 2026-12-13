import {
  AttemptRecord,
  DriveBackupEnvelope,
  DriveResetOperation,
  DriveResetRecord,
  DriveSyncMetadata,
  EvaluationRecord,
  GoogleSessionIdentity,
  LearningModeResult,
  MasteryStatus,
  StageProgress,
  StudentProgressState,
  SubtopicStats,
  SyncComparisonStatus,
  SyncOutboxItem,
  UnknownEnvelopeFields,
  VideoStudyStatus,
} from '../types';
import { normalizeLoadedState } from './progressState';

export const OFFICIAL_BACKUP_FILENAME = 'PETROLAB_NIVELAMENTO_BACKUP.json';
export const BACKUP_SCHEMA_VERSION = 3;
export const AUTO_SYNC_DEBOUNCE_MS = 12 * 1000;
export const AUTOSAVE_INTERVAL_MS = 3 * 60 * 1000;
export const COMPACT_RESET_HISTORY_LIMIT = 50;

const KNOWN_ENVELOPE_KEYS = new Set([
  'app',
  'schemaVersion',
  'revision',
  'updatedAt',
  'exportedAt',
  'installationId',
  'sha256',
  'parentSha256',
  'baseHeadRevisionId',
  'operation',
  'lastConfirmedReset',
  'data',
]);

const KNOWN_PROGRESS_KEYS = new Set<keyof StudentProgressState>([
  'profile',
  'examFocus',
  'mathStages',
  'chemistryStages',
  'physicsStages',
  'attempts',
  'evaluations',
  'subtopicStats',
  'generatedQuestionIds',
  'watchedVideoIds',
  'videoTopicStatuses',
  'favoriteFormulaIds',
  'completedBridgeIds',
  'mathInitialDiagnostic',
  'studySeconds',
  'periodicLearningStats',
  'lastRecommended',
]);

const FORBIDDEN_SECRET_KEYS = new Set([
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'idtoken',
  'id_token',
  'oauthtoken',
  'oauth_token',
  'token',
  'password',
  'senha',
  'secret',
  'clientsecret',
  'client_secret',
  'apikey',
  'api_key',
  'credential',
  'credentials',
  'authorization',
  'bearer',
]);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isForbiddenKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (FORBIDDEN_SECRET_KEYS.has(lower)) return true;
  if (
    lower.endsWith('_token') ||
    lower.endsWith('token') && lower !== 'token' && !lower.includes('subtopic')
  ) {
    // Allow harmless domain keys if any, block anything like googleToken/authToken/sessionToken
    if (
      lower.includes('auth') ||
      lower.includes('access') ||
      lower.includes('refresh') ||
      lower.includes('oauth') ||
      lower.includes('session') ||
      lower.includes('bearer')
    ) {
      return true;
    }
  }
  return false;
}

export function stripSecretsDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretsDeep(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (isForbiddenKey(key)) continue;
      if (val !== undefined) {
        out[key] = stripSecretsDeep(val);
      }
    }
    return out as T;
  }
  return value;
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined ? 'null' : canonicalizeJson(item)));
    return `[${items.join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export async function computeDataSha256(data: unknown): Promise<string> {
  const clean = stripSecretsDeep(data);
  const canonical = canonicalizeJson(clean);
  const encoded = new TextEncoder().encode(canonical);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) indisponível neste navegador.');
  }
  const digest = await subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildEnvelopeDataPayload(
  state: StudentProgressState,
  unknownFields?: UnknownEnvelopeFields | null
): StudentProgressState & Record<string, unknown> {
  const safeUnknownData = unknownFields?.data ? stripSecretsDeep(unknownFields.data) : {};
  const cleanState = stripSecretsDeep(state);
  return {
    ...safeUnknownData,
    ...cleanState,
  };
}

export async function computeProgressHash(
  state: StudentProgressState,
  unknownFields?: UnknownEnvelopeFields | null
): Promise<string> {
  const payload = buildEnvelopeDataPayload(state, unknownFields);
  return computeDataSha256(payload);
}

export async function createBackupEnvelope(params: {
  state: StudentProgressState;
  installationId: string;
  revision: number;
  unknownFields?: UnknownEnvelopeFields | null;
  updatedAt?: string;
  parentSha256?: string | null;
  baseHeadRevisionId?: string | null;
  operation?: DriveResetOperation | null;
  lastConfirmedReset?: DriveResetRecord | null;
}): Promise<DriveBackupEnvelope> {
  const {
    state,
    installationId,
    revision,
    unknownFields,
    parentSha256,
    baseHeadRevisionId,
    operation,
    lastConfirmedReset,
  } = params;
  const updatedAt = params.updatedAt ?? new Date().toISOString();
  const dataPayload = buildEnvelopeDataPayload(state, unknownFields);
  const sha256 = await computeDataSha256(dataPayload);
  const safeTopLevel = unknownFields?.topLevel ? stripSecretsDeep(unknownFields.topLevel) : {};

  const envelope: DriveBackupEnvelope = {
    ...safeTopLevel,
    app: 'PetroLab',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    revision,
    updatedAt,
    installationId,
    sha256,
    ...(parentSha256 ? { parentSha256 } : {}),
    ...(baseHeadRevisionId ? { baseHeadRevisionId } : {}),
    ...(operation ? { operation: { ...operation, targetSha256: sha256 } } : {}),
    ...(lastConfirmedReset ? { lastConfirmedReset } : {}),
    data: dataPayload,
  };

  return envelope;
}

export type EnvelopeIntegrityClassification =
  | 'verified_sha256'
  | 'legacy_without_sha256';

export type ParseEnvelopeResult =
  | {
      ok: true;
      state: StudentProgressState;
      sha256: string;
      hasIntegrityHash: boolean;
      isLegacyEnvelope: boolean;
      integrityClassification: EnvelopeIntegrityClassification;
      revision: number;
      updatedAt: string | null;
      installationId: string | null;
      schemaVersion: number;
      parentSha256: string | null;
      baseHeadRevisionId: string | null;
      operation: DriveResetOperation | null;
      lastConfirmedReset: DriveResetRecord | null;
      unknownFields: UnknownEnvelopeFields;
    }
  | {
      ok: false;
      errorCode: 'INVALID_JSON' | 'INVALID_SCHEMA' | 'HASH_MISMATCH';
      error: string;
    };

function hasValidPetroLabDomainKeys(candidate: Record<string, unknown>): boolean {
  return (
    isPlainObject(candidate.mathStages) &&
    isPlainObject(candidate.chemistryStages) &&
    isPlainObject(candidate.physicsStages) &&
    isPlainObject(candidate.subtopicStats) &&
    Array.isArray(candidate.attempts) &&
    Array.isArray(candidate.evaluations)
  );
}

/**
 * Estratégia de validação e migração de envelopes:
 * 1) Envelopes v3+ (schemaVersion >= BACKUP_SCHEMA_VERSION) EXIGEM assinatura SHA-256 válida.
 * 2) Envelopes legados (v1/v2 ou JSON bruto antigo sem sha256) são aceitos apenas para leitura/inspeção
 *    quando possuem todas as chaves estruturais do domínio PetroLab, e são marcados explicitamente com
 *    isLegacyEnvelope=true e hasIntegrityHash=false.
 * 3) O hash recalculado localmente para envelopes legados NÃO é tratado como prova de integridade original;
 *    qualquer gravação automática sobre conteúdo legado remoto é bloqueada até validação/migração explícita
 *    para o formato v3 com SHA-256 verificado.
 */
export async function parseAndValidateBackupEnvelope(
  jsonText: string
): Promise<ParseEnvelopeResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_JSON',
      error: 'O arquivo não contém JSON válido.',
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Estrutura inválida: o backup precisa ser um objeto JSON do PetroLab.',
    };
  }

  if (parsed.app !== undefined && parsed.app !== 'PetroLab' && parsed.app !== 'PetraLab') {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Arquivo não pertence ao aplicativo PetroLab.',
    };
  }

  const hasAppTag = parsed.app === 'PetroLab' || parsed.app === 'PetraLab';
  if (hasAppTag && !isPlainObject(parsed.data)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Estrutura inválida: envelope PetroLab sem objeto data válido.',
    };
  }

  if (
    parsed.schemaVersion !== undefined &&
    (typeof parsed.schemaVersion !== 'number' ||
      !Number.isInteger(parsed.schemaVersion) ||
      parsed.schemaVersion < 1)
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Versão de schema desconhecida ou inválida no arquivo de backup.',
    };
  }

  const isWrapped = hasAppTag && isPlainObject(parsed.data);
  const rawData = isWrapped ? (parsed.data as Record<string, unknown>) : parsed;
  if (!hasValidPetroLabDomainKeys(rawData)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Backup incompatível: estrutura desconhecida ou campos obrigatórios do PetroLab ausentes.',
    };
  }

  const schemaVersion =
    typeof parsed.schemaVersion === 'number' && Number.isInteger(parsed.schemaVersion)
      ? parsed.schemaVersion
      : 1;

  const sanitizedRawData = stripSecretsDeep(rawData);

  let hasIntegrityHash = false;
  let verifiedSha256 = '';

  if ('sha256' in parsed && parsed.sha256 !== undefined) {
    if (typeof parsed.sha256 !== 'string' || !parsed.sha256.trim()) {
      return {
        ok: false,
        errorCode: 'HASH_MISMATCH',
        error: 'Assinatura SHA-256 ausente ou em formato inválido no arquivo de backup.',
      };
    }
    const normalizedDeclared = parsed.sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalizedDeclared)) {
      return {
        ok: false,
        errorCode: 'HASH_MISMATCH',
        error: 'Assinatura SHA-256 malformada no arquivo de backup.',
      };
    }
    const computed = await computeDataSha256(sanitizedRawData);
    if (computed !== normalizedDeclared) {
      return {
        ok: false,
        errorCode: 'HASH_MISMATCH',
        error: 'Falha na verificação SHA-256: o backup pode estar corrompido ou adulterado.',
      };
    }
    hasIntegrityHash = true;
    verifiedSha256 = computed;
  } else if (schemaVersion >= BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      errorCode: 'HASH_MISMATCH',
      error:
        'Envelope atual (schemaVersion >= 3) sem assinatura SHA-256 obrigatória; arquivo rejeitado por segurança.',
    };
  }

  if (!hasIntegrityHash && parsed.operation !== undefined && parsed.operation !== null) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      error: 'Envelope legado sem SHA-256 não pode declarar operação intentional_reset.',
    };
  }

  // Extract unknown top-level and nested data fields (preserving future fields without tokens)
  const unknownTopLevel: Record<string, unknown> = {};
  if (isWrapped) {
    for (const [k, v] of Object.entries(parsed)) {
      if (!KNOWN_ENVELOPE_KEYS.has(k) && !isForbiddenKey(k) && v !== undefined) {
        unknownTopLevel[k] = stripSecretsDeep(v);
      }
    }
  }

  const unknownData: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sanitizedRawData)) {
    if (!KNOWN_PROGRESS_KEYS.has(k as keyof StudentProgressState) && v !== undefined) {
      unknownData[k] = v;
    }
  }

  const normalizedState = normalizeLoadedState(sanitizedRawData as Partial<StudentProgressState>);
  const unknownFields: UnknownEnvelopeFields = {
    topLevel: unknownTopLevel,
    data: unknownData,
  };

  if (!hasIntegrityHash) {
    // Calculado localmente apenas para comparação estrutural — NÃO constitui prova de integridade original
    verifiedSha256 = await computeProgressHash(normalizedState, unknownFields);
  }

  const revision =
    typeof parsed.revision === 'number' && Number.isInteger(parsed.revision) && parsed.revision >= 0
      ? parsed.revision
      : 1;

  const updatedAt =
    typeof parsed.updatedAt === 'string'
      ? parsed.updatedAt
      : typeof parsed.exportedAt === 'string'
        ? parsed.exportedAt
        : null;

  const installationId = typeof parsed.installationId === 'string' ? parsed.installationId : null;
  const parentSha256 = typeof parsed.parentSha256 === 'string' ? parsed.parentSha256 : null;
  const baseHeadRevisionId =
    typeof parsed.baseHeadRevisionId === 'string' ? parsed.baseHeadRevisionId : null;

  let validatedOperation: DriveResetOperation | null = null;
  if (parsed.operation !== undefined && parsed.operation !== null) {
    if (!isPlainObject(parsed.operation)) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        error: 'Metadado de operação do backup inválido.',
      };
    }
    const op = parsed.operation;
    if (
      op.type !== 'intentional_reset' ||
      typeof op.changeId !== 'string' ||
      !op.changeId.trim() ||
      typeof op.timestamp !== 'string' ||
      !op.timestamp.trim() ||
      typeof op.deviceId !== 'string' ||
      typeof op.targetSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(op.targetSha256.trim())
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        error: 'Operação intentional_reset malformada no arquivo de backup.',
      };
    }
    if (op.targetSha256.trim().toLowerCase() !== verifiedSha256.toLowerCase()) {
      return {
        ok: false,
        errorCode: 'HASH_MISMATCH',
        error: 'O hash alvo da operação intentional_reset diverge do SHA-256 validado dos dados.',
      };
    }
    if (!isMeaningfullyEmptyProgress(normalizedState)) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        error: 'Inconsistência: operação intentional_reset declarada com dados não vazios.',
      };
    }
    validatedOperation = {
      type: 'intentional_reset',
      changeId: op.changeId.trim(),
      timestamp: op.timestamp,
      deviceId: op.deviceId,
      baseHash: typeof op.baseHash === 'string' ? op.baseHash : null,
      baseRevision:
        typeof op.baseRevision === 'number' && Number.isInteger(op.baseRevision) && op.baseRevision >= 0
          ? op.baseRevision
          : 0,
      baseHeadRevisionId: typeof op.baseHeadRevisionId === 'string' ? op.baseHeadRevisionId : null,
      targetSha256: verifiedSha256,
    };
  }

  let validatedLastReset: DriveResetRecord | null = null;
  if (parsed.lastConfirmedReset !== undefined && parsed.lastConfirmedReset !== null) {
    if (!isPlainObject(parsed.lastConfirmedReset)) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        error: 'Histórico durável lastConfirmedReset malformado no arquivo de backup.',
      };
    }
    const rec = parsed.lastConfirmedReset;
    if (
      typeof rec.changeId !== 'string' ||
      !rec.changeId.trim() ||
      typeof rec.timestamp !== 'string' ||
      !rec.timestamp.trim() ||
      typeof rec.deviceId !== 'string' ||
      typeof rec.revision !== 'number' ||
      !Number.isInteger(rec.revision) ||
      rec.revision < 1 ||
      typeof rec.targetSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(rec.targetSha256.trim())
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        error: 'Campos obrigatórios de lastConfirmedReset inválidos no backup.',
      };
    }
    validatedLastReset = {
      changeId: rec.changeId.trim(),
      timestamp: rec.timestamp,
      deviceId: rec.deviceId,
      revision: rec.revision,
      baseHash: typeof rec.baseHash === 'string' ? rec.baseHash : null,
      baseRevision:
        typeof rec.baseRevision === 'number' && Number.isInteger(rec.baseRevision) && rec.baseRevision >= 0
          ? rec.baseRevision
          : 0,
      baseHeadRevisionId: typeof rec.baseHeadRevisionId === 'string' ? rec.baseHeadRevisionId : null,
      targetSha256: rec.targetSha256.trim().toLowerCase(),
    };
  }

  return {
    ok: true,
    state: normalizedState,
    sha256: verifiedSha256,
    hasIntegrityHash,
    isLegacyEnvelope: !hasIntegrityHash,
    integrityClassification: hasIntegrityHash ? 'verified_sha256' : 'legacy_without_sha256',
    revision,
    updatedAt,
    installationId,
    schemaVersion,
    parentSha256,
    baseHeadRevisionId,
    operation: validatedOperation,
    lastConfirmedReset: validatedLastReset,
    unknownFields,
  };
}

export function isMeaningfullyEmptyProgress(state: StudentProgressState): boolean {
  if (state.profile !== null) return false;
  if (state.attempts.length > 0) return false;
  if (state.evaluations.length > 0) return false;
  if (state.generatedQuestionIds.length > 0) return false;
  if (state.watchedVideoIds.length > 0) return false;
  if (Object.keys(state.videoTopicStatuses ?? {}).length > 0) return false;
  if (state.favoriteFormulaIds.length > 0) return false;
  if ((state.completedBridgeIds ?? []).length > 0) return false;
  if (state.mathInitialDiagnostic?.completed) return false;
  if (
    state.studySeconds.matematica > 0 ||
    state.studySeconds.quimica > 0 ||
    state.studySeconds.fisica > 0
  ) {
    return false;
  }
  if (state.periodicLearningStats.length > 0) return false;

  const checkStages = (map: Record<number, StageProgress>) =>
    Object.values(map).some(
      (s) =>
        s.diagnosticCompleted ||
        s.studiedSubtopics.length > 0 ||
        s.masteredSubtopics.length > 0 ||
        s.selfExplanation.trim().length > 0 ||
        s.evaluationCompleted ||
        s.completed
    );

  if (checkStages(state.mathStages)) return false;
  if (checkStages(state.chemistryStages)) return false;
  if (checkStages(state.physicsStages)) return false;

  return true;
}

export function computeMeaningfulChangeKey(state: StudentProgressState): string {
  const summarizeStages = (map: Record<number, StageProgress>) =>
    Object.keys(map)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => {
        const s = map[Number(k)];
        return `${k}:${Number(s.diagnosticCompleted)}:${s.diagnosticScorePercent ?? ''}:${s.studiedSubtopics.length}:${s.masteredSubtopics.length}:${s.selfExplanation.trim().length}:${Number(s.evaluationCompleted)}:${s.bestEvaluationPercent ?? ''}:${Number(s.unlocked)}:${Number(s.completed)}`;
      })
      .join(',');

  const videoTopics = Object.entries(state.videoTopicStatuses ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

  return [
    state.profile ? `${state.profile.name}|${state.profile.targetExam}` : 'no-profile',
    state.examFocus ?? 'ambas',
    state.attempts.length,
    state.attempts[state.attempts.length - 1]?.id ?? '',
    state.evaluations.length,
    state.evaluations[state.evaluations.length - 1]?.id ?? '',
    state.generatedQuestionIds.length,
    state.watchedVideoIds.length,
    videoTopics,
    state.favoriteFormulaIds.length,
    (state.completedBridgeIds ?? []).length,
    state.periodicLearningStats.length,
    state.mathInitialDiagnostic?.completed ? state.mathInitialDiagnostic.completedAt ?? '1' : '0',
    `${state.lastRecommended.discipline}:${state.lastRecommended.stageNumber}`,
    summarizeStages(state.mathStages),
    summarizeStages(state.chemistryStages),
    summarizeStages(state.physicsStages),
  ].join('||');
}

export function classifySyncState(params: {
  fileId: string | null;
  localHash: string;
  localIsEmpty: boolean;
  lastSyncedHash: string | null;
  lastSyncedRevision: number;
  remoteHash: string | null;
  remoteRevision: number | null;
  remoteIsEmpty?: boolean;
  remoteParentSha256?: string | null;
}): SyncComparisonStatus {
  const {
    fileId,
    localHash,
    localIsEmpty,
    lastSyncedHash,
    lastSyncedRevision,
    remoteHash,
    remoteRevision,
    remoteIsEmpty = false,
    remoteParentSha256 = null,
  } = params;

  if (!fileId) return 'unlinked';
  if (!remoteHash) return 'bootstrap_required';
  if (localHash === remoteHash) return 'in_sync';

  // First sync against an existing remote file on this browser/device
  if (!lastSyncedHash) {
    if (localIsEmpty && !remoteIsEmpty) return 'remote_ahead';
    if (!localIsEmpty && remoteIsEmpty) return 'local_ahead';
    return 'conflict';
  }

  const localChanged = localHash !== lastSyncedHash;
  const remoteChanged =
    remoteHash !== lastSyncedHash ||
    (remoteRevision !== null && remoteRevision !== lastSyncedRevision);

  if (localChanged && !remoteChanged) return 'local_ahead';
  if (!localChanged && remoteChanged) {
    // Se o remoto mudou com outra linhagem (parentSha256 != lastSyncedHash ou revisão não avançou),
    // sinaliza conflito para evitar descartar gravação prévia deste dispositivo em corrida TOCTOU.
    if (
      (remoteParentSha256 && remoteParentSha256 !== lastSyncedHash) ||
      (remoteRevision !== null && remoteRevision <= lastSyncedRevision)
    ) {
      return 'conflict';
    }
    return 'remote_ahead';
  }
  if (localChanged && remoteChanged) return 'conflict';

  return 'conflict';
}

export function isResetChangeIdAcknowledged(
  metadata: DriveSyncMetadata,
  changeId: string | null | undefined
): boolean {
  if (!changeId) return true;
  if (metadata.lastAppliedResetChangeId === changeId) return true;
  if (metadata.lastConfirmedReset?.changeId === changeId) return true;
  return Array.isArray(metadata.appliedResetChangeIds)
    ? metadata.appliedResetChangeIds.includes(changeId)
    : false;
}

export function recordAcknowledgedReset(
  metadata: DriveSyncMetadata,
  reset: DriveResetRecord
): Pick<
  DriveSyncMetadata,
  'lastAppliedResetChangeId' | 'lastConfirmedReset' | 'appliedResetChangeIds'
> {
  const existingIds = Array.isArray(metadata.appliedResetChangeIds)
    ? metadata.appliedResetChangeIds
    : [];
  const filtered = existingIds.filter((id) => id !== reset.changeId);
  const nextIds = [...filtered, reset.changeId].slice(-COMPACT_RESET_HISTORY_LIMIT);

  const currentLast = metadata.lastConfirmedReset ?? null;
  const nextLastConfirmedReset =
    !currentLast || reset.revision >= currentLast.revision ? reset : currentLast;

  return {
    lastAppliedResetChangeId: reset.changeId,
    lastConfirmedReset: nextLastConfirmedReset,
    appliedResetChangeIds: nextIds,
  };
}

export type AccountBindingValidationResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'NOT_BOUND' | 'UNPROVEN_IDENTITY' | 'ACCOUNT_MISMATCH' | 'PROJECT_MISMATCH';
      message: string;
    };

export function validateAccountBinding(params: {
  session: GoogleSessionIdentity | null;
  metadata: DriveSyncMetadata;
  outboxItem?: SyncOutboxItem | null;
  outboxItems?: SyncOutboxItem[];
  expectedFileId?: string | null;
}): AccountBindingValidationResult {
  const { session, metadata, outboxItem, outboxItems, expectedFileId } = params;
  if (!metadata.fileId) {
    return {
      allowed: false,
      reason: 'NOT_BOUND',
      message: 'Nenhum arquivo oficial vinculado ao Google Drive.',
    };
  }

  if (expectedFileId && metadata.fileId !== expectedFileId) {
    return {
      allowed: false,
      reason: 'ACCOUNT_MISMATCH',
      message:
        'Operação bloqueada: o fileId do contexto diverge do arquivo oficial vinculado nos metadados locais.',
    };
  }

  if (
    !session ||
    !session.firebaseUid ||
    !session.googleAccountId ||
    !session.drivePermissionId ||
    !session.projectId
  ) {
    return {
      allowed: false,
      reason: 'UNPROVEN_IDENTITY',
      message:
        'PATCH automático bloqueado: não foi possível comprovar a identidade Google (UID, Google ID e Drive permissionId). Reconecte sua conta Google.',
    };
  }

  if (metadata.boundProjectId && metadata.boundProjectId !== session.projectId) {
    return {
      allowed: false,
      reason: 'PROJECT_MISMATCH',
      message:
        'PATCH automático bloqueado: o projeto Firebase da sessão diverge do projeto vinculado ao backup oficial.',
    };
  }

  if (
    !metadata.boundAccountUid ||
    !metadata.boundGoogleAccountId ||
    !metadata.boundDrivePermissionId
  ) {
    return {
      allowed: false,
      reason: 'UNPROVEN_IDENTITY',
      message:
        'PATCH automático bloqueado: o vínculo do arquivo oficial ainda não possui identidade Google comprovada. Revalide ou revincule o arquivo manualmente.',
    };
  }

  if (
    metadata.boundAccountUid !== session.firebaseUid ||
    metadata.boundGoogleAccountId !== session.googleAccountId ||
    metadata.boundDrivePermissionId !== session.drivePermissionId
  ) {
    return {
      allowed: false,
      reason: 'ACCOUNT_MISMATCH',
      message:
        'PATCH automático bloqueado por segurança: a conta Google conectada difere da conta que vinculou o arquivo oficial.',
    };
  }

  const itemsToValidate: SyncOutboxItem[] = [
    ...(outboxItem ? [outboxItem] : []),
    ...(outboxItems ?? []),
  ];

  for (const item of itemsToValidate) {
    const uidMismatch =
      Boolean(item.accountUid) &&
      (item.accountUid !== session.firebaseUid || item.accountUid !== metadata.boundAccountUid);
    const googleMismatch =
      Boolean(item.googleAccountId) &&
      (item.googleAccountId !== session.googleAccountId ||
        item.googleAccountId !== metadata.boundGoogleAccountId);
    const permMismatch =
      Boolean(item.drivePermissionId) &&
      (item.drivePermissionId !== session.drivePermissionId ||
        item.drivePermissionId !== metadata.boundDrivePermissionId);

    if (uidMismatch || googleMismatch || permMismatch) {
      return {
        allowed: false,
        reason: 'ACCOUNT_MISMATCH',
        message:
          'Operação bloqueada: item pendente na outbox pertence a outra conta Google ou UID Firebase divergente.',
      };
    }
  }

  return { allowed: true };
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function latestIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

function mergeStageMaps(
  localMap: Record<number, StageProgress>,
  remoteMap: Record<number, StageProgress>
): Record<number, StageProgress> {
  const allKeys = new Set([
    ...Object.keys(localMap).map(Number),
    ...Object.keys(remoteMap).map(Number),
  ]);
  const out: Record<number, StageProgress> = {};
  allKeys.forEach((stageNum) => {
    const a = localMap[stageNum];
    const b = remoteMap[stageNum];
    if (!a && b) {
      out[stageNum] = b;
      return;
    }
    if (a && !b) {
      out[stageNum] = a;
      return;
    }
    if (!a || !b) return;

    const explA = a.selfExplanation.trim();
    const explB = b.selfExplanation.trim();

    out[stageNum] = {
      diagnosticCompleted: a.diagnosticCompleted || b.diagnosticCompleted,
      diagnosticScorePercent: maxNullable(a.diagnosticScorePercent, b.diagnosticScorePercent),
      studiedSubtopics: Array.from(new Set([...a.studiedSubtopics, ...b.studiedSubtopics])),
      masteredSubtopics: Array.from(new Set([...a.masteredSubtopics, ...b.masteredSubtopics])),
      selfExplanation: explA.length >= explB.length ? explA : explB,
      evaluationCompleted: a.evaluationCompleted || b.evaluationCompleted,
      bestEvaluationPercent: maxNullable(a.bestEvaluationPercent, b.bestEvaluationPercent),
      unlocked: a.unlocked || b.unlocked,
      completed: a.completed || b.completed,
      lastStudiedAt: latestIso(a.lastStudiedAt, b.lastStudiedAt),
    };
  });
  return out;
}

function computeMergedStatus(stats: SubtopicStats, wasDominated: boolean): MasteryStatus {
  if (wasDominated) return 'dominado';
  if (stats.answeredCount === 0) {
    return stats.generatedCount > 0 ? 'em_aprendizado' : 'nao_iniciado';
  }
  const accuracy = stats.correctCount / stats.answeredCount;
  if (accuracy >= 0.8 && stats.correctCount >= 1) {
    return 'dominado';
  }
  if (stats.wrongCount > 0) {
    return 'em_revisao';
  }
  return 'em_aprendizado';
}

function getLatestStageTouch(state: StudentProgressState): number {
  const timestamps: number[] = [];
  const collect = (map: Record<number, StageProgress>) => {
    Object.values(map).forEach((s) => {
      if (s.lastStudiedAt) {
        const parsed = Date.parse(s.lastStudiedAt);
        if (Number.isFinite(parsed)) timestamps.push(parsed);
      }
    });
  };
  collect(state.mathStages);
  collect(state.chemistryStages);
  collect(state.physicsStages);
  return timestamps.length > 0 ? Math.max(...timestamps) : 0;
}

export function mergeProgressStatesSafely(
  local: StudentProgressState,
  remote: StudentProgressState
): StudentProgressState {
  // 1. Attempts union (preserving all questions and answers across devices)
  const attemptMap = new Map<string, AttemptRecord>();
  const addAttempt = (att: AttemptRecord) => {
    const key = att.id || `${att.questionId}|${att.timestamp}|${att.selectedLetter}`;
    if (!attemptMap.has(key)) attemptMap.set(key, att);
  };
  local.attempts.forEach(addAttempt);
  remote.attempts.forEach(addAttempt);
  const mergedAttempts = Array.from(attemptMap.values()).sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  );

  // 2. Evaluations union
  const evalMap = new Map<string, EvaluationRecord>();
  const addEval = (ev: EvaluationRecord) => {
    const key = ev.id || `${ev.discipline}|${ev.stageNumber}|${ev.timestamp}`;
    if (!evalMap.has(key)) evalMap.set(key, ev);
  };
  local.evaluations.forEach(addEval);
  remote.evaluations.forEach(addEval);
  const mergedEvaluations = Array.from(evalMap.values()).sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  );

  // 3. Subtopic stats lossless merge
  const localAttBySub = new Map<string, { total: number; correct: number; wrong: number }>();
  const remoteAttBySub = new Map<string, { total: number; correct: number; wrong: number }>();
  const mergedAttBySub = new Map<string, { total: number; correct: number; wrong: number }>();

  const countInto = (
    list: AttemptRecord[],
    target: Map<string, { total: number; correct: number; wrong: number }>
  ) => {
    list.forEach((a) => {
      const cur = target.get(a.subtopicId) ?? { total: 0, correct: 0, wrong: 0 };
      cur.total += 1;
      if (a.isCorrect) cur.correct += 1;
      else cur.wrong += 1;
      target.set(a.subtopicId, cur);
    });
  };

  countInto(local.attempts, localAttBySub);
  countInto(remote.attempts, remoteAttBySub);
  countInto(mergedAttempts, mergedAttBySub);

  const allSubtopicIds = new Set([
    ...Object.keys(local.subtopicStats),
    ...Object.keys(remote.subtopicStats),
  ]);

  const mergedSubtopics: Record<string, SubtopicStats> = {};
  allSubtopicIds.forEach((subId) => {
    const a = local.subtopicStats[subId];
    const b = remote.subtopicStats[subId];
    if (!a && b) {
      mergedSubtopics[subId] = b;
      return;
    }
    if (a && !b) {
      mergedSubtopics[subId] = a;
      return;
    }
    if (!a || !b) return;

    const lAtt = localAttBySub.get(subId) ?? { total: 0, correct: 0, wrong: 0 };
    const rAtt = remoteAttBySub.get(subId) ?? { total: 0, correct: 0, wrong: 0 };
    const mAtt = mergedAttBySub.get(subId) ?? { total: 0, correct: 0, wrong: 0 };

    const legacyAnswered = Math.max(
      Math.max(0, a.answeredCount - lAtt.total),
      Math.max(0, b.answeredCount - rAtt.total)
    );
    const legacyCorrect = Math.max(
      Math.max(0, a.correctCount - lAtt.correct),
      Math.max(0, b.correctCount - rAtt.correct)
    );
    const legacyWrong = Math.max(
      Math.max(0, a.wrongCount - lAtt.wrong),
      Math.max(0, b.wrongCount - rAtt.wrong)
    );
    const legacyAttempts = Math.max(
      Math.max(0, a.attempts - lAtt.total),
      Math.max(0, b.attempts - rAtt.total)
    );

    const nextStat: SubtopicStats = {
      subtopicId: subId,
      subtopicTitle: a.subtopicTitle || b.subtopicTitle,
      discipline: a.discipline || b.discipline,
      stageNumber: a.stageNumber ?? b.stageNumber,
      generatedCount: Math.max(a.generatedCount, b.generatedCount),
      answeredCount: legacyAnswered + mAtt.total,
      correctCount: legacyCorrect + mAtt.correct,
      wrongCount: legacyWrong + mAtt.wrong,
      attempts: legacyAttempts + mAtt.total,
      lastReviewedAt: latestIso(a.lastReviewedAt, b.lastReviewedAt),
      status: 'nao_iniciado',
    };
    nextStat.status = computeMergedStatus(
      nextStat,
      a.status === 'dominado' || b.status === 'dominado'
    );
    mergedSubtopics[subId] = nextStat;
  });

  // 4. Video topic statuses (preserve highest mastery status)
  const videoStatusRank: Record<VideoStudyStatus, number> = {
    nao_iniciado: 0,
    em_andamento: 1,
    assistido: 2,
  };
  const mergedVideoTopicStatuses: Record<string, VideoStudyStatus> = {};
  const allVideoTopicIds = new Set([
    ...Object.keys(local.videoTopicStatuses ?? {}),
    ...Object.keys(remote.videoTopicStatuses ?? {}),
  ]);
  allVideoTopicIds.forEach((topicId) => {
    const sA = local.videoTopicStatuses?.[topicId] ?? 'nao_iniciado';
    const sB = remote.videoTopicStatuses?.[topicId] ?? 'nao_iniciado';
    const winner = videoStatusRank[sA] >= videoStatusRank[sB] ? sA : sB;
    if (winner !== 'nao_iniciado') {
      mergedVideoTopicStatuses[topicId] = winner;
    }
  });

  // 5. Periodic learning stats union
  const periodicMap = new Map<string, LearningModeResult>();
  const addPeriodic = (item: LearningModeResult) => {
    const key = `${item.timestamp}|${item.challengeType}|${item.elementSymbol}|${item.correct}`;
    if (!periodicMap.has(key)) periodicMap.set(key, item);
  };
  local.periodicLearningStats.forEach(addPeriodic);
  remote.periodicLearningStats.forEach(addPeriodic);
  const mergedPeriodic = Array.from(periodicMap.values()).sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  );

  // 6. Math initial diagnostic
  const localDiag = local.mathInitialDiagnostic;
  const remoteDiag = remote.mathInitialDiagnostic;
  const mergedDiag =
    localDiag?.completed || remoteDiag?.completed
      ? {
          completed: true,
          scorePercent: maxNullable(localDiag?.scorePercent ?? null, remoteDiag?.scorePercent ?? null),
          recommendedModules: Array.from(
            new Set([
              ...(localDiag?.recommendedModules ?? []),
              ...(remoteDiag?.recommendedModules ?? []),
            ])
          ).sort((x, y) => x - y),
          weakSkills: Array.from(
            new Set([...(localDiag?.weakSkills ?? []), ...(remoteDiag?.weakSkills ?? [])])
          ),
          completedAt: latestIso(localDiag?.completedAt ?? null, remoteDiag?.completedAt ?? null),
        }
      : localDiag ?? remoteDiag;

  const localTouch = getLatestStageTouch(local);
  const remoteTouch = getLatestStageTouch(remote);

  return normalizeLoadedState({
    profile: local.profile ?? remote.profile,
    examFocus:
      local.examFocus && local.examFocus !== 'ambas'
        ? local.examFocus
        : (remote.examFocus ?? local.examFocus ?? 'ambas'),
    mathStages: mergeStageMaps(local.mathStages, remote.mathStages),
    chemistryStages: mergeStageMaps(local.chemistryStages, remote.chemistryStages),
    physicsStages: mergeStageMaps(local.physicsStages, remote.physicsStages),
    attempts: mergedAttempts,
    evaluations: mergedEvaluations,
    subtopicStats: mergedSubtopics,
    generatedQuestionIds: Array.from(
      new Set([...local.generatedQuestionIds, ...remote.generatedQuestionIds])
    ),
    watchedVideoIds: Array.from(new Set([...local.watchedVideoIds, ...remote.watchedVideoIds])),
    videoTopicStatuses: mergedVideoTopicStatuses,
    favoriteFormulaIds: Array.from(
      new Set([...local.favoriteFormulaIds, ...remote.favoriteFormulaIds])
    ),
    completedBridgeIds: Array.from(
      new Set([...(local.completedBridgeIds ?? []), ...(remote.completedBridgeIds ?? [])])
    ),
    mathInitialDiagnostic: mergedDiag,
    studySeconds: {
      matematica: Math.max(local.studySeconds.matematica, remote.studySeconds.matematica),
      quimica: Math.max(local.studySeconds.quimica, remote.studySeconds.quimica),
      fisica: Math.max(local.studySeconds.fisica, remote.studySeconds.fisica),
    },
    periodicLearningStats: mergedPeriodic,
    lastRecommended:
      remoteTouch > localTouch ? remote.lastRecommended : local.lastRecommended,
  });
}

export function mergeUnknownEnvelopeFields(
  localUnknown?: UnknownEnvelopeFields | null,
  remoteUnknown?: UnknownEnvelopeFields | null
): UnknownEnvelopeFields {
  return {
    topLevel: {
      ...(remoteUnknown?.topLevel ?? {}),
      ...(localUnknown?.topLevel ?? {}),
    },
    data: {
      ...(remoteUnknown?.data ?? {}),
      ...(localUnknown?.data ?? {}),
    },
  };
}
