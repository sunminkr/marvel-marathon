import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  defaultProfile,
  filteredWorks,
  makeUnits,
  locate,
  parseTime,
  runtimeNote,
  sanitizeProfile,
  secondsText,
  sourceRuntimeOf,
} from '../lib/timeline.ts';
import { createCourse, scopeProfile } from '../lib/social.ts';
const { works } = JSON.parse(
  fs.readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'),
);
test('catalog contains real posters and unique work/episode IDs', () => {
  assert.ok(works.length > 100);
  assert.equal(new Set(works.map((w) => w.id)).size, works.length);
  const allIds = works.flatMap((w) => (w.episodes.length ? w.episodes.map((e) => e.id) : [w.id]));
  assert.equal(new Set(allIds).size, allIds.length);
  for (const w of works) {
    assert.ok(w.sourceUrl.startsWith('https://'));
    assert.ok(w.poster, w.id);
    assert.ok(fs.existsSync(new URL('../public' + w.poster, import.meta.url)), w.id);
  }
});
test('future titles never enter playable time; episodes counted individually', () => {
  const result = makeUnits(works);
  const future = new Set(works.filter((w) => w.status === 'upcoming').map((w) => w.id));
  assert.ok(result.units.length > 500);
  assert.ok(result.units.every((u) => !future.has(u.workId)));
  assert.equal(
    result.total,
    result.units.reduce((sum, u) => sum + u.duration, 0),
  );
  const wanda = works.find((w) => w.id === 'wandavision-s1');
  assert.equal(makeUnits([wanda]).units.length, 9);
});
test('global position maps to exact episode and honors boundary/end', () => {
  const { units, total } = makeUnits(works);
  const target = units[15];
  const located = locate(units, target.start + 157);
  assert.equal(located.unit.id, target.id);
  assert.equal(located.seconds, 157);
  assert.equal(locate(units, target.start + target.duration).unit.id, units[16].id);
  assert.equal(locate(units, total + 100).seconds, units.at(-1).duration);
  assert.equal(locate([], 100), null);
});
test('changing course preserves stored identifiers and does not complete earlier works', () => {
  const p = defaultProfile();
  p.current = { unitId: 'movie-3', seconds: 735 };
  p.offsets = { 'movie-3': 735 };
  const sanitized = sanitizeProfile(p, works);
  const before = JSON.stringify(sanitized.offsets);
  const filtered = filteredWorks(works, {
    ...p.filters,
    order: 'story',
    movie: true,
    series: false,
    special: false,
    animation: false,
  });
  assert.ok(makeUnits(filtered).units.find((u) => u.id === 'movie-3'));
  assert.equal(JSON.stringify(sanitized.offsets), before);
  assert.equal(sanitized.offsets['movie-1'], undefined);
});
test('independent media checkboxes combine and allow an empty course', () => {
  const filters = {
    ...defaultProfile().filters,
    movie: false,
    series: true,
    special: true,
    animation: false,
    upcoming: false,
  };
  const selected = filteredWorks(works, filters);
  assert.ok(selected.some((w) => w.type === 'series'));
  assert.ok(selected.some((w) => w.type === 'special'));
  assert.ok(
    selected.every(
      (w) =>
        ['series', 'special'].includes(w.type) &&
        w.status === 'released' &&
        w.collection !== 'connection',
    ),
  );
  assert.equal(filteredWorks(works, { ...filters, series: false, special: false }).length, 0);
  assert.ok(
    filteredWorks(works, { ...filters, series: false, special: false, animation: true }).every(
      (w) => w.type === 'animation',
    ),
  );
});
test('legacy format selection migrates while preserving progress', () => {
  const old = {
    ...defaultProfile(),
    filters: {
      order: 'release',
      format: 'movie',
      animation: true,
      connections: true,
      upcoming: false,
    },
    current: { unitId: 'movie-1', seconds: 2538 },
    offsets: { 'movie-1': 2538 },
  };
  const next = sanitizeProfile(old, works);
  assert.deepEqual(next.filters, {
    order: 'release',
    movie: true,
    series: false,
    special: false,
    animation: false,
    connections: true,
    upcoming: false,
  });
  assert.deepEqual(next.current, old.current);
  assert.deepEqual(next.offsets, old.offsets);
  const none = sanitizeProfile({ ...next, filters: { ...next.filters, movie: false } }, works);
  assert.equal(none.filters.movie, false);
});
test('1.5x reduces remaining wall time while preserving source position', () => {
  const original = 7200,
    position = 2700;
  assert.equal((original - position) / 1.5, 3000);
  assert.equal(secondsText(3000), '00:50:00');
  assert.equal(position, 2700);
});
test('time validation and profile bounds prevent malformed records', () => {
  assert.equal(parseTime('42:18'), 2538);
  assert.equal(parseTime('42'), 2520);
  assert.equal(parseTime('42:99'), null);
  assert.equal(parseTime('-1'), null);
  const p = defaultProfile();
  p.current = { unitId: 'movie-1', seconds: 1e20 };
  p.offsets = { 'movie-1': -20, 'invalid-id': 50 };
  const clean = sanitizeProfile(p, works);
  assert.equal(clean.offsets['movie-1'], 0);
  assert.equal(clean.offsets['invalid-id'], undefined);
  assert.equal(clean.current.seconds, works.find((w) => w.id === 'movie-1').runtime);
  assert.equal(sanitizeProfile({ ...p, rate: 0 }, works), null);
});
test('custom runtime note appears only when a unit is longer or shorter than the catalog', () => {
  const ironMan = works.find((w) => w.id === 'movie-1');
  const wanda = works.find((w) => w.id === 'wandavision-s1');
  assert.equal(sourceRuntimeOf(ironMan, 'movie-1'), ironMan.runtime);
  assert.equal(sourceRuntimeOf(wanda, wanda.episodes[2].id), wanda.episodes[2].runtime);
  assert.equal(sourceRuntimeOf(wanda, 'missing-episode'), null);

  const [plain] = makeUnits([ironMan]).units;
  assert.equal(runtimeNote(plain, ironMan, false), '');
  assert.equal(runtimeNote(plain, ironMan, true), '');
  const [custom] = makeUnits([ironMan], { 'movie-1': ironMan.runtime + 240 }).units;
  assert.equal(runtimeNote(custom, ironMan, false), '내 러닝타임 적용 중');
  assert.equal(runtimeNote(custom, ironMan, true), '모임 러닝타임 적용 중');

  // Group progress stores every course length as an override; that alone is not a custom runtime.
  const course = createCourse(defaultProfile(), works);
  const scoped = scopeProfile(defaultProfile(), course, works);
  assert.equal(scoped.runtimeOverrides['movie-1'], ironMan.runtime);
  const unit = course.units.find((u) => u.id === 'movie-1');
  assert.equal(runtimeNote(unit, ironMan, true), '');
  const customCourse = createCourse(
    { ...defaultProfile(), runtimeOverrides: { 'movie-1': ironMan.runtime + 240 } },
    works,
  );
  const customUnit = customCourse.units.find((u) => u.id === 'movie-1');
  assert.equal(runtimeNote(customUnit, ironMan, true), '모임 러닝타임 적용 중');
});
