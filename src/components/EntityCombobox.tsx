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
        <div className="text-[11px] text-[#697586] mb-1 flex items-center justify-between gap-2">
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
        <Search className="w-3.5 h-3.5 text-[#697586] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
          className="w-full pl-8 pr-7 py-1.5 text-[12.5px] border border-[#CBD2DC] rounded-md bg-white text-[#111827] placeholder:text-[#9AA4B2] focus:outline-none focus:border-[#2B4C7E] disabled:opacity-60"
        />
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 text-[#2B4C7E] animate-spin absolute right-2 top-1/2 -translate-y-1/2" />
        ) : query ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="清空输入"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9AA4B2] hover:text-[#4B5565]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-40 bg-white border border-[#CBD2DC] rounded-md shadow-sm max-h-[290px] overflow-y-auto divide-y divide-[#F2F4F7]">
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
                  className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2 text-[12px] transition-colors ${
                    idx === activeIdx
                      ? 'bg-[#EEF3F9]'
                      : isSelected
                        ? 'bg-[#FAFBFD]'
                        : 'hover:bg-[#FAFBFD]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span className="font-medium text-[#111827] truncate">{node.name}</span>
                      {duplicateNames.has(node.name.trim().toLowerCase()) && node.year && (
                        <span className="text-[11px] text-[#2B4C7E] font-mono shrink-0">
                          ({node.year})
                        </span>
                      )}
                      {node.enName && node.enName !== node.name && (
                        <span className="text-[11px] text-[#697586] truncate hidden sm:inline">
                          {node.enName}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#697586] mt-0.5 truncate pl-3.5">
                      <span style={{ color: meta.color }}>{meta.label}</span>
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
            <div className="px-3 py-2.5 text-[12px] text-[#697586]">
              本地图谱暂未匹配到「<span className="text-[#111827] font-medium">{trimmed}</span>」
            </div>
          )}

          {trimmed && onWebLookup && !hasExactMatch && (
            <div className="p-2 bg-[#FAFBFD]">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setOpen(false);
                  onWebLookup(trimmed);
                }}
                className="w-full py-1.5 px-2.5 text-xs font-medium bg-[#2B4C7E] text-white rounded hover:bg-[#1E3A63] disabled:opacity-60 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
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
