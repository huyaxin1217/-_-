import React, { useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, ExternalLink, Focus, X } from 'lucide-react';
import { EntityNode, KnowledgeGraphData, RelationEdge } from '../types/kg';
import { ENTITY_META, RELATION_META } from '../lib/constants';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface GraphNodePopoverProps {
  node: EntityNode | null;
  data: KnowledgeGraphData;
  compact?: boolean;
  localFocusActive?: boolean;
  onToggleLocalFocus?: () => void;
  onClose: () => void;
  onFocusNode: (node: EntityNode) => void;
}

interface ExternalLinkItem {
  label: string;
  hint: string;
  url: string;
}

function extractWikidataQid(node: EntityNode): string | null {
  const match = node.id.match(/(?:^|_)(Q\d+)$/);
  return match ? match[1] : null;
}

function extractMusicBrainzId(node: EntityNode): string | null {
  const match = node.id.match(/(?:^|_)mb_([0-9a-f-]{8,36})$/i);
  return match ? match[1] : null;
}

function formatDuration(node: EntityNode): string | null {
  if (!node.duration || node.duration <= 0) return null;
  if (node.type === 'Movie') return `${node.duration} 分钟`;
  if (node.type === 'Book') return `${node.duration} 页`;
  if (node.type === 'Music') {
    const mins = Math.floor(node.duration / 60);
    const secs = Math.floor(node.duration % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return String(node.duration);
}

function buildExternalLinks(node: EntityNode): ExternalLinkItem[] {
  const qid = extractWikidataQid(node);
  const mbid = extractMusicBrainzId(node);
  const query = encodeURIComponent(node.name);
  const enOrZh = encodeURIComponent(node.enName || node.name);

  const wikidataLink: ExternalLinkItem = qid
    ? {
        label: `Wikidata · ${qid}`,
        hint: '直达结构化词条',
        url: `https://www.wikidata.org/wiki/${qid}`,
      }
    : {
        label: 'Wikidata',
        hint: '公开知识库检索',
        url: `https://www.wikidata.org/w/index.php?search=${enOrZh}`,
      };

  const wikipediaLink: ExternalLinkItem = {
    label: '维基百科',
    hint: '百科背景资料',
    url: `https://zh.wikipedia.org/wiki/Special:Search?search=${query}`,
  };

  if (node.type === 'Movie') {
    return [
      {
        label: '豆瓣电影',
        hint: '中文影评与条目',
        url: `https://search.douban.com/movie/subject_search?search_text=${query}`,
      },
      {
        label: 'TMDB',
        hint: '剧照与国际片库',
        url: `https://www.themoviedb.org/search?query=${enOrZh}`,
      },
      wikidataLink,
      wikipediaLink,
    ];
  }

  if (node.type === 'Book') {
    return [
      {
        label: '豆瓣读书',
        hint: '中文书评与版本',
        url: `https://search.douban.com/book/subject_search?search_text=${query}`,
      },
      {
        label: 'OpenLibrary',
        hint: '开放图书档案',
        url: `https://openlibrary.org/search?q=${enOrZh}`,
      },
      wikidataLink,
    ];
  }

  if (node.type === 'Music') {
    return [
      {
        label: '豆瓣音乐',
        hint: '专辑评分与曲目',
        url: `https://search.douban.com/music/subject_search?search_text=${query}`,
      },
      {
        label: mbid ? 'MusicBrainz 条目' : 'MusicBrainz',
        hint: mbid ? '直达录音档案' : '录音与作曲库',
        url: `https://musicbrainz.org/search?query=${enOrZh}&type=recording`,
      },
      wikidataLink,
    ];
  }

  return [wikidataLink, wikipediaLink];
}

export const GraphNodePopover: React.FC<GraphNodePopoverProps> = ({
  node,
  data,
  compact = false,
  localFocusActive = false,
  onToggleLocalFocus,
  onClose,
  onFocusNode,
}) => {
  useEffect(() => {
    if (!node) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [node, onClose]);

  const relations = useMemo(() => {
    if (!node) return [] as Array<{ edge: RelationEdge; other: EntityNode; outgoing: boolean }>;
    const nMap = new Map<string, EntityNode>();
    for (const item of data.nodes) nMap.set(item.id, item);

    const out: Array<{ edge: RelationEdge; other: EntityNode; outgoing: boolean }> = [];
    for (const edge of data.edges) {
      if (edge.source === node.id) {
        const other = nMap.get(edge.target);
        if (other) out.push({ edge, other, outgoing: true });
      } else if (edge.target === node.id) {
        const other = nMap.get(edge.source);
        if (other) out.push({ edge, other, outgoing: false });
      }
    }
    return out.sort((a, b) => (b.edge.weight || 0) - (a.edge.weight || 0));
  }, [node, data]);

  const externalLinks = useMemo(() => (node ? buildExternalLinks(node) : []), [node]);

  const detailMetrics = useMemo(() => {
    if (!node) return [] as Array<{ label: string; value: string }>;
    const rows: Array<{ label: string; value: string }> = [];
    if (node.year) rows.push({ label: '年份', value: String(node.year) });
    if (typeof node.rating === 'number') {
      rows.push({ label: '评分', value: `${node.rating.toFixed(1)} / 10` });
    }
    const dur = formatDuration(node);
    if (dur) {
      rows.push({
        label: node.type === 'Book' ? '篇幅' : node.type === 'Music' ? '曲长' : '时长',
        value: dur,
      });
    }
    if (typeof node.popularity === 'number') {
      rows.push({ label: '热度', value: `${Math.round(node.popularity)}` });
    }
    if (node.country) rows.push({ label: '地区', value: node.country });
    if (node.role) rows.push({ label: '身份', value: node.role });
    return rows;
  }, [node]);

  return (
    <AnimatePresence>
      {node && (
        <motion.aside
          key={node.id}
          role="region"
          aria-label={`${node.name} 实体详情`}
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.98 }}
          transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-30 flex flex-col overflow-hidden bg-white/84 backdrop-blur-2xl border border-white/90 ring-1 ring-black/[0.06] inset-x-2.5 bottom-2.5 max-h-[54%] rounded-[24px] ${
            compact
              ? 'sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-3 sm:w-[264px] sm:max-h-[calc(100%-64px)] sm:rounded-[22px]'
              : 'sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-13 sm:w-[298px] sm:max-h-[calc(100%-108px)] sm:rounded-[22px]'
          }`}
          style={{
            boxShadow:
              '0 24px 52px -18px rgba(0, 0, 0, 0.2), 0 4px 14px rgba(0, 0, 0, 0.05)',
          }}
        >
          {/* Mobile sheet grab handle */}
          <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0" aria-hidden="true">
            <span className="w-9 h-1 rounded-full bg-black/15" />
          </div>

          {/* Subtle domain-tinted hairline sheen on top edge (desktop) */}
          <div
            className="hidden sm:block h-[2px] w-full shrink-0 opacity-90"
            style={{
              background: `linear-gradient(90deg, ${ENTITY_META[node.type].color}, ${ENTITY_META[node.type].color}33 70%, transparent)`,
            }}
            aria-hidden="true"
          />

          <div className="overflow-y-auto px-4 py-3 sm:py-3.5 space-y-3 text-[12px] overscroll-contain">
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-[#6E6E73]">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: ENTITY_META[node.type].color }}
                  />
                  <span
                    className="font-medium"
                    style={{ color: ENTITY_META[node.type].color }}
                  >
                    {ENTITY_META[node.type].label}
                  </span>
                  {node.source && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{node.source}</span>
                    </>
                  )}
                </div>
                <h3 className="text-[15.5px] font-semibold text-[#1D1D1F] tracking-[-0.015em] leading-snug mt-0.5 break-words">
                  {node.name}
                </h3>
                {node.enName && node.enName !== node.name && (
                  <p className="text-[11px] text-[#6E6E73] truncate mt-0.5">{node.enName}</p>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="关闭实体卡片"
                className="p-1.5 -mr-1 -mt-0.5 rounded-full text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] transition-colors shrink-0"
              >
                <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>

            {/* Quick Local Focus Action */}
            {onToggleLocalFocus && (
              <button
                type="button"
                onClick={onToggleLocalFocus}
                className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-medium transition-all ${
                  localFocusActive
                    ? 'bg-[#0071E3] text-white hover:bg-[#0077ED]'
                    : 'bg-[#F5F5F7] text-[#1D1D1F] border border-black/[0.06] hover:bg-[#E8E8ED]'
                }`}
              >
                <Focus className="w-3.5 h-3.5" />
                {localFocusActive ? '正在聚焦周边关联（点击恢复全图）' : '仅看周边 1–2 跳关联'}
              </button>
            )}

            {/* Structured Attribute Grid */}
            {detailMetrics.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-2 gap-x-3 gap-y-2 py-2.5 border-y border-black/[0.07]">
                {detailMetrics.map((m) => (
                  <div key={m.label} className="min-w-0">
                    <div className="text-[10.5px] text-[#86868B]">{m.label}</div>
                    <div className="text-[12.5px] font-medium text-[#1D1D1F] tabular-nums truncate mt-0.5">
                      {m.value}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Description */}
            {node.description && (
              <p className="text-[12px] leading-relaxed text-[#515154]">{node.description}</p>
            )}

            {/* Aliases */}
            {node.aliases && node.aliases.length > 0 && (
              <div className="text-[11px] text-[#6E6E73] leading-snug">
                <span className="text-[#86868B]">别名：</span>
                {node.aliases.slice(0, 5).join(' / ')}
              </div>
            )}

            {/* Associated Relations (Clickable Jump) */}
            {relations.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-black/[0.07]">
                <div className="flex items-baseline justify-between text-[11px] text-[#86868B]">
                  <span>语义关联</span>
                  <span className="font-mono tabular-nums">{relations.length} 条</span>
                </div>
                <div className="space-y-1">
                  {relations.slice(0, 6).map(({ edge, other, outgoing }) => {
                    const relMeta = RELATION_META[edge.type];
                    const targetMeta = ENTITY_META[other.type];
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => onFocusNode(other)}
                        className="w-full text-left px-2.5 py-1.5 -mx-2 rounded-[10px] hover:bg-black/[0.04] active:bg-black/[0.07] transition-colors flex items-center justify-between gap-2 group"
                      >
                        <div className="min-w-0 truncate">
                          <span
                            className="text-[10.5px] mr-1.5"
                            style={{ color: relMeta?.isCrossDomain ? '#D9532F' : '#6E6E73' }}
                          >
                            {relMeta?.label || edge.type}
                            {outgoing ? ' →' : ' ←'}
                          </span>
                          <span
                            className="text-[12px] font-medium group-hover:underline"
                            style={{ color: targetMeta.color }}
                          >
                            {other.name}
                          </span>
                        </div>
                        <span className="text-[10px] text-[#86868B] tabular-nums shrink-0">
                          {targetMeta.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Associated External Links */}
            <div className="space-y-1.5 pt-2 border-t border-black/[0.07]">
              <div className="flex items-center gap-1 text-[11px] text-[#86868B]">
                <ExternalLink className="w-3 h-3" />
                <span>关联外链</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {externalLinks.map((link) => (
                  <a
                    key={link.label}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="group flex items-center justify-between gap-2 px-3 py-1.5 rounded-[12px] bg-[#F5F5F7]/85 hover:bg-white border border-black/[0.05] hover:border-[#0071E3]/30 transition-all"
                  >
                    <div className="min-w-0 flex items-baseline gap-1.5">
                      <span className="text-[12px] font-medium text-[#1D1D1F] group-hover:text-[#0066CC] truncate">
                        {link.label}
                      </span>
                      <span className="text-[10.5px] text-[#86868B] truncate hidden sm:inline">
                        {link.hint}
                      </span>
                    </div>
                    <ArrowUpRight className="w-3.5 h-3.5 text-[#86868B] group-hover:text-[#0066CC] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
