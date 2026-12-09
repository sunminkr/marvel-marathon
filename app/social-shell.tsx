'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Copy, Users, Settings, Link2 } from 'lucide-react';
import WatchPage from './watch-page';
import { SocialContext } from '../lib/social-context';
import {
  defaultAccount,
  avatars,
  colors,
  type Account,
  type Room,
  type GroupSummary,
} from '../lib/social';
import { defaultProfile, type Profile, type Work, type Filters } from '../lib/timeline';
const mediaLabels = {
  movie: '영화',
  series: '시리즈',
  special: '스페셜',
  animation: '애니메이션',
  connections: '연결작품',
  upcoming: '예정작',
};
export function FilterChoices({
  value,
  onChange,
}: {
  value: Filters;
  onChange: (f: Filters) => void;
}) {
  return (
    <div className="settings-filters">
      <label className="field">
        작품 순서
        <select
          value={value.order}
          onChange={(e) => onChange({ ...value, order: e.target.value as Filters['order'] })}
        >
          <option value="release">개봉·공개순</option>
          <option value="story">세계관 시간순</option>
        </select>
      </label>
      <div className="settings-checks">
        {Object.entries(mediaLabels).map(([key, title]) => (
          <label className="check-label" key={key}>
            <input
              type="checkbox"
              checked={value[key as keyof typeof mediaLabels]}
              onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
            />
            {title}
          </label>
        ))}
      </div>
    </div>
  );
}
export async function socialRequest<T = Record<string, unknown>>(input: Record<string, unknown>) {
  const response = await fetch('/api/social', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || '요청에 실패했습니다.');
  return data;
}
export default function SocialShell({
  groupId,
  inviteToken,
  signOutUrl,
  ...props
}: {
  groupId: string;
  inviteToken: string;
  signOutUrl: string;
  works: Work[];
  asOf: string;
  sources: { name: string; url: string; note: string }[];
  user: { id: string; name: string };
}) {
  const [account, setAccount] = useState<Account>(defaultAccount),
    [groups, setGroups] = useState<GroupSummary[]>([]),
    [room, setRoom] = useState<Room | null>(null),
    [boot, setBoot] = useState(false),
    [pageError, setPageError] = useState(''),
    [syncError, setSyncError] = useState('');
  const [panel, setPanel] = useState<'account' | 'share' | 'invite' | null>(
      inviteToken ? 'invite' : null,
    ),
    [draft, setDraft] = useState<Account>(defaultAccount),
    [courseDraft, setCourseDraft] = useState<Profile>(defaultProfile),
    [name, setName] = useState(''),
    [copyProgress, setCopyProgress] = useState(true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [inviteLink, setInviteLink] = useState(''),
    [expiresAt, setExpiresAt] = useState('');
  const [invite, setInvite] = useState<{
    id: string;
    name: string;
    expiresAt: string;
    workCount: number;
    status: string;
  } | null>(null);
  const [inviteError, setInviteError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null),
    resetRef = useRef<() => void>(() => {}),
    resetConfirm = useRef<HTMLInputElement>(null);
  const readRoom = useCallback(async () => {
    if (!groupId) return;
    const response = await fetch('/api/social?group=' + encodeURIComponent(groupId), {
      cache: 'no-store',
    });
    const data = (await response.json()) as Room & { error: string };
    if (!response.ok) {
      if (response.status === 403 || response.status === 404) {
        setRoom(null);
        setPageError(data.error);
      }
      throw new Error(data.error);
    }
    setRoom(data);
    setSyncError('');
  }, [groupId]);
  const refresh = useCallback(async () => {
    const response = await fetch('/api/social', { cache: 'no-store' });
    const data = (await response.json()) as {
      account: Account;
      groups: GroupSummary[];
      error: string;
    };
    if (!response.ok) throw new Error(data.error);
    setAccount(data.account);
    setGroups(data.groups);
    await readRoom();
    setBoot(true);
  }, [readRoom]);
  useEffect(() => {
    void refresh().catch((e) => {
      setPageError(e.message);
      setBoot(true);
    });
  }, [refresh]);
  useEffect(() => {
    if (!groupId || pageError) return;
    let running = false;
    const timer = setInterval(() => {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      void readRoom()
        .catch((e) => setSyncError(e.message))
        .finally(() => {
          running = false;
        });
    }, 5000);
    return () => clearInterval(timer);
  }, [groupId, readRoom, pageError]);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
    else dialog.current?.close();
  }, [panel]);
  const readInvite = useCallback(async () => {
    if (!inviteToken) return;
    const r = await fetch('/api/social?invite=' + encodeURIComponent(inviteToken), {
      cache: 'no-store',
    });
    const data = (await r.json()) as {
      id: string;
      name: string;
      expiresAt: string;
      workCount: number;
      status: string;
      error: string;
    };
    if (!r.ok) {
      if (r.status === 404 || r.status === 410) setInvite(null);
      throw Object.assign(new Error(data.error || '초대 정보를 확인하지 못했습니다.'), {
        status: r.status,
      });
    }
    setInvite(data);
  }, [inviteToken]);
  useEffect(() => {
    if (!inviteToken || panel !== 'invite') return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const read = () =>
      readInvite().then(
        () => setInviteError(''),
        (e: Error & { status?: number }) => {
          setInviteError(e.message);
          // An invalid, expired or cancelled link will not recover; stop polling it.
          if (e.status === 404 || e.status === 410) clearInterval(timer);
        },
      );
    void read();
    timer = setInterval(() => void read(), 5000);
    return () => clearInterval(timer);
  }, [inviteToken, readInvite, panel]);
  const action = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '요청을 처리하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };
  const openAccount = (profile: Profile, reset: () => void) => {
    if (resetConfirm.current) resetConfirm.current.value = '';
    setDraft(structuredClone(account));
    setCourseDraft(profile);
    resetRef.current = reset;
    setNotice('');
    setPanel('account');
  };
  const openShare = (profile: Profile) => {
    setCourseDraft(structuredClone(profile));
    setName(room?.name || '우리의 마블 몰아보기');
    setNotice('');
    setPanel('share');
  };
  const owner = room?.role === 'owner';
  const close = () => {
    if (!busy) setPanel(null);
  };
  return (
    <SocialContext.Provider value={{ account, groups, room, openAccount, openShare, refresh }}>
      {!boot ? (
        <div className="social-loading">몰아보기 기록을 불러오는 중…</div>
      ) : pageError ? (
        <main className="social-loading">
          <p role="alert">{pageError}</p>
          <a className="button" href="/">
            내 몰아보기로 돌아가기
          </a>
          <button
            className="button"
            onClick={() => {
              setPageError('');
              void refresh().catch((e) => setPageError(e.message));
            }}
          >
            다시 시도
          </button>
        </main>
      ) : (
        <>
          <WatchPage key={(room?.id || 'personal') + ':' + (room?.courseVersion || 0)} {...props} />
          {syncError && (
            <div className="sync-banner" role="status">
              친구 위치 갱신 대기 · {syncError}
            </div>
          )}
        </>
      )}
      <dialog
        ref={dialog}
        className="social-dialog"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="dialog-content">
          <button
            className="icon-button close-dialog"
            aria-label="닫기"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
          {panel === 'account' && (
            <>
              <div className="social-title">
                <Settings size={21} />
                <h2>계정 설정</h2>
              </div>
              <p className="field-hint">{account.email} · 이메일 인증 계정</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void action(async () => {
                    const result = await socialRequest<{ account: Account }>({
                      action: 'account',
                      account: draft,
                    });
                    setAccount({ ...result.account, email: account.email });
                    await refresh();
                    setNotice('계정 설정을 저장했어요.');
                  });
                }}
              >
                <label className="field">
                  닉네임
                  <input
                    required
                    maxLength={24}
                    value={draft.nickname}
                    onChange={(e) => setDraft({ ...draft, nickname: e.target.value })}
                  />
                </label>
                <fieldset className="profile-choices">
                  <legend>아바타</legend>
                  {Object.entries(avatars).map(([key, glyph]) => (
                    <label key={key}>
                      <input
                        type="radio"
                        name="avatar"
                        value={key}
                        checked={draft.avatar === key}
                        onChange={() => setDraft({ ...draft, avatar: key as Account['avatar'] })}
                      />
                      <span>{glyph}</span>
                      <span className="sr-only">{key}</span>
                    </label>
                  ))}
                </fieldset>
                <fieldset className="profile-choices">
                  <legend>슬라이드바 마커 색상</legend>
                  {colors.map((color, index) => (
                    <label key={color}>
                      <input
                        type="radio"
                        name="color"
                        checked={draft.color === color}
                        onChange={() => setDraft({ ...draft, color })}
                      />
                      <span className="color-sample" style={{ background: color }} />
                      <span className="sr-only">색상 {index + 1}</span>
                    </label>
                  ))}
                </fieldset>
                <div className="settings-section">
                  <h3>모임에 공유할 정보</h3>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={draft.shareProgress}
                      onChange={(e) => setDraft({ ...draft, shareProgress: e.target.checked })}
                    />
                    내 시청 위치 공유
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={draft.shareStatus}
                      disabled={!draft.shareProgress}
                      onChange={(e) => setDraft({ ...draft, shareStatus: e.target.checked })}
                    />
                    재생 상태와 최근 활동 공유
                  </label>
                  <p className="field-hint">
                    참여한 모임의 친구에게만 표시됩니다. 개인 몰아보기 기록과 이메일은 공유되지
                    않습니다.
                  </p>
                </div>
                <details className="settings-section">
                  <summary>새 몰아보기의 기본 설정</summary>
                  <label className="field">
                    기본 배속
                    <select
                      value={draft.defaults.rate}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          defaults: { ...draft.defaults, rate: Number(e.target.value) },
                        })
                      }
                    >
                      {[1, 1.25, 1.5, 2].map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}배속
                        </option>
                      ))}
                    </select>
                  </label>
                  <FilterChoices
                    value={draft.defaults.filters}
                    onChange={(filters) =>
                      setDraft({ ...draft, defaults: { ...draft.defaults, filters } })
                    }
                  />
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        defaults: { filters: courseDraft.filters, rate: courseDraft.rate },
                      })
                    }
                  >
                    현재 설정을 기본값으로 사용
                  </button>
                  <p className="field-hint">이미 저장된 코스에는 영향을 주지 않습니다.</p>
                </details>
                <div className="dialog-actions">
                  <button type="submit" className="button primary" disabled={busy}>
                    설정 저장
                  </button>
                </div>
              </form>
              <div className="settings-section">
                <h3>내 기록</h3>
                <a className="button" href="/api/social?export=1" download>
                  기록 내보내기
                </a>
                <details className="reset-section">
                  <summary>현재 {room ? '모임' : '개인'} 시청 진도 초기화</summary>
                  <p className="field-hint">
                    현재 코스의 내 진도만 지웁니다. 확인하려면 ‘초기화’를 입력하세요.
                  </p>
                  <input ref={resetConfirm} aria-label="초기화 확인" placeholder="초기화" />
                  <button
                    className="button danger"
                    disabled={busy}
                    onClick={() => {
                      if (resetConfirm.current?.value !== '초기화') {
                        setNotice('초기화를 입력해 주세요.');
                        return;
                      }
                      resetRef.current();
                      setPanel(null);
                    }}
                  >
                    내 진도 초기화
                  </button>
                </details>
              </div>
              <a className="text-button sign-out" href={signOutUrl} target="_top">
                로그아웃
              </a>
            </>
          )}
          {panel === 'share' && (
            <>
              <div className="social-title">
                <Users size={21} />
                <h2>{room ? '모임 공유와 관리' : '친구와 함께 보기'}</h2>
              </div>
              {!room ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void action(async () => {
                      const result = await socialRequest<{ id: string }>({
                        action: 'create',
                        name,
                        state: courseDraft,
                        copyProgress,
                      });
                      window.location.assign('/?group=' + result.id);
                    });
                  }}
                >
                  <p className="social-copy">
                    같은 전체 슬라이드바에서 친구들의 위치를 함께 확인해 보세요.
                  </p>
                  <label className="field">
                    모임 이름
                    <input
                      required
                      maxLength={40}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <FilterChoices
                    value={courseDraft.filters}
                    onChange={(filters) => setCourseDraft({ ...courseDraft, filters })}
                  />
                  <label className="check-label copy-option">
                    <input
                      type="checkbox"
                      checked={copyProgress}
                      onChange={(e) => setCopyProgress(e.target.checked)}
                    />
                    현재 개인 진도를 복사해서 시작
                  </label>
                  <p className="field-hint">
                    모임에서는 작품 순서와 러닝타임이 공통으로 적용됩니다. 이후 모임 진도는 개인
                    기록과 별도로 저장됩니다.
                  </p>
                  <div className="dialog-actions">
                    <button className="button primary" disabled={busy}>
                      모임 만들기
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <h3>{room.name}</h3>
                  <p className="field-hint">
                    {room.members.length}명 참여 · 5초마다 친구 위치 갱신
                  </p>
                  {owner && (
                    <>
                      <div className="settings-section">
                        <h3>친구 초대</h3>
                        <p className="social-copy">
                          링크를 받은 친구가 로그인해 참여를 요청하면 모임장이 승인합니다.
                        </p>
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              const result = await socialRequest<{
                                token: string;
                                expiresAt: string;
                              }>({ action: 'invite', groupId: room.id });
                              setInviteLink(window.location.origin + '/?invite=' + result.token);
                              setExpiresAt(result.expiresAt);
                            })
                          }
                        >
                          <Link2 size={17} />
                          {inviteLink ? '초대 링크 새로 만들기' : '초대 링크 만들기'}
                        </button>
                        {inviteLink && (
                          <div className="invite-copy">
                            <input aria-label="친구 초대 링크" readOnly value={inviteLink} />
                            <button
                              className="button"
                              onClick={() =>
                                void action(async () => {
                                  try {
                                    await navigator.clipboard.writeText(inviteLink);
                                    setNotice('초대 링크를 복사했어요.');
                                  } catch {
                                    setNotice('링크를 길게 누르거나 선택해서 복사해 주세요.');
                                  }
                                })
                              }
                            >
                              <Copy size={16} />
                              복사
                            </button>
                            <p className="field-hint">
                              {new Date(expiresAt).toLocaleDateString('ko-KR')}까지 유효 · 새로
                              만들면 이전 링크는 만료됩니다.
                            </p>
                          </div>
                        )}
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              await socialRequest({ action: 'revokeInvite', groupId: room.id });
                              setInviteLink('');
                              setNotice('기존 초대 링크를 취소했어요.');
                            })
                          }
                        >
                          초대 링크 취소
                        </button>
                        <p className="field-hint">
                          사이트 접속이 허용된 이메일로 로그인해야 초대를 열 수 있습니다. 처음
                          방문하는 친구의 이메일은 사이트 관리자가 접속 허용 목록에 추가해 주세요.
                        </p>
                      </div>
                      <div className="settings-section">
                        <h3>참여 요청 {room.pending.length}명</h3>
                        {room.pending.length === 0 ? (
                          <p className="field-hint">대기 중인 요청이 없습니다.</p>
                        ) : (
                          room.pending.map((friend) => (
                            <div className="member-row" key={friend.userId}>
                              <span style={{ color: friend.color }}>
                                {avatars[friend.avatar]} {friend.nickname}
                              </span>
                              <button
                                className="button"
                                disabled={busy}
                                onClick={() =>
                                  void action(async () => {
                                    await socialRequest({
                                      action: 'approve',
                                      groupId: room.id,
                                      userId: friend.userId,
                                    });
                                    await refresh();
                                  })
                                }
                              >
                                승인
                              </button>
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() =>
                                  void action(async () => {
                                    await socialRequest({
                                      action: 'remove',
                                      groupId: room.id,
                                      userId: friend.userId,
                                    });
                                    await refresh();
                                  })
                                }
                              >
                                거절
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  )}
                  <div className="settings-section">
                    <h3>참여자</h3>
                    {room.members.map((friend) => (
                      <div className="member-row" key={friend.userId}>
                        <span style={{ color: friend.color }}>
                          {avatars[friend.avatar]} {friend.nickname}
                          {friend.role === 'owner' ? ' · 모임장' : ''}
                        </span>
                        {owner && friend.userId !== props.user.id && (
                          <button
                            className="text-button"
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await socialRequest({
                                  action: 'remove',
                                  groupId: room.id,
                                  userId: friend.userId,
                                });
                                await refresh();
                              })
                            }
                          >
                            내보내기
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {owner ? (
                    <details className="settings-section">
                      <summary>모임 이름과 코스 변경</summary>
                      <label className="field">
                        모임 이름
                        <input
                          maxLength={40}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                      </label>
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await socialRequest({ action: 'rename', groupId: room.id, name });
                            await refresh();
                            setNotice('모임 이름을 변경했어요.');
                          })
                        }
                      >
                        이름 저장
                      </button>
                      <FilterChoices
                        value={courseDraft.filters}
                        onChange={(filters) => setCourseDraft({ ...courseDraft, filters })}
                      />
                      <p className="field-hint">
                        작품별 진도는 보존되며 모든 친구의 재생이 정지됩니다.
                      </p>
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await socialRequest({
                              action: 'course',
                              groupId: room.id,
                              state: courseDraft,
                            });
                            window.location.reload();
                          })
                        }
                      >
                        공통 코스 변경
                      </button>
                      <details className="reset-section">
                        <summary>모임 삭제</summary>
                        <p>모임과 모든 참여자의 이 모임 기록을 삭제합니다.</p>
                        <button
                          className="button danger"
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              await socialRequest({ action: 'delete', groupId: room.id });
                              window.location.assign('/');
                            })
                          }
                        >
                          모임과 기록 삭제
                        </button>
                      </details>
                    </details>
                  ) : (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          await socialRequest({ action: 'leave', groupId: room.id });
                          window.location.assign('/');
                        })
                      }
                    >
                      모임 나가기
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {panel === 'invite' && (
            <>
              <div className="social-title">
                <Users size={21} />
                <h2>몰아보기 초대</h2>
              </div>
              {invite ? (
                <>
                  <h3>{invite.name}</h3>
                  <p className="social-copy">
                    {invite.workCount}작품의 코스를 함께 볼 친구를 기다리고 있어요.
                  </p>
                  {invite.status === 'active' ? (
                    <a className="button primary" href={'/?group=' + invite.id}>
                      모임으로 들어가기
                    </a>
                  ) : invite.status === 'pending' ? (
                    <p className="pending-note">
                      참여 요청을 보냈어요. 모임장의 승인을 기다리고 있습니다.
                    </p>
                  ) : (
                    <>
                      <label className="check-label copy-option">
                        <input
                          type="checkbox"
                          checked={copyProgress}
                          onChange={(e) => setCopyProgress(e.target.checked)}
                        />
                        개인 진도를 복사해서 참여
                      </label>
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            await socialRequest({
                              action: 'join',
                              token: inviteToken,
                              copyProgress,
                            });
                            await readInvite();
                            await refresh();
                          })
                        }
                      >
                        참여 요청
                      </button>
                    </>
                  )}
                  <p className="field-hint">
                    닉네임과 공유 설정은 계정 설정에서 변경할 수 있습니다.
                  </p>
                </>
              ) : inviteError ? (
                <p className="social-copy" role="alert">
                  {inviteError}
                </p>
              ) : (
                <p className="social-copy">초대 정보를 확인하는 중…</p>
              )}
            </>
          )}
          {notice && (
            <p className="social-notice" role="status">
              {notice}
            </p>
          )}
        </div>
      </dialog>
    </SocialContext.Provider>
  );
}
