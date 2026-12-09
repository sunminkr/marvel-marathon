import { getUser, signOutPath, devUsers, devSignInPath } from './auth';
import SocialShell from './social-shell';
import { catalog } from '../lib/catalog';
export const dynamic = 'force-dynamic';
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const groupId = typeof params.group === 'string' ? params.group : '',
    inviteToken = typeof params.invite === 'string' ? params.invite : '';
  const user = await getUser();
  if (!user) {
    const query = new URLSearchParams();
    if (groupId) query.set('group', groupId);
    if (inviteToken) query.set('invite', inviteToken);
    const returnTo = '/' + (query.size ? '?' + query : '');
    return (
      <main className="social-loading">
        <h1>로그인이 필요합니다</h1>
        {import.meta.env.DEV ? (
          <>
            <p>개발 서버에서는 테스트 계정으로 로그인합니다.</p>
            {devUsers.map((name) => (
              <a className="button" key={name} href={devSignInPath(name, returnTo)}>
                {name}(으)로 로그인
              </a>
            ))}
          </>
        ) : (
          <p>
            로그인 정보를 확인하지 못했습니다. 사이트 주소로 다시 접속해 이메일 인증을 진행해
            주세요.
          </p>
        )}
      </main>
    );
  }
  return (
    <SocialShell
      groupId={groupId}
      inviteToken={inviteToken}
      signOutUrl={signOutPath()}
      works={catalog.works}
      asOf={catalog.asOf}
      sources={catalog.sources}
      user={{ id: user.userId, name: user.email }}
    />
  );
}
