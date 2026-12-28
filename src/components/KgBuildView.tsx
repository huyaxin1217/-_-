import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import {
  AlignmentCandidate,
  ExtractedTriple,
  GraphStats,
  IncrementalBuildLog,
  KnowledgeGraphData,
} from '../types/kg';
import {
  ALL_RELATION_TYPES,
  ENTITY_META,
  PRIMARY_ENTITY_ORDER,
  RELATION_META,
} from '../lib/constants';
import { computeAlignmentSimilarity, extractTriplesFromText } from '../lib/preprocessor';

interface KgBuildViewProps {
  graphData: KnowledgeGraphData;
  stats: GraphStats;
  alignmentCandidates: AlignmentCandidate[];
  incrementalLogs: IncrementalBuildLog[];
  onResolveAlignment: (id: string, action: 'merged' | 'rejected') => void;
  onAddExtractedTriple: (triple: ExtractedTriple) => void;
  onClearLogs: () => void;
  onNotify: (msg: string) => void;
}

const SAMPLE_TEXTS = [
  {
    label: '《降临》跨媒介简介',
    text: '科幻电影《降临》由丹尼斯·维伦纽瓦执导，改编自特德·姜的短篇小说《你一生的故事》，配乐采用马克斯·里希特的《On the Nature of Daylight》，探讨时间与记忆及文明与宇宙，整体氛围沉郁哲思。',
  },
  {
    label: '《星际穿越》与配乐',
    text: '《星际穿越》由克里斯托弗·诺兰执导，汉斯·季默作曲，原声配乐《Cornfield Chase》令人震撼。影片灵感呼应《时间简史》与《三体》，聚焦文明与宇宙、时间与记忆，风格宏大史诗。',
  },
  {
    label: '《千与千寻》与原声',
    text: '动画电影《千与千寻》由宫崎骏执导，久石让作曲，采用原声配乐《那个夏天 (One Summer’s Day)》，展现成长与纯真及东方美学，营造温暖治愈的情感氛围。',
  },
];

export const KgBuildView: React.FC<KgBuildViewProps> = ({
  graphData,
  stats,
  alignmentCandidates,
  incrementalLogs,
  onResolveAlignment,
  onAddExtractedTriple,
  onClearLogs,
  onNotify,
}) => {
  const [tab, setTab] = useState<'ontology' | 'alignment' | 'extractor' | 'logs'>('ontology');
  const [inputText, setInputText] = useState(SAMPLE_TEXTS[0].text);
  const [extracted, setExtracted] = useState<ExtractedTriple[]>(() =>
    extractTriplesFromText(SAMPLE_TEXTS[0].text, graphData.nodes)
  );

  const enrichedAlignments = useMemo(
    () =>
      alignmentCandidates.map((c) => ({
        ...c,
        sim: computeAlignmentSimilarity(c.leftName, c.rightName, true),
      })),
    [alignmentCandidates]
  );

  const mergedCount = alignmentCandidates.filter((c) => c.status === 'merged').length;
  const pendingCount = alignmentCandidates.filter((c) => c.status === 'pending').length;

  const handleExtract = () => {
    const res = extractTriplesFromText(inputText, graphData.nodes);
    setExtracted(res);
    onNotify(res.length > 0 ? `成功从文本抽取 ${res.length} 条语义三元组` : '未识别到已知实体关系，请尝试加载示例文本');
  };

  const handleAddTriple = (triple: ExtractedTriple) => {
    onAddExtractedTriple(triple);
    setExtracted((prev) =>
      prev.map((item) => (item.id === triple.id ? { ...item, added: true } : item))
    );
  };

  return (
    <div className="space-y-8">
      {/* Apple Editorial Page Header */}
      <div className="flex flex-col items-start md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[#6E6E73]">02 · 知识图谱构建</div>
          <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-[#1D1D1F]">
            语义本体与对齐工作台
          </h1>
          <p className="text-[14.5px] text-[#6E6E73] max-w-2xl">
            定义电影、图书、音乐三域本体模式，执行跨语种实体对齐消歧与基于规则的三元组抽取。
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-0.5 p-1 bg-[#E8E8ED] rounded-full self-start">
          {[
            { id: 'ontology' as const, label: '本体模式设计' },
            { id: 'alignment' as const, label: `实体对齐 (${pendingCount})` },
            { id: 'extractor' as const, label: '三元组抽取' },
            { id: 'logs' as const, label: `入库日志 (${incrementalLogs.length})` },
          ].map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative px-3.5 py-1.5 text-[12.5px] font-medium rounded-full whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'text-[#1D1D1F]' : 'text-[#515154] hover:text-[#1D1D1F]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="kg-build-tab-pill"
                    transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    className="absolute inset-0 bg-white rounded-full"
                    style={{ boxShadow: 'var(--shadow-apple-pill)' }}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Ontology Schema */}
      {tab === 'ontology' && (
        <div className="space-y-6">
          <div className="apple-surface rounded-[24px] overflow-hidden">
            <div className="px-6 py-5 border-b border-black/[0.06] flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                实体类别定义 (8 类)
              </h2>
              <span className="text-[12.5px] text-[#6E6E73] tabular-nums">
                当前共 {stats.totalNodes} 个实例节点
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13.5px] border-collapse">
                <thead>
                  <tr className="bg-[#FBFBFD] border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
                    <th className="py-3 px-6 font-medium">实体类型</th>
                    <th className="py-3 px-4 font-medium">英文标签</th>
                    <th className="py-3 px-4 font-medium text-right">节点数</th>
                    <th className="py-3 px-6 font-medium">语义职责说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {PRIMARY_ENTITY_ORDER.map((t) => {
                    const meta = ENTITY_META[t];
                    return (
                      <tr key={t} className="hover:bg-[#F5F5F7]/70 transition-colors">
                        <td className="py-3.5 px-6 font-medium text-[#1D1D1F] whitespace-nowrap">
                          <span className="inline-flex items-center gap-2.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[12px] text-[#6E6E73]">{meta.enLabel}</td>
                        <td className="py-3.5 px-4 font-mono text-[13px] text-right tabular-nums text-[#1D1D1F]">
                          {stats.byType[t] || 0}
                        </td>
                        <td className="py-3.5 px-6 text-[#515154]">{meta.description}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="apple-surface rounded-[24px] overflow-hidden">
            <div className="px-6 py-5 border-b border-black/[0.06] flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                语义关系模式定义 (11 类)
              </h2>
              <span className="text-[12.5px] text-[#6E6E73] tabular-nums">
                当前共 {stats.totalEdges} 条有向加权边 · 跨域桥接 {stats.crossDomainEdges} 条
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13.5px] border-collapse">
                <thead>
                  <tr className="bg-[#FBFBFD] border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
                    <th className="py-3 px-6 font-medium">关系名称</th>
                    <th className="py-3 px-4 font-medium">谓词标识</th>
                    <th className="py-3 px-4 font-medium">作用域</th>
                    <th className="py-3 px-4 font-medium text-right">默认权重</th>
                    <th className="py-3 px-4 font-medium text-right">边数量</th>
                    <th className="py-3 px-6 font-medium">语义说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {ALL_RELATION_TYPES.map((r) => {
                    const meta = RELATION_META[r];
                    return (
                      <tr key={r} className="hover:bg-[#F5F5F7]/70 transition-colors">
                        <td className="py-3.5 px-6 font-medium text-[#1D1D1F] whitespace-nowrap">
                          {meta.label}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[12px] text-[#0066CC]">{meta.enLabel}</td>
                        <td className="py-3.5 px-4 text-[12.5px] whitespace-nowrap text-[#6E6E73]">
                          {meta.isCrossDomain ? '跨领域桥接' : '域内结构'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[12.5px] text-right tabular-nums text-[#515154]">
                          {meta.defaultWeight.toFixed(2)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[13px] text-right tabular-nums text-[#1D1D1F]">
                          {stats.byRelation[r] || 0}
                        </td>
                        <td className="py-3.5 px-6 text-[#515154]">{meta.description}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Entity Alignment Workbench */}
      {tab === 'alignment' && (
        <div className="space-y-5">
          <div className="apple-surface rounded-[22px] px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-[13.5px]">
            <div className="text-[#515154]">
              综合字符二元组 <span className="font-mono text-[#1D1D1F]">Jaccard</span> 相似度与跨源属性共现得分：
              <span className="font-mono text-[#1D1D1F] ml-1.5">Sim = 0.35·Lex + 0.65·Sem</span>
            </div>
            <div className="text-[12.5px] text-[#6E6E73] tabular-nums">
              已确认合并 {mergedCount} 组 · 待审核 {pendingCount} 组
            </div>
          </div>

          <div className="apple-surface rounded-[24px] overflow-hidden divide-y divide-black/[0.05]">
            {enrichedAlignments.map((item) => (
              <div
                key={item.id}
                className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 hover:bg-[#F5F5F7]/55 transition-colors"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 flex-1">
                  <div>
                    <div className="text-[11.5px] text-[#6E6E73]">
                      {ENTITY_META[item.entityType].label} · {item.leftSource}
                    </div>
                    <div className="text-[16px] font-semibold text-[#1D1D1F] mt-0.5">{item.leftName}</div>
                    <div className="text-[12.5px] text-[#6E6E73] mt-0.5">{item.leftMeta}</div>
                  </div>
                  <div>
                    <div className="text-[11.5px] text-[#6E6E73]">
                      待对齐候选 · {item.rightSource}
                    </div>
                    <div className="text-[16px] font-semibold text-[#1D1D1F] mt-0.5">{item.rightName}</div>
                    <div className="text-[12.5px] text-[#6E6E73] mt-0.5">{item.rightMeta}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between lg:justify-end gap-6 pt-3 lg:pt-0 border-t lg:border-t-0 border-black/[0.06]">
                  <div className="text-right tabular-nums">
                    <div className="text-[22px] font-bold tracking-[-0.02em] text-[#0071E3] font-mono leading-none">
                      {(item.sim.combined * 100).toFixed(0)}%
                    </div>
                    <div className="text-[11.5px] text-[#6E6E73] mt-1">
                      字面 {item.sim.lexicalScore} · 语义 {item.sim.semanticScore}
                    </div>
                  </div>

                  {item.status === 'pending' ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onResolveAlignment(item.id, 'merged')}
                        className="inline-flex items-center gap-1 px-4 py-1.5 text-[12.5px] font-medium bg-[#0071E3] text-white rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        确认合并
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveAlignment(item.id, 'rejected')}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 text-[12.5px] font-medium bg-[#F5F5F7] text-[#1D1D1F] rounded-full hover:bg-[#E8E8ED] transition-colors whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        保持独立
                      </button>
                    </div>
                  ) : (
                    <span
                      className={`text-[12.5px] font-medium whitespace-nowrap ${
                        item.status === 'merged' ? 'text-[#1E6B52]' : 'text-[#6E6E73]'
                      }`}
                    >
                      {item.status === 'merged' ? '已对齐合并（别名已入库）' : '已标记为独立实体'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 3: Interactive Knowledge Triple Extractor */}
      {tab === 'extractor' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 apple-surface rounded-[24px] p-6 space-y-4">
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                非结构化文本三元组抽取
              </h2>
              <p className="text-[12.5px] text-[#6E6E73] mt-1">
                基于领域实体词典与跨媒介句法模板，自动识别电影、图书、音乐及人物间的语义关系。
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_TEXTS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    setInputText(s.text);
                    setExtracted(extractTriplesFromText(s.text, graphData.nodes));
                  }}
                  className="px-3 py-1 text-[12px] bg-[#F5F5F7] hover:bg-[#E8E8ED] rounded-full text-[#515154] hover:text-[#1D1D1F] transition-colors whitespace-nowrap"
                >
                  {s.label}
                </button>
              ))}
            </div>

            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              rows={6}
              placeholder="输入包含电影、图书、音乐或创作者的描述文本…"
              className="w-full p-4 text-[13.5px] leading-relaxed rounded-[16px] bg-[#F5F5F7] border border-black/[0.06] text-[#1D1D1F] placeholder:text-[#86868B]"
            />

            <button
              type="button"
              onClick={handleExtract}
              className="w-full py-2.5 px-5 bg-[#0071E3] text-white text-[13.5px] font-medium rounded-full hover:bg-[#0077ED] transition-colors"
            >
              执行实体识别与关系抽取
            </button>
          </div>

          <div className="lg:col-span-7 apple-surface rounded-[24px] overflow-hidden">
            <div className="px-6 py-5 border-b border-black/[0.06] flex items-center justify-between">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                候选三元组结果
              </h2>
              <span className="text-[12.5px] text-[#6E6E73] tabular-nums">
                共抽取 {extracted.length} 条
              </span>
            </div>

            {extracted.length === 0 ? (
              <div className="p-12 text-center text-[14px] text-[#6E6E73]">
                暂未从当前文本中抽取到有效关系，请选择左侧示例或输入含已知实体名称的语句。
              </div>
            ) : (
              <div className="divide-y divide-black/[0.05]">
                {extracted.map((t) => (
                  <div
                    key={t.id}
                    className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-[#F5F5F7]/60 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-[#1D1D1F] flex flex-wrap items-center gap-1.5">
                        <span style={{ color: ENTITY_META[t.headType].color }}>{t.headName}</span>
                        <span className="font-mono text-[11.5px] text-[#6E6E73]">
                          —[{RELATION_META[t.relation].label}]→
                        </span>
                        <span style={{ color: ENTITY_META[t.tailType].color }}>{t.tailName}</span>
                      </div>
                      <div className="text-[12px] text-[#6E6E73] mt-1 tabular-nums">
                        置信度 {(t.confidence * 100).toFixed(0)}% · {t.snippet}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={t.added}
                      onClick={() => handleAddTriple(t)}
                      className={`inline-flex items-center gap-1 px-3.5 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap shrink-0 transition-colors ${
                        t.added
                          ? 'bg-[#EBF4F0] text-[#1E6B52] cursor-default'
                          : 'bg-[#0071E3] text-white hover:bg-[#0077ED]'
                      }`}
                    >
                      {t.added ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      {t.added ? '已写入' : '写入图谱'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Incremental Web Enrichment Ingestion Logs */}
      {tab === 'logs' && (
        <div className="space-y-5">
          <div className="apple-surface rounded-[22px] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13.5px] text-[#515154]">
              记录来自「跨域推荐」「路径查找」「数据维护」的联网增量入库批次，近似同名实体将自动送入「实体对齐」待审队列。
            </div>
            <button
              type="button"
              disabled={incrementalLogs.length === 0}
              onClick={() => {
                onClearLogs();
                onNotify('已清空增量入库日志');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium rounded-full bg-[#F5F5F7] text-[#515154] hover:bg-[#E8E8ED] hover:text-[#1D1D1F] disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空日志
            </button>
          </div>

          <div className="apple-surface rounded-[24px] overflow-hidden">
            <div className="px-6 py-5 border-b border-black/[0.06] flex items-center justify-between">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                联网增量入库记录
              </h2>
              <span className="text-[12.5px] text-[#6E6E73] tabular-nums">
                共 {incrementalLogs.length} 批次
              </span>
            </div>

            {incrementalLogs.length === 0 ? (
              <div className="p-12 text-center text-[14px] text-[#6E6E73]">
                暂无联网增量入库记录。在「路径查找」「跨域推荐」或「数据维护」中触发联网检索后，新增实体与关系三元组将自动汇总至此。
              </div>
            ) : (
              <div className="divide-y divide-black/[0.05]">
                {incrementalLogs.map((log) => (
                  <div key={log.id} className="p-6 space-y-2.5 hover:bg-[#F5F5F7]/55 transition-colors">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-medium text-[#0066CC]">{log.sourceModule}</span>
                        {log.provider && (
                          <>
                            <span className="text-[#D2D2D7]">·</span>
                            <span className="text-[#1E6B52] font-medium">{log.provider}</span>
                          </>
                        )}
                        <span className="text-[#D2D2D7]">·</span>
                        <span className="font-medium text-[#1D1D1F] truncate">
                          检索词：{log.query}
                        </span>
                      </div>
                      <span className="font-mono text-[#6E6E73] tabular-nums shrink-0 text-[12px]">
                        {new Date(log.timestamp).toLocaleString('zh-CN', { hour12: false })}
                      </span>
                    </div>

                    {log.sources && log.sources.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#6E6E73]">
                        <span>来源：</span>
                        {log.sources.map((s) => (
                          <a
                            key={s.url}
                            href={s.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#0066CC] hover:underline truncate max-w-[260px]"
                          >
                            {s.title || s.url}
                          </a>
                        ))}
                      </div>
                    )}

                    <div className="text-[12.5px] text-[#515154] space-y-1.5">
                      <div>
                        <span className="text-[#6E6E73] mr-1.5 tabular-nums">
                          新增实体 ({log.addedNodes.length})：
                        </span>
                        {log.addedNodes.length > 0 ? (
                          log.addedNodes.map((n, idx) => (
                            <span key={n.id}>
                              {idx > 0 && <span className="text-[#D2D2D7] mx-1.5">·</span>}
                              <span className="font-medium text-[#1D1D1F]">{n.name}</span>
                              <span
                                className="text-[11.5px] ml-1"
                                style={{ color: ENTITY_META[n.type].color }}
                              >
                                {ENTITY_META[n.type].label}
                              </span>
                            </span>
                          ))
                        ) : (
                          <span className="text-[#86868B]">均已存在于图谱中（无新增节点）</span>
                        )}
                      </div>

                      <div>
                        <span className="text-[#6E6E73] mr-1.5 tabular-nums">
                          新增三元组 ({log.addedEdges.length})：
                        </span>
                        {log.addedEdges.length > 0 ? (
                          <div className="mt-1.5 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                            {log.addedEdges.slice(0, 12).map((edge, idx) => (
                              <div key={idx} className="truncate text-[#515154]">
                                <span className="text-[#1D1D1F]">{edge.sourceName}</span>
                                <span className="font-mono text-[#6E6E73] mx-1">
                                  —[{RELATION_META[edge.relation].label}]→
                                </span>
                                <span className="text-[#1D1D1F]">{edge.targetName}</span>
                              </div>
                            ))}
                            {log.addedEdges.length > 12 && (
                              <div className="text-[#6E6E73] tabular-nums">
                                其余 {log.addedEdges.length - 12} 条关系已同步写入图谱…
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#86868B]">无新增关系边</span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
