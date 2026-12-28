import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeftRight,
  Download,
  Globe,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  EnrichSourceModule,
  EntityNode,
  EntityType,
  KnowledgeGraphData,
  PathStep,
  RelationEdge,
  RelationType,
} from '../types/kg';
import {
  ALL_RELATION_TYPES,
  ENTITY_META,
  PRIMARY_ENTITY_ORDER,
  RELATION_META,
} from '../lib/constants';
import {
  CypherResult,
  PRESET_CYPHER_QUERIES,
  executeCypherQuery,
  findSemanticPaths,
} from '../lib/graphStore';
import { GraphCanvas } from './GraphCanvas';
import { EntityCombobox } from './EntityCombobox';
import { DisambiguationOption, DisambiguationPicker } from './DisambiguationPicker';
import { SearchableDomain } from '../lib/preferenceStore';
import {
  EnrichedPayload,
  GroundedSource,
  MergeEnrichedResult,
  RemoteEntityCandidate,
  fetchEnrichedEntity,
  fetchRemoteCandidates,
} from '../lib/kgEnrichClient';

const PATH_PRESETS = [
  { label: '三体 → 星际穿越', fromId: 'b_threebody', toId: 'm_interstellar' },
  {
    label: 'Merry Christmas Mr. Lawrence → 末代皇帝',
    fromId: 's_mcml',
    toId: 'm_lastemperor',
  },
  { label: '情书 → 花样年华', fromId: 'm_loveletter', toId: 'm_moodforlove' },
];

interface NoPathFallback {
  from: EntityNode;
  to: EntityNode;
  fromTraits: EntityNode[];
  toTraits: EntityNode[];
  sharedTraits: EntityNode[];
}

function findAllExactNodesByText(
  nodes: EntityNode[],
  text: string,
  typeFilter: SearchableDomain = 'ALL'
): EntityNode[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const matches = nodes.filter((n) => {
    if (typeFilter !== 'ALL' && n.type !== typeFilter) return false;
    return (
      n.name.toLowerCase() === q ||
      (n.enName && n.enName.toLowerCase() === q) ||
      (n.aliases || []).some((a) => a.toLowerCase() === q)
    );
  });
  const order: EntityType[] = ['Movie', 'Book', 'Music', 'Person', 'Theme', 'Genre', 'Mood', 'Era'];
  return matches.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (b.year ?? 0) - (a.year ?? 0));
}

function computeNoPathFallback(
  graph: KnowledgeGraphData,
  from: EntityNode,
  to: EntityNode
): NoPathFallback {
  const traitTypes: EntityType[] = ['Theme', 'Genre', 'Mood', 'Person'];
  const nMap = new Map<string, EntityNode>();
  for (const n of graph.nodes) nMap.set(n.id, n);

  const getTraits = (nodeId: string): EntityNode[] => {
    const out: EntityNode[] = [];
    const seen = new Set<string>();
    for (const e of graph.edges) {
      if (e.source !== nodeId && e.target !== nodeId) continue;
      const otherId = e.source === nodeId ? e.target : e.source;
      const other = nMap.get(otherId);
      if (other && traitTypes.includes(other.type) && !seen.has(other.id)) {
        seen.add(other.id);
        out.push(other);
      }
    }
    return out;
  };

  const fromTraits = getTraits(from.id);
  const toTraits = getTraits(to.id);
  const toIds = new Set(toTraits.map((n) => n.id));
  const sharedTraits = fromTraits.filter((n) => toIds.has(n.id));
  return { from, to, fromTraits, toTraits, sharedTraits };
}

interface GraphManageViewProps {
  graphData: KnowledgeGraphData;
  focusedEntityId?: string | null;
  onAddNode: (node: EntityNode) => void;
  onDeleteNode: (nodeId: string) => void;
  onAddEdge: (edge: RelationEdge) => void;
  onDeleteEdge: (edgeId: string) => void;
  onMergeEnriched: (
    payloads: EnrichedPayload[],
    meta: { sourceModule: EnrichSourceModule; query: string }
  ) => MergeEnrichedResult;
  onNotify: (msg: string) => void;
}

export const GraphManageView: React.FC<GraphManageViewProps> = ({
  graphData,
  focusedEntityId,
  onAddNode,
  onDeleteNode,
  onAddEdge,
  onDeleteEdge,
  onMergeEnriched,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'explore' | 'cypher' | 'crud'>('explore');
  const [visibleTypes, setVisibleTypes] = useState<EntityType[]>([
    'Movie',
    'Book',
    'Music',
    'Person',
    'Theme',
    'Genre',
  ]);
  const [selectedNode, setSelectedNode] = useState<EntityNode | null>(
    () => graphData.nodes.find((n) => n.id === 'm_interstellar') || null
  );

  useEffect(() => {
    if (!focusedEntityId) return;
    const target = graphData.nodes.find((n) => n.id === focusedEntityId);
    if (!target) return;
    setSubTab('explore');
    setSelectedNode(target);
    setVisibleTypes((prev) => (prev.includes(target.type) ? prev : [...prev, target.type]));
  }, [focusedEntityId, graphData.nodes]);

  // Path finder state
  const [fromNode, setFromNode] = useState<EntityNode | null>(
    () => graphData.nodes.find((n) => n.id === 'b_threebody') || null
  );
  const [fromQuery, setFromQuery] = useState(
    () => graphData.nodes.find((n) => n.id === 'b_threebody')?.name || ''
  );
  const [toNode, setToNode] = useState<EntityNode | null>(
    () => graphData.nodes.find((n) => n.id === 'm_interstellar') || null
  );
  const [toQuery, setToQuery] = useState(
    () => graphData.nodes.find((n) => n.id === 'm_interstellar')?.name || ''
  );
  const [fromTypeFilter, setFromTypeFilter] = useState<SearchableDomain>('ALL');
  const [toTypeFilter, setToTypeFilter] = useState<SearchableDomain>('ALL');
  const [foundPaths, setFoundPaths] = useState<PathStep[][]>([]);
  const [activePathIdx, setActivePathIdx] = useState(0);
  const [pathLoading, setPathLoading] = useState(false);
  const [fromLookupLoading, setFromLookupLoading] = useState(false);
  const [toLookupLoading, setToLookupLoading] = useState(false);
  const [pathError, setPathError] = useState<string | null>(null);
  const [noPathFallback, setNoPathFallback] = useState<NoPathFallback | null>(null);
  const [disambig, setDisambig] = useState<{
    slot: 'from' | 'to';
    query: string;
    options: DisambiguationOption[];
  } | null>(null);

  // Cypher console state
  const [cypherText, setCypherText] = useState(PRESET_CYPHER_QUERIES[0].query);
  const [cypherRes, setCypherRes] = useState<CypherResult>(() =>
    executeCypherQuery(graphData, PRESET_CYPHER_QUERIES[0].query)
  );

  // CRUD state
  const [crudSearch, setCrudSearch] = useState('');
  const [crudType, setCrudType] = useState<'ALL' | EntityType>('ALL');
  const [newNodeName, setNewNodeName] = useState('');
  const [newNodeType, setNewNodeType] = useState<EntityType>('Movie');
  const [newNodeYear, setNewNodeYear] = useState('2024');
  const [newNodeRating, setNewNodeRating] = useState('8.5');
  const [edgeSrc, setEdgeSrc] = useState('m_interstellar');
  const [edgeRel, setEdgeRel] = useState<RelationType>('INSPIRED_BY');
  const [edgeDst, setEdgeDst] = useState('b_dune');
  const [webQuery, setWebQuery] = useState('');
  const [webType, setWebType] = useState<'ALL' | 'Movie' | 'Book' | 'Music' | 'Person'>('ALL');
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webSources, setWebSources] = useState<GroundedSource[]>([]);
  const [webDisambig, setWebDisambig] = useState<{
    query: string;
    options: DisambiguationOption[];
  } | null>(null);

  const enrichCrudEntity = async (
    rawQuery: string,
    typeHint: string,
    wikidataId?: string,
    extra?: { musicbrainzId?: string; creatorHint?: string }
  ) => {
    setWebLoading(true);
    setWebError(null);
    setWebSources([]);
    setWebDisambig(null);
    try {
      const payload = await fetchEnrichedEntity(rawQuery, typeHint, wikidataId, extra);
      const merged = onMergeEnriched([payload], { sourceModule: '数据维护', query: rawQuery });
      setWebSources(payload.sources);
      setWebQuery('');
      if (merged.primaryNodes[0]) setSelectedNode(merged.primaryNodes[0]);
      onNotify(
        `[${payload.provider || '公开知识库'}] 已收录「${payload.primary.name}」${payload.primary.year ? `(${payload.primary.year})` : ''}：新增 ${merged.addedNodesCount} 个实体、${merged.addedEdgesCount} 条语义边`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网检索失败';
      setWebError(msg);
      onNotify(msg);
    } finally {
      setWebLoading(false);
    }
  };

  const handleWebEnrich = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = webQuery.trim();
    if (!q || webLoading) return;
    setWebLoading(true);
    setWebError(null);
    setWebSources([]);
    setWebDisambig(null);
    try {
      const candidates = await fetchRemoteCandidates(q, webType);
      if (candidates.length > 1) {
        setWebDisambig({
          query: q,
          options: toRemoteDisambigOptions(candidates),
        });
        setWebLoading(false);
        onNotify(`找到 ${candidates.length} 个同名/相似候选，请点击选择准确条目`);
        return;
      }
      await enrichCrudEntity(q, candidates[0]?.type || webType, candidates[0]?.wikidataId, {
        musicbrainzId: candidates[0]?.musicbrainzId,
        creatorHint: candidates[0]?.creatorHint,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网检索失败';
      setWebError(msg);
      onNotify(msg);
      setWebLoading(false);
    }
  };

  const nodeMap = useMemo(() => {
    const m = new Map<string, EntityNode>();
    for (const n of graphData.nodes) m.set(n.id, n);
    return m;
  }, [graphData.nodes]);

  const creatorHintByNodeId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of graphData.edges) {
      if (e.type !== 'COMPOSED_BY' && e.type !== 'DIRECTED_BY' && e.type !== 'WRITTEN_BY') continue;
      const target = nodeMap.get(e.target);
      if (!target) continue;
      const list = map.get(e.source) || [];
      if (!list.includes(target.name)) list.push(target.name);
      map.set(e.source, list);
    }
    const out = new Map<string, string>();
    for (const [k, names] of map.entries()) {
      out.set(k, names.slice(0, 2).join(' / '));
    }
    return out;
  }, [graphData.edges, nodeMap]);

  const toggleType = (t: EntityType) => {
    setVisibleTypes((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
    );
  };

  const ensureVisibleTypesForPaths = (paths: PathStep[][]) => {
    const needed = new Set<EntityType>();
    for (const p of paths) {
      for (const s of p) needed.add(s.nodeType);
    }
    setVisibleTypes((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const t of needed) {
        if (!next.has(t)) {
          next.add(t);
          changed = true;
        }
      }
      return changed ? Array.from(next) : prev;
    });
  };

  const handleSwapEndpoints = () => {
    setFromNode(toNode);
    setFromQuery(toQuery);
    setToNode(fromNode);
    setToQuery(fromQuery);
    setPathError(null);
  };

  const handleApplyPathPreset = (fromId: string, toId: string) => {
    const f = nodeMap.get(fromId) || null;
    const t = nodeMap.get(toId) || null;
    if (!f || !t) {
      onNotify('示例节点暂不在当前图谱中，请先重置初始图谱或手动输入');
      return;
    }
    setFromNode(f);
    setFromQuery(f.name);
    setToNode(t);
    setToQuery(t.name);
    setPathError(null);
    const paths = findSemanticPaths(graphData, f.id, t.id, 4, 5);
    setFoundPaths(paths);
    setActivePathIdx(0);
    if (paths.length > 0) {
      ensureVisibleTypesForPaths(paths);
      setNoPathFallback(null);
      onNotify(`检索到 ${paths.length} 条语义路径，已在图谱画布高亮`);
    } else {
      setNoPathFallback(computeNoPathFallback(graphData, f, t));
      onNotify('在 4 跳范围内未检索到有效语义关联路径');
    }
  };

  const enrichAndAssignSlot = async (
    slot: 'from' | 'to',
    rawQuery: string,
    typeHint: string,
    wikidataId?: string,
    extra?: { musicbrainzId?: string; creatorHint?: string }
  ) => {
    if (slot === 'from') setFromLookupLoading(true);
    else setToLookupLoading(true);
    setPathError(null);
    setDisambig(null);
    try {
      const payload = await fetchEnrichedEntity(rawQuery, typeHint, wikidataId, extra);
      const merged = onMergeEnriched([payload], { sourceModule: '路径查找', query: rawQuery });
      const node = merged.primaryNodes[0] || null;
      if (node) {
        if (slot === 'from') {
          setFromNode(node);
          setFromQuery(node.name);
        } else {
          setToNode(node);
          setToQuery(node.name);
        }
        setSelectedNode(node);
      }
      onNotify(
        `[${payload.provider || '公开知识库'}] 已填入「${payload.primary.name}」${payload.primary.year ? `(${payload.primary.year})` : ''}（新增 ${merged.addedNodesCount} 实体 / ${merged.addedEdgesCount} 边）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网检索失败';
      setPathError(msg);
      onNotify(msg);
    } finally {
      if (slot === 'from') setFromLookupLoading(false);
      else setToLookupLoading(false);
    }
  };

  const toLocalDisambigOptions = (list: EntityNode[]): DisambiguationOption[] =>
    list.map((n) => ({
      key: `local:${n.id}`,
      name: n.name,
      enName: n.enName,
      type: n.type,
      year: n.year,
      country: n.country,
      creatorHint: n.role || creatorHintByNodeId.get(n.id),
      description: n.description,
      sourceLabel: '本地图谱',
      localNode: n,
    }));

  const toRemoteDisambigOptions = (list: RemoteEntityCandidate[]): DisambiguationOption[] =>
    list.map((c) => ({
      key: c.id,
      name: c.name,
      enName: c.enName,
      type: c.type,
      year: c.year,
      country: c.country,
      creatorHint: c.creatorHint,
      description: c.description,
      sourceLabel: c.source,
      remoteCandidate: c,
    }));

  const handleWebLookupForSlot = async (slot: 'from' | 'to', rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q) return;
    const typeFilter = slot === 'from' ? fromTypeFilter : toTypeFilter;
    if (slot === 'from') setFromLookupLoading(true);
    else setToLookupLoading(true);
    setPathError(null);
    setDisambig(null);
    try {
      const candidates = await fetchRemoteCandidates(q, typeFilter);
      if (candidates.length > 1) {
        setDisambig({
          slot,
          query: q,
          options: toRemoteDisambigOptions(candidates),
        });
        onNotify(`找到 ${candidates.length} 个同名/近似候选，请点击选择准确条目`);
        return;
      }
      await enrichAndAssignSlot(
        slot,
        q,
        candidates[0]?.type || typeFilter,
        candidates[0]?.wikidataId,
        {
          musicbrainzId: candidates[0]?.musicbrainzId,
          creatorHint: candidates[0]?.creatorHint,
        }
      );
    } finally {
      if (slot === 'from') setFromLookupLoading(false);
      else setToLookupLoading(false);
    }
  };

  const handlePickDisambigOption = async (opt: DisambiguationOption) => {
    if (!disambig) return;
    const slot = disambig.slot;
    if (opt.localNode) {
      if (slot === 'from') {
        setFromNode(opt.localNode);
        setFromQuery(opt.localNode.name);
      } else {
        setToNode(opt.localNode);
        setToQuery(opt.localNode.name);
      }
      setSelectedNode(opt.localNode);
      setDisambig(null);
      onNotify(`已选定「${opt.localNode.name}」(${ENTITY_META[opt.localNode.type].label}${opt.localNode.year ? ` · ${opt.localNode.year}` : ''})`);
      return;
    }
    if (opt.remoteCandidate) {
      await enrichAndAssignSlot(
        slot,
        opt.remoteCandidate.name,
        opt.remoteCandidate.type,
        opt.remoteCandidate.wikidataId,
        {
          musicbrainzId: opt.remoteCandidate.musicbrainzId,
          creatorHint: opt.remoteCandidate.creatorHint,
        }
      );
    }
  };

  const handleFindPaths = async () => {
    const fText = fromQuery.trim();
    const tText = toQuery.trim();
    if (!fText || !tText) {
      setPathError('请同时输入或选择起点与终点实体');
      return;
    }
    setPathError(null);
    setDisambig(null);

    let resolvedFrom: EntityNode | null = fromNode;
    if (!resolvedFrom) {
      const fMatches = findAllExactNodesByText(graphData.nodes, fText, fromTypeFilter);
      if (fMatches.length > 1) {
        setDisambig({ slot: 'from', query: fText, options: toLocalDisambigOptions(fMatches) });
        onNotify(`本地存在 ${fMatches.length} 个同名实体「${fText}」，请先选择你要查的那个`);
        return;
      }
      resolvedFrom = fMatches[0] || null;
    }

    let resolvedTo: EntityNode | null = toNode;
    if (!resolvedTo) {
      const tMatches = findAllExactNodesByText(graphData.nodes, tText, toTypeFilter);
      if (tMatches.length > 1) {
        setDisambig({ slot: 'to', query: tText, options: toLocalDisambigOptions(tMatches) });
        onNotify(`本地存在 ${tMatches.length} 个同名实体「${tText}」，请先选择你要查的那个`);
        return;
      }
      resolvedTo = tMatches[0] || null;
    }

    let workingGraph = graphData;
    const tasks: Array<{
      slot: 'from' | 'to';
      query: string;
      typeFilter: SearchableDomain;
      wikidataId?: string;
      musicbrainzId?: string;
      creatorHint?: string;
    }> = [];
    if (!resolvedFrom) tasks.push({ slot: 'from', query: fText, typeFilter: fromTypeFilter });
    if (!resolvedTo) tasks.push({ slot: 'to', query: tText, typeFilter: toTypeFilter });

    if (tasks.length > 0) {
      setPathLoading(true);
      try {
        // Check remote ambiguity first before committing an enrichment write
        for (const t of tasks) {
          const cands = await fetchRemoteCandidates(t.query, t.typeFilter);
          if (cands.length > 1) {
            setDisambig({ slot: t.slot, query: t.query, options: toRemoteDisambigOptions(cands) });
            setPathLoading(false);
            onNotify(`公开库存在 ${cands.length} 个「${t.query}」同名/相似条目，请先点击确认`);
            return;
          }
          if (cands[0]?.wikidataId) t.wikidataId = cands[0].wikidataId;
          if (cands[0]?.musicbrainzId) t.musicbrainzId = cands[0].musicbrainzId;
          if (cands[0]?.creatorHint) t.creatorHint = cands[0].creatorHint;
        }

        const fetched = await Promise.all(
          tasks.map(async (t) => ({
            slot: t.slot,
            query: t.query,
            payload: await fetchEnrichedEntity(t.query, t.typeFilter, t.wikidataId, {
              musicbrainzId: t.musicbrainzId,
              creatorHint: t.creatorHint,
            }),
          }))
        );
        const queryLabel = fetched.map((x) => x.query).join(' + ');
        const merged = onMergeEnriched(
          fetched.map((x) => x.payload),
          { sourceModule: '路径查找', query: queryLabel }
        );
        workingGraph = merged.nextGraph;
        fetched.forEach((item, idx) => {
          const pNode = merged.primaryNodes[idx] || null;
          if (item.slot === 'from') resolvedFrom = pNode;
          else resolvedTo = pNode;
        });
        onNotify(
          `[${merged.provider || '公开知识库'}] 已自动补全「${queryLabel}」：新增 ${merged.addedNodesCount} 实体 / ${merged.addedEdgesCount} 边`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '自动联网检索未收录实体失败';
        setPathError(msg);
        onNotify(msg);
        setPathLoading(false);
        return;
      } finally {
        setPathLoading(false);
      }
    }

    if (!resolvedFrom || !resolvedTo) {
      setPathError('未能确定有效的起点或终点实体，请尝试更完整的名称');
      return;
    }

    setFromNode(resolvedFrom);
    setFromQuery(resolvedFrom.name);
    setToNode(resolvedTo);
    setToQuery(resolvedTo.name);

    if (resolvedFrom.id === resolvedTo.id) {
      setFoundPaths([]);
      setNoPathFallback(null);
      setPathError('起点与终点不能为同一实体');
      return;
    }

    const paths = findSemanticPaths(workingGraph, resolvedFrom.id, resolvedTo.id, 4, 5);
    setFoundPaths(paths);
    setActivePathIdx(0);
    if (paths.length === 0) {
      setNoPathFallback(computeNoPathFallback(workingGraph, resolvedFrom, resolvedTo));
      onNotify('在 4 跳范围内未检索到有效语义关联路径');
    } else {
      ensureVisibleTypesForPaths(paths);
      setNoPathFallback(null);
      onNotify(`检索到 ${paths.length} 条语义路径，已在图谱画布高亮`);
    }
  };

  // Compute highlighted node/edge ids from active semantic path or cypher query
  const { highlightNodeIds, highlightEdgeIds } = useMemo(() => {
    if (subTab === 'explore' && foundPaths[activePathIdx]) {
      const p = foundPaths[activePathIdx];
      const nIds = p.map((s) => s.nodeId);
      const eIds: string[] = [];
      for (let i = 0; i < p.length - 1; i++) {
        const a = p[i].nodeId;
        const b = p[i + 1].nodeId;
        const edge = graphData.edges.find(
          (e) => (e.source === a && e.target === b) || (e.source === b && e.target === a)
        );
        if (edge) eIds.push(edge.id);
      }
      return { highlightNodeIds: nIds, highlightEdgeIds: eIds };
    }
    if (subTab === 'cypher' && !cypherRes.error) {
      return { highlightNodeIds: cypherRes.matchedNodeIds, highlightEdgeIds: cypherRes.matchedEdgeIds };
    }
    return { highlightNodeIds: [], highlightEdgeIds: [] };
  }, [subTab, foundPaths, activePathIdx, graphData.edges, cypherRes]);

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return [];
    return graphData.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((e) => {
        const isOut = e.source === selectedNode.id;
        const other = nodeMap.get(isOut ? e.target : e.source);
        return { edge: e, isOut, other };
      })
      .filter((x) => Boolean(x.other));
  }, [selectedNode, graphData.edges, nodeMap]);

  const handleRunCypher = (q?: string) => {
    const query = q ?? cypherText;
    if (q) setCypherText(q);
    const res = executeCypherQuery(graphData, query);
    setCypherRes(res);
    if (res.error) onNotify('Cypher 语法解析失败，请参考预设模板');
    else onNotify(`查询完成，返回 ${res.rows.length} 条记录 (${res.elapsedMs}ms)`);
  };

  const handleCreateNode = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newNodeName.trim();
    if (!trimmed) return;
    const prefix = newNodeType.slice(0, 2).toLowerCase();
    const node: EntityNode = {
      id: `${prefix}_${Date.now()}`,
      name: trimmed,
      type: newNodeType,
      year: Number(newNodeYear) || undefined,
      rating: newNodeType === 'Movie' || newNodeType === 'Book' || newNodeType === 'Music' ? Number(newNodeRating) || 8.0 : undefined,
      popularity: 75,
      source: '人工维护',
    };
    onAddNode(node);
    setNewNodeName('');
    setSelectedNode(node);
    onNotify(`已新增${ENTITY_META[newNodeType].label}实体「${trimmed}」`);
  };

  const handleCreateEdge = (e: React.FormEvent) => {
    e.preventDefault();
    if (edgeSrc === edgeDst) {
      onNotify('源实体与目标实体不能相同');
      return;
    }
    const newEdge: RelationEdge = {
      id: `e_manual_${Date.now()}`,
      source: edgeSrc,
      target: edgeDst,
      type: edgeRel,
      weight: RELATION_META[edgeRel].defaultWeight,
      evidence: '管理员手动维护添加',
    };
    onAddEdge(newEdge);
    onNotify(`已添加关系：${nodeMap.get(edgeSrc)?.name} —[${RELATION_META[edgeRel].label}]→ ${nodeMap.get(edgeDst)?.name}`);
  };

  const handleExportSnapshot = () => {
    const blob = new Blob([JSON.stringify(graphData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cinegraph_snapshot.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('已导出完整知识图谱 JSON 快照');
  };

  const crudNodes = useMemo(() => {
    return graphData.nodes.filter((n) => {
      if (crudType !== 'ALL' && n.type !== crudType) return false;
      if (crudSearch.trim()) {
        return `${n.name} ${n.enName ?? ''} ${n.id}`.toLowerCase().includes(crudSearch.toLowerCase());
      }
      return true;
    });
  }, [graphData.nodes, crudType, crudSearch]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[#6E6E73]">03 · 图谱存储与查询</div>
          <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-[#1D1D1F]">
            图谱探索、路径检索与维护
          </h1>
          <p className="text-[14.5px] text-[#6E6E73] max-w-2xl">
            支持力导向拓扑可视化、多跳语义路径检索、类 Cypher 查询执行与实体关系 CRUD 管理。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-0.5 p-1 bg-[#E8E8ED] rounded-full">
            {[
              { id: 'explore' as const, label: '图谱与路径' },
              { id: 'cypher' as const, label: 'Cypher 查询' },
              { id: 'crud' as const, label: '数据维护' },
            ].map((t) => {
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`relative px-4 py-1.5 text-[12.5px] font-medium rounded-full whitespace-nowrap transition-colors ${
                    active ? 'text-[#1D1D1F]' : 'text-[#515154] hover:text-[#1D1D1F]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="graph-subtab-pill"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute inset-0 bg-white rounded-full"
                      style={{ boxShadow: 'var(--shadow-apple-pill)' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={handleExportSnapshot}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium bg-white border border-black/[0.08] rounded-full text-[#1D1D1F] hover:bg-[#FBFBFD] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            导出 JSON
          </button>
        </div>
      </div>

      {/* Mode 1: Interactive Exploration & Path Finder */}
      {subTab === 'explore' && (
        <div className="space-y-4">
          {/* Domain filter toggles + Semantic Path Finder */}
          <div className="apple-surface rounded-[24px] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-[#6E6E73] mr-1">显示实体：</span>
                {PRIMARY_ENTITY_ORDER.map((t) => {
                  const active = visibleTypes.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleType(t)}
                      className={`px-3 py-1 text-[12px] rounded-full transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1D1D1F] text-white font-medium'
                          : 'bg-[#F5F5F7] text-[#6E6E73] hover:bg-[#E8E8ED] hover:text-[#1D1D1F]'
                      }`}
                    >
                      {ENTITY_META[t].label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-black/[0.06] space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#515154] font-medium">跨域语义路径查询</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11.5px] text-[#86868B]">示例：</span>
                  {PATH_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleApplyPathPreset(preset.fromId, preset.toId)}
                      className="px-2.5 py-1 text-[11.5px] bg-[#F5F5F7] rounded-full text-[#515154] hover:bg-[#E8E8ED] hover:text-[#1D1D1F] transition-colors whitespace-nowrap shrink-0"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col md:flex-row md:items-end gap-2.5">
                <div className="flex-1 min-w-0 flex items-end gap-1.5">
                  <div className="shrink-0">
                    <div className="text-[11px] text-[#6E6E73] mb-1">类型</div>
                    <select
                      value={fromTypeFilter}
                      onChange={(e) => {
                        setFromTypeFilter(e.target.value as SearchableDomain);
                        setFromNode(null);
                      }}
                      className="h-[34px] px-2.5 text-xs border border-black/[0.1] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                    >
                      <option value="ALL">全部</option>
                      <option value="Movie">电影</option>
                      <option value="Book">图书</option>
                      <option value="Music">音乐</option>
                      <option value="Person">人物</option>
                    </select>
                  </div>
                  <EntityCombobox
                    label="起点实体"
                    nodes={graphData.nodes}
                    selectedNode={fromNode}
                    query={fromQuery}
                    placeholder="搜索电影/图书/音乐/人物/主题…"
                    domainFilter={fromTypeFilter === 'ALL' ? 'ALL_WITH_SEMANTIC' : fromTypeFilter}
                    loading={fromLookupLoading || pathLoading}
                    onSelect={(n) => setFromNode(n)}
                    onQueryChange={(q) => setFromQuery(q)}
                    onWebLookup={(q) => handleWebLookupForSlot('from', q)}
                    onEnterSubmit={handleFindPaths}
                    getCreatorHint={(n) => creatorHintByNodeId.get(n.id)}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSwapEndpoints}
                  title="互换起点与终点"
                  aria-label="互换起点与终点"
                  className="self-center md:self-end h-[34px] px-2.5 inline-flex items-center justify-center border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#515154] hover:bg-[#E8E8ED] hover:text-[#1D1D1F] shrink-0 transition-colors"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>

                <div className="flex-1 min-w-0 flex items-end gap-1.5">
                  <div className="shrink-0">
                    <div className="text-[11px] text-[#6E6E73] mb-1">类型</div>
                    <select
                      value={toTypeFilter}
                      onChange={(e) => {
                        setToTypeFilter(e.target.value as SearchableDomain);
                        setToNode(null);
                      }}
                      className="h-[34px] px-2.5 text-xs border border-black/[0.1] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                    >
                      <option value="ALL">全部</option>
                      <option value="Movie">电影</option>
                      <option value="Book">图书</option>
                      <option value="Music">音乐</option>
                      <option value="Person">人物</option>
                    </select>
                  </div>
                  <EntityCombobox
                    label="终点实体"
                    nodes={graphData.nodes}
                    selectedNode={toNode}
                    query={toQuery}
                    placeholder="搜索电影/图书/音乐/人物/主题…"
                    domainFilter={toTypeFilter === 'ALL' ? 'ALL_WITH_SEMANTIC' : toTypeFilter}
                    loading={toLookupLoading || pathLoading}
                    onSelect={(n) => setToNode(n)}
                    onQueryChange={(q) => setToQuery(q)}
                    onWebLookup={(q) => handleWebLookupForSlot('to', q)}
                    onEnterSubmit={handleFindPaths}
                    getCreatorHint={(n) => creatorHintByNodeId.get(n.id)}
                  />
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={pathLoading}
                    onClick={handleFindPaths}
                    className="h-[34px] inline-flex items-center justify-center gap-1.5 px-4 bg-[#0071E3] text-white font-medium rounded-full hover:bg-[#0077ED] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                  >
                    {pathLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    {pathLoading ? '检索中…' : '查找关联路径'}
                  </button>
                  {(foundPaths.length > 0 || noPathFallback || disambig) && (
                    <button
                      type="button"
                      onClick={() => {
                        setFoundPaths([]);
                        setNoPathFallback(null);
                        setDisambig(null);
                      }}
                      className="h-[34px] px-2.5 text-[#5A6577] hover:text-[#111827] whitespace-nowrap shrink-0"
                    >
                      清除
                    </button>
                  )}
                </div>
              </div>

              {disambig && (
                <DisambiguationPicker
                  title={`「${disambig.query}」存在多个同名或相似项，请选择${disambig.slot === 'from' ? '起点' : '终点'}：`}
                  options={disambig.options}
                  loading={fromLookupLoading || toLookupLoading}
                  onPick={handlePickDisambigOption}
                  onClose={() => setDisambig(null)}
                />
              )}

              {pathError && <div className="text-xs text-[#9E4B2F]">{pathError}</div>}
              {!pathError && !disambig && (
                <div className="text-[11px] text-[#697586]">
                  遇到重名作品（电影/图书重名，或不同年份的同名电影、同名歌曲）会自动列出候选让你确认；也可先选左侧类型缩小范围。
                </div>
              )}
            </div>

            {foundPaths.length > 0 && (
              <div className="pt-3 space-y-3 border-t border-black/[0.06]">
                {/* Path selector pills when multiple paths exist */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11.5px] text-[#6E6E73] mr-1">
                    共 {foundPaths.length} 条路径（点击节点即可在图谱中定位）：
                  </span>
                  {foundPaths.map((p, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActivePathIdx(idx)}
                      className={`px-3 py-1 rounded-full text-[11.5px] font-medium transition-all tabular-nums ${
                        idx === activePathIdx
                          ? 'bg-[#D9532F] text-white shadow-[0_4px_12px_-4px_rgba(217,83,47,0.45)]'
                          : 'bg-[#F5F5F7] text-[#515154] hover:bg-[#E8E8ED]'
                      }`}
                    >
                      路径 {idx + 1} · {p.length - 1}跳
                    </button>
                  ))}
                </div>

                {/* Tactile interactive step timeline (scrolls smoothly on mobile) */}
                {foundPaths[activePathIdx] && (
                  <div className="overflow-x-auto pb-1 -mx-1 px-1">
                    <div className="inline-flex items-center gap-2 min-w-max py-1">
                      {foundPaths[activePathIdx].map((step, sIdx) => {
                        const meta = ENTITY_META[step.nodeType];
                        const isNodeSelected = selectedNode?.id === step.nodeId;
                        return (
                          <React.Fragment key={`${step.nodeId}_${sIdx}`}>
                            {sIdx > 0 && (
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="h-[1.5px] w-3 bg-[#D9532F]/40 rounded-full" />
                                <span className="px-2 py-0.5 rounded-full bg-[#D9532F]/[0.08] border border-[#D9532F]/20 text-[10.5px] font-medium text-[#B83D1D] whitespace-nowrap">
                                  {step.edgeType ? RELATION_META[step.edgeType].label : '关联'}
                                </span>
                                <span className="text-[#D9532F] text-[11px] leading-none">→</span>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const target = nodeMap.get(step.nodeId);
                                if (target) setSelectedNode(target);
                              }}
                              className={`group flex items-center gap-2 px-3.5 py-2 rounded-[16px] border text-left transition-all shrink-0 ${
                                isNodeSelected
                                  ? 'bg-[#0071E3] text-white border-[#0071E3] shadow-[0_6px_16px_-6px_rgba(0,113,227,0.45)]'
                                  : 'bg-white text-[#1D1D1F] border-black/[0.08] hover:border-[#0071E3]/40 hover:shadow-xs'
                              }`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white/80"
                                style={{
                                  backgroundColor: isNodeSelected ? '#FFFFFF' : meta.color,
                                }}
                              />
                              <div className="leading-tight">
                                <div className="text-[12.5px] font-semibold whitespace-nowrap">
                                  {step.nodeName}
                                </div>
                                <div
                                  className={`text-[10.5px] mt-0.5 ${
                                    isNodeSelected ? 'text-white/80' : 'text-[#86868B]'
                                  }`}
                                >
                                  {meta.label}
                                </div>
                              </div>
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {noPathFallback && foundPaths.length === 0 && (
              <div className="pt-2">
                <div className="p-4 rounded-[18px] border border-black/[0.06] bg-[#F5F5F7] space-y-2 text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#1D1D1F]">
                      在 4 跳范围内暂未找到「{noPathFallback.from.name}」与「{noPathFallback.to.name}」的直达路径
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedNode(noPathFallback.from)}
                        className="text-[#0066CC] hover:underline whitespace-nowrap shrink-0"
                      >
                        查看{noPathFallback.from.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedNode(noPathFallback.to)}
                        className="text-[#0066CC] hover:underline whitespace-nowrap shrink-0"
                      >
                        查看{noPathFallback.to.name}
                      </button>
                    </div>
                  </div>
                  {noPathFallback.sharedTraits.length > 0 ? (
                    <div className="text-[#1E6B52]">
                      共同关联标签：
                      {noPathFallback.sharedTraits
                        .map((n) => `${n.name}(${ENTITY_META[n.type].label})`)
                        .join(' · ')}
                    </div>
                  ) : (
                    <div className="text-[#6E6E73]">两者当前无共同一跳类型、主题、氛围或人物节点。</div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11.5px] text-[#515154]">
                    <div>
                      <span className="text-[#86868B]">{noPathFallback.from.name} 关联：</span>
                      {noPathFallback.fromTraits.length > 0
                        ? noPathFallback.fromTraits.map((n) => n.name).join(' · ')
                        : '暂无关联标签'}
                    </div>
                    <div>
                      <span className="text-[#86868B]">{noPathFallback.to.name} 关联：</span>
                      {noPathFallback.toTraits.length > 0
                        ? noPathFallback.toTraits.map((n) => n.name).join(' · ')
                        : '暂无关联标签'}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Canvas + Node Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
            <div className="xl:col-span-8 apple-surface rounded-[24px] p-2 overflow-hidden">
              <GraphCanvas
                data={graphData}
                visibleTypes={visibleTypes}
                selectedNodeId={selectedNode?.id ?? null}
                highlightNodeIds={highlightNodeIds}
                highlightEdgeIds={highlightEdgeIds}
                height={520}
                onSelectNode={(n) => setSelectedNode(n)}
              />
            </div>

            <div className="xl:col-span-4 apple-surface rounded-[24px] p-6 flex flex-col max-h-[536px]">
              {!selectedNode ? (
                <div className="m-auto text-center text-[13.5px] text-[#6E6E73] px-4">
                  在左侧知识图谱画布中点击任意实体节点，可查看其属性详情及一跳语义关联。
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E3E7ED]">
                    <div className="min-w-0">
                      <div
                        className="text-[11px] font-medium"
                        style={{ color: ENTITY_META[selectedNode.type].color }}
                      >
                        {ENTITY_META[selectedNode.type].label} · {selectedNode.id}
                      </div>
                      <h3 className="text-lg font-semibold text-[#111827] mt-0.5 truncate">
                        {selectedNode.name}
                      </h3>
                      {selectedNode.enName && (
                        <div className="text-xs text-[#697586] truncate">{selectedNode.enName}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedNode(null)}
                      className="p-1 text-[#9AA4B2] hover:text-[#111827]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="py-3 text-[12.5px] text-[#4B5565] space-y-1.5 border-b border-[#E3E7ED]">
                    <div className="flex justify-between tabular-nums">
                      <span className="text-[#697586]">年份 / 评分 / 地区</span>
                      <span>
                        {selectedNode.year ?? '-'} · {selectedNode.rating?.toFixed(1) ?? '-'} · {selectedNode.country ?? '-'}
                      </span>
                    </div>
                    {selectedNode.source && (
                      <div className="flex justify-between">
                        <span className="text-[#697586]">数据来源</span>
                        <span>{selectedNode.source}</span>
                      </div>
                    )}
                    {selectedNode.aliases && selectedNode.aliases.length > 0 && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[#697586] shrink-0">对齐别名</span>
                        <span className="text-right truncate">{selectedNode.aliases.join(' / ')}</span>
                      </div>
                    )}
                    {selectedNode.description && (
                      <p className="text-[12px] text-[#5A6577] pt-1 leading-relaxed">
                        {selectedNode.description}
                      </p>
                    )}
                  </div>

                  <div className="pt-3 flex-1 overflow-y-auto space-y-1.5">
                    <div className="text-xs font-medium text-[#5A6577] mb-2 tabular-nums">
                      相邻语义关系 ({selectedNeighbors.length} 条)
                    </div>
                    {selectedNeighbors.map(({ edge, isOut, other }) => (
                      <div
                        key={edge.id}
                        className="flex items-center justify-between gap-2 py-1.5 border-b border-[#F2F4F7] text-[12px]"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedNode(other!)}
                          className="text-left min-w-0 flex-1 hover:text-[#2B4C7E] truncate"
                        >
                          <span className="text-[#697586] mr-1">
                            {isOut ? `→ [${RELATION_META[edge.type].label}]` : `← [${RELATION_META[edge.type].label}]`}
                          </span>
                          <span className="font-medium text-[#111827]">{other!.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteEdge(edge.id);
                            onNotify('已删除该条关系边');
                          }}
                          title="删除此关系"
                          className="text-[#9AA4B2] hover:text-[#9E4B2F] p-0.5 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Cypher Query Console */}
      {subTab === 'cypher' && (
        <div className="space-y-5">
          <div className="bg-[#12161F] text-white rounded-[24px] p-6 space-y-4 shadow-[0_18px_46px_-22px_rgba(0,0,0,0.45)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold">类 Cypher 图查询控制台</h2>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_CYPHER_QUERIES.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => handleRunCypher(p.query)}
                    className="px-3 py-1 text-[11.5px] rounded-full bg-white/[0.08] border border-white/[0.1] text-white/80 hover:bg-white/[0.14] hover:text-white transition-colors whitespace-nowrap"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <textarea
              value={cypherText}
              onChange={(e) => setCypherText(e.target.value)}
              rows={2}
              className="w-full p-4 font-mono text-[13px] bg-black/35 text-[#E8EEF7] rounded-[16px] border border-white/[0.1]"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="text-[12.5px] text-white/65 tabular-nums">
                {cypherRes.error
                  ? cypherRes.error
                  : `匹配 ${cypherRes.rows.length} 条结果 · 执行耗时 ${cypherRes.elapsedMs}ms`}
              </span>
              <button
                type="button"
                onClick={() => handleRunCypher()}
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-[#0071E3] text-white text-[12.5px] font-medium rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                执行查询
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 apple-surface rounded-[24px] overflow-hidden">
              <div className="px-6 py-4 border-b border-black/[0.06] text-[14px] font-semibold text-[#1D1D1F]">
                查询返回表格
              </div>
              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left text-[13px] border-collapse">
                  <thead className="sticky top-0 bg-[#FBFBFD] border-b border-black/[0.06]">
                    <tr>
                      {cypherRes.columns.map((col) => (
                        <th key={col} className="py-2.5 px-4 font-medium text-[#6E6E73] whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {cypherRes.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-[#F5F5F7]/70 transition-colors">
                        {cypherRes.columns.map((col) => (
                          <td key={col} className="py-2.5 px-4 text-[#1D1D1F] tabular-nums whitespace-nowrap">
                            {row[col]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="xl:col-span-5 apple-surface rounded-[24px] p-2 overflow-hidden">
              <GraphCanvas
                data={graphData}
                compact
                height={420}
                highlightNodeIds={cypherRes.matchedNodeIds}
                highlightEdgeIds={cypherRes.matchedEdgeIds}
              />
            </div>
          </div>
        </div>
      )}

      {/* Mode 3: Entity & Relation CRUD Manager */}
      {subTab === 'crud' && (
        <div className="space-y-6">
          {/* Live Web Knowledge Enrichment Bar */}
          <form
            onSubmit={handleWebEnrich}
            className="apple-surface rounded-[24px] p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[#1D1D1F] flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#0071E3]" />
                  联网检索扩充知识图谱
                </h2>
                <p className="text-[12.5px] text-[#6E6E73] mt-0.5">
                  输入任意电影、图书、音乐或人物名，自动检索真实元数据并构建跨领域关联边（导演/原著/原声/主题）
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 text-[13px]">
              <select
                value={webType}
                onChange={(e) =>
                  setWebType(e.target.value as 'ALL' | 'Movie' | 'Book' | 'Music' | 'Person')
                }
                className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] sm:w-28"
              >
                <option value="ALL">自动识别</option>
                <option value="Movie">电影</option>
                <option value="Book">图书</option>
                <option value="Music">音乐</option>
                <option value="Person">人物</option>
              </select>
              <input
                value={webQuery}
                onChange={(e) => setWebQuery(e.target.value)}
                placeholder="例如：奥本海默、海街日记、百年孤独、新海诚、坂本龙一…"
                required
                className="flex-1 px-4 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] placeholder:text-[#86868B]"
              />
              <button
                type="submit"
                disabled={webLoading}
                className="inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-[#0071E3] text-white font-medium rounded-full hover:bg-[#0077ED] disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {webLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                {webLoading ? '检索构建中…' : '检索并入库'}
              </button>
            </div>
            {webDisambig && (
              <DisambiguationPicker
                title={`「${webDisambig.query}」存在多个同名或相似项，请选择准确条目入库：`}
                options={webDisambig.options}
                loading={webLoading}
                onPick={(opt) => {
                  if (opt.remoteCandidate) {
                    enrichCrudEntity(
                      opt.remoteCandidate.name,
                      opt.remoteCandidate.type,
                      opt.remoteCandidate.wikidataId,
                      {
                        musicbrainzId: opt.remoteCandidate.musicbrainzId,
                        creatorHint: opt.remoteCandidate.creatorHint,
                      }
                    );
                  }
                }}
                onClose={() => setWebDisambig(null)}
              />
            )}
            {webError && <div className="text-[12.5px] text-[#9E4B2F]">{webError}</div>}
            {webSources.length > 0 && (
              <div className="text-[11.5px] text-[#6E6E73] flex flex-wrap gap-x-3 gap-y-1">
                <span>参考来源：</span>
                {webSources.map((s) => (
                  <a
                    key={s.url}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#0066CC] hover:underline truncate max-w-[220px]"
                  >
                    {s.title || s.url}
                  </a>
                ))}
              </div>
            )}
          </form>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleCreateNode} className="apple-surface rounded-[24px] p-6 space-y-4">
              <h2 className="text-[16px] font-semibold text-[#1D1D1F]">新增图谱实体节点</h2>
              <div className="grid grid-cols-2 gap-3 text-[13px]">
                <input
                  value={newNodeName}
                  onChange={(e) => setNewNodeName(e.target.value)}
                  placeholder="实体名称，如：奥本海默"
                  required
                  className="col-span-2 px-4 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                />
                <select
                  value={newNodeType}
                  onChange={(e) => setNewNodeType(e.target.value as EntityType)}
                  className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                >
                  {PRIMARY_ENTITY_ORDER.map((t) => (
                    <option key={t} value={t}>
                      {ENTITY_META[t].label} ({t})
                    </option>
                  ))}
                </select>
                <input
                  value={newNodeYear}
                  onChange={(e) => setNewNodeYear(e.target.value)}
                  placeholder="年份"
                  className="px-4 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] tabular-nums"
                />
                <input
                  value={newNodeRating}
                  onChange={(e) => setNewNodeRating(e.target.value)}
                  placeholder="评分 (0-10)"
                  className="px-4 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] tabular-nums"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0071E3] text-white font-medium rounded-full hover:bg-[#0077ED] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加实体
                </button>
              </div>
            </form>

            <form onSubmit={handleCreateEdge} className="apple-surface rounded-[24px] p-6 space-y-4">
              <h2 className="text-[16px] font-semibold text-[#1D1D1F]">新增跨域语义关系边</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                <select
                  value={edgeSrc}
                  onChange={(e) => setEdgeSrc(e.target.value)}
                  className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                >
                  {graphData.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      [{ENTITY_META[n.type].label}] {n.name}
                    </option>
                  ))}
                </select>
                <select
                  value={edgeRel}
                  onChange={(e) => setEdgeRel(e.target.value as RelationType)}
                  className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                >
                  {ALL_RELATION_TYPES.map((r) => (
                    <option key={r} value={r}>
                      {RELATION_META[r].label} ({r})
                    </option>
                  ))}
                </select>
                <select
                  value={edgeDst}
                  onChange={(e) => setEdgeDst(e.target.value)}
                  className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                >
                  {graphData.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      [{ENTITY_META[n.type].label}] {n.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#1D1D1F] text-white font-medium rounded-full hover:bg-[#333336] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  建立关系
                </button>
              </div>
            </form>
          </div>

          <div className="apple-surface rounded-[24px] overflow-hidden">
            <div className="p-5 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <select
                  value={crudType}
                  onChange={(e) => setCrudType(e.target.value as 'ALL' | EntityType)}
                  className="px-3.5 py-1.5 text-[12.5px] border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
                >
                  <option value="ALL">全部实体类型</option>
                  {PRIMARY_ENTITY_ORDER.map((t) => (
                    <option key={t} value={t}>
                      {ENTITY_META[t].label}
                    </option>
                  ))}
                </select>
                <span className="text-[12.5px] text-[#6E6E73] tabular-nums">共 {crudNodes.length} 条记录</span>
              </div>
              <input
                type="search"
                value={crudSearch}
                onChange={(e) => setCrudSearch(e.target.value)}
                placeholder="筛选实体名称或 ID…"
                className="px-4 py-1.5 text-[12.5px] border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] placeholder:text-[#86868B] w-56"
              />
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left text-[13px] border-collapse">
                <thead className="sticky top-0 bg-[#FBFBFD] border-b border-black/[0.06] text-[#6E6E73] text-[12px]">
                  <tr>
                    <th className="py-3 px-5 font-medium">ID</th>
                    <th className="py-3 px-3.5 font-medium">名称</th>
                    <th className="py-3 px-3.5 font-medium">类型</th>
                    <th className="py-3 px-3.5 font-medium">年份 / 评分</th>
                    <th className="py-3 px-3.5 font-medium">来源</th>
                    <th className="py-3 px-5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {crudNodes.map((n) => (
                    <tr key={n.id} className="hover:bg-[#F5F5F7]/70 transition-colors">
                      <td className="py-2.5 px-5 font-mono text-[11.5px] text-[#86868B]">{n.id}</td>
                      <td className="py-2.5 px-3.5 font-medium text-[#1D1D1F]">{n.name}</td>
                      <td className="py-2.5 px-3.5" style={{ color: ENTITY_META[n.type].color }}>
                        {ENTITY_META[n.type].label}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono tabular-nums text-[#515154]">
                        {n.year ?? '-'} / {n.rating?.toFixed(1) ?? '-'}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#6E6E73]">{n.source ?? '图谱内置'}</td>
                      <td className="py-2.5 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteNode(n.id);
                            onNotify(`已删除实体「${n.name}」并级联清理关联边`);
                          }}
                          className="text-[12px] text-[#9E4B2F] hover:underline"
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
