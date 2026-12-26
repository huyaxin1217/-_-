import { EntityNode, EntityType, UserProfile } from '../types/kg';

const PROFILE_STORAGE_KEY = 'cinegraph_user_profile_v1';

export type SearchableDomain = 'ALL' | 'Movie' | 'Book' | 'Music' | 'Person';

/**
 * Abstracted user-preference persistence layer (localStorage now;
 * can be swapped to Firestore / backend API later without changing UI code).
 */
export function loadSavedProfile(fallback: UserProfile): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return cloneProfile(fallback);
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed && Array.isArray(parsed.interactions) && Array.isArray(parsed.preferredGenres)) {
      return parsed;
    }
  } catch {
    // ignore storage read errors
  }
  return cloneProfile(fallback);
}

export function saveUserProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

export function clearSavedProfile(): void {
  try {
    localStorage.removeItem(PROFILE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function cloneProfile(p: UserProfile): UserProfile {
  return {
    ...p,
    interactions: p.interactions.map((i) => ({ ...i })),
    preferredGenres: [...p.preferredGenres],
    preferredThemes: [...p.preferredThemes],
  };
}

/**
 * Real-time client-side fuzzy entity search across Movies, Books, Music, People, and optional semantic tags.
 */
export function searchKnowledgeEntities(
  nodes: EntityNode[],
  query: string,
  domainFilter: SearchableDomain | 'ALL_WITH_SEMANTIC' = 'ALL',
  excludedIds: Set<string> = new Set(),
  limit = 10
): EntityNode[] {
  const q = query.trim().toLowerCase();
  const allowedTypes: EntityType[] =
    domainFilter === 'ALL_WITH_SEMANTIC'
      ? ['Movie', 'Book', 'Music', 'Person', 'Theme', 'Genre', 'Mood']
      : domainFilter === 'ALL'
        ? ['Movie', 'Book', 'Music', 'Person']
        : [domainFilter];

  const pool = nodes.filter(
    (n) => allowedTypes.includes(n.type) && !excludedIds.has(n.id)
  );

  if (!q) {
    // Return popular defaults when input is focused but empty
    return [...pool]
      .sort((a, b) => (b.popularity ?? 70) - (a.popularity ?? 70) || (b.rating ?? 0) - (a.rating ?? 0))
      .slice(0, limit);
  }

  const scored: Array<{ node: EntityNode; score: number }> = [];
  for (const n of pool) {
    const nameL = n.name.toLowerCase();
    const enL = (n.enName || '').toLowerCase();
    const aliasesL = (n.aliases || []).map((a) => a.toLowerCase());
    const roleL = (n.role || '').toLowerCase();
    const countryL = (n.country || '').toLowerCase();
    const descL = (n.description || '').toLowerCase();

    let s = 0;
    if (nameL === q || enL === q || aliasesL.includes(q)) s = 100;
    else if (nameL.startsWith(q) || enL.startsWith(q)) s = 85;
    else if (aliasesL.some((a) => a.includes(q))) s = 76;
    else if (nameL.includes(q) || enL.includes(q)) s = 70;
    else if (roleL.includes(q) || countryL.includes(q)) s = 45;
    else if (descL.includes(q)) s = 30;
    else {
      // Loose character sequence match for typos/partial terms
      let matchedChars = 0;
      for (const ch of q) {
        if (ch.trim() && (nameL.includes(ch) || enL.includes(ch))) matchedChars++;
      }
      if (q.length >= 2 && matchedChars >= Math.ceil(q.replace(/\s+/g, '').length * 0.7)) {
        s = 18 + matchedChars;
      }
    }

    if (s > 0) {
      scored.push({ node: n, score: s + (n.popularity ?? 60) * 0.05 });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.node);
}

export interface ParsedPreferenceResult {
  entities: EntityNode[];
  genres: string[];
  themes: string[];
  moods: string[];
  unmatchedQuoted: string[];
}

const GENRE_SYNONYMS: Record<string, string[]> = {
  科幻: ['科幻', '硬科幻', '赛博', '太空', '宇宙', '星际', '外星', '人工智能', 'ai', '未来', '黑洞', '虫洞'],
  悬疑: ['悬疑', '烧脑', '推理', '反转', '侦探', '谜题', '秘密', '犯罪', '心理'],
  动画: ['动画', '动漫', '二次元', '吉卜力', '宫崎骏', '治愈系动画'],
  剧情: ['剧情', '文艺', '现实', '人生', '人性', '深度', '严肃'],
  历史: ['历史', '年代', '时代', '战争', '古装', '史诗', '传记'],
  爱情: ['爱情', '浪漫', '纯爱', '暗恋', '恋爱', '情感', '错过'],
  犯罪: ['犯罪', '黑帮', '监狱', '越狱', '教父', '罪案'],
  音乐: ['音乐', '钢琴', '配乐', '原声', '合唱', '古典', '弦乐', '交响', '旋律'],
};

const THEME_SYNONYMS: Record<string, string[]> = {
  时间与记忆: ['时间', '记忆', '时空', '穿越', '循环', '遗忘', '回忆', '过去', '相对论'],
  文明与宇宙: ['文明', '宇宙', '星空', '外星', '人类', '星球', '火星', '地球'],
  自由与救赎: ['自由', '救赎', '希望', '反抗', '良知', '出狱', '逃离', '觉醒'],
  现实与虚构: ['现实', '虚构', '梦境', '模拟', '真伪', '幻觉', '分裂', '监控', '反乌托邦', '仿生'],
  爱与孤独: ['孤独', '寂寞', '暗恋', '离别', '遗憾', '克制', '思念', '失落'],
  成长与纯真: ['成长', '纯真', '童年', '青春', '夏天', '森林', '校园', '少年', '童话'],
  时代与命运: ['命运', '时代', '宿命', '家族', '历史', '沉浮', '变迁', '权力'],
  东方美学: ['东方', '中国', '武侠', '京剧', '香港', '日本', '诗意', '禅意', '江湖'],
};

const MOOD_SYNONYMS: Record<string, string[]> = {
  宏大史诗: ['宏大', '史诗', '震撼', '壮阔', '大气', '燃'],
  温暖治愈: ['治愈', '温暖', '温柔', '轻松', '舒服', '感动', '温情', '甜'],
  沉郁哲思: ['哲思', '哲学', '思考', '深刻', '致郁', '压抑', '深沉'],
  怀旧诗意: ['怀旧', '复古', '诗意', '唯美', '文艺', '浪漫', '细腻'],
  紧张悬疑: ['紧张', '刺激', '烧脑', '惊悚', '悬念'],
  冷峻克制: ['冷峻', '克制', '冷静', '疏离', '安静', '慢节奏'],
};

/**
 * Rule- and dictionary-based natural language preference parser.
 * Maps free Chinese/English text onto real KG entities, genres, themes, and moods.
 */
export function parsePreferenceText(
  text: string,
  nodes: EntityNode[]
): ParsedPreferenceResult {
  const clean = text.trim();
  if (!clean) {
    return { entities: [], genres: [], themes: [], moods: [], unmatchedQuoted: [] };
  }
  const lower = clean.toLowerCase();

  // 1. Match known entities (Movie, Book, Music, Person)
  const matchedEntities: EntityNode[] = [];
  const seenIds = new Set<string>();
  const candidates = nodes.filter(
    (n) => n.type === 'Movie' || n.type === 'Book' || n.type === 'Music' || n.type === 'Person'
  );
  // Sort longer names first so "霸王别姬（原著）" or "银翼杀手2049" matches accurately
  const sorted = [...candidates].sort((a, b) => b.name.length - a.name.length);
  for (const n of sorted) {
    if (seenIds.has(n.id)) continue;
    const baseName = n.name.replace(/（.*?）|\(.*?\)/g, '').trim();
    const hitName = n.name.length >= 2 && clean.includes(n.name);
    const hitBase = baseName.length >= 2 && clean.includes(baseName);
    const hitEn = n.enName && n.enName.length >= 4 && lower.includes(n.enName.toLowerCase());
    const hitAlias = (n.aliases || []).some((a) => a.length >= 2 && lower.includes(a.toLowerCase()));
    if (hitName || hitBase || hitEn || hitAlias) {
      // Avoid matching duplicate base titles (e.g. Movie + Book with identical base) when both exist:
      // Prefer Book when text mentions "书/小说/原著/读", Music when "歌/曲/配乐/听", else keep first or Movie
      const sameBaseExisting = matchedEntities.find(
        (m) => m.name.replace(/（.*?）|\(.*?\)/g, '').trim() === baseName
      );
      if (sameBaseExisting) {
        const prefersBook = /书|小说|原著|看书|阅读|《/.test(clean) && n.type === 'Book' && sameBaseExisting.type !== 'Book';
        const prefersMusic = /歌|曲|配乐|原声|音乐|听/.test(clean) && n.type === 'Music' && sameBaseExisting.type !== 'Music';
        if (prefersBook || prefersMusic) {
          const idx = matchedEntities.indexOf(sameBaseExisting);
          matchedEntities[idx] = n;
          seenIds.add(n.id);
        }
        continue;
      }
      matchedEntities.push(n);
      seenIds.add(n.id);
    }
  }

  // 2. Extract genres, themes, moods via synonym dictionary
  const matchDict = (dict: Record<string, string[]>) => {
    const out: string[] = [];
    for (const [label, kws] of Object.entries(dict)) {
      if (kws.some((kw) => lower.includes(kw.toLowerCase()))) out.push(label);
    }
    return out;
  };

  const genres = matchDict(GENRE_SYNONYMS);
  const themes = matchDict(THEME_SYNONYMS);
  const moods = matchDict(MOOD_SYNONYMS);

  // 3. Detect 《...》 titles not present in the KG so UI can offer tag-based fallback
  const quotedTitles = [...clean.matchAll(/《([^》]{1,24})》/g)].map((m) => m[1].trim());
  const unmatchedQuoted = quotedTitles.filter((qt) => {
    const qtL = qt.toLowerCase();
    return !matchedEntities.some((e) => {
      const base = e.name.replace(/（.*?）|\(.*?\)/g, '').trim().toLowerCase();
      return base === qtL || e.name.toLowerCase() === qtL || (e.enName || '').toLowerCase() === qtL;
    });
  });

  return { entities: matchedEntities, genres, themes, moods, unmatchedQuoted };
}
