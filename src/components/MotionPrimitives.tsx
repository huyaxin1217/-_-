import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';

export const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface PageStageProps {
  pageKey: string;
  children: React.ReactNode;
}

export const PageStage: React.FC<PageStageProps> = ({ pageKey, children }) => {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      key={pageKey}
      initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
      transition={{ duration: prefersReduced ? 0.05 : 0.26, ease: EASE_OUT_EXPO }}
    >
      {children}
    </motion.div>
  );
};

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  suffix?: string;
  durationMs?: number;
  className?: string;
}

export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  decimals = 0,
  suffix = '',
  durationMs = 560,
  className = '',
}) => {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    if (prefersReduced) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }

    const from = prevRef.current;
    const to = value;
    if (from === to) return;

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      setDisplay(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = to;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs, prefersReduced]);

  const mountedRef = useRef(false);
  useEffect(() => {
    if (mountedRef.current || prefersReduced) return;
    mountedRef.current = true;
    const target = value;
    if (target === 0) return;

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(target * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(target);
        prevRef.current = target;
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formatted =
    decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString();

  return (
    <span className={`tabular-nums ${className}`}>
      {formatted}
      {suffix}
    </span>
  );
};

interface FloatingToastProps {
  message: string | null;
  onDismiss: () => void;
}

export const FloatingToast: React.FC<FloatingToastProps> = ({ message, onDismiss }) => {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          role="status"
          initial={{ opacity: 0, y: 18, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#1D1D1F]/92 backdrop-blur-xl text-white text-[13px] pl-5 pr-3.5 py-2.5 rounded-full border border-white/12 max-w-[90vw] sm:max-w-lg flex items-center gap-3"
          style={{ boxShadow: 'var(--shadow-apple-float)' }}
        >
          <span className="leading-snug truncate">{message}</span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="关闭提示"
            className="text-white/55 hover:text-white transition-colors shrink-0 p-0.5 rounded-full"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
