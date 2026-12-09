import { commentContent, type TimelineComment, type CommentMood } from './comments';
import { membership, SocialError } from './social-service';
import type { GroupCourse } from './social';
import { defaultProfile, makeUnits, sanitizeProfile, type Work } from './timeline';

type Row = {
  id: string;
  scope_key: string;
  group_id: string | null;
  author_id: string;
  work_id: string;
  unit_id: string;
  seconds: number;
  body: string;
  mood: CommentMood;
  spoiler: number;
  version: number;
  created_at: string;
  updated_at: string;
};
const fail = (status: number, message: string): never => {
  throw new SocialError(status, message);
};
async function scope(db: D1Database, userId: string, groupId: string | null) {
  if (groupId) {
    const member = await membership(db, groupId, userId);
    return { key: 'group:' + groupId, owner: member.role === 'owner' };
  }
  return { key: 'personal:' + userId, owner: false };
}
export async function readComments(db: D1Database, userId: string, groupId: string | null) {
  const access = await scope(db, userId, groupId);
  const result = await db
    .prepare(
      'SELECT c.*,a.nickname,a.avatar,a.color FROM timeline_comments c LEFT JOIN account_settings a ON a.user_id=c.author_id WHERE c.scope_key=? ORDER BY c.created_at,c.id',
    )
    .bind(access.key)
    .all<
      Row & {
        nickname: string | null;
        avatar: TimelineComment['avatar'] | null;
        color: string | null;
      }
    >();
  const comments: TimelineComment[] = result.results.map((row) => ({
    id: row.id,
    authorId: row.author_id,
    workId: row.work_id,
    unitId: row.unit_id,
    seconds: row.seconds,
    body: row.body,
    mood: row.mood,
    spoiler: !!row.spoiler,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    nickname: row.nickname || '새 관람객',
    avatar: row.avatar || 'star',
    color: row.color || '#8eafff',
    canEdit: row.author_id === userId,
    canDelete: row.author_id === userId || access.owner,
  }));
  return { comments };
}
export async function writeComment(
  db: D1Database,
  userId: string,
  groupId: string | null,
  input: Record<string, unknown>,
  works: Work[],
) {
  const access = await scope(db, userId, groupId);
  if (typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id))
    fail(400, '코멘트 식별자가 올바르지 않습니다.');
  const id = input.id as string,
    action = input.action;
  // This SQL guard also rejects a write if membership is removed after the initial check.
  const guard = groupId
    ? "EXISTS(SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND status='active')"
    : '1=1';
  const guardArgs = groupId ? [groupId, userId] : [];
  if (action === 'create') {
    const content = commentContent(input) || fail(400, '코멘트를 1~140자로 입력해 주세요.');
    const existing = await db
      .prepare('SELECT * FROM timeline_comments WHERE id=?')
      .bind(id)
      .first<Row>();
    const isSame = (row: Row) =>
      row.author_id === userId &&
      row.scope_key === access.key &&
      row.unit_id === input.unitId &&
      row.seconds === input.seconds &&
      row.body === content.body &&
      row.mood === content.mood &&
      row.spoiler === +content.spoiler;
    if (existing) {
      if (isSame(existing)) return { id, version: existing.version };
      return fail(409, '이미 등록된 코멘트입니다. 목록에서 최신 내용을 확인해 주세요.');
    }
    let units,
      courseVersion: number | null = null;
    if (groupId) {
      const row = await db
        .prepare('SELECT course,course_version FROM watch_groups WHERE id=?')
        .bind(groupId)
        .first<{ course: string; course_version: number }>();
      if (!row) fail(404, '모임을 찾을 수 없습니다.');
      if (input.courseVersion !== row!.course_version)
        fail(409, '모임 코스가 변경됐습니다. 새로고침 후 다시 남겨 주세요.');
      units = (JSON.parse(row!.course) as GroupCourse).units;
      courseVersion = row!.course_version;
    } else {
      const row = await db
        .prepare('SELECT state FROM watch_profiles WHERE user_id=?')
        .bind(userId)
        .first<{ state: string }>();
      const profile = row
        ? sanitizeProfile(JSON.parse(row.state), works) || defaultProfile()
        : defaultProfile();
      units = makeUnits(works, profile.runtimeOverrides).units;
    }
    const unit = units.find((unit) => unit.id === input.unitId);
    if (
      !unit ||
      !Number.isInteger(input.seconds) ||
      Number(input.seconds) < 0 ||
      Number(input.seconds) > unit.duration
    )
      fail(400, '이 작품·회차의 러닝타임 안에서 분:초를 입력해 주세요.');
    const createdAt = new Date().toISOString();
    const courseGuard = groupId
      ? ' AND EXISTS(SELECT 1 FROM watch_groups WHERE id=? AND course_version=?)'
      : '';
    const inserted = await db
      .prepare(
        `INSERT INTO timeline_comments(id,scope_key,group_id,author_id,work_id,unit_id,seconds,body,mood,spoiler,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}${courseGuard} AND (SELECT COUNT(*) FROM timeline_comments WHERE scope_key=?)<2000 ON CONFLICT(id) DO NOTHING RETURNING id,version`,
      )
      .bind(
        id,
        access.key,
        groupId,
        userId,
        unit!.workId,
        unit!.id,
        input.seconds,
        content.body,
        content.mood,
        +content.spoiler,
        createdAt,
        createdAt,
        ...guardArgs,
        ...(groupId ? [groupId, courseVersion] : []),
        access.key,
      )
      .first<{ id: string; version: number }>();
    if (!inserted) {
      const concurrent = await db
        .prepare('SELECT * FROM timeline_comments WHERE id=?')
        .bind(id)
        .first<Row>();
      if (concurrent && isSame(concurrent)) return { id, version: concurrent.version };
      fail(
        409,
        '모임 권한·코스가 변경됐거나 코멘트 한도(2,000개)에 도달했습니다. 새로고침해 주세요.',
      );
    }
    return inserted;
  }
  if (action !== 'update' && action !== 'delete') fail(400, '지원하지 않는 요청입니다.');
  const row = await db
    .prepare('SELECT * FROM timeline_comments WHERE id=? AND scope_key=?')
    .bind(id, access.key)
    .first<Row>();
  if (!row) fail(404, '코멘트가 삭제되었거나 접근할 수 없습니다.');
  if (row!.author_id !== userId && !(action === 'delete' && access.owner))
    fail(403, '본인이 남긴 코멘트만 수정할 수 있습니다.');
  if (input.version !== row!.version)
    fail(409, '코멘트가 변경됐습니다. 최신 내용을 확인해 주세요.');
  if (action === 'delete') {
    const deleted = await db
      .prepare(
        `DELETE FROM timeline_comments WHERE id=? AND scope_key=? AND version=? AND ${guard} RETURNING id`,
      )
      .bind(id, access.key, input.version, ...guardArgs)
      .first();
    if (!deleted) fail(409, '코멘트 또는 모임 권한이 변경됐습니다. 새로고침해 주세요.');
    return { id, deleted: true };
  }
  const content = commentContent(input) || fail(400, '코멘트를 1~140자로 입력해 주세요.');
  const updated = await db
    .prepare(
      `UPDATE timeline_comments SET body=?,mood=?,spoiler=?,version=version+1,updated_at=? WHERE id=? AND scope_key=? AND author_id=? AND version=? AND ${guard} RETURNING id,version`,
    )
    .bind(
      content.body,
      content.mood,
      +content.spoiler,
      new Date().toISOString(),
      id,
      access.key,
      userId,
      input.version,
      ...guardArgs,
    )
    .first<{ id: string; version: number }>();
  if (!updated) fail(409, '코멘트 또는 모임 권한이 변경됐습니다. 최신 내용을 확인해 주세요.');
  return updated;
}
