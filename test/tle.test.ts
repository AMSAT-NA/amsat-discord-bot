import { http } from './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autocomplete, execute, prefetchTleCatalog } from '../src/commands/tle';
import { field, lastEmbed, lastResponse, lastText, makeInteraction } from './discord';

const TLE = `AO-91
1 43017U 17073E   26340.50000000  .00000100  00000-0  10000-4 0  9991
2 43017  97.6000 200.0000 0020000 100.0000 260.0000 14.80000000400001
RS-44
1 44909U 19096E   26340.50000000  .00000010  00000-0  10000-4 0  9992
2 44909  82.5000 100.0000 0200000  50.0000 310.0000 12.80000000300002
ISS
1 25544U 98067A   26340.50000000  .00010000  00000-0  18000-3 0  9993
2 25544  51.6400 120.0000 0005000  80.0000 280.0000 15.50000000500003
SO-50
1 27607U 02058C   26340.50000000  .00000100  00000-0  10000-4 0  9994
2 27607  64.5500  10.0000 0060000 200.0000 160.0000 14.80000000100004
SO-121
1 58567U 23185F   26340.50000000  .00000100  00000-0  10000-4 0  9995
2 58567  97.4000  20.0000 0010000  90.0000 270.0000 15.10000000050005
`;

const gp = (name: string, norad: number) => ({
  AMSAT_NAME: name, OBJECT_NAME: `OBJ ${name}`, OBJECT_ID: '2017-073E',
  INCLINATION: 97.6, ECCENTRICITY: 0.002, RA_OF_ASC_NODE: 200, ARG_OF_PERICENTER: 100,
  MEAN_ANOMALY: 260, MEAN_MOTION: 14.8, PERIOD: 97.3, APOAPSIS: 600.12, PERIAPSIS: 480.5,
  COUNTRY_CODE: 'US', EPOCH: '2026-12-06T12:00:00.000Z', NORAD_CAT_ID: norad, REV_AT_EPOCH: 40000, BSTAR: 0.0001,
});

async function get(name: string, format?: string) {
  const i = makeInteraction({ commandName: 'tle', subcommand: 'get', strings: { name, format } });
  await execute(i as never);
  return i;
}
async function list(filter?: string) {
  const i = makeInteraction({ commandName: 'tle', subcommand: 'list', strings: { filter } });
  await execute(i as never);
  return i;
}

// The feed caches live for the whole file, so the outage test runs first.
test('/tle get: both feeds down gives a friendly error', async () => {
  http.failUrls = ['gp.example.test'];
  try {
    const i = await get('AO-91');
    assert.match(lastText(i), /error contacting the AMSAT data sources/);
  } finally {
    http.failUrls = [];
  }
});

test('feeds load (prefetch on startup)', async () => {
  http.tleText = TLE;
  http.gpJson = [gp('AO-91', 43017), gp('RS-44', 44909)];
  http.catalog = { satellites: [{ name: 'AO-91 [FM]' }, { name: 'RS-44' }, { name: 'ISS' }, { name: 'SO-50' }, { name: 'SO-121' }, { name: 'FO-29' }] };
  await prefetchTleCatalog();
  assert.ok(http.requests.includes(process.env.GP_TLE_URL!));
});

test('/tle get: exact name returns TLE and orbital elements, publicly', async () => {
  const i = await get('ao-91');
  assert.equal(i.ephemeral, false);
  const e = lastEmbed(i);
  assert.match(e.title ?? '', /AO-91/);
  assert.match(e.description ?? '', /1 43017U/);
  assert.equal(field(i, 'NORAD ID'), '43017');
});

test('/tle get: autocomplete-style name with mode suffix is cleaned', async () => {
  const i = await get('AO-91 [FM]', 'tle');
  assert.match(lastEmbed(i).description ?? '', /2 43017/);
  assert.equal(field(i, 'NORAD ID'), undefined);
});

test('/tle get: json format only', async () => {
  const i = await get('RS-44', 'json');
  assert.equal(lastEmbed(i).description, undefined);
  assert.equal(field(i, 'NORAD ID'), '44909');
});

test('/tle get: in the TLE feed but not the GP feed', async () => {
  const i = await get('ISS');
  assert.match(field(i, 'Orbital Elements') ?? '', /Not available in the GP data feed/);
});

test('/tle get: ambiguous name lists the choices', async () => {
  const i = await get('SO');
  assert.match(lastEmbed(i).title ?? '', /Multiple Matches/);
  assert.match(lastEmbed(i).description ?? '', /SO-50.*SO-121|SO-121.*SO-50/);
});

test('/tle get: in the catalog but in no feed', async () => {
  const i = await get('FO-29');
  assert.match(lastEmbed(i).description ?? '', /tracked by AMSAT but has no current data/);
});

test('/tle get: unknown name suggests close matches', async () => {
  const i = await get('AO-92');
  assert.match(lastEmbed(i).title ?? '', /Not Found/);
  assert.match(lastEmbed(i).description ?? '', /Did you mean: .*AO-91/);
});

test('/tle list: all, filtered, and no match', async () => {
  const all = await list();
  assert.equal(all.ephemeral, true);
  assert.match(field(all, 'Results') ?? '', /6 satellites in the AMSAT catalog/);
  assert.match(lastEmbed(all).description ?? '', /AO-91/);
  const so = await list('so');
  // Fuzzy: "SO" also matches ISS (edit distance 2), ranked last.
  assert.match(field(so, 'Results') ?? '', /3 of 6 satellites match `SO`/);
  const none = await list('zzzz');
  assert.match(lastEmbed(none).title ?? '', /No Satellites Matched/);
});

test('/tle autocomplete: ranked suggestions, max 25', async () => {
  const i = makeInteraction({ commandName: 'tle', focused: { name: 'name', value: 'so' } });
  await autocomplete(i as never);
  const choices = lastResponse(i) as { name: string; value: string }[];
  // Prefix matches first (shorter name wins), then fuzzy matches.
  assert.deepEqual(choices.map(c => c.value), ['SO-50', 'SO-121', 'ISS']);
  const other = makeInteraction({ commandName: 'tle', focused: { name: 'format', value: '' } });
  await autocomplete(other as never);
  assert.deepEqual(lastResponse(other), []);
});
