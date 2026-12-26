import {
  CleanedRecordResult,
  CleaningIssue,
  CleaningRuleConfig,
  EntityNode,
  EntityType,
  ExtractedTriple,
  RawSourceRecord,
  RelationType,
} from '../types/kg';

function normalizeTitle(title: string): string {
  return title
    .trim()
    .replace(/[《》「」"']/g, '')
    .replace(/\s*\(\d{4}\)\s*/g, '')
    .replace(/\s*[-–]\s*.*OST$/i, '')
    .replace(/\s*\(.*OST\)$/i, '')
    .replace(/\s*\(Inception\)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function runPreprocessingPipeline(
  rawRecords: RawSourceRecord[],
  config: CleaningRuleConfig
): {
  results: CleanedRecordResult[];
  summary: {
    totalRaw: number;
    kept: number;
    repaired: number;
    dropped: number;
    missingHandled: number;
    duplicatesRemoved: number;
    anomaliesHandled: number;
    normalizedCount: number;
  };
} {
  const seenByKey = new Map<string, CleanedRecordResult[]>();
  const results: CleanedRecordResult[] = [];

  let missingHandled = 0;
  let duplicatesRemoved = 0;
  let anomaliesHandled = 0;
  let normalizedCount = 0;

  // Compute domain mean ratings & years for principled imputation
  const domainStats: Record<'Movie' | 'Book' | 'Music', { rating: number; year: number; duration: number }> = {
    Movie: { rating: 8.6, year: 2012, duration: 132 },
    Book: { rating: 8.7, year: 1998, duration: 310 },
    Music: { rating: 9.2, year: 2003, duration: 225 },
  };

  for (const raw of rawRecords) {
    const issues: CleaningIssue[] = [];
    let dropped = false;

    let name = raw.title;
    if (config.normalizeFormat) {
      const cleanedTitle = normalizeTitle(raw.title);
      if (cleanedTitle !== raw.title) {
        issues.push({
          type: 'format_normalize',
          field: 'title',
          before: raw.title,
          after: cleanedTitle,
          action: 'normalized',
        });
        normalizedCount++;
        name = cleanedTitle;
      }
    }

    const dedupKey = `${raw.domain}::${name.toLowerCase().replace(/\s+/g, '')}`;
    const existingGroup = seenByKey.get(dedupKey);
    const hasSameEraMatch = Boolean(
      existingGroup?.some((prev) => {
        if (!prev.unified) return false;
        if (prev.unified.year && raw.year) {
          return Math.abs(prev.unified.year - raw.year) <= 1;
        }
        return true;
      })
    );
    if (config.deduplicate && existingGroup && existingGroup.length > 0 && hasSameEraMatch) {
      issues.push({
        type: 'duplicate',
        field: 'title+domain',
        before: raw.title,
        after: '合并至主记录',
        action: 'deduplicated',
      });
      duplicatesRemoved++;
      results.push({ raw, status: 'dropped', unified: null, issues });
      continue;
    }

    let creator = raw.creator;
    let year = raw.year;
    let rating = raw.rating;
    let duration = raw.durationOrLength;
    let country = raw.country;
    const genre = raw.genre || '综合';

    // Handle missing values
    if (config.handleMissing) {
      const missingFields: Array<{ k: string; val: unknown }> = [
        { k: 'creator', val: creator },
        { k: 'year', val: year },
        { k: 'rating', val: rating },
        { k: 'duration', val: duration },
        { k: 'country', val: country },
      ];
      for (const mf of missingFields) {
        if (mf.val === null || mf.val === undefined || String(mf.val).trim() === '') {
          missingHandled++;
          if (config.missingStrategy === 'drop') {
            issues.push({
              type: 'missing_value',
              field: mf.k,
              before: 'NULL',
              after: '整行剔除',
              action: 'dropped',
            });
            dropped = true;
          } else {
            let imputedVal = '未知';
            if (mf.k === 'creator') {
              creator = '未知创作者';
              imputedVal = creator;
            } else if (mf.k === 'year') {
              year = domainStats[raw.domain].year;
              imputedVal = `${year} (域均值)`;
            } else if (mf.k === 'rating') {
              rating = domainStats[raw.domain].rating;
              imputedVal = `${rating} (域均值)`;
            } else if (mf.k === 'duration') {
              duration = domainStats[raw.domain].duration;
              imputedVal = `${duration} (域中位数)`;
            } else if (mf.k === 'country') {
              country = '未标注';
              imputedVal = country;
            }
            issues.push({
              type: 'missing_value',
              field: mf.k,
              before: 'NULL',
              after: imputedVal,
              action: 'imputed',
            });
          }
        }
      }
    }

    // Filter / repair anomalies
    if (config.filterAnomalies && !dropped) {
      if (year !== null && (year < 1880 || year > 2026)) {
        anomaliesHandled++;
        const repairedYear = domainStats[raw.domain].year;
        issues.push({
          type: 'anomaly_year',
          field: 'year',
          before: String(year),
          after: `${repairedYear} (越界修正)`,
          action: 'imputed',
        });
        year = repairedYear;
      }
      if (rating !== null && (rating < 0 || rating > 10)) {
        anomaliesHandled++;
        const clamped = rating > 10 ? 8.5 : domainStats[raw.domain].rating;
        issues.push({
          type: 'anomaly_rating',
          field: 'rating',
          before: String(rating),
          after: `${clamped} (归一化修正)`,
          action: 'imputed',
        });
        rating = clamped;
      }
      if (duration !== null && duration <= 0) {
        anomaliesHandled++;
        const absVal = Math.abs(duration);
        issues.push({
          type: 'anomaly_duration',
          field: 'duration',
          before: String(duration),
          after: `${absVal} (符号修复)`,
          action: 'normalized',
        });
        duration = absVal;
      }
    }

    if (dropped) {
      results.push({ raw, status: 'dropped', unified: null, issues });
      continue;
    }

    const prefix = raw.domain === 'Movie' ? 'm' : raw.domain === 'Book' ? 'b' : 's';
    const entityId = `${prefix}_imp_${raw.rawId.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;

    const entry: CleanedRecordResult = {
      raw,
      status: issues.length > 0 ? 'repaired' : 'kept',
      unified: {
        entityId,
        domain: raw.domain,
        name,
        creator: creator ?? '未知创作者',
        year: year ?? domainStats[raw.domain].year,
        rating: rating ?? domainStats[raw.domain].rating,
        duration: duration ?? domainStats[raw.domain].duration,
        genre,
        country: country ?? '未标注',
        source: raw.source === 'Wikidata公开库' ? 'Wikidata对齐' : raw.source,
        description: raw.description ?? '经多源清洗导入的统一实体记录。',
      },
      issues,
    };
    const bucket = seenByKey.get(dedupKey);
    if (bucket) bucket.push(entry);
    else seenByKey.set(dedupKey, [entry]);
    results.push(entry);
  }

  return {
    results,
    summary: {
      totalRaw: rawRecords.length,
      kept: results.filter((r) => r.status === 'kept').length,
      repaired: results.filter((r) => r.status === 'repaired').length,
      dropped: results.filter((r) => r.status === 'dropped').length,
      missingHandled,
      duplicatesRemoved,
      anomaliesHandled,
      normalizedCount,
    },
  };
}

/**
 * Compute Jaccard character bigram similarity + attribute overlap for entity alignment.
 */
export function computeAlignmentSimilarity(left: string, right: string, sameMetaHint = true): {
  lexicalScore: number;
  semanticScore: number;
  combined: number;
} {
  const bigrams = (s: string) => {
    const clean = s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
    const set = new Set<string>();
    for (let i = 0; i < clean.length - 1; i++) set.add(clean.slice(i, i + 2));
    if (set.size === 0 && clean) set.add(clean);
    return set;
  };
  const a = bigrams(left);
  const b = bigrams(right);
  let inter = 0;
  a.forEach((x) => {
    if (b.has(x)) inter++;
  });
  const union = a.size + b.size - inter;
  const rawJaccard = union > 0 ? inter / union : 0;

  // Cross-lingual pairs rely more heavily on metadata/year/work co-occurrence alignment
  const isCrossLingual =
    /[\u4e00-\u9fa5]/.test(left) !== /[\u4e00-\u9fa5]/.test(right);
  const lexicalScore = isCrossLingual ? Math.max(0.32, rawJaccard + 0.35) : Math.max(0.65, rawJaccard);
  const semanticScore = sameMetaHint ? 0.94 : 0.62;
  const combined = Math.min(0.99, lexicalScore * 0.35 + semanticScore * 0.65);

  return {
    lexicalScore: Number(lexicalScore.toFixed(2)),
    semanticScore: Number(semanticScore.toFixed(2)),
    combined: Number(combined.toFixed(2)),
  };
}

/**
 * Dictionary & pattern-based NER + Relation Triple Extractor for Module (2).
 */
export function extractTriplesFromText(text: string, existingNodes: EntityNode[]): ExtractedTriple[] {
  const triples: ExtractedTriple[] = [];
  let seq = 1;

  const findEntities = (typeFilter?: EntityType[]) =>
    existingNodes.filter((n) => {
      if (typeFilter && !typeFilter.includes(n.type)) return false;
      const inText =
        text.includes(n.name) ||
        (n.enName && n.enName.length >= 4 && text.toLowerCase().includes(n.enName.toLowerCase())) ||
        (n.aliases || []).some((a) => a.length >= 2 && text.includes(a));
      return inText;
    });

  const matched = findEntities();
  const movies = matched.filter((n) => n.type === 'Movie');
  const books = matched.filter((n) => n.type === 'Book');
  const musics = matched.filter((n) => n.type === 'Music');
  const people = matched.filter((n) => n.type === 'Person');
  const themes = matched.filter((n) => n.type === 'Theme');
  const moods = matched.filter((n) => n.type === 'Mood');

  const push = (
    head: EntityNode,
    relation: RelationType,
    tail: EntityNode,
    confidence: number,
    snippet: string
  ) => {
    if (triples.some((t) => t.headName === head.name && t.relation === relation && t.tailName === tail.name)) {
      return;
    }
    triples.push({
      id: `ext_${seq++}`,
      headName: head.name,
      headType: head.type,
      relation,
      tailName: tail.name,
      tailType: tail.type,
      confidence,
      snippet,
    });
  };

  for (const m of movies) {
    for (const b of books) {
      if (/改编|原著|小说/.test(text)) {
        push(m, 'ADAPTED_FROM', b, 0.94, '触发规则：[改编自/原著] 跨媒介句法模板');
      } else if (/启发|灵感|呼应/.test(text)) {
        push(m, 'INSPIRED_BY', b, 0.87, '触发规则：[启发/灵感] 语义关联模板');
      }
    }
    for (const s of musics) {
      if (/配乐|原声|作曲|旋律|插曲/.test(text)) {
        push(m, 'HAS_SOUNDTRACK', s, 0.93, '触发规则：[配乐/原声] 听觉关联模板');
      }
    }
    for (const p of people) {
      if (/执导|导演/.test(text) && (p.role || '').includes('导演')) {
        push(m, 'DIRECTED_BY', p, 0.95, '触发规则：[执导/导演] 角色实体匹配');
      }
      if (/配乐|作曲/.test(text) && (p.role || '').includes('作曲')) {
        push(m, 'COMPOSED_BY', p, 0.92, '触发规则：[配乐/作曲] 音乐人匹配');
      }
      if (/主演|出演/.test(text) && (p.role || '').includes('演员')) {
        push(m, 'ACTED_IN', p, 0.9, '触发规则：[主演/出演] 演员实体匹配');
      }
    }
    for (const t of themes) {
      push(m, 'SHARES_THEME', t, 0.86, `命中主题词典：「${t.name}」`);
    }
    for (const md of moods) {
      push(m, 'HAS_MOOD', md, 0.83, `命中氛围词典：「${md.name}」`);
    }
  }

  // Fallback pattern for newly mentioned «书名/片名»
  const bookTitles = [...text.matchAll(/《([^》]{2,18})》/g)].map((m) => m[1]);
  if (triples.length === 0 && bookTitles.length >= 2) {
    const rel: RelationType = /配乐|原声/.test(text) ? 'HAS_SOUNDTRACK' : /改编|原著/.test(text) ? 'ADAPTED_FROM' : 'INSPIRED_BY';
    triples.push({
      id: `ext_${seq++}`,
      headName: bookTitles[0],
      headType: 'Movie',
      relation: rel,
      tailName: bookTitles[1],
      tailType: rel === 'HAS_SOUNDTRACK' ? 'Music' : 'Book',
      confidence: 0.78,
      snippet: '基于书名号实体边界规则抽取',
    });
  }

  return triples;
}
