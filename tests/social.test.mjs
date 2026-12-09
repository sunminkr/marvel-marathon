import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import {
  socialWrite,
  socialRead,
  readGroupProgress,
  writeGroupProgress,
} from '../lib/social-service.ts';
import { defaultProfile } from '../lib/timeline.ts';
import {
  defaultAccount,
  createCourse,
  friendPosition,
  clusterPositions,
  scopeProfile,
} from '../lib/social.ts';

const works = [
  {
    id: 'film-a',
    title: '첫 영화',
    type: 'movie',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2008-05-01',
    runtime: 7200,
    episodes: [],
  },
  {
    id: 'film-b',
    title: '다음 영화',
    type: 'movie',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2010-05-01',
    runtime: 6000,
    episodes: [],
  },
  {
    id: 'series',
    title: '친구 시리즈',
    type: 'series',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2021-01-01',
    runtime: 3600,
    episodes: [
      { id: 'ep-1', title: 'Pilot', number: 1, runtime: 1800, releaseDate: '2021-01-01' },
      { id: 'ep-2', title: 'Finale', number: 2, runtime: 1800, releaseDate: '2021-01-02' },
    ],
  },
];
// Exercise the actual service SQL against SQLite; identity is an explicit service argument,
// never an alternate authentication path in the application.
function database() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../drizzle/', import.meta.url))
    .filter((x) => x.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL('../drizzle/' + file, import.meta.url), 'utf8'));
  function prepare(sql, params = []) {
    return {
      bind(...values) {
        return prepare(sql, values);
      },
      async first() {
        return sqlite.prepare(sql).get(...params) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...params), success: true };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { success: true, meta: { changes: result.changes } };
      },
      execute() {
        return sqlite.prepare(sql).run(...params);
      },
    };
  }
  return {
    sqlite,
    db: {
      prepare,
      async batch(statements) {
        sqlite.exec('BEGIN');
        try {
          const results = statements.map((s) => s.execute());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}
const rejectStatus = (promise, status) => assert.rejects(promise, (e) => e.status === status);
const view = (db, user, id) =>
  socialRead(db, user, user + '@example.test', new URLSearchParams({ group: id }), works);
const account = (nickname, extra = {}) => ({ ...defaultAccount(), nickname, ...extra });
async function setup() {
  const { db, sqlite } = database();
  const initial = {
    ...defaultProfile(),
    current: { unitId: 'film-a', seconds: 1200 },
    offsets: { 'film-a': 1200 },
  };
  const { id } = await socialWrite(
    db,
    'owner',
    { action: 'create', name: '테스트 모임', state: initial, copyProgress: true },
    works,
  );
  return { db, sqlite, id, initial };
}
async function inviteAndApprove(db, id, user = 'friend') {
  const { token } = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
  await socialWrite(db, user, { action: 'join', token }, works);
  await socialWrite(db, 'owner', { action: 'approve', groupId: id, userId: user }, works);
  return token;
}

test('membership approval gates all group reads/writes and owner operations', async () => {
  const { db, sqlite, id } = await setup();
  try {
    const { token } = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
    const stored = sqlite.prepare('SELECT token_hash FROM group_invites').get();
    assert.notEqual(stored.token_hash, token);
    await rejectStatus(view(db, 'outsider', id), 403);
    await socialWrite(db, 'friend', { action: 'join', token }, works);
    await rejectStatus(view(db, 'friend', id), 403);
    await rejectStatus(readGroupProgress(db, 'friend', id, works), 403);
    await rejectStatus(
      writeGroupProgress(
        db,
        'friend',
        id,
        { version: 0, courseVersion: 1, state: defaultProfile() },
        works,
      ),
      403,
    );
    assert.equal((await view(db, 'owner', id)).pending.length, 1);
    await socialWrite(db, 'owner', { action: 'approve', groupId: id, userId: 'friend' }, works);
    assert.equal((await view(db, 'friend', id)).members.length, 2);
    assert.deepEqual((await view(db, 'friend', id)).pending, []);
    await rejectStatus(socialWrite(db, 'friend', { action: 'delete', groupId: id }, works), 403);
    await rejectStatus(socialWrite(db, 'friend', { action: 'invite', groupId: id }, works), 403);
    await socialWrite(db, 'owner', { action: 'remove', groupId: id, userId: 'friend' }, works);
    await rejectStatus(view(db, 'friend', id), 403);
    await rejectStatus(
      writeGroupProgress(
        db,
        'friend',
        id,
        { version: 0, courseVersion: 1, state: defaultProfile() },
        works,
      ),
      403,
    );
  } finally {
    sqlite.close();
  }
});
test('independent progress, fixed shared course, stale-write rejection, and course revision', async () => {
  const { db, sqlite, id, initial } = await setup();
  try {
    sqlite
      .prepare('INSERT INTO watch_profiles(user_id,state,version,updated_at) VALUES(?,?,?,?)')
      .run('friend', JSON.stringify(initial), 7, new Date().toISOString());
    await inviteAndApprove(db, id);
    const state = {
      ...defaultProfile(),
      rate: 1.5,
      current: { unitId: 'film-b', seconds: 2520 },
      offsets: { 'film-b': 2520 },
      filters: { ...defaultProfile().filters, order: 'story', series: false },
      runtimeOverrides: { 'film-b': 9000 },
    };
    await writeGroupProgress(
      db,
      'friend',
      id,
      { state, version: 0, courseVersion: 1, playing: true },
      works,
    );
    const mine = await readGroupProgress(db, 'friend', id, works);
    assert.equal(mine.state.current.seconds, 2520);
    assert.equal(mine.version, 1);
    assert.equal(mine.state.runtimeOverrides['film-b'], 6000);
    assert.equal(mine.state.filters.series, true);
    assert.equal((await readGroupProgress(db, 'owner', id, works)).state.current.seconds, 1200);
    assert.equal(
      sqlite.prepare('SELECT version FROM watch_profiles WHERE user_id=?').get('friend').version,
      7,
    );
    await rejectStatus(
      writeGroupProgress(db, 'friend', id, { state, version: 0, courseVersion: 1 }, works),
      409,
    );
    const room = await view(db, 'owner', id);
    assert.equal(room.members.find((x) => x.userId === 'friend').current.seconds, 2520);
    await socialWrite(
      db,
      'owner',
      {
        action: 'course',
        groupId: id,
        state: { ...initial, filters: { ...initial.filters, movie: false } },
      },
      works,
    );
    await rejectStatus(
      writeGroupProgress(db, 'friend', id, { state, version: 1, courseVersion: 1 }, works),
      409,
    );
    const changed = await readGroupProgress(db, 'friend', id, works);
    assert.equal(changed.courseVersion, 2);
    assert.equal(changed.state.current, null);
    assert.equal(changed.state.offsets['film-b'], 2520);
    await writeGroupProgress(
      db,
      'friend',
      id,
      { state: changed.state, version: changed.version, courseVersion: 2 },
      works,
    );
    await socialWrite(db, 'owner', { action: 'course', groupId: id, state: initial }, works);
    assert.equal((await readGroupProgress(db, 'friend', id, works)).state.offsets['film-b'], 2520);
  } finally {
    sqlite.close();
  }
});
test('privacy is enforced in response data and personal export excludes others', async () => {
  const { db, sqlite, id } = await setup();
  try {
    await inviteAndApprove(db, id);
    await socialWrite(db, 'friend', { action: 'account', account: account('민지') }, works);
    await writeGroupProgress(
      db,
      'friend',
      id,
      {
        state: { ...defaultProfile(), current: { unitId: 'film-b', seconds: 1234 } },
        version: 0,
        courseVersion: 1,
        playing: true,
      },
      works,
    );
    await socialWrite(
      db,
      'friend',
      { action: 'account', account: account('민지', { shareProgress: false }) },
      works,
    );
    let friend = (await view(db, 'owner', id)).members.find((x) => x.userId === 'friend');
    assert.equal(friend.shared, false);
    assert.equal(friend.current, null);
    assert.equal(friend.playing, null);
    assert.equal(friend.updatedAt, null);
    assert.equal(friendPosition(friend, (await view(db, 'owner', id)).course), null);
    assert.equal('email' in friend, false);
    await socialWrite(
      db,
      'friend',
      { action: 'account', account: account('민지', { shareStatus: false }) },
      works,
    );
    friend = (await view(db, 'owner', id)).members.find((x) => x.userId === 'friend');
    assert.equal(friend.current.seconds, 1234);
    assert.equal(friend.playing, null);
    assert.equal(friend.updatedAt, null);
    const exported = await socialRead(
      db,
      'owner',
      'owner@example.test',
      new URLSearchParams({ export: '1' }),
      works,
    );
    assert.equal(exported.groups[0].state.current.seconds, 1200);
    assert.ok(!JSON.stringify(exported).includes('1234'));
  } finally {
    sqlite.close();
  }
});
test('rotated, cancelled, expired invitations reject new join requests', async () => {
  const { db, sqlite, id } = await setup();
  try {
    const old = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
    const fresh = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
    await rejectStatus(socialWrite(db, 'late', { action: 'join', token: old.token }, works), 410);
    await socialWrite(db, 'owner', { action: 'revokeInvite', groupId: id }, works);
    await rejectStatus(socialWrite(db, 'late', { action: 'join', token: fresh.token }, works), 410);
    const expired = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
    sqlite.prepare('UPDATE group_invites SET expires_at=?').run('2000-01-01T00:00:00.000Z');
    await rejectStatus(
      socialWrite(db, 'late', { action: 'join', token: expired.token }, works),
      410,
    );
    await rejectStatus(socialWrite(db, 'late', { action: 'join', token: 'invalid' }, works), 404);
  } finally {
    sqlite.close();
  }
});
test('friend marker position uses source seconds, rate, freshness, episode bounds and clusters', () => {
  const course = createCourse(defaultProfile(), works);
  const stamp = Date.parse('2026-12-03T00:00:00Z');
  const friend = {
    userId: 'a',
    shared: true,
    current: { unitId: 'film-b', seconds: 2500 },
    playing: true,
    rate: 1.5,
    updatedAt: new Date(stamp).toISOString(),
  };
  const at = friendPosition(friend, course, stamp + 4000);
  assert.equal(at.seconds, 2506);
  assert.equal(at.position, 9706);
  assert.ok(at.live);
  const stale = friendPosition(friend, course, stamp + 25000);
  assert.equal(stale.seconds, 2500);
  assert.equal(stale.live, false);
  assert.equal(
    friendPosition({ ...friend, current: { unitId: 'ep-1', seconds: 1799 } }, course, stamp + 4000)
      .seconds,
    1800,
  );
  assert.equal(
    friendPosition({ ...friend, current: null, playing: false }, course, stamp).position,
    0,
  );
  assert.equal(course.units.find((x) => x.id === 'ep-1').title, '친구 시리즈');
  const clustered = clusterPositions(
    [{ percent: 10 }, { percent: 11 }, { percent: 60 }, { percent: 100 }],
    1000,
  );
  assert.deepEqual(
    clustered.map((c) => c.items.length),
    [2, 1, 1],
  );
  assert.equal(clusterPositions([{ percent: 10 }, { percent: 25 }], 300).length, 1);
  const scoped = scopeProfile(
    {
      ...defaultProfile(),
      current: { unitId: 'film-a', seconds: 8000 },
      runtimeOverrides: { 'film-a': 9000 },
    },
    course,
    works,
  );
  assert.equal(scoped.current.seconds, 7200);
});
