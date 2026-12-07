import { contact, http } from './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../src/sync';
import { statements } from '../src/db';
import { makeGuild, makeMember, roleIds } from './discord';

const renewed = makeMember('601', ['333']);
const lapsed = makeMember('602', ['222']);
const guild = makeGuild([renewed, lapsed]);
const client = {
  guilds: {
    fetch: async () => ({
      members: {
        fetch: async (id: string) => {
          const m = guild.members.get(id);
          if (!m) throw new Error('Unknown Member');
          return m;
        },
      },
    }),
  },
};

test('nightly sync re-derives every member\'s role from WildApricot', async () => {
  statements.upsertVerifiedMember.run('601', 61, 'r@example.org', 'Individual', 'Lapsed');
  statements.upsertVerifiedMember.run('602', 62, 'l@example.org', 'Life', 'Active');
  statements.upsertVerifiedMember.run('603', 63, 'left@example.org', 'Individual', 'Active'); // left the server
  statements.upsertVerifiedMember.run('604', 64, 'deleted@example.org', 'Individual', 'Active'); // gone from WA
  const guildFor604 = makeMember('604');
  guild.members.set('604', guildFor604);
  http.contacts = [
    contact({ Id: 61, Email: 'r@example.org' }),
    contact({ Id: 62, Email: 'l@example.org', Status: 'Lapsed', MembershipLevel: { Id: 2, Name: 'Life', Url: '' } }),
    contact({ Id: 63, Email: 'left@example.org' }),
  ];

  const result = await runSync(client as never);
  assert.deepEqual(result, { total: 4, synced: 2, skipped: 1, errors: 1 });
  assert.deepEqual(roleIds(renewed), ['111']);
  assert.deepEqual(roleIds(lapsed), ['333']);
  assert.equal(statements.getVerifiedMember.get('601')?.membership_status, 'Active');
  assert.equal(statements.getVerifiedMember.get('602')?.membership_status, 'Lapsed');
});

test('sync gives up cleanly when the guild cannot be fetched', async () => {
  const broken = { guilds: { fetch: async () => { throw new Error('Missing Access'); } } };
  assert.equal(await runSync(broken as never), null);
});
