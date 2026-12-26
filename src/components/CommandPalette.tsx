import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  Database,
  GitBranch,
  LayoutDashboard,
  Network,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { EntityNode, NavModule } from '../types/kg';
import { ENTITY_META } from '../lib/constants';
import { EASE_OUT_EXPO } from './MotionPrimitives';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  nodes: EntityNode[];
  onNavigate: (mod: NavModule) => void;
  onSelectEntity: (node: EntityNode) => void;
  onResetDemo: () => void;
}

interface PaletteEntry {
  id: string;
  group: '导航模块' | '图谱实体' | '快捷操作';
  title: string;
  meta: string;
  icon: typeof LayoutDashboard;
  accent?: string;
  action: () => void;
}

const MODULE_ENTRIES: Array<{
  id: NavModule;
  label: string;
  desc: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: '系统总览', desc: '架构总览、KPI 与分布统计', icon: LayoutDashboard },
  { id: 'data', label: '数据预处理', desc: 'CSV/JSON/MovieLens 清洗与样本采集', icon: Database },
  { id: 'kg_build', label: '知识图谱构建', desc: '本体设计、实体对齐与增量日志', icon: GitBranch },
  { id: 'graph', label: '图谱存储与查询', desc: '画布浏览、最短路径与节点维护', icon: Network },
  { id: 'recommend', label: '跨域电影推荐', desc: '种子偏好驱动的可解释推荐工作台', icon: Sparkles },
  { id: 'evaluate', label: '测试与分析', desc: '算法对比、指标评测与消融分析', icon: BarChart3 },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  nodes,
  onNavigate,
  onSelectEntity,
  onResetDemo,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const t = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();

    const navList: PaletteEntry[] = MODULE_ENTRIES.filter((m) =>
      !q ? true : `${m.label} ${m.desc}`.toLowerCase().includes(q)
    ).map((m) => ({
      id: `nav_${m.id}`,
      group: '导航模块',
      title: m.label,
      meta: m.desc,
      icon: m.icon,
      action: () => {
        onNavigate(m.id);
        onClose();
      },
    }));

    const primaryNodes = nodes.filter(
      (n) => n.type === 'Movie' || n.type === 'Book' || n.type === 'Music' || n.type === 'Person'
    );
    const matchedEntities = primaryNodes
      .filter((n) => {
        if (!q) return false;
        const hay = `${n.name} ${n.enName ?? ''} ${(n.aliases || []).join(' ')} ${n.year ?? ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6)
      .map<PaletteEntry>((n) => ({
        id: `ent_${n.id}`,
        group: '图谱实体',
        title: n.year ? `${n.name} (${n.year})` : n.name,
        meta: `${ENTITY_META[n.type].label}${n.enName ? ` · ${n.enName}` : ''}`,
        icon: Network,
        accent: ENTITY_META[n.type].color,
        action: () => {
          onSelectEntity(n);
          onClose();
        },
      }));

    const quickActions: PaletteEntry[] = (
      [
        {
          id: 'act_reset',
          group: '快捷操作' as const,
          title: '重置初始图谱',
          meta: '恢复预置演示实体、对齐记录与日志',
          icon: RotateCcw,
          action: () => {
            onResetDemo();
            onClose();
          },
        },
      ]
    ).filter((a) => (!q ? true : `${a.title} ${a.meta}`.toLowerCase().includes(q)));

    return [...navList, ...matchedEntities, ...quickActions];
  }, [query, nodes, onNavigate, onSelectEntity, onResetDemo, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (entries.length ? (idx + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) => (entries.length ? (idx - 1 + entries.length) % entries.length : 0));
      } else if (e.key === 'Enter' && entries[activeIndex]) {
        e.preventDefault();
        entries[activeIndex].action();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, entries, activeIndex, onClose]);

  const grouped = useMemo(() => {
    const groups: Array<{ label: PaletteEntry['group']; items: Array<{ entry: PaletteEntry; idx: number }> }> = [];
    const order: PaletteEntry['group'][] = ['导航模块', '图谱实体', '快捷操作'];
    let flatIdx = 0;
    for (const g of order) {
      const items = entries
        .filter((e) => e.group === g)
        .map((entry) => ({ entry, idx: flatIdx++ }));
      if (items.length > 0) groups.push({ label: g, items });
    }
    return groups;
  }, [entries]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-[#0F172A]/30 backdrop-blur-[3px]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="全局快捷命令面板"
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[560px] bg-white border border-[#E3E7ED] rounded-xl overflow-hidden"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#EEF0F4]">
              <Search className="w-4 h-4 text-[#697586] shrink-0" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="跳转模块、搜索电影/图书/音乐或人物…"
                className="flex-1 bg-transparent text-[14px] text-[#111827] placeholder:text-[#9AA4B2] focus:outline-none"
              />
              <kbd className="hidden sm:inline-block font-mono text-[11px] text-[#697586] px-1.5 py-0.5 border border-[#E3E7ED] rounded bg-[#F6F7F9]">
                ESC
              </kbd>
            </div>

            <div className="max-h-[56vh] overflow-y-auto p-2 space-y-2">
              {grouped.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#697586]">
                  未找到匹配的模块或图谱实体
                </div>
              ) : (
                grouped.map((g) => (
                  <div key={g.label}>
                    <div className="px-3 pt-2 pb-1 text-[11px] font-medium text-[#697586]">
                      {g.label}
                    </div>
                    <div className="space-y-0.5">
                      {g.items.map(({ entry, idx }) => {
                        const Icon = entry.icon;
                        const active = idx === activeIndex;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={entry.action}
                            className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                              active ? 'bg-[#EEF3F9] text-[#111827]' : 'text-[#4B5565] hover:bg-[#F5F6F8]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Icon
                                className="w-4 h-4 shrink-0"
                                style={{ color: entry.accent || (active ? '#2B4C7E' : '#697586') }}
                              />
                              <div className="min-w-0">
                                <div className="text-[13.5px] font-medium text-[#111827] truncate">
                                  {entry.title}
                                </div>
                                <div className="text-[12px] text-[#697586] truncate">
                                  {entry.meta}
                                </div>
                              </div>
                            </div>
                            <ArrowRight
                              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                active ? 'text-[#2B4C7E] translate-x-0.5' : 'text-[#CBD2DC]'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[#EEF0F4] bg-[#FAFBFD] flex items-center justify-between text-[11px] text-[#697586]">
              <span>方向键选择 · Enter 确认</span>
              <span className="tabular-nums">共 {nodes.length} 个图谱实体可检索</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
