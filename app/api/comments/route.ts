import { env } from 'cloudflare:workers';
import { getUser } from '../../auth';
import { catalog } from '../../../lib/catalog';
import { readComments, writeComment } from '../../../lib/comment-service';
import { SocialError } from '../../../lib/social-service';
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(request: Request, write = false) {
  try {
    const user = await getUser();
    if (!user) return json({ error: '로그인이 필요합니다.' }, 401);
    if (!env.DB) return json({ error: '코멘트 저장소에 연결할 수 없습니다.' }, 503);
    const groupId = new URL(request.url).searchParams.get('group') || null;
    if (!write) return json(await readComments(env.DB, user.userId, groupId));
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin)
      return json({ error: '허용되지 않은 요청입니다.' }, 403);
    const text = await request.text();
    if (text.length > 8000) return json({ error: '코멘트 요청이 너무 큽니다.' }, 413);
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      return json({ error: '잘못된 요청입니다.' }, 400);
    }
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return json({ error: '잘못된 요청입니다.' }, 400);
    return json(await writeComment(env.DB, user.userId, groupId, input, catalog.works));
  } catch (error) {
    if (error instanceof SocialError) return json({ error: error.message }, error.status);
    console.error('Comment request failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: '코멘트를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
  }
}
export const GET = (request: Request) => handle(request);
export const POST = (request: Request) => handle(request, true);
