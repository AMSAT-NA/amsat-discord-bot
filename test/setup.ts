/**
 * Test environment. Import this FIRST in every test file (`import './setup';`)
 * so the environment is in place before src/config.ts validates it.
 *
 * Everything outside the process is faked here, once per test file:
 *  - SQLite runs in memory (DATABASE_PATH=:memory:), fresh for each file
 *    because node --test runs every file in its own process.
 *  - HTTP (WildApricot, AMSAT status catalog, TLE and GP feeds) goes through
 *    a mocked axios.get / axios.post that answers from the `http` object.
 *  - Amazon SES: SESClient.send is mocked; sent emails land in `sentEmails`.
 * No test touches the network, Discord, AWS or a real database.
 */
import { mock } from 'node:test';

Object.assign(process.env, {
  DISCORD_TOKEN: 'test-token',
  DISCORD_CLIENT_ID: '100000000000000001',
  DISCORD_GUILD_ID: '100000000000000002',
  DISCORD_ADMIN_ROLE_ID: '999',
  WILDAPRICOT_API_KEY: 'test-wa-key',
  SATELLITE_STATUS_API_CATALOG_ENDPOINT: 'https://status.example.test/api/v1/catalog',
  GP_TLE_URL: 'https://gp.example.test/nasabare.txt',
  GP_GPDATA_URL: 'https://gp.example.test/gp.json',
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_REGION: 'us-east-1',
  SES_FROM_ADDRESS: 'bot@example.org',
  ROLE_MAP: '{"Individual":"111","Life":"222"}',
  LAPSED_ROLE_ID: '333',
  DATABASE_PATH: ':memory:',
  LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'error',
  NODE_ENV: 'test',
});

// Imported after the environment is set (require, so the order is explicit).
/* eslint-disable @typescript-eslint/no-require-imports */
import type { AxiosStatic } from 'axios';
const axios: AxiosStatic = require('axios');
const { AxiosError } = require('axios') as typeof import('axios');
const { SESClient } = require('@aws-sdk/client-ses') as typeof import('@aws-sdk/client-ses');
/* eslint-enable @typescript-eslint/no-require-imports */

import type { WildApricotContact } from '../src/services/wildapricot';

export interface FakeHttp {
  /** WildApricot contacts the fake API knows about. */
  contacts: WildApricotContact[];
  /** Raw "NASA bare" TLE text served at GP_TLE_URL. */
  tleText: string;
  /** JSON served at GP_GPDATA_URL. */
  gpJson: unknown;
  /** JSON served at the status catalog endpoint. */
  catalog: unknown;
  /** URLs (substring match) that should fail with a network error. */
  failUrls: string[];
  /** Every URL requested, in order. */
  requests: string[];
}

export const http: FakeHttp = {
  contacts: [],
  tleText: '',
  gpJson: [],
  catalog: [],
  failUrls: [],
  requests: [],
};

export interface SentEmail { to: string[]; subject: string; text: string; }
export const sentEmails: SentEmail[] = [];

function notFound(url: string): never {
  throw new AxiosError('Request failed with status code 404', 'ERR_BAD_REQUEST', undefined, undefined,
    { status: 404, statusText: 'Not Found', data: {}, headers: {}, config: { url } } as never);
}

mock.method(axios, 'post', async (url: string) => {
  http.requests.push(url);
  if (http.failUrls.some(u => url.includes(u))) throw new Error(`network error: ${url}`);
  if (url.includes('oauth.wildapricot.org')) {
    return { status: 200, data: { access_token: 'tok', token_type: 'Bearer', expires_in: 1800, Permissions: [{ AccountId: 42, SecurityProfileId: 1 }] } };
  }
  throw new Error(`unexpected POST ${url}`);
});

mock.method(axios, 'get', async (url: string, opts?: { params?: Record<string, unknown> }) => {
  http.requests.push(url);
  if (http.failUrls.some(u => url.includes(u))) throw new Error(`network error: ${url}`);

  if (url === process.env.GP_TLE_URL) return { status: 200, data: http.tleText };
  if (url === process.env.GP_GPDATA_URL) return { status: 200, data: http.gpJson };
  if (url === process.env.SATELLITE_STATUS_API_CATALOG_ENDPOINT) return { status: 200, data: http.catalog };

  const byId = url.match(/\/Accounts\/42\/Contacts\/(\d+)$/);
  if (byId) {
    const contact = http.contacts.find(c => c.Id === Number(byId[1]));
    if (!contact) notFound(url);
    return { status: 200, data: contact };
  }
  if (url.endsWith('/Accounts/42/Contacts')) {
    const params = opts?.params ?? {};
    const filter = String(params.$filter ?? '');
    const email = filter.match(/^Email eq '(.*)'$/)?.[1];
    if (email !== undefined) {
      const found = http.contacts.filter(c => c.Email.toLowerCase() === email.toLowerCase());
      return { status: 200, data: { Contacts: found, Count: found.length } };
    }
    const q = String(params.simpleQuery ?? '').toUpperCase();
    const found = http.contacts.filter(c => `${c.DisplayName} ${c.LastName}`.toUpperCase().includes(q));
    return { status: 200, data: { Contacts: found, Count: found.length } };
  }
  throw new Error(`unexpected GET ${url}`);
});

mock.method(SESClient.prototype, 'send', async (command: { input: { Destination?: { ToAddresses?: string[] }; Message?: { Subject?: { Data?: string }; Body?: { Text?: { Data?: string } } } } }) => {
  const input = command.input;
  sentEmails.push({
    to: input.Destination?.ToAddresses ?? [],
    subject: input.Message?.Subject?.Data ?? '',
    text: input.Message?.Body?.Text?.Data ?? '',
  });
  return { MessageId: `test-${sentEmails.length}` };
});

/** A WildApricot contact with sensible defaults. */
export function contact(overrides: Partial<WildApricotContact> & { Id: number; Email: string }): WildApricotContact {
  return {
    FirstName: 'Test',
    LastName: 'Member',
    DisplayName: 'Test Member',
    MembershipLevel: { Id: 1, Name: 'Individual', Url: '' },
    Status: 'Active',
    ...overrides,
  };
}
