import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { config } from '../src/config';

// config.ts validates process.env at import and exits on bad input, so the
// failure cases run in a child process.
const configModule = path.join(__dirname, '..', 'src', 'config.js');

function load(env: Record<string, string | undefined>) {
  const merged: Record<string, string | undefined> = { ...process.env, ...env };
  for (const [k, v] of Object.entries(merged)) if (v === undefined) delete merged[k];
  return spawnSync(process.execPath, ['-e', `require(${JSON.stringify(configModule)})`], {
    env: merged as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
}

test('valid environment parses, with defaults and ROLE_MAP as an object', () => {
  assert.deepEqual(config.ROLE_MAP, { Individual: '111', Life: '222' });
  assert.equal(config.OTP_TTL_MINUTES, 15);
  assert.equal(config.OTP_MAX_ATTEMPTS, 5);
  assert.equal(config.SYNC_CRON, '0 2 * * *');
  assert.equal(load({}).status, 0);
});

test('missing required variable exits 1 and names it', () => {
  const r = load({ DISCORD_TOKEN: undefined });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DISCORD_TOKEN/);
});

test('bad ROLE_MAP, URL and email are rejected', () => {
  for (const [key, value] of [['ROLE_MAP', '[1,2]'], ['ROLE_MAP', 'not json'], ['GP_TLE_URL', 'nope'], ['SES_FROM_ADDRESS', 'nope']] as const) {
    const r = load({ [key]: value });
    assert.equal(r.status, 1, `${key}=${value}`);
    assert.match(r.stderr, new RegExp(key));
  }
});
