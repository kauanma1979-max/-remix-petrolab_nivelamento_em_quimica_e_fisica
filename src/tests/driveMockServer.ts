import {
  DriveAboutUser,
  DriveClientError,
  DriveFileSummary,
  DriveRevisionSummary,
  DriveTransport,
} from '../services/googleDriveClient';
import { GoogleSessionIdentity } from '../types';
import { OFFICIAL_BACKUP_FILENAME } from '../utils/driveSync';

export interface MockRevisionEntry {
  id: string;
  content: string;
  modifiedTime: string;
  keepForever: boolean;
  purged?: boolean;
}

export interface MockDriveFileRecord {
  id: string;
  name: string;
  trashed: boolean;
  ownerPermissionId: string;
  version: number;
  headRevisionId: string;
  modifiedTime: string;
  content: string;
  revisions: MockRevisionEntry[];
}

export interface MockAccountSpec {
  token: string;
  identity: GoogleSessionIdentity;
}

export interface DriveMockHooks {
  onBeforePatch?: (ctx: {
    file: MockDriveFileRecord;
    token: string;
    incomingJson: string;
  }) => Promise<void> | void;
  onAfterPatchBeforeGet?: (ctx: {
    file: MockDriveFileRecord;
    token: string;
  }) => Promise<void> | void;
  patchHttpFailure?: { status: number; message: string } | null;
  timeoutAfterServerWrite?: boolean;
  tamperPostPatchGetContent?: string | null;
  hideRevisions?: boolean;
}

export class StatefulDriveMockServer {
  private files = new Map<string, MockDriveFileRecord>();
  private accountsByToken = new Map<string, GoogleSessionIdentity>();
  private revCounter = 0;
  private fileCounter = 0;

  public getCount = 0;
  public patchCount = 0;
  public createCount = 0;
  public listCount = 0;
  public hooks: DriveMockHooks = {};

  registerAccount(token: string, identity: GoogleSessionIdentity): void {
    this.accountsByToken.set(token, identity);
  }

  revokeToken(token: string): void {
    this.accountsByToken.delete(token);
  }

  private authenticate(token: string): GoogleSessionIdentity {
    const id = this.accountsByToken.get(token);
    if (!id) {
      throw new DriveClientError('AUTH_EXPIRED', 'Token expirado ou inválido (401).', 401);
    }
    return id;
  }

  seedFile(params: {
    id?: string;
    ownerPermissionId: string;
    content: string;
    name?: string;
  }): MockDriveFileRecord {
    const id = params.id ?? `file-${++this.fileCounter}`;
    const revId = `rev-${++this.revCounter}`;
    const now = new Date().toISOString();
    const record: MockDriveFileRecord = {
      id,
      name: params.name ?? OFFICIAL_BACKUP_FILENAME,
      trashed: false,
      ownerPermissionId: params.ownerPermissionId,
      version: 1,
      headRevisionId: revId,
      modifiedTime: now,
      content: params.content,
      revisions: [
        {
          id: revId,
          content: params.content,
          modifiedTime: now,
          keepForever: false,
        },
      ],
    };
    this.files.set(id, record);
    return record;
  }

  overwriteFromOtherDevice(fileId: string, content: string, options?: { purgePrevious?: boolean }): MockRevisionEntry {
    const file = this.files.get(fileId);
    if (!file) throw new Error(`File ${fileId} not found in mock server`);
    if (options?.purgePrevious) {
      file.revisions.forEach((r) => {
        if (!r.keepForever) r.purged = true;
      });
    }
    const revId = `rev-${++this.revCounter}`;
    const now = new Date().toISOString();
    const rev: MockRevisionEntry = {
      id: revId,
      content,
      modifiedTime: now,
      keepForever: false,
    };
    file.revisions.push(rev);
    file.version += 1;
    file.headRevisionId = revId;
    file.modifiedTime = now;
    file.content = content;
    return rev;
  }

  purgeRevision(fileId: string, revisionId: string): void {
    const file = this.files.get(fileId);
    if (!file) return;
    const rev = file.revisions.find((r) => r.id === revisionId);
    if (rev) rev.purged = true;
  }

  getFile(fileId: string): MockDriveFileRecord | undefined {
    return this.files.get(fileId);
  }

  listAllFiles(): MockDriveFileRecord[] {
    return Array.from(this.files.values());
  }

  createTransport(): DriveTransport {
    const server = this;

    return {
      async getDriveAboutUser(token: string): Promise<DriveAboutUser> {
        const identity = server.authenticate(token);
        return {
          permissionId: identity.drivePermissionId,
          emailAddress: identity.email,
          displayName: identity.displayName,
        };
      },

      async findOfficialBackupFiles(token: string): Promise<DriveFileSummary[]> {
        const identity = server.authenticate(token);
        server.listCount += 1;
        return Array.from(server.files.values())
          .filter(
            (f) =>
              !f.trashed &&
              f.name === OFFICIAL_BACKUP_FILENAME &&
              f.ownerPermissionId === identity.drivePermissionId
          )
          .map((f) => ({
            id: f.id,
            name: f.name,
            modifiedTime: f.modifiedTime,
            trashed: f.trashed,
            size: String(Buffer.byteLength(f.content, 'utf8')),
            headRevisionId: f.headRevisionId,
            version: String(f.version),
          }));
      },

      async getDriveFileMetadata(token: string, fileId: string): Promise<DriveFileSummary> {
        server.authenticate(token);
        server.getCount += 1;
        const file = server.files.get(fileId);
        if (!file) {
          throw new DriveClientError('NOT_FOUND', 'Arquivo não encontrado (404).', 404);
        }
        return {
          id: file.id,
          name: file.name,
          modifiedTime: file.modifiedTime,
          trashed: file.trashed,
          size: String(Buffer.byteLength(file.content, 'utf8')),
          headRevisionId: file.headRevisionId,
          version: String(file.version),
        };
      },

      async downloadDriveFileContent(token: string, fileId: string): Promise<string> {
        server.authenticate(token);
        const file = server.files.get(fileId);
        if (!file) {
          throw new DriveClientError('NOT_FOUND', 'Arquivo não encontrado (404).', 404);
        }
        if (server.hooks.tamperPostPatchGetContent !== undefined && server.hooks.tamperPostPatchGetContent !== null) {
          const tampered = server.hooks.tamperPostPatchGetContent;
          server.hooks.tamperPostPatchGetContent = null;
          return tampered;
        }
        return file.content;
      },

      async createOfficialBackupFile(token: string, jsonText: string): Promise<DriveFileSummary> {
        const identity = server.authenticate(token);
        if (!identity.drivePermissionId) {
          throw new DriveClientError('PERMISSION_DENIED', 'Identidade Drive ausente.', 403);
        }
        server.createCount += 1;
        const rec = server.seedFile({
          ownerPermissionId: identity.drivePermissionId,
          content: jsonText,
        });
        return {
          id: rec.id,
          name: rec.name,
          modifiedTime: rec.modifiedTime,
          trashed: false,
          size: String(Buffer.byteLength(rec.content, 'utf8')),
          headRevisionId: rec.headRevisionId,
          version: String(rec.version),
        };
      },

      async updateOfficialBackupFile(
        token: string,
        fileId: string,
        jsonText: string
      ): Promise<DriveFileSummary> {
        server.authenticate(token);
        const file = server.files.get(fileId);
        if (!file) {
          throw new DriveClientError('NOT_FOUND', 'Arquivo não encontrado (404).', 404);
        }

        if (server.hooks.onBeforePatch) {
          await server.hooks.onBeforePatch({ file, token, incomingJson: jsonText });
        }

        if (server.hooks.patchHttpFailure) {
          const errSpec = server.hooks.patchHttpFailure;
          server.hooks.patchHttpFailure = null;
          throw new DriveClientError('UNKNOWN', errSpec.message, errSpec.status);
        }

        server.patchCount += 1;
        const revId = `rev-${++server.revCounter}`;
        const now = new Date().toISOString();
        file.revisions.push({
          id: revId,
          content: jsonText,
          modifiedTime: now,
          keepForever: false,
        });
        file.version += 1;
        file.headRevisionId = revId;
        file.modifiedTime = now;
        file.content = jsonText;

        if (server.hooks.onAfterPatchBeforeGet) {
          await server.hooks.onAfterPatchBeforeGet({ file, token });
        }

        if (server.hooks.timeoutAfterServerWrite) {
          server.hooks.timeoutAfterServerWrite = false;
          throw new DriveClientError(
            'OFFLINE',
            'Timeout de rede após o servidor processar o PATCH.'
          );
        }

        return {
          id: file.id,
          name: file.name,
          modifiedTime: file.modifiedTime,
          trashed: file.trashed,
          size: String(Buffer.byteLength(file.content, 'utf8')),
          headRevisionId: file.headRevisionId,
          version: String(file.version),
        };
      },

      async listDriveFileRevisions(token: string, fileId: string): Promise<DriveRevisionSummary[]> {
        server.authenticate(token);
        if (server.hooks.hideRevisions) {
          throw new DriveClientError('UNKNOWN', 'Revisões indisponíveis.', 403);
        }
        const file = server.files.get(fileId);
        if (!file) {
          throw new DriveClientError('NOT_FOUND', 'Arquivo não encontrado (404).', 404);
        }
        return file.revisions
          .filter((r) => !r.purged)
          .map((r) => ({
            id: r.id,
            modifiedTime: r.modifiedTime,
            size: String(Buffer.byteLength(r.content, 'utf8')),
            keepForever: r.keepForever,
          }));
      },

      async downloadDriveRevisionContent(
        token: string,
        fileId: string,
        revisionId: string
      ): Promise<string> {
        server.authenticate(token);
        const file = server.files.get(fileId);
        if (!file) {
          throw new DriveClientError('NOT_FOUND', 'Arquivo não encontrado.', 404);
        }
        const rev = file.revisions.find((r) => r.id === revisionId && !r.purged);
        if (!rev) {
          throw new DriveClientError(
            'NOT_FOUND',
            'Revisão intermediária expurgada ou indisponível (404).',
            404
          );
        }
        return rev.content;
      },
    };
  }
}
