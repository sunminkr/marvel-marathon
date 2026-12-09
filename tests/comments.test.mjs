import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { readComments, writeComment } from '../lib/comment-service.ts';
import { commentPosition, clusterComments, commentContent } from '../lib/comments.ts';
import { socialWrite, socialRead } from '../lib/social-service.ts';
import { defaultProfile, makeUnits } from '../lib/timeline.ts';
import { createCourse } from '../lib/social.ts';
const works = [
  {
    id: 'movie-a',
    title: '첫 영화',
    type: 'movie',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2008-05-01',
    runtime: 7200,
    episodes: [],
  },
  {
    id: 'movie-b',
    title: '두 번째 영화',
    type: 'movie',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2010-05-01',
    runtime: 6000,
    episodes: [],
  },
  {
    id: 'show',
    title: '시리즈',
    type: 'series',
    collection: 'mcu',
    status: 'released',
    releaseDate: '2021-01-01',
    runtime: 3600,
    episodes: [
      { id: 'ep-a', title: 'Pilot', number: 1, runtime: 1800, releaseDate: '2021-01-01' },
      { id: 'ep-b', title: 'Finale', number: 2, runtime: 1800, releaseDate: '2021-01-02' },
    ],
  },
  {
    id: 'future',
    title: '예정작',
    type: 'movie',
    collection: 'mcu',
    status: 'upcoming',
    releaseDate: '2028-01-01',
    runtime: null,
    episodes: [],
  },
];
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
        return { results: sqlite.prepare(sql).all(...params) };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...params);
        return { meta: { changes: result.changes } };
      },
      execute() {
        return sqlite.prepare(sql).run(...params);
      },
    };
  }
  const db = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map((s) => s.execute());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, sqlite };
}
const payload = (patch = {}) => ({
  action: 'create',
  id: crypto.randomUUID(),
  unitId: 'movie-a',
  seconds: 2538,
  body: '이 구간의 액션은 다시 보고 싶다!',
  mood: 'fun',
  spoiler: false,
  ...patch,
});
const rejects = (promise, status) => assert.rejects(promise, (error) => error.status === status);
async function group(db) {
  return (
    await socialWrite(
      db,
      'owner',
      { action: 'create', name: '코멘트 테스트', state: defaultProfile() },
      works,
    )
  ).id;
}
async function invite(db, id, user) {
  const { token } = await socialWrite(db, 'owner', { action: 'invite', groupId: id }, works);
  await socialWrite(db, user, { action: 'join', token }, works);
  return () => socialWrite(db, 'owner', { action: 'approve', groupId: id, userId: user }, works);
}

test('personal comments are private, anchored to source seconds, and retries are idempotent', async () => {
  const { db, sqlite } = database();
  try {
    const input = payload({ authorId: 'victim', workId: 'movie-b' });
    const first = await writeComment(db, 'alice', null, input, works);
    await writeComment(db, 'alice', null, input, works);
    const list = (await readComments(db, 'alice', null)).comments;
    assert.equal(list.length, 1);
    assert.equal(list[0].authorId, 'alice');
    assert.equal(list[0].workId, 'movie-a');
    assert.equal(list[0].seconds, 2538);
    assert.equal(list[0].canEdit, true);
    assert.equal((await readComments(db, 'bob', null)).comments.length, 0);
    await rejects(
      writeComment(
        db,
        'bob',
        null,
        {
          action: 'update',
          id: first.id,
          version: 1,
          body: 'hijack',
          mood: 'note',
          spoiler: false,
        },
        works,
      ),
      404,
    );
    await rejects(writeComment(db, 'alice', null, { ...input, body: 'changed retry' }, works), 409);
  } finally {
    sqlite.close();
  }
});
test('unknown/future units, invalid seconds and malformed comment bodies are rejected', async () => {
  const { db, sqlite } = database();
  try {
    for (const patch of [
      { unitId: 'missing' },
      { unitId: 'future' },
      { seconds: -1 },
      { seconds: 7201 },
      { seconds: 0.5 },
      { seconds: '42' },
      { body: '  ' },
      { body: '가'.repeat(141) },
      { body: 'bad\u0000text' },
      { mood: 'untrusted' },
      { spoiler: 'false' },
    ])
      await rejects(writeComment(db, 'alice', null, payload(patch), works), 400);
    await writeComment(
      db,
      'alice',
      null,
      payload({ seconds: 0, body: '<img onerror=alert(1)>', spoiler: true }),
      works,
    );
    assert.equal(
      (await readComments(db, 'alice', null)).comments[0].body,
      '<img onerror=alert(1)>',
    );
    assert.ok(commentContent({ body: '🎉'.repeat(140), mood: 'fun', spoiler: false }));
    assert.equal(commentContent({ body: '🎉'.repeat(141), mood: 'fun', spoiler: false }), null);
  } finally {
    sqlite.close();
  }
});
test('author-only edit/delete preserves anchor and rejects stale edits', async () => {
  const { db, sqlite } = database();
  try {
    const input = payload({ unitId: 'ep-b', seconds: 50 });
    await writeComment(db, 'alice', null, input, works);
    const update = {
      action: 'update',
      id: input.id,
      version: 1,
      body: '이 대사가 좋았다',
      mood: 'touching',
      spoiler: true,
      unitId: 'movie-b',
      seconds: 500,
    };
    await writeComment(db, 'alice', null, update, works);
    const saved = (await readComments(db, 'alice', null)).comments[0];
    assert.equal(saved.unitId, 'ep-b');
    assert.equal(saved.seconds, 50);
    assert.equal(saved.version, 2);
    assert.equal(saved.spoiler, true);
    await rejects(writeComment(db, 'alice', null, update, works), 409);
    await rejects(
      writeComment(db, 'alice', null, { action: 'delete', id: input.id, version: 1 }, works),
      409,
    );
    await writeComment(db, 'alice', null, { action: 'delete', id: input.id, version: 2 }, works);
    assert.equal((await readComments(db, 'alice', null)).comments.length, 0);
  } finally {
    sqlite.close();
  }
});
test('group comments require approval; peers cannot edit/delete; owner can moderate', async () => {
  const { db, sqlite } = database();
  try {
    const id = await group(db),
      approve = await invite(db, id, 'friend');
    await rejects(readComments(db, 'friend', id), 403);
    await rejects(writeComment(db, 'friend', id, payload({ courseVersion: 1 }), works), 403);
    await approve();
    const peerApprove = await invite(db, id, 'peer');
    await peerApprove();
    const input = payload({ courseVersion: 1 });
    await writeComment(db, 'friend', id, input, works);
    const peer = (await readComments(db, 'peer', id)).comments[0];
    assert.equal(peer.canEdit, false);
    assert.equal(peer.canDelete, false);
    assert.equal('email' in peer, false);
    await rejects(
      writeComment(db, 'peer', id, { action: 'delete', id: input.id, version: 1 }, works),
      403,
    );
    await rejects(
      writeComment(
        db,
        'owner',
        id,
        {
          action: 'update',
          id: input.id,
          version: 1,
          body: 'changed',
          mood: 'note',
          spoiler: false,
        },
        works,
      ),
      403,
    );
    assert.equal((await readComments(db, 'owner', id)).comments[0].canDelete, true);
    await socialWrite(db, 'owner', { action: 'remove', groupId: id, userId: 'friend' }, works);
    await rejects(readComments(db, 'friend', id), 403);
    await rejects(
      writeComment(db, 'friend', id, { action: 'delete', id: input.id, version: 1 }, works),
      403,
    );
    await writeComment(db, 'owner', id, { action: 'delete', id: input.id, version: 1 }, works);
    assert.equal((await readComments(db, 'owner', id)).comments.length, 0);
  } finally {
    sqlite.close();
  }
});
test('course revisions preserve scene anchors, scope isolation, exports and group cleanup', async () => {
  const { db, sqlite } = database();
  try {
    const id = await group(db),
      otherId = await group(db);
    const approve = await invite(db, id, 'friend');
    await approve();
    const groupInput = payload({ courseVersion: 1 });
    await writeComment(db, 'friend', id, groupInput, works);
    await writeComment(db, 'owner', null, payload({ body: '개인 감상' }), works);
    assert.equal((await readComments(db, 'owner', otherId)).comments.length, 0);
    const changed = { ...defaultProfile(), filters: { ...defaultProfile().filters, movie: false } };
    await socialWrite(db, 'owner', { action: 'course', groupId: id, state: changed }, works);
    await rejects(writeComment(db, 'owner', id, payload({ courseVersion: 1 }), works), 409);
    const comment = (await readComments(db, 'owner', id)).comments[0],
      course = createCourse(changed, works);
    assert.equal(commentPosition(comment, course.units, course.total), null);
    const full = createCourse(defaultProfile(), works);
    assert.equal(commentPosition(comment, full.units, full.total).position, 2538);
    const exported = await socialRead(
      db,
      'owner',
      'owner@example.test',
      new URLSearchParams({ export: '1' }),
      works,
    );
    assert.equal(exported.comments.length, 1);
    assert.equal(exported.comments[0].body, '개인 감상');
    await socialWrite(db, 'owner', { action: 'delete', groupId: id }, works);
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS n FROM timeline_comments WHERE group_id=?').get(id).n,
      0,
    );
    assert.equal((await readComments(db, 'owner', null)).comments.length, 1);
  } finally {
    sqlite.close();
  }
});
test('custom runtime and order changes reposition a comment without altering its source timestamp', async () => {
  const { db, sqlite } = database();
  try {
    const profile = { ...defaultProfile(), runtimeOverrides: { 'movie-a': 9000 } };
    sqlite
      .prepare('INSERT INTO watch_profiles(user_id,state,version,updated_at) VALUES(?,?,0,?)')
      .run('alice', JSON.stringify(profile), new Date().toISOString());
    await writeComment(db, 'alice', null, payload({ seconds: 8500 }), works);
    const comment = (await readComments(db, 'alice', null)).comments[0];
    const normal = makeUnits(works),
      custom = makeUnits(works, profile.runtimeOverrides),
      reversed = makeUnits([...works].reverse(), profile.runtimeOverrides);
    assert.equal(commentPosition(comment, normal.units, normal.total), null);
    assert.equal(commentPosition(comment, custom.units, custom.total).position, 8500);
    assert.equal(commentPosition(comment, reversed.units, reversed.total).position, 18100);
    assert.equal(comment.seconds, 8500);
  } finally {
    sqlite.close();
  }
});
test('speech bubbles group collisions and stay within narrow/end-point layouts', () => {
  for (const width of [280, 375, 1000]) {
    const clusters = clusterComments(
      [
        { percent: 0 },
        { percent: 0.1 },
        { percent: 5 },
        { percent: 25 },
        { percent: 50 },
        { percent: 99 },
        { percent: 100 },
      ],
      width,
    );
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      assert.ok(c.left >= 0);
      assert.ok(c.left + c.width <= width);
      if (i) assert.ok(c.left >= clusters[i - 1].left + clusters[i - 1].width + 12);
    }
    assert.equal(
      clusters.reduce((sum, c) => sum + c.items.length, 0),
      7,
    );
  }
});
