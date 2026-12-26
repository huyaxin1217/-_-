import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Globe,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Star,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  AlgorithmMode,
  AlgorithmParams,
  EnrichSourceModule,
  EntityNode,
  KnowledgeGraphData,
  RecommendationItem,
  UserProfile,
} from '../types/kg';
import { PRESET_USER_PROFILES } from '../data/seedGraph';
import { ENTITY_META, RELATION_META, getCoverImage } from '../lib/constants';
import { DEFAULT_ALGO_PARAMS, recommendMovies } from '../lib/recommender';
import {
  SearchableDomain,
  clearSavedProfile,
  cloneProfile,
  loadSavedProfile,
  parsePreferenceText,
  saveUserProfile,
  searchKnowledgeEntities,
} from '../lib/preferenceStore';
import {
  EnrichedPayload,
  GroundedSource,
  MergeEnrichedResult,
  fetchEnrichedEntity,
  fetchExpandedMovies,
  fetchRemoteCandidates,
} from '../lib/kgEnrichClient';
import { GraphCanvas } from './GraphCanvas';
import { DisambiguationOption, DisambiguationPicker } from './DisambiguationPicker';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface RecommendViewProps {
  graphData: KnowledgeGraphData;
  onQuickAddEntity: (
    name: string,
    type: 'Movie' | 'Book' | 'Music',
    genres: string[],
    themes: string[]
  ) => EntityNode;
  onMergeEnriched: (
    payloads: EnrichedPayload[],
    meta: { sourceModule: EnrichSourceModule; query: string }
  ) => MergeEnrichedResult;
  onNotify: (msg: string) => void;
}

const ALGO_OPTIONS: Array<{ mode: AlgorithmMode; label: string; short: string }> = [
  { mode: 'kg_cross', label: '跨域图谱 (KG-CrossDomain)', short: '跨域图谱' },
  { mode: 'kg_single', label: '单域图谱 (KG-Single)', short: '单域图谱' },
  { mode: 'item_cf', label: '属性协同 (Item-CF)', short: '属性协同' },
  { mode: 'popularity', label: '热度基线 (Popularity)', short: '热度基线' },
];

const SEARCH_DOMAINS: Array<{ id: SearchableDomain; label: string }> = [
  { id: 'ALL', label: '全部' },
  { id: 'Book', label: '图书' },
  { id: 'Music', label: '音乐' },
  { id: 'Movie', label: '电影' },
  { id: 'Person', label: '人物' },
];

const NL_EXAMPLES = [
  '最近在读《三体》和《时间简史》，喜欢震撼一点的硬科幻配乐，想看烧脑关于时空的电影。',
  '平时爱听久石让的钢琴曲，也喜欢《情书》和《挪威的森林》，想找温暖治愈、怀旧诗意的片子。',
  '喜欢《1984》和《搏击俱乐部》，偏爱冷峻克制、探讨现实与虚构边界的悬疑剧情。',
];

export const RecommendView: React.FC<RecommendViewProps> = ({
  graphData,
  onQuickAddEntity,
  onMergeEnriched,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'results' | 'algorithm'>('results');
  const [profile, setProfile] = useState<UserProfile>(() =>
    loadSavedProfile(PRESET_USER_PROFILES[0])
  );
  const [mode, setMode] = useState<AlgorithmMode>('kg_cross');
  const [params, setParams] = useState<AlgorithmParams>(DEFAULT_ALGO_PARAMS);

  // New interactive input states
  const [inputMode, setInputMode] = useState<'search' | 'nl'>('search');
  const [searchDomain, setSearchDomain] = useState<SearchableDomain>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Fallback quick-add form when user types an entity not yet in the KG
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackName, setFallbackName] = useState('');
  const [fallbackType, setFallbackType] = useState<'Movie' | 'Book' | 'Music'>('Movie');
  const [fallbackGenres, setFallbackGenres] = useState<string[]>(['剧情']);
  const [fallbackThemes, setFallbackThemes] = useState<string[]>([]);

  // Natural language preference input
  const [nlText, setNlText] = useState('');
  const parsedNl = useMemo(
    () => parsePreferenceText(nlText, graphData.nodes),
    [nlText, graphData.nodes]
  );

  // Modal & image fallbacks
  const [explainItem, setExplainItem] = useState<RecommendationItem | null>(null);
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});

  // Live API enrichment & pool expansion states
  const [enrichLoading, setEnrichLoading] = useState(false);
  const [expandLoading, setExpandLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [groundedSources, setGroundedSources] = useState<GroundedSource[]>([]);
  const [lastEnrichSummary, setLastEnrichSummary] = useState<string | null>(null);
  const [remoteDisambig, setRemoteDisambig] = useState<{
    query: string;
    options: DisambiguationOption[];
  } | null>(null);

  // Persist user profile locally (clean seam for future multi-user DB sync)
  useEffect(() => {
    saveUserProfile(profile);
  }, [profile]);

  // Close autocomplete dropdown when clicking outside
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const nodeMap = useMemo(() => {
    const m = new Map<string, EntityNode>();
    for (const n of graphData.nodes) m.set(n.id, n);
    return m;
  }, [graphData.nodes]);

  const allGenres = useMemo(
    () => graphData.nodes.filter((n) => n.type === 'Genre').map((n) => n.name),
    [graphData.nodes]
  );
  const allThemes = useMemo(
    () => graphData.nodes.filter((n) => n.type === 'Theme').map((n) => n.name),
    [graphData.nodes]
  );

  const interactedIds = useMemo(
    () => new Set(profile.interactions.map((i) => i.nodeId)),
    [profile.interactions]
  );

  const searchResults = useMemo(
    () =>
      searchKnowledgeEntities(
        graphData.nodes,
        searchQuery,
        searchDomain,
        interactedIds,
        8
      ),
    [graphData.nodes, searchQuery, searchDomain, interactedIds]
  );

  useEffect(() => {
    setActiveIdx(0);
  }, [searchQuery, searchDomain]);

  // Derive cold-start status accurately from live seeds
  const isCurrentColdStart = useMemo(() => {
    if (profile.interactions.length === 0) return true;
    return !profile.interactions.some((i) => nodeMap.get(i.nodeId)?.type === 'Movie');
  }, [profile.interactions, nodeMap]);

  const { recs, elapsedMs } = useMemo(() => {
    const t0 = performance.now();
    const list = recommendMovies(graphData, profile, mode, params);
    return { recs: list, elapsedMs: Number((performance.now() - t0).toFixed(2)) };
  }, [graphData, profile, mode, params]);

  const handleSelectPreset = (p: UserProfile) => {
    setProfile(cloneProfile(p));
    setFallbackOpen(false);
    onNotify(`已切换至画像「${p.name}」`);
  };

  const handleResetProfile = () => {
    clearSavedProfile();
    setProfile(cloneProfile(PRESET_USER_PROFILES[0]));
    setSearchQuery('');
    setNlText('');
    setFallbackOpen(false);
    onNotify('已重置用户偏好至默认冷启动画像');
  };

  const handlePickEntity = (node: EntityNode) => {
    if (interactedIds.has(node.id)) {
      onNotify(`「${node.name}」已在当前偏好中`);
      return;
    }
    setProfile((prev) => ({
      ...prev,
      id: 'custom_local',
      name: prev.id.startsWith('u_') ? `${prev.name} (已定制)` : prev.name,
      interactions: [{ nodeId: node.id, rating: 4.5 }, ...prev.interactions],
    }));
    setSearchQuery('');
    setDropdownOpen(false);
    setFallbackOpen(false);
    onNotify(`已加入「${node.name}」(${ENTITY_META[node.type].label}) 并实时重算推荐`);
  };

  const handleUpdateRating = (nodeId: string, rating: number) => {
    setProfile((prev) => ({
      ...prev,
      interactions: prev.interactions.map((i) =>
        i.nodeId === nodeId ? { ...i, rating } : i
      ),
    }));
  };

  const handleRemoveInteraction = (nodeId: string) => {
    setProfile((prev) => ({
      ...prev,
      interactions: prev.interactions.filter((i) => i.nodeId !== nodeId),
    }));
  };

  const handleToggleTag = (kind: 'genre' | 'theme', tag: string) => {
    setProfile((prev) => {
      const key = kind === 'genre' ? 'preferredGenres' : 'preferredThemes';
      const exists = prev[key].includes(tag);
      return {
        ...prev,
        [key]: exists ? prev[key].filter((t) => t !== tag) : [...prev[key], tag],
      };
    });
  };

  const handleApplyParsedNl = () => {
    const newEntities = parsedNl.entities.filter((e) => !interactedIds.has(e.id));
    if (
      newEntities.length === 0 &&
      parsedNl.genres.length === 0 &&
      parsedNl.themes.length === 0
    ) {
      if (parsedNl.unmatchedQuoted.length > 0) {
        setFallbackName(parsedNl.unmatchedQuoted[0]);
        setFallbackType('Movie');
        setFallbackGenres(parsedNl.genres.length > 0 ? parsedNl.genres : ['剧情']);
        setFallbackThemes(parsedNl.themes);
        setFallbackOpen(true);
        setInputMode('search');
        onNotify(`未在图谱中找到《${parsedNl.unmatchedQuoted[0]}》，请补充标签兜底`);
        return;
      }
      onNotify('暂未从这段话中识别出作品或偏好标签，试试写上书名、片名或“科幻/治愈/悬疑”');
      return;
    }

    setProfile((prev) => {
      const nextGenres = Array.from(new Set([...prev.preferredGenres, ...parsedNl.genres]));
      const nextThemes = Array.from(new Set([...prev.preferredThemes, ...parsedNl.themes]));
      const addSeeds = newEntities.map((e) => ({ nodeId: e.id, rating: 4.5 }));
      return {
        ...prev,
        id: 'custom_local',
        name: '自然语言偏好画像',
        description: nlText.trim().slice(0, 80),
        interactions: [...addSeeds, ...prev.interactions],
        preferredGenres: nextGenres,
        preferredThemes: nextThemes,
      };
    });

    const summaryParts: string[] = [];
    if (newEntities.length > 0) summaryParts.push(`${newEntities.length} 个实体`);
    if (parsedNl.genres.length > 0) summaryParts.push(`${parsedNl.genres.length} 个类型`);
    if (parsedNl.themes.length > 0) summaryParts.push(`${parsedNl.themes.length} 个主题`);
    onNotify(`已从描述中应用 ${summaryParts.join('、')} 并刷新推荐`);

    if (parsedNl.unmatchedQuoted.length > 0) {
      setFallbackName(parsedNl.unmatchedQuoted[0]);
      setFallbackGenres(parsedNl.genres.length > 0 ? parsedNl.genres : ['剧情']);
      setFallbackThemes(parsedNl.themes);
      setFallbackOpen(true);
    } else {
      setNlText('');
    }
  };

  const handleOpenFallbackForQuery = (rawTitle: string) => {
    setFallbackName(rawTitle.trim());
    setFallbackType(searchDomain === 'Book' || searchDomain === 'Music' ? searchDomain : 'Movie');
    setFallbackGenres(profile.preferredGenres.length > 0 ? [profile.preferredGenres[0]] : ['剧情']);
    setFallbackThemes(profile.preferredThemes.slice(0, 1));
    setFallbackOpen(true);
    setDropdownOpen(false);
  };

  const handleSubmitFallback = (e: React.FormEvent) => {
    e.preventDefault();
    const nm = fallbackName.trim();
    if (!nm) return;
    const created = onQuickAddEntity(nm, fallbackType, fallbackGenres, fallbackThemes);
    setProfile((prev) => ({
      ...prev,
      id: 'custom_local',
      interactions: [{ nodeId: created.id, rating: 4.5 }, ...prev.interactions],
      preferredGenres: Array.from(new Set([...prev.preferredGenres, ...fallbackGenres])),
      preferredThemes: Array.from(new Set([...prev.preferredThemes, ...fallbackThemes])),
    }));
    setFallbackOpen(false);
    setFallbackName('');
    setSearchQuery('');
  };

  const handleApplyFallbackTagsOnly = () => {
    setProfile((prev) => ({
      ...prev,
      preferredGenres: Array.from(new Set([...prev.preferredGenres, ...fallbackGenres])),
      preferredThemes: Array.from(new Set([...prev.preferredThemes, ...fallbackThemes])),
    }));
    setFallbackOpen(false);
    setSearchQuery('');
    onNotify('已仅应用所选类型/主题标签进行冷启动推荐');
  };

  const handleLikeRecommended = (movieId: string, name: string) => {
    setProfile((prev) => ({
      ...prev,
      interactions: [{ nodeId: movieId, rating: 5 }, ...prev.interactions],
    }));
    onNotify(`已反馈喜欢《${name}》，已更新历史交互并实时刷新榜单`);
  };

  const enrichAndAddSeed = async (q: string, typeHint: string, wikidataId?: string) => {
    setEnrichLoading(true);
    setApiError(null);
    setRemoteDisambig(null);
    try {
      const payload = await fetchEnrichedEntity(q, typeHint, wikidataId);
      const merged = onMergeEnriched([payload], {
        sourceModule: '跨域电影推荐',
        query: q,
      });
      const pNode = merged.primaryNodes[0];
      if (pNode) {
        setProfile((prev) => {
          const exists = prev.interactions.some((i) => i.nodeId === pNode.id);
          return {
            ...prev,
            id: 'custom_local',
            name: prev.id.startsWith('u_') ? `${prev.name} (已定制)` : prev.name,
            interactions: exists
              ? prev.interactions
              : [{ nodeId: pNode.id, rating: 4.5 }, ...prev.interactions],
            preferredGenres: Array.from(new Set([...prev.preferredGenres, ...payload.genres])),
            preferredThemes: Array.from(new Set([...prev.preferredThemes, ...payload.themes])),
          };
        });
      }
      setGroundedSources(payload.sources);
      const srcLabel = payload.provider || '公开知识库';
      setLastEnrichSummary(
        `[${srcLabel}] 已收录「${payload.primary.name}」${payload.primary.year ? `(${payload.primary.year})` : ''}（新增 ${merged.addedNodesCount} 实体 / ${merged.addedEdgesCount} 关系边）`
      );
      setSearchQuery('');
      setFallbackOpen(false);
      onNotify(`[${srcLabel}] 已检索「${payload.primary.name}」并关联至图谱推荐`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网检索失败';
      setApiError(msg);
      onNotify(msg);
    } finally {
      setEnrichLoading(false);
    }
  };

  const handleWebLookupAndAdd = async (rawQuery: string) => {
    const q = rawQuery.trim();
    if (!q || enrichLoading) return;
    setEnrichLoading(true);
    setApiError(null);
    setDropdownOpen(false);
    setRemoteDisambig(null);
    try {
      const candidates = await fetchRemoteCandidates(q, searchDomain);
      if (candidates.length > 1) {
        setRemoteDisambig({
          query: q,
          options: candidates.map((c) => ({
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
          })),
        });
        setEnrichLoading(false);
        onNotify(`找到 ${candidates.length} 个同名/相似候选，请点击选择准确条目`);
        return;
      }
      await enrichAndAddSeed(q, candidates[0]?.type || searchDomain, candidates[0]?.wikidataId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网检索失败';
      setApiError(msg);
      onNotify(msg);
      setEnrichLoading(false);
    }
  };

  const handleExpandCandidates = async (customQuery?: string) => {
    if (expandLoading) return;
    setExpandLoading(true);
    setApiError(null);
    try {
      const seedNames = profile.interactions
        .map((i) => nodeMap.get(i.nodeId)?.name)
        .filter((x): x is string => Boolean(x));
      const existingMovieNames = graphData.nodes
        .filter((n) => n.type === 'Movie')
        .map((n) => n.name);
      const res = await fetchExpandedMovies({
        query: customQuery ?? (nlText.trim() || undefined),
        seedNames,
        preferredGenres: profile.preferredGenres,
        preferredThemes: profile.preferredThemes,
        existingMovieNames,
      });
      if (res.items.length === 0) {
        onNotify('未获取到新的不重复候选电影，请尝试更换描述关键词');
        return;
      }
      const merged = onMergeEnriched(res.items, {
        sourceModule: '跨域电影推荐',
        query: customQuery || nlText.trim() || profile.name,
      });
      setGroundedSources(res.sources);
      const names = res.items.map((x) => `《${x.primary.name}》`).join('、');
      const expandLabel = res.provider || merged.provider || '公开知识库';
      setLastEnrichSummary(
        `[${expandLabel}] 已扩充候选片库：${names}（新增 ${merged.addedNodesCount} 实体 / ${merged.addedEdgesCount} 关系边）`
      );
      onNotify(`已新增 ${res.items.length} 部真实电影及关联数据并重新排序`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '联网扩充失败';
      setApiError(msg);
      onNotify(msg);
    } finally {
      setExpandLoading(false);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setDropdownOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(searchResults.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (searchResults[activeIdx]) {
        handlePickEntity(searchResults[activeIdx]);
      } else if (searchQuery.trim()) {
        handleOpenFallbackForQuery(searchQuery);
      }
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    }
  };

  // Build local subgraph for the selected explanation modal
  const explainSubgraph = useMemo(() => {
    if (!explainItem) return null;
    const nodeIds = new Set<string>([explainItem.movie.id]);
    for (const p of explainItem.evidencePaths) {
      for (const s of p.steps) nodeIds.add(s.nodeId);
    }
    for (const e of graphData.edges) {
      if (e.source === explainItem.movie.id || e.target === explainItem.movie.id) {
        const other = e.source === explainItem.movie.id ? e.target : e.source;
        const otherNode = nodeMap.get(other);
        if (
          otherNode &&
          (otherNode.type === 'Book' || otherNode.type === 'Music' || otherNode.type === 'Person')
        ) {
          nodeIds.add(other);
        }
      }
    }
    const subNodes = graphData.nodes.filter((n) => nodeIds.has(n.id));
    const subEdges = graphData.edges.filter(
      (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
    );
    const pathEdgeIds: string[] = [];
    for (const p of explainItem.evidencePaths) {
      for (let i = 0; i < p.steps.length - 1; i++) {
        const a = p.steps[i].nodeId;
        const b = p.steps[i + 1].nodeId;
        const found = subEdges.find(
          (e) => (e.source === a && e.target === b) || (e.source === b && e.target === a)
        );
        if (found) pathEdgeIds.push(found.id);
      }
    }
    return {
      data: { nodes: subNodes, edges: subEdges },
      highlightNodes: Array.from(
        new Set(explainItem.evidencePaths.flatMap((p) => p.steps.map((s) => s.nodeId)))
      ),
      highlightEdges: pathEdgeIds,
    };
  }, [explainItem, graphData, nodeMap]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#111827]">跨域电影推荐与可解释展示</h1>
          <p className="text-sm text-[#5A6577] mt-1">
            支持实时搜索联想与自然语言偏好解析，结合图书、音乐、电影及人物多跳路径推理生成推荐
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#E9EDF3] rounded-lg self-start">
          {[
            { id: 'results' as const, label: '推荐工作台' },
            { id: 'algorithm' as const, label: '算法流程与公式' },
          ].map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`relative px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  active ? 'text-[#111827]' : 'text-[#5A6577] hover:text-[#111827]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="recommend-subtab-pill"
                    transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    className="absolute inset-0 bg-white rounded-md shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'results' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Panel: User Preference Input & Parameters */}
          <aside className="xl:col-span-4 space-y-5">
            {/* Smart Cross-Domain Input Card (Search Combobox + Natural Language Parser) */}
            <div className="bg-white border border-[#E3E7ED] rounded-lg p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#111827]">输入你的兴趣偏好</h2>
                <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F2F4F7] rounded-md">
                  <button
                    type="button"
                    onClick={() => setInputMode('search')}
                    className={`px-2.5 py-1 text-[11.5px] font-medium rounded whitespace-nowrap ${
                      inputMode === 'search'
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#5A6577]'
                    }`}
                  >
                    搜作品/人物
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputMode('nl')}
                    className={`px-2.5 py-1 text-[11.5px] font-medium rounded whitespace-nowrap ${
                      inputMode === 'nl'
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#5A6577]'
                    }`}
                  >
                    一句话描述
                  </button>
                </div>
              </div>

              {inputMode === 'search' ? (
                <div ref={searchBoxRef} className="space-y-2.5 relative">
                  <div className="flex flex-wrap gap-1">
                    {SEARCH_DOMAINS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setSearchDomain(d.id);
                          setDropdownOpen(true);
                        }}
                        className={`px-2 py-1 text-[11px] rounded border transition-colors whitespace-nowrap ${
                          searchDomain === d.id
                            ? 'bg-[#EEF3F9] border-[#2B4C7E]/45 text-[#2B4C7E] font-medium'
                            : 'bg-white border-[#E3E7ED] text-[#5A6577] hover:bg-[#FAFBFD]'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#697586] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onFocus={() => setDropdownOpen(true)}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setDropdownOpen(true);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="输入书名、歌名、片名或人物（如：三体、久石让）"
                      className="w-full pl-8 pr-8 py-2 text-[13px] border border-[#CBD2DC] rounded-md bg-white text-[#111827] placeholder:text-[#9AA4B2]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9AA4B2] hover:text-[#4B5565]"
                        aria-label="清空搜索"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Real-time Autocomplete Dropdown */}
                    {dropdownOpen && (
                      <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 bg-white border border-[#CBD2DC] rounded-md shadow-sm max-h-[300px] overflow-y-auto divide-y divide-[#F2F4F7]">
                        {searchResults.length > 0 &&
                          searchResults.map((node, idx) => (
                            <button
                              key={node.id}
                              type="button"
                              onMouseEnter={() => setActiveIdx(idx)}
                              onClick={() => handlePickEntity(node)}
                              className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-[12.5px] transition-colors ${
                                idx === activeIdx ? 'bg-[#EEF3F9]' : 'hover:bg-[#FAFBFD]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[#111827] truncate">
                                  {node.name}
                                  {node.enName && node.enName !== node.name && (
                                    <span className="text-[11px] font-normal text-[#697586] ml-1.5">
                                      {node.enName}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#697586] truncate">
                                  <span style={{ color: ENTITY_META[node.type].color }}>
                                    {ENTITY_META[node.type].label}
                                  </span>
                                  {node.role ? ` · ${node.role}` : ''}
                                  {node.year ? ` · ${node.year}` : ''}
                                  {node.rating ? ` · ${node.rating.toFixed(1)}分` : ''}
                                </div>
                              </div>
                              <Plus className="w-3.5 h-3.5 text-[#2B4C7E] shrink-0" />
                            </button>
                          ))}

                        {searchQuery.trim() && (
                          <div className="p-2.5 bg-[#FAFBFD] space-y-1.5 text-[12px]">
                            {searchResults.length === 0 && (
                              <div className="text-[#5A6577] px-0.5">
                                本地图谱暂未收录「<span className="text-[#111827] font-medium">{searchQuery}</span>」
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleWebLookupAndAdd(searchQuery)}
                              disabled={enrichLoading}
                              className="w-full py-1.5 px-2.5 text-xs font-medium bg-[#2B4C7E] text-white rounded hover:bg-[#1E3A63] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                            >
                              {enrichLoading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Globe className="w-3.5 h-3.5" />
                              )}
                              {enrichLoading
                                ? '联网检索中…'
                                : `联网检索「${searchQuery.trim()}」并入库添加`}
                            </button>
                            {searchResults.length === 0 && (
                              <button
                                type="button"
                                onClick={() => handleOpenFallbackForQuery(searchQuery)}
                                className="w-full py-1 px-2.5 text-[11.5px] border border-[#CBD2DC] bg-white text-[#4B5565] rounded hover:bg-[#F3F5F8]"
                              >
                                离线手动补充标签兜底
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {remoteDisambig && (
                    <DisambiguationPicker
                      title={`「${remoteDisambig.query}」存在多个同名或相似项，请选择准确条目：`}
                      options={remoteDisambig.options}
                      loading={enrichLoading}
                      onPick={(opt) => {
                        if (opt.remoteCandidate) {
                          enrichAndAddSeed(
                            opt.remoteCandidate.name,
                            opt.remoteCandidate.type,
                            opt.remoteCandidate.wikidataId
                          );
                        }
                      }}
                      onClose={() => setRemoteDisambig(null)}
                    />
                  )}

                  {enrichLoading && (
                    <div className="text-[11.5px] text-[#2B4C7E] flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      正在联网检索作品元数据及跨领域关联…
                    </div>
                  )}
                  <div className="text-[11px] text-[#697586]">
                    支持本地模糊联想；遇到同名电影、图书或音乐会自动列出候选供你选择。
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <textarea
                    value={nlText}
                    onChange={(e) => setNlText(e.target.value)}
                    rows={3}
                    placeholder="例如：最近在读《三体》，爱听汉斯·季默配乐，想看震撼烧脑的科幻电影…"
                    className="w-full p-2.5 text-[12.5px] leading-relaxed border border-[#CBD2DC] rounded-md bg-[#FAFBFD] text-[#111827]"
                  />

                  <div className="flex flex-wrap gap-1.5">
                    {NL_EXAMPLES.map((ex, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setNlText(ex)}
                        className="px-2 py-0.5 text-[11px] border border-[#E3E7ED] rounded text-[#5A6577] hover:bg-[#F3F5F8] hover:text-[#111827] whitespace-nowrap"
                      >
                        示例 {idx + 1}
                      </button>
                    ))}
                  </div>

                  {/* Live Entity & Tag Recognition Preview */}
                  {nlText.trim() && (
                    <div className="p-2.5 bg-[#FAFBFD] border border-[#E3E7ED] rounded-md space-y-1.5 text-[11.5px]">
                      <div className="text-[#5A6577] font-medium">实时识别预览：</div>
                      {parsedNl.entities.length > 0 && (
                        <div className="text-[#111827]">
                          <span className="text-[#697586]">实体：</span>
                          {parsedNl.entities
                            .map((e) => `${e.name}(${ENTITY_META[e.type].label})`)
                            .join(' · ')}
                        </div>
                      )}
                      {(parsedNl.genres.length > 0 || parsedNl.themes.length > 0) && (
                        <div className="text-[#1E6B52]">
                          <span className="text-[#697586]">标签：</span>
                          {[...parsedNl.genres, ...parsedNl.themes].join(' · ')}
                        </div>
                      )}
                      {parsedNl.moods.length > 0 && (
                        <div className="text-[#2B4C7E]">
                          <span className="text-[#697586]">氛围：</span>
                          {parsedNl.moods.join(' · ')}
                        </div>
                      )}
                      {parsedNl.unmatchedQuoted.length > 0 && (
                        <div className="text-[#9E4B2F]">
                          未收录：《{parsedNl.unmatchedQuoted.join('》《')}》（应用后可按标签兜底）
                        </div>
                      )}
                      {parsedNl.entities.length === 0 &&
                        parsedNl.genres.length === 0 &&
                        parsedNl.themes.length === 0 &&
                        parsedNl.moods.length === 0 &&
                        parsedNl.unmatchedQuoted.length === 0 && (
                          <div className="text-[#9AA4B2]">暂未命中已知实体或题材关键词</div>
                        )}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleApplyParsedNl}
                      className="flex-1 py-2 px-3 bg-[#2B4C7E] text-white text-xs font-medium rounded-md hover:bg-[#1E3A63] transition-colors whitespace-nowrap"
                    >
                      解析并加入偏好
                    </button>
                    <button
                      type="button"
                      disabled={expandLoading}
                      onClick={() => handleExpandCandidates(nlText.trim())}
                      className="inline-flex items-center gap-1 py-2 px-3 border border-[#2B4C7E] text-[#2B4C7E] text-xs font-medium rounded-md hover:bg-[#EEF3F9] disabled:opacity-60 whitespace-nowrap"
                    >
                      {expandLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Globe className="w-3.5 h-3.5" />
                      )}
                      联网扩充影片
                    </button>
                  </div>
                </div>
              )}

              {/* Unmatched Work Tag Fallback Inline Panel */}
              {fallbackOpen && (
                <form
                  onSubmit={handleSubmitFallback}
                  className="pt-3 border-t border-[#E3E7ED] space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#111827]">
                      未收录作品兜底设置
                    </span>
                    <button
                      type="button"
                      onClick={() => setFallbackOpen(false)}
                      className="text-[#9AA4B2] hover:text-[#4B5565]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <select
                      value={fallbackType}
                      onChange={(e) =>
                        setFallbackType(e.target.value as 'Movie' | 'Book' | 'Music')
                      }
                      className="px-2 py-1.5 border border-[#CBD2DC] rounded bg-white"
                    >
                      <option value="Movie">电影</option>
                      <option value="Book">图书</option>
                      <option value="Music">音乐</option>
                    </select>
                    <input
                      value={fallbackName}
                      onChange={(e) => setFallbackName(e.target.value)}
                      placeholder="作品名称"
                      required
                      className="flex-1 min-w-0 px-2.5 py-1.5 border border-[#CBD2DC] rounded"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-[#697586] mb-1">勾选关联类型：</div>
                    <div className="flex flex-wrap gap-1">
                      {allGenres.map((g) => {
                        const on = fallbackGenres.includes(g);
                        return (
                          <button
                            key={g}
                            type="button"
                            onClick={() =>
                              setFallbackGenres((prev) =>
                                on ? prev.filter((x) => x !== g) : [...prev, g]
                              )
                            }
                            className={`px-2 py-0.5 rounded border text-[11px] ${
                              on
                                ? 'bg-[#EEF3F9] border-[#2B4C7E]/50 text-[#2B4C7E] font-medium'
                                : 'bg-white border-[#E3E7ED] text-[#5A6577]'
                            }`}
                          >
                            {g}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#697586] mb-1">勾选关联主题（可选）：</div>
                    <div className="flex flex-wrap gap-1">
                      {allThemes.map((t) => {
                        const on = fallbackThemes.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() =>
                              setFallbackThemes((prev) =>
                                on ? prev.filter((x) => x !== t) : [...prev, t]
                              )
                            }
                            className={`px-2 py-0.5 rounded border text-[11px] ${
                              on
                                ? 'bg-[#EBF4F0] border-[#1E6B52]/50 text-[#1E6B52] font-medium'
                                : 'bg-white border-[#E3E7ED] text-[#5A6577]'
                            }`}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="submit"
                      className="flex-1 py-1.5 px-2.5 bg-[#2B4C7E] text-white font-medium rounded hover:bg-[#1E3A63]"
                    >
                      临时入库并推荐
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyFallbackTagsOnly}
                      className="py-1.5 px-2.5 border border-[#CBD2DC] text-[#4B5565] rounded hover:bg-[#F3F5F8] whitespace-nowrap"
                    >
                      仅用标签
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Active Cross-Domain Preference Seeds + Editable 1–5 Star Weights */}
            <div className="bg-white border border-[#E3E7ED] rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#111827]">当前偏好种子</h2>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-[#697586] tabular-nums">
                    {profile.interactions.length} 项
                  </span>
                  <button
                    type="button"
                    onClick={handleResetProfile}
                    className="inline-flex items-center gap-1 text-xs text-[#697586] hover:text-[#111827]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重置
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#EEF0F4] max-h-[240px] overflow-y-auto">
                {profile.interactions.length === 0 ? (
                  <div className="py-4 text-center text-xs text-[#9AA4B2]">
                    尚未添加偏好种子，请在上方搜索或输入一句话描述
                  </div>
                ) : (
                  profile.interactions.map((inter) => {
                    const nd = nodeMap.get(inter.nodeId);
                    if (!nd) return null;
                    const starVal = Math.round(inter.rating);
                    return (
                      <div
                        key={inter.nodeId}
                        className="py-2 flex items-center justify-between gap-2 text-[12.5px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[#111827] truncate">{nd.name}</div>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span
                              className="text-[11px]"
                              style={{ color: ENTITY_META[nd.type].color }}
                            >
                              {ENTITY_META[nd.type].label}
                            </span>
                            <div
                              className="inline-flex items-center gap-0.5"
                              role="group"
                              aria-label={`${nd.name}偏好星级`}
                            >
                              {[1, 2, 3, 4, 5].map((s) => (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() => handleUpdateRating(inter.nodeId, s)}
                                  title={`权重 ${s}/5`}
                                  className="p-0.5 hover:scale-110 transition-transform"
                                >
                                  <Star
                                    className={`w-3 h-3 ${
                                      s <= starVal
                                        ? 'fill-[#9E4B2F] text-[#9E4B2F]'
                                        : 'text-[#CBD2DC]'
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveInteraction(inter.nodeId)}
                          className="p-1 text-[#9AA4B2] hover:text-[#9E4B2F] shrink-0"
                          title="移除偏好"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Quick Genre/Theme Tags Toggle */}
              <div className="pt-3 border-t border-[#E3E7ED] space-y-2">
                <div className="text-[11px] text-[#697586]">偏好类型标签（点击实时切换）</div>
                <div className="flex flex-wrap gap-1">
                  {allGenres.map((g) => {
                    const active = profile.preferredGenres.includes(g);
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => handleToggleTag('genre', g)}
                        className={`px-2 py-0.5 rounded border text-[11px] transition-colors ${
                          active
                            ? 'bg-[#EEF3F9] border-[#2B4C7E]/45 text-[#2B4C7E] font-medium'
                            : 'bg-white border-[#E3E7ED] text-[#5A6577] hover:bg-[#FAFBFD]'
                        }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
                <div className="text-[11px] text-[#697586] pt-1">偏好主题标签</div>
                <div className="flex flex-wrap gap-1">
                  {allThemes.map((t) => {
                    const active = profile.preferredThemes.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleToggleTag('theme', t)}
                        className={`px-2 py-0.5 rounded border text-[11px] transition-colors ${
                          active
                            ? 'bg-[#EBF4F0] border-[#1E6B52]/45 text-[#1E6B52] font-medium'
                            : 'bg-white border-[#E3E7ED] text-[#5A6577] hover:bg-[#FAFBFD]'
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Preset Profiles */}
            <div className="bg-white border border-[#E3E7ED] rounded-lg p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-[#111827]">快速切换典型画像</h2>
              <div className="grid grid-cols-2 gap-2">
                {PRESET_USER_PROFILES.map((p) => {
                  const active = profile.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelectPreset(p)}
                      className={`text-left p-2.5 rounded-md border text-xs transition-colors ${
                        active
                          ? 'bg-[#EEF3F9] border-[#2B4C7E] text-[#111827]'
                          : 'bg-white border-[#E3E7ED] text-[#4B5565] hover:bg-[#FAFBFD]'
                      }`}
                    >
                      <div className="font-semibold truncate">{p.name}</div>
                      <div className="text-[11px] text-[#697586] mt-0.5 truncate">
                        {p.isColdStart ? '纯跨域冷启动' : '混合域历史'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Algorithm Weight Tuning */}
            <div className="bg-white border border-[#E3E7ED] rounded-lg p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#111827]">推荐权重与参数调节</h2>
                <button
                  type="button"
                  onClick={() => setParams(DEFAULT_ALGO_PARAMS)}
                  className="text-xs text-[#2B4C7E] hover:underline"
                >
                  恢复默认
                </button>
              </div>

              {[
                { key: 'alphaPath' as const, label: 'α 多跳语义路径权重', min: 0, max: 1, step: 0.05 },
                { key: 'betaCross' as const, label: 'β 跨域桥接增益 (书/音→影)', min: 0, max: 1, step: 0.05 },
                { key: 'gammaAttr' as const, label: 'γ 属性与主题向量相似度', min: 0, max: 1, step: 0.05 },
                { key: 'deltaQuality' as const, label: 'δ 质量与热度先验', min: 0, max: 0.6, step: 0.05 },
                { key: 'mmrLambda' as const, label: 'λ MMR 相关性偏好 (越小越多样)', min: 0.3, max: 1, step: 0.05 },
              ].map((s) => (
                <div key={s.key} className="space-y-1">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[#4B5565]">{s.label}</span>
                    <span className="font-mono text-[#111827] tabular-nums">
                      {params[s.key].toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={params[s.key]}
                    onChange={(e) => setParams((p) => ({ ...p, [s.key]: Number(e.target.value) }))}
                    className="w-full accent-[#2B4C7E]"
                  />
                </div>
              ))}

              <div className="pt-2 border-t border-[#E3E7ED] flex items-center justify-between text-xs">
                <span className="text-[#4B5565]">Top-K 返回数量</span>
                <div className="inline-flex gap-1 p-0.5 bg-[#F2F4F7] rounded">
                  {[5, 8, 10, 12].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, topK: k }))}
                      className={`px-2 py-0.5 rounded font-mono tabular-nums ${
                        params.topK === k ? 'bg-white text-[#111827] shadow-xs' : 'text-[#5A6577]'
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>

          {/* Right Panel: Algorithm Switcher + Ranked Recommendations */}
          <div className="xl:col-span-8 space-y-4">
            <div className="bg-white border border-[#E3E7ED] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-[#F2F4F7] rounded-md">
                {ALGO_OPTIONS.map((opt) => (
                  <button
                    key={opt.mode}
                    type="button"
                    onClick={() => setMode(opt.mode)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      mode === opt.mode
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#5A6577] hover:text-[#111827]'
                    }`}
                  >
                    {opt.short}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={expandLoading}
                  onClick={() => handleExpandCandidates()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#2B4C7E]/45 text-[#2B4C7E] bg-white rounded-md hover:bg-[#EEF3F9] disabled:opacity-60 whitespace-nowrap"
                >
                  {expandLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Globe className="w-3.5 h-3.5" />
                  )}
                  {expandLoading ? '扩充片库中…' : '联网扩充候选片库'}
                </button>
                <div className="text-xs text-[#697586] tabular-nums whitespace-nowrap">
                  返回 {recs.length} 部电影 · {elapsedMs}ms
                </div>
              </div>
            </div>

            {apiError && (
              <div className="bg-[#F8EFEA] border border-[#9E4B2F]/25 rounded-lg px-4 py-2.5 text-[12.5px] text-[#7A351E]">
                {apiError}
              </div>
            )}

            {lastEnrichSummary && (
              <div className="bg-[#EBF4F0] border border-[#1E6B52]/25 rounded-lg px-4 py-2.5 text-[12px] text-[#16523E] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span>{lastEnrichSummary}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLastEnrichSummary(null);
                      setGroundedSources([]);
                    }}
                    className="text-[#16523E]/70 hover:text-[#16523E]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {groundedSources.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#1E6B52]">
                    <span>检索来源：</span>
                    {groundedSources.map((s) => (
                      <a
                        key={s.url}
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:opacity-80 truncate max-w-[200px]"
                      >
                        {s.title || s.url}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {mode === 'kg_single' && isCurrentColdStart && (
              <div className="bg-[#F8EFEA] border border-[#9E4B2F]/25 rounded-lg px-4 py-3 text-[12.5px] text-[#7A351E]">
                当前画像不包含电影交互记录（冷启动场景），单域图谱算法无法利用图书/音乐/人物跨领域种子边，已退化为属性/质量基线；切换至「跨域图谱」即可激活多跳语义路径推理。
              </div>
            )}

            <div className="space-y-3">
              {recs.map((item) => {
                const maxBar = Math.max(0.01, recs[0]?.score || 1);
                const coverUrl = getCoverImage(item.movie.coverVariant);
                return (
                  <motion.article
                    key={item.movie.id}
                    layout
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      layout: { type: 'spring', stiffness: 360, damping: 32 },
                      opacity: { duration: 0.22 },
                      y: { duration: 0.24, ease: EASE_OUT_EXPO },
                    }}
                    className="group surface-elevated surface-elevated-interactive rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row gap-4"
                  >
                    <div className="w-full sm:w-[96px] h-[128px] shrink-0 rounded-lg overflow-hidden bg-[#ECEFF3]">
                      {!failedCovers[item.movie.id] ? (
                        <img
                          src={coverUrl}
                          alt={item.movie.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedCovers((prev) => ({ ...prev, [item.movie.id]: true }))
                          }
                          className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center p-2 text-center text-[11px] font-medium text-[#4B5565] bg-gradient-to-br from-[#EEF3F9] to-[#EBF4F0]">
                          {item.movie.name}
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col justify-between gap-2.5">
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex items-baseline gap-2.5 min-w-0">
                            <span className="font-mono text-sm font-semibold text-[#2B4C7E] tabular-nums">
                              {String(item.rank).padStart(2, '0')}
                            </span>
                            <h3 className="text-base font-semibold text-[#111827] truncate">
                              {item.movie.name}
                            </h3>
                            <span className="text-xs text-[#697586] tabular-nums whitespace-nowrap">
                              {item.movie.year} · {item.movie.rating?.toFixed(1)} 分
                            </span>
                          </div>
                          <div className="font-mono text-base font-semibold text-[#111827] tabular-nums">
                            {item.score.toFixed(3)}
                          </div>
                        </div>

                        <div className="text-[12px] text-[#5A6577] mt-1">
                          {item.movie.country}
                          {item.linkedPeople.length > 0 &&
                            ` · 主创：${item.linkedPeople.slice(0, 3).join(' / ')}`}
                          {item.sharedThemes.length > 0 &&
                            ` · 主题：${item.sharedThemes.join(' / ')}`}
                        </div>

                        {item.movie.description && (
                          <p className="text-[13px] text-[#4B5565] mt-1.5 leading-relaxed line-clamp-2">
                            {item.movie.description}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <div className="h-2 w-full bg-[#F1F3F6] rounded-full overflow-hidden flex">
                          <div
                            title={`多跳路径贡献: ${item.breakdown.pathScore.toFixed(3)}`}
                            style={{ width: `${(item.breakdown.pathScore / maxBar) * 100}%` }}
                            className="bg-[#2B4C7E] h-full"
                          />
                          <div
                            title={`跨域桥接贡献: ${item.breakdown.crossDomainScore.toFixed(3)}`}
                            style={{
                              width: `${(item.breakdown.crossDomainScore / maxBar) * 100}%`,
                            }}
                            className="bg-[#9E4B2F] h-full"
                          />
                          <div
                            title={`属性相似贡献: ${item.breakdown.attrScore.toFixed(3)}`}
                            style={{ width: `${(item.breakdown.attrScore / maxBar) * 100}%` }}
                            className="bg-[#1E6B52] h-full"
                          />
                          <div
                            title={`质量先验贡献: ${item.breakdown.qualityScore.toFixed(3)}`}
                            style={{ width: `${(item.breakdown.qualityScore / maxBar) * 100}%` }}
                            className="bg-[#94A3B8] h-full"
                          />
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#697586] tabular-nums">
                          <span className="text-[#2B4C7E]">
                            路径 {item.breakdown.pathScore.toFixed(3)}
                          </span>
                          <span className="text-[#9E4B2F]">
                            跨域 {item.breakdown.crossDomainScore.toFixed(3)}
                          </span>
                          <span className="text-[#1E6B52]">
                            属性 {item.breakdown.attrScore.toFixed(3)}
                          </span>
                          <span>质量 {item.breakdown.qualityScore.toFixed(3)}</span>
                        </div>
                      </div>

                      {item.evidencePaths.length > 0 && (
                        <div className="bg-[#FAFBFD] border border-[#EDF0F4] rounded-md px-3 py-2 space-y-1 text-[11.5px] text-[#4B5565]">
                          {item.evidencePaths.slice(0, 2).map((p, idx) => (
                            <div key={idx} className="truncate">
                              <span
                                className={
                                  p.isCrossDomain
                                    ? 'text-[#9E4B2F] font-medium mr-1.5'
                                    : 'text-[#2B4C7E] font-medium mr-1.5'
                                }
                              >
                                {p.isCrossDomain ? '跨域路径' : '同域路径'}
                              </span>
                              {p.steps.map((s, si) => (
                                <span key={si}>
                                  {si > 0 && (
                                    <span className="text-[#697586] mx-1">
                                      —[{s.edgeType ? RELATION_META[s.edgeType].label : '关联'}]→
                                    </span>
                                  )}
                                  <span className="text-[#111827] font-medium">{s.nodeName}</span>
                                </span>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11.5px] text-[#697586] truncate">
                          {item.linkedBooks.length > 0 &&
                            `关联图书：${item.linkedBooks.slice(0, 2).join(' / ')}`}
                          {item.linkedBooks.length > 0 && item.linkedMusic.length > 0 && ' · '}
                          {item.linkedMusic.length > 0 &&
                            `关联原声：${item.linkedMusic.slice(0, 2).join(' / ')}`}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExplainItem(item)}
                            className="text-xs font-medium text-[#2B4C7E] hover:underline whitespace-nowrap"
                          >
                            查看解释子图
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLikeRecommended(item.movie.id, item.movie.name)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#CBD2DC] rounded-md text-[#111827] hover:bg-[#F3F5F8] whitespace-nowrap"
                          >
                            <ThumbsUp className="w-3 h-3" />
                            喜欢
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-white border border-[#E3E7ED] rounded-lg p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-[#111827]">跨域知识图谱推荐算法流程</h2>
              <p className="text-sm text-[#5A6577] mt-1">
                结合异构多跳路径传播、跨领域桥接激励与 MMR 多样性重排，兼顾冷启动召回精度与结果可解释性
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-stretch">
              {[
                { step: '01', title: '跨域偏好编码', desc: '通过联想检索或自然语言提取电影/图书/音乐/人物种子及星级权重 w = r/5' },
                { step: '02', title: '多跳子图传播', desc: '沿改编、配乐、创作者、主题边执行 ≤2 跳加权路径扩散' },
                { step: '03', title: '跨域桥接增益', desc: '对经由图书/音乐触发的电影候选施加显式语义桥接加权' },
                { step: '04', title: '融合打分排序', desc: '线性融合路径语义、跨域增益、属性余弦相似度与质量先验' },
                { step: '05', title: 'MMR 多样性重排', desc: '在 Top-K 筛选阶段抑制高度同质影片，输出可解释路径链' },
              ].map((st, idx) => (
                <div
                  key={st.step}
                  className="relative border border-[#E3E7ED] bg-[#FAFBFD] rounded-md p-4 flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#2B4C7E]">{st.step}</span>
                    {idx < 4 && <ArrowRight className="w-3.5 h-3.5 text-[#9AA4B2] hidden md:block" />}
                  </div>
                  <div className="text-sm font-semibold text-[#111827]">{st.title}</div>
                  <div className="text-[12px] leading-relaxed text-[#5A6577]">{st.desc}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-[#E3E7ED] rounded-lg p-6 space-y-3">
              <h3 className="text-sm font-semibold text-[#111827]">融合评分目标函数</h3>
              <div className="p-4 bg-[#17202E] text-[#E6EDF5] font-mono text-[13px] rounded-md overflow-x-auto leading-relaxed">
                Score(u, m) = α · S_path(u, m) + β · S_cross(u, m)
                <br />
                &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;+ γ · Cos(V_u, V_m) + δ · S_qual(m)
              </div>
              <ul className="text-[13px] text-[#4B5565] space-y-1.5 list-disc pl-5">
                <li>
                  <span className="font-mono text-[#111827]">S_path(u, m)</span>：从用户交互实体出发，经加权关系边及枢纽节点衰减系数传播至电影 m 的归一化路径能量。
                </li>
                <li>
                  <span className="font-mono text-[#111827]">S_cross(u, m)</span>：专门衡量来自图书 (Book) 与音乐 (Music) 跨域种子对目标电影的支撑强度，显著缓解冷启动稀疏性。
                </li>
                <li>
                  <span className="font-mono text-[#111827]">Cos(V_u, V_m)</span>：类型、主题、氛围与创作者二值属性向量的余弦相似度。
                </li>
              </ul>
            </div>

            <div className="bg-white border border-[#E3E7ED] rounded-lg p-6 space-y-3">
              <h3 className="text-sm font-semibold text-[#111827]">MMR 最大边际相关性重排</h3>
              <div className="p-4 bg-[#17202E] text-[#E6EDF5] font-mono text-[13px] rounded-md overflow-x-auto leading-relaxed">
                MMR = arg max [ λ · Score(u, m)
                <br />
                &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;- (1 - λ) · max Sim(m, m_s) ]
              </div>
              <ul className="text-[13px] text-[#4B5565] space-y-1.5 list-disc pl-5">
                <li>
                  当 <span className="font-mono text-[#111827]">λ = 1.0</span> 时退化为纯相关性降序排列；适当降低 λ（如 0.70–0.86）可在保持高 NDCG 的前提下显著提升题材与主题覆盖多样性。
                </li>
                <li>
                  所有权重参数 <span className="font-mono text-[#111827]">α, β, γ, δ, λ</span> 均可在“推荐工作台”中实时滑动验证排序变化与分数构成。
                </li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Explanation Subgraph Modal */}
      <AnimatePresence>
        {explainItem && explainSubgraph && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 bg-[#0F172A]/35 backdrop-blur-[3px] flex items-center justify-center p-4"
            onClick={() => setExplainItem(null)}
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
              className="bg-white border border-[#E3E7ED] rounded-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-4"
              style={{ boxShadow: 'var(--shadow-float)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 pb-3 border-b border-[#EEF0F4]">
                <div>
                  <h3 className="text-lg font-semibold text-[#111827]">
                    推荐解释子图：《{explainItem.movie.name}》
                  </h3>
                  <p className="text-xs text-[#5A6577] mt-0.5">{explainItem.reasonSummary}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setExplainItem(null)}
                  className="p-1.5 text-[#697586] hover:text-[#111827] transition-colors rounded-md"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <GraphCanvas
                data={explainSubgraph.data}
                compact
                height={380}
                selectedNodeId={explainItem.movie.id}
                highlightNodeIds={explainSubgraph.highlightNodes}
                highlightEdgeIds={explainSubgraph.highlightEdges}
              />

              <div className="space-y-1.5 text-[12.5px]">
                <div className="font-medium text-[#111827]">关键推理路径证据：</div>
                {explainItem.evidencePaths.length === 0 ? (
                  <div className="text-[#697586]">基于全局质量与属性特征相似度命中。</div>
                ) : (
                  explainItem.evidencePaths.map((p, idx) => (
                    <div
                      key={idx}
                      className="px-3 py-2 bg-[#FAFBFD] border border-[#E3E7ED] rounded-lg text-[#4B5565]"
                    >
                      <span className="font-mono text-[#9E4B2F] mr-2">#{idx + 1}</span>
                      {p.summary}
                      <span className="ml-2 font-mono text-[11px] text-[#697586] tabular-nums">
                        (贡献 {p.score.toFixed(3)})
                      </span>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
