export interface Episode {
  id: string;
  title: string;
  number: number;
  runtime: number | null;
  releaseDate: string | null;
  sourceUrl: string;
}
export interface Work {
  id: string;
  title: string;
  originalTitle: string;
  type: 'movie' | 'series' | 'special' | 'animation';
  collection: 'mcu' | 'connection' | 'animation';
  releaseDate: string | null;
  region: string;
  runtime: number | null;
  episodes: Episode[];
  poster: string | null;
  posterSourceUrl?: string;
  sourceUrl: string;
  officialUrl: string | null;
  runtimeSource: string;
  phase: number | null;
  storyOrder: number | null;
  chronologyNote: string;
  connectionPack: string | null;
  connectionReason: string | null;
  relatedTo: string[];
  imdbId: string | null;
  rating: { score: number; votes: number; scope: string; checkedAt: string } | null;
  watchapedia?: {
    score: number;
    votes: number;
    scope: 'movie' | 'season';
    checkedAt: string;
    sourceUrl: string;
    sourceTitle: string;
  } | null;
  synopsis: string;
  status: 'released' | 'upcoming';
}
export interface Filters {
  order: 'release' | 'story';
  movie: boolean;
  series: boolean;
  special: boolean;
  animation: boolean;
  connections: boolean;
  upcoming: boolean;
}
export interface Profile {
  schema: 1;
  filters: Filters;
  current: { unitId: string; seconds: number } | null;
  rate: number;
  offsets: Record<string, number>;
  runtimeOverrides: Record<string, number>;
  interests: string[];
}
export interface Unit {
  id: string;
  workId: string;
  title: string;
  episode: number | null;
  duration: number;
  start: number;
}
export const defaultProfile = (): Profile => ({
  schema: 1,
  filters: {
    order: 'release',
    movie: true,
    series: true,
    special: true,
    animation: false,
    connections: false,
    upcoming: true,
  },
  current: null,
  rate: 1,
  offsets: {},
  runtimeOverrides: {},
  interests: [],
});
export function filteredWorks(works: Work[], filters: Filters): Work[] {
  return works
    .filter(
      (w) =>
        filters[w.type] &&
        (filters.connections || w.collection !== 'connection') &&
        (filters.upcoming || w.status !== 'upcoming'),
    )
    .sort((a, b) => {
      if (filters.order === 'story') {
        const diff = (a.storyOrder ?? 10000) - (b.storyOrder ?? 10000);
        if (diff) return diff;
      }
      return (
        (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999') || a.id.localeCompare(b.id)
      );
    });
}
export function makeUnits(
  works: Work[],
  overrides: Record<string, number> = {},
): { units: Unit[]; total: number; unknown: number } {
  const units: Unit[] = [];
  let total = 0,
    unknown = 0;
  for (const work of works) {
    if (work.status === 'upcoming') continue;
    const parts = work.episodes.length
      ? work.episodes.map((e) => ({
          id: e.id,
          title: e.title,
          number: e.number,
          runtime: e.runtime,
          date: e.releaseDate,
        }))
      : [
          {
            id: work.id,
            title: work.title,
            number: null,
            runtime: work.runtime,
            date: work.releaseDate,
          },
        ];
    for (const part of parts) {
      if (part.date && part.date > '2026-12-01') continue;
      const duration = overrides[part.id] ?? part.runtime;
      if (!duration || duration <= 0) {
        unknown++;
        continue;
      }
      units.push({
        id: part.id,
        workId: work.id,
        title: part.title,
        episode: part.number,
        duration,
        start: total,
      });
      total += duration;
    }
  }
  return { units, total, unknown };
}
/** Runtime the catalog lists for a work or one of its episodes, in seconds. */
export function sourceRuntimeOf(work: Work, unitId: string): number | null {
  if (!work.episodes.length) return work.runtime;
  return work.episodes.find((e) => e.id === unitId)?.runtime ?? null;
}
/**
 * Explains why a unit's length differs from the catalog, or '' when it matches.
 * Compares actual lengths rather than `runtimeOverrides`: group progress stores every
 * course length there, so its presence alone does not mean anything was customised.
 */
export function runtimeNote(unit: Unit, work: Work, inGroup: boolean): string {
  if (unit.duration === sourceRuntimeOf(work, unit.id)) return '';
  return inGroup ? '모임 러닝타임 적용 중' : '내 러닝타임 적용 중';
}
export function locate(units: Unit[], position: number): { unit: Unit; seconds: number } | null {
  if (!units.length) return null;
  const total = units[units.length - 1].start + units[units.length - 1].duration;
  const at = Math.max(0, Math.min(total, position));
  const unit = units.find((u) => at < u.start + u.duration) || units[units.length - 1];
  return { unit, seconds: Math.max(0, Math.min(unit.duration, at - unit.start)) };
}
export function secondsText(seconds: number, mode: 'clock' | 'minutes' = 'clock'): string {
  const n = Math.max(0, Math.floor(seconds));
  if (mode === 'minutes') return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  return `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}
export function humanTime(seconds: number): string {
  const minutes = Math.ceil(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}시간 ` : ''}${minutes % 60}분`;
}
export function parseTime(input: string): number | null {
  const match = /^(\d+)(?::([0-5]\d))?$/.exec(input.trim());
  if (!match) return null;
  const seconds = Number(match[1]) * 60 + Number(match[2] || 0);
  return Number.isSafeInteger(seconds) ? seconds : null;
}
export function sanitizeProfile(raw: unknown, works: Work[]): Profile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    r.schema !== 1 ||
    !r.filters ||
    typeof r.filters !== 'object' ||
    ![1, 1.25, 1.5, 2].includes(r.rate as number)
  )
    return null;
  const f = r.filters as Record<string, unknown>;
  if (!['release', 'story'].includes(f.order as string)) return null;
  const hasCheckboxes = ['movie', 'series', 'special', 'animation'].every(
    (key) => typeof f[key] === 'boolean',
  );
  if (
    !hasCheckboxes &&
    !['all', 'movie', 'series', 'special', 'animation'].includes(f.format as string)
  )
    return null;
  // Migrate saved select-menu preferences without changing progress or selected media.
  const media = hasCheckboxes
    ? {
        movie: f.movie === true,
        series: f.series === true,
        special: f.special === true,
        animation: f.animation === true,
      }
    : {
        movie: f.format === 'all' || f.format === 'movie',
        series: f.format === 'all' || f.format === 'series',
        special: f.format === 'all' || f.format === 'special',
        animation: f.format === 'animation' || (f.format === 'all' && f.animation === true),
      };
  const known = new Map<string, number | null>();
  works
    .filter((w) => w.status === 'released')
    .forEach((w) => {
      if (w.episodes.length)
        w.episodes.forEach((e) => {
          if (!e.releaseDate || e.releaseDate <= '2026-12-01') known.set(e.id, e.runtime);
        });
      else known.set(w.id, w.runtime);
    });
  const overrides: Record<string, number> = {};
  if (r.runtimeOverrides && typeof r.runtimeOverrides === 'object')
    for (const [id, value] of Object.entries(r.runtimeOverrides)) {
      if (
        known.has(id) &&
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 60 &&
        value <= 43200
      )
        overrides[id] = Math.round(value);
    }
  const offsets: Record<string, number> = {};
  if (r.offsets && typeof r.offsets === 'object')
    for (const [id, value] of Object.entries(r.offsets)) {
      if (known.has(id) && typeof value === 'number' && Number.isFinite(value))
        offsets[id] = Math.max(0, Math.min(overrides[id] ?? known.get(id) ?? 0, Math.round(value)));
    }
  let current: Profile['current'] = null;
  if (r.current && typeof r.current === 'object') {
    const c = r.current as { unitId?: unknown; seconds?: unknown };
    if (
      typeof c.unitId === 'string' &&
      known.has(c.unitId) &&
      typeof c.seconds === 'number' &&
      Number.isFinite(c.seconds)
    )
      current = {
        unitId: c.unitId,
        seconds: Math.max(0, Math.min(overrides[c.unitId] ?? known.get(c.unitId) ?? 0, c.seconds)),
      };
  }
  const ids = new Set(works.map((w) => w.id));
  const interests = Array.isArray(r.interests)
    ? [...new Set(r.interests.filter((x): x is string => typeof x === 'string' && ids.has(x)))]
    : [];
  return {
    schema: 1,
    filters: {
      order: f.order as Filters['order'],
      ...media,
      connections: f.connections === true,
      upcoming: f.upcoming === true,
    },
    rate: r.rate as number,
    current,
    offsets,
    runtimeOverrides: overrides,
    interests,
  };
}
