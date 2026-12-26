import {
  AlgorithmMode,
  AlgorithmParams,
  EntityNode,
  KnowledgeGraphData,
  PathStep,
  RecommendationItem,
  SemanticPath,
  UserProfile,
} from '../types/kg';
import { ENTITY_META, RELATION_META } from './constants';
import { buildAdjacency, buildNodeMap } from './graphStore';

export const DEFAULT_ALGO_PARAMS: AlgorithmParams = {
  alphaPath: 0.42,
  betaCross: 0.30,
  gammaAttr: 0.18,
  deltaQuality: 0.10,
  mmrLambda: 0.86,
  topK: 8,
};

function getAttributeSet(
  nodeId: string,
  adj: ReturnType<typeof buildAdjacency>,
  nodeMap: Map<string, EntityNode>
): { genres: Set<string>; themes: Set<string>; moods: Set<string>; people: Set<string>; all: Set<string> } {
  const genres = new Set<string>();
  const themes = new Set<string>();
  const moods = new Set<string>();
  const people = new Set<string>();
  const all = new Set<string>();

  for (const nb of adj.get(nodeId) || []) {
    const target = nodeMap.get(nb.neighborId);
    if (!target) continue;
    if (target.type === 'Genre') {
      genres.add(target.name);
      all.add(`G:${target.name}`);
    } else if (target.type === 'Theme') {
      themes.add(target.name);
      all.add(`T:${target.name}`);
    } else if (target.type === 'Mood') {
      moods.add(target.name);
      all.add(`M:${target.name}`);
    } else if (target.type === 'Person') {
      people.add(target.name);
      all.add(`P:${target.name}`);
    }
  }
  return { genres, themes, moods, people, all };
}

function jaccardSet(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  a.forEach((x) => {
    if (b.has(x)) inter++;
  });
  return inter / Math.sqrt(a.size * b.size); // cosine similarity on binary vectors
}

function formatPathSummary(steps: PathStep[]): string {
  return steps
    .map((s, idx) => {
      if (idx === 0) return `${s.nodeName} (${ENTITY_META[s.nodeType].label})`;
      const rel = s.edgeType ? RELATION_META[s.edgeType].label : '关联';
      return `—[${rel}]→ ${s.nodeName}`;
    })
    .join(' ');
}

/**
 * Multi-hop Cross-Domain Knowledge Graph Movie Recommender.
 * Supports 4 real algorithmic modes for live comparison & ablation:
 * - kg_cross: full multi-hop KG (Movie + Book + Music seeds) + cross-domain boost + cosine attr + quality + MMR
 * - kg_single: restricted strictly to Movie seeds & non-Book/Music hops
 * - item_cf: binary attribute cosine similarity against user profile vector
 * - popularity: normalized quality/popularity baseline
 */
export function recommendMovies(
  data: KnowledgeGraphData,
  profile: UserProfile,
  mode: AlgorithmMode = 'kg_cross',
  params: AlgorithmParams = DEFAULT_ALGO_PARAMS
): RecommendationItem[] {
  const nodeMap = buildNodeMap(data);
  const adj = buildAdjacency(data);

  const interactedIds = new Set(profile.interactions.map((i) => i.nodeId));
  const candidateMovies = data.nodes.filter((n) => n.type === 'Movie' && !interactedIds.has(n.id));

  // Filter seeds based on algorithm mode
  const effectiveSeeds = profile.interactions.filter((item) => {
    const node = nodeMap.get(item.nodeId);
    if (!node) return false;
    if (mode === 'kg_single') return node.type === 'Movie';
    return true;
  });

  // Build user attribute profile vector
  const userAttrs = new Set<string>();
  const userGenres = new Set<string>(profile.preferredGenres);
  const userThemes = new Set<string>(profile.preferredThemes);
  profile.preferredGenres.forEach((g) => userAttrs.add(`G:${g}`));
  profile.preferredThemes.forEach((t) => userAttrs.add(`T:${t}`));

  for (const s of effectiveSeeds) {
    const attrs = getAttributeSet(s.nodeId, adj, nodeMap);
    attrs.all.forEach((k) => userAttrs.add(k));
    attrs.genres.forEach((g) => userGenres.add(g));
    attrs.themes.forEach((t) => userThemes.add(t));
  }

  // Propagate multi-hop path energy from seeds to candidate Movies (depth <= 2 for precision & speed)
  const moviePathAccum = new Map<string, number>();
  const movieCrossAccum = new Map<string, number>();
  const moviePaths = new Map<string, SemanticPath[]>();

  if (mode === 'kg_cross' || mode === 'kg_single') {
    for (const seed of effectiveSeeds) {
      const seedNode = nodeMap.get(seed.nodeId);
      if (!seedNode) continue;
      const seedWeight = seed.rating / 5;
      const isCrossSeed = seedNode.type === 'Book' || seedNode.type === 'Music';

      // Hop 1 neighbors
      const hop1List = adj.get(seed.nodeId) || [];
      for (const h1 of hop1List) {
        const n1 = nodeMap.get(h1.neighborId);
        if (!n1) continue;
        if (mode === 'kg_single' && (n1.type === 'Book' || n1.type === 'Music')) continue;

        const w1 = seedWeight * h1.edge.weight;

        // Direct 1-hop to candidate movie (e.g. Book <-[ADAPTED_FROM]- Movie, Music <-[HAS_SOUNDTRACK]- Movie)
        if (n1.type === 'Movie' && !interactedIds.has(n1.id)) {
          const score = w1 * 1.15;
          moviePathAccum.set(n1.id, (moviePathAccum.get(n1.id) || 0) + score);
          if (isCrossSeed) {
            movieCrossAccum.set(n1.id, (movieCrossAccum.get(n1.id) || 0) + w1 * 1.25);
          }
          const steps: PathStep[] = [
            { nodeId: seedNode.id, nodeName: seedNode.name, nodeType: seedNode.type },
            { nodeId: n1.id, nodeName: n1.name, nodeType: n1.type, edgeType: h1.edge.type, edgeDirection: h1.direction },
          ];
          const list = moviePaths.get(n1.id) || [];
          list.push({
            steps,
            score,
            isCrossDomain: isCrossSeed,
            sourceSeedId: seedNode.id,
            sourceSeedName: seedNode.name,
            sourceSeedDomain: seedNode.type,
            summary: formatPathSummary(steps),
          });
          moviePaths.set(n1.id, list);
        }

        // Hop 2 from intermediate node (Person, Theme, Genre, Mood, Movie, Book, Music)
        if (n1.type === 'Era') continue; // skip noisy era hubs for path scoring
        const hubDiscount = n1.type === 'Genre' ? 0.45 : n1.type === 'Mood' ? 0.65 : n1.type === 'Theme' ? 0.85 : 1.0;

        for (const h2 of adj.get(h1.neighborId) || []) {
          if (h2.neighborId === seed.nodeId) continue;
          const n2 = nodeMap.get(h2.neighborId);
          if (!n2 || n2.type !== 'Movie' || interactedIds.has(n2.id)) continue;

          const score = w1 * h2.edge.weight * hubDiscount * 0.62;
          moviePathAccum.set(n2.id, (moviePathAccum.get(n2.id) || 0) + score);
          if (isCrossSeed) {
            movieCrossAccum.set(n2.id, (movieCrossAccum.get(n2.id) || 0) + score * 0.95);
          }

          const list = moviePaths.get(n2.id) || [];
          if (list.length < 18) {
            const steps: PathStep[] = [
              { nodeId: seedNode.id, nodeName: seedNode.name, nodeType: seedNode.type },
              { nodeId: n1.id, nodeName: n1.name, nodeType: n1.type, edgeType: h1.edge.type, edgeDirection: h1.direction },
              { nodeId: n2.id, nodeName: n2.name, nodeType: n2.type, edgeType: h2.edge.type, edgeDirection: h2.direction },
            ];
            list.push({
              steps,
              score,
              isCrossDomain: isCrossSeed,
              sourceSeedId: seedNode.id,
              sourceSeedName: seedNode.name,
              sourceSeedDomain: seedNode.type,
              summary: formatPathSummary(steps),
            });
            moviePaths.set(n2.id, list);
          }
        }
      }
    }
  }

  // Normalize accumulators cleanly into [0, 1]
  const maxPathRaw = Math.max(0.001, ...Array.from(moviePathAccum.values()));
  const maxCrossRaw = Math.max(0.001, ...Array.from(movieCrossAccum.values()));

  // Weight normalization so alpha+beta+gamma+delta sum smoothly
  const weightSum = Math.max(0.001, params.alphaPath + params.betaCross + params.gammaAttr + params.deltaQuality);
  const wAlpha = params.alphaPath / weightSum;
  const wBeta = params.betaCross / weightSum;
  const wGamma = params.gammaAttr / weightSum;
  const wDelta = params.deltaQuality / weightSum;

  const scored: RecommendationItem[] = candidateMovies.map((movie) => {
    const mAttrs = getAttributeSet(movie.id, adj, nodeMap);
    const qualityRaw = ((movie.rating ?? 7.5) / 10) * 0.65 + ((movie.popularity ?? 70) / 100) * 0.35;
    const attrRaw = jaccardSet(userAttrs, mAttrs.all);
    const pathRaw = (moviePathAccum.get(movie.id) || 0) / maxPathRaw;
    const crossRaw = (movieCrossAccum.get(movie.id) || 0) / maxCrossRaw;

    let pathScore = 0;
    let crossDomainScore = 0;
    let attrScore = 0;
    let qualityScore = 0;
    let total = 0;

    if (mode === 'popularity') {
      qualityScore = qualityRaw;
      total = qualityScore;
    } else if (mode === 'item_cf') {
      // Only attribute overlap + small quality prior (no multi-hop KG paths)
      attrScore = attrRaw * 0.85;
      qualityScore = qualityRaw * 0.15;
      total = attrScore + qualityScore;
    } else if (mode === 'kg_single') {
      pathScore = pathRaw * (wAlpha + wBeta * 0.5);
      attrScore = attrRaw * (wGamma + wBeta * 0.5);
      qualityScore = qualityRaw * wDelta;
      total = pathScore + attrScore + qualityScore;
    } else {
      pathScore = pathRaw * wAlpha;
      crossDomainScore = crossRaw * wBeta;
      attrScore = attrRaw * wGamma;
      qualityScore = qualityRaw * wDelta;
      total = pathScore + crossDomainScore + attrScore + qualityScore;
    }

    const sortedPaths = (moviePaths.get(movie.id) || [])
      .sort((a, b) => Number(b.isCrossDomain) - Number(a.isCrossDomain) || b.score - a.score);

    // Deduplicate paths by intermediate node name
    const uniquePaths: SemanticPath[] = [];
    const seenSig = new Set<string>();
    for (const p of sortedPaths) {
      const sig = p.steps.map((s) => s.nodeId).join('>');
      if (!seenSig.has(sig)) {
        seenSig.add(sig);
        uniquePaths.push(p);
      }
      if (uniquePaths.length >= 4) break;
    }

    const linkedBooks: string[] = [];
    const linkedMusic: string[] = [];
    const linkedPeople: string[] = [];
    for (const nb of adj.get(movie.id) || []) {
      const node = nodeMap.get(nb.neighborId);
      if (!node) continue;
      if (node.type === 'Book') linkedBooks.push(node.name);
      if (node.type === 'Music') linkedMusic.push(node.name);
      if (node.type === 'Person') linkedPeople.push(node.name);
    }

    const sharedGenres = [...mAttrs.genres].filter((g) => userGenres.has(g));
    const sharedThemes = [...mAttrs.themes].filter((t) => userThemes.has(t));
    const sharedMoods = [...mAttrs.moods];

    let reasonSummary = '';
    if (mode === 'popularity') {
      reasonSummary = `基于全局评分(${movie.rating})与热度(${movie.popularity})排序`;
    } else if (uniquePaths.length > 0) {
      const top = uniquePaths[0];
      reasonSummary = top.isCrossDomain
        ? `跨域命中：经由「${top.sourceSeedName}」(${ENTITY_META[top.sourceSeedDomain].label})建立 ${top.steps.length - 1} 跳语义关联`
        : `同域关联：经由「${top.sourceSeedName}」建立多跳关联`;
    } else if (sharedThemes.length > 0) {
      reasonSummary = `共享核心主题：${sharedThemes.join('、')}`;
    } else {
      reasonSummary = `基于类型/氛围向量相似度匹配`;
    }

    return {
      movie,
      score: Number(total.toFixed(4)),
      breakdown: {
        pathScore: Number(pathScore.toFixed(4)),
        crossDomainScore: Number(crossDomainScore.toFixed(4)),
        attrScore: Number(attrScore.toFixed(4)),
        qualityScore: Number(qualityScore.toFixed(4)),
        total: Number(total.toFixed(4)),
      },
      evidencePaths: uniquePaths,
      sharedGenres,
      sharedThemes,
      sharedMoods,
      linkedBooks,
      linkedMusic,
      linkedPeople,
      reasonSummary,
      rank: 0,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  // MMR Diversity Reranking for Top-K
  if (mode === 'kg_cross' && params.mmrLambda < 0.99) {
    const selected: RecommendationItem[] = [];
    const pool = [...scored];
    const genreCache = new Map<string, Set<string>>();
    for (const item of pool) {
      genreCache.set(item.movie.id, getAttributeSet(item.movie.id, adj, nodeMap).all);
    }

    while (selected.length < Math.min(params.topK, pool.length)) {
      let bestIdx = 0;
      let bestMmr = -Infinity;
      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        const rel = cand.score;
        let maxSim = 0;
        for (const s of selected) {
          const sim = jaccardSet(genreCache.get(cand.movie.id)!, genreCache.get(s.movie.id)!);
          if (sim > maxSim) maxSim = sim;
        }
        const mmr = params.mmrLambda * rel - (1 - params.mmrLambda) * maxSim * 0.5;
        if (mmr > bestMmr) {
          bestMmr = mmr;
          bestIdx = i;
        }
      }
      selected.push(pool.splice(bestIdx, 1)[0]);
    }
    return selected.map((item, idx) => ({ ...item, rank: idx + 1 }));
  }

  return scored.slice(0, params.topK).map((item, idx) => ({ ...item, rank: idx + 1 }));
}
