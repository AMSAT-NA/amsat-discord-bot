/**
 * Minimal fakes for the discord.js objects the command handlers use.
 * They record every reply so tests can assert on what the user would see.
 */
import { APIEmbed, Collection, EmbedBuilder } from 'discord.js';

export interface FakeRole { id: string; }

export interface FakeMember {
  id: string;
  roles: {
    cache: Collection<string, FakeRole>;
    add: (role: string | string[], reason?: string) => Promise<void>;
    remove: (role: string | string[], reason?: string) => Promise<void>;
  };
}

export function makeMember(id: string, roleIds: string[] = []): FakeMember {
  const cache = new Collection<string, FakeRole>();
  for (const r of roleIds) cache.set(r, { id: r });
  return {
    id,
    roles: {
      cache,
      add: async role => { for (const r of [role].flat()) cache.set(r, { id: r }); },
      remove: async role => { for (const r of [role].flat()) cache.delete(r); },
    },
  };
}

/** Role IDs a member holds, sorted. */
export function roleIds(member: FakeMember): string[] {
  return [...member.roles.cache.keys()].sort();
}

export interface FakeGuild {
  members: Map<string, FakeMember>;
}

export function makeGuild(members: FakeMember[] = []): FakeGuild {
  return { members: new Map(members.map(m => [m.id, m])) };
}

export interface Call { method: 'deferReply' | 'reply' | 'editReply' | 'followUp' | 'respond'; payload: unknown; }

export interface InteractionOptions {
  commandName?: string;
  subcommand?: string | null;
  strings?: Record<string, string | undefined>;
  users?: Record<string, { id: string; tag?: string }>;
  focused?: { name: string; value: string };
  user?: { id: string; tag?: string };
  guild?: FakeGuild;
}

export interface FakeInteraction {
  calls: Call[];
  deferred: boolean;
  replied: boolean;
  ephemeral: boolean | undefined;
  [key: string]: unknown;
}

/**
 * Build a fake ChatInputCommandInteraction / AutocompleteInteraction.
 * Cast with `as never` when passing it to a handler.
 */
export function makeInteraction(o: InteractionOptions = {}): FakeInteraction {
  const user = { id: o.user?.id ?? '500', tag: o.user?.tag ?? 'tester#0001' };
  const guild = o.guild ?? makeGuild();
  const i: FakeInteraction = {
    calls: [],
    deferred: false,
    replied: false,
    ephemeral: undefined,
    commandName: o.commandName ?? 'test',
    user,
    guild: {
      members: {
        fetch: async (id: string) => {
          const m = guild.members.get(id);
          if (!m) throw new Error(`Unknown Member ${id}`);
          return m;
        },
      },
    },
    options: {
      getSubcommand: (required = true) => {
        if (o.subcommand == null && required) throw new Error('no subcommand');
        return o.subcommand ?? null;
      },
      getString: (name: string, required = false) => {
        const v = o.strings?.[name];
        if (v === undefined && required) throw new Error(`missing required option ${name}`);
        return v ?? null;
      },
      getUser: (name: string, required = false) => {
        const v = o.users?.[name];
        if (!v && required) throw new Error(`missing required option ${name}`);
        return v ? { tag: `${v.id}#0`, ...v } : null;
      },
      getFocused: () => o.focused ?? { name: 'name', value: '' },
    },
  };
  const record = (method: Call['method']) => async (payload?: unknown) => {
    i.calls.push({ method, payload });
    if (method === 'deferReply' || method === 'reply') {
      const flags = (payload as { flags?: unknown } | undefined)?.flags;
      if (i.ephemeral === undefined) i.ephemeral = flags !== undefined;
    }
    if (method === 'deferReply') i.deferred = true;
    if (method === 'reply') i.replied = true;
  };
  for (const m of ['deferReply', 'reply', 'editReply', 'followUp', 'respond'] as const) i[m] = record(m);
  return i;
}

/** The last visible response (reply, editReply or followUp). */
export function lastResponse(i: FakeInteraction): unknown {
  const visible = i.calls.filter(c => c.method !== 'deferReply');
  if (visible.length === 0) throw new Error('handler sent no response');
  return visible[visible.length - 1]!.payload;
}

/** The first embed of the last response, as plain JSON. */
export function lastEmbed(i: FakeInteraction): APIEmbed {
  const p = lastResponse(i) as { embeds?: (EmbedBuilder | APIEmbed)[] };
  const e = p?.embeds?.[0];
  if (!e) throw new Error(`last response has no embed: ${JSON.stringify(p)}`);
  return e instanceof EmbedBuilder ? e.toJSON() : e;
}

/** All text of the last response: content string, or the embed's title, description and fields. */
export function lastText(i: FakeInteraction): string {
  const p = lastResponse(i);
  if (typeof p === 'string') return p;
  const parts: string[] = [];
  const content = (p as { content?: string })?.content;
  if (content) parts.push(content);
  if ((p as { embeds?: unknown[] })?.embeds?.length) {
    const e = lastEmbed(i);
    parts.push(e.title ?? '', e.description ?? '', ...(e.fields ?? []).map(f => `${f.name}: ${f.value}`));
  }
  return parts.join('\n');
}

/** Field value by name from the last embed. */
export function field(i: FakeInteraction, name: string): string | undefined {
  return lastEmbed(i).fields?.find(f => f.name === name)?.value;
}
