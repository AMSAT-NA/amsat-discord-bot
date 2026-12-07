import { contact, http } from './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/commands/admin';
import { statements } from '../src/db';
import { field, lastEmbed, lastText, makeGuild, makeInteraction, makeMember, roleIds } from './discord';

const admin = makeMember('900', ['999']);
const notAdmin = makeMember('901');
const m1 = makeMember('911', ['333']);
const m2 = makeMember('912');
const guild = makeGuild([admin, notAdmin, m1, m2]); // 913 has left the server

async function run(subcommand: string, o: { strings?: Record<string, string>; users?: Record<string, { id: string }>; as?: string } = {}) {
  const i = makeInteraction({ subcommand, strings: o.strings, users: o.users, user: { id: o.as ?? '900' }, guild });
  await execute(i as never);
  return i;
}

test('/admin: refused without the admin role', async () => {
  for (const sub of ['lookup', 'resync', 'unlink', 'uptime', 'version', 'stats']) {
    const i = await run(sub, { as: '901', strings: { callsign: 'W1AW' }, users: { user: { id: '911' } } });
    assert.match(lastText(i), /do not have permission/, sub);
    assert.equal(i.ephemeral, true);
  }
});

test('/admin version: verified member count on an empty database is 0', async () => {
  const i = await run('version');
  assert.equal(field(i, 'Verified Members'), '0');
});

test('/admin version shows which database the count comes from and when it was created', async () => {
  const i = await run('version');
  assert.match(field(i, 'Database') ?? '', /^:memory: · created \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
});

test('/admin version and /admin stats report the number of verified members', async () => {
  statements.upsertVerifiedMember.run('911', 11, 'm1@example.org', 'Individual', 'Lapsed');
  statements.upsertVerifiedMember.run('912', 12, 'm2@example.org', 'Individual', 'Active');
  statements.upsertVerifiedMember.run('913', 13, 'gone@example.org', 'Life', 'Active');
  const v = await run('version');
  assert.equal(v.ephemeral, true);
  assert.equal(field(v, 'Verified Members'), '3');
  assert.match(field(v, 'Node.js') ?? '', /^v\d+/);
  const s = await run('stats');
  assert.equal(field(s, 'Successfully Verified Members'), '3');
});

test('/admin stats: top /tle lookups', async () => {
  statements.insertCommandUsage.run('tle', 'get', 'AO-91', '1');
  statements.insertCommandUsage.run('tle', 'get', 'AO-91', '2');
  const i = await run('stats');
  assert.equal(field(i, '/tle Calls (90 Days)'), '2');
  assert.match(field(i, 'Top /tle Lookup (24h)') ?? '', /AO-91.*2 calls/);
});

test('/admin uptime', async () => {
  const i = await run('uptime');
  assert.equal(i.ephemeral, true);
  assert.match(lastEmbed(i).title ?? '', /Uptime/);
  assert.ok(field(i, 'Database'));
});

test('/admin lookup: matches and no matches', async () => {
  http.contacts = [contact({ Id: 21, Email: 'w1aw@example.org', DisplayName: 'Hiram W1AW' })];
  const hit = await run('lookup', { strings: { callsign: ' w1aw ' } });
  assert.match(lastEmbed(hit).title ?? '', /Lookup: W1AW/);
  assert.match(lastEmbed(hit).fields?.[0]?.value ?? '', /w1aw@example\.org/);
  const miss = await run('lookup', { strings: { callsign: 'K0ZZZ' } });
  assert.match(lastEmbed(miss).description ?? '', /No membership records/);
});

test('/admin resync: updates roles and counts members who left', async () => {
  http.contacts = [
    contact({ Id: 11, Email: 'm1@example.org' }),                      // renewed
    contact({ Id: 12, Email: 'm2@example.org', Status: 'Lapsed' }),   // lapsed
    contact({ Id: 13, Email: 'gone@example.org' }),
  ];
  const i = await run('resync');
  assert.equal(field(i, 'Total Records'), '3');
  assert.equal(field(i, 'Synced'), '2');
  assert.equal(field(i, 'Not in Server'), '1');
  assert.equal(field(i, 'Errors'), '0');
  assert.deepEqual(roleIds(m1), ['111']);
  assert.deepEqual(roleIds(m2), ['333']);
  assert.equal(statements.getVerifiedMember.get('911')?.membership_status, 'Active');
});

test('/admin unlink', async () => {
  const i = await run('unlink', { users: { user: { id: '912' } } });
  assert.match(lastText(i), /Unlinked <@912>/);
  assert.equal(statements.getVerifiedMember.get('912'), undefined);
  const again = await run('unlink', { users: { user: { id: '912' } } });
  assert.match(lastText(again), /not linked/);
});
