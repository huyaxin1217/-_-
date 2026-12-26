import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EntityNode, EntityType, KnowledgeGraphData, RelationEdge } from '../types/kg';
import { ENTITY_META, PRIMARY_ENTITY_ORDER, RELATION_META } from '../lib/constants';
import {
  GitFork,
  Layers,
  Minus,
  Play,
  Plus,
  RotateCcw,
} from 'lucide-react';

type LayoutMode = 'hierarchical' | 'force';

interface GraphCanvasProps {
  data: KnowledgeGraphData;
  visibleTypes?: EntityType[];
  onToggleType?: (type: EntityType) => void;
  onSetVisibleTypes?: (types: EntityType[]) => void;
  selectedNodeId?: string | null;
  highlightNodeIds?: string[];
  highlightEdgeIds?: string[];
  height?: number;
  compact?: boolean;
  defaultLayout?: LayoutMode;
  onSelectNode?: (node: EntityNode | null) => void;
}

interface SimNode extends EntityNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
  targetX: number;
  targetY: number;
  opacity: number;
  scale: number;
}

const HIERARCHY_TIERS: Array<{
  yOffset: number;
  label: string;
  types: EntityType[];
}> = [
  { yOffset: -205, label: '创作者层', types: ['Person'] },
  { yOffset: -20, label: '核心跨域层', types: ['Book', 'Movie', 'Music'] },
  { yOffset: 165, label: '语义桥接层', types: ['Genre', 'Theme', 'Mood'] },
  { yOffset: 280, label: '年代背景层', types: ['Era'] },
];

const CORE_TYPES: EntityType[] = ['Movie', 'Book', 'Music', 'Person'];

function computeTierTarget(
  type: EntityType,
  idx: number,
  count: number,
  compact: boolean
): { x: number; y: number } {
  const s = compact ? 0.72 : 1;

  if (type === 'Person') {
    const cols = Math.min(count, compact ? 7 : 10);
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rowCount = Math.min(cols, count - row * cols);
    const spacingX = (compact ? 68 : 92);
    const x = (col - (rowCount - 1) / 2) * spacingX;
    const y = (-205 - row * 52) * s;
    return { x, y };
  }

  if (type === 'Book') {
    const cols = Math.max(1, Math.min(count, 3));
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rows = Math.ceil(count / cols);
    const x = (-310 * s) + (col - (cols - 1) / 2) * (compact ? 58 : 74);
    const y = (-20 * s) + (row - (rows - 1) / 2) * (compact ? 52 : 64);
    return { x, y };
  }

  if (type === 'Movie') {
    const cols = Math.max(1, Math.min(count, compact ? 4 : 5));
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rows = Math.ceil(count / cols);
    const rowCount = Math.min(cols, count - row * cols);
    const x = (col - (rowCount - 1) / 2) * (compact ? 64 : 84);
    const y = (-20 * s) + (row - (rows - 1) / 2) * (compact ? 54 : 68);
    return { x, y };
  }

  if (type === 'Music') {
    const cols = Math.max(1, Math.min(count, 3));
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rows = Math.ceil(count / cols);
    const x = (310 * s) + (col - (cols - 1) / 2) * (compact ? 58 : 74);
    const y = (-20 * s) + (row - (rows - 1) / 2) * (compact ? 52 : 64);
    return { x, y };
  }

  if (type === 'Genre') {
    const spacing = compact ? 54 : 70;
    const x = (-255 * s) + (idx - (count - 1) / 2) * spacing;
    return { x, y: 165 * s + (idx % 2 === 0 ? -10 : 12) };
  }

  if (type === 'Theme') {
    const spacing = compact ? 60 : 78;
    const x = (idx - (count - 1) / 2) * spacing;
    return { x, y: 165 * s + (idx % 2 === 0 ? 12 : -10) };
  }

  if (type === 'Mood') {
    const spacing = compact ? 54 : 70;
    const x = (255 * s) + (idx - (count - 1) / 2) * spacing;
    return { x, y: 165 * s + (idx % 2 === 0 ? -10 : 12) };
  }

  // Era
  const spacing = compact ? 70 : 96;
  return { x: (idx - (count - 1) / 2) * spacing, y: 280 * s };
}

function computeRadialTarget(
  type: EntityType,
  idx: number,
  count: number,
  compact: boolean
): { x: number; y: number } {
  const typeGroups: Record<EntityType, { cx: number; cy: number; r: number }> = {
    Movie: { cx: 0, cy: 0, r: compact ? 105 : 148 },
    Book: { cx: compact ? -200 : -280, cy: -25, r: compact ? 84 : 118 },
    Music: { cx: compact ? 200 : 280, cy: -25, r: compact ? 80 : 112 },
    Person: { cx: 0, cy: compact ? -168 : -218, r: compact ? 110 : 168 },
    Theme: { cx: 0, cy: compact ? 156 : 214, r: compact ? 88 : 126 },
    Genre: { cx: compact ? -185 : -245, cy: compact ? 140 : 196, r: compact ? 60 : 82 },
    Mood: { cx: compact ? 185 : 245, cy: compact ? 140 : 196, r: compact ? 58 : 78 },
    Era: { cx: 0, cy: compact ? 228 : 300, r: 66 },
  };
  const cfg = typeGroups[type] || { cx: 0, cy: 0, r: 120 };
  const angle = (idx / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
  const ring = count > 14 ? (idx % 2 === 0 ? cfg.r : cfg.r * 0.56) : cfg.r;
  return {
    x: cfg.cx + Math.cos(angle) * ring,
    y: cfg.cy + Math.sin(angle) * ring,
  };
}

function drawNodeGlyph(
  ctx: CanvasRenderingContext2D,
  type: EntityType,
  x: number,
  y: number,
  r: number
) {
  ctx.beginPath();
  if (type === 'Theme' || type === 'Mood') {
    // Crisp diamond for abstract semantic concepts
    const d = r * 1.12;
    ctx.moveTo(x, y - d);
    ctx.lineTo(x + d, y);
    ctx.lineTo(x, y + d);
    ctx.lineTo(x - d, y);
    ctx.closePath();
  } else if (type === 'Genre' || type === 'Era') {
    // Rounded square/hexagon-like badge for taxonomy nodes
    const s = r * 0.94;
    const rad = Math.max(2, s * 0.34);
    ctx.roundRect(x - s, y - s, s * 2, s * 2, rad);
  } else {
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  data,
  visibleTypes,
  onToggleType,
  onSetVisibleTypes,
  selectedNodeId = null,
  highlightNodeIds = [],
  highlightEdgeIds = [],
  height = 520,
  compact = false,
  defaultLayout = 'hierarchical',
  onSelectNode,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredLegendType, setHoveredLegendType] = useState<EntityType | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(defaultLayout);
  const [localVisibleTypes, setLocalVisibleTypes] = useState<EntityType[]>(() =>
    PRIMARY_ENTITY_ORDER.slice()
  );
  const [size, setSize] = useState({ width: 880, height });
  const [replaySeed, setReplaySeed] = useState(0);

  const isControlled = Array.isArray(visibleTypes);
  const activeTypes = isControlled ? visibleTypes! : localVisibleTypes;

  // Entity types actually present in the provided graph data (ordered nicely)
  const presentTypes = useMemo(() => {
    const counts = new Map<EntityType, number>();
    for (const n of data.nodes) {
      counts.set(n.type, (counts.get(n.type) || 0) + 1);
    }
    return PRIMARY_ENTITY_ORDER.filter((t) => (counts.get(t) || 0) > 0).map((t) => ({
      type: t,
      count: counts.get(t) || 0,
    }));
  }, [data.nodes]);

  const activeTypeSet = useMemo(() => new Set(activeTypes), [activeTypes]);

  const handleLegendToggle = (type: EntityType) => {
    if (onToggleType) {
      onToggleType(type);
      return;
    }
    setLocalVisibleTypes((prev) => {
      const exists = prev.includes(type);
      if (exists && prev.length === 1) return prev; // Keep at least 1 type visible
      return exists ? prev.filter((t) => t !== type) : [...prev, type];
    });
  };

  const handleShowAllTypes = () => {
    const all = presentTypes.map((p) => p.type);
    if (onSetVisibleTypes) {
      onSetVisibleTypes(all);
    } else {
      setLocalVisibleTypes(all);
    }
  };

  const handleFocusCoreTypes = () => {
    const subset = presentTypes
      .map((p) => p.type)
      .filter((t) => CORE_TYPES.includes(t));
    const next = subset.length > 0 ? subset : presentTypes.map((p) => p.type);
    if (onSetVisibleTypes) {
      onSetVisibleTypes(next);
    } else {
      setLocalVisibleTypes(next);
    }
  };

  // Camera transform & smooth target for eased zoom/reset
  const defaultZoom = compact ? 0.84 : 0.82;
  const camRef = useRef({ x: 0, y: 0, k: defaultZoom });
  const targetCamRef = useRef<{ x: number; y: number; k: number } | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<RelationEdge[]>([]);
  const hoveredPosRef = useRef<{ node: SimNode; sx: number; sy: number } | null>(null);
  const dragRef = useRef<{
    mode: 'none' | 'node' | 'pan';
    nodeId?: string;
    startX: number;
    startY: number;
    origCamX: number;
    origCamY: number;
    moved: boolean;
  }>({ mode: 'none', startX: 0, startY: 0, origCamX: 0, origCamY: 0, moved: false });
  const frameRef = useRef<number | null>(null);
  const alphaRef = useRef<number>(1.0);
  const timeRef = useRef<number>(0);

  const highlightNodeSet = useMemo(() => new Set(highlightNodeIds), [highlightNodeIds]);
  const highlightEdgeSet = useMemo(() => new Set(highlightEdgeIds), [highlightEdgeIds]);

  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  // Filter nodes & edges by active visible types
  const filtered = useMemo(() => {
    const nodes = data.nodes.filter((n) => activeTypeSet.has(n.type));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = data.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    return { nodes, edges };
  }, [data, activeTypeSet]);

  // Observe container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 120) {
        setSize({ width: Math.floor(rect.width), height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  // Build layout targets & initialize simulation nodes smoothly
  useEffect(() => {
    const degMap = new Map<string, number>();
    for (const e of filtered.edges) {
      degMap.set(e.source, (degMap.get(e.source) || 0) + 1);
      degMap.set(e.target, (degMap.get(e.target) || 0) + 1);
    }

    const grouped: Partial<Record<EntityType, EntityNode[]>> = {};
    for (const n of filtered.nodes) {
      if (!grouped[n.type]) grouped[n.type] = [];
      grouped[n.type]!.push(n);
    }

    // Sort within each group by degree descending so key hubs anchor the center
    for (const group of Object.values(grouped)) {
      group.sort((a, b) => (degMap.get(b.id) || 0) - (degMap.get(a.id) || 0));
    }

    const existingMap = new Map<string, SimNode>();
    for (const prev of simNodesRef.current) {
      existingMap.set(prev.id, prev);
    }

    const nextNodes: SimNode[] = [];
    for (const [typeKey, group] of Object.entries(grouped)) {
      const t = typeKey as EntityType;
      const count = group.length;
      group.forEach((n, idx) => {
        const target =
          layoutMode === 'hierarchical'
            ? computeTierTarget(t, idx, count, compact)
            : computeRadialTarget(t, idx, count, compact);

        const prev = existingMap.get(n.id);
        const startX =
          prev && replaySeed === 0
            ? prev.x
            : target.x + (Math.cos(idx * 2.1 + replaySeed) * 26);
        const startY =
          prev && replaySeed === 0
            ? prev.y
            : target.y + (layoutMode === 'hierarchical' ? -18 : Math.sin(idx * 2.1 + replaySeed) * 26);

        nextNodes.push({
          ...n,
          x: prefersReducedMotion ? target.x : startX,
          y: prefersReducedMotion ? target.y : startY,
          vx: 0,
          vy: 0,
          degree: degMap.get(n.id) || 0,
          targetX: target.x,
          targetY: target.y,
          opacity: prev ? prev.opacity : prefersReducedMotion ? 1 : 0.05,
          scale: prev ? prev.scale : prefersReducedMotion ? 1 : 0.65,
        });
      });
    }

    simNodesRef.current = nextNodes;
    simEdgesRef.current = filtered.edges;
    alphaRef.current = prefersReducedMotion ? 0 : 1.0;
  }, [filtered, compact, layoutMode, replaySeed, prefersReducedMotion]);

  // Physics + Layered Canvas Render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;

    const stepCamera = () => {
      const target = targetCamRef.current;
      if (!target) return;
      const cam = camRef.current;
      const ease = prefersReducedMotion ? 1 : 0.14;
      cam.x += (target.x - cam.x) * ease;
      cam.y += (target.y - cam.y) * ease;
      cam.k += (target.k - cam.k) * ease;
      if (
        Math.abs(target.x - cam.x) < 0.4 &&
        Math.abs(target.y - cam.y) < 0.4 &&
        Math.abs(target.k - cam.k) < 0.002
      ) {
        cam.x = target.x;
        cam.y = target.y;
        cam.k = target.k;
        targetCamRef.current = null;
      }
    };

    const stepPhysics = () => {
      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const alpha = alphaRef.current;

      // Smooth fade-in and scale-in for newly visible nodes
      for (const n of nodes) {
        n.opacity += (1 - n.opacity) * (prefersReducedMotion ? 1 : 0.12);
        n.scale += (1 - n.scale) * (prefersReducedMotion ? 1 : 0.14);
      }

      if (alpha < 0.01 || nodes.length === 0 || prefersReducedMotion) return;

      const nodeIdx = new Map<string, SimNode>();
      for (const n of nodes) nodeIdx.set(n.id, n);

      const isHier = layoutMode === 'hierarchical';
      const repulsion = isHier ? (compact ? 950 : 1250) : (compact ? 1600 : 2200);

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        // Hierarchical spring tether keeps strata crisp while remaining organic
        if (isHier) {
          a.vx += (a.targetX - a.x) * 0.068 * alpha;
          a.vy += (a.targetY - a.y) * 0.115 * alpha;
        } else {
          a.vx += (a.targetX - a.x) * 0.012 * alpha;
          a.vy += (a.targetY - a.y) * 0.012 * alpha;
          a.vx += -a.x * 0.003 * alpha;
          a.vy += -a.y * 0.003 * alpha;
        }

        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = 0.7;
            dy = 0.7;
            distSq = 1;
          }
          if (distSq > 72000) continue;
          const force = (repulsion / distSq) * alpha;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force * (isHier ? 0.35 : 1);
          a.vx += fx;
          a.vy += fy;
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      for (const e of edges) {
        const s = nodeIdx.get(e.source);
        const t = nodeIdx.get(e.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const ideal = RELATION_META[e.type]?.isCrossDomain ? 145 : 102;
        const pull = (dist - ideal) * (isHier ? 0.0085 : 0.017) * alpha;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull * (isHier ? 0.28 : 1);
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      for (const n of nodes) {
        if (dragRef.current.mode === 'node' && dragRef.current.nodeId === n.id) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.76;
        n.vy *= 0.76;
        n.x += Math.max(-18, Math.min(18, n.vx));
        n.y += Math.max(-18, Math.min(18, n.vy));
      }

      alphaRef.current *= 0.962;
    };

    const draw = () => {
      timeRef.current += 0.016;
      stepCamera();
      stepPhysics();

      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const nodeMap = new Map<string, SimNode>();
      for (const n of nodes) nodeMap.set(n.id, n);

      const focusId = hoveredId || selectedNodeId;
      const neighborSet = new Set<string>();
      const focusEdgeSet = new Set<string>();
      if (focusId) {
        neighborSet.add(focusId);
        for (const e of edges) {
          if (e.source === focusId || e.target === focusId) {
            neighborSet.add(e.source);
            neighborSet.add(e.target);
            focusEdgeSet.add(e.id);
          }
        }
      }

      const hasPathHighlight = highlightNodeSet.size > 0 || highlightEdgeSet.size > 0;
      const hasLegendFocus = hoveredLegendType !== null;
      const cam = camRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size.width, size.height);

      // Soft architectural canvas surface with radial depth tint
      const bgGrad = ctx.createRadialGradient(
        size.width * 0.5,
        size.height * 0.45,
        30,
        size.width * 0.5,
        size.height * 0.45,
        Math.max(size.width, size.height) * 0.7
      );
      bgGrad.addColorStop(0, '#FFFFFF');
      bgGrad.addColorStop(1, '#F3F5F9');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, size.width, size.height);

      // Architectural dot grid
      ctx.fillStyle = '#E2E7EF';
      const gridStep = 28 * cam.k;
      if (gridStep >= 12) {
        const offX = ((size.width / 2 + cam.x) % gridStep + gridStep) % gridStep;
        const offY = ((size.height / 2 + cam.y) % gridStep + gridStep) % gridStep;
        for (let gx = offX; gx < size.width; gx += gridStep) {
          for (let gy = offY; gy < size.height; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.15, 1.15);
          }
        }
      }

      ctx.translate(size.width / 2 + cam.x, size.height / 2 + cam.y);
      ctx.scale(cam.k, cam.k);

      // Hierarchical strata guide bands (gives instant structural hierarchy)
      if (layoutMode === 'hierarchical') {
        const s = compact ? 0.72 : 1;
        const bandHalfW = compact ? 420 : 520;
        HIERARCHY_TIERS.forEach((tier, idx) => {
          const hasVisible = tier.types.some((t) =>
            nodes.some((n) => n.type === t)
          );
          if (!hasVisible) return;
          const cy = tier.yOffset * s;
          const bandH = idx === 1 ? 156 * s : idx === 0 ? 110 * s : 78 * s;

          // Whisper-quiet alternating band fill
          if (idx === 1) {
            ctx.fillStyle = 'rgba(43, 76, 126, 0.028)';
            ctx.beginPath();
            ctx.roundRect(-bandHalfW, cy - bandH / 2, bandHalfW * 2, bandH, 14);
            ctx.fill();
          }

          // Subtle horizontal dashed divider
          if (idx > 0) {
            ctx.save();
            ctx.setLineDash([4, 6]);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(-bandHalfW, cy - bandH / 2 - 12 * s);
            ctx.lineTo(bandHalfW, cy - bandH / 2 - 12 * s);
            ctx.stroke();
            ctx.restore();
          }

          // Quiet right-aligned tier label
          if (!compact) {
            ctx.save();
            ctx.font = '500 10.5px "Noto Sans SC", sans-serif';
            ctx.fillStyle = 'rgba(105, 117, 134, 0.72)';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(tier.label, bandHalfW - 14, cy - bandH / 2 + 16);
            ctx.restore();
          }
        });
      }

      // Draw curved quadratic edges for cleaner separation & visual hierarchy
      for (const e of edges) {
        const s = nodeMap.get(e.source);
        const t = nodeMap.get(e.target);
        if (!s || !t) continue;

        const isHighlightedEdge = highlightEdgeSet.has(e.id);
        const isFocusEdge = focusEdgeSet.has(e.id);
        const legendMatch =
          hasLegendFocus &&
          (s.type === hoveredLegendType || t.type === hoveredLegendType);

        const isDimmed =
          (hasLegendFocus && !legendMatch) ||
          (hasPathHighlight && !isHighlightedEdge) ||
          (focusId && !hasPathHighlight && !hasLegendFocus && !isFocusEdge);

        // Compute gentle curve control point perpendicular to edge vector
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const curveSign = s.id < t.id ? 1 : -1;
        const curveAmp = Math.min(28, dist * 0.09) * curveSign;
        const cx = (s.x + t.x) / 2 - (dy / dist) * curveAmp;
        const cy = (s.y + t.y) / 2 + (dx / dist) * curveAmp;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.quadraticCurveTo(cx, cy, t.x, t.y);

        const edgeFade = Math.min(s.opacity, t.opacity);
        if (isHighlightedEdge) {
          ctx.strokeStyle = '#9E4B2F';
          ctx.lineWidth = 2.6;
          ctx.globalAlpha = 0.96 * edgeFade;
        } else if (isFocusEdge || legendMatch) {
          ctx.strokeStyle = legendMatch && !isFocusEdge ? ENTITY_META[hoveredLegendType!].color : '#2B4C7E';
          ctx.lineWidth = isFocusEdge ? 1.9 : 1.5;
          ctx.globalAlpha = (isFocusEdge ? 0.85 : 0.65) * edgeFade;
        } else if (e.type === 'ADAPTED_FROM' || e.type === 'INSPIRED_BY') {
          ctx.strokeStyle = '#1E6B52';
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = (isDimmed ? 0.06 : 0.42) * edgeFade;
        } else if (e.type === 'HAS_SOUNDTRACK') {
          ctx.strokeStyle = '#9E4B2F';
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = (isDimmed ? 0.06 : 0.42) * edgeFade;
        } else {
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 0.9;
          ctx.globalAlpha = (isDimmed ? 0.04 : 0.22) * edgeFade;
        }
        ctx.stroke();

        // Animated flow dash along highlighted path edges
        if ((isHighlightedEdge || (isFocusEdge && !compact)) && !prefersReducedMotion) {
          ctx.setLineDash([6, 10]);
          ctx.lineDashOffset = -timeRef.current * (isHighlightedEdge ? 38 : 22);
          ctx.strokeStyle = isHighlightedEdge ? '#FDE6DC' : '#DCE7F6';
          ctx.lineWidth = isHighlightedEdge ? 1.6 : 1.05;
          ctx.globalAlpha = isHighlightedEdge ? 0.9 : 0.65;
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Relation label pill on highlighted or selected-focus edges
        if (isHighlightedEdge || (isFocusEdge && !compact && focusId === selectedNodeId)) {
          // Point on quadratic Bézier at t = 0.5
          const mx = 0.25 * s.x + 0.5 * cx + 0.25 * t.x;
          const my = 0.25 * s.y + 0.5 * cy + 0.25 * t.y;
          const label = RELATION_META[e.type]?.label || e.type;
          ctx.globalAlpha = 1;
          ctx.font = '500 10px "Noto Sans SC", sans-serif';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
          ctx.beginPath();
          ctx.roundRect(mx - tw / 2 - 5, my - 8, tw + 10, 16, 4);
          ctx.fill();
          ctx.strokeStyle = isHighlightedEdge ? 'rgba(158, 75, 47, 0.35)' : 'rgba(43, 76, 126, 0.25)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.fillStyle = isHighlightedEdge ? '#9E4B2F' : '#2B4C7E';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, mx, my);
        }
        ctx.restore();
      }

      // Draw nodes with clear visual hierarchy (primary hubs > creators > semantics)
      let activeHoverEntry: { node: SimNode; sx: number; sy: number } | null = null;
      for (const n of nodes) {
        const meta = ENTITY_META[n.type];
        const baseR = compact ? meta.radius * 0.8 : meta.radius;
        const r = Math.min(22, (baseR + Math.min(4.5, n.degree * 0.24)) * n.scale);
        const isSelected = n.id === selectedNodeId;
        const isHovered = n.id === hoveredId;
        const isPathNode = highlightNodeSet.has(n.id);
        const isLegendMatch = hasLegendFocus && n.type === hoveredLegendType;
        const isDimmed =
          (hasLegendFocus && !isLegendMatch) ||
          (hasPathHighlight && !isPathNode) ||
          (focusId && !hasPathHighlight && !hasLegendFocus && !neighborSet.has(n.id));

        const isPrimaryWork = n.type === 'Movie' || n.type === 'Book' || n.type === 'Music';

        ctx.save();
        ctx.globalAlpha = (isDimmed ? 0.14 : 1) * n.opacity;

        // Ambient halo on selected / hovered / path / legend-focused nodes
        if (isSelected || isHovered || isPathNode || isLegendMatch) {
          const pulse =
            !prefersReducedMotion && (isSelected || isPathNode)
              ? 1 + Math.sin(timeRef.current * 3.2) * 0.08
              : 1;
          drawNodeGlyph(ctx, n.type, n.x, n.y, (r + 6) * pulse);
          ctx.fillStyle = isPathNode
            ? 'rgba(158, 75, 47, 0.16)'
            : `${meta.color}24`;
          ctx.fill();
        }

        // Subtle elevation shadow for core works so hierarchy pops cleanly
        if ((isPrimaryWork || isSelected || isHovered || isPathNode) && !isDimmed) {
          ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
          ctx.shadowBlur = isSelected || isHovered ? 12 : 6;
          ctx.shadowOffsetY = 2;
        }

        drawNodeGlyph(ctx, n.type, n.x, n.y, r);
        ctx.fillStyle = isSelected || isPathNode ? meta.color : '#FFFFFF';
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.lineWidth = isSelected || isPathNode || isHovered ? 2.4 : isPrimaryWork ? 1.9 : 1.4;
        ctx.strokeStyle = meta.color;
        ctx.stroke();

        // Inner domain accent glyph for non-selected nodes
        if (!isSelected && !isPathNode) {
          drawNodeGlyph(ctx, n.type, n.x, n.y, Math.max(2.6, r * (isPrimaryWork ? 0.36 : 0.3)));
          ctx.fillStyle = meta.color;
          ctx.fill();
        }

        // Crisp label rendering with subtle rounded backing
        const showLabel =
          !isDimmed &&
          (isSelected ||
            isHovered ||
            isPathNode ||
            isLegendMatch ||
            (!compact && (isPrimaryWork || cam.k >= 0.78)) ||
            (compact && isPrimaryWork));

        if (showLabel && (cam.k >= 0.52 || isSelected || isHovered || isPathNode)) {
          const shortName = n.name.length > 11 ? n.name.slice(0, 10) + '…' : n.name;
          ctx.font =
            isSelected || isPathNode || isHovered
              ? '600 11.5px "Noto Sans SC", sans-serif'
              : isPrimaryWork
                ? '500 10.5px "Noto Sans SC", sans-serif'
                : '400 10px "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const ly = n.y + r + 5;
          const tw = ctx.measureText(shortName).width;
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.beginPath();
          ctx.roundRect(n.x - tw / 2 - 3.5, ly - 1.5, tw + 7, 15, 3);
          ctx.fill();
          ctx.fillStyle = isSelected || isPathNode || isHovered ? '#111827' : '#334155';
          ctx.fillText(shortName, n.x, ly);
        }

        ctx.restore();

        if (isHovered) {
          activeHoverEntry = {
            node: n,
            sx: size.width / 2 + cam.x + n.x * cam.k,
            sy: size.height / 2 + cam.y + n.y * cam.k,
          };
        }
      }

      hoveredPosRef.current = activeHoverEntry;
      ctx.restore();
      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [
    size,
    selectedNodeId,
    hoveredId,
    hoveredLegendType,
    highlightNodeSet,
    highlightEdgeSet,
    compact,
    layoutMode,
    prefersReducedMotion,
  ]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = camRef.current;
    return {
      x: (sx - size.width / 2 - cam.x) / cam.k,
      y: (sy - size.height / 2 - cam.y) / cam.k,
    };
  };

  const hitTest = (wx: number, wy: number): SimNode | null => {
    const nodes = simNodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const r = (compact ? ENTITY_META[n.type].radius * 0.85 : ENTITY_META[n.type].radius) + 6;
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    targetCamRef.current = null;
    const { x, y } = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit) {
      dragRef.current = {
        mode: 'node',
        nodeId: hit.id,
        startX: e.clientX,
        startY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
      };
    } else {
      dragRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (d.mode === 'none') {
      const { x, y } = screenToWorld(e.clientX, e.clientY);
      const hit = hitTest(x, y);
      setHoveredId(hit ? hit.id : null);
      return;
    }
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;

    if (d.mode === 'pan') {
      camRef.current.x = d.origCamX + dx;
      camRef.current.y = d.origCamY + dy;
    } else if (d.mode === 'node' && d.nodeId) {
      const world = screenToWorld(e.clientX, e.clientY);
      const target = simNodesRef.current.find((n) => n.id === d.nodeId);
      if (target) {
        target.x = world.x;
        target.y = world.y;
        target.targetX = world.x;
        target.targetY = world.y;
        alphaRef.current = Math.max(alphaRef.current, 0.25);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d.moved && onSelectNode) {
      const { x, y } = screenToWorld(e.clientX, e.clientY);
      const hit = hitTest(x, y);
      onSelectNode(hit ? data.nodes.find((n) => n.id === hit.id) || null : null);
    }
    dragRef.current.mode = 'none';
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    targetCamRef.current = null;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camRef.current.k = Math.max(0.35, Math.min(2.6, camRef.current.k * factor));
  };

  const zoomBy = (factor: number) => {
    const current = targetCamRef.current || camRef.current;
    targetCamRef.current = {
      x: current.x,
      y: current.y,
      k: Math.max(0.35, Math.min(2.6, current.k * factor)),
    };
  };

  const resetView = () => {
    targetCamRef.current = { x: 0, y: 0, k: defaultZoom };
    alphaRef.current = 0.7;
  };

  const replayLayout = () => {
    setReplaySeed((s) => s + 1);
    targetCamRef.current = { x: 0, y: 0, k: defaultZoom };
  };

  const hoveredNodeData = useMemo(() => {
    if (!hoveredId) return null;
    return simNodesRef.current.find((n) => n.id === hoveredId) || null;
  }, [hoveredId]);

  const someHidden = presentTypes.some((p) => !activeTypeSet.has(p.type));

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden border border-[#E3E7ED] bg-[#FAFBFD] rounded-xl select-none"
      style={{ height, boxShadow: 'var(--shadow-card)' }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current.mode = 'none';
          setHoveredId(null);
        }}
        onWheel={handleWheel}
        className={`w-full h-full block ${hoveredId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
      />

      {/* Top-Left Live Metrics & Layout Mode Toggle */}
      <div className="absolute left-3 top-3 flex flex-wrap items-center gap-2">
        <div className="pointer-events-none bg-white/92 backdrop-blur-sm border border-[#E3E7ED] rounded-lg px-2.5 py-1.5 text-[11px] text-[#5A6577] tabular-nums">
          节点 <span className="font-medium text-[#111827]">{filtered.nodes.length}</span>
          {' · '}关系 <span className="font-medium text-[#111827]">{filtered.edges.length}</span>
          {highlightEdgeSet.size > 0 && (
            <span className="text-[#9E4B2F] font-medium">
              {' · '}高亮路径 {highlightEdgeSet.size}
            </span>
          )}
        </div>

        <div className="inline-flex items-center p-0.5 bg-white/92 backdrop-blur-sm border border-[#E3E7ED] rounded-lg text-[11px]">
          <button
            type="button"
            onClick={() => {
              setLayoutMode('hierarchical');
              setReplaySeed((s) => s + 1);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
              layoutMode === 'hierarchical'
                ? 'bg-[#EEF3F9] text-[#2B4C7E] font-medium'
                : 'text-[#697586] hover:text-[#111827]'
            }`}
            title="切换为层级力导向布局"
          >
            <Layers className="w-3 h-3" />
            层级
          </button>
          <button
            type="button"
            onClick={() => {
              setLayoutMode('force');
              setReplaySeed((s) => s + 1);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
              layoutMode === 'force'
                ? 'bg-[#EEF3F9] text-[#2B4C7E] font-medium'
                : 'text-[#697586] hover:text-[#111827]'
            }`}
            title="切换为自由聚簇力导向布局"
          >
            <GitFork className="w-3 h-3" />
            力导
          </button>
        </div>
      </div>

      {/* Top-Right Compact Interaction Hint */}
      {!compact && (
        <div className="pointer-events-none absolute right-3 top-3 hidden md:block bg-white/88 backdrop-blur-sm border border-[#E3E7ED] rounded-lg px-2.5 py-1.5 text-[11px] text-[#697586]">
          点击下方图例可显隐节点 · 悬停高亮同类 · 拖拽节点重排
        </div>
      )}

      {/* Subtle Floating Hover Card */}
      {hoveredNodeData && hoveredPosRef.current && (
        <div
          className="pointer-events-none absolute z-20 bg-white/96 backdrop-blur-md border border-[#DCE1E9] rounded-lg px-3 py-2 text-[11.5px] max-w-[220px]"
          style={{
            left: Math.min(size.width - 232, Math.max(12, hoveredPosRef.current.sx + 16)),
            top: Math.max(46, Math.min(height - 96, hoveredPosRef.current.sy - 20)),
            boxShadow: 'var(--shadow-float)',
          }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[10.5px] font-medium"
              style={{ color: ENTITY_META[hoveredNodeData.type].color }}
            >
              {ENTITY_META[hoveredNodeData.type].label}
            </span>
            <span className="text-[10.5px] text-[#697586] tabular-nums">
              度 {hoveredNodeData.degree}
            </span>
          </div>
          <div className="font-semibold text-[#111827] truncate mt-0.5">
            {hoveredNodeData.name}
          </div>
          <div className="text-[10.5px] text-[#5A6577] tabular-nums mt-0.5">
            {[
              hoveredNodeData.year ? `${hoveredNodeData.year}` : null,
              hoveredNodeData.rating ? `${hoveredNodeData.rating.toFixed(1)} 分` : null,
              hoveredNodeData.country || hoveredNodeData.role || null,
            ]
              .filter(Boolean)
              .join(' · ') || '语义关联节点'}
          </div>
        </div>
      )}

      {/* Interactive Entity Type Legend & Filter Switches */}
      <div className="absolute left-3 right-3 sm:right-auto bottom-3 flex flex-wrap items-center gap-1 bg-white/94 backdrop-blur-sm border border-[#E3E7ED] rounded-lg px-2 py-1.5 text-[11px] max-w-[calc(100%-156px)]"
        style={{ boxShadow: '0 2px 10px -4px rgba(15, 23, 42, 0.08)' }}
      >
        {presentTypes.map(({ type, count }) => {
          const meta = ENTITY_META[type];
          const active = activeTypeSet.has(type);
          const isShapeSquare = type === 'Genre' || type === 'Era';
          const isDiamond = type === 'Theme' || type === 'Mood';
          return (
            <button
              key={type}
              type="button"
              onClick={() => handleLegendToggle(type)}
              onMouseEnter={() => active && setHoveredLegendType(type)}
              onMouseLeave={() => setHoveredLegendType(null)}
              title={active ? `点击隐藏「${meta.label}」节点` : `点击显示「${meta.label}」节点`}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                active
                  ? hoveredLegendType === type
                    ? 'bg-[#EEF3F9] text-[#111827]'
                    : 'text-[#334155] hover:bg-[#F3F5F8]'
                  : 'text-[#9AA4B2] line-through hover:bg-[#F3F5F8] hover:text-[#697586]'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 shrink-0 border-2 bg-white transition-opacity ${
                  isDiamond
                    ? 'rotate-45 rounded-[1px]'
                    : isShapeSquare
                      ? 'rounded-[3px]'
                      : 'rounded-full'
                } ${active ? 'opacity-100' : 'opacity-35'}`}
                style={{ borderColor: meta.color }}
                aria-hidden="true"
              />
              <span>{meta.label}</span>
              <span className="font-mono text-[10px] text-[#697586] tabular-nums">{count}</span>
            </button>
          );
        })}

        {presentTypes.length > 3 && (
          <div className="flex items-center gap-1 pl-1 ml-0.5 border-l border-[#E3E7ED]">
            {someHidden ? (
              <button
                type="button"
                onClick={handleShowAllTypes}
                className="px-1.5 py-0.5 text-[10.5px] font-medium text-[#2B4C7E] hover:underline whitespace-nowrap"
              >
                全显
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFocusCoreTypes}
                className="px-1.5 py-0.5 text-[10.5px] text-[#5A6577] hover:text-[#111827] hover:underline whitespace-nowrap"
              >
                核心域
              </button>
            )}
          </div>
        )}
      </div>

      {/* Camera & Replay Animation Controls */}
      <div
        className="absolute right-3 bottom-3 flex items-center gap-0.5 bg-white/94 backdrop-blur-sm border border-[#E3E7ED] rounded-lg p-1"
        style={{ boxShadow: '0 2px 10px -4px rgba(15, 23, 42, 0.08)' }}
      >
        <button
          type="button"
          onClick={replayLayout}
          title="重播层级力导向动画"
          className="p-1.5 text-[#4B5565] hover:text-[#2B4C7E] hover:bg-[#EEF3F9] rounded-md transition-colors"
        >
          <Play className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.18)}
          title="放大图谱"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded-md transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.84)}
          title="缩小图谱"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded-md transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="重置视角"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded-md transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
