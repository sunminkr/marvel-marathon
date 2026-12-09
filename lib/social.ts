import {
  defaultProfile,
  filteredWorks,
  makeUnits,
  sanitizeProfile,
  type Profile,
  type Work,
  type Unit,
  type Filters,
} from './timeline';
export const avatars = { star: '★', moon: '☾', bolt: 'ϟ', planet: '◉', shield: '⬡', comet: '✦' };
export const colors = ['#8eafff', '#f78b99', '#78d4b1', '#f5ca64', '#c69cff', '#7cd5e9'];
export interface Account {
  nickname: string;
  avatar: keyof typeof avatars;
  color: string;
  shareProgress: boolean;
  shareStatus: boolean;
  defaults: { filters: Filters; rate: number };
  email?: string;
}
export interface GroupCourse {
  filters: Filters;
  workIds: string[];
  units: Unit[];
  total: number;
}
export interface GroupSummary {
  id: string;
  name: string;
  role: 'owner' | 'member';
  status: 'active' | 'pending';
  courseVersion: number;
}
export interface Friend {
  userId: string;
  nickname: string;
  avatar: keyof typeof avatars;
  color: string;
  role: string;
  shared: boolean;
  current: { unitId: string; seconds: number } | null;
  rate: number;
  playing: boolean | null;
  updatedAt: string | null;
}
export interface Room extends GroupSummary {
  course: GroupCourse;
  members: Friend[];
  pending: { userId: string; nickname: string; avatar: keyof typeof avatars; color: string }[];
}
export function defaultAccount(): Account {
  return {
    nickname: '새 관람객',
    avatar: 'star',
    color: colors[0],
    shareProgress: true,
    shareStatus: true,
    defaults: { filters: defaultProfile().filters, rate: 1 },
  };
}
export function sanitizeAccount(input: unknown, works: Work[]): Account | null {
  if (!input || typeof input !== 'object') return null;
  const a = input as Account;
  const nickname = typeof a.nickname === 'string' ? a.nickname.trim() : '';
  if (
    !nickname ||
    [...nickname].length > 24 ||
    /[\u0000-\u001f\u007f]/.test(nickname) ||
    !Object.hasOwn(avatars, a.avatar) ||
    !colors.includes(a.color) ||
    typeof a.shareProgress !== 'boolean' ||
    typeof a.shareStatus !== 'boolean'
  )
    return null;
  const p = sanitizeProfile(
    { ...defaultProfile(), filters: a.defaults?.filters, rate: a.defaults?.rate },
    works,
  );
  if (!p) return null;
  return {
    nickname,
    avatar: a.avatar,
    color: a.color,
    shareProgress: a.shareProgress,
    shareStatus: a.shareStatus,
    defaults: { filters: p.filters, rate: p.rate },
  };
}
export function createCourse(profile: Profile, works: Work[]): GroupCourse {
  const selected = filteredWorks(works, profile.filters);
  const course = makeUnits(selected, profile.runtimeOverrides);
  const titles = new Map(selected.map((w) => [w.id, w.title]));
  return {
    filters: profile.filters,
    workIds: selected.map((w) => w.id),
    units: course.units.map((unit) => ({ ...unit, title: titles.get(unit.workId) || unit.title })),
    total: course.total,
  };
}
export function scopeProfile(raw: unknown, course: GroupCourse, works: Work[]): Profile {
  const profile = sanitizeProfile(raw, works) || defaultProfile();
  const allowed = new Map(course.units.map((u) => [u.id, u.duration]));
  const offsets = Object.fromEntries(
    Object.entries(profile.offsets).map(([id, value]) => [
      id,
      allowed.has(id) ? Math.min(value, allowed.get(id)!) : value,
    ]),
  );
  const current =
    profile.current && allowed.has(profile.current.unitId)
      ? {
          ...profile.current,
          seconds: Math.min(profile.current.seconds, allowed.get(profile.current.unitId)!),
        }
      : null;
  return {
    ...profile,
    filters: course.filters,
    offsets,
    current,
    runtimeOverrides: { ...profile.runtimeOverrides, ...Object.fromEntries(allowed) },
  };
}
export function friendPosition(friend: Friend, course: GroupCourse, now = Date.now()) {
  if (!friend.shared) return null;
  const unit = course.units.find((u) => u.id === friend.current?.unitId) || course.units[0];
  if (!unit) return null;
  const age = friend.updatedAt ? Math.max(0, now - Date.parse(friend.updatedAt)) : Infinity;
  const live = friend.playing === true && age < 20000;
  const seconds = Math.min(
    unit.duration,
    Math.max(
      0,
      (friend.current?.seconds || 0) + (live ? (Math.min(age, 10000) / 1000) * friend.rate : 0),
    ),
  );
  const position = unit.start + seconds;
  return {
    unit,
    seconds,
    position,
    percent: course.total ? (position / course.total) * 100 : 0,
    live,
    started: !!friend.current,
  };
}
export function clusterPositions<T extends { percent: number }>(items: T[], width: number) {
  const clusters: { percent: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => a.percent - b.percent)) {
    const previous = clusters.at(-1);
    if (previous && ((item.percent - previous.items[0].percent) / 100) * Math.max(width, 1) < 76) {
      previous.items.push(item);
      previous.percent = previous.items.reduce((n, x) => n + x.percent, 0) / previous.items.length;
    } else clusters.push({ percent: item.percent, items: [item] });
  }
  return clusters;
}
