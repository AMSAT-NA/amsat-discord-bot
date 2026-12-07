import { contact, http, sentEmails } from './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/commands/verify';
import { statements } from '../src/db';
import { lastEmbed, makeGuild, makeInteraction, makeMember, roleIds } from './discord';

http.contacts = [
  contact({ Id: 1, Email: 'alice@example.org', DisplayName: 'Alice W1AW' }),
  contact({ Id: 2, Email: 'lapsed@example.org', Status: 'Lapsed' }),
  contact({ Id: 3, Email: 'odd@example.org', MembershipLevel: { Id: 9, Name: 'Unmapped', Url: '' } }),
];

const alice = makeMember('701', ['333']); // holds the lapsed role before verifying
const lapsed = makeMember('702');
const odd = makeMember('703');
const guild = makeGuild([alice, lapsed, odd]);

async function start(userId: string, email: string) {
  const i = makeInteraction({ subcommand: 'start', strings: { email }, user: { id: userId }, guild });
  await execute(i as never);
  return i;
}
async function confirm(userId: string, code: string) {
  const i = makeInteraction({ subcommand: 'confirm', strings: { code }, user: { id: userId }, guild });
  await execute(i as never);
  return i;
}
function lastCode(): string {
  const m = sentEmails[sentEmails.length - 1]?.text.match(/\b(\d{6})\b/);
  assert.ok(m, 'an email with a 6-digit code was sent');
  return m[1]!;
}

test('/verify start: unknown email is refused, no email sent', async () => {
  const i = await start('701', 'nobody@example.org');
  assert.equal(i.ephemeral, true);
  assert.match(lastEmbed(i).description ?? '', /No AMSAT membership record/);
  assert.equal(sentEmails.length, 0);
});

test('/verify start: known email gets a code by email and a pending session', async () => {
  const i = await start('701', '  Alice@Example.org ');
  assert.equal(i.ephemeral, true);
  assert.match(lastEmbed(i).title ?? '', /Verification Email Sent/);
  assert.deepEqual(sentEmails[0]?.to, ['alice@example.org']);
  assert.ok(statements.getPendingVerification.get('701'));
});

test('/verify confirm: wrong code counts an attempt', async () => {
  const wrong = lastCode() === '000000' ? '111111' : '000000';
  const i = await confirm('701', wrong);
  assert.match(lastEmbed(i).description ?? '', /Incorrect code\. You have \*\*4\*\* attempts remaining/);
  assert.equal(statements.getPendingVerification.get('701')?.attempts, 1);
});

test('/verify confirm: right code verifies, assigns the mapped role and drops the lapsed role', async () => {
  const i = await confirm('701', lastCode());
  assert.match(lastEmbed(i).title ?? '', /Verified!/);
  assert.deepEqual(roleIds(alice), ['111']);
  const row = statements.getVerifiedMember.get('701');
  assert.equal(row?.email, 'alice@example.org');
  assert.equal(row?.membership_level, 'Individual');
  assert.equal(statements.getPendingVerification.get('701'), undefined);
});

test('/verify confirm: no pending session', async () => {
  const i = await confirm('701', '123456');
  assert.match(lastEmbed(i).description ?? '', /No pending verification/);
});

test('/verify start: an email already linked to another account is refused', async () => {
  const before = sentEmails.length;
  const i = await start('799', 'alice@example.org');
  assert.match(lastEmbed(i).description ?? '', /already linked to a different Discord account/);
  assert.equal(sentEmails.length, before);
});

test('/verify: lapsed member is verified with the lapsed role', async () => {
  await start('702', 'lapsed@example.org');
  const i = await confirm('702', lastCode());
  assert.match(lastEmbed(i).title ?? '', /Verified \(Lapsed\)/);
  assert.deepEqual(roleIds(lapsed), ['333']);
  assert.equal(statements.getVerifiedMember.get('702')?.membership_status, 'Lapsed');
});

test('/verify: active level with no ROLE_MAP entry fails without saving', async () => {
  await start('703', 'odd@example.org');
  const i = await confirm('703', lastCode());
  assert.match(lastEmbed(i).description ?? '', /could not be matched to a Discord role/);
  assert.equal(statements.getVerifiedMember.get('703'), undefined);
});

test('/verify confirm: too many attempts ends the session', async () => {
  await start('702', 'lapsed@example.org');
  const right = lastCode();
  const wrong = right === '000000' ? '111111' : '000000';
  for (let n = 0; n < 5; n++) await confirm('702', wrong);
  const i = await confirm('702', right);
  assert.match(lastEmbed(i).description ?? '', /Too many incorrect attempts/);
  assert.equal(statements.getPendingVerification.get('702'), undefined);
});

test('/verify start: WildApricot outage gives a generic error, not a crash', async () => {
  http.failUrls = ['api.wildapricot.org'];
  try {
    const i = await start('704', 'alice2@example.org');
    assert.match(lastEmbed(i).description ?? '', /unexpected error/);
  } finally {
    http.failUrls = [];
  }
});
