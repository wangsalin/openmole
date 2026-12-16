import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

interface CommandOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

@Injectable()
export class BackupCommandRunner {
  private readonly logger = new Logger(BackupCommandRunner.name);

  constructor(private readonly config: ConfigService) {}

  async createDatabaseDump(destination: string) {
    const databaseUrl = this.config.get<string>('DATABASE_URL');
    if (!databaseUrl) throw new Error('DATABASE_URL is not configured');
    const url = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
      throw new Error('DATABASE_URL must use PostgreSQL');
    }
    await this.run(
      'pg_dump',
      [
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '--compress=6',
        `--file=${destination}`,
      ],
      {
        env: {
          PGHOST: url.hostname,
          PGPORT: url.port || '5432',
          PGDATABASE: decodeURIComponent(url.pathname.replace(/^\/+/, '')),
          PGUSER: decodeURIComponent(url.username),
          PGPASSWORD: decodeURIComponent(url.password),
          PGSSLMODE: this.config.get<string>('DATABASE_SSL_MODE') ?? 'prefer',
        },
        timeoutMs: this.timeout('BACKUP_DATABASE_TIMEOUT_MS', 15 * 60_000),
      },
    );
  }

  async mirrorObjects(destination: string, objectPrefix?: string) {
    await mkdir(destination, { recursive: true });
    const endpoint = this.config.get<string>('MINIO_ENDPOINT') ?? 'minio';
    const port = this.config.get<string>('MINIO_PORT') ?? '9000';
    const useSsl = this.config.get<string>('MINIO_USE_SSL') === 'true';
    const accessKey = this.config.get<string>('MINIO_ACCESS_KEY');
    const secretKey = this.config.get<string>('MINIO_SECRET_KEY');
    if (!accessKey || !secretKey) {
      throw new Error('MinIO credentials are not configured');
    }
    const credentials = `${encodeURIComponent(accessKey)}:${encodeURIComponent(secretKey)}`;
    const baseSource =
      this.config.get<string>('BACKUP_MINIO_SOURCE')?.trim() || 'backup/';
    const normalizedPrefix = normalizeBackupObjectPrefix(objectPrefix);
    const source = normalizedPrefix
      ? `${baseSource.replace(/\/+$/, '')}/${normalizedPrefix.replace(/^\/+/, '')}`
      : baseSource;
    const configDir = await mkdtemp(path.join(tmpdir(), 'openmole-mcli-'));
    try {
      await this.run(
        'mcli',
        ['mirror', '--overwrite', '--preserve', source, `${destination}/`],
        {
          env: {
            MC_HOST_backup: `${useSsl ? 'https' : 'http'}://${credentials}@${endpoint}:${port}`,
            MC_CONFIG_DIR: configDir,
          },
          timeoutMs: this.timeout('BACKUP_OBJECT_TIMEOUT_MS', 30 * 60_000),
        },
      );
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }

  async createArchive(sourceDirectory: string, archivePath: string) {
    await this.run('tar', ['-czf', archivePath, '-C', sourceDirectory, '.'], {
      timeoutMs: this.timeout('BACKUP_ARCHIVE_TIMEOUT_MS', 15 * 60_000),
    });
  }

  async extractArchive(archivePath: string, destination: string) {
    const entries = splitArchiveLines(
      await this.run('tar', ['-tzf', archivePath], {
        timeoutMs: this.timeout('BACKUP_ARCHIVE_TIMEOUT_MS', 15 * 60_000),
      }),
    );
    const verboseEntries = splitArchiveLines(
      await this.run('tar', ['-tvzf', archivePath], {
        timeoutMs: this.timeout('BACKUP_ARCHIVE_TIMEOUT_MS', 15 * 60_000),
      }),
    );
    assertSafeArchiveEntries(entries, verboseEntries);
    await mkdir(destination, { recursive: true });
    await this.run(
      'tar',
      [
        '--no-same-owner',
        '--no-same-permissions',
        '-xzf',
        archivePath,
        '-C',
        destination,
      ],
      {
        timeoutMs: this.timeout('BACKUP_ARCHIVE_TIMEOUT_MS', 15 * 60_000),
      },
    );
  }

  async verifyDatabaseDump(databaseDumpPath: string) {
    await this.run('pg_restore', ['--list', databaseDumpPath], {
      timeoutMs: this.timeout('BACKUP_VERIFY_TIMEOUT_MS', 5 * 60_000),
    });
  }

  async sha256File(filePath: string) {
    return new Promise<string>((resolve, reject) => {
      const hash = createHash('sha256');
      createReadStream(filePath)
        .on('data', (chunk) => hash.update(chunk))
        .on('error', reject)
        .on('end', () => resolve(hash.digest('hex')));
    });
  }

  private timeout(key: string, fallback: number) {
    const value = Number(this.config.get<string>(key));
    return Number.isInteger(value) && value >= 1_000 ? value : fallback;
  }

  private run(command: string, args: string[], options: CommandOptions = {}) {
    return new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, {
        env: { ...process.env, ...options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stdout = '';
      let stdoutTruncated = false;
      let stderr = '';
      let settled = false;
      const timeout = setTimeout(
        () => {
          if (settled) return;
          child.kill('SIGKILL');
          settled = true;
          reject(new Error(`${command} timed out`));
        },
        options.timeoutMs ?? 15 * 60_000,
      );
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 16_384) stderr += String(chunk);
      });
      child.stdout.on('data', (chunk) => {
        const next = stdout + String(chunk);
        if (next.length > 4 * 1024 * 1024) {
          stdout = next.slice(0, 4 * 1024 * 1024);
          stdoutTruncated = true;
          return;
        }
        stdout = next;
      });
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(
          new Error(`${command} failed: ${redactBackupError(error.message)}`),
        );
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (code === 0) {
          if (stdoutTruncated) {
            reject(new Error(`${command} output exceeded the safety limit`));
            return;
          }
          resolve(stdout);
          return;
        }
        this.logger.warn(`${command} exited with code ${code}`);
        reject(
          new Error(
            `${command} exited with code ${code}: ${redactBackupError(stderr)}`,
          ),
        );
      });
    });
  }
}

function splitArchiveLines(output: string) {
  return output
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
}

export function assertSafeArchiveEntries(
  entries: string[],
  verboseEntries: string[] = [],
) {
  if (entries.length === 0) {
    throw new Error('Backup archive is empty');
  }
  for (const entry of entries) {
    const normalized = entry.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (
      entry.includes('\0') ||
      normalized.startsWith('/') ||
      /^[A-Za-z]:/.test(normalized) ||
      segments.includes('..') ||
      path.posix.normalize(normalized).startsWith('../')
    ) {
      throw new Error('Backup archive contains an unsafe path');
    }
  }
  if (
    verboseEntries.some(
      (entry) => !entry.startsWith('-') && !entry.startsWith('d'),
    )
  ) {
    throw new Error('Backup archive contains links or unsupported entry types');
  }
}

export function redactBackupError(value: unknown) {
  const text = value instanceof Error ? value.message : String(value ?? '');
  return text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, '$1[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(
      /((?:password|passwd|secret|token|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi,
      '$1[REDACTED]',
    )
    .slice(0, 2_000);
}

export function normalizeBackupObjectPrefix(prefix?: string) {
  const value = prefix?.trim().replace(/^\/+|\/+$/g, '');
  if (!value) return '';
  if (value.split('/').includes('..') || !/^[A-Za-z0-9._/-]+$/.test(value)) {
    throw new Error('Backup object prefix is invalid');
  }
  return value;
}
