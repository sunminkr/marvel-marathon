'use client';
import { useEffect, useRef, useState } from 'react';
import { avatars, friendPosition, clusterPositions, type Room } from '../lib/social';
import { secondsText } from '../lib/timeline';
export default function FriendMarkers({
  room,
  userId,
  onPreview,
  onMove,
  children,
}: {
  room: Room;
  userId: string;
  onPreview: (id: string) => void;
  onMove: (position: number) => void;
  children: React.ReactNode;
}) {
  const [now, setNow] = useState(Date.now),
    [width, setWidth] = useState(800),
    [selected, setSelected] = useState<string[]>([]);
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!track.current) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(track.current);
    return () => observer.disconnect();
  }, []);
  const friends = room.members.filter((member) => member.userId !== userId);
  const positioned = friends.map((friend) => ({
    friend,
    at: friendPosition(friend, room.course, now),
  }));
  const visible = positioned
    .filter((x) => x.at !== null)
    .map((x) => ({ ...x, percent: x.at!.percent }));
  const clusters = clusterPositions(visible, width - 18);
  const chosen = positioned.filter((x) => selected.includes(x.friend.userId));
  return (
    <div className="friends-timeline">
      <div className="friends-heading">
        <span>
          친구들의 위치 <strong>{friends.length}명</strong>
        </span>
        <span>붉은 손잡이는 내 위치 · 5초마다 갱신</span>
      </div>
      <div className="friend-marker-track" ref={track} aria-label="전체 슬라이드바의 친구 위치">
        {clusters.map((cluster) => (
          <button
            key={cluster.items.map((x) => x.friend.userId).join(',')}
            className="friend-marker"
            style={
              {
                left: `calc(9px + (100% - 18px) * ${cluster.percent / 100})`,
                '--friend-color': cluster.items[0].friend.color,
              } as React.CSSProperties
            }
            onClick={() => setSelected(cluster.items.map((x) => x.friend.userId))}
            aria-label={cluster.items
              .map(
                (x) =>
                  `${x.friend.nickname}, ${x.at!.unit.title}, ${secondsText(x.at!.seconds, 'minutes')}`,
              )
              .join(' / ')}
            aria-expanded={cluster.items.some((x) => selected.includes(x.friend.userId))}
          >
            <span className="marker-face">
              {cluster.items.length > 1
                ? cluster.items.length
                : avatars[cluster.items[0].friend.avatar]}
            </span>
            <span
              className={`marker-label ${cluster.percent < 10 ? 'at-start' : cluster.percent > 90 ? 'at-end' : ''}`}
            >
              {cluster.items.length > 1
                ? `${cluster.items.length}명 함께`
                : cluster.items[0].friend.nickname}
            </span>
            <span className="marker-stem" />
          </button>
        ))}
        {!visible.length && (
          <span className="marker-empty">
            {friends.length
              ? '친구들이 시청 위치 공유를 꺼 두었어요.'
              : '친구가 참여하면 이 바 위에 위치가 표시됩니다.'}
          </span>
        )}
      </div>
      {children}
      <div className="friend-details" aria-live="polite">
        {chosen.map(({ friend, at }) => (
          <div className="friend-detail-card" key={friend.userId}>
            <div className="friend-identity">
              <span className="friend-avatar" style={{ color: friend.color }}>
                {avatars[friend.avatar]}
              </span>
              <strong>{friend.nickname}</strong>
              <span>
                {at && !at.started
                  ? '시작 전'
                  : at?.live
                    ? '재생 중'
                    : friend.playing === null
                      ? '상태 비공개'
                      : '마지막 저장 위치'}
              </span>
            </div>
            {at ? (
              <>
                <p>
                  {at.unit.title}
                  {at.unit.episode ? ` · ${at.unit.episode}화` : ''}{' '}
                  <strong>{secondsText(at.seconds, 'minutes')}</strong>
                  <span> / {secondsText(at.unit.duration, 'minutes')}</span>
                </p>
                <div className="friend-detail-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onPreview(at.unit.workId)}
                  >
                    포스터 보기
                  </button>
                  <button type="button" className="text-button" onClick={() => onMove(at.position)}>
                    내 위치도 여기로 이동
                  </button>
                  {friend.updatedAt && (
                    <span>
                      {new Date(friend.updatedAt).toLocaleTimeString('ko-KR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      업데이트
                    </span>
                  )}
                </div>
              </>
            ) : (
              <p>시청 위치 비공개</p>
            )}
          </div>
        ))}
      </div>
      <div className="friend-list" aria-label="함께 보는 친구">
        {friends.map((friend) => (
          <button
            key={friend.userId}
            onClick={() => setSelected([friend.userId])}
            style={{ '--friend-color': friend.color } as React.CSSProperties}
          >
            <span>{avatars[friend.avatar]}</span>
            {friend.nickname}
            {!friend.shared && <small>비공개</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
