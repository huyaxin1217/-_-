import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Menu, RotateCcw, Search, X } from 'lucide-react';
import {
  AlignmentCandidate,
  CleanedImportItem,
  EnrichSourceModule,
  EntityNode,
  ExtractedTriple,
  IncrementalBuildLog,
  KnowledgeGraphData,
  NavModule,
  RelationEdge,
  RelationType,
} from './types/kg';
import { INITIAL_ALIGNMENT_CANDIDATES, INITIAL_GRAPH_DATA } from './data/seedGraph';
import {
  cloneGraph,
  computeGraphStats,
  loadPersistedGraph,
  savePersistedGraph,
} from './lib/graphStore';
import {
  EnrichedPayload,
  MergeEnrichedResult,
  mergeEnrichedIntoGraph,
} from './lib/kgEnrichClient';
import { OverviewView } from './components/OverviewView';
import { DataPrepView } from './components/DataPrepView';
import { KgBuildView } from './components/KgBuildView';
import { GraphManageView } from './components/GraphManageView';
import { RecommendView } from './components/RecommendView';
import { EvaluateView } from './components/EvaluateView';
import { EASE_OUT_EXPO, FloatingToast, PageStage } from './components/MotionPrimitives';
import { CommandPalette } from './components/CommandPalette';

const ALIGNMENTS_STORAGE_KEY = 'cinegraph_alignments_v1';
const BUILD_LOGS_STORAGE_KEY = 'cinegraph_build_logs_v1';

function loadPersistedAlignments(): AlignmentCandidate[] {
  try {
    const raw = localStorage.getItem(ALIGNMENTS_STORAGE_KEY);
    if (!raw) return INITIAL_ALIGNMENT_CANDIDATES;
    const parsed = JSON.parse(raw) as AlignmentCandidate[];
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage read errors
  }
  return INITIAL_ALIGNMENT_CANDIDATES;
}

function loadPersistedBuildLogs(): IncrementalBuildLog[] {
  try {
    const raw = localStorage.getItem(BUILD_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as IncrementalBuildLog[];
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore storage read errors
  }
  return [];
}

const NAV_ITEMS: Array<{
  id: NavModule;
  label: string;
  fullLabel: string;
}> = [
  { id: 'overview', label: '总览', fullLabel: '系统总览与架构' },
  { id: 'data', label: '数据预处理', fullLabel: '多源数据收集与预处理' },
  { id: 'kg_build', label: '图谱构建', fullLabel: '本体设计与实体对齐' },
  { id: 'graph', label: '图谱查询', fullLabel: '图数据库查询与维护' },
  { id: 'recommend', label: '跨域推荐', fullLabel: '跨域推荐与可解释展示' },
  { id: 'evaluate', label: '测试分析', fullLabel: '评测指标与消融分析' },
];

export default function App() {
  const [activeModule, setActiveModule] = useState<NavModule>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [graphData, setGraphData] = useState<KnowledgeGraphData>(() =>
    loadPersistedGraph(INITIAL_GRAPH_DATA)
  );
  const [alignments, setAlignments] = useState<AlignmentCandidate[]>(() =>
    loadPersistedAlignments()
  );
  const [incrementalLogs, setIncrementalLogs] = useState<IncrementalBuildLog[]>(() =>
    loadPersistedBuildLogs()
  );
  const [toast, setToast] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [focusedEntityId, setFocusedEntityId] = useState<string | null>(null);

  useEffect(() => {
    savePersistedGraph(graphData);
  }, [graphData]);

  useEffect(() => {
    try {
      localStorage.setItem(ALIGNMENTS_STORAGE_KEY, JSON.stringify(alignments));
    } catch {
      // ignore quota errors
    }
  }, [alignments]);

  useEffect(() => {
    try {
      localStorage.setItem(BUILD_LOGS_STORAGE_KEY, JSON.stringify(incrementalLogs));
    } catch {
      // ignore quota errors
    }
  }, [incrementalLogs]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const stats = useMemo(() => computeGraphStats(graphData), [graphData]);
  const existingNodeNames = useMemo(
    () => new Set(graphData.nodes.map((n) => n.name)),
    [graphData.nodes]
  );

  const notify = (msg: string) => setToast(msg);

  const handleImportNodes = (items: CleanedImportItem[]): { addedNodes: number; addedEdges: number } => {
    if (items.length === 0) return { addedNodes: 0, addedEdges: 0 };

    const nextNodes = [...graphData.nodes];
    const nextEdges = [...graphData.edges];
    let addedNodes = 0;
    let addedEdges = 0;

    const addEdgeUnique = (source: string, target: string, type: RelationType, weight: number, evidence: string) => {
      if (source === target) return;
      const exists = nextEdges.some((e) => e.source === source && e.target === target && e.type === type);
      if (exists) return;
      nextEdges.push({
        id: `e_imp_${Date.now()}_${addedEdges}`,
        source,
        target,
        type,
        weight,
        evidence,
      });
      addedEdges++;
    };

    for (const item of items) {
      const workNode = item.node;
      let existingWork = nextNodes.find(
        (n) => n.id === workNode.id || (n.type === workNode.type && n.name.toLowerCase() === workNode.name.toLowerCase())
      );
      if (!existingWork) {
        nextNodes.push(workNode);
        existingWork = workNode;
        addedNodes++;
      }

      const creatorRaw = (item.creator || '').trim();
      if (creatorRaw && creatorRaw !== '未知创作者') {
        const creators = creatorRaw
          .split(/[/、,，;；]+/)
          .map((c) => c.trim())
          .filter((c) => c && c !== '未知创作者')
          .slice(0, 2);

        const rel: RelationType =
          existingWork.type === 'Book'
            ? 'WRITTEN_BY'
            : existingWork.type === 'Music'
              ? 'COMPOSED_BY'
              : 'DIRECTED_BY';
        const role =
          existingWork.type === 'Book'
            ? '作家'
            : existingWork.type === 'Music'
              ? '作曲家'
              : '导演';

        for (const cName of creators) {
          let pNode = nextNodes.find(
            (n) =>
              n.type === 'Person' &&
              (n.name.toLowerCase() === cName.toLowerCase() ||
                (n.enName && n.enName.toLowerCase() === cName.toLowerCase()) ||
                (n.aliases || []).some((a) => a.toLowerCase() === cName.toLowerCase()))
          );
          if (!pNode) {
            pNode = {
              id: `p_imp_${Date.now()}_${addedNodes}`,
              name: cName,
              type: 'Person',
              role,
              popularity: 74,
              source: existingWork.source || '人工维护',
            };
            nextNodes.push(pNode);
            addedNodes++;
          }
          addEdgeUnique(existingWork.id, pNode.id, rel, 0.9, '预处理导入自动关联创作者');
        }
      }

      const genreRaw = (item.genre || '').trim();
      if (genreRaw && genreRaw !== '综合') {
        const parts = genreRaw.split(/[/、,，\s]+/).map((g) => g.trim()).filter(Boolean);
        for (const gName of parts) {
          const gNode = nextNodes.find(
            (n) => n.type === 'Genre' && (n.name === gName || gName.includes(n.name) || n.name.includes(gName))
          );
          if (gNode) {
            addEdgeUnique(existingWork.id, gNode.id, 'HAS_GENRE', 0.72, '预处理导入自动映射类型');
          }
        }
      }

      if (existingWork.type === 'Movie' && existingWork.year) {
        const eraId =
          existingWork.year < 1990
            ? 'era_classic'
            : existingWork.year < 2000
              ? 'era_90s'
              : existingWork.year < 2010
                ? 'era_00s'
                : 'era_10s';
        if (nextNodes.some((n) => n.id === eraId)) {
          addEdgeUnique(existingWork.id, eraId, 'PRODUCED_IN', 0.45, '预处理导入自动关联年代');
        }
      }
    }

    setGraphData({ nodes: nextNodes, edges: nextEdges });
    return { addedNodes, addedEdges };
  };

  const handleAddNode = (node: EntityNode) => {
    setGraphData((prev) => ({
      ...prev,
      nodes: [...prev.nodes, node],
    }));
  };

  const handleDeleteNode = (nodeId: string) => {
    setGraphData((prev) => ({
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    }));
  };

  const handleAddEdge = (edge: RelationEdge) => {
    setGraphData((prev) => {
      const exists = prev.edges.some(
        (e) => e.source === edge.source && e.target === edge.target && e.type === edge.type
      );
      if (exists) return prev;
      return { ...prev, edges: [...prev.edges, edge] };
    });
  };

  const handleDeleteEdge = (edgeId: string) => {
    setGraphData((prev) => ({
      ...prev,
      edges: prev.edges.filter((e) => e.id !== edgeId),
    }));
  };

  const handleResolveAlignment = (id: string, action: 'merged' | 'rejected') => {
    const target = alignments.find((a) => a.id === id);
    if (!target) return;
    setAlignments((prev) => prev.map((a) => (a.id === id ? { ...a, status: action } : a)));
    if (action === 'merged') {
      setGraphData((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          if (n.id !== target.targetNodeId) return n;
          const nextAliases = new Set(n.aliases || []);
          nextAliases.add(target.rightName);
          return { ...n, aliases: Array.from(nextAliases), source: 'Wikidata对齐' };
        }),
      }));
      notify(`已完成实体对齐合并：${target.leftName} ↔ ${target.rightName}`);
    } else {
      notify(`已将 ${target.leftName} 与 ${target.rightName} 标记为独立实体`);
    }
  };

  const handleAddExtractedTriple = (triple: ExtractedTriple) => {
    setGraphData((prev) => {
      const nextNodes = [...prev.nodes];
      let head = nextNodes.find((n) => n.name === triple.headName);
      if (!head) {
        head = {
          id: `ext_h_${Date.now()}`,
          name: triple.headName,
          type: triple.headType,
          source: '三元组抽取',
        };
        nextNodes.push(head);
      }
      let tail = nextNodes.find((n) => n.name === triple.tailName);
      if (!tail) {
        tail = {
          id: `ext_t_${Date.now() + 1}`,
          name: triple.tailName,
          type: triple.tailType,
          source: '三元组抽取',
        };
        nextNodes.push(tail);
      }
      const exists = prev.edges.some(
        (e) => e.source === head!.id && e.target === tail!.id && e.type === triple.relation
      );
      const nextEdges = exists
        ? prev.edges
        : [
            ...prev.edges,
            {
              id: `e_ext_${Date.now()}`,
              source: head.id,
              target: tail.id,
              type: triple.relation,
              weight: triple.confidence,
              evidence: triple.snippet,
            },
          ];
      return { nodes: nextNodes, edges: nextEdges };
    });
    notify(`已写入三元组：${triple.headName} → ${triple.tailName}`);
  };

  const handleQuickAddEntity = (
    name: string,
    type: 'Movie' | 'Book' | 'Music',
    genres: string[],
    themes: string[]
  ): EntityNode => {
    const prefix = type === 'Movie' ? 'm' : type === 'Book' ? 'b' : 's';
    const newNode: EntityNode = {
      id: `${prefix}_u_${Date.now()}`,
      name: name.trim(),
      type,
      year: 2024,
      rating: 8.2,
      popularity: 72,
      source: '人工维护',
      description: '由用户在跨域推荐中快捷补充，并关联所选类型与主题标签。',
      coverVariant: type === 'Movie' ? 'drama' : undefined,
    };

    setGraphData((prev) => {
      const newEdges: RelationEdge[] = [];
      let seq = 0;
      for (const gName of genres) {
        const gNode = prev.nodes.find((n) => n.type === 'Genre' && n.name === gName);
        if (gNode) {
          newEdges.push({
            id: `e_u_${Date.now()}_${seq++}`,
            source: newNode.id,
            target: gNode.id,
            type: 'HAS_GENRE',
            weight: 0.72,
            evidence: '用户输入兜底关联',
          });
        }
      }
      for (const tName of themes) {
        const tNode = prev.nodes.find((n) => n.type === 'Theme' && n.name === tName);
        if (tNode) {
          newEdges.push({
            id: `e_u_${Date.now()}_${seq++}`,
            source: newNode.id,
            target: tNode.id,
            type: 'SHARES_THEME',
            weight: 0.84,
            evidence: '用户输入兜底关联',
          });
        }
      }
      return {
        nodes: [...prev.nodes, newNode],
        edges: [...prev.edges, ...newEdges],
      };
    });

    notify(`已临时收录「${name.trim()}」并关联 ${genres.length + themes.length} 个语义标签`);
    return newNode;
  };

  const handleMergeEnriched = (
    payloads: EnrichedPayload[],
    meta: { sourceModule: EnrichSourceModule; query: string } = {
      sourceModule: '数据维护',
      query: payloads.map((p) => p.primary.name).join(' + '),
    }
  ): MergeEnrichedResult => {
    const result = mergeEnrichedIntoGraph(graphData, payloads);
    setGraphData(result.nextGraph);

    if (result.addedNodeDetails.length > 0 || result.addedEdgeDetails.length > 0) {
      const logEntry: IncrementalBuildLog = {
        id: `log_${Date.now()}`,
        timestamp: new Date().toISOString(),
        sourceModule: meta.sourceModule,
        provider: result.provider,
        sources: result.sources,
        query: meta.query.trim() || payloads.map((p) => p.primary.name).join(' + '),
        addedNodes: result.addedNodeDetails,
        addedEdges: result.addedEdgeDetails,
      };
      setIncrementalLogs((prev) => [logEntry, ...prev].slice(0, 50));
    }

    if (result.potentialAlignments.length > 0) {
      setAlignments((prev) => {
        const existingKeys = new Set(prev.map((a) => `${a.targetNodeId}::${a.rightName}`));
        const unique = result.potentialAlignments.filter(
          (a) => !existingKeys.has(`${a.targetNodeId}::${a.rightName}`)
        );
        return unique.length > 0 ? [...unique, ...prev] : prev;
      });
    }

    return result;
  };

  const handleClearLogs = () => {
    setIncrementalLogs([]);
  };

  const handleResetDemo = () => {
    const fresh = cloneGraph(INITIAL_GRAPH_DATA);
    setGraphData(fresh);
    setAlignments(INITIAL_ALIGNMENT_CANDIDATES);
    setIncrementalLogs([]);
    try {
      localStorage.removeItem(ALIGNMENTS_STORAGE_KEY);
      localStorage.removeItem(BUILD_LOGS_STORAGE_KEY);
    } catch {
      // ignore
    }
    notify('已重置为初始跨域知识图谱演示数据');
  };

  const handleNavClick = (mod: NavModule) => {
    setActiveModule(mod);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectPaletteEntity = (node: EntityNode) => {
    setFocusedEntityId(node.id);
    setActiveModule('graph');
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    notify(`已定位至实体「${node.name}」`);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F5F5F7] text-[#1D1D1F]">
        {/* Apple-style Slim Sticky Frosted-Glass Top Navigation */}
        <header
          className={`sticky top-0 z-40 h-[52px] apple-glass-nav transition-colors duration-300 border-b ${
            scrolled
              ? 'border-black/[0.09] shadow-[0_1px_0_rgba(255,255,255,0.6)_inset]'
              : 'border-black/[0.05]'
          }`}
        >
          <div className="max-w-[1280px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
            {/* Zone 1: Brand Wordmark */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 -ml-1.5 text-[#1D1D1F]/75 hover:text-[#1D1D1F] rounded-full transition-colors"
                aria-label="打开导航菜单"
              >
                <Menu className="w-[18px] h-[18px]" />
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('overview')}
                className="flex items-baseline gap-2 group whitespace-nowrap shrink-0"
              >
                <span
                  className="text-[17px] font-bold tracking-[-0.02em] text-[#1D1D1F] group-hover:opacity-75 transition-opacity"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  影谱
                </span>
                <span className="hidden xl:inline text-[11px] font-normal text-[#6E6E73] tracking-wide">
                  跨域推荐
                </span>
              </button>
            </div>

            {/* Zone 2: Centered 6 Single-Line Navigation Links */}
            <nav
              aria-label="主导航"
              className="hidden lg:flex items-center gap-1 xl:gap-2"
            >
              {NAV_ITEMS.map((item) => {
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`relative px-3.5 py-1.5 text-[12.5px] transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-[#1D1D1F] font-semibold'
                        : 'text-[#1D1D1F]/68 hover:text-[#1D1D1F] font-normal'
                    }`}
                  >
                    {item.label}
                    {active && (
                      <motion.span
                        layoutId="global-nav-underline"
                        transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                        className="absolute left-3.5 right-3.5 -bottom-[9px] h-[1.5px] bg-[#1D1D1F] rounded-full"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Search Trigger & Single Capsule Primary CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="快速检索"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] text-[#515154] hover:text-[#1D1D1F] rounded-full bg-black/[0.045] hover:bg-black/[0.08] transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">检索</span>
                <kbd className="hidden md:inline font-mono text-[10px] text-[#6E6E73] pl-1 border-l border-black/10">
                  ⌘K
                </kbd>
              </button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() =>
                  handleNavClick(activeModule === 'recommend' ? 'evaluate' : 'recommend')
                }
                className="px-3.5 py-1.5 text-[12px] font-medium bg-[#0071E3] text-white rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
              >
                {activeModule === 'recommend' ? '评测分析' : '开始推荐'}
              </motion.button>
            </div>
          </div>
        </header>

        {/* Mobile Full-Height Glass Sheet Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              className="fixed inset-0 z-50 lg:hidden bg-black/25 backdrop-blur-sm flex"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setMobileMenuOpen(false)}
            >
              <motion.aside
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
                className="w-[276px] max-w-[82vw] bg-[#FBFBFD]/95 backdrop-blur-2xl h-full border-r border-black/[0.08] flex flex-col"
                style={{ boxShadow: 'var(--shadow-apple-float)' }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="h-[52px] px-5 flex items-center justify-between border-b border-black/[0.06]">
                  <span
                    className="text-[16px] font-bold text-[#1D1D1F] whitespace-nowrap"
                    style={{ fontFamily: 'var(--font-serif)' }}
                  >
                    影谱 · 跨域推荐
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-1.5 -mr-1.5 text-[#515154] hover:text-[#1D1D1F] rounded-full"
                    aria-label="关闭菜单"
                  >
                    <X className="w-[18px] h-[18px]" />
                  </button>
                </div>

                <nav className="flex-1 py-4 px-3 space-y-0.5 overflow-y-auto">
                  {NAV_ITEMS.map((item) => {
                    const active = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        className={`w-full text-left px-4 py-3 rounded-2xl transition-colors ${
                          active
                            ? 'bg-white text-[#1D1D1F] font-semibold shadow-[0_1px_4px_rgba(0,0,0,0.06)]'
                            : 'text-[#515154] hover:bg-black/[0.04] hover:text-[#1D1D1F]'
                        }`}
                      >
                        <div className="text-[15px]">{item.label}</div>
                        <div className="text-[11.5px] font-normal text-[#6E6E73] mt-0.5">
                          {item.fullLabel}
                        </div>
                      </button>
                    );
                  })}
                </nav>

                <div className="p-4 border-t border-black/[0.06] space-y-3 text-[12px] text-[#6E6E73]">
                  <div className="flex justify-between tabular-nums px-1">
                    <span>实体 {stats.totalNodes}</span>
                    <span>关系 {stats.totalEdges}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleResetDemo();
                      setMobileMenuOpen(false);
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-full bg-black/[0.05] text-[#1D1D1F] hover:bg-black/[0.09] transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    重置初始图谱
                  </button>
                </div>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Content Canvas */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-11">
          <AnimatePresence mode="wait">
            <PageStage pageKey={activeModule}>
              {activeModule === 'overview' && (
                <OverviewView graphData={graphData} stats={stats} onNavigate={handleNavClick} />
              )}
              {activeModule === 'data' && (
                <DataPrepView
                  existingNodeNames={existingNodeNames}
                  onImportToGraph={handleImportNodes}
                  onNotify={notify}
                />
              )}
              {activeModule === 'kg_build' && (
                <KgBuildView
                  graphData={graphData}
                  stats={stats}
                  alignmentCandidates={alignments}
                  incrementalLogs={incrementalLogs}
                  onResolveAlignment={handleResolveAlignment}
                  onAddExtractedTriple={handleAddExtractedTriple}
                  onClearLogs={handleClearLogs}
                  onNotify={notify}
                />
              )}
              {activeModule === 'graph' && (
                <GraphManageView
                  graphData={graphData}
                  focusedEntityId={focusedEntityId}
                  onAddNode={handleAddNode}
                  onDeleteNode={handleDeleteNode}
                  onAddEdge={handleAddEdge}
                  onDeleteEdge={handleDeleteEdge}
                  onMergeEnriched={handleMergeEnriched}
                  onNotify={notify}
                />
              )}
              {activeModule === 'recommend' && (
                <RecommendView
                  graphData={graphData}
                  onQuickAddEntity={handleQuickAddEntity}
                  onMergeEnriched={handleMergeEnriched}
                  onNotify={notify}
                />
              )}
              {activeModule === 'evaluate' && (
                <EvaluateView graphData={graphData} onNotify={notify} />
              )}
            </PageStage>
          </AnimatePresence>
        </main>

        {/* Quiet Apple-Style Global Footer */}
        <footer className="mt-8 border-t border-black/[0.06] bg-[#F5F5F7]">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span
                  className="text-[14px] font-bold text-[#1D1D1F]"
                  style={{ fontFamily: 'var(--font-serif)' }}
                >
                  影谱
                </span>
                <span className="tabular-nums">
                  当前知识图谱：{stats.totalNodes} 个实体节点 · {stats.totalEdges} 条语义关系 ·{' '}
                  {stats.crossDomainEdges} 条跨域桥接边
                </span>
              </div>
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 self-start sm:self-auto px-3.5 py-1.5 rounded-full bg-white text-[#1D1D1F] border border-black/[0.08] hover:border-black/20 hover:bg-[#FBFBFD] transition-colors whitespace-nowrap shrink-0 text-[12px]"
              >
                <RotateCcw className="w-3 h-3" />
                重置初始图谱
              </button>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-[11.5px] text-[#86868B]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`hover:text-[#1D1D1F] transition-colors whitespace-nowrap ${
                      activeModule === item.id ? 'text-[#1D1D1F] font-medium' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="whitespace-nowrap">
                基于知识图谱的跨域电影推荐系统 · 本地浏览器持久化原型
              </div>
            </div>
          </div>
        </footer>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          nodes={graphData.nodes}
          onNavigate={handleNavClick}
          onSelectEntity={handleSelectPaletteEntity}
          onResetDemo={handleResetDemo}
        />

        <FloatingToast message={toast} onDismiss={() => setToast(null)} />
      </div>
    </MotionConfig>
  );
}
