import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseStatus, db, statements } from '../src/db';

test('schema creates the tables', () => {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map(r => r.name).sort();
  for (const t of ['command_usage', 'db_meta', 'pending_verifications', 'verified_members']) assert.ok(tables.includes(t), t);
});

test('databaseStatus reports the path, a new in-memory file and the member count', () => {
  const s = databaseStatus();
  assert.equal(s.path, ':memory:');
  assert.equal(s.newFile, true);
  assert.equal(s.verifiedMembers, 0);
});

test('verified member upsert, count and delete', () => {
  assert.equal(statements.countVerifiedMembers.get()?.count, 0);
  statements.upsertVerifiedMember.run('1', 10, 'a@example.org', 'Individual', 'Active');
  statements.upsertVerifiedMember.run('2', 20, 'b@example.org', 'Life', 'Active');
  // Upsert of an existing discord_id updates, not inserts.
  statements.upsertVerifiedMember.run('1', 10, 'a@example.org', 'Individual', 'Lapsed');
  assert.equal(statements.countVerifiedMembers.get()?.count, 2);
  assert.equal(statements.getAllVerifiedMembers.all().length, 2);
  assert.equal(statements.getVerifiedMember.get('1')?.membership_status, 'Lapsed');
  statements.deleteVerifiedMember.run('2');
  assert.equal(statements.countVerifiedMembers.get()?.count, 1);
});

test('one email cannot be linked to two Discord accounts', () => {
  assert.throws(() => statements.upsertVerifiedMember.run('3', 30, 'a@example.org', 'Individual', 'Active'), /UNIQUE/);
});

test('expired pending verifications are cleaned', () => {
  const now = Math.floor(Date.now() / 1000);
  statements.upsertPendingVerification.run('p1', 'x@example.org', 'hash', now - 10);
  statements.upsertPendingVerification.run('p2', 'y@example.org', 'hash', now + 600);
  statements.cleanExpiredVerifications.run();
  assert.equal(statements.getPendingVerification.get('p1'), undefined);
  assert.ok(statements.getPendingVerification.get('p2'));
});

test('command usage analytics', () => {
  statements.insertCommandUsage.run('tle', 'get', 'AO-91', 'u1');
  statements.insertCommandUsage.run('tle', 'get', 'AO-91', 'u2');
  statements.insertCommandUsage.run('tle', 'get', 'RS-44', 'u1');
  assert.equal(statements.countCommandUsageByName.get('tle')?.count, 3);
  assert.deepEqual({ ...statements.topTleLookupSince.get('-1 day') }, { lookup: 'AO-91', count: 2 });
  assert.deepEqual({ ...statements.topTleLookupAllTime.get() }, { lookup: 'AO-91', count: 2 });
});
