import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Loader2, Search, X } from 'lucide-react';
import { EntityNode } from '../types/kg';
import { ENTITY_META } from '../lib/constants';
import { SearchableDomain, searchKnowledgeEntities } from '../lib/preferenceStore';

interface EntityComboboxProps {
  nodes: EntityNode[];
  selectedNode: EntityNode | null;
  query: string;
  placeholder?: string;
  label?: string;
  allowSemantic?: boolean;
  domainFilter?: SearchableDomain | 'ALL_WITH_SEMANTIC';
  excludedIds?: Set<string>;
  loading?: boolean;
  disabled?: boolean;
  onSelect: (node: EntityNode | null) => void;
  onQueryChange: (q: string) => void;
  onWebLookup?: (q: string) => void;
  onEnterSubmit?: () => void;
  getCreatorHint?: (node: EntityNode) => string | undefined;
}

export const EntityCombobox: React.FC<EntityComboboxProps> = ({
  nodes,
  selectedNode,
  query,
  placeholder = '输入中英文名称、别名或主题…',
  label,
  allowSemantic = true,
  domainFilter,
  excludedIds,
  loading = false,
  disabled = false,
  onSelect,
  onQueryChange,
  onWebLookup,
  onEnterSubmit,
  getCreatorHint,
}) => {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const effectiveDomain = domainFilter || (allowSemantic ? 'ALL_WITH_SEMANTIC' : 'ALL');

  const results = useMemo(
    () =>
      searchKnowledgeEntities(
        nodes,
        query,
        effectiveDomain,
        excludedIds,
        8
      ),
    [nodes, query, effectiveDomain, excludedIds]
  );

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of results) {
      const key = n.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return new Set(
      Array.from(counts.entries())
        .filter(([, c]) => c > 1)
        .map(([k]) => k)
    );
  }, [results]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, results.length]);

  const handlePick = (node: EntityNode) => {
    onSelect(node);
    onQueryChange(node.name);
    setOpen(false);
  };

  const handleClear = () => {
    onSelect(null);
    onQueryChange('');
    setOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(Math.max(results.length - 1, 0), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && results[activeIdx] && !selectedNode) {
        handlePick(results[activeIdx]);
      } else if (onEnterSubmit) {
        setOpen(false);
        onEnterSubmit();
      } else if (open && results[activeIdx]) {
        handlePick(results[activeIdx]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const trimmed = query.trim();
  const hasExactMatch = useMemo(() => {
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();
    return nodes.some(
      (n) =>
        n.name.toLowerCase() === lower ||
        (n.enName && n.enName.toLowerCase() === lower) ||
        (n.aliases || []).some((a) => a.toLowerCase() === lower)
    );
  }, [nodes, trimmed]);

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1">
      {label && (
        <div className="text-[11px] text-[#6E6E73] mb-1.5 flex items-center justify-between gap-2">
          <span>{label}</span>
          {selectedNode && (
            <span
              className="font-medium truncate"
              style={{ color: ENTITY_META[selectedNode.type].color }}
            >
              {ENTITY_META[selectedNode.type].label}
            </span>
          )}
        </div>
      )}

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            const val = e.target.value;
            onQueryChange(val);
            if (selectedNode && val !== selectedNode.name) {
              onSelect(null);
            }
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full pl-8.5 pr-7 py-2 text-[12.5px] border border-transparent rounded-full bg-[#F5F5F7] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:bg-white focus:border-[#0071E3]/50 focus:ring-2 focus:ring-[#0071E3]/15 transition-all disabled:opacity-60"
        />
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 text-[#0071E3] animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
        ) : query ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="清空输入"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {open && !disabled && (
        <div
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 bg-white/95 backdrop-blur-xl border border-black/[0.08] rounded-[18px] max-h-[290px] overflow-y-auto divide-y divide-black/[0.05]"
          style={{
            boxShadow:
              '0 18px 40px -16px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.04)',
          }}
        >
          {results.length > 0 ? (
            results.map((node, idx) => {
              const meta = ENTITY_META[node.type];
              const isSelected = selectedNode?.id === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => handlePick(node)}
                  className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 text-[12px] transition-colors ${
                    idx === activeIdx
                      ? 'bg-[#0071E3]/[0.08]'
                      : isSelected
                        ? 'bg-[#F5F5F7]'
                        : 'hover:bg-[#F5F5F7]/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="font-medium text-[#1D1D1F] truncate">{node.name}</span>
                      {duplicateNames.has(node.name.trim().toLowerCase()) && node.year && (
                        <span className="text-[11px] text-[#0066CC] font-mono shrink-0">
                          ({node.year})
                        </span>
                      )}
                      {node.enName && node.enName !== node.name && (
                        <span className="text-[11px] text-[#6E6E73] truncate hidden sm:inline">
                          {node.enName}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#6E6E73] mt-0.5 truncate pl-3.5">
                      <span style={{ color: meta.color }}>{meta.label}</span>
                      {getCreatorHint?.(node) ? ` · ${getCreatorHint(node)}` : ''}
                      {node.role ? ` · ${node.role}` : ''}
                      {node.year ? ` · ${node.year}` : ''}
                      {node.country ? ` · ${node.country}` : ''}
                      {node.rating ? ` · ${node.rating.toFixed(1)}分` : ''}
                    </div>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="px-3.5 py-3 text-[12px] text-[#6E6E73]">
              本地图谱暂未匹配到「<span className="text-[#1D1D1F] font-medium">{trimmed}</span>」
            </div>
          )}

          {trimmed && onWebLookup && !hasExactMatch && (
            <div className="p-2.5 bg-[#F5F5F7]/70">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setOpen(false);
                  onWebLookup(trimmed);
                }}
                className="w-full py-2 px-3 text-xs font-medium bg-[#0071E3] text-white rounded-full hover:bg-[#0077ED] transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {loading ? '联网检索中…' : `联网检索「${trimmed}」并填入`}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
