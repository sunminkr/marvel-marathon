import {
  defaultAccount,
  sanitizeAccount,
  createCourse,
  scopeProfile,
  type Account,
  type GroupCourse,
  type Room,
  type Friend,
} from './social';
import { defaultProfile, sanitizeProfile, type Work } from './timeline';
export class SocialError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type GroupRow = {
  id: string;
  owner_id: string;
  name: string;
  course: string;
  course_version: number;
};
type MemberRow = {
  group_id: string;
  user_id: string;
  role: string;
  status: string;
  state: string;
  version: number;
  playing: number;
  updated_at: string;
};
type SettingRow = {
  nickname: string;
  avatar: Account['avatar'];
  color: string;
  share_progress: number;
  share_status: number;
  defaults: string;
};
const fail = (code: number, message: string): never => {
  throw new SocialError(code, message);
};
const now = () => new Date().toISOString();
const label = (value: unknown, max: number) => {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s || [...s].length > max || /[\u0000-\u001f\u007f]/.test(s))
    fail(400, '이름을 확인해 주세요.');
  return s;
};
const hash = async (token: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
export async function readAccount(db: D1Database, userId: string): Promise<Account> {
  const row = await db
    .prepare(
      'SELECT nickname,avatar,color,share_progress,share_status,defaults FROM account_settings WHERE user_id=?',
    )
    .bind(userId)
    .first<SettingRow>();
  if (!row) return defaultAccount();
  return {
    nickname: row.nickname,
    avatar: row.avatar,
    color: row.color,
    shareProgress: !!row.share_progress,
    shareStatus: !!row.share_status,
    defaults: JSON.parse(row.defaults),
  };
}
async function group(db: D1Database, id: string) {
  return (
    (await db.prepare('SELECT * FROM watch_groups WHERE id=?').bind(id).first<GroupRow>()) ||
    fail(404, '모임을 찾을 수 없습니다.')
  );
}
export async function membership(db: D1Database, groupId: string, userId: string, owner = false) {
  const row = await db
    .prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=? AND status=?')
    .bind(groupId, userId, 'active')
    .first<MemberRow>();
  if (!row || (owner && row.role !== 'owner'))
    fail(403, owner ? '모임장만 변경할 수 있습니다.' : '이 모임에 참여할 권한이 없습니다.');
  return row!;
}
async function invitation(db: D1Database, token: unknown) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
    return fail(404, '유효하지 않은 초대 링크입니다.');
  const row = await db
    .prepare(
      'SELECT i.*,g.name,g.owner_id,g.course,g.course_version FROM group_invites i JOIN watch_groups g ON g.id=i.group_id WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?',
    )
    .bind(await hash(token), now())
    .first<{
      token_hash: string;
      group_id: string;
      name: string;
      expires_at: string;
      owner_id: string;
      course: string;
      course_version: number;
    }>();
  return row || fail(410, '초대가 만료되었거나 취소되었습니다. 새 링크를 받아 주세요.');
}
export async function socialRead(
  db: D1Database,
  userId: string,
  email: string,
  params: URLSearchParams,
  works: Work[],
) {
  if (params.has('invite')) {
    const i = await invitation(db, params.get('invite'));
    const m = await db
      .prepare('SELECT status FROM group_members WHERE group_id=? AND user_id=?')
      .bind(i.group_id, userId)
      .first<{ status: string }>();
    return {
      id: i.group_id,
      name: i.name,
      expiresAt: i.expires_at,
      workCount: JSON.parse(i.course).workIds.length,
      status: m?.status || 'new',
    };
  }
  const account = await readAccount(db, userId);
  if (params.has('export')) {
    const personal = await db
      .prepare('SELECT state FROM watch_profiles WHERE user_id=?')
      .bind(userId)
      .first<{ state: string }>();
    const shared = await db
      .prepare(
        'SELECT g.id,g.name,m.state FROM group_members m JOIN watch_groups g ON g.id=m.group_id WHERE m.user_id=?',
      )
      .bind(userId)
      .all<{ id: string; name: string; state: string }>();
    const comments = await db
      .prepare(
        'SELECT id,group_id,work_id,unit_id,seconds,body,mood,spoiler,created_at,updated_at FROM timeline_comments WHERE author_id=? ORDER BY created_at,id',
      )
      .bind(userId)
      .all();
    return {
      exportedAt: now(),
      account,
      personal: personal ? JSON.parse(personal.state) : null,
      groups: shared.results.map((r) => ({ ...r, state: JSON.parse(r.state) })),
      comments: comments.results,
    };
  }
  const id = params.get('group');
  if (id) {
    const mine = await membership(db, id, userId),
      g = await group(db, id),
      course = JSON.parse(g.course) as GroupCourse;
    const rows = await db
      .prepare(
        'SELECT m.*,a.nickname,a.avatar,a.color,a.share_progress,a.share_status FROM group_members m LEFT JOIN account_settings a ON a.user_id=m.user_id WHERE m.group_id=? ORDER BY m.role DESC,m.user_id',
      )
      .bind(id)
      .all<MemberRow & Partial<SettingRow>>();
    const members: Friend[] = [],
      pending: Room['pending'] = [];
    for (const row of rows.results) {
      const identity = {
        userId: row.user_id,
        nickname: row.nickname || '새 관람객',
        avatar: row.avatar || ('star' as const),
        color: row.color || '#8eafff',
      };
      if (row.status === 'pending') {
        if (mine.role === 'owner') pending.push(identity);
        continue;
      }
      const shared = row.share_progress !== 0,
        state = scopeProfile(JSON.parse(row.state), course, works),
        statusShared = shared && row.share_status !== 0;
      members.push({
        ...identity,
        role: row.role,
        shared,
        current: shared ? state.current : null,
        rate: statusShared ? state.rate : 1,
        playing: statusShared ? !!row.playing : null,
        updatedAt: statusShared ? row.updated_at : null,
      });
    }
    return {
      id: g.id,
      name: g.name,
      role: mine.role,
      status: 'active',
      courseVersion: g.course_version,
      course,
      members,
      pending,
    };
  }
  const groups = await db
    .prepare(
      'SELECT g.id,g.name,g.course_version AS courseVersion,m.role,m.status FROM group_members m JOIN watch_groups g ON g.id=m.group_id WHERE m.user_id=? ORDER BY g.created_at DESC',
    )
    .bind(userId)
    .all();
  return { account: { ...account, email }, groups: groups.results };
}
export async function socialWrite(
  db: D1Database,
  userId: string,
  input: Record<string, unknown>,
  works: Work[],
) {
  const action = input.action;
  if (action === 'account') {
    const a =
      sanitizeAccount(input.account, works) || fail(400, '닉네임과 기본 설정을 확인해 주세요.');
    await db
      .prepare(
        'INSERT INTO account_settings(user_id,nickname,avatar,color,share_progress,share_status,defaults,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET nickname=excluded.nickname,avatar=excluded.avatar,color=excluded.color,share_progress=excluded.share_progress,share_status=excluded.share_status,defaults=excluded.defaults,updated_at=excluded.updated_at',
      )
      .bind(
        userId,
        a.nickname,
        a.avatar,
        a.color,
        +a.shareProgress,
        +a.shareStatus,
        JSON.stringify(a.defaults),
        now(),
      )
      .run();
    return { account: a };
  }
  if (action === 'create') {
    const name = label(input.name, 40),
      profile = sanitizeProfile(input.state, works) || fail(400, '코스 정보를 확인해 주세요.'),
      course = createCourse(profile, works);
    if (!course.units.length) fail(400, '공개 작품을 한 개 이상 선택해 주세요.');
    const count = await db
      .prepare('SELECT COUNT(*) AS n FROM watch_groups WHERE owner_id=?')
      .bind(userId)
      .first<{ n: number }>();
    if ((count?.n || 0) >= 20) fail(400, '모임은 최대 20개까지 만들 수 있습니다.');
    const id = crypto.randomUUID(),
      createdAt = now(),
      initial = scopeProfile(
        input.copyProgress === true ? profile : defaultProfile(),
        course,
        works,
      );
    await db.batch([
      db
        .prepare('INSERT INTO watch_groups(id,owner_id,name,course,created_at) VALUES(?,?,?,?,?)')
        .bind(id, userId, name, JSON.stringify(course), createdAt),
      db
        .prepare(
          'INSERT INTO group_members(group_id,user_id,role,status,state,updated_at) VALUES(?,?,?,?,?,?)',
        )
        .bind(id, userId, 'owner', 'active', JSON.stringify(initial), createdAt),
    ]);
    return { id };
  }
  if (action === 'join') {
    const invite = await invitation(db, input.token),
      course = JSON.parse(invite.course) as GroupCourse;
    const count = await db
      .prepare('SELECT COUNT(*) AS n FROM group_members WHERE group_id=?')
      .bind(invite.group_id)
      .first<{ n: number }>();
    if ((count?.n || 0) >= 50)
      fail(400, '모임은 대기자를 포함해 최대 50명까지 참여할 수 있습니다.');
    const personal =
      input.copyProgress === true
        ? await db
            .prepare('SELECT state FROM watch_profiles WHERE user_id=?')
            .bind(userId)
            .first<{ state: string }>()
        : null;
    const state = scopeProfile(
      personal ? JSON.parse(personal.state) : defaultProfile(),
      course,
      works,
    );
    await db
      .prepare(
        'INSERT INTO group_members(group_id,user_id,role,status,state,updated_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM group_invites WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?) ON CONFLICT(group_id,user_id) DO NOTHING',
      )
      .bind(
        invite.group_id,
        userId,
        'member',
        'pending',
        JSON.stringify(state),
        now(),
        invite.token_hash,
        now(),
      )
      .run();
    return { id: invite.group_id, status: 'pending' };
  }
  const id = typeof input.groupId === 'string' ? input.groupId : fail(400, '모임을 선택해 주세요.');
  if (action === 'leave') {
    const mine = await db
      .prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?')
      .bind(id, userId)
      .first<{ role: string }>();
    if (mine?.role === 'owner') fail(400, '모임장은 모임 삭제를 이용해 주세요.');
    await db
      .prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?')
      .bind(id, userId)
      .run();
    return { ok: true };
  }
  await membership(db, id, userId, true);
  if (action === 'invite') {
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''),
      createdAt = now(),
      expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    await db.batch([
      db
        .prepare('UPDATE group_invites SET revoked_at=? WHERE group_id=? AND revoked_at IS NULL')
        .bind(createdAt, id),
      db
        .prepare(
          'INSERT INTO group_invites(token_hash,group_id,expires_at,created_at) VALUES(?,?,?,?)',
        )
        .bind(await hash(token), id, expiresAt, createdAt),
    ]);
    return { token, expiresAt };
  }
  if (action === 'revokeInvite') {
    await db
      .prepare('UPDATE group_invites SET revoked_at=? WHERE group_id=? AND revoked_at IS NULL')
      .bind(now(), id)
      .run();
    return { ok: true };
  }
  if (action === 'approve' || action === 'remove') {
    const target =
      typeof input.userId === 'string' ? input.userId : fail(400, '참여자를 선택해 주세요.');
    if (target === userId) fail(400, '본인에게는 사용할 수 없습니다.');
    if (action === 'approve')
      await db
        .prepare(
          "UPDATE group_members SET status='active' WHERE group_id=? AND user_id=? AND role='member' AND status='pending'",
        )
        .bind(id, target)
        .run();
    else
      await db
        .prepare("DELETE FROM group_members WHERE group_id=? AND user_id=? AND role='member'")
        .bind(id, target)
        .run();
    return { ok: true };
  }
  if (action === 'rename') {
    await db
      .prepare('UPDATE watch_groups SET name=? WHERE id=?')
      .bind(label(input.name, 40), id)
      .run();
    return { ok: true };
  }
  if (action === 'course') {
    const profile = sanitizeProfile(input.state, works) || fail(400, '코스를 확인해 주세요.'),
      course = createCourse(profile, works);
    if (!course.units.length) fail(400, '공개 작품을 선택해 주세요.');
    await db.batch([
      db
        .prepare('UPDATE watch_groups SET course=?,course_version=course_version+1 WHERE id=?')
        .bind(JSON.stringify(course), id),
      db.prepare('UPDATE group_members SET playing=0 WHERE group_id=?').bind(id),
    ]);
    return { ok: true };
  }
  if (action === 'delete') {
    await db.batch([
      db.prepare('DELETE FROM timeline_comments WHERE group_id=?').bind(id),
      db.prepare('DELETE FROM group_invites WHERE group_id=?').bind(id),
      db.prepare('DELETE FROM group_members WHERE group_id=?').bind(id),
      db.prepare('DELETE FROM watch_groups WHERE id=? AND owner_id=?').bind(id, userId),
    ]);
    return { ok: true };
  }
  return fail(400, '지원하지 않는 요청입니다.');
}
export async function readGroupProgress(db: D1Database, userId: string, id: string, works: Work[]) {
  const m = await membership(db, id, userId),
    g = await group(db, id);
  return {
    state: scopeProfile(JSON.parse(m.state), JSON.parse(g.course), works),
    version: m.version,
    updatedAt: m.updated_at,
    courseVersion: g.course_version,
  };
}
export async function writeGroupProgress(
  db: D1Database,
  userId: string,
  id: string,
  input: Record<string, unknown>,
  works: Work[],
) {
  await membership(db, id, userId);
  const g = await group(db, id);
  if (input.courseVersion !== g.course_version)
    fail(409, '모임 코스가 변경됐습니다. 화면을 새로 열어 주세요.');
  if (!Number.isInteger(input.version) || Number(input.version) < 0)
    fail(400, '기록 버전을 확인해 주세요.');
  const raw = sanitizeProfile(input.state, works) || fail(400, '진도 형식이 올바르지 않습니다.'),
    state = scopeProfile(raw, JSON.parse(g.course), works),
    updatedAt = now();
  const result = await db
    .prepare(
      "UPDATE group_members SET state=?,version=version+1,playing=?,updated_at=? WHERE group_id=? AND user_id=? AND status='active' AND version=? AND EXISTS(SELECT 1 FROM watch_groups WHERE id=? AND course_version=?) RETURNING version",
    )
    .bind(
      JSON.stringify(state),
      input.playing === true ? 1 : 0,
      updatedAt,
      id,
      userId,
      input.version,
      id,
      input.courseVersion,
    )
    .first<{ version: number }>();
  if (!result)
    fail(409, '다른 기기 또는 모임 코스에서 기록이 변경됐습니다. 최신 기록을 불러와 주세요.');
  return { ...result, updatedAt };
}
