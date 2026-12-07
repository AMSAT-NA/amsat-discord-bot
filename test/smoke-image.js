// Smoke test for the production image, run by CI with:
//   docker run --rm --env-file test/smoke.env -v "$PWD/test/smoke-image.js:/smoke.js:ro" \
//     --entrypoint node amsat-discord-bot:ci /smoke.js
// It proves what the unit tests can't: that the pruned production node_modules
// has every runtime dependency and that better-sqlite3's native binary loads on
// the image's Alpine/Node. It does not log in to Discord.
'use strict';

const { db, statements } = require('/app/dist/db');
db.prepare('SELECT 1').get();
statements.upsertVerifiedMember.run('1', 1, 'smoke@example.org', 'Individual', 'Active');
if (statements.countVerifiedMembers.get().count !== 1) throw new Error('SQLite round trip failed');

const { commands } = require('/app/dist/commands');
const names = [...commands.keys()].sort();
for (const cmd of commands.values()) cmd.data.toJSON();
require('/app/dist/sync');
require('/app/dist/services/email');

console.log(`image smoke test ok: node ${process.version}, commands ${names.join(', ')}`);
db.close();
process.exit(0);
