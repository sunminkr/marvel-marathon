import type { Account } from './social';
import type { Unit } from './timeline';

export const commentMoods = {
  note: '한마디',
  fun: '꿀잼',
  slow: '노잼',
  wow: '소름',
  touching: '울컥',
};
export type CommentMood = keyof typeof commentMoods;
export const COMMENT_MAX_LENGTH = 140;
export interface TimelineComment {
  id: string;
  authorId: string;
  workId: string;
  unitId: string;
  seconds: number;
  body: string;
  mood: CommentMood;
  spoiler: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  nickname: string;
  avatar: Account['avatar'];
  color: string;
  canEdit: boolean;
  canDelete: boolean;
}
export function commentContent(input: Record<string, unknown>) {
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (
    !body ||
    [...body].length > COMMENT_MAX_LENGTH ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/.test(body)
  )
    return null;
  if (
    typeof input.mood !== 'string' ||
    !Object.hasOwn(commentMoods, input.mood) ||
    typeof input.spoiler !== 'boolean'
  )
    return null;
  return { body, mood: input.mood as CommentMood, spoiler: input.spoiler };
}
export function commentPosition(
  comment: Pick<TimelineComment, 'unitId' | 'seconds'>,
  units: Unit[],
  total: number,
) {
  const unit = units.find((unit) => unit.id === comment.unitId);
  // Preserve the source timestamp when filters or runtimes change; never move a note to another scene.
  if (!unit || comment.seconds > unit.duration || total <= 0) return null;
  const position = unit.start + comment.seconds;
  return { unit, position, percent: (position / total) * 100 };
}
export function clusterComments<T extends { percent: number }>(items: T[], width: number) {
  const bubbleWidth = Math.min(width < 420 ? 128 : 156, Math.max(1, width));
  const left = (percent: number) =>
    Math.max(
      0,
      Math.min(
        width - bubbleWidth,
        9 + (Math.max(0, width - 18) * percent) / 100 - bubbleWidth / 2,
      ),
    );
  const clusters: { percent: number; left: number; width: number; items: T[] }[] = [];
  for (const item of [...items].sort((a, b) => a.percent - b.percent)) {
    const previous = clusters.at(-1),
      itemLeft = left(item.percent);
    if (previous && itemLeft < previous.left + bubbleWidth + 12) {
      previous.items.push(item);
      previous.percent =
        previous.items.reduce((sum, x) => sum + x.percent, 0) / previous.items.length;
      previous.left = left(previous.percent);
    } else
      clusters.push({ percent: item.percent, left: itemLeft, width: bubbleWidth, items: [item] });
  }
  return clusters;
}
