'use client';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { MessageCircle, Plus, X } from 'lucide-react';
import { useSocial } from '../lib/social-context';
import { avatars } from '../lib/social';
import {
  clusterComments,
  commentPosition,
  commentMoods,
  COMMENT_MAX_LENGTH,
  type TimelineComment,
  type CommentMood,
} from '../lib/comments';
import { parseTime, secondsText, type Unit, type Work } from '../lib/timeline';

type Anchor = { unitId: string; seconds: number };
type Draft = {
  id: string;
  version?: number;
  anchor: Anchor;
  body: string;
  mood: CommentMood;
  spoiler: boolean;
};
type Props = {
  units: Unit[];
  total: number;
  works: Work[];
  ready: boolean;
  capture: () => Promise<Anchor | null>;
  onMove: (anchor: Anchor) => void;
  children: ReactNode;
};
export default function TimelineComments({
  units,
  total,
  works,
  ready,
  capture,
  onMove,
  children,
}: Props) {
  const { room } = useSocial();
  const url = '/api/comments' + (room ? '?group=' + encodeURIComponent(room.id) : '');
  const [comments, setComments] = useState<TimelineComment[]>([]),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [selection, setSelection] = useState<string[]>([]),
    [showAll, setShowAll] = useState(false),
    [revealed, setRevealed] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null),
    [draftTime, setDraftTime] = useState(''),
    [formError, setFormError] = useState(''),
    [busy, setBusy] = useState(false),
    [confirmDelete, setConfirmDelete] = useState('');
  const [width, setWidth] = useState(600);
  const track = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    busyRef = useRef(false),
    requestRef = useRef(0),
    fetchingRef = useRef(false);
  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    fetchingRef.current = true;
    try {
      const response = await fetch(url, { cache: 'no-store' });
      const data = (await response.json()) as { comments: TimelineComment[]; error?: string };
      if (!response.ok) throw new Error(data.error || '코멘트를 불러오지 못했습니다.');
      if (request === requestRef.current) {
        setComments(data.comments);
        setLoaded(true);
        setError('');
      }
    } finally {
      if (request === requestRef.current) fetchingRef.current = false;
    }
  }, [url]);
  useEffect(() => {
    let disposed = false;
    const read = () =>
      void refresh().catch((e) => {
        if (!disposed) setError(e.message);
      });
    read();
    const timer = setInterval(() => {
      if (!busyRef.current && !fetchingRef.current && document.visibilityState !== 'hidden') read();
    }, 5000);
    return () => {
      disposed = true;
      clearInterval(timer);
      requestRef.current++;
    };
  }, [refresh]);
  useEffect(() => {
    if (!track.current) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (draft) dialog.current?.showModal();
    else dialog.current?.close();
  }, [draft?.id]);
  const workMap = useMemo(() => new Map(works.map((work) => [work.id, work])), [works]);
  const anchored = useMemo(
    () =>
      comments
        .map((comment) => ({ comment, at: commentPosition(comment, units, total) }))
        .sort(
          (a, b) =>
            (a.at?.position ?? Infinity) - (b.at?.position ?? Infinity) ||
            a.comment.createdAt.localeCompare(b.comment.createdAt),
        ),
    [comments, units, total],
  );
  const visible = anchored
    .filter((item): item is typeof item & { at: NonNullable<typeof item.at> } => item.at !== null)
    .map((item) => ({ ...item, percent: item.at.percent }));
  const clusters = clusterComments(visible, width);
  const chosen = showAll
    ? anchored.filter((item) => !selection.length || selection.includes(item.comment.id))
    : anchored.filter((item) => selection.includes(item.comment.id));
  const hiddenCount = comments.length - visible.length;
  const anchorLabel = (anchor: Anchor, workId?: string) => {
    const unit = units.find((unit) => unit.id === anchor.unitId),
      work = workId
        ? workMap.get(workId)
        : unit
          ? workMap.get(unit.workId)
          : works.find(
              (work) =>
                work.id === anchor.unitId || work.episodes.some((ep) => ep.id === anchor.unitId),
            );
    const episode = unit?.episode || work?.episodes.find((ep) => ep.id === anchor.unitId)?.number;
    return `${work?.title || '작품'}${episode ? ` · ${episode}화` : ''} · ${secondsText(anchor.seconds, 'minutes')}`;
  };
  const run = async (task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await task();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const openComposer = () =>
    void run(async () => {
      try {
        const anchor = await capture();
        if (!anchor) return;
        setFormError('');
        setNotice('');
        setDraftTime(secondsText(anchor.seconds, 'minutes'));
        setDraft({ id: crypto.randomUUID(), anchor, body: '', mood: 'note', spoiler: false });
      } catch (e) {
        setError(e instanceof Error ? e.message : '위치를 확인하지 못했습니다.');
      }
    });
  const mutate = async (input: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, courseVersion: room?.courseVersion }),
    });
    const data = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(data.error || '코멘트를 저장하지 못했습니다.');
  };
  const submit = () =>
    void run(async () => {
      if (!draft) return;
      setFormError('');
      const seconds = draft.version ? draft.anchor.seconds : parseTime(draftTime);
      const unit = units.find((unit) => unit.id === draft.anchor.unitId);
      if (seconds === null || (!draft.version && (!unit || seconds > unit.duration))) {
        setFormError('해당 작품·회차의 러닝타임 안에서 분:초를 입력해 주세요.');
        return;
      }
      if (!draft.body.trim() || [...draft.body.trim()].length > COMMENT_MAX_LENGTH) {
        setFormError('코멘트를 1~140자로 입력해 주세요.');
        return;
      }
      try {
        await mutate({
          action: draft.version ? 'update' : 'create',
          id: draft.id,
          version: draft.version,
          unitId: draft.anchor.unitId,
          seconds,
          body: draft.body,
          mood: draft.mood,
          spoiler: draft.spoiler,
        });
        setSelection([draft.id]);
        setShowAll(false);
        setRevealed((old) => [...old, draft.id]);
        setDraft(null);
        setNotice('이 구간에 코멘트를 저장했어요.');
        try {
          await refresh();
        } catch {
          setError('저장됐지만 목록 갱신을 기다리고 있습니다.');
        }
      } catch (e) {
        setFormError(e instanceof Error ? e.message : '코멘트를 저장하지 못했습니다.');
        void refresh().catch(() => {});
      }
    });
  const edit = (comment: TimelineComment) =>
    void run(async () => {
      try {
        await capture();
        setFormError('');
        setDraftTime(secondsText(comment.seconds, 'minutes'));
        setDraft({
          id: comment.id,
          version: comment.version,
          anchor: { unitId: comment.unitId, seconds: comment.seconds },
          body: comment.body,
          mood: comment.mood,
          spoiler: comment.spoiler,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : '진도 저장 후 다시 수정해 주세요.');
      }
    });
  const remove = (comment: TimelineComment) =>
    void run(async () => {
      try {
        await mutate({ action: 'delete', id: comment.id, version: comment.version });
        setConfirmDelete('');
        setComments((old) => old.filter((item) => item.id !== comment.id));
        setNotice('코멘트를 삭제했어요.');
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : '삭제하지 못했습니다.');
        void refresh().catch(() => {});
      }
    });
  const close = () => {
    if (!busyRef.current) setDraft(null);
  };
  return (
    <div className="comment-timeline">
      {children}
      <div className="comment-track" ref={track} aria-label="구간별 코멘트 말풍선">
        {clusters.map((cluster) => {
          const first = cluster.items[0].comment,
            locked = first.spoiler && !revealed.includes(first.id),
            anchorX = 9 + (Math.max(0, width - 18) * cluster.percent) / 100;
          return (
            <button
              type="button"
              key={first.id}
              className="comment-bubble"
              style={
                {
                  left: cluster.left,
                  width: cluster.width,
                  '--comment-color': first.color,
                  '--pin-x': `${anchorX - cluster.left}px`,
                } as CSSProperties
              }
              onClick={() => {
                setSelection(cluster.items.map((item) => item.comment.id));
                setShowAll(false);
                setConfirmDelete('');
              }}
              aria-label={`구간 코멘트 ${cluster.items.length}개, ${anchorLabel({ unitId: first.unitId, seconds: first.seconds }, first.workId)}, ${locked ? '스포일러' : first.body}`}
              aria-expanded={cluster.items.some((item) => selection.includes(item.comment.id))}
            >
              <span className="comment-stem" />
              <span className="comment-bubble-copy">{locked ? '스포일러 코멘트' : first.body}</span>
              <span className="comment-bubble-meta">
                {commentMoods[first.mood]}
                {cluster.items.length > 1 ? ` · +${cluster.items.length - 1}` : ''}
              </span>
            </button>
          );
        })}
        {!visible.length && (
          <p className="comment-track-empty">
            {loaded ? '이 장면에 떠오른 한마디를 남겨 보세요.' : '구간 코멘트 불러오는 중…'}
          </p>
        )}
      </div>
      <div className="comment-toolbar">
        <span>
          <MessageCircle size={17} />
          구간 코멘트 <strong>{visible.length}</strong>
        </span>
        <button
          className="text-button"
          disabled={!comments.length}
          onClick={() => {
            setSelection([]);
            setShowAll(!showAll);
          }}
        >
          전체 코멘트 {showAll ? '닫기' : '보기'}
        </button>
        <button
          className="button comment-add"
          disabled={!ready || !units.length || busy}
          onClick={openComposer}
        >
          <Plus size={16} />
          현재 구간에 남기기
        </button>
      </div>
      <p className="comment-scope">
        {room
          ? '이 모임에 공유 · 게시한 코멘트의 시점은 친구에게 표시됩니다.'
          : '개인 코멘트 · 나만 볼 수 있어요.'}
        {hiddenCount > 0 && ` 현재 코스 밖 ${hiddenCount}개는 전체 코멘트에서 확인할 수 있어요.`}
      </p>
      {error && (
        <p className="comment-error" role="alert">
          {error}{' '}
          <button
            className="text-button"
            onClick={() => void refresh().catch((e) => setError(e.message))}
          >
            다시 불러오기
          </button>
        </p>
      )}
      {notice && (
        <p className="comment-notice" role="status">
          {notice}
        </p>
      )}
      {(showAll || selection.length > 0) && (
        <section className="comment-panel" aria-label="구간 코멘트 상세">
          <div className="comment-panel-heading">
            <h3>
              {showAll ? '전체 코멘트' : '이 구간의 코멘트'} <span>{chosen.length}</span>
            </h3>
            <button
              className="icon-button"
              aria-label="코멘트 상세 닫기"
              onClick={() => {
                setSelection([]);
                setShowAll(false);
              }}
            >
              <X size={18} />
            </button>
          </div>
          {!chosen.length && (
            <p className="comment-scope">삭제되었거나 표시할 코멘트가 없습니다.</p>
          )}
          <div className="comment-cards">
            {chosen.map(({ comment, at }) => {
              const locked = comment.spoiler && !revealed.includes(comment.id);
              return (
                <article
                  className="comment-card"
                  key={comment.id}
                  style={{ '--comment-color': comment.color } as CSSProperties}
                >
                  <div className="comment-author">
                    <span>{avatars[comment.avatar]}</span>
                    <strong>{comment.nickname}</strong>
                    <span className="comment-mood">{commentMoods[comment.mood]}</span>
                    <span className="comment-date">
                      {new Date(comment.createdAt).toLocaleDateString('ko-KR')}
                      {comment.version > 1 ? ' · 수정됨' : ''}
                    </span>
                  </div>
                  <p className="comment-anchor">
                    {anchorLabel(
                      { unitId: comment.unitId, seconds: comment.seconds },
                      comment.workId,
                    )}
                  </p>
                  {locked ? (
                    <button
                      className="button spoiler-reveal"
                      onClick={() => setRevealed((old) => [...old, comment.id])}
                    >
                      스포일러 내용 보기
                    </button>
                  ) : (
                    <p className="comment-body">{comment.body}</p>
                  )}
                  <div className="comment-card-actions">
                    <button
                      className="text-button"
                      disabled={!at || !ready || busy}
                      onClick={() => onMove({ unitId: comment.unitId, seconds: comment.seconds })}
                    >
                      {at ? '이 시점으로 이동' : '현재 코스에 없는 시점'}
                    </button>
                    {comment.canEdit && (
                      <button className="text-button" disabled={busy} onClick={() => edit(comment)}>
                        수정
                      </button>
                    )}
                    {comment.canDelete && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => setConfirmDelete(comment.id)}
                      >
                        삭제
                      </button>
                    )}
                  </div>
                  {confirmDelete === comment.id && (
                    <div className="comment-delete-confirm">
                      <span>이 코멘트를 삭제할까요?</span>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => remove(comment)}
                      >
                        삭제 확인
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => setConfirmDelete('')}
                      >
                        취소
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
      <dialog
        className="comment-dialog"
        ref={dialog}
        onCancel={(e) => {
          if (busyRef.current) e.preventDefault();
          else close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="dialog-content">
          {draft && (
            <>
              <button
                className="icon-button close-dialog"
                aria-label="코멘트 작성 닫기"
                disabled={busy}
                onClick={close}
              >
                <X />
              </button>
              <h2>{draft.version ? '구간 코멘트 수정' : '이 구간, 어땠나요?'}</h2>
              <p className="comment-draft-anchor">
                {anchorLabel({
                  ...draft.anchor,
                  seconds: draft.version
                    ? draft.anchor.seconds
                    : (parseTime(draftTime) ?? draft.anchor.seconds),
                })}
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                {!draft.version && (
                  <label className="field">
                    코멘트를 남길 시점
                    <input
                      aria-label="코멘트 시점"
                      value={draftTime}
                      onChange={(e) => setDraftTime(e.target.value)}
                      placeholder="42:18"
                      inputMode="text"
                    />
                    <span className="field-hint">
                      원본 영상의 분:초 · 작성 중에는 진도가 정지됩니다.
                    </span>
                  </label>
                )}
                <fieldset className="comment-mood-options">
                  <legend>이 구간의 느낌</legend>
                  {Object.entries(commentMoods).map(([key, label]) => (
                    <label key={key}>
                      <input
                        type="radio"
                        name="comment-mood"
                        checked={draft.mood === key}
                        onChange={() => setDraft({ ...draft, mood: key as CommentMood })}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </fieldset>
                <label className="field">
                  구간 코멘트
                  <textarea
                    autoFocus
                    rows={3}
                    value={draft.body}
                    placeholder="이 장면의 액션은 다시 보고 싶다!"
                    onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  />
                  <span className="comment-counter">
                    {[...draft.body].length} / {COMMENT_MAX_LENGTH}
                  </span>
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={draft.spoiler}
                    onChange={(e) => setDraft({ ...draft, spoiler: e.target.checked })}
                  />
                  스포일러가 있어요 · 눌러야 내용 표시
                </label>
                <p className="comment-scope">
                  {room
                    ? `${room.name}의 친구들과 이 시점의 감상을 공유합니다.`
                    : '개인 몰아보기에 나만의 감상으로 저장합니다.'}
                </p>
                {formError && (
                  <p className="form-error" role="alert">
                    {formError}
                  </p>
                )}
                <div className="dialog-actions">
                  <button type="button" className="button" disabled={busy} onClick={close}>
                    취소
                  </button>
                  <button
                    type="submit"
                    className="button primary"
                    disabled={
                      busy ||
                      !draft.body.trim() ||
                      [...draft.body.trim()].length > COMMENT_MAX_LENGTH
                    }
                  >
                    {busy ? '저장 중…' : '코멘트 저장'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
