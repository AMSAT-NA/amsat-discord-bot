import { contact, http } from './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execute } from '../src/commands/membership';
import { statements } from '../src/db';
import { field, lastEmbed, makeGuild, makeInteraction, makeMember, roleIds } from './discord';

const member = makeMember('801', ['111']);
const guild = makeGuild([member]);

async function run(userId: string) {
  const i = makeInteraction({ user: { id: userId }, guild });
  await execute(i as never);
  return i;
}

test('/membership: unverified user is told to run /verify start', async () => {
  const i = await run('800');
  assert.equal(i.ephemeral, true);
  assert.match(lastEmbed(i).title ?? '', /Not Verified/);
});

test('/membership: refreshes status and roles from WildApricot', async () => {
  statements.upsertVerifiedMember.run('801', 5, 'bob@example.org', 'Individual', 'Active');
  // Bob has since upgraded to Life.
  http.contacts = [contact({ Id: 5, Email: 'bob@example.org', MembershipLevel: { Id: 2, Name: 'Life', Url: '' } })];
  const i = await run('801');
  assert.equal(field(i, 'Membership Level'), 'Life');
  assert.deepEqual(roleIds(member), ['222']);
  assert.equal(statements.getVerifiedMember.get('801')?.membership_level, 'Life');
});

test('/membership: lapsed membership swaps to the lapsed role', async () => {
  http.contacts = [contact({ Id: 5, Email: 'bob@example.org', Status: 'Lapsed' })];
  const i = await run('801');
  assert.equal(field(i, 'Status'), 'Lapsed');
  assert.deepEqual(roleIds(member), ['333']);
});

test('/membership: contact deleted in WildApricot', async () => {
  http.contacts = [];
  const i = await run('801');
  assert.match(lastEmbed(i).title ?? '', /Membership Not Found/);
});
