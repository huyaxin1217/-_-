import { RawSourceRecord } from '../types/kg';

const HEADER_ALIASES: Record<string, keyof RawSourceRecord | 'ignore'> = {
  rawid: 'rawId',
  id: 'rawId',
  编号: 'rawId',
  source: 'source',
  来源: 'source',
  domain: 'domain',
  领域: 'domain',
  type: 'domain',
  类型域: 'domain',
  title: 'title',
  name: 'title',
  名称: 'title',
  标题: 'title',
  片名: 'title',
  书名: 'title',
  歌名: 'title',
  creator: 'creator',
  author: 'creator',
  director: 'creator',
  artist: 'creator',
  创作者: 'creator',
  导演: 'creator',
  作者: 'creator',
  作曲: 'creator',
  year: 'year',
  年份: 'year',
  rating: 'rating',
  score: 'rating',
  评分: 'rating',
  durationorlength: 'durationOrLength',
  duration: 'durationOrLength',
  runtime: 'durationOrLength',
  pages: 'durationOrLength',
  时长: 'durationOrLength',
  页数: 'durationOrLength',
  时长或页数: 'durationOrLength',
  genre: 'genre',
  类型: 'genre',
  题材: 'genre',
  country: 'country',
  国家: 'country',
  地区: 'country',
  description: 'description',
  desc: 'description',
  简介: 'description',
  描述: 'description',
};

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        if (row.some((cell) => cell !== '')) rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        if (row.some((cell) => cell !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

function normalizeDomain(val: string | undefined): 'Movie' | 'Book' | 'Music' {
  const v = (val || '').trim().toLowerCase();
  if (/book|图书|书|小说/.test(v)) return 'Book';
  if (/music|音乐|歌|曲|配乐|原声/.test(v)) return 'Music';
  return 'Movie';
}

const MOVIELENS_GENRE_MAP: Record<string, string> = {
  Action: '动作',
  Adventure: '冒险',
  Animation: '动画',
  Children: '儿童',
  Comedy: '喜剧',
  Crime: '犯罪',
  Documentary: '纪录片',
  Drama: '剧情',
  Fantasy: '奇幻',
  'Film-Noir': '黑色电影',
  Horror: '恐怖',
  IMAX: 'IMAX',
  Musical: '歌舞',
  Mystery: '悬疑',
  Romance: '爱情',
  'Sci-Fi': '科幻',
  Thriller: '惊悚',
  War: '战争',
  Western: '西部',
};

export interface MovieLensImportOptions {
  limit: number;
  minYear: number | null;
  sortMode: 'recent' | 'original';
}

export interface MovieLensPreview {
  fileName: string;
  totalCount: number;
  yearMin: number | null;
  yearMax: number | null;
  allRecords: RawSourceRecord[];
}

function normalizeSource(
  val: string | undefined,
  domain: 'Movie' | 'Book' | 'Music'
): RawSourceRecord['source'] {
  const v = (val || '').trim();
  if (
    v === 'TMDB/豆瓣电影' ||
    v === '豆瓣读书/OpenLibrary' ||
    v === '网易云音乐/MusicBrainz' ||
    v === 'Wikidata公开库' ||
    v === 'MovieLens公开集'
  ) {
    return v;
  }
  if (/movielens/i.test(v)) return 'MovieLens公开集';
  if (/wikidata/i.test(v)) return 'Wikidata公开库';
  if (domain === 'Book') return '豆瓣读书/OpenLibrary';
  if (domain === 'Music') return '网易云音乐/MusicBrainz';
  return 'TMDB/豆瓣电影';
}

function parseOptionalNumber(val: string | undefined): number | null {
  if (!val || !val.trim() || /^null$/i.test(val.trim())) return null;
  const num = Number(val.trim());
  return Number.isFinite(num) ? num : null;
}

function splitMovieLensTitleAndYear(rawTitle: string): { title: string; year: number | null } {
  const trimmed = rawTitle.trim();
  let year: number | null = null;
  let titlePart = trimmed;

  const yearMatch = trimmed.match(/\((\d{4})(?:[–\-]\d{4}|\s*[–\-])?\)\s*$/);
  if (yearMatch) {
    const parsed = Number(yearMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1880 && parsed <= 2030) {
      year = parsed;
      titlePart = trimmed.slice(0, yearMatch.index).trim();
    }
  }

  // Convert trailing English article inversion: "Matrix, The" -> "The Matrix"
  const articleMatch = titlePart.match(/^(.*?),\s+(The|A|An)(\s*\([^)]+\))?$/);
  if (articleMatch && articleMatch[1].trim().length > 0) {
    const main = articleMatch[1].trim();
    const article = articleMatch[2];
    const extra = articleMatch[3] ? articleMatch[3] : '';
    titlePart = `${article} ${main}${extra}`.trim();
  }

  return { title: titlePart || trimmed, year };
}

function translateMovieLensGenres(rawGenres: string | undefined): string | null {
  const cleaned = (rawGenres || '').trim();
  if (!cleaned || /\(no genres listed\)/i.test(cleaned)) return null;
  const parts = cleaned
    .split('|')
    .map((g) => g.trim())
    .filter(Boolean)
    .map((g) => MOVIELENS_GENRE_MAP[g] || g);
  return parts.length > 0 ? parts.join('/') : null;
}

export function detectCsvFormat(csvText: string): 'movielens' | 'standard' | 'unknown' {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return 'unknown';
  const normHeaders = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));
  if (normHeaders.includes('movieid') && normHeaders.includes('title') && normHeaders.includes('genres')) {
    return 'movielens';
  }
  const mapped = rows[0].map((h) => {
    const key = h.toLowerCase().replace(/[\s_-]+/g, '');
    return HEADER_ALIASES[key] || HEADER_ALIASES[h.trim()] || 'ignore';
  });
  return mapped.includes('title') ? 'standard' : 'unknown';
}

export function parseMovieLensCsv(
  csvText: string,
  fileName: string
): { preview: MovieLensPreview | null; error?: string } {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { preview: null, error: 'MovieLens movies.csv 至少需要包含表头行和 1 行电影记录。' };
  }
  const normHeaders = rows[0].map((h) => h.toLowerCase().replace(/[\s_-]+/g, ''));
  const idIdx = normHeaders.indexOf('movieid');
  const titleIdx = normHeaders.indexOf('title');
  const genresIdx = normHeaders.indexOf('genres');
  if (idIdx === -1 || titleIdx === -1 || genresIdx === -1) {
    return { preview: null, error: '未识别到 movieId / title / genres 表头，请确认上传的是 MovieLens 的 movies.csv。' };
  }

  const allRecords: RawSourceRecord[] = [];
  let yearMin: number | null = null;
  let yearMax: number | null = null;

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const movieId = (cells[idIdx] || '').trim();
    const rawTitle = (cells[titleIdx] || '').trim();
    const rawGenres = cells[genresIdx];
    if (!rawTitle) continue;

    const { title, year } = splitMovieLensTitleAndYear(rawTitle);
    if (year !== null) {
      if (yearMin === null || year < yearMin) yearMin = year;
      if (yearMax === null || year > yearMax) yearMax = year;
    }

    const translatedGenre = translateMovieLensGenres(rawGenres);
    const titleChanged = title !== rawTitle;

    allRecords.push({
      rawId: movieId ? `ML-${movieId}` : `ML-${i}`,
      source: 'MovieLens公开集',
      domain: 'Movie',
      title,
      creator: null,
      year,
      rating: null,
      durationOrLength: null,
      genre: translatedGenre,
      country: null,
      description: titleChanged
        ? `MovieLens 公开电影集导入（原条目：${rawTitle}），待补全中文名、导演与跨领域关联`
        : 'MovieLens 公开电影集导入，待补全中文名、导演与跨领域关联',
    });
  }

  if (allRecords.length === 0) {
    return { preview: null, error: 'movies.csv 中未解析出有效电影记录。' };
  }

  return {
    preview: {
      fileName,
      totalCount: allRecords.length,
      yearMin,
      yearMax,
      allRecords,
    },
  };
}

export function sliceMovieLensRecords(
  allRecords: RawSourceRecord[],
  options: MovieLensImportOptions
): RawSourceRecord[] {
  const filtered =
    options.minYear !== null
      ? allRecords.filter((r) => r.year !== null && r.year >= options.minYear!)
      : allRecords;

  const ordered =
    options.sortMode === 'recent'
      ? [...filtered].sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
      : filtered;

  return ordered.slice(0, Math.max(1, options.limit));
}

export function parseCsvToRawRecords(csvText: string): {
  records: RawSourceRecord[];
  error?: string;
} {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return { records: [], error: 'CSV 至少需要包含表头行和 1 行数据记录。' };
  }

  const headers = rows[0].map((h) => {
    const key = h.toLowerCase().replace(/[\s_-]+/g, '');
    return HEADER_ALIASES[key] || HEADER_ALIASES[h.trim()] || 'ignore';
  });

  if (!headers.includes('title')) {
    return {
      records: [],
      error: '未识别到标题列，请确认表头包含 title / 名称 / 片名 / 书名（支持 MovieLens movies.csv 或下载示例模板）。',
    };
  }

  const stamp = Date.now().toString().slice(-4);
  const records: RawSourceRecord[] = [];

  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const obj: Partial<Record<keyof RawSourceRecord, string>> = {};
    headers.forEach((field, colIdx) => {
      if (field !== 'ignore' && cells[colIdx] !== undefined) {
        obj[field] = cells[colIdx];
      }
    });

    const title = (obj.title || '').trim();
    if (!title) continue;

    const domain = normalizeDomain(obj.domain);
    const source = normalizeSource(obj.source, domain);
    const cleanText = (v?: string) => (!v || /^null$/i.test(v.trim()) || !v.trim() ? null : v.trim());

    records.push({
      rawId: cleanText(obj.rawId) || `CSV-${stamp}-${i}`,
      source,
      domain,
      title,
      creator: cleanText(obj.creator),
      year: parseOptionalNumber(obj.year),
      rating: parseOptionalNumber(obj.rating),
      durationOrLength: parseOptionalNumber(obj.durationOrLength),
      genre: cleanText(obj.genre),
      country: cleanText(obj.country),
      description: cleanText(obj.description),
    });
  }

  if (records.length === 0) {
    return { records: [], error: 'CSV 中未解析出有效数据行，请检查内容。' };
  }

  return { records };
}

export function downloadCsvTemplate(): void {
  const header = ['rawId', 'domain', 'title', 'creator', 'year', 'rating', 'durationOrLength', 'genre', 'country', 'description'];
  const examples = [
    ['TMP-01', 'Movie', '《重庆森林》 (1994)', '王家卫', '1994', '8.8', '102', '爱情/剧情', '中国香港', '都市孤独与错过情绪代表作'],
    ['TMP-02', 'Book', '《解忧杂货店》', '东野圭吾', '2012', '8.5', '', '剧情', '日本', '留空页数以演示缺失值修复'],
    ['TMP-03', 'Music', 'Summer (OST)', '久石让', '1999', '9.3', '165', '音乐', '日本', '菊次郎的夏天经典钢琴配乐'],
  ];

  const escapeCell = (s: string) =>
    /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;

  const csvContent =
    '\uFEFF' +
    [header, ...examples].map((line) => line.map(escapeCell).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '数据预处理导入模板.csv';
  a.click();
  URL.revokeObjectURL(url);
}
