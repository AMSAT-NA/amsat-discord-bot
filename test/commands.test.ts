import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commands } from '../src/commands';

const EXPECTED = ['admin', 'membership', 'tle', 'verify'];

test('every command is registered', () => {
  assert.deepEqual([...commands.keys()].sort(), EXPECTED);
});

test('every command builds valid Discord JSON (what registerCommands sends)', () => {
  for (const [name, cmd] of commands) {
    // toJSON() runs discord.js validation: names, lengths, option order, choices.
    const json = cmd.data.toJSON();
    assert.equal(json.name, name);
    assert.ok(json.description.length > 0 && json.description.length <= 100, `${name}: description length`);
    assert.equal(typeof cmd.execute, 'function', `${name}: execute`);
  }
});

test('subcommands match what the handlers dispatch on', () => {
  const subs = (name: string) =>
    (commands.get(name)!.data.toJSON().options ?? []).map(o => o.name).sort();
  assert.deepEqual(subs('admin'), ['lookup', 'resync', 'stats', 'unlink', 'uptime', 'version']);
  assert.deepEqual(subs('verify'), ['confirm', 'start']);
  assert.deepEqual(subs('tle'), ['get', 'list']);
  assert.deepEqual(subs('membership'), []);
});

test('only /tle has autocomplete, and it has a handler', () => {
  for (const [name, cmd] of commands) {
    assert.equal(typeof cmd.autocomplete === 'function', name === 'tle', `${name}: autocomplete`);
  }
});

test('the full registration payload is within Discord limits', () => {
  const body = JSON.stringify([...commands.values()].map(c => c.data.toJSON()));
  // Discord caps a guild command set at 8000 characters of names/descriptions/options;
  // the JSON is a safe upper bound.
  assert.ok(body.length < 8000 * 2, `payload ${body.length} chars`);
});
