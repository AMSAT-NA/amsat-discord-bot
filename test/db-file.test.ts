import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The database module opens DATABASE_PATH at import, so each "bot start"
// against a real file runs in a child process.
const dbModule = path.join(__dirname, '..', 'src', 'db', 'index.js');

function start(dbPath: string, script: string): Record<string, unknown> {
  const code = `const m = require(${JSON.stringify(dbModule)}); ${script}; m.closeDatabase();`;
  const r = spawnSync(process.execPath, ['-e', code], {
    env: { ...process.env, DATABASE_PATH: dbPath },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}');
}

test('a new database file is reported as new; the same file on the next start is not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-db-'));
  const file = path.join(dir, 'data', 'bot.db'); // data/ doesn't exist yet: created like in Docker

  const first = start(file, `
    m.statements.upsertVerifiedMember.run('1', 1, 'a@example.org', 'Individual', 'Active');
    console.log(JSON.stringify(m.databaseStatus()))`);
  assert.equal(first.newFile, true);
  assert.match(String(first.createdAt), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);

  const second = start(file, 'console.log(JSON.stringify(m.databaseStatus()))');
  assert.equal(second.newFile, false);
  assert.equal(second.verifiedMembers, 1, 'members survive a restart');
  assert.equal(second.createdAt, first.createdAt, 'creation date is kept');
});

test('closing the database checkpoints the WAL into bot.db', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-db-'));
  const file = path.join(dir, 'bot.db');
  start(file, `
    m.statements.upsertVerifiedMember.run('1', 1, 'a@example.org', 'Individual', 'Active');
    console.log('{}')`);
  assert.equal(fs.existsSync(`${file}-wal`), false, 'no -wal file left after a clean shutdown');

  // bot.db alone now holds the data: copy just that file and open the copy.
  const copy = path.join(dir, 'copy.db');
  fs.copyFileSync(file, copy);
  const status = start(copy, 'console.log(JSON.stringify(m.databaseStatus()))');
  assert.equal(status.verifiedMembers, 1);
});

test('a database from before db_meta existed gets "before <date>" as its creation date', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-db-'));
  const file = path.join(dir, 'bot.db');
  start(file, `m.db.exec('DROP TABLE db_meta'); console.log('{}')`);
  const status = start(file, 'console.log(JSON.stringify(m.databaseStatus()))');
  assert.equal(status.newFile, false);
  assert.match(String(status.createdAt), /^before \d{4}-/);
});
