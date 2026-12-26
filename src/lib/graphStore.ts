import {
  EntityNode,
  EntityType,
  GraphStats,
  KnowledgeGraphData,
  PathStep,
  RelationEdge,
  RelationType,
} from '../types/kg';
import { ALL_RELATION_TYPES, PRIMARY_ENTITY_ORDER, RELATION_META } from './constants';

const STORAGE_KEY = 'cinegraph_kg_store_v1';

export interface AdjacencyItem {
  neighborId: string;
  edge: RelationEdge;
  direction: 'out' | 'in';
}

export function loadPersistedGraph(fallback: KnowledgeGraphData): KnowledgeGraphData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneGraph(fallback);
    const parsed = JSON.parse(raw) as KnowledgeGraphData;
    if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges) && parsed.nodes.length > 0) {
      return parsed;
    }
  } catch {
    // ignore storage corruption
  }
  return cloneGraph(fallback);
}

export function savePersistedGraph(data: KnowledgeGraphData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export function cloneGraph(data: KnowledgeGraphData): KnowledgeGraphData {
  return {
    nodes: data.nodes.map((n) => ({ ...n, aliases: n.aliases ? [...n.aliases] : undefined })),
    edges: data.edges.map((e) => ({ ...e })),
  };
}

export function buildAdjacency(data: KnowledgeGraphData): Map<string, AdjacencyItem[]> {
  const adj = new Map<string, AdjacencyItem[]>();
  for (const n of data.nodes) {
    adj.set(n.id, []);
  }
  for (const e of data.edges) {
    if (!adj.has(e.source) || !adj.has(e.target)) continue;
    adj.get(e.source)!.push({ neighborId: e.target, edge: e, direction: 'out' });
    adj.get(e.target)!.push({ neighborId: e.source, edge: e, direction: 'in' });
  }
  return adj;
}

export function buildNodeMap(data: KnowledgeGraphData): Map<string, EntityNode> {
  const map = new Map<string, EntityNode>();
  for (const n of data.nodes) map.set(n.id, n);
  return map;
}

export function computeGraphStats(data: KnowledgeGraphData): GraphStats {
  const byType = {} as Record<EntityType, number>;
  for (const t of PRIMARY_ENTITY_ORDER) byType[t] = 0;
  for (const n of data.nodes) {
    byType[n.type] = (byType[n.type] || 0) + 1;
  }

  const byRelation = {} as Record<RelationType, number>;
  for (const r of ALL_RELATION_TYPES) byRelation[r] = 0;
  let crossDomainEdges = 0;
  const nodeMap = buildNodeMap(data);

  for (const e of data.edges) {
    byRelation[e.type] = (byRelation[e.type] || 0) + 1;
    const s = nodeMap.get(e.source);
    const t = nodeMap.get(e.target);
    if (s && t && (RELATION_META[e.type]?.isCrossDomain || s.type !== t.type)) {
      if (
        (s.type === 'Movie' && (t.type === 'Book' || t.type === 'Music')) ||
        (t.type === 'Movie' && (s.type === 'Book' || s.type === 'Music')) ||
        RELATION_META[e.type]?.isCrossDomain
      ) {
        crossDomainEdges++;
      }
    }
  }

  const n = data.nodes.length;
  const m = data.edges.length;
  const avgDegree = n > 0 ? (2 * m) / n : 0;
  const density = n > 1 ? (2 * m) / (n * (n - 1)) : 0;

  // Connected components via BFS
  const adj = buildAdjacency(data);
  const visited = new Set<string>();
  let connectedComponents = 0;
  for (const node of data.nodes) {
    if (visited.has(node.id)) continue;
    connectedComponents++;
    const queue = [node.id];
    visited.add(node.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nb of adj.get(cur) || []) {
        if (!visited.has(nb.neighborId)) {
          visited.add(nb.neighborId);
          queue.push(nb.neighborId);
        }
      }
    }
  }

  return {
    totalNodes: n,
    totalEdges: m,
    byType,
    byRelation,
    crossDomainEdges,
    avgDegree,
    density,
    connectedComponents,
  };
}

/**
 * Find up to maxPaths shortest/simple semantic paths between sourceId and targetId (max depth 4).
 */
export function findSemanticPaths(
  data: KnowledgeGraphData,
  sourceId: string,
  targetId: string,
  maxHops = 4,
  maxPaths = 5
): PathStep[][] {
  if (sourceId === targetId) return [];
  const nodeMap = buildNodeMap(data);
  const adj = buildAdjacency(data);
  if (!nodeMap.has(sourceId) || !nodeMap.has(targetId)) return [];

  const results: PathStep[][] = [];
  const startNode = nodeMap.get(sourceId)!;
  const queue: { currentId: string; visited: Set<string>; path: PathStep[] }[] = [
    {
      currentId: sourceId,
      visited: new Set([sourceId]),
      path: [{ nodeId: startNode.id, nodeName: startNode.name, nodeType: startNode.type }],
    },
  ];

  while (queue.length > 0 && results.length < maxPaths) {
    const item = queue.shift()!;
    const depth = item.path.length - 1;
    if (depth >= maxHops) continue;

    const neighbors = adj.get(item.currentId) || [];
    // Sort neighbors to prefer high-weight cross-domain semantic links
    const sorted = [...neighbors].sort((a, b) => b.edge.weight - a.edge.weight);

    for (const nb of sorted) {
      if (item.visited.has(nb.neighborId)) continue;
      const nbNode = nodeMap.get(nb.neighborId);
      if (!nbNode) continue;

      const nextPath: PathStep[] = [
        ...item.path,
        {
          nodeId: nbNode.id,
          nodeName: nbNode.name,
          nodeType: nbNode.type,
          edgeType: nb.edge.type,
          edgeDirection: nb.direction,
        },
      ];

      if (nb.neighborId === targetId) {
        results.push(nextPath);
        if (results.length >= maxPaths) break;
      } else if (depth + 1 < maxHops) {
        const nextVisited = new Set(item.visited);
        nextVisited.add(nb.neighborId);
        queue.push({ currentId: nb.neighborId, visited: nextVisited, path: nextPath });
      }
    }
  }

  return results;
}

export interface CypherResult {
  columns: string[];
  rows: Record<string, string | number>[];
  matchedNodeIds: string[];
  matchedEdgeIds: string[];
  elapsedMs: number;
  error?: string;
}

/**
 * Lightweight real Cypher subset query engine executed directly against the KnowledgeGraphData.
 * Supports:
 * - MATCH (a:Type)-[r:REL]->(b:Type) [WHERE ...] [RETURN ...] [ORDER BY ...] [LIMIT n]
 * - MATCH (a:Type)-[r]-(b:Type) [WHERE ...] [RETURN ...]
 * - MATCH (a:Type) [WHERE ...] [RETURN ...] [ORDER BY ...] [LIMIT n]
 */
export function executeCypherQuery(data: KnowledgeGraphData, rawQuery: string): CypherResult {
  const t0 = performance.now();
  const q = rawQuery.trim().replace(/\s+/g, ' ').replace(/;$/, '');
  const nodeMap = buildNodeMap(data);

  const edgePattern =
    /^MATCH\s*\(\s*(\w+)(?::(\w+))?\s*\)\s*-\s*\[\s*(\w+)?(?::(\w+))?\s*\]\s*(->|-)\s*\(\s*(\w+)(?::(\w+))?\s*\)(?:\s+WHERE\s+(.+?))?(?:\s+RETURN\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i;
  const nodePattern =
    /^MATCH\s*\(\s*(\w+)(?::(\w+))?\s*\)(?:\s+WHERE\s+(.+?))?(?:\s+RETURN\s+(.+?))?(?:\s+ORDER\s+BY\s+([\w.]+)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?$/i;

  const evalWhere = (whereStr: string | undefined, vars: Record<string, EntityNode | RelationEdge | undefined>): boolean => {
    if (!whereStr) return true;
    const clauses = whereStr.split(/\s+AND\s+/i);
    for (const clause of clauses) {
      const m = clause.trim().match(/^(\w+)\.(\w+)\s*(=|!=|>=|<=|>|<|CONTAINS)\s*(.+)$/i);
      if (!m) continue;
      const [, varName, prop, op, rawVal] = m;
      const entity = vars[varName] as Record<string, unknown> | undefined;
      if (!entity) return false;
      const actual = entity[prop];
      const cleanedVal = rawVal.trim().replace(/^['"]|['"]$/g, '');
      const numVal = Number(cleanedVal);

      if (op.toUpperCase() === 'CONTAINS') {
        if (!String(actual ?? '').toLowerCase().includes(cleanedVal.toLowerCase())) return false;
      } else if (op === '=') {
        if (String(actual ?? '').toLowerCase() !== cleanedVal.toLowerCase()) return false;
      } else if (op === '!=') {
        if (String(actual ?? '').toLowerCase() === cleanedVal.toLowerCase()) return false;
      } else if (!Number.isNaN(numVal)) {
        const aNum = Number(actual);
        if (Number.isNaN(aNum)) return false;
        if (op === '>' && !(aNum > numVal)) return false;
        if (op === '>=' && !(aNum >= numVal)) return false;
        if (op === '<' && !(aNum < numVal)) return false;
        if (op === '<=' && !(aNum <= numVal)) return false;
      }
    }
    return true;
  };

  const edgeMatch = q.match(edgePattern);
  if (edgeMatch) {
    const [, vA, typeA, vR, relType, arrow, vB, typeB, whereStr, , limitStr] = edgeMatch;
    const directed = arrow === '->';
    const limit = limitStr ? Math.min(Number(limitStr), 120) : 60;
    const rows: Record<string, string | number>[] = [];
    const matchedNodeIds = new Set<string>();
    const matchedEdgeIds = new Set<string>();

    for (const e of data.edges) {
      if (relType && e.type.toLowerCase() !== relType.toLowerCase()) continue;
      const pairs: [string, string][] = directed ? [[e.source, e.target]] : [[e.source, e.target], [e.target, e.source]];
      for (const [idA, idB] of pairs) {
        const nA = nodeMap.get(idA);
        const nB = nodeMap.get(idB);
        if (!nA || !nB) continue;
        if (typeA && nA.type.toLowerCase() !== typeA.toLowerCase()) continue;
        if (typeB && nB.type.toLowerCase() !== typeB.toLowerCase()) continue;

        const vars: Record<string, EntityNode | RelationEdge | undefined> = {
          [vA]: nA,
          [vB]: nB,
          ...(vR ? { [vR]: e } : {}),
        };
        if (!evalWhere(whereStr, vars)) continue;

        rows.push({
          源实体: nA.name,
          源类型: nA.type,
          关系: `${RELATION_META[e.type]?.label || e.type} (${e.type})`,
          权重: Number(e.weight.toFixed(2)),
          目标实体: nB.name,
          目标类型: nB.type,
        });
        matchedNodeIds.add(nA.id);
        matchedNodeIds.add(nB.id);
        matchedEdgeIds.add(e.id);
        if (rows.length >= limit) break;
      }
      if (rows.length >= limit) break;
    }

    return {
      columns: ['源实体', '源类型', '关系', '权重', '目标实体', '目标类型'],
      rows,
      matchedNodeIds: [...matchedNodeIds],
      matchedEdgeIds: [...matchedEdgeIds],
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const nodeMatch = q.match(nodePattern);
  if (nodeMatch) {
    const [, vA, typeA, whereStr, , orderBy, orderDir, limitStr] = nodeMatch;
    const limit = limitStr ? Math.min(Number(limitStr), 120) : 60;
    let matched: EntityNode[] = data.nodes.filter((n) => {
      if (typeA && n.type.toLowerCase() !== typeA.toLowerCase()) return false;
      return evalWhere(whereStr, { [vA]: n });
    });

    if (orderBy) {
      const prop = orderBy.includes('.') ? orderBy.split('.')[1] : orderBy;
      const desc = (orderDir || 'ASC').toUpperCase() === 'DESC';
      matched = [...matched].sort((a, b) => {
        const av = (a as unknown as Record<string, unknown>)[prop];
        const bv = (b as unknown as Record<string, unknown>)[prop];
        const an = Number(av ?? -Infinity);
        const bn = Number(bv ?? -Infinity);
        if (!Number.isNaN(an) && !Number.isNaN(bn)) {
          return desc ? bn - an : an - bn;
        }
        return desc ? String(bv ?? '').localeCompare(String(av ?? '')) : String(av ?? '').localeCompare(String(bv ?? ''));
      });
    }

    const sliced = matched.slice(0, limit);
    return {
      columns: ['实体ID', '名称', '类型', '年份', '评分', '来源'],
      rows: sliced.map((n) => ({
        实体ID: n.id,
        名称: n.name,
        类型: n.type,
        年份: n.year ?? '-',
        评分: n.rating !== undefined ? Number(n.rating.toFixed(1)) : '-',
        来源: n.source ?? '图谱内置',
      })),
      matchedNodeIds: sliced.map((n) => n.id),
      matchedEdgeIds: [],
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  return {
    columns: [],
    rows: [],
    matchedNodeIds: [],
    matchedEdgeIds: [],
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
    error:
      '语法暂不支持。示例：MATCH (m:Movie)-[r:ADAPTED_FROM]->(b:Book) RETURN m, r, b 或 MATCH (m:Movie) WHERE m.rating >= 9.0 RETURN m ORDER BY m.rating DESC',
  };
}

export const PRESET_CYPHER_QUERIES = [
  {
    label: '电影改编溯源 (Movie → Book)',
    query: 'MATCH (m:Movie)-[r:ADAPTED_FROM]->(b:Book) RETURN m, r, b LIMIT 20',
  },
  {
    label: '影视原声关联 (Movie → Music)',
    query: 'MATCH (m:Movie)-[r:HAS_SOUNDTRACK]->(s:Music) RETURN m, r, s LIMIT 20',
  },
  {
    label: '跨界创作者关联 (久石让)',
    query: "MATCH (e)-[r]-(p:Person) WHERE p.name = '久石让' RETURN e, r, p LIMIT 20",
  },
  {
    label: '高分电影检索 (rating ≥ 9.2)',
    query: 'MATCH (m:Movie) WHERE m.rating >= 9.2 RETURN m ORDER BY m.rating DESC LIMIT 15',
  },
  {
    label: '共享主题「时间与记忆」',
    query: "MATCH (e)-[r:SHARES_THEME]->(t:Theme) WHERE t.name = '时间与记忆' RETURN e, r, t LIMIT 20",
  },
];
