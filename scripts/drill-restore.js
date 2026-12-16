const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const workspace = path.resolve(__dirname, '..');
const postgresImage = 'pgvector/pgvector:pg16';
const minioImage = 'cgr.dev/chainguard/minio@sha256:3d31f083d667321d205e35b7aa3cb924677b65428b52843d158a38c2a204070a';
const runId = `openmole-restore-${randomUUID().slice(0, 12)}`;
const database = 'openmole_drill';
const bucket = 'restore-drill';
const objectKey = 'fixtures/asset.bin';
const fileId = 'restore-drill-asset';
const password = randomBytes(24).toString('hex');
const containers = new Set();

function docker(args, { input, env, timeout = 30_000, allowFailure = false } = {}) {
  const result = spawnSync('docker', args, {
    input,
    env: env ? { ...process.env, ...env } : process.env,
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  if (!result.error && result.status === 0) return result.stdout;
  if (allowFailure) return null;
  const detail = result.error?.message || result.stderr?.toString().trim() || `exit ${result.status}`;
  throw new Error(`Docker ${args[0]} failed (${detail.replaceAll(password, '[redacted]')})`);
}

function startContainer(name, image, env, command = []) {
  const envArgs = Object.keys(env).flatMap((key) => ['--env', key]);
  const id = docker([
    'create', '--name', `${runId}-${name}`, '--pull=never', '--network', 'none',
    '--label', `openmole.restore-drill=${runId}`, ...envArgs, image, ...command,
  ], { env }).toString().trim();
  assert.match(id, /^[a-f0-9]{64}$/, 'Docker should return the full container ID');
  containers.add(id);
  docker(['start', id]);
  return id;
}

function postgres(name) {
  return startContainer(name, postgresImage, {
    POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: password, POSTGRES_DB: database,
  });
}

function minio(name) {
  return startContainer(name, minioImage, {
    MINIO_ROOT_USER: 'restore-drill', MINIO_ROOT_PASSWORD: password,
  }, ['server', '/data', '--address', '127.0.0.1:9000']);
}

async function waitUntilReady(name, probe) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (probe() !== null) return;
    await delay(1000);
  }
  throw new Error(`${name} failed to become ready`);
}

function waitForPostgres(id) {
  return waitUntilReady('PostgreSQL', () => docker([
    'exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', database,
  ], { allowFailure: true, timeout: 2000 }));
}

function minioClient(id, args, options = {}) {
  return docker(['exec', '-i', '--env', 'MC_HOST_restore', id, '/usr/bin/mc', ...args], {
    ...options,
    env: { MC_HOST_restore: `http://restore-drill:${password}@127.0.0.1:9000` },
  });
}

function waitForMinio(id) {
  return waitUntilReady('MinIO', () => minioClient(id, ['ls', 'restore'], {
    allowFailure: true, timeout: 2000,
  }));
}

function query(id, sql) {
  return docker([
    'exec', '-i', id, 'psql', '-X', '--set=ON_ERROR_STOP=1', '--quiet', '--tuples-only',
    '--no-align', '-U', 'postgres', '-d', database,
  ], { input: sql }).toString().trim();
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function stopAndRemove(id) {
  docker(['container', 'rm', '--force', '--volumes', id]);
  containers.delete(id);
}

function writeFixture(postgresId, minioId, object) {
  const migrationRoot = path.join(workspace, 'prisma', 'migrations');
  const migrations = readdirSync(migrationRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+_/.test(entry.name))
    .map((entry) => entry.name).sort();
  assert.ok(migrations.length, 'The drill needs the OpenMole migrations');
  for (const migration of migrations) {
    query(postgresId, readFileSync(path.join(migrationRoot, migration, 'migration.sql')));
  }

  minioClient(minioId, ['mb', `restore/${bucket}`]);
  minioClient(minioId, ['pipe', `restore/${bucket}/${objectKey}`], { input: object });
  query(postgresId, `
    BEGIN;
    INSERT INTO apps (id, name, app_key, app_type, updated_at)
    VALUES ('drill-app', 'Recovery Drill', 'recovery-drill', 'saas', CURRENT_TIMESTAMP);
    INSERT INTO tenants (id, app_id, name, status, updated_at)
    VALUES ('drill-tenant', 'drill-app', 'Recovery Drill Tenant', 'active', CURRENT_TIMESTAMP);
    INSERT INTO files (id, app_id, tenant_id, bucket, object_key, file_name, size_bytes, hash, updated_at)
    VALUES ('${fileId}', 'drill-app', 'drill-tenant', '${bucket}', '${objectKey}', 'asset.bin',
            ${object.length}, '${hash(object)}', CURRENT_TIMESTAMP);
    COMMIT;
  `);
}

async function main() {
  const startedAt = performance.now();
  docker(['image', 'inspect', postgresImage, minioImage]);
  const cache = path.join(workspace, '.npm-cache');
  mkdirSync(cache, { recursive: true });
  const artifacts = mkdtempSync(path.join(cache, 'restore-drill-'));
  const dumpPath = path.join(artifacts, 'openmole.dump');
  const assetPath = path.join(artifacts, 'asset.bin');
  const reportPath = path.join(artifacts, 'report.json');
  const object = randomBytes(32768);
  const expectedObjectHash = hash(object);

  const sourceDatabase = postgres('source-db');
  const sourceStorage = minio('source-minio');
  await Promise.all([waitForPostgres(sourceDatabase), waitForMinio(sourceStorage)]);
  writeFixture(sourceDatabase, sourceStorage, object);

  const dump = docker(['exec', sourceDatabase, 'pg_dump', '-Fc', '-U', 'postgres', '-d', database]);
  assert.equal(dump.subarray(0, 5).toString(), 'PGDMP', 'PostgreSQL backup must be a custom-format dump');
  const asset = minioClient(sourceStorage, ['cat', `restore/${bucket}/${objectKey}`]);
  assert.equal(hash(asset), expectedObjectHash, 'The exported object must match the fixture');
  writeFileSync(dumpPath, dump);
  writeFileSync(assetPath, asset);
  const snapshotAt = new Date().toISOString();
  stopAndRemove(sourceStorage);
  stopAndRemove(sourceDatabase);

  const restoreStartedAt = performance.now();
  const targetDatabase = postgres('target-db');
  const targetStorage = minio('target-minio');
  await Promise.all([waitForPostgres(targetDatabase), waitForMinio(targetStorage)]);
  const savedDump = readFileSync(dumpPath);
  const savedAsset = readFileSync(assetPath);
  assert.equal(hash(savedDump), hash(dump), 'The saved database archive must match its original checksum');
  assert.equal(hash(savedAsset), expectedObjectHash, 'The saved object must match its original checksum');

  docker([
    'exec', '-i', targetDatabase, 'pg_restore', '--exit-on-error', '--single-transaction',
    '--no-owner', '--no-acl', '-U', 'postgres', '-d', database,
  ], { input: savedDump });
  minioClient(targetStorage, ['mb', `restore/${bucket}`]);
  minioClient(targetStorage, ['pipe', `restore/${bucket}/${objectKey}`], { input: savedAsset });

  const result = query(targetDatabase, `
    SELECT json_build_object('bucket', f.bucket, 'objectKey', f.object_key,
                             'sizeBytes', f.size_bytes, 'hash', f.hash)
    FROM files f
    JOIN apps a ON a.id = f.app_id
    JOIN tenants t ON t.id = f.tenant_id AND t.app_id = a.id
    WHERE f.id = '${fileId}';
  `);
  const restored = JSON.parse(result);
  assert.deepEqual(restored, { bucket, objectKey, sizeBytes: object.length, hash: expectedObjectHash });
  const restoredObject = minioClient(targetStorage, ['cat', `restore/${restored.bucket}/${restored.objectKey}`]);
  assert.equal(restoredObject.length, restored.sizeBytes, 'The restored object size must match its database record');
  assert.equal(hash(restoredObject), restored.hash, 'The restored object checksum must match its database record');
  const pgvectorVersion = query(targetDatabase, "SELECT extversion FROM pg_extension WHERE extname = 'vector';");
  assert.ok(pgvectorVersion, 'The restored database must have the vector extension');
  const report = {
    runId,
    snapshotAt,
    passedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startedAt),
    restoreMs: Math.round(performance.now() - restoreStartedAt),
    postgresImage,
    minioImage,
    pgvectorVersion,
    databaseArchive: { file: path.basename(dumpPath), sizeBytes: dump.length, sha256: hash(dump) },
    minioObject: { file: path.basename(assetPath), bucket, objectKey, sizeBytes: object.length, sha256: restored.hash },
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  return reportPath;
}

main().then((reportPath) => {
  console.log(`PostgreSQL and MinIO restore verified. Report: ${reportPath}`);
}).catch((error) => {
  console.error(`Restore drill failed: ${error.message}`);
  process.exitCode = 1;
}).finally(() => {
  for (const id of containers) {
    try {
      stopAndRemove(id);
    } catch (error) {
      console.error(`Could not remove drill container ${id}: ${error.message}`);
      process.exitCode = 1;
    }
  }
});
