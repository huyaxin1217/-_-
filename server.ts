import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const ALLOWED_GENRES = ['科幻', '剧情', '悬疑', '动画', '历史', '爱情', '犯罪', '音乐'];
const ALLOWED_THEMES = [
  '时间与记忆',
  '文明与宇宙',
  '自由与救赎',
  '现实与虚构',
  '爱与孤独',
  '成长与纯真',
  '时代与命运',
  '东方美学',
];
const ALLOWED_MOODS = ['宏大史诗', '温暖治愈', '沉郁哲思', '怀旧诗意', '紧张悬疑', '冷峻克制'];

const ALLOWED_RELATIONS = [
  'ADAPTED_FROM',
  'HAS_SOUNDTRACK',
  'INSPIRED_BY',
  'DIRECTED_BY',
  'WRITTEN_BY',
  'COMPOSED_BY',
  'ACTED_IN',
];

type EnrichProvider = 'Wikidata公开库' | 'OpenLibrary公开库' | 'MusicBrainz公开库' | 'DeepSeek兜底';

interface GroundedSource {
  url: string;
  title?: string;
}

interface EnrichedRelationItem {
  relation: string;
  direction: 'out' | 'in';
  weight?: number;
  evidence?: string;
  entity: {
    name: string;
    enName?: string;
    type: 'Movie' | 'Book' | 'Music' | 'Person';
    year?: number;
    rating?: number;
    country?: string;
    role?: string;
    description?: string;
  };
}

interface EnrichedPayload {
  primary: {
    name: string;
    enName?: string;
    type: 'Movie' | 'Book' | 'Music' | 'Person';
    year?: number;
    rating?: number;
    duration?: number;
    country?: string;
    role?: string;
    description?: string;
  };
  genres: string[];
  themes: string[];
  moods: string[];
  related: EnrichedRelationItem[];
  sources: GroundedSource[];
  provider: EnrichProvider;
}

// In-memory cache to avoid redundant remote lookups within a session
const enrichCache = new Map<string, { ts: number; payload: EnrichedPayload }>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours

const HTTP_HEADERS = {
  'User-Agent': 'CineGraphKG/1.0 (https://example.org; academic cross-domain KG prototype)',
  Accept: 'application/json',
};

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...HTTP_HEADERS, ...(init.headers || {}) },
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Ontology tag mapping (maps public KB genres/subjects/descriptions -> schema)
// ---------------------------------------------------------------------------
const GENRE_KEYWORDS: Record<string, string[]> = {
  科幻: ['科幻', 'science fiction', 'sci-fi', 'space opera', 'cyberpunk', 'dystopia', 'time travel', '太空', '宇宙', '赛博', '未来'],
  悬疑: ['悬疑', 'thriller', 'mystery', 'suspense', 'detective', 'noir', '推理', '惊悚', '侦探', '心理'],
  动画: ['动画', 'animated', 'animation', 'anime', '动漫', '吉卜力', '皮克斯'],
  剧情: ['剧情', 'drama', 'biographical', 'slice of life', '传记', '文艺', '家庭', '成长'],
  历史: ['历史', 'history', 'historical', 'war', 'period', 'epic', '战争', '年代', '史诗', '古装'],
  爱情: ['爱情', 'romance', 'romantic', 'love', 'melodrama', '浪漫', '纯爱', '恋爱'],
  犯罪: ['犯罪', 'crime', 'gangster', 'heist', 'mafia', 'police', '黑帮', '罪案', '监狱'],
  音乐: ['音乐', 'music', 'musical', 'soundtrack', 'film score', 'symphony', 'piano', '原声', '配乐', '钢琴', '歌剧', '摇滚'],
};

const THEME_KEYWORDS: Record<string, string[]> = {
  时间与记忆: ['time', 'memory', 'temporal', 'nostalgia', 'past', 'timeline', '时间', '记忆', '时空', '回忆', '穿越', '岁月'],
  文明与宇宙: ['space', 'universe', 'cosmos', 'civilization', 'alien', 'planet', 'astronomy', 'galaxy', '宇宙', '文明', '星空', '外星', '人类'],
  自由与救赎: ['freedom', 'redemption', 'prison', 'escape', 'justice', 'hope', 'rebellion', 'liberty', '自由', '救赎', '希望', '反抗', '逃离'],
  现实与虚构: ['reality', 'dream', 'simulation', 'dystopia', 'identity', 'illusion', 'virtual', 'android', 'ai', '现实', '虚构', '梦境', '真伪', '身份', '人工'],
  爱与孤独: ['love', 'loneliness', 'solitude', 'grief', 'loss', 'longing', 'isolation', '爱', '孤独', '寂寞', '暗恋', '遗憾', '离别'],
  成长与纯真: ['coming-of-age', 'childhood', 'youth', 'innocence', 'growing up', 'school', '成长', '纯真', '童年', '青春', '少年'],
  时代与命运: ['fate', 'destiny', 'era', 'empire', 'family', 'dynasty', 'revolution', 'war', '命运', '时代', '宿命', '家族', '历史', '沉浮'],
  东方美学: ['china', 'chinese', 'japan', 'japanese', 'hong kong', 'asia', 'martial arts', 'wuxia', 'zen', '中国', '日本', '香港', '东方', '武侠', '禅', '诗意'],
};

const MOOD_KEYWORDS: Record<string, string[]> = {
  宏大史诗: ['epic', 'grand', 'blockbuster', 'war', 'space opera', '史诗', '宏大', '壮阔', '震撼', '战争'],
  温暖治愈: ['heartwarming', 'healing', 'warm', 'gentle', 'comedy', 'family', '治愈', '温暖', '温情', '轻松', '感动'],
  沉郁哲思: ['philosophical', 'melancholy', 'existential', 'tragedy', 'psychological', '哲思', '哲学', '深刻', '压抑', '存在', '思考'],
  怀旧诗意: ['nostalgic', 'poetic', 'lyrical', 'romantic', 'vintage', '怀旧', '诗意', '唯美', '浪漫', '复古'],
  紧张悬疑: ['suspense', 'thriller', 'mystery', 'intense', 'crime', '紧张', '悬疑', '烧脑', '惊悚', '刺激'],
  冷峻克制: ['minimalist', 'neo-noir', 'cold', 'restrained', 'art house', '冷峻', '克制', '疏离', '安静'],
};

function mapTextToTags(textParts: string[], dict: Record<string, string[]>): string[] {
  const haystack = textParts.join(' ').toLowerCase();
  if (!haystack.trim()) return [];
  const hits: string[] = [];
  for (const [label, keywords] of Object.entries(dict)) {
    if (keywords.some((kw) => haystack.includes(kw.toLowerCase()))) {
      hits.push(label);
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Sanitizers & JSON helpers
// ---------------------------------------------------------------------------
function parseJsonLoose<T>(rawText: string | undefined): T {
  if (!rawText || !rawText.trim()) {
    throw new Error('模型未返回有效内容');
  }
  let text = rawText.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    text = fence[1].trim();
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const objStart = text.indexOf('{');
    const objEnd = text.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      return JSON.parse(text.slice(objStart, objEnd + 1)) as T;
    }
    throw new Error('返回结果 JSON 解析失败');
  }
}

function sanitizeTags(list: unknown, allowed: string[]): string[] {
  if (!Array.isArray(list)) return [];
  return Array.from(
    new Set(list.filter((item): item is string => typeof item === 'string' && allowed.includes(item)))
  );
}

function sanitizeEntityType(val: unknown): 'Movie' | 'Book' | 'Music' | 'Person' {
  if (val === 'Movie' || val === 'Book' || val === 'Music' || val === 'Person') return val;
  return 'Movie';
}

function sanitizeEnriched(
  raw: Record<string, unknown>,
  sources: GroundedSource[],
  provider: EnrichProvider
): EnrichedPayload {
  const p = (raw.primary ?? {}) as Record<string, unknown>;
  const primaryType = sanitizeEntityType(p.type);
  const yearNum = Number(p.year);
  const ratingNum = Number(p.rating);
  const durNum = Number(p.duration);

  const relRaw = Array.isArray(raw.related) ? raw.related : [];
  const related: EnrichedRelationItem[] = [];
  for (const r of relRaw as Array<Record<string, unknown>>) {
    const ent = (r?.entity ?? {}) as Record<string, unknown>;
    if (!ent.name || typeof ent.name !== 'string') continue;
    const relType =
      typeof r.relation === 'string' && ALLOWED_RELATIONS.includes(r.relation)
        ? r.relation
        : 'INSPIRED_BY';
    const eYear = Number(ent.year);
    const eRating = Number(ent.rating);
    related.push({
      relation: relType,
      direction: r.direction === 'in' ? 'in' : 'out',
      weight: typeof r.weight === 'number' ? Math.max(0.4, Math.min(1, r.weight)) : 0.9,
      evidence: typeof r.evidence === 'string' ? r.evidence.slice(0, 80) : undefined,
      entity: {
        name: ent.name.trim(),
        enName: typeof ent.enName === 'string' ? ent.enName.trim() : undefined,
        type: sanitizeEntityType(ent.type),
        year: Number.isFinite(eYear) && eYear >= 1000 && eYear <= 2026 ? Math.round(eYear) : undefined,
        rating:
          Number.isFinite(eRating) && eRating >= 0 && eRating <= 10
            ? Number(eRating.toFixed(1))
            : undefined,
        country: typeof ent.country === 'string' ? ent.country.trim() : undefined,
        role: typeof ent.role === 'string' ? ent.role.trim() : undefined,
        description:
          typeof ent.description === 'string' ? ent.description.trim().slice(0, 120) : undefined,
      },
    });
  }

  return {
    primary: {
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '未知实体',
      enName: typeof p.enName === 'string' ? p.enName.trim() : undefined,
      type: primaryType,
      year:
        Number.isFinite(yearNum) && yearNum >= 1000 && yearNum <= 2026
          ? Math.round(yearNum)
          : undefined,
      rating:
        Number.isFinite(ratingNum) && ratingNum >= 0 && ratingNum <= 10
          ? Number(ratingNum.toFixed(1))
          : 8.0,
      duration: Number.isFinite(durNum) && durNum > 0 ? Math.round(durNum) : undefined,
      country: typeof p.country === 'string' ? p.country.trim() : undefined,
      role: typeof p.role === 'string' ? p.role.trim() : undefined,
      description:
        typeof p.description === 'string' ? p.description.trim().slice(0, 160) : undefined,
    },
    genres: sanitizeTags(raw.genres, ALLOWED_GENRES),
    themes: sanitizeTags(raw.themes, ALLOWED_THEMES),
    moods: sanitizeTags(raw.moods, ALLOWED_MOODS),
    related: related.slice(0, 6),
    sources,
    provider,
  };
}

// ---------------------------------------------------------------------------
// Tier 2A: Wikidata public knowledge graph lookup (no API key required)
// ---------------------------------------------------------------------------
const WD_MOVIE_TYPES = new Set([
  'Q11424', 'Q24869', 'Q202866', 'Q506240', 'Q24862', 'Q93204', 'Q5398426', 'Q1107', 'Q226730', 'Q21191270',
]);
const WD_BOOK_TYPES = new Set([
  'Q7725634', 'Q571', 'Q8261', 'Q49084', 'Q47461344', 'Q1004', 'Q21198342', 'Q747381', 'Q1667921', 'Q25379',
]);
const WD_MUSIC_TYPES = new Set([
  'Q7302866', 'Q7366', 'Q105543609', 'Q207628', 'Q482994', 'Q134556', 'Q2188189', 'Q2467461',
  'Q217787', 'Q169930', 'Q208569', 'Q193977', 'Q1350189', 'Q1920219', 'Q55850593', 'Q1848431',
  'Q1706163', 'Q2031291',
]);
const WD_PERSON_TYPES = new Set(['Q5']);

interface WikidataEntity {
  id: string;
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
}

function getWdLabel(ent: WikidataEntity | undefined, preferZh = true): string | undefined {
  if (!ent?.labels) return undefined;
  const order = preferZh ? ['zh-cn', 'zh-hans', 'zh', 'zh-hant', 'en'] : ['en', 'zh-cn', 'zh-hans', 'zh'];
  for (const lang of order) {
    if (ent.labels[lang]?.value) return ent.labels[lang].value;
  }
  const first = Object.values(ent.labels)[0];
  return first?.value;
}

function getWdDesc(ent: WikidataEntity | undefined): string | undefined {
  if (!ent?.descriptions) return undefined;
  for (const lang of ['zh-cn', 'zh-hans', 'zh', 'en']) {
    if (ent.descriptions[lang]?.value) return ent.descriptions[lang].value;
  }
  return undefined;
}

function getWdClaimQids(ent: WikidataEntity, prop: string, limit = 4): string[] {
  const list = ent.claims?.[prop];
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const c of list) {
    const val = c?.mainsnak?.datavalue?.value as { id?: string } | undefined;
    if (val?.id && val.id.startsWith('Q') && !out.includes(val.id)) {
      out.push(val.id);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function getWdYear(ent: WikidataEntity, props: string[]): number | undefined {
  for (const prop of props) {
    const list = ent.claims?.[prop];
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      const val = c?.mainsnak?.datavalue?.value as { time?: string } | undefined;
      if (typeof val?.time === 'string') {
        const m = val.time.match(/^[+-]?(\d{4})-/);
        if (m) {
          const y = Number(m[1]);
          if (y >= 1000 && y <= 2026) return y;
        }
      }
    }
  }
  return undefined;
}

function getWdDuration(ent: WikidataEntity): number | undefined {
  const list = ent.claims?.P2047;
  if (!Array.isArray(list)) return undefined;
  const val = list[0]?.mainsnak?.datavalue?.value as { amount?: string } | undefined;
  if (!val?.amount) return undefined;
  const num = Math.abs(Number(val.amount));
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

function classifyWikidataEntity(ent: WikidataEntity): 'Movie' | 'Book' | 'Music' | 'Person' | null {
  const p31 = getWdClaimQids(ent, 'P31', 12);
  if (p31.some((id) => WD_MOVIE_TYPES.has(id))) return 'Movie';
  if (p31.some((id) => WD_BOOK_TYPES.has(id))) return 'Book';
  if (p31.some((id) => WD_MUSIC_TYPES.has(id))) return 'Music';
  if (p31.some((id) => WD_PERSON_TYPES.has(id))) return 'Person';

  // Fallback on description keywords when P31 uses a niche subtype
  const desc = (getWdDesc(ent) || '').toLowerCase();
  if (/电影|影片|film|movie|动画片|纪录片|电视剧/.test(desc)) return 'Movie';
  if (/小说|书籍|图书|文学|漫画|novel|book|manga|short story/.test(desc)) return 'Book';
  if (/歌曲|专辑|单曲|配乐|原声|音乐|乐曲|钢琴曲|交响曲|插曲|主题曲|片尾曲|song|album|soundtrack|score|single|track|recording|composition|symphony|prelude|nocturne|\bost\b/.test(desc)) return 'Music';
  if (/导演|演员|作家|作曲|歌手|音乐家|director|actor|writer|composer|author|novelist|singer/.test(desc)) return 'Person';
  return null;
}

async function fetchWdEntities(ids: string[]): Promise<Record<string, WikidataEntity>> {
  const unique = Array.from(new Set(ids)).filter((id) => /^Q\d+$/.test(id)).slice(0, 50);
  if (unique.length === 0) return {};
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${unique.join('|')}&props=labels|descriptions|claims&languages=zh-cn|zh-hans|zh|en&format=json`;
  const data = await fetchJsonWithTimeout<{ entities?: Record<string, WikidataEntity> }>(url, {}, 10000);
  return data.entities || {};
}

async function searchWikidataIds(query: string, lang: 'zh' | 'en', limit = 6): Promise<string[]> {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=${lang}&uselang=zh&format=json&limit=${limit}`;
  const data = await fetchJsonWithTimeout<{ search?: Array<{ id?: string }> }>(url, {}, 9000);
  return (data.search || []).map((s) => s.id).filter((id): id is string => Boolean(id));
}

async function buildWikidataPayload(
  ent: WikidataEntity,
  eType: 'Movie' | 'Book' | 'Music' | 'Person',
  fallbackQuery: string
): Promise<EnrichedPayload> {
  const directorIds = getWdClaimQids(ent, 'P57', 2);
  const authorIds = getWdClaimQids(ent, 'P50', 2);
  const composerIds = getWdClaimQids(ent, 'P86', 2);
  const performerIds = eType === 'Music' ? getWdClaimQids(ent, 'P175', 2) : [];
  const castIds = getWdClaimQids(ent, 'P161', 2);
  const basedOnIds = getWdClaimQids(ent, 'P144', 2);
  const soundtrackIds = eType === 'Movie' ? getWdClaimQids(ent, 'P406', 1) : [];
  const notableWorkIds = eType === 'Person' ? getWdClaimQids(ent, 'P800', 3) : [];
  const genreIds = getWdClaimQids(ent, 'P136', 4);
  const subjectIds = getWdClaimQids(ent, 'P921', 4);
  const countryIds = getWdClaimQids(ent, eType === 'Person' ? 'P27' : 'P495', 2);
  const occIds = eType === 'Person' ? getWdClaimQids(ent, 'P106', 2) : [];

  const linkedEntities = await fetchWdEntities([
    ...directorIds,
    ...authorIds,
    ...composerIds,
    ...performerIds,
    ...castIds,
    ...basedOnIds,
    ...soundtrackIds,
    ...notableWorkIds,
    ...genreIds,
    ...subjectIds,
    ...countryIds,
    ...occIds,
  ]);

  const related: EnrichedRelationItem[] = [];
  const seenRelNames = new Set<string>();

  const pushLinked = (
    qid: string,
    relation: string,
    direction: 'out' | 'in',
    fallbackType: 'Movie' | 'Book' | 'Music' | 'Person',
    weight: number,
    evidence: string,
    role?: string
  ) => {
    const target = linkedEntities[qid];
    if (!target) return;
    const name = getWdLabel(target, true);
    if (!name || seenRelNames.has(`${relation}:${name}`)) return;
    seenRelNames.add(`${relation}:${name}`);
    const detectedType = classifyWikidataEntity(target) || fallbackType;
    related.push({
      relation,
      direction,
      weight,
      evidence,
      entity: {
        name,
        enName: getWdLabel(target, false),
        type: detectedType,
        year: getWdYear(target, ['P577', 'P580', 'P569']),
        role,
        description: getWdDesc(target),
      },
    });
  };

  for (const id of directorIds) pushLinked(id, 'DIRECTED_BY', 'out', 'Person', 0.92, 'Wikidata P57 导演', '导演');
  for (const id of authorIds) pushLinked(id, 'WRITTEN_BY', 'out', 'Person', 0.92, 'Wikidata P50 作者', '作家');
  for (const id of composerIds) pushLinked(id, 'COMPOSED_BY', 'out', 'Person', 0.92, 'Wikidata P86 作曲', '作曲家');
  for (const id of performerIds) pushLinked(id, 'COMPOSED_BY', 'out', 'Person', 0.88, 'Wikidata P175 演奏/演唱', '音乐人');
  for (const id of basedOnIds) {
    const target = linkedEntities[id];
    const tType = target ? classifyWikidataEntity(target) : null;
    const rel = eType === 'Movie' && tType === 'Book' ? 'ADAPTED_FROM' : 'INSPIRED_BY';
    pushLinked(id, rel, 'out', tType || 'Book', 0.95, 'Wikidata P144 改编/蓝本');
  }
  for (const id of soundtrackIds) pushLinked(id, 'HAS_SOUNDTRACK', 'out', 'Music', 0.93, 'Wikidata P406 原声配乐');
  for (const id of castIds) pushLinked(id, 'ACTED_IN', 'out', 'Person', 0.82, 'Wikidata P161 主演', '演员');
  for (const id of notableWorkIds) {
    const target = linkedEntities[id];
    const tType = target ? classifyWikidataEntity(target) : null;
    const occText = occIds.map((oid) => getWdLabel(linkedEntities[oid], true) || '').join(' ');
    const rel = /作曲|音乐/.test(occText)
      ? 'COMPOSED_BY'
      : /作家|作者|小说/.test(occText)
        ? 'WRITTEN_BY'
        : /导演/.test(occText)
          ? 'DIRECTED_BY'
          : 'ACTED_IN';
    pushLinked(id, rel, 'in', tType || 'Movie', 0.9, 'Wikidata P800 代表作');
  }

  const genreTextParts = [
    ...genreIds.map((id) => getWdLabel(linkedEntities[id], true) || ''),
    ...genreIds.map((id) => getWdLabel(linkedEntities[id], false) || ''),
    getWdDesc(ent) || '',
    ...subjectIds.map((id) => getWdLabel(linkedEntities[id], true) || ''),
    ...subjectIds.map((id) => getWdLabel(linkedEntities[id], false) || ''),
  ];

  const mappedGenres = mapTextToTags(genreTextParts, GENRE_KEYWORDS);
  if (eType === 'Music' && !mappedGenres.includes('音乐')) mappedGenres.push('音乐');
  const mappedThemes = mapTextToTags(genreTextParts, THEME_KEYWORDS);
  const mappedMoods = mapTextToTags(genreTextParts, MOOD_KEYWORDS);

  const primaryName = getWdLabel(ent, true) || fallbackQuery;
  const primaryEnName = getWdLabel(ent, false);
  const country = countryIds.map((id) => getWdLabel(linkedEntities[id], true)).filter(Boolean).join('/');
  const role = occIds.map((id) => getWdLabel(linkedEntities[id], true)).filter(Boolean).slice(0, 2).join('/');

  return {
    primary: {
      name: primaryName,
      enName: primaryEnName && primaryEnName !== primaryName ? primaryEnName : undefined,
      type: eType,
      year: getWdYear(ent, ['P577', 'P580', 'P569']),
      rating: 8.0,
      duration: getWdDuration(ent),
      country: country || undefined,
      role: role || undefined,
      description: getWdDesc(ent),
    },
    genres: mappedGenres,
    themes: mappedThemes,
    moods: mappedMoods,
    related: related.slice(0, 6),
    sources: [
      {
        url: `https://www.wikidata.org/wiki/${ent.id}`,
        title: `Wikidata · ${ent.id}`,
      },
    ],
    provider: 'Wikidata公开库',
  };
}

async function queryWikidataById(qid: string, typeHint: string): Promise<EnrichedPayload | null> {
  if (!/^Q\d+$/.test(qid)) return null;
  const entities = await fetchWdEntities([qid]);
  const ent = entities[qid];
  if (!ent) return null;
  const eType =
    classifyWikidataEntity(ent) ||
    (typeHint === 'Movie' || typeHint === 'Book' || typeHint === 'Music' || typeHint === 'Person'
      ? typeHint
      : 'Movie');
  return buildWikidataPayload(ent, eType, qid);
}

interface RemoteEntityCandidate {
  id: string;
  wikidataId?: string;
  musicbrainzId?: string;
  source: 'Wikidata公开库' | 'OpenLibrary公开库' | 'MusicBrainz公开库';
  name: string;
  enName?: string;
  type: 'Movie' | 'Book' | 'Music' | 'Person';
  year?: number;
  country?: string;
  creatorHint?: string;
  description?: string;
  url?: string;
}

async function searchWikidataCandidates(
  query: string,
  typeHint: string,
  limit = 6
): Promise<RemoteEntityCandidate[]> {
  const isAsciiOnly = /^[\x00-\x7F]+$/.test(query);
  const searchLimit = typeHint === 'Music' ? 16 : 10;
  let ids = await searchWikidataIds(query, isAsciiOnly ? 'en' : 'zh', searchLimit);
  if (ids.length < (typeHint === 'Music' ? 8 : 4)) {
    const extra = await searchWikidataIds(query, isAsciiOnly ? 'zh' : 'en', 8);
    ids = Array.from(new Set([...ids, ...extra]));
  }
  if (ids.length === 0) return [];

  const entities = await fetchWdEntities(ids.slice(0, typeHint === 'Music' ? 18 : 12));
  const creatorAndCountryQids: string[] = [];
  const valid: Array<{ ent: WikidataEntity; eType: 'Movie' | 'Book' | 'Music' | 'Person'; score: number }> = [];
  const qLower = query.trim().toLowerCase();

  for (const id of ids) {
    const ent = entities[id];
    if (!ent) continue;
    const eType = classifyWikidataEntity(ent);
    if (!eType) continue;
    if (typeHint !== 'ALL' && eType !== typeHint) continue;

    let score = 10;
    const labelZh = (getWdLabel(ent, true) || '').toLowerCase();
    const labelEn = (getWdLabel(ent, false) || '').toLowerCase();
    if (labelZh === qLower || labelEn === qLower) score += 28;
    else if (labelZh.includes(qLower) || labelEn.includes(qLower)) score += 12;

    score +=
      getWdClaimQids(ent, 'P57', 1).length * 5 +
      getWdClaimQids(ent, 'P50', 1).length * 5 +
      getWdClaimQids(ent, 'P86', 1).length * 5 +
      getWdClaimQids(ent, 'P175', 1).length * 4 +
      getWdClaimQids(ent, 'P144', 1).length * 4 +
      getWdClaimQids(ent, 'P800', 1).length * 3;
    if (getWdDesc(ent)) score += 3;

    valid.push({ ent, eType, score });
    creatorAndCountryQids.push(
      ...getWdClaimQids(ent, 'P57', 1),
      ...getWdClaimQids(ent, 'P50', 1),
      ...getWdClaimQids(ent, 'P86', 1),
      ...getWdClaimQids(ent, 'P175', 1),
      ...getWdClaimQids(ent, eType === 'Person' ? 'P27' : 'P495', 1)
    );
  }

  valid.sort((a, b) => b.score - a.score);
  const top = valid.slice(0, limit);
  const linked = await fetchWdEntities(creatorAndCountryQids);

  return top.map(({ ent, eType }) => {
    const creatorIds =
      eType === 'Movie'
        ? getWdClaimQids(ent, 'P57', 1)
        : eType === 'Book'
          ? getWdClaimQids(ent, 'P50', 1)
          : eType === 'Music'
            ? [...getWdClaimQids(ent, 'P86', 1), ...getWdClaimQids(ent, 'P175', 1)].slice(0, 1)
            : [];
    const creatorHint = creatorIds.map((id) => getWdLabel(linked[id], true)).filter(Boolean)[0];
    const country = getWdClaimQids(ent, eType === 'Person' ? 'P27' : 'P495', 1)
      .map((id) => getWdLabel(linked[id], true))
      .filter(Boolean)[0];
    const name = getWdLabel(ent, true) || query;
    const enName = getWdLabel(ent, false);
    return {
      id: `wd:${ent.id}`,
      wikidataId: ent.id,
      source: 'Wikidata公开库',
      name,
      enName: enName && enName !== name ? enName : undefined,
      type: eType,
      year: getWdYear(ent, ['P577', 'P580', 'P569']),
      country,
      creatorHint,
      description: getWdDesc(ent),
      url: `https://www.wikidata.org/wiki/${ent.id}`,
    };
  });
}

async function queryWikidataEntity(
  query: string,
  typeHint: string
): Promise<EnrichedPayload | null> {
  const candidates = await searchWikidataCandidates(query, typeHint, 3);
  const best = candidates[0];
  if (!best || !best.wikidataId) return null;
  return queryWikidataById(best.wikidataId, typeHint);
}

// ---------------------------------------------------------------------------
// Tier 2B: OpenLibrary public book API (no API key required)
// ---------------------------------------------------------------------------
interface OpenLibraryDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  subject?: string[];
  number_of_pages_median?: number;
  ratings_average?: number;
  language?: string[];
}

async function queryOpenLibraryBook(query: string): Promise<EnrichedPayload | null> {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=3`;
  const data = await fetchJsonWithTimeout<{ docs?: OpenLibraryDoc[] }>(url, {}, 9000);
  const doc = (data.docs || []).find((d) => Boolean(d.title));
  if (!doc || !doc.title) return null;

  const subjects = (doc.subject || []).slice(0, 20);
  const genres = mapTextToTags([doc.title, ...subjects], GENRE_KEYWORDS);
  if (genres.length === 0) genres.push('剧情');
  const themes = mapTextToTags([doc.title, ...subjects], THEME_KEYWORDS);
  const moods = mapTextToTags([doc.title, ...subjects], MOOD_KEYWORDS);

  const related: EnrichedRelationItem[] = (doc.author_name || []).slice(0, 2).map((author) => ({
    relation: 'WRITTEN_BY',
    direction: 'out',
    weight: 0.92,
    evidence: 'OpenLibrary 作者记录',
    entity: {
      name: author,
      type: 'Person',
      role: '作家',
    },
  }));

  const ratingNormalized =
    typeof doc.ratings_average === 'number' && doc.ratings_average > 0
      ? Number(Math.min(10, doc.ratings_average * 2).toFixed(1))
      : 8.0;

  return {
    primary: {
      name: query.trim(),
      enName: doc.title,
      type: 'Book',
      year: doc.first_publish_year,
      rating: ratingNormalized,
      duration: doc.number_of_pages_median,
      description: subjects.length > 0 ? `主题词：${subjects.slice(0, 5).join('、')}` : undefined,
    },
    genres,
    themes,
    moods,
    related,
    sources: doc.key
      ? [{ url: `https://openlibrary.org${doc.key}`, title: `OpenLibrary · ${doc.title}` }]
      : [],
    provider: 'OpenLibrary公开库',
  };
}

// ---------------------------------------------------------------------------
// Tier 2C: MusicBrainz public music API (no API key required)
// ---------------------------------------------------------------------------
const MB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface MusicBrainzArtistCredit {
  name?: string;
  artist?: {
    id?: string;
    name?: string;
    country?: string;
    disambiguation?: string;
  };
}

interface MusicBrainzRelease {
  title?: string;
  date?: string;
  country?: string;
}

interface MusicBrainzTag {
  name?: string;
  count?: number;
}

interface MusicBrainzRecording {
  id?: string;
  title?: string;
  length?: number;
  'first-release-date'?: string;
  'artist-credit'?: MusicBrainzArtistCredit[];
  releases?: MusicBrainzRelease[];
  tags?: MusicBrainzTag[];
  disambiguation?: string;
  score?: number;
}

function parseMbYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const m = dateStr.match(/^(\d{4})/);
  if (!m) return undefined;
  const y = Number(m[1]);
  return y >= 1000 && y <= 2026 ? y : undefined;
}

function buildMusicBrainzPayload(rec: MusicBrainzRecording, fallbackQuery: string): EnrichedPayload {
  const title = rec.title?.trim() || fallbackQuery.trim();
  const artists = (rec['artist-credit'] || [])
    .map((ac) => ({
      name: (ac.artist?.name || ac.name || '').trim(),
      country: ac.artist?.country?.trim(),
      disambiguation: ac.artist?.disambiguation?.trim(),
    }))
    .filter((a) => Boolean(a.name));

  const seenArtists = new Set<string>();
  const related: EnrichedRelationItem[] = [];
  for (const a of artists) {
    const key = a.name.toLowerCase();
    if (seenArtists.has(key)) continue;
    seenArtists.add(key);
    related.push({
      relation: 'COMPOSED_BY',
      direction: 'out',
      weight: 0.9,
      evidence: 'MusicBrainz 演唱/创作记录',
      entity: {
        name: a.name,
        type: 'Person',
        country: a.country,
        role: '音乐人',
        description: a.disambiguation || undefined,
      },
    });
    if (related.length >= 3) break;
  }

  const firstRelease = (rec.releases || []).find((r) => Boolean(r.title));
  const year = parseMbYear(rec['first-release-date']) ?? parseMbYear(firstRelease?.date);
  const tagNames = (rec.tags || [])
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .slice(0, 12)
    .map((t) => t.name || '')
    .filter(Boolean);

  const textParts = [title, rec.disambiguation || '', firstRelease?.title || '', ...tagNames];
  const genres = mapTextToTags(textParts, GENRE_KEYWORDS);
  if (!genres.includes('音乐')) genres.push('音乐');
  const themes = mapTextToTags(textParts, THEME_KEYWORDS);
  const moods = mapTextToTags(textParts, MOOD_KEYWORDS);

  const descParts: string[] = [];
  if (artists.length > 0) descParts.push(`音乐人：${artists.slice(0, 2).map((a) => a.name).join(' / ')}`);
  if (firstRelease?.title) descParts.push(`收录于《${firstRelease.title}》`);
  if (rec.disambiguation) descParts.push(rec.disambiguation);

  return {
    primary: {
      name: title,
      enName: title !== fallbackQuery.trim() && /^[\x00-\x7F\s'’\-().,!?&]+$/.test(title) ? title : undefined,
      type: 'Music',
      year,
      rating: 8.0,
      duration: typeof rec.length === 'number' && rec.length > 0 ? Math.round(rec.length / 1000) : undefined,
      country: firstRelease?.country || artists[0]?.country || undefined,
      description: descParts.length > 0 ? descParts.join(' · ') : undefined,
    },
    genres,
    themes,
    moods,
    related,
    sources: rec.id
      ? [{ url: `https://musicbrainz.org/recording/${rec.id}`, title: `MusicBrainz · ${title}` }]
      : [],
    provider: 'MusicBrainz公开库',
  };
}

async function searchMusicBrainzCandidates(
  query: string,
  limit = 6
): Promise<RemoteEntityCandidate[]> {
  const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json&limit=${Math.max(limit * 2, 10)}`;
  const data = await fetchJsonWithTimeout<{ recordings?: MusicBrainzRecording[] }>(url, {}, 9000);
  const seenKeys = new Set<string>();
  const out: RemoteEntityCandidate[] = [];

  for (const rec of data.recordings || []) {
    if (!rec.id || !MB_UUID_RE.test(rec.id) || !rec.title) continue;
    const creatorHint = (rec['artist-credit'] || [])
      .map((ac) => ac.artist?.name || ac.name || '')
      .filter(Boolean)
      .slice(0, 2)
      .join(' / ');
    const firstRelease = (rec.releases || []).find((r) => Boolean(r.title));
    const year = parseMbYear(rec['first-release-date']) ?? parseMbYear(firstRelease?.date);

    // Deduplicate identical live/re-release duplicates of the same title + artist + year
    const dedupKey = `${rec.title.trim().toLowerCase()}::${creatorHint.toLowerCase()}::${year || ''}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const descParts: string[] = [];
    if (firstRelease?.title) descParts.push(`专辑：${firstRelease.title}`);
    if (rec.disambiguation) descParts.push(rec.disambiguation);

    out.push({
      id: `mb:${rec.id}`,
      musicbrainzId: rec.id,
      source: 'MusicBrainz公开库',
      name: rec.title.trim(),
      type: 'Music',
      year,
      country: firstRelease?.country || undefined,
      creatorHint: creatorHint || undefined,
      description: descParts.length > 0 ? descParts.join(' · ') : undefined,
      url: `https://musicbrainz.org/recording/${rec.id}`,
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function queryMusicBrainzById(mbid: string, fallbackQuery: string): Promise<EnrichedPayload | null> {
  if (!MB_UUID_RE.test(mbid)) return null;
  const url = `https://musicbrainz.org/ws/2/recording/${mbid}?inc=artist-credits+releases+tags&fmt=json`;
  const rec = await fetchJsonWithTimeout<MusicBrainzRecording>(url, {}, 9000);
  if (!rec || !rec.title) return null;
  return buildMusicBrainzPayload(rec, fallbackQuery || rec.title);
}

async function queryMusicBrainzByQuery(query: string): Promise<EnrichedPayload | null> {
  const candidates = await searchMusicBrainzCandidates(query, 1);
  const first = candidates[0];
  if (!first?.musicbrainzId) return null;
  return queryMusicBrainzById(first.musicbrainzId, query);
}

// ---------------------------------------------------------------------------
// Tier 3: DeepSeek API fallback (OpenAI-compatible, server-side secret only)
// ---------------------------------------------------------------------------
async function callDeepSeekJson(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error('DEEPSEEK_KEY_MISSING');
  }
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);
  try {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`DEEPSEEK_HTTP_${res.status}: ${text.slice(0, 200)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error('DeepSeek 未返回有效内容');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function formatDeepSeekError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('DEEPSEEK_KEY_MISSING')) {
    return {
      status: 503,
      message: '公开知识库未匹配到该条目，且服务端尚未配置 DEEPSEEK_API_KEY 兜底密钥（请在 Settings → Secrets 中添加）。',
    };
  }
  if (/DEEPSEEK_HTTP_401|DEEPSEEK_HTTP_403/i.test(msg)) {
    return {
      status: 403,
      message: 'DeepSeek API 密钥无效或未授权，请检查 Settings → Secrets 中的 DEEPSEEK_API_KEY。',
    };
  }
  if (/DEEPSEEK_HTTP_402/i.test(msg)) {
    return {
      status: 402,
      message: 'DeepSeek 账户余额不足，请检查你的 DeepSeek 控制台额度。',
    };
  }
  if (/DEEPSEEK_HTTP_429/i.test(msg)) {
    return {
      status: 429,
      message: 'DeepSeek API 请求频率或配额暂时受限，请稍后重试。',
    };
  }
  return {
    status: 502,
    message: `DeepSeek 兜底检索失败：${msg.slice(0, 120)}`,
  };
}

async function queryDeepSeekEntity(query: string, typeHint: string): Promise<EnrichedPayload> {
  const typeInstruction =
    typeHint === 'Movie' || typeHint === 'Book' || typeHint === 'Music' || typeHint === 'Person'
      ? `优先按「${typeHint}」类型检索。`
      : '自动判断最匹配的真实类型（Movie / Book / Music / Person）。';

  const userPrompt = `请检索真实世界中的「${query}」（${typeInstruction}），并严格返回如下 JSON 结构：
{
  "primary": { "name": "中文标准名", "enName": "英文名", "type": "Movie|Book|Music|Person", "year": 2023, "rating": 8.8, "duration": 120, "country": "国家", "role": "人物职业(如导演/作家/作曲家)", "description": "简短简介" },
  "genres": ["只能从 ${ALLOWED_GENRES.join('/')} 选取"],
  "themes": ["只能从 ${ALLOWED_THEMES.join('/')} 选取"],
  "moods": ["只能从 ${ALLOWED_MOODS.join('/')} 选取"],
  "related": [
    {
      "relation": "ADAPTED_FROM|HAS_SOUNDTRACK|INSPIRED_BY|DIRECTED_BY|WRITTEN_BY|COMPOSED_BY|ACTED_IN",
      "direction": "out 或 in（若 primary 是书/曲且关联到了电影则填 in）",
      "weight": 0.9,
      "evidence": "简短依据",
      "entity": { "name": "关联实体名", "enName": "英文名", "type": "Movie|Book|Music|Person", "year": 2020, "role": "职业", "country": "国家" }
    }
  ]
}
最多返回 4 条真实跨领域关联实体，不要编造虚构作品。`;

  const raw = await callDeepSeekJson(
    '你是严谨的电影/图书/音乐知识图谱构建引擎。必须基于真实文化资料返回 JSON 对象。',
    userPrompt
  );
  const parsed = parseJsonLoose<Record<string, unknown>>(raw);
  return sanitizeEnriched(parsed, [], 'DeepSeek兜底');
}

async function queryDeepSeekExpand(params: {
  query: string;
  seedNames: string[];
  preferredGenres: string[];
  preferredThemes: string[];
  existingMovieNames: string[];
}): Promise<EnrichedPayload[]> {
  const userPrompt = `用户当前的跨域兴趣信息如下：
- 自由描述：${params.query || '无'}
- 喜欢的作品/人物种子：${params.seedNames.join('、') || '无'}
- 偏好类型：${params.preferredGenres.join('、') || '无'}
- 偏好主题：${params.preferredThemes.join('、') || '无'}
- 知识图谱已收录的电影（请勿重复返回）：${params.existingMovieNames.join('、')}

请精选 3 到 4 部真实且口碑优异、但尚未在已收录列表中的电影，并为每部附上 2-3 条真实跨领域关联实体（原著 ADAPTED_FROM、配乐 HAS_SOUNDTRACK、导演 DIRECTED_BY、作曲 COMPOSED_BY、启发 INSPIRED_BY）。
严格返回 JSON 对象：{ "items": [ { "primary": { "name", "enName", "type": "Movie", "year", "rating", "duration", "country", "description" }, "genres": [...], "themes": [...], "moods": [...], "related": [...] } ] }
标签限制：
- genres 只能选自：[${ALLOWED_GENRES.join(', ')}]
- themes 只能选自：[${ALLOWED_THEMES.join(', ')}]
- moods 只能选自：[${ALLOWED_MOODS.join(', ')}]`;

  const raw = await callDeepSeekJson(
    '你是严谨的跨域知识图谱扩充引擎。必须基于真实信息返回未重复的高口碑电影及其真实的图书/音乐/创作者关系，仅输出合法 JSON。',
    userPrompt
  );
  const parsed = parseJsonLoose<{ items?: Array<Record<string, unknown>> }>(raw);
  return Array.isArray(parsed.items)
    ? parsed.items.slice(0, 4).map((item) => sanitizeEnriched(item, [], 'DeepSeek兜底'))
    : [];
}

// ---------------------------------------------------------------------------
// Express server
// ---------------------------------------------------------------------------
async function runApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      openKbEnabled: true,
      hasDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY),
    });
  });

  // POST /api/kg/search-candidates: Return multiple candidates from Wikidata / MusicBrainz / OpenLibrary
  // so users can disambiguate same-name works (both cross-type and same-type remakes/songs).
  app.post('/api/kg/search-candidates', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const typeHint = typeof req.body?.typeHint === 'string' ? req.body.typeHint.trim() : 'ALL';
    if (!query || query.length > 80) {
      res.status(400).json({ error: '请输入有效的检索词（1-80字符）。' });
      return;
    }

    const MAX_CANDIDATES = 8;
    const candidates: RemoteEntityCandidate[] = [];
    const seenIds = new Set<string>();
    const seenSigs = new Set<string>();

    const pushCandidate = (c: RemoteEntityCandidate) => {
      if (seenIds.has(c.id)) return;
      // Preserve homonyms that differ by creator or year; only collapse exact duplicates
      const sig = `${c.type}::${c.name.trim().toLowerCase()}::${(c.creatorHint || '').trim().toLowerCase()}::${c.year || ''}`;
      if (c.creatorHint && seenSigs.has(sig)) return;
      seenIds.add(c.id);
      if (c.creatorHint) seenSigs.add(sig);
      candidates.push(c);
    };

    const wdPromise = searchWikidataCandidates(query, typeHint, 6).catch(() => [] as RemoteEntityCandidate[]);
    const mbPromise =
      typeHint === 'Music' || typeHint === 'ALL'
        ? searchMusicBrainzCandidates(query, typeHint === 'Music' ? 6 : 4).catch(() => [] as RemoteEntityCandidate[])
        : Promise.resolve([] as RemoteEntityCandidate[]);

    const [wdList, mbList] = await Promise.all([wdPromise, mbPromise]);

    for (const c of wdList) {
      pushCandidate(c);
      if (candidates.length >= MAX_CANDIDATES) break;
    }
    if (candidates.length < MAX_CANDIDATES) {
      for (const c of mbList) {
        pushCandidate(c);
        if (candidates.length >= MAX_CANDIDATES) break;
      }
    }

    if ((typeHint === 'Book' || typeHint === 'ALL') && candidates.length < MAX_CANDIDATES) {
      try {
        const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=3`;
        const data = await fetchJsonWithTimeout<{ docs?: OpenLibraryDoc[] }>(olUrl, {}, 8000);
        for (const doc of data.docs || []) {
          if (!doc.title) continue;
          const olId = `ol:${(doc.key || '').split('/').pop() || doc.title}`;
          pushCandidate({
            id: olId,
            source: 'OpenLibrary公开库',
            name: query,
            enName: doc.title,
            type: 'Book',
            year: doc.first_publish_year,
            creatorHint: doc.author_name?.[0],
            description: doc.subject?.slice(0, 3).join(' · '),
            url: doc.key ? `https://openlibrary.org${doc.key}` : undefined,
          });
          if (candidates.length >= MAX_CANDIDATES) break;
        }
      } catch {
        // ignore OpenLibrary error
      }
    }

    res.json({ candidates });
  });

  // POST /api/kg/enrich: Tiered lookup (Cache -> exact Wikidata/MusicBrainz ID -> search -> OpenLibrary/MusicBrainz -> DeepSeek fallback)
  app.post('/api/kg/enrich', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const typeHint = typeof req.body?.typeHint === 'string' ? req.body.typeHint.trim() : 'ALL';
    const wikidataId =
      typeof req.body?.wikidataId === 'string' && /^Q\d+$/.test(req.body.wikidataId.trim())
        ? req.body.wikidataId.trim()
        : undefined;
    const musicbrainzId =
      typeof req.body?.musicbrainzId === 'string' && MB_UUID_RE.test(req.body.musicbrainzId.trim())
        ? req.body.musicbrainzId.trim()
        : undefined;
    const creatorHint =
      typeof req.body?.creatorHint === 'string' ? req.body.creatorHint.trim() : '';

    if (!query && !wikidataId && !musicbrainzId) {
      res.status(400).json({ error: '请输入有效的作品名或人物名（1-80字符）。' });
      return;
    }

    const hasExplicitId = Boolean(wikidataId || musicbrainzId);
    const cacheKey = wikidataId
      ? `wd::${wikidataId}`
      : musicbrainzId
        ? `mb::${musicbrainzId}`
        : `${typeHint}::${query.toLowerCase()}::${creatorHint.toLowerCase()}`;
    const cached = enrichCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      res.json({ ...cached.payload, cached: true });
      return;
    }

    let openKbResult: EnrichedPayload | null = null;
    const warnings: string[] = [];

    // Tier 2A: Exact MusicBrainz ID lookup when user picked a specific MusicBrainz recording
    if (musicbrainzId) {
      try {
        openKbResult = await queryMusicBrainzById(musicbrainzId, query);
      } catch (err) {
        warnings.push(`MusicBrainz 暂不可达 (${err instanceof Error ? err.message : 'timeout'})`);
      }
    }

    // Tier 2B: Exact Wikidata ID lookup or general Wikidata search
    if (!openKbResult && !musicbrainzId) {
      try {
        openKbResult = wikidataId
          ? await queryWikidataById(wikidataId, typeHint)
          : await queryWikidataEntity(query, typeHint);
      } catch (err) {
        warnings.push(`Wikidata 暂不可达 (${err instanceof Error ? err.message : 'timeout'})`);
      }
    }

    // Tier 2C: MusicBrainz fallback when searching Music without an explicit ID and Wikidata missed
    if (!openKbResult && !hasExplicitId && typeHint === 'Music') {
      try {
        openKbResult = await queryMusicBrainzByQuery(query);
      } catch (err) {
        warnings.push(`MusicBrainz 暂不可达 (${err instanceof Error ? err.message : 'timeout'})`);
      }
    }

    // Tier 2D: OpenLibrary book lookup when searching books or Wikidata missed
    if (!hasExplicitId && (!openKbResult || (typeHint === 'Book' && openKbResult.related.length === 0)) && (typeHint === 'Book' || typeHint === 'ALL')) {
      try {
        const bookRes = await queryOpenLibraryBook(query);
        if (bookRes && !openKbResult) {
          openKbResult = bookRes;
        } else if (bookRes && openKbResult && openKbResult.primary.type === 'Book') {
          openKbResult.sources = [...openKbResult.sources, ...bookRes.sources];
        }
      } catch (err) {
        warnings.push(`OpenLibrary 暂不可达 (${err instanceof Error ? err.message : 'timeout'})`);
      }
    }

    // CRITICAL: When user explicitly selected a wikidataId or musicbrainzId, NEVER let DeepSeek overwrite it!
    if (openKbResult && (hasExplicitId || openKbResult.related.length > 0 || !process.env.DEEPSEEK_API_KEY)) {
      if (openKbResult.genres.length === 0 && openKbResult.primary.type !== 'Person') {
        openKbResult.genres = [openKbResult.primary.type === 'Music' ? '音乐' : '剧情'];
      }
      enrichCache.set(cacheKey, { ts: Date.now(), payload: openKbResult });
      res.json(openKbResult);
      return;
    }

    // Tier 3: DeepSeek API fallback (only when NO explicit ID was chosen, or when the explicit ID returned 404)
    if (process.env.DEEPSEEK_API_KEY && !hasExplicitId) {
      try {
        const dsQuery = creatorHint ? `${query} (${creatorHint})` : query;
        const dsResult = await queryDeepSeekEntity(dsQuery, typeHint);
        if (openKbResult?.sources?.length) {
          dsResult.sources = openKbResult.sources;
        }
        enrichCache.set(cacheKey, { ts: Date.now(), payload: dsResult });
        res.json(dsResult);
        return;
      } catch (err) {
        if (openKbResult) {
          enrichCache.set(cacheKey, { ts: Date.now(), payload: openKbResult });
          res.json(openKbResult);
          return;
        }
        const { status, message } = formatDeepSeekError(err);
        res.status(status).json({ error: message });
        return;
      }
    }

    res.status(404).json({
      error: `公开知识库（Wikidata / MusicBrainz / OpenLibrary）暂未检索到「${query || wikidataId || musicbrainzId}」${warnings.length ? `（${warnings.join('；')}）` : ''}。`,
    });
  });

  // POST /api/kg/expand-from-query: Semantic movie expansion (DeepSeek first, else best-effort Wikidata)
  app.post('/api/kg/expand-from-query', async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const seedNames = Array.isArray(req.body?.seedNames) ? req.body.seedNames.slice(0, 8) : [];
    const existingMovieNames = Array.isArray(req.body?.existingMovieNames)
      ? req.body.existingMovieNames.slice(0, 80)
      : [];
    const preferredGenres = Array.isArray(req.body?.preferredGenres)
      ? req.body.preferredGenres.slice(0, 4)
      : [];
    const preferredThemes = Array.isArray(req.body?.preferredThemes)
      ? req.body.preferredThemes.slice(0, 4)
      : [];

    if (process.env.DEEPSEEK_API_KEY) {
      try {
        const items = await queryDeepSeekExpand({
          query,
          seedNames,
          preferredGenres,
          preferredThemes,
          existingMovieNames,
        });
        res.json({ items, sources: [], provider: 'DeepSeek兜底' as EnrichProvider });
        return;
      } catch (err) {
        const { status, message } = formatDeepSeekError(err);
        res.status(status).json({ error: message });
        return;
      }
    }

    // Zero-key best-effort fallback using Wikidata search on user keywords
    const kw = query || preferredThemes[0] || preferredGenres[0] || '';
    if (!kw) {
      res.status(503).json({
        error: '「一句话描述扩充片库」需要语义理解能力，请在 Settings → Secrets 中配置 DEEPSEEK_API_KEY 后重试。',
      });
      return;
    }

    try {
      const ids = await searchWikidataIds(`${kw} 电影`, 'zh', 6);
      const found: EnrichedPayload[] = [];
      const existingLower = new Set(existingMovieNames.map((n: string) => n.toLowerCase()));
      for (const id of ids.slice(0, 4)) {
        const ents = await fetchWdEntities([id]);
        const ent = ents[id];
        const title = getWdLabel(ent, true);
        if (!ent || !title || existingLower.has(title.toLowerCase())) continue;
        const item = await queryWikidataEntity(title, 'Movie');
        if (item && item.primary.type === 'Movie' && !existingLower.has(item.primary.name.toLowerCase())) {
          existingLower.add(item.primary.name.toLowerCase());
          found.push(item);
        }
        if (found.length >= 3) break;
      }
      if (found.length === 0) {
        res.status(503).json({
          error: '公开知识库未匹配到足够的新电影候选；建议在 Settings → Secrets 中配置 DEEPSEEK_API_KEY 以启用语义扩充。',
        });
        return;
      }
      res.json({
        items: found,
        sources: found.flatMap((f) => f.sources),
        provider: 'Wikidata公开库' as EnrichProvider,
      });
    } catch {
      res.status(503).json({
        error: '服务端尚未配置 DEEPSEEK_API_KEY，且公开知识库按关键词扩充暂未命中。',
      });
    }
  });

  // POST /api/kg/batch-sample: Fetch a batch of real records from Wikidata / OpenLibrary
  // formatted as RawSourceRecord[] (preserving genuine missing fields for preprocessing).
  app.post('/api/kg/batch-sample', async (req, res) => {
    const keyword = typeof req.body?.keyword === 'string' ? req.body.keyword.trim() : '';
    const domain =
      req.body?.domain === 'Movie' || req.body?.domain === 'Book' || req.body?.domain === 'Music'
        ? req.body.domain
        : 'ALL';
    const rawLimit = Number(req.body?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(3, Math.min(12, Math.round(rawLimit))) : 8;

    if (!keyword || keyword.length > 40) {
      res.status(400).json({ error: '请输入有效的采集关键词（1-40字符）。' });
      return;
    }

    const suffix =
      domain === 'Movie'
        ? ' 电影'
        : domain === 'Book'
          ? ' 小说'
          : domain === 'Music'
            ? ' 配乐'
            : '';

    const records: Array<{
      rawId: string;
      source: 'Wikidata公开库' | '豆瓣读书/OpenLibrary';
      domain: 'Movie' | 'Book' | 'Music';
      title: string;
      creator: string | null;
      year: number | null;
      rating: number | null;
      durationOrLength: number | null;
      genre: string | null;
      country: string | null;
      description: string | null;
    }> = [];
    const sources: GroundedSource[] = [];
    const seenTitles = new Set<string>();
    const warnings: string[] = [];

    // 1. Wikidata batch search & claim hydration
    try {
      const q1 = await searchWikidataIds(`${keyword}${suffix}`, 'zh', 10);
      const q2 = q1.length < 6 ? await searchWikidataIds(keyword, 'zh', 8) : [];
      const candidateIds = Array.from(new Set([...q1, ...q2])).slice(0, 14);
      const entities = await fetchWdEntities(candidateIds);

      // Collect creator/genre/country QIDs across matched entities in one batch
      const validEntities: Array<{ ent: WikidataEntity; eType: 'Movie' | 'Book' | 'Music' }> = [];
      const seenValidIds = new Set<string>();
      const linkedQids: string[] = [];
      let matchedPerson: WikidataEntity | null = null;

      for (const id of candidateIds) {
        const ent = entities[id];
        if (!ent) continue;
        const eType = classifyWikidataEntity(ent);
        if (eType === 'Person' && !matchedPerson) {
          matchedPerson = ent;
          continue;
        }
        if (!eType || eType === 'Person') continue;
        if (domain !== 'ALL' && eType !== domain) continue;
        if (!seenValidIds.has(ent.id)) {
          seenValidIds.add(ent.id);
          validEntities.push({ ent, eType });
        }
        if (validEntities.length >= limit) break;
      }

      // If keyword refers to a Person (e.g. 宫崎骏 / 诺兰 / 坂本龙一), pull their works via P800 + SPARQL
      if (matchedPerson && validEntities.length < limit) {
        const workIds: string[] = [...getWdClaimQids(matchedPerson, 'P800', 10)];
        try {
          const propFilter =
            domain === 'Movie'
              ? 'wdt:P57'
              : domain === 'Book'
                ? 'wdt:P50'
                : domain === 'Music'
                  ? 'wdt:P86'
                  : 'wdt:P57|wdt:P50|wdt:P86';
          const sparql = `SELECT ?item WHERE { ?item ${propFilter} wd:${matchedPerson.id}. } LIMIT ${limit + 4}`;
          const spUrl = `https://query.wikidata.org/sparql?query=${encodeURIComponent(sparql)}&format=json`;
          const spData = await fetchJsonWithTimeout<{
            results?: { bindings?: Array<{ item?: { value?: string } }> };
          }>(spUrl, {}, 8000);
          for (const b of spData.results?.bindings || []) {
            const match = b.item?.value?.match(/Q\d+$/);
            if (match && !workIds.includes(match[0])) workIds.push(match[0]);
          }
        } catch {
          // ignore SPARQL timeout, keep P800 works
        }

        if (workIds.length > 0) {
          const workEntities = await fetchWdEntities(workIds.slice(0, 16));
          for (const wid of workIds) {
            const wEnt = workEntities[wid];
            if (!wEnt || seenValidIds.has(wEnt.id)) continue;
            const wType = classifyWikidataEntity(wEnt);
            if (!wType || wType === 'Person') continue;
            if (domain !== 'ALL' && wType !== domain) continue;
            seenValidIds.add(wEnt.id);
            validEntities.push({ ent: wEnt, eType: wType });
            if (validEntities.length >= limit) break;
          }
        }
      }

      for (const { ent } of validEntities) {
        linkedQids.push(
          ...getWdClaimQids(ent, 'P57', 1),
          ...getWdClaimQids(ent, 'P50', 1),
          ...getWdClaimQids(ent, 'P86', 1),
          ...getWdClaimQids(ent, 'P175', 1),
          ...getWdClaimQids(ent, 'P136', 2),
          ...getWdClaimQids(ent, 'P495', 1)
        );
      }

      const linkedMap = await fetchWdEntities(linkedQids);

      for (const { ent, eType } of validEntities) {
        const title = getWdLabel(ent, true);
        if (!title || seenTitles.has(title.toLowerCase())) continue;
        seenTitles.add(title.toLowerCase());

        const creatorIds =
          eType === 'Movie'
            ? getWdClaimQids(ent, 'P57', 1)
            : eType === 'Book'
              ? getWdClaimQids(ent, 'P50', 1)
              : [...getWdClaimQids(ent, 'P86', 1), ...getWdClaimQids(ent, 'P175', 1)].slice(0, 1);

        const creatorName = creatorIds.map((qid) => getWdLabel(linkedMap[qid], true)).filter(Boolean)[0] || null;
        const countryName = getWdClaimQids(ent, 'P495', 1).map((qid) => getWdLabel(linkedMap[qid], true)).filter(Boolean)[0] || null;
        const genreRawTexts = getWdClaimQids(ent, 'P136', 2).map((qid) => getWdLabel(linkedMap[qid], true) || '');
        const mappedGenres = mapTextToTags([...genreRawTexts, getWdDesc(ent) || ''], GENRE_KEYWORDS);
        const year = getWdYear(ent, ['P577', 'P580']) ?? null;
        const duration = getWdDuration(ent) ?? null;

        records.push({
          rawId: `WD-${ent.id}`,
          source: 'Wikidata公开库',
          domain: eType,
          title,
          creator: creatorName,
          year,
          rating: null, // Wikidata does not store standardized user ratings — intentionally left null for cleaning demo
          durationOrLength: duration,
          genre: mappedGenres.length > 0 ? mappedGenres.join('/') : genreRawTexts[0] || null,
          country: countryName,
          description: getWdDesc(ent) || null,
        });
        sources.push({ url: `https://www.wikidata.org/wiki/${ent.id}`, title: `Wikidata · ${title}` });
      }
    } catch (err) {
      warnings.push(`Wikidata 采集失败 (${err instanceof Error ? err.message : 'timeout'})`);
    }

    // 2. OpenLibrary supplement for books when needed
    if ((domain === 'Book' || domain === 'ALL') && records.length < Math.min(limit, 5)) {
      try {
        const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(keyword)}&limit=6`;
        const data = await fetchJsonWithTimeout<{ docs?: OpenLibraryDoc[] }>(olUrl, {}, 9000);
        for (const doc of data.docs || []) {
          if (!doc.title || seenTitles.has(doc.title.toLowerCase())) continue;
          seenTitles.add(doc.title.toLowerCase());
          const subjects = (doc.subject || []).slice(0, 8);
          const mappedGenres = mapTextToTags([doc.title, ...subjects], GENRE_KEYWORDS);
          const ratingNorm =
            typeof doc.ratings_average === 'number' && doc.ratings_average > 0
              ? Number(Math.min(10, doc.ratings_average * 2).toFixed(1))
              : null;

          records.push({
            rawId: `OL-${(doc.key || '').split('/').pop() || records.length}`,
            source: '豆瓣读书/OpenLibrary',
            domain: 'Book',
            title: doc.title,
            creator: doc.author_name?.[0] || null,
            year: doc.first_publish_year ?? null,
            rating: ratingNorm,
            durationOrLength: doc.number_of_pages_median ?? null,
            genre: mappedGenres[0] || null,
            country: null,
            description: subjects.length > 0 ? `主题词：${subjects.slice(0, 4).join('、')}` : null,
          });
          if (doc.key) {
            sources.push({ url: `https://openlibrary.org${doc.key}`, title: `OpenLibrary · ${doc.title}` });
          }
          if (records.length >= limit) break;
        }
      } catch (err) {
        warnings.push(`OpenLibrary 采集失败 (${err instanceof Error ? err.message : 'timeout'})`);
      }
    }

    if (records.length === 0) {
      res.status(404).json({
        error: `未从公开知识库采集到与「${keyword}」匹配的样本${warnings.length ? `（${warnings.join('；')}）` : ''}，请尝试更换关键词（如：宫崎骏、科幻、诺兰）。`,
      });
      return;
    }

    res.json({
      records,
      sources: sources.slice(0, 6),
      provider: records.some((r) => r.source === '豆瓣读书/OpenLibrary')
        ? 'Wikidata / OpenLibrary公开库'
        : 'Wikidata公开库',
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

runApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
