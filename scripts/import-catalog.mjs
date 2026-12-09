import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
const source = path.resolve(process.argv[2] || '../marvel-data');
const project = process.cwd();
const read = async (name) => JSON.parse(await fs.readFile(path.join(source, name), 'utf8'));
const movies = (await read('movies.json')).items,
  series = (await read('series.json')).items,
  specials = await read('specials.json');
const asOf = '2026-12-01';
const officialTimeline = 'https://www.marvel.com/articles/movies/mcu-timeline-order-disney-plus';
const html = await fs.readFile(path.join(source, 'official-timeline.html'), 'utf8');
const strip = (s) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const lists = [...html.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/g)].map((m) =>
  [...m[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => strip(x[1])),
);
const titles = lists.sort((a, b) => b.length - a.length)[0] || [];
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/marvel studios one shot:?|marvel one-shot:?|marvel'?s |marvel studios'? /g, '')
    .replace(/\bthe\b/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]/g, '');
const canonicalTv = new Set([
  'daredevil',
  'jessica-jones',
  'luke-cage',
  'iron-fist',
  'defenders',
  'punisher',
]);
const ratingRows = zlib
  .gunzipSync(await fs.readFile(path.join(source, 'imdb-ratings.tsv.gz')))
  .toString('utf8')
  .split('\n');
const wanted = new Set([...movies, ...series, ...specials].map((x) => x.imdbId).filter(Boolean));
const ratings = new Map();
for (const row of ratingRows) {
  const [id, score, votes] = row.split('\t');
  if (wanted.has(id))
    ratings.set(id, { score: Number(score), votes: Number(votes), checkedAt: asOf });
}
const works = [];
const assets = [];
await fs.mkdir(path.join(project, 'public', 'posters'), { recursive: true });
async function poster(item, file) {
  if (!file) return null;
  try {
    const input = path.join(source, file),
      name = item.id + '.webp';
    await sharp(input)
      .resize({ width: 500, withoutEnlargement: true })
      .webp({ quality: 84 })
      .toFile(path.join(project, 'public', 'posters', name));
    assets.push({
      id: item.id,
      originalUrl: item.posterUrl || item.posterSourceUrl || null,
      sourceUrl: item.posterSourceUrl || item.sourceUrl,
      local: '/posters/' + name,
    });
    return '/posters/' + name;
  } catch (error) {
    console.log('Poster unavailable:', item.id, error.message);
    return null;
  }
}
function order(en, season) {
  const label = norm(en.replace(/ — Season \d+/, ''));
  let candidates = season ? [label + 's' + season, label + season] : [label];
  if (!season || season === 1) candidates.push(label);
  const match = titles.findIndex((title) => candidates.includes(norm(title)));
  return match < 0 ? null : match;
}
for (const m of movies) {
  if (m.id === 'movie-76') continue; // Unverified new-project entry from a community source.
  const released = !!m.releaseDate && m.releaseDate <= asOf;
  works.push({
    id: m.id,
    title: m.titleKo,
    originalTitle: m.titleEn,
    type: 'movie',
    collection: m.isMcu ? 'mcu' : 'connection',
    releaseDate: m.releaseDate,
    region: '미국 개봉 기준',
    runtime: m.runtimeMinutes ? m.runtimeMinutes * 60 : null,
    episodes: [],
    poster: await poster(m, m.posterFile),
    sourceUrl: m.sourceUrl,
    officialUrl: m.officialUrl,
    runtimeSource: m.runtimeSourceUrl?.includes('marvel.com')
      ? 'Marvel 공식 러닝타임'
      : m.runtimeSourceUrl?.includes('wikipedia')
        ? 'Wikipedia 표기 러닝타임'
        : 'MCUAPI 표기 러닝타임',
    phase: m.phase,
    storyOrder: order(m.titleEn),
    chronologyNote: m.isMcu ? 'Marvel 공식 타임라인' : '별도 세계관 연결 작품',
    connectionPack: m.connectionPack,
    connectionReason: m.connectionReason,
    relatedTo: m.relatedTo,
    imdbId: m.imdbId,
    rating: released && ratings.has(m.imdbId) ? { ...ratings.get(m.imdbId), scope: 'movie' } : null,
    synopsis: '',
    status: released ? 'released' : 'upcoming',
  });
}
for (const s of series) {
  const isCanon = canonicalTv.has(s.seriesId),
    collection = s.collection === 'legacy' ? (isCanon ? 'mcu' : 'connection') : s.collection;
  const entries = s.episodes.map((e) => ({
    id: e.id,
    title: e.titleKo + ' · ' + e.titleEn,
    number: e.number || 1,
    runtime: e.runtimeMinutes ? e.runtimeMinutes * 60 : null,
    releaseDate: e.releaseDate,
    sourceUrl: e.sourceUrl,
  }));
  const released = entries.filter((e) => e.releaseDate && e.releaseDate <= asOf);
  const duration =
    released.length && released.every((e) => e.runtime)
      ? released.reduce((n, e) => n + e.runtime, 0)
      : null;
  works.push({
    id: s.id,
    title: s.titleKo,
    originalTitle: s.titleEn,
    type: s.type,
    collection,
    releaseDate: s.releaseDate,
    region: '원출처 공개일 기준',
    runtime: duration,
    episodes: entries,
    poster: await poster(s, s.posterLocalPath),
    sourceUrl: s.sourceUrl,
    officialUrl: s.officialUrl,
    runtimeSource: 'TVmaze 회차별 표기 시간 · 판본/편성 차이 가능',
    phase: s.phase,
    storyOrder: order(s.titleEn.replace(/^Marvel'?s /, ''), s.season),
    chronologyNote:
      collection === 'connection' ? '공식 타임라인 밖의 연결 작품' : 'Marvel 공식 타임라인',
    connectionPack: collection === 'connection' ? 'legacy-tv' : null,
    connectionReason:
      collection === 'connection'
        ? '기존 마블 TV 세계관을 더 알아보고 싶을 때 선택하는 확장 코스입니다.'
        : isCanon
          ? '데어데블: 본 어게인과 에코의 인물 관계를 이해하는 데 도움이 되는 이전 이야기입니다.'
          : null,
    relatedTo: isCanon ? ['daredevil-born-again-s1', 'echo-s1'] : [],
    imdbId: s.imdbId,
    rating:
      s.status === 'released' && ratings.has(s.imdbId)
        ? { ...ratings.get(s.imdbId), scope: 'series' }
        : null,
    synopsis: '',
    status: s.status,
  });
}
for (const s of specials) {
  s.poster = await poster(s, s.poster);
  s.storyOrder = order(s.originalTitle);
  s.rating = ratings.has(s.imdbId) ? { ...ratings.get(s.imdbId), scope: 'movie' } : null;
  works.push(s);
}
// Only place cross-universe connections relative to the selected MCU destination.
for (const w of works.filter((x) => x.collection === 'connection' && x.relatedTo.length)) {
  const target = works.find((x) => x.id === w.relatedTo[0]);
  if (target?.storyOrder != null) {
    const peers = works
      .filter((x) => x.connectionPack === w.connectionPack)
      .sort((a, b) => (a.releaseDate || '').localeCompare(b.releaseDate || ''));
    w.storyOrder = target.storyOrder - 0.9 + peers.findIndex((x) => x.id === w.id) / 100;
  }
}
const sources = [
  {
    name: 'Marvel',
    url: officialTimeline,
    note: '공식 작품 정보·포스터·세계관 시간순. 목록 밖 작품은 별도 배치.',
  },
  {
    name: 'TVmaze',
    url: 'https://www.tvmaze.com/api#licensing',
    note: '시즌·회차·포스터 데이터. CC BY-SA. 회차 러닝타임은 출처 표기값.',
  },
  {
    name: 'IMDb',
    url: 'https://developer.imdb.com/non-commercial-datasets/',
    note: '공식 title.ratings 데이터셋 기반 평점 스냅샷.',
  },
  {
    name: 'MCUAPI',
    url: 'https://github.com/AugustoMarcelo/mcuapi',
    note: '영화 식별자와 보조 메타데이터. 공식 자료가 있으면 우선 적용.',
  },
  {
    name: 'Wikipedia',
    url: 'https://en.wikipedia.org/wiki/Marvel_Cinematic_Universe',
    note: '일부 영화·스페셜 러닝타임 및 포스터 출처.',
  },
];
for (const w of works) {
  const asset = assets.find((a) => a.id === w.id);
  if (asset) w.posterSourceUrl = asset.sourceUrl;
}
await fs.mkdir(path.join(project, 'data'), { recursive: true });
await fs.writeFile(
  path.join(project, 'data', 'catalog.json'),
  JSON.stringify({ asOf, works, sources }, null, 2),
);
await fs.writeFile(
  path.join(project, 'data', 'asset-sources.json'),
  JSON.stringify(assets, null, 2),
);
await fs.writeFile(
  path.join(project, 'data', 'official-timeline.json'),
  JSON.stringify({ asOf, source: officialTimeline, titles }, null, 2),
);
console.log(
  JSON.stringify(
    {
      works: works.length,
      posters: assets.length,
      ratings: works.filter((w) => w.rating).length,
      storyOrder: works.filter((w) => w.storyOrder !== null).length,
      officialTimeline: titles.length,
      unknownRuntime: works.filter((w) => w.status === 'released' && !w.runtime).map((w) => w.id),
      upcoming: works.filter((w) => w.status === 'upcoming').map((w) => w.id),
    },
    null,
    2,
  ),
);
