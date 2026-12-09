import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Public title pages only; retain aggregate facts and source URLs, never reviews.
const checkedAt = '2026-12-02';
const catalog = JSON.parse(await fs.readFile('data/catalog.json', 'utf8'));
const output = 'data/watchapedia.json';
let data = { checkedAt, ratings: {}, unmatched: [] };
try {
  data = JSON.parse(await fs.readFile(output, 'utf8'));
} catch {}
const cache = 'work/watchapedia';
await fs.mkdir(cache, { recursive: true });
const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
const plain = (s) =>
  decode(s.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
const normalize = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^마블\s+/, '')
    .replace(/클록\s*(?:앤|&)\s*대거/g, '클록대거')
    .replace(/젼/g, '전')
    .replace(/volume/g, 'vol')
    .replace(/[^\p{L}\p{N}]/gu, '');
let lastFetch = 0;
async function page(url) {
  const key = createHash('sha256').update(url).digest('hex') + '.html',
    file = path.join(cache, key);
  try {
    return await fs.readFile(file, 'utf8');
  } catch {}
  try {
    return await fs.readFile(
      path.join(cache, Buffer.from(url).toString('base64url') + '.html'),
      'utf8',
    );
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 900 - (Date.now() - lastFetch))));
  lastFetch = Date.now();
  const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (response.status === 429 || response.status === 403)
    throw new Error('SOURCE_ACCESS_STOP ' + response.status);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const html = await response.text();
  await fs.writeFile(file, html);
  return html;
}
function linkedTitles(html) {
  return [...html.matchAll(/<a\b[^>]*href="([^" ]*\/contents\/[^" ]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((m) => {
      const url = new URL(decode(m[1]), 'https://pedia.watcha.com');
      url.search = '';
      return { url: url.href, text: plain(m[2]) };
    })
    .filter((x, i, a) => a.findIndex((y) => y.url === x.url) === i);
}
function titleData(html) {
  for (const m of html.matchAll(
    /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  )) {
    try {
      const value = JSON.parse(m[1]);
      if (['Movie', 'TVSeries', 'TVSeason'].includes(value['@type'])) return value;
    } catch {}
  }
  return null;
}
const aliases = {
  'special-item47': '마블 원샷: 항목 47',
  'special-thor-hammer': '마블 원샷: 토르의 망치를 가지러 가던 길의 기묘한 사건',
  'special-agent-carter-short': '마블 원샷: 카터 요원',
};
const targets = catalog.works.filter((w) => w.status === 'released' && !data.ratings[w.id]);
data.unmatched = [];
for (const work of targets) {
  try {
    const name = aliases[work.id] || work.title;
    const html = await page('https://pedia.watcha.com/search?query=' + encodeURIComponent(name));
    const rank = (c) => {
      const title = c.text.split(/\s+(?:19|20)\d{2}\s*·?/)[0];
      return (
        (normalize(title) === normalize(name) ? 100 : 0) +
        (work.releaseDate && c.text.includes(work.releaseDate.slice(0, 4)) ? 20 : 0)
      );
    };
    const candidates = linkedTitles(html)
      .filter((c) => normalize(c.text).startsWith(normalize(name)))
      .sort((a, b) => rank(b) - rank(a));
    let found = null;
    for (const candidate of candidates.slice(0, 3)) {
      const detail = titleData(await page(candidate.url));
      if (!detail) continue;
      const sourceName = normalize(detail.name || ''),
        targetName = normalize(name);
      const sameName =
        sourceName === targetName ||
        (!/시즌\s*\d/.test(name) && sourceName === targetName + '시즌1');
      const sourceYear = Number(String(detail.datePublished || '').slice(0, 4)),
        year = Number(work.releaseDate?.slice(0, 4));
      if (!sameName || (sourceYear && year && Math.abs(sourceYear - year) > 1)) continue;
      const score = Number(detail.aggregateRating?.ratingValue),
        votes = Number(detail.aggregateRating?.ratingCount),
        scale = Number(detail.aggregateRating?.bestRating);
      if (
        !Number.isFinite(score) ||
        score <= 0 ||
        score > 5 ||
        !Number.isFinite(votes) ||
        votes <= 0 ||
        scale !== 5
      )
        continue;
      found = {
        score,
        votes,
        scope: work.episodes.length ? 'season' : 'movie',
        checkedAt,
        sourceUrl: candidate.url,
        sourceTitle: detail.name,
        sourceYear: sourceYear || null,
      };
      break;
    }
    if (found) {
      data.ratings[work.id] = found;
      console.log(work.id + ': ' + found.score + '/5 — ' + found.sourceTitle);
    } else {
      data.unmatched.push({
        id: work.id,
        title: work.title,
        candidates: candidates.map((x) => ({ url: x.url, text: x.text })),
      });
      console.log('UNMATCHED ' + work.id + ' ' + work.title);
    }
    await fs.writeFile(output, JSON.stringify(data, null, 2));
  } catch (error) {
    console.log('ERROR ' + work.id + ' ' + error.message);
    if (error.message.includes('SOURCE_ACCESS_STOP')) break;
    data.unmatched.push({ id: work.id, title: work.title, error: error.message });
  }
}
await fs.writeFile(output, JSON.stringify(data, null, 2));
console.log(
  JSON.stringify({ ratings: Object.keys(data.ratings).length, unmatched: data.unmatched.length }),
);
