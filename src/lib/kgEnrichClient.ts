import {
  AlignmentCandidate,
  DomainSource,
  EnrichProvider,
  EntityNode,
  EntityType,
  KnowledgeGraphData,
  RelationType,
} from '../types/kg';

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface EnrichedRelationItem {
  relation: RelationType;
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

export interface EnrichedPayload {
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
  provider?: EnrichProvider;
  cached?: boolean;
}

export interface ExpandResponse {
  items: EnrichedPayload[];
  sources: GroundedSource[];
  provider?: EnrichProvider;
}

export interface MergeEnrichedResult {
  nextGraph: KnowledgeGraphData;
  primaryNodes: EntityNode[];
  addedNodesCount: number;
  addedEdgesCount: number;
  addedNodeDetails: Array<{ id: string; name: string; type: EntityType }>;
  addedEdgeDetails: Array<{ sourceName: string; relation: RelationType; targetName: string }>;
  potentialAlignments: AlignmentCandidate[];
  provider?: EnrichProvider;
  sources: GroundedSource[];
}

export interface RemoteEntityCandidate {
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

export async function fetchRemoteCandidates(
  query: string,
  typeHint: string = 'ALL'
): Promise<RemoteEntityCandidate[]> {
  const res = await fetch('/api/kg/search-candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, typeHint }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return [];
  return Array.isArray(data.candidates) ? (data.candidates as RemoteEntityCandidate[]) : [];
}

export async function fetchEnrichedEntity(
  query: string,
  typeHint: string = 'ALL',
  wikidataId?: string,
  extra?: { musicbrainzId?: string; creatorHint?: string }
): Promise<EnrichedPayload> {
  const res = await fetch('/api/kg/enrich', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      typeHint,
      wikidataId,
      musicbrainzId: extra?.musicbrainzId,
      creatorHint: extra?.creatorHint,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `检索失败 (HTTP ${res.status})`);
  }
  return data as EnrichedPayload;
}

export async function fetchExpandedMovies(params: {
  query?: string;
  seedNames: string[];
  preferredGenres: string[];
  preferredThemes: string[];
  existingMovieNames: string[];
}): Promise<ExpandResponse> {
  const res = await fetch('/api/kg/expand-from-query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `扩充失败 (HTTP ${res.status})`);
  }
  return data as ExpandResponse;
}

function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[《》「」()（）·\s\-_]/g, '')
    .trim();
}

function areNamesPotentiallySimilar(a: string, b: string): boolean {
  const na = normalizeForCompare(a);
  const nb = normalizeForCompare(b);
  if (!na || !nb || na === nb) return false;
  if (na.length >= 2 && nb.length >= 2 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  // Character overlap heuristic for short CJK or English names
  if (na.length >= 3 && nb.length >= 3) {
    const setA = new Set(na.split(''));
    let hit = 0;
    for (const ch of new Set(nb.split(''))) {
      if (setA.has(ch)) hit++;
    }
    const ratio = hit / Math.max(setA.size, new Set(nb.split('')).size);
    if (ratio >= 0.72) return true;
  }
  return false;
}

/**
 * Pure helper converting one or more server-returned EnrichedPayload records
 * into deduplicated EntityNode[] and RelationEdge[] merged into the current graph,
 * while recording detailed added triples and potential alignment candidates for KG review.
 */
export function mergeEnrichedIntoGraph(
  prev: KnowledgeGraphData,
  payloads: EnrichedPayload[]
): MergeEnrichedResult {
  const nextNodes = [...prev.nodes];
  const nextEdges = [...prev.edges];
  const existingOriginalNodes = [...prev.nodes];
  const primaryNodes: EntityNode[] = [];
  const addedNodeDetails: Array<{ id: string; name: string; type: EntityType }> = [];
  const addedEdgeDetails: Array<{ sourceName: string; relation: RelationType; targetName: string }> = [];
  const potentialAlignments: AlignmentCandidate[] = [];
  const seenAlignPairs = new Set<string>();
  let addedNodesCount = 0;
  let addedEdgesCount = 0;

  const getNodeExternalId = (id: string): string | null => {
    const wd = id.match(/(?:^|_)(Q\d+)$/);
    if (wd) return wd[1];
    const mb = id.match(/(?:^|_)(mb_[0-9a-f-]{8,36})$/i);
    if (mb) return mb[1];
    return null;
  };

  const getExistingCreators = (nodeId: string): string[] => {
    const creatorRels: RelationType[] = ['COMPOSED_BY', 'DIRECTED_BY', 'WRITTEN_BY'];
    const out: string[] = [];
    for (const e of nextEdges) {
      if (e.source !== nodeId || !creatorRels.includes(e.type)) continue;
      const target = nextNodes.find((n) => n.id === e.target);
      if (target) out.push(target.name.trim().toLowerCase());
    }
    return out;
  };

  const findByNameAndType = (
    name: string,
    type: EntityNode['type'],
    year?: number,
    externalId?: string,
    creatorNames: string[] = []
  ): EntityNode | undefined => {
    if (externalId) {
      const byExt = nextNodes.find((n) => getNodeExternalId(n.id) === externalId);
      if (byExt) return byExt;
    }
    const clean = name.trim().toLowerCase();
    const incomingCreators = creatorNames.map((c) => c.trim().toLowerCase()).filter(Boolean);

    return nextNodes.find((n) => {
      if (n.type !== type) return false;
      const nameHit =
        n.name.toLowerCase() === clean ||
        (n.enName && n.enName.toLowerCase() === clean) ||
        (n.aliases || []).some((a) => a.toLowerCase() === clean);
      if (!nameHit) return false;

      // Distinct external IDs (e.g. two Wikidata QIDs or two MusicBrainz recordings) -> keep separate!
      const existingExt = getNodeExternalId(n.id);
      if (externalId && existingExt && existingExt !== externalId) return false;

      // Same title + same type, but clearly different release years (e.g. 1984 vs 2021 Dune) -> keep separate!
      if (year && n.year && Math.abs(n.year - year) > 1) return false;

      // Same title + same type, both have known creators with zero overlap -> keep separate!
      if (incomingCreators.length > 0 && (type === 'Music' || type === 'Movie' || type === 'Book')) {
        const existingCreators = getExistingCreators(n.id);
        if (existingCreators.length > 0) {
          const overlaps = incomingCreators.some((ic) =>
            existingCreators.some((ec) => ec === ic || ec.includes(ic) || ic.includes(ec))
          );
          if (!overlaps) return false;
        }
      }

      return true;
    });
  };

  const checkPotentialAlignment = (created: EntityNode) => {
    for (const old of existingOriginalNodes) {
      if (old.type !== created.type || old.id === created.id) continue;
      if (
        areNamesPotentiallySimilar(created.name, old.name) ||
        (created.enName && old.enName && areNamesPotentiallySimilar(created.enName, old.enName))
      ) {
        const pairKey = `${old.id}::${created.name}`;
        if (seenAlignPairs.has(pairKey)) continue;
        seenAlignPairs.add(pairKey);
        potentialAlignments.push({
          id: `al_web_${Date.now()}_${potentialAlignments.length}`,
          entityType: old.type,
          leftName: old.name,
          leftSource: old.source || '图谱已有实体',
          leftMeta: [old.role, old.year, old.country].filter(Boolean).join(' · ') || old.type,
          rightName: created.name,
          rightSource: '联网增量检索',
          rightMeta: [created.role, created.year, created.country].filter(Boolean).join(' · ') || created.enName || created.type,
          targetNodeId: old.id,
          status: 'pending',
        });
        break;
      }
    }
  };

  const mapProviderToDomainSource = (provider?: EnrichProvider): DomainSource => {
    if (provider === 'OpenLibrary公开库') return '豆瓣读书/OpenLibrary';
    if (provider === 'MusicBrainz公开库') return '网易云音乐/MusicBrainz';
    if (provider === 'DeepSeek兜底') return 'DeepSeek补全';
    return 'Wikidata对齐';
  };

  const upsertEntity = (
    spec: {
      name: string;
      enName?: string;
      type: 'Movie' | 'Book' | 'Music' | 'Person';
      year?: number;
      rating?: number;
      duration?: number;
      country?: string;
      role?: string;
      description?: string;
    },
    provider?: EnrichProvider,
    externalId?: string,
    creatorNames: string[] = []
  ): EntityNode => {
    const existing = findByNameAndType(spec.name, spec.type, spec.year, externalId, creatorNames);
    if (existing) return existing;
    const prefix =
      spec.type === 'Movie'
        ? 'm'
        : spec.type === 'Book'
          ? 'b'
          : spec.type === 'Music'
            ? 's'
            : 'p';
    const created: EntityNode = {
      id: externalId
        ? `${prefix}_${externalId}`
        : `${prefix}_web_${Date.now()}_${addedNodesCount}`,
      name: spec.name.trim(),
      enName: spec.enName,
      type: spec.type,
      year: spec.year,
      rating: spec.rating,
      popularity: 80,
      duration: spec.duration,
      country: spec.country,
      role: spec.role,
      description: spec.description,
      source: mapProviderToDomainSource(provider),
      coverVariant:
        spec.type === 'Movie'
          ? spec.description && /科幻|宇宙|太空|未来|虫洞|黑洞|space|sci-fi/i.test(spec.description)
            ? 'scifi'
            : spec.description && /动画|音乐|钢琴|童|music|animated/i.test(spec.description)
              ? 'score'
              : 'drama'
          : undefined,
    };
    nextNodes.push(created);
    addedNodesCount++;
    addedNodeDetails.push({ id: created.id, name: created.name, type: created.type });
    checkPotentialAlignment(created);
    return created;
  };

  const nodeNameById = (id: string) => nextNodes.find((n) => n.id === id)?.name || id;

  const addEdgeUnique = (
    source: string,
    target: string,
    type: RelationType,
    weight: number,
    evidence?: string
  ) => {
    if (source === target) return;
    const exists = nextEdges.some(
      (e) => e.source === source && e.target === target && e.type === type
    );
    if (exists) return;
    nextEdges.push({
      id: `e_web_${Date.now()}_${addedEdgesCount}`,
      source,
      target,
      type,
      weight,
      evidence,
    });
    addedEdgesCount++;
    addedEdgeDetails.push({
      sourceName: nodeNameById(source),
      relation: type,
      targetName: nodeNameById(target),
    });
  };

  const collectedSources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  let primaryProvider: EnrichProvider | undefined;

  for (const payload of payloads) {
    if (!primaryProvider && payload.provider) primaryProvider = payload.provider;
    for (const s of payload.sources || []) {
      if (s.url && !seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        collectedSources.push(s);
      }
    }

    const wdMatch = (payload.sources || [])
      .map((s) => s.url.match(/wikidata\.org\/wiki\/(Q\d+)$/)?.[1])
      .find(Boolean);
    const mbMatch = (payload.sources || [])
      .map((s) => s.url.match(/musicbrainz\.org\/recording\/([0-9a-f-]{36})$/i)?.[1])
      .find(Boolean);
    const externalId = wdMatch || (mbMatch ? `mb_${mbMatch.slice(0, 12)}` : undefined);
    const primaryCreators = payload.related
      .filter((r) => r.direction === 'out' && (r.relation === 'COMPOSED_BY' || r.relation === 'DIRECTED_BY' || r.relation === 'WRITTEN_BY'))
      .map((r) => r.entity.name);
    const pNode = upsertEntity(payload.primary, payload.provider, externalId, primaryCreators);
    primaryNodes.push(pNode);

    for (const gName of payload.genres) {
      const gNode = nextNodes.find((n) => n.type === 'Genre' && n.name === gName);
      if (gNode) addEdgeUnique(pNode.id, gNode.id, 'HAS_GENRE', 0.72, `${payload.provider || '公开库'}自动映射`);
    }
    for (const tName of payload.themes) {
      const tNode = nextNodes.find((n) => n.type === 'Theme' && n.name === tName);
      if (tNode) addEdgeUnique(pNode.id, tNode.id, 'SHARES_THEME', 0.88, `${payload.provider || '公开库'}自动映射`);
    }
    for (const mName of payload.moods) {
      const mNode = nextNodes.find((n) => n.type === 'Mood' && n.name === mName);
      if (mNode) addEdgeUnique(pNode.id, mNode.id, 'HAS_MOOD', 0.76, `${payload.provider || '公开库'}自动映射`);
    }

    if (pNode.type === 'Movie' && pNode.year) {
      const eraId =
        pNode.year < 1990
          ? 'era_classic'
          : pNode.year < 2000
            ? 'era_90s'
            : pNode.year < 2010
              ? 'era_00s'
              : 'era_10s';
      if (nextNodes.some((n) => n.id === eraId)) {
        addEdgeUnique(pNode.id, eraId, 'PRODUCED_IN', 0.45);
      }
    }

    for (const rel of payload.related) {
      const rNode = upsertEntity(rel.entity, payload.provider);
      const src = rel.direction === 'in' ? rNode.id : pNode.id;
      const dst = rel.direction === 'in' ? pNode.id : rNode.id;
      addEdgeUnique(src, dst, rel.relation, rel.weight ?? 0.9, rel.evidence || `${payload.provider || '公开库'}关系`);

      if (rNode.type === 'Book' || rNode.type === 'Music') {
        for (const tName of payload.themes.slice(0, 1)) {
          const tNode = nextNodes.find((n) => n.type === 'Theme' && n.name === tName);
          if (tNode) addEdgeUnique(rNode.id, tNode.id, 'SHARES_THEME', 0.82);
        }
      }
    }
  }

  return {
    nextGraph: { nodes: nextNodes, edges: nextEdges },
    primaryNodes,
    addedNodesCount,
    addedEdgesCount,
    addedNodeDetails,
    addedEdgeDetails,
    potentialAlignments,
    provider: primaryProvider,
    sources: collectedSources,
  };
}
