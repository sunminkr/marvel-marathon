'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  Search,
  SlidersHorizontal,
  Check,
  Cloud,
  CloudOff,
  X,
  Star,
  Bookmark,
  Film,
  ExternalLink,
} from 'lucide-react';
import {
  defaultProfile,
  filteredWorks,
  makeUnits,
  locate,
  secondsText,
  humanTime,
  parseTime,
  runtimeNote,
  sanitizeProfile,
  sourceRuntimeOf,
  type Work,
  type Profile,
  type Filters,
} from '../lib/timeline';
import { useSocial } from '../lib/social-context';
import { avatars } from '../lib/social';
import FriendMarkers from './friend-markers';
import TimelineComments from './timeline-comments';

const kind = { movie: '영화', series: '시리즈', special: '스페셜', animation: '애니메이션' };
const safeUrl = (url: string | null) => (url && /^https:\/\//.test(url) ? url : undefined);
const ratedLabel = (work: Work) =>
  !work.rating || work.rating.votes < 100
    ? ''
    : work.rating.score >= 8
      ? '꿀잼 예상'
      : work.rating.score < 6
        ? '평가 낮음'
        : '';
const watchaUrl = (work: Work) =>
  work.watchapedia?.sourceUrl ||
  `https://pedia.watcha.com/search?query=${encodeURIComponent(work.title)}`;
function WatchaScore({ work }: { work: Work }) {
  return (
    <a className="watcha-score" href={watchaUrl(work)} target="_blank" rel="noreferrer">
      <span>왓챠피디아</span>
      {work.watchapedia ? (
        <>
          {work.watchapedia.score.toFixed(1)}
          <small>/ 5{work.watchapedia.scope === 'season' ? ' · 시즌' : ''}</small>
        </>
      ) : (
        <small>평점 미확인</small>
      )}
    </a>
  );
}
function ExternalRatings({ work }: { work: Work }) {
  return (
    <div className="external-ratings">
      <div className="rating-detail">
        <a
          className="rating-label"
          href={work.imdbId ? `https://www.imdb.com/title/${work.imdbId}/ratings/` : undefined}
          target="_blank"
          rel="noreferrer"
        >
          IMDb 관객 평점 <ExternalLink size={12} />
        </a>
        {work.rating ? (
          <>
            <strong>
              <Star size={19} fill="currentColor" />
              {work.rating.score.toFixed(1)}
              <small> / 10</small>
            </strong>
            <span>
              {work.rating.votes.toLocaleString()}명 ·{' '}
              {work.rating.scope === 'series' ? '시리즈 전체' : '작품'} 평가
            </span>
            <span>{work.rating.checkedAt} 확인</span>
            {ratedLabel(work) && (
              <em className={work.rating.score < 6 ? 'low' : ''}>{ratedLabel(work)}</em>
            )}
          </>
        ) : (
          <span className="unavailable-rating">평점 미확인</span>
        )}
      </div>
      <div className="rating-detail watcha-detail">
        <a className="rating-label" href={watchaUrl(work)} target="_blank" rel="noreferrer">
          왓챠피디아 평균 별점 <ExternalLink size={12} />
        </a>
        {work.watchapedia ? (
          <>
            <strong>
              <Star size={19} fill="currentColor" />
              {work.watchapedia.score.toFixed(1)}
              <small> / 5</small>
            </strong>
            <span>
              {work.watchapedia.votes.toLocaleString()}명 ·{' '}
              {work.watchapedia.scope === 'season' ? '해당 시즌' : '작품'} 평가
            </span>
            <span>{work.watchapedia.checkedAt} 확인</span>
          </>
        ) : (
          <>
            <span className="unavailable-rating">평점 미확인</span>
            <a
              className="rating-source-link"
              href={watchaUrl(work)}
              target="_blank"
              rel="noreferrer"
            >
              왓챠피디아에서 찾기
            </a>
          </>
        )}
      </div>
    </div>
  );
}
function Poster({ work, eager = false }: { work: Work; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  return work.poster && !failed ? (
    <img
      src={work.poster}
      alt={`${work.title} 포스터`}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="poster-fallback">
      <Film size={24} />
      <strong>{work.title}</strong>
      <span>공식 포스터 준비 중</span>
    </span>
  );
}
export default function WatchPage({
  works,
  asOf,
  sources,
  user,
}: {
  works: Work[];
  asOf: string;
  sources: { name: string; url: string; note: string }[];
  user: { id: string; name: string };
}) {
  const social = useSocial(),
    { room, account } = social;
  const groupCourse = useMemo(() => room?.course, [room?.id, room?.courseVersion]);
  const progressUrl = '/api/progress' + (room ? '?group=' + encodeURIComponent(room.id) : '');
  const pendingKey = 'marvel-pending-' + user.id + (room ? '-' + room.id : '');
  const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [ready, setReady] = useState(false),
    [playing, setPlaying] = useState(false),
    [saveStatus, setSaveStatus] = useState('기록 불러오는 중');
  const [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [conflict, setConflict] = useState(false);
  const [finder, setFinder] = useState(false),
    [query, setQuery] = useState(''),
    [editing, setEditing] = useState<Work | null>(null);
  const [editUnit, setEditUnit] = useState(''),
    [editTime, setEditTime] = useState('0:00'),
    [editRuntime, setEditRuntime] = useState(''),
    [editError, setEditError] = useState('');
  const [posterEdges, setPosterEdges] = useState({ previous: false, next: false });
  const profileRef = useRef(profile),
    versionRef = useRef(0),
    readyRef = useRef(false),
    playingRef = useRef(false),
    dirtyRef = useRef(false),
    busyRef = useRef(false),
    blockedRef = useRef(false),
    anchorRef = useRef(0);
  const savingRef = useRef<() => Promise<void>>(async () => {}),
    debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null),
    stripRef = useRef<HTMLDivElement>(null),
    posterRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const editorRef = useRef<HTMLDialogElement>(null),
    finderRef = useRef<HTMLDialogElement>(null);
  const byId = useMemo(() => new Map(works.map((w) => [w.id, w])), [works]);
  const filtered = useMemo(
    () =>
      groupCourse
        ? groupCourse.workIds.map((id) => byId.get(id)).filter((w): w is Work => !!w)
        : filteredWorks(works, profile.filters),
    [works, profile.filters, groupCourse, byId],
  );
  const released = useMemo(() => filtered.filter((w) => w.status === 'released'), [filtered]);
  const upcoming = useMemo(
    () =>
      filtered
        .filter((w) => w.status === 'upcoming')
        .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999')),
    [filtered],
  );
  const course = useMemo(
    () =>
      groupCourse
        ? { units: groupCourse.units, total: groupCourse.total, unknown: 0 }
        : makeUnits(filtered, profile.runtimeOverrides),
    [filtered, profile.runtimeOverrides, groupCourse],
  );
  const activeUnit = course.units.find((u) => u.id === profile.current?.unitId) || course.units[0];
  const localSeconds = activeUnit
    ? Math.min(
        activeUnit.duration,
        profile.current?.unitId === activeUnit.id
          ? profile.current.seconds
          : profile.offsets[activeUnit.id] || 0,
      )
    : 0;
  const activeWork = activeUnit ? byId.get(activeUnit.workId) : released[0];
  const activeRuntimeNote =
    activeUnit && activeWork ? runtimeNote(activeUnit, activeWork, !!room) : '';
  const globalPosition = activeUnit ? activeUnit.start + localSeconds : 0;
  const remaining = Math.max(0, course.total - globalPosition) / profile.rate;
  const allRemaining =
    course.units.reduce(
      (sum, u) =>
        sum +
        Math.max(
          0,
          u.duration -
            (profile.current?.unitId === u.id ? localSeconds : profile.offsets[u.id] || 0),
        ),
      0,
    ) / profile.rate;
  const finishedCount = released.filter((w) => {
    const units = course.units.filter((u) => u.workId === w.id);
    return units.length > 0 && units.every((u) => (profile.offsets[u.id] || 0) >= u.duration);
  }).length;

  const save = useCallback(async () => {
    if (!readyRef.current || !dirtyRef.current || busyRef.current || blockedRef.current) return;
    busyRef.current = true;
    dirtyRef.current = false;
    setSaveStatus('저장 중');
    const snapshot = profileRef.current;
    try {
      const response = await fetch(progressUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: snapshot,
          version: versionRef.current,
          courseVersion: room?.courseVersion,
          playing: playingRef.current,
        }),
      });
      const data = (await response.json()) as { error?: string; version: number };
      if (response.status === 409) {
        blockedRef.current = true;
        setConflict(true);
        playingRef.current = false;
        setPlaying(false);
        throw new Error('다른 기기에서 기록이 변경됐습니다. 최신 기록을 불러와 주세요.');
      }
      if (!response.ok) throw new Error(data.error || '저장에 실패했습니다.');
      versionRef.current = data.version;
      setSaveStatus('계정에 저장됨');
      setError('');
      try {
        if (dirtyRef.current)
          localStorage.setItem(
            pendingKey,
            JSON.stringify({
              state: profileRef.current,
              version: versionRef.current,
              courseVersion: room?.courseVersion,
            }),
          );
        else localStorage.removeItem(pendingKey);
      } catch {}
    } catch (e) {
      dirtyRef.current = true;
      try {
        localStorage.setItem(
          pendingKey,
          JSON.stringify({
            state: profileRef.current,
            version: versionRef.current,
            courseVersion: room?.courseVersion,
          }),
        );
      } catch {}
      setSaveStatus('저장 대기');
      setError(e instanceof Error ? e.message : '네트워크 연결을 확인해 주세요.');
    } finally {
      busyRef.current = false;
    }
    if (dirtyRef.current && !blockedRef.current) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => void savingRef.current(), 5000);
    }
  }, [pendingKey, progressUrl, room?.courseVersion]);
  savingRef.current = save;
  const commit = useCallback(
    (next: Profile, persist = true) => {
      profileRef.current = next;
      setProfile(next);
      dirtyRef.current = true;
      if (persist) {
        try {
          localStorage.setItem(
            pendingKey,
            JSON.stringify({
              state: next,
              version: versionRef.current,
              courseVersion: room?.courseVersion,
            }),
          );
        } catch {}
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => void savingRef.current(), 350);
      }
    },
    [pendingKey, room?.courseVersion],
  );
  const load = useCallback(async () => {
    playingRef.current = false;
    setPlaying(false);
    setSaveStatus('기록 불러오는 중');
    try {
      const response = await fetch(progressUrl, { cache: 'no-store' });
      const data = (await response.json()) as { error?: string; version: number; state: unknown };
      if (!response.ok) throw new Error(data.error || '기록을 불러오지 못했습니다.');
      let next = sanitizeProfile(data.state, works) || defaultProfile();
      let recovered = false;
      try {
        const pending = JSON.parse(localStorage.getItem(pendingKey) || 'null');
        if (pending?.version === data.version && pending?.courseVersion === room?.courseVersion) {
          const valid = sanitizeProfile(pending.state, works);
          if (valid) {
            next = valid;
            recovered = true;
          }
        }
      } catch {}
      versionRef.current = data.version;
      profileRef.current = next;
      setProfile(next);
      readyRef.current = true;
      setReady(true);
      blockedRef.current = false;
      setConflict(false);
      dirtyRef.current = recovered;
      setError('');
      setSaveStatus(recovered ? '임시 기록 복원 중' : '계정에 저장됨');
      if (recovered) void savingRef.current();
    } catch (e) {
      setError(e instanceof Error ? e.message : '기록을 불러오지 못했습니다.');
      setSaveStatus('연결 확인 필요');
    }
  }, [works, pendingKey, progressUrl, room?.courseVersion]);
  useEffect(() => {
    void load();
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [load]);
  const setRun = (value: boolean) => {
    playingRef.current = value;
    setPlaying(value);
    anchorRef.current = Date.now();
    if (room && readyRef.current) {
      dirtyRef.current = true;
      queueMicrotask(() => void savingRef.current());
    }
  };
  const tick = useCallback(() => {
    if (!playingRef.current) return;
    const now = Date.now(),
      old = profileRef.current;
    const currentCourse =
      groupCourse || makeUnits(filteredWorks(works, old.filters), old.runtimeOverrides);
    const index = Math.max(
      0,
      currentCourse.units.findIndex((u) => u.id === old.current?.unitId),
    );
    const unit = currentCourse.units[index];
    if (!unit) {
      playingRef.current = false;
      setPlaying(false);
      return;
    }
    const previous =
      old.current?.unitId === unit.id ? old.current.seconds : old.offsets[unit.id] || 0;
    const seconds = Math.min(
      unit.duration,
      previous + (Math.max(0, now - anchorRef.current) / 1000) * old.rate,
    );
    anchorRef.current = now;
    const next = {
      ...old,
      current: { unitId: unit.id, seconds },
      offsets: { ...old.offsets, [unit.id]: seconds },
    };
    let end = false;
    if (seconds >= unit.duration) {
      playingRef.current = false;
      setPlaying(false);
      end = true;
      const following = currentCourse.units[index + 1];
      if (following)
        next.current = { unitId: following.id, seconds: old.offsets[following.id] || 0 };
      setMessage(
        following
          ? '시청한 회차가 끝났어요. 다음 작품을 준비한 뒤 재생하세요.'
          : '코스의 마지막에 도착했어요.',
      );
    }
    commit(next, end);
  }, [works, commit, groupCourse]);
  useEffect(() => {
    const timer = setInterval(tick, 250),
      checkpoint = setInterval(() => void savingRef.current(), room ? 5000 : 10000);
    return () => {
      clearInterval(timer);
      clearInterval(checkpoint);
    };
  }, [tick, room?.id]);
  useEffect(() => {
    const checkpoint = () => {
      if (
        !readyRef.current ||
        blockedRef.current ||
        busyRef.current ||
        (!room && !dirtyRef.current)
      )
        return;
      const blob = new Blob(
        [
          JSON.stringify({
            state: profileRef.current,
            version: versionRef.current,
            courseVersion: room?.courseVersion,
            playing: false,
          }),
        ],
        { type: 'application/json' },
      );
      navigator.sendBeacon(progressUrl, blob);
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') void savingRef.current();
    };
    window.addEventListener('pagehide', checkpoint);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', checkpoint);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [progressUrl, room?.courseVersion]);
  const center = useCallback((id: string, smooth = true) => {
    const view = viewportRef.current,
      strip = stripRef.current,
      button = posterRefs.current[id];
    if (!view || !strip || !button) return;
    const pad = Math.max(0, (view.clientWidth - button.offsetWidth) / 2);
    strip.style.paddingLeft = pad + 'px';
    strip.style.paddingRight = pad + 'px';
    view.scrollTo({
      left: button.offsetLeft + button.offsetWidth / 2 - view.clientWidth / 2,
      behavior:
        smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'smooth'
          : 'instant',
    });
  }, []);
  const updatePosterEdges = useCallback(() => {
    const view = viewportRef.current;
    if (!view) return;
    const previous = view.scrollLeft > 1,
      next = view.scrollLeft < view.scrollWidth - view.clientWidth - 1;
    setPosterEdges((old) =>
      old.previous === previous && old.next === next ? old : { previous, next },
    );
  }, []);
  const browsePosters = (direction: -1 | 1) => {
    const view = viewportRef.current;
    if (!view || !released.length) return;
    const midpoint = view.scrollLeft + view.clientWidth / 2;
    let nearest = 0,
      distance = Infinity;
    released.forEach((work, index) => {
      const poster = posterRefs.current[work.id];
      if (!poster) return;
      const gap = Math.abs(poster.offsetLeft + poster.offsetWidth / 2 - midpoint);
      if (gap < distance) {
        nearest = index;
        distance = gap;
      }
    });
    const target = released[Math.max(0, Math.min(released.length - 1, nearest + direction))];
    center(target.id);
  };
  useEffect(() => {
    if (activeWork) requestAnimationFrame(() => center(activeWork.id));
  }, [activeWork?.id, profile.filters, center]);
  useEffect(() => {
    const view = viewportRef.current;
    if (!view) return;
    const observer = new ResizeObserver(() => {
      if (activeWork) center(activeWork.id, false);
      updatePosterEdges();
    });
    observer.observe(view);
    const frame = requestAnimationFrame(updatePosterEdges);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [activeWork?.id, released, center, updatePosterEdges]);
  useEffect(() => {
    if (editing) editorRef.current?.showModal();
    else editorRef.current?.close();
  }, [editing]);
  useEffect(() => {
    if (finder) finderRef.current?.showModal();
    else finderRef.current?.close();
  }, [finder]);
  const stop = () => {
    tick();
    setRun(false);
    void savingRef.current();
  };
  const changeFilters = (patch: Partial<Filters>) => {
    stop();
    commit({ ...profileRef.current, filters: { ...profileRef.current.filters, ...patch } });
    setMessage('코스를 변경했어요. 기존 시청 기록은 유지됩니다.');
  };
  const choosePosition = (position: number) => {
    setRun(false);
    const at = locate(course.units, position);
    if (!at) return;
    const old = profileRef.current;
    commit({
      ...old,
      current: { unitId: at.unit.id, seconds: at.seconds },
      offsets: { ...old.offsets, [at.unit.id]: at.seconds },
    });
  };
  const openEditor = (work: Work) => {
    stop();
    setFinder(false);
    setEditing(work);
    setEditError('');
    const first = work.episodes.find((e) => !e.releaseDate || e.releaseDate <= asOf);
    const id = activeWork?.id === work.id && activeUnit ? activeUnit.id : first?.id || work.id;
    setEditUnit(id);
    setEditTime(
      secondsText(
        profileRef.current.current?.unitId === id
          ? profileRef.current.current.seconds
          : profileRef.current.offsets[id] || 0,
        'minutes',
      ),
    );
    setEditRuntime(
      profileRef.current.runtimeOverrides[id]
        ? String(profileRef.current.runtimeOverrides[id] / 60)
        : '',
    );
  };
  const sourceRuntime =
    groupCourse?.units.find((u) => u.id === editUnit)?.duration ??
    (editing ? sourceRuntimeOf(editing, editUnit) : null);
  const applyEditor = () => {
    if (!editing || editing.status === 'upcoming') return;
    const seconds = parseTime(editTime),
      override = !room && editRuntime.trim() ? Number(editRuntime) * 60 : null;
    if (override !== null && (!Number.isFinite(override) || override < 60 || override > 43200)) {
      setEditError('러닝타임은 1~720분 사이로 입력하세요.');
      return;
    }
    const duration = override ?? sourceRuntime;
    if (!duration) {
      setEditError('시간이 미정인 작품입니다. 실제 영상의 러닝타임을 입력해 주세요.');
      return;
    }
    if (seconds === null || seconds > duration) {
      setEditError(`0:00부터 ${secondsText(duration, 'minutes')}까지 분:초 형식으로 입력하세요.`);
      return;
    }
    const old = profileRef.current,
      overrides = { ...old.runtimeOverrides };
    if (override) overrides[editUnit] = override;
    else if (!room) delete overrides[editUnit];
    commit({
      ...old,
      current: { unitId: editUnit, seconds },
      offsets: { ...old.offsets, [editUnit]: seconds },
      runtimeOverrides: overrides,
    });
    center(editing.id);
    setEditing(null);
    setMessage(`${editing.title}의 ${secondsText(seconds, 'minutes')} 지점으로 이동했어요.`);
  };
  const markComplete = () => {
    if (!activeUnit) return;
    stop();
    const old = profileRef.current,
      idx = course.units.findIndex((u) => u.id === activeUnit.id),
      following = course.units[idx + 1];
    commit({
      ...old,
      offsets: { ...old.offsets, [activeUnit.id]: activeUnit.duration },
      current: following
        ? { unitId: following.id, seconds: old.offsets[following.id] || 0 }
        : { unitId: activeUnit.id, seconds: activeUnit.duration },
    });
    setMessage('완료 기록을 저장했어요.');
  };
  const toggleInterest = (id: string) => {
    const old = profileRef.current;
    commit({
      ...old,
      interests: old.interests.includes(id)
        ? old.interests.filter((x) => x !== id)
        : [...old.interests, id],
    });
  };
  const results = filtered.filter((w) =>
    (w.title + ' ' + w.originalTitle).toLowerCase().includes(query.toLowerCase()),
  );
  const goToGroup = async (id: string) => {
    stop();
    for (let attempt = 0; busyRef.current && attempt < 50; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    await savingRef.current();
    if (dirtyRef.current || busyRef.current) {
      setError('진도 저장 후 다시 이동해 주세요.');
      return;
    }
    window.location.assign(id ? '/?group=' + encodeURIComponent(id) : '/');
  };
  const captureComment = async () => {
    stop();
    const current = profileRef.current;
    const unit =
      course.units.find((unit) => unit.id === current.current?.unitId) || course.units[0];
    if (!unit) return null;
    const anchor = {
      unitId: unit.id,
      seconds: Math.floor(
        current.current?.unitId === unit.id
          ? current.current.seconds
          : current.offsets[unit.id] || 0,
      ),
    };
    for (let attempt = 0; busyRef.current && attempt < 50; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    await savingRef.current();
    if (dirtyRef.current || busyRef.current)
      throw new Error('진도를 저장한 뒤 코멘트를 남겨 주세요.');
    return anchor;
  };
  const moveToComment = (anchor: { unitId: string; seconds: number }) => {
    const unit = course.units.find((unit) => unit.id === anchor.unitId);
    if (!unit || anchor.seconds > unit.duration) return;
    stop();
    const current = profileRef.current;
    commit({
      ...current,
      current: anchor,
      offsets: { ...current.offsets, [anchor.unitId]: anchor.seconds },
    });
    center(unit.workId);
  };
  const commentTimeline = (
    <TimelineComments
      units={course.units}
      total={course.total}
      works={works}
      ready={ready && !conflict}
      capture={captureComment}
      onMove={moveToComment}
    >
      <input
        id="marathon-position"
        className="global-range"
        type="range"
        min="0"
        max={course.total || 1}
        step="1"
        value={globalPosition}
        disabled={!ready || !course.units.length}
        onChange={(e) => choosePosition(Number(e.target.value))}
        aria-valuetext={`${activeWork?.title || ''}, 전체 ${secondsText(globalPosition)}, 잔여 ${secondsText(Math.ceil(remaining))}`}
        style={
          {
            '--progress': `${course.total ? (globalPosition / course.total) * 100 : 0}%`,
          } as React.CSSProperties
        }
      />
    </TimelineComments>
  );
  return (
    <div className="site-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="마블 몰아보기 홈">
          <span className="brand-mark">M</span>
          <span>
            마블 <strong>몰아보기</strong>
          </span>
        </a>
        <nav aria-label="페이지 메뉴">
          <a href="#watch" className="active">
            몰아보기
          </a>
        </nav>
        <button
          className="account account-button"
          aria-label="계정 설정"
          onClick={() => {
            stop();
            social.openAccount(profileRef.current, () =>
              commit({ ...profileRef.current, current: null, offsets: {} }),
            );
          }}
        >
          <span className="avatar" style={{ color: account.color }}>
            {avatars[account.avatar]}
          </span>
          <span>{account.nickname}</span>
        </button>
      </header>
      <main>
        <section className="page-intro">
          <div>
            <p className="eyebrow">YOUR MCU JOURNEY</p>
            <h1>{room ? room.name : '내 몰아보기'}</h1>
          </div>
          <div className="save-state" role="status">
            {error ? <CloudOff size={16} /> : <Cloud size={16} />}
            <span>{saveStatus}</span>
          </div>
        </section>
        {error && (
          <div className="notice error" role="alert">
            <span>{error}</span>
            <button
              className="text-button"
              onClick={() => {
                if (conflict) {
                  try {
                    localStorage.removeItem(pendingKey);
                  } catch {}
                  void load();
                } else if (ready) void save();
                else void load();
              }}
            >
              {conflict ? '최신 기록 불러오기' : '다시 시도'}
            </button>
          </div>
        )}
        <div className="group-toolbar">
          <label>
            <span className="sr-only">몰아보기 모임</span>
            <select
              value={room?.id || ''}
              disabled={!ready}
              onChange={(e) => void goToGroup(e.target.value)}
            >
              <option value="">개인 몰아보기</option>
              {social.groups.map((group) => (
                <option key={group.id} value={group.id} disabled={group.status !== 'active'}>
                  {group.name}
                  {group.status === 'pending' ? ' · 승인 대기' : ''}
                </option>
              ))}
            </select>
          </label>
          <span>
            {room
              ? '친구와 같은 코스 · 내 진도는 별도 저장'
              : '친구를 초대해 전체 바에서 함께 보기'}
          </span>
          <button
            className="button"
            disabled={!ready}
            onClick={() => {
              stop();
              social.openShare(profileRef.current);
            }}
          >
            {room ? '공유 · 모임 관리' : '친구와 함께 보기'}
          </button>
        </div>
        <section className="filter-row" aria-label="몰아보기 코스 설정">
          <span className="filter-icon">
            <SlidersHorizontal size={18} />
            <span className="sr-only">코스 설정</span>
          </span>
          <label>
            <span className="sr-only">시청 순서</span>
            <select
              disabled={!ready || !!room}
              value={profile.filters.order}
              onChange={(e) => changeFilters({ order: e.target.value as Filters['order'] })}
            >
              <option value="release">개봉·공개순</option>
              <option value="story">세계관 시간순</option>
            </select>
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.movie}
              onChange={(e) => changeFilters({ movie: e.target.checked })}
            />
            영화
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.series}
              onChange={(e) => changeFilters({ series: e.target.checked })}
            />
            시리즈
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.special}
              onChange={(e) => changeFilters({ special: e.target.checked })}
            />
            스페셜
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.animation}
              onChange={(e) => changeFilters({ animation: e.target.checked })}
            />
            애니메이션
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.connections}
              onChange={(e) => changeFilters({ connections: e.target.checked })}
            />
            연결작품
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!ready || !!room}
              checked={profile.filters.upcoming}
              onChange={(e) => changeFilters({ upcoming: e.target.checked })}
            />
            예정작
          </label>
          <button
            className="find-button"
            aria-label="작품 찾기"
            title="작품 찾기"
            onClick={() => {
              stop();
              setFinder(true);
            }}
          >
            <Search size={19} />
          </button>
        </section>
        <section id="watch" className="watch-stage" aria-label="몰아보기 플레이어">
          <div className="stage-heading">
            <span>
              {profile.filters.order === 'release' ? '개봉·공개순 코스' : '세계관 시간순 코스'}
              <span className="divider-dot">·</span>
              {released.length}작품
            </span>
            <div className="poster-navigation" role="group" aria-label="포스터 탐색">
              <button
                className="poster-nav-button"
                aria-controls="poster-gallery"
                disabled={!posterEdges.previous}
                onClick={() => browsePosters(-1)}
              >
                이전 작품
              </button>
              <button
                className="poster-nav-button"
                aria-controls="poster-gallery"
                disabled={!posterEdges.next}
                onClick={() => browsePosters(1)}
              >
                다음 작품
              </button>
              <button
                className="text-button"
                disabled={!activeWork}
                onClick={() => activeWork && center(activeWork.id)}
              >
                내 위치로
              </button>
            </div>
          </div>
          <div
            id="poster-gallery"
            className="poster-viewport"
            ref={viewportRef}
            onScroll={updatePosterEdges}
            tabIndex={0}
            role="region"
            aria-label="작품 포스터 탐색"
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                browsePosters(e.key === 'ArrowLeft' ? -1 : 1);
              } else if ((e.key === 'Home' || e.key === 'End') && released.length) {
                e.preventDefault();
                center(released[e.key === 'Home' ? 0 : released.length - 1].id);
              }
            }}
          >
            <div className="poster-strip" ref={stripRef}>
              {released.map((work, index) => {
                const isActive = work.id === activeWork?.id;
                const units = course.units.filter((u) => u.workId === work.id),
                  done =
                    units.length > 0 &&
                    units.every((u) => (profile.offsets[u.id] || 0) >= u.duration);
                return (
                  <button
                    className={`poster-item ${isActive ? 'is-current' : ''}`}
                    key={work.id}
                    ref={(node) => {
                      posterRefs.current[work.id] = node;
                    }}
                    onClick={() => openEditor(work)}
                    aria-current={isActive ? 'true' : undefined}
                    disabled={!ready}
                    aria-label={`${work.title}, ${isActive ? '현재 작품, ' : ''}시청 시간 입력`}
                  >
                    <span className="poster-image">
                      <Poster
                        work={work}
                        eager={
                          Math.abs(index - released.findIndex((w) => w.id === activeWork?.id)) < 3
                        }
                      />
                      {done && (
                        <span className="poster-done">
                          <Check size={15} />
                          완료
                        </span>
                      )}
                      {work.collection === 'connection' && (
                        <span className="poster-connection">연결 작품</span>
                      )}
                    </span>
                    <span className="poster-title">{work.title}</span>
                    <span className="poster-time">
                      {isActive && activeUnit
                        ? `${activeUnit.episode ? `${activeUnit.episode}화 · ` : ''}${secondsText(localSeconds, 'minutes')} / ${secondsText(activeUnit.duration, 'minutes')}`
                        : work.runtime
                          ? `${humanTime(work.runtime)}${work.episodes.length ? ` · ${work.episodes.length}화` : ''}`
                          : '러닝타임 미정'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {!released.length && (
            <div className="empty-state">
              <Film />
              <h2>이 조건에 맞는 공개 작품이 없어요.</h2>
              <p>형식이나 연결 작품 필터를 바꿔 보세요.</p>
            </div>
          )}
          <div className="now-playing">
            {activeWork && (
              <>
                <span className={`live-indicator ${playing ? 'running' : ''}`}>
                  {playing ? '진도 재생 중' : '현재 작품'}
                </span>
                <h2>{activeWork.title}</h2>
                <p>
                  {activeUnit?.episode ? `${activeUnit.episode}화 · ` : ''}
                  {secondsText(localSeconds, 'minutes')}{' '}
                  <span>/ {secondsText(activeUnit?.duration || 0, 'minutes')}</span>
                </p>
                <div className="work-meta">
                  <span>{kind[activeWork.type]}</span>
                  {activeWork.phase && <span>페이즈 {activeWork.phase}</span>}
                  <span>{activeWork.releaseDate?.slice(0, 4) || '공개일 미정'}</span>
                  {activeWork.rating && (
                    <a
                      className="imdb-score"
                      href={`https://www.imdb.com/title/${activeWork.imdbId}/ratings/`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span>IMDb</span> {activeWork.rating.score.toFixed(1)}{' '}
                      <small>
                        / 10{activeWork.rating.scope === 'series' ? ' · 시리즈 전체' : ''}
                      </small>
                    </a>
                  )}
                  <WatchaScore work={activeWork} />
                </div>
              </>
            )}
          </div>
          <div className="timeline-section">
            <div className="time-ends">
              <div>
                <label htmlFor="marathon-position">
                  현재 위치 <small>원본 시간</small>
                </label>
                <strong>{secondsText(globalPosition)}</strong>
              </div>
              <div className="right-time">
                <span>
                  전체 잔여 <small>{profile.rate}배속</small>
                </span>
                <strong>{secondsText(Math.ceil(remaining))}</strong>
              </div>
            </div>
            {room ? (
              <FriendMarkers
                room={room}
                userId={user.id}
                onPreview={(id) => center(id)}
                onMove={choosePosition}
              >
                {commentTimeline}
              </FriendMarkers>
            ) : (
              commentTimeline
            )}
            <div className="course-duration">
              코스 전체 <strong>{humanTime(course.total / profile.rate)}</strong>
              <span>원본 {humanTime(course.total)}</span>
              {course.unknown > 0 && (
                <span className="unknown">+ 시간 미정 {course.unknown}개</span>
              )}
            </div>
          </div>
          <div className="playback-controls">
            <button
              className="button primary"
              disabled={!ready || !activeUnit || globalPosition >= course.total || conflict}
              title="재생하고 시청 중인 포스터로 돌아가기"
              onClick={() => {
                if (!activeUnit) return;
                if (activeWork) center(activeWork.id);
                if (playingRef.current) return;
                const old = profileRef.current;
                if (old.current?.unitId !== activeUnit.id)
                  commit({ ...old, current: { unitId: activeUnit.id, seconds: localSeconds } });
                setMessage('');
                setRun(true);
              }}
            >
              <Play size={19} fill="currentColor" />
              {playing ? '재생 중' : '재생'}
            </button>
            <button className="button" disabled={!playing} onClick={stop}>
              <Square size={17} fill="currentColor" />
              정지
            </button>
            <label className="speed-label">
              <span className="sr-only">재생 배속</span>
              <select
                disabled={!ready}
                value={profile.rate}
                onChange={(e) => {
                  tick();
                  commit({ ...profileRef.current, rate: Number(e.target.value) });
                  anchorRef.current = Date.now();
                }}
              >
                <option value="1">1배속</option>
                <option value="1.25">1.25배속</option>
                <option value="1.5">1.5배속</option>
                <option value="2">2배속</option>
              </select>
            </label>
            <button
              className="button subtle"
              disabled={!ready || !activeUnit}
              onClick={markComplete}
            >
              <Check size={18} />
              {activeUnit?.episode ? '이 회차 완료' : '작품 완료'}
            </button>
          </div>
          <p className="player-note">
            포스터를 둘러봐도 시청 위치는 유지돼요. 포스터 선택 후 시간을 입력하면 진도가
            이동합니다.
            <br />
            재생을 누르면 시청 중인 포스터로 돌아와 진도 기록을 이어갑니다.
          </p>
          <p className="action-message" aria-live="polite">
            {message}
          </p>
        </section>
        <section className="journey-summary" aria-label="나의 진행 상황">
          <div>
            <span>시청 완료</span>
            <strong>
              {finishedCount}
              <small> / {released.length}작품</small>
            </strong>
          </div>
          <div>
            <span>미완료 전체 분량</span>
            <strong>
              {humanTime(allRemaining)}
              <small> · {profile.rate}배속</small>
            </strong>
          </div>
          <p>
            바의 잔여 시간은 현재 위치부터 코스 끝까지입니다.
            <br />
            앞에서 남겨둔 작품은 미완료 전체 분량에 포함됩니다.
          </p>
        </section>
        {activeWork && (
          <section className="context-panel">
            <div>
              <p className="eyebrow">ABOUT THIS STOP</p>
              <h2>{activeWork.title}</h2>
              <p>{activeWork.originalTitle}</p>
            </div>
            <div className="context-details">
              {activeWork.connectionReason && (
                <p className="connection-note">{activeWork.connectionReason}</p>
              )}
              <p>
                {activeWork.releaseDate || '공개일 미정'} · {activeWork.region}
                <br />
                {activeWork.runtimeSource}
                {activeRuntimeNote && ' · ' + activeRuntimeNote}
              </p>
              <div className="context-links">
                <button className="text-button" onClick={() => openEditor(activeWork)}>
                  시청 시간 입력
                </button>
                <a
                  href={safeUrl(activeWork.officialUrl || activeWork.sourceUrl)}
                  target="_blank"
                  rel="noreferrer"
                >
                  작품 정보 <ExternalLink size={13} />
                </a>
              </div>
            </div>
            <ExternalRatings work={activeWork} />
          </section>
        )}
        {profile.filters.order === 'story' && (
          <p className="chronology-note">
            세계관 순서는 Marvel 공식 타임라인을 기준으로 합니다. 공식 목록 밖의 연결 작품·별도
            세계관은 연결 대상 앞이나 목록 뒤에 배치하며, 서로 같은 세계관으로 간주하지 않습니다.
          </p>
        )}
        {profile.filters.upcoming && (
          <section className="upcoming-section" id="upcoming">
            <div className="section-title">
              <div>
                <p className="eyebrow">NEXT IN THE UNIVERSE</p>
                <h2>예정작</h2>
              </div>
              <span>{upcoming.length}작품</span>
            </div>
            {!upcoming.length ? (
              <p className="muted">선택한 조건의 예정작이 없습니다.</p>
            ) : (
              <div className="upcoming-grid">
                {upcoming.map((work) => (
                  <article className="upcoming-card" key={work.id}>
                    <button
                      className="upcoming-poster"
                      onClick={() => openEditor(work)}
                      aria-label={`${work.title} 정보`}
                    >
                      <Poster work={work} />
                    </button>
                    <div>
                      <span className="upcoming-type">{kind[work.type]} · 공개 예정</span>
                      <h3>{work.title}</h3>
                      <p>
                        {work.releaseDate ? work.releaseDate.replaceAll('-', '.') : '일정 미정'}
                      </p>
                      <span className="upcoming-runtime">
                        {work.runtime
                          ? `예정 분량 ${humanTime(work.runtime / profile.rate)} · ${profile.rate}배속`
                          : '러닝타임 미정'}
                      </span>
                      <button
                        className={`interest-button ${profile.interests.includes(work.id) ? 'selected' : ''}`}
                        disabled={!ready}
                        onClick={() => toggleInterest(work.id)}
                      >
                        <Bookmark
                          size={15}
                          fill={profile.interests.includes(work.id) ? 'currentColor' : 'none'}
                        />
                        {profile.interests.includes(work.id) ? '관심 작품' : '관심 등록'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <p className="section-note">
              예정작은 공개작 진도 바와 분리됩니다. 공개일은 미국·원출처 기준이며 변경될 수
              있습니다.
            </p>
          </section>
        )}
        <footer className="footer">
          <span>마블 몰아보기</span>
          <details>
            <summary>작품 데이터와 출처 · {asOf}</summary>
            <div className="source-list">
              {sources.map((source) => (
                <p key={source.name}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.name}
                  </a>{' '}
                  — {source.note}
                </p>
              ))}
              <p>
                IMDb: Information courtesy of IMDb. Used with permission. 평점은 업데이트 시점의
                스냅샷이며 리뷰 본문은 제공하지 않습니다.
              </p>
              <p>
                꿀잼 예상: IMDb 8.0 이상 · 평가 낮음: 6.0 미만. 100명 미만은 분류하지 않습니다.
                작품·시리즈 전체 평가이며 장면별 평점이 아닙니다.
              </p>
              <p>
                TVmaze 기반 데이터는 CC BY-SA로 제공됩니다. 러닝타임은 출처 표기값으로 판본·방송
                편성에 따라 다를 수 있으며 시청 시간 입력에서 수정할 수 있습니다.
              </p>
              <p>카탈로그는 표시된 확인일 기준입니다. 진도와 관심 목록은 계정에 저장됩니다.</p>
            </div>
          </details>
        </footer>
      </main>
      <dialog
        className="editor-dialog"
        ref={editorRef}
        onCancel={() => setEditing(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setEditing(null);
        }}
      >
        <div className="dialog-content">
          {editing && (
            <>
              <button
                className="icon-button close-dialog"
                aria-label="닫기"
                onClick={() => setEditing(null)}
              >
                <X />
              </button>
              <div className="edit-heading">
                <div className="edit-poster">
                  <Poster work={editing} eager />
                </div>
                <div>
                  <span className="eyebrow">
                    {editing.status === 'upcoming' ? 'COMING SOON' : 'SET YOUR POSITION'}
                  </span>
                  <h2>{editing.title}</h2>
                  <p>{editing.originalTitle}</p>
                  <span className="muted">
                    {editing.releaseDate || '일정 미정'} · {kind[editing.type]}
                  </span>
                </div>
              </div>
              {editing.status === 'upcoming' ? (
                <div className="upcoming-modal">
                  <p>공개 예정 작품입니다. 관심 작품으로 등록하고 다음 이야기를 기다려 보세요.</p>
                  <p>
                    {editing.runtime
                      ? `발표된 러닝타임 ${humanTime(editing.runtime)}`
                      : '러닝타임은 아직 확인되지 않았습니다.'}
                  </p>
                  <button
                    className="button primary"
                    disabled={!ready}
                    onClick={() => toggleInterest(editing.id)}
                  >
                    <Bookmark size={17} />
                    {profile.interests.includes(editing.id) ? '관심 등록 해제' : '관심 작품 등록'}
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyEditor();
                  }}
                >
                  {editing.episodes.length > 0 && (
                    <label className="field">
                      회차
                      <select
                        value={editUnit}
                        onChange={(e) => {
                          const id = e.target.value;
                          setEditUnit(id);
                          setEditTime(secondsText(profileRef.current.offsets[id] || 0, 'minutes'));
                          setEditRuntime(
                            profileRef.current.runtimeOverrides[id]
                              ? String(profileRef.current.runtimeOverrides[id] / 60)
                              : '',
                          );
                          setEditError('');
                        }}
                      >
                        {editing.episodes.map((ep) => (
                          <option
                            key={ep.id}
                            value={ep.id}
                            disabled={!!ep.releaseDate && ep.releaseDate > asOf}
                          >
                            {ep.number}화 · {ep.runtime ? humanTime(ep.runtime) : '시간 미정'}
                            {ep.releaseDate && ep.releaseDate > asOf ? ' · 미공개' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="field">
                    어디까지 봤나요?
                    <span className="field-hint">
                      분 또는 분:초로 입력하세요. 예: 42 또는 42:18
                    </span>
                    <input
                      className="time-input"
                      autoFocus
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      inputMode="text"
                      placeholder="42:18"
                    />
                    <span className="field-hint">
                      {sourceRuntime
                        ? `출처 러닝타임 ${secondsText(sourceRuntime, 'minutes')}`
                        : '출처 러닝타임 미정'}
                    </span>
                  </label>
                  {!room && (
                    <details className="runtime-edit" open={!sourceRuntime}>
                      <summary>시청하는 영상의 길이가 다른가요?</summary>
                      <label className="field">
                        내 영상 러닝타임 (분)
                        <input
                          type="number"
                          min="1"
                          max="720"
                          step="0.1"
                          value={editRuntime}
                          placeholder={sourceRuntime ? String(sourceRuntime / 60) : '러닝타임 입력'}
                          onChange={(e) => setEditRuntime(e.target.value)}
                        />
                        <span className="field-hint">비워 두면 출처의 러닝타임을 사용합니다.</span>
                      </label>
                    </details>
                  )}
                  {room && <p className="field-hint">모임 공통 러닝타임을 사용합니다.</p>}
                  {editError && (
                    <p className="form-error" role="alert">
                      {editError}
                    </p>
                  )}
                  <div className="dialog-actions">
                    <button type="button" className="button" onClick={() => setEditing(null)}>
                      취소
                    </button>
                    <button type="submit" className="button primary">
                      이 위치로 이동
                    </button>
                  </div>
                </form>
              )}
              {editing.status === 'released' && (
                <div className="dialog-ratings">
                  <ExternalRatings work={editing} />
                </div>
              )}
              <div className="dialog-source">
                <a href={safeUrl(editing.sourceUrl)} target="_blank" rel="noreferrer">
                  작품 정보 출처 <ExternalLink size={13} />
                </a>
                {editing.imdbId && (
                  <a
                    href={`https://www.imdb.com/title/${editing.imdbId}/`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    IMDb
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      </dialog>
      <dialog
        className="finder-dialog"
        ref={finderRef}
        onCancel={() => setFinder(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setFinder(false);
        }}
      >
        <div className="dialog-content">
          <div className="finder-title">
            <h2>작품 찾기</h2>
            <button className="icon-button" aria-label="닫기" onClick={() => setFinder(false)}>
              <X />
            </button>
          </div>
          <label className="search-field">
            <Search size={19} />
            <input
              autoFocus
              placeholder="작품명을 검색하세요"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="작품명 검색"
            />
          </label>
          <p className="field-hint">현재 코스 필터에 포함된 {results.length}작품</p>
          <div className="finder-results">
            {results.map((work) => (
              <button key={work.id} onClick={() => openEditor(work)}>
                <div className="finder-poster">
                  <Poster work={work} />
                </div>
                <div>
                  <strong>{work.title}</strong>
                  <span>
                    {work.releaseDate?.slice(0, 4) || '일정 미정'} · {kind[work.type]}
                    {work.status === 'upcoming' ? ' · 공개 예정' : ''}
                  </span>
                </div>
                {profile.interests.includes(work.id) && <Bookmark size={15} />}
              </button>
            ))}
            {!results.length && <p className="empty-state">검색 결과가 없습니다.</p>}
          </div>
        </div>
      </dialog>
    </div>
  );
}
