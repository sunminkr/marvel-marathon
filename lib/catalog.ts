import raw from '../data/catalog.json';
import watcha from '../data/watchapedia.json';
import type { Work } from './timeline';
const watchaRatings = watcha.ratings as Record<string, NonNullable<Work['watchapedia']>>;
export const catalog = {
  ...raw,
  works: raw.works.map((work) => ({
    ...work,
    watchapedia: watchaRatings[work.id] || null,
  })) as Work[],
  sources: [
    ...raw.sources,
    {
      name: '왓챠피디아',
      url: 'https://pedia.watcha.com',
      note: `공개 작품 페이지의 평균 별점·평가 수. 5점 만점, 시즌별 평가. ${watcha.checkedAt} 확인 스냅샷.`,
    },
  ],
};
