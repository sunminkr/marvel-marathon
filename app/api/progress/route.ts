import { env } from 'cloudflare:workers';
import { getUser } from '../../auth';
import { defaultProfile, sanitizeProfile } from '../../../lib/timeline';
import { catalog } from '../../../lib/catalog';
import {
  readGroupProgress,
  writeGroupProgress,
  readAccount,
  SocialError,
} from '../../../lib/social-service';
const response = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export async function GET(request: Request) {
  const user = await getUser();
  if (!user) return response({ error: '로그인이 필요합니다.' }, 401);
  if (!env.DB) return response({ error: '진도 저장소에 연결할 수 없습니다.' }, 503);
  const groupId = new URL(request.url).searchParams.get('group');
  if (groupId) {
    try {
      return response(await readGroupProgress(env.DB, user.userId, groupId, catalog.works));
    } catch (error) {
      if (error instanceof SocialError) return response({ error: error.message }, error.status);
      throw error;
    }
  }
  const row = await env.DB.prepare(
    'SELECT state, version, updated_at FROM watch_profiles WHERE user_id = ?',
  )
    .bind(user.userId)
    .first<{ state: string; version: number; updated_at: string }>();
  const settings = row ? null : await readAccount(env.DB, user.userId);
  return response({
    state: row ? JSON.parse(row.state) : { ...defaultProfile(), ...settings?.defaults },
    version: row?.version ?? 0,
    updatedAt: row?.updated_at ?? null,
  });
}
async function write(request: Request) {
  const user = await getUser();
  if (!user) return response({ error: '로그인이 필요합니다.' }, 401);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return response({ error: '허용되지 않은 요청입니다.' }, 403);
  if (!env.DB) return response({ error: '저장소에 연결할 수 없습니다.' }, 503);
  const text = await request.text();
  if (text.length > 200000) return response({ error: '기록 크기가 너무 큽니다.' }, 413);
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return response({ error: '잘못된 입력입니다.' }, 400);
  }
  if (!input || typeof input !== 'object') return response({ error: '잘못된 입력입니다.' }, 400);
  const groupId = new URL(request.url).searchParams.get('group');
  if (groupId) {
    try {
      return response(await writeGroupProgress(env.DB, user.userId, groupId, input, catalog.works));
    } catch (error) {
      if (error instanceof SocialError) return response({ error: error.message }, error.status);
      throw error;
    }
  }
  if (!Number.isInteger(input.version) || input.version < 0)
    return response({ error: '기록 버전이 올바르지 않습니다.' }, 400);
  const state = sanitizeProfile(input.state, catalog.works);
  if (!state) return response({ error: '진도 형식이 올바르지 않습니다.' }, 400);
  const updatedAt = new Date().toISOString();
  const result = await env.DB.prepare(
    `INSERT INTO watch_profiles(user_id,state,version,updated_at) VALUES(?,?,1,?) ON CONFLICT(user_id) DO UPDATE SET state=excluded.state,version=watch_profiles.version+1,updated_at=excluded.updated_at WHERE watch_profiles.version=? RETURNING version`,
  )
    .bind(user.userId, JSON.stringify(state), updatedAt, input.version)
    .first<{ version: number }>();
  if (!result) return response({ error: '다른 기기에서 진도가 변경되었습니다.' }, 409);
  return response({ version: result.version, updatedAt });
}
export const PUT = write;
export const POST = write;
