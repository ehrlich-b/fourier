import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

test('release archives and local deployments are verified and atomic', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fourier-test-'));
  try {
    const bin = join(tmp, 'bin'); mkdirSync(bin);
    writeFileSync(join(bin, 'ssh'), '#!/bin/sh\necho unexpected ssh >&2\nexit 99\n', { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const run = (cmd, args, ok = true) => { const p = spawnSync(cmd, args, { env, encoding: 'utf8' }); assert.equal(p.status === 0, ok, `${cmd}: ${p.stderr}`); return p; };
    const a = join(tmp, 'a.tar.gz'), b = join(tmp, 'b.tar.gz');
    run('bash', ['scripts/release.sh', a]); run('bash', ['scripts/release.sh', b]);
    assert.deepEqual(readFileSync(a), readFileSync(b));
    const root = join(tmp, 'root');
    run('bash', ['scripts/deploy.sh', a, '--root', root, '--dry-run']); assert.equal(existsSync(root), false);
    run('bash', ['scripts/deploy.sh', a, '--root', root]);
    const first = readlinkSync(join(root, 'fourier'));
    const unpack = join(tmp, 'unpack'); mkdirSync(unpack); run('tar', ['-xzf', a, '-C', unpack]);
    const manifest = JSON.parse(readFileSync(join(unpack, 'build.json'))); manifest.source = 'b'.repeat(40);
    writeFileSync(join(unpack, 'build.json'), JSON.stringify(manifest));
    run('tar', ['-czf', b, '-C', unpack, '.']);
    run('bash', ['scripts/deploy.sh', b, '--root', root]);
    assert.equal(readlinkSync(join(root, 'fourier')), `fourier-releases/${manifest.source}`); assert.ok(existsSync(join(root, first)));
    writeFileSync(join(unpack, '__proto__'), 'unlisted');
    run('tar', ['-czf', b, '-C', unpack, '.']); run('bash', ['scripts/deploy.sh', b, '--root', root], false);
    assert.equal(readlinkSync(join(root, 'fourier')), `fourier-releases/${manifest.source}`);
    rmSync(join(unpack, '__proto__'));
    const file = Object.keys(manifest.files)[0]; writeFileSync(join(unpack, file), 'tampered');
    run('tar', ['-czf', b, '-C', unpack, '.']); run('bash', ['scripts/deploy.sh', b, '--root', root], false);
    assert.equal(readlinkSync(join(root, 'fourier')), `fourier-releases/${manifest.source}`);
    const blocked = join(tmp, 'blocked'); mkdirSync(join(blocked, 'fourier'), { recursive: true });
    run('bash', ['scripts/deploy.sh', a, '--root', blocked], false);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('remote archive is removed after failure', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fourier-remote-'));
  try {
    const result = spawnSync('bash', ['scripts/deploy.sh', '--remote'], {
      input: 'invalid archive', env: { ...process.env, TMPDIR: tmp }, encoding: 'utf8'
    });
    assert.notEqual(result.status, 0);
    assert.deepEqual(readdirSync(tmp), []);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('remote wrapper deploys and dry runs, cleaning its uploaded archive', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fourier-remote-success-'));
  try {
    const bin = join(tmp, 'bin'), uploads = join(tmp, 'uploads'), root = join(tmp, 'root');
    mkdirSync(bin); mkdirSync(uploads);
    writeFileSync(join(bin, 'bash'), '#!/bin/bash\nargs=("$@"); args[3]="$REMOTE_TEST_ROOT"; exec /bin/bash "${args[@]}"\n', { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: uploads, REMOTE_TEST_ROOT: root };
    const archive = join(tmp, 'release.tar.gz');
    const build = spawnSync('/bin/bash', ['scripts/release.sh', archive], { env: { ...env, TMPDIR: tmp }, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const run = (...flags) => spawnSync('/bin/bash', ['scripts/deploy.sh', '--remote', ...flags], { input: readFileSync(archive), env, encoding: 'utf8' });
    const dry = run('--dry-run'); assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Would deploy/); assert.equal(existsSync(root), false);
    assert.deepEqual(readdirSync(uploads), []);
    const deployed = run(); assert.equal(deployed.status, 0, deployed.stderr);
    assert.match(deployed.stdout, /Deployed/); assert.ok(readlinkSync(join(root, 'fourier')));
    assert.deepEqual(readdirSync(uploads), []);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
