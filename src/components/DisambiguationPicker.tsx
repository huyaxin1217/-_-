import React from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { EntityNode } from '../types/kg';
import { ENTITY_META } from '../lib/constants';
import { RemoteEntityCandidate } from '../lib/kgEnrichClient';
import { EASE_OUT_EXPO } from './MotionPrimitives';

export interface DisambiguationOption {
  key: string;
  name: string;
  enName?: string;
  type: EntityNode['type'];
  year?: number;
  country?: string;
  creatorHint?: string;
  description?: string;
  sourceLabel: string;
  localNode?: EntityNode;
  remoteCandidate?: RemoteEntityCandidate;
}

interface DisambiguationPickerProps {
  title: string;
  options: DisambiguationOption[];
  loading?: boolean;
  onPick: (opt: DisambiguationOption) => void;
  onClose: () => void;
}

export const DisambiguationPicker: React.FC<DisambiguationPickerProps> = ({
  title,
  options,
  loading = false,
  onPick,
  onClose,
}) => {
  if (options.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
      className="p-4 rounded-[18px] border border-black/[0.08] bg-[#F5F5F7] space-y-2.5 text-xs"
      style={{ boxShadow: 'var(--shadow-apple-card)' }}
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="font-medium text-[#1D1D1F]">{title}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭候选列表"
          className="text-[#86868B] hover:text-[#1D1D1F] transition-colors shrink-0 p-1 rounded-full"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="divide-y divide-black/[0.05] bg-white border border-black/[0.06] rounded-[14px] overflow-hidden">
        {options.map((opt) => {
          const meta = ENTITY_META[opt.type];
          return (
            <button
              key={opt.key}
              type="button"
              disabled={loading}
              onClick={() => onPick(opt)}
              className="w-full text-left px-3.5 py-2.5 hover:bg-[#0071E3]/[0.06] disabled:opacity-60 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="text-[11px] font-medium shrink-0"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </span>
                  <span className="font-medium text-[#1D1D1F] truncate">{opt.name}</span>
                  {opt.year && (
                    <span className="font-mono text-[#0066CC] tabular-nums shrink-0">
                      ({opt.year})
                    </span>
                  )}
                  {opt.enName && opt.enName !== opt.name && (
                    <span className="text-[11px] text-[#6E6E73] truncate hidden sm:inline">
                      {opt.enName}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#86868B] whitespace-nowrap shrink-0">
                  {opt.sourceLabel}
                </span>
              </div>
              {(opt.creatorHint || opt.country || opt.description) && (
                <div className="text-[11px] text-[#6E6E73] mt-0.5 truncate">
                  {[opt.creatorHint, opt.country, opt.description].filter(Boolean).join(' · ')}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </motion.div>
  );
};
