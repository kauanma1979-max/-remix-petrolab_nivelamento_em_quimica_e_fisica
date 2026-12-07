import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { OFFICIAL_BACKUP_FILENAME } from '../utils/driveSync';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
provider.addScope(DRIVE_FILE_SCOPE);

// Token mantido exclusivamente em memória (nunca salvo em localStorage, sessionStorage ou JSON)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export type DriveErrorCode =
  | 'AUTH_EXPIRED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'OFFLINE'
  | 'CANCELLED'
  | 'UNKNOWN';

export class DriveClientError extends Error {
  readonly code: DriveErrorCode;
  readonly status?: number;

  constructor(code: DriveErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'DriveClientError';
    this.code = code;
    this.status = status;
  }
}

export interface DriveFileSummary {
  id: string;
  name: string;
  modifiedTime?: string;
  trashed?: boolean;
  size?: string;
}

export function initGoogleAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthNeedsToken?: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthNeedsToken?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthNeedsToken?.(null);
    }
  });
}

export async function googleSignIn(): Promise<{ user: User; accessToken: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new DriveClientError(
      'OFFLINE',
      'Sem conexão com a internet para autenticar com o Google.'
    );
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new DriveClientError(
        'AUTH_EXPIRED',
        'Não foi possível obter o token de acesso do Google Drive.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    if (err instanceof DriveClientError) throw err;
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new DriveClientError('CANCELLED', 'Autenticação cancelada pelo usuário.');
    }
    if (code === 'auth/network-request-failed') {
      throw new DriveClientError('OFFLINE', 'Falha de rede durante o login com o Google.');
    }
    throw new DriveClientError(
      'UNKNOWN',
      err instanceof Error ? err.message : 'Erro ao autenticar com o Google.'
    );
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearInMemoryAccessToken(): void {
  cachedAccessToken = null;
}

export async function googleSignOut(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

async function driveFetch(
  url: string,
  token: string,
  init?: RequestInit
): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new DriveClientError('OFFLINE', 'Sem conexão com a internet.');
  }
  if (!token) {
    throw new DriveClientError(
      'AUTH_EXPIRED',
      'Sessão do Google Drive não conectada. Conecte sua conta Google.'
    );
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new DriveClientError(
      'OFFLINE',
      'Não foi possível alcançar o Google Drive. Verifique sua conexão.'
    );
  }

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveClientError(
      'AUTH_EXPIRED',
      'A sessão do Google Drive expirou (401). Conecte novamente para continuar.',
      401
    );
  }
  if (res.status === 403) {
    throw new DriveClientError(
      'PERMISSION_DENIED',
      'Permissão negada no Google Drive (403). Verifique se o acesso ao arquivo foi autorizado.',
      403
    );
  }
  if (res.status === 404) {
    throw new DriveClientError(
      'NOT_FOUND',
      'O arquivo oficial vinculado não foi encontrado no Google Drive (404).',
      404
    );
  }
  if (!res.ok) {
    let details = '';
    try {
      details = await res.text();
    } catch {
      details = '';
    }
    throw new DriveClientError(
      'UNKNOWN',
      `Erro na API do Google Drive (${res.status})${details ? `: ${details.slice(0, 140)}` : ''}`,
      res.status
    );
  }

  return res;
}

export async function findOfficialBackupFiles(token: string): Promise<DriveFileSummary[]> {
  const query = `name = '${OFFICIAL_BACKUP_FILENAME}' and trashed = false`;
  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,modifiedTime,trashed,size)',
    orderBy: 'modifiedTime desc',
    spaces: 'drive',
    pageSize: '20',
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  const payload = (await res.json()) as { files?: DriveFileSummary[] };
  return Array.isArray(payload.files) ? payload.files : [];
}

export async function getDriveFileMetadata(
  token: string,
  fileId: string
): Promise<DriveFileSummary> {
  const params = new URLSearchParams({
    fields: 'id,name,modifiedTime,trashed,size',
  });
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    token
  );
  return (await res.json()) as DriveFileSummary;
}

export async function downloadDriveFileContent(token: string, fileId: string): Promise<string> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    token
  );
  return res.text();
}

export async function createOfficialBackupFile(
  token: string,
  jsonText: string
): Promise<DriveFileSummary> {
  const boundary = `petrolab_boundary_${Date.now()}`;
  const metadata = JSON.stringify({
    name: OFFICIAL_BACKUP_FILENAME,
    mimeType: 'application/json',
    description: 'Backup oficial multidispositivo do PetroLab — Nivelamento',
  });

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonText,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,modifiedTime,trashed,size`,
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  return (await res.json()) as DriveFileSummary;
}

export async function updateOfficialBackupFile(
  token: string,
  fileId: string,
  jsonText: string,
  options?: { keepalive?: boolean }
): Promise<DriveFileSummary> {
  const payloadBytes = new Blob([jsonText]).size;
  const canKeepAlive = Boolean(options?.keepalive) && payloadBytes < 60_000;

  const res = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime,trashed,size`,
    token,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: jsonText,
      keepalive: canKeepAlive,
    }
  );
  return (await res.json()) as DriveFileSummary;
}

// Carregamento sob demanda do Google Picker API (sem developer key)
interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType?: string;
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerGlobal {
  picker?: {
    Action: { PICKED: string; CANCEL: string };
    ViewId: { DOCS: string };
    DocsView: new (viewId: string) => {
      setIncludeFolders: (include: boolean) => unknown;
      setSelectFolderEnabled: (enabled: boolean) => unknown;
      setMimeTypes: (mimeTypes: string) => unknown;
    };
    PickerBuilder: new () => {
      addView: (view: unknown) => ReturnType<GooglePickerGlobal['picker'] extends never ? never : never> & unknown;
      setOAuthToken: (token: string) => unknown;
      setCallback: (cb: (data: GooglePickerResponse) => void) => unknown;
      setOrigin: (origin: string) => unknown;
      setTitle: (title: string) => unknown;
      build: () => { setVisible: (visible: boolean) => void };
    };
  };
}

interface GapiGlobal {
  load: (api: string, opts: { callback: () => void; onerror?: () => void }) => void;
}

let pickerLoadPromise: Promise<void> | null = null;

function loadGooglePickerScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker disponível apenas no navegador.'));
  }
  const win = window as unknown as { gapi?: GapiGlobal; google?: GooglePickerGlobal };
  if (win.google?.picker) {
    return Promise.resolve();
  }
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      const gapi = (window as unknown as { gapi?: GapiGlobal }).gapi;
      if (!gapi) {
        pickerLoadPromise = null;
        reject(new Error('API gapi indisponível após carregar script do Google.'));
        return;
      }
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerLoadPromise = null;
          reject(new Error('Falha ao inicializar módulo Google Picker.'));
        },
      });
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existing && win.gapi) {
      loadPickerModule();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoadPromise = null;
      reject(new Error('Não foi possível carregar o Google Picker. Verifique sua conexão.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

export async function openDriveJsonPicker(token: string): Promise<DriveFileSummary | null> {
  if (!token) {
    throw new DriveClientError(
      'AUTH_EXPIRED',
      'Conecte sua conta Google antes de selecionar um arquivo.'
    );
  }
  await loadGooglePickerScript();
  const google = (window as unknown as { google?: GooglePickerGlobal }).google;
  if (!google?.picker) {
    throw new DriveClientError('UNKNOWN', 'Google Picker não foi carregado corretamente.');
  }

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise((resolve, reject) => {
    try {
      const pickerNs = google.picker!;
      const view = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
      view.setSelectFolderEnabled(false);

      // Seguindo references/picker.md: não utilizar setDeveloperKey
      const builder = new pickerNs.PickerBuilder() as unknown as {
        addView: (v: unknown) => typeof builder;
        setOAuthToken: (t: string) => typeof builder;
        setCallback: (cb: (data: GooglePickerResponse) => void) => typeof builder;
        setOrigin: (o: string) => typeof builder;
        setTitle: (title: string) => typeof builder;
        build: () => { setVisible: (visible: boolean) => void };
      };

      const picker = builder
        .addView(view)
        .setOAuthToken(token)
        .setOrigin(pickerOrigin)
        .setTitle(`Selecionar ${OFFICIAL_BACKUP_FILENAME}`)
        .setCallback((data: GooglePickerResponse) => {
          if (data.action === pickerNs.Action.PICKED && data.docs && data.docs.length > 0) {
            const doc = data.docs[0];
            resolve({ id: doc.id, name: doc.name });
          } else if (data.action === pickerNs.Action.CANCEL) {
            resolve(null);
          }
        })
        .build();

      picker.setVisible(true);
    } catch (err) {
      reject(
        new DriveClientError(
          'UNKNOWN',
          err instanceof Error ? err.message : 'Erro ao abrir o seletor do Google Drive.'
        )
      );
    }
  });
}
