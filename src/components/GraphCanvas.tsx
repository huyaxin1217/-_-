import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EntityNode, EntityType, KnowledgeGraphData, RelationEdge } from '../types/kg';
import { ENTITY_META, RELATION_META } from '../lib/constants';
import { Focus, Layers, Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';
import { GraphNodePopover } from './GraphNodePopover';

interface GraphCanvasProps {
  data: KnowledgeGraphData;
  visibleTypes?: EntityType[];
  selectedNodeId?: string | null;
  highlightNodeIds?: string[];
  highlightEdgeIds?: string[];
  height?: number;
  compact?: boolean;
  showNodeCard?: boolean;
  onSelectNode?: (node: EntityNode | null) => void;
}

interface SimNode extends EntityNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
}

interface CamState {
  x: number;
  y: number;
  k: number;
}

interface PlacedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function quadPoint(
  p0x: number,
  p0y: number,
  cpx: number,
  cpy: number,
  p1x: number,
  p1y: number,
  t: number
) {
  const mt = 1 - t;
  return {
    x: mt * mt * p0x + 2 * mt * t * cpx + t * t * p1x,
    y: mt * mt * p0y + 2 * mt * t * cpy + t * t * p1y,
  };
}

function quadTangent(
  p0x: number,
  p0y: number,
  cpx: number,
  cpy: number,
  p1x: number,
  p1y: number,
  t: number
) {
  return {
    dx: 2 * (1 - t) * (cpx - p0x) + 2 * t * (p1x - cpx),
    dy: 2 * (1 - t) * (cpy - p0y) + 2 * t * (p1y - cpy),
  };
}

function computeControlPoint(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  curvature: number
) {
  const mx = (sx + tx) / 2;
  const my = (sy + ty) / 2;
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const offset = Math.min(36, Math.max(8, len * 0.14)) * curvature;
  return { cpx: mx + nx * offset, cpy: my + ny * offset };
}

function rectsOverlap(a: PlacedRect, b: PlacedRect, pad = 2) {
  return !(
    a.x2 + pad < b.x1 ||
    a.x1 - pad > b.x2 ||
    a.y2 + pad < b.y1 ||
    a.y1 - pad > b.y2
  );
}

function hashCurvature(edgeId: string, pairIdx: number, pairCount: number): number {
  if (pairCount > 1) {
    const step = 1.05;
    return (pairIdx - (pairCount - 1) / 2) * step;
  }
  let h = 0;
  for (let i = 0; i < edgeId.length; i++) {
    h = (h * 31 + edgeId.charCodeAt(i)) | 0;
  }
  return h % 2 === 0 ? 0.55 : -0.55;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  data,
  visibleTypes,
  selectedNodeId = null,
  highlightNodeIds = [],
  highlightEdgeIds = [],
  height = 520,
  compact = false,
  showNodeCard = true,
  onSelectNode,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [cardDismissedForId, setCardDismissedForId] = useState<string | null>(null);
  const [localFocusMode, setLocalFocusMode] = useState(false);
  const [mobileLegendOpen, setMobileLegendOpen] = useState(false);
  const [size, setSize] = useState({ width: 880, height });

  const isSelectionControlled = onSelectNode !== undefined;
  const activeSelectedId = isSelectionControlled ? selectedNodeId : internalSelectedId;
  const prefersReducedMotion = useRef(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      prefersReducedMotion.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  }, []);

  useEffect(() => {
    // Re-open the floating card when parent selects a different node externally
    if (selectedNodeId && selectedNodeId !== cardDismissedForId) {
      setCardDismissedForId(null);
    }
  }, [selectedNodeId, cardDismissedForId]);

  const activeSelectedNode = useMemo(() => {
    if (!activeSelectedId) return null;
    if (cardDismissedForId === activeSelectedId) return null;
    return data.nodes.find((n) => n.id === activeSelectedId) || null;
  }, [activeSelectedId, cardDismissedForId, data.nodes]);

  // Camera transform & smooth easing target
  const camRef = useRef<CamState>({ x: 0, y: 0, k: compact ? 0.9 : 0.86 });
  const targetCamRef = useRef<CamState | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<RelationEdge[]>([]);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    camK: number;
    midWorldX: number;
    midWorldY: number;
  } | null>(null);
  const dragRef = useRef<{
    mode: 'none' | 'node' | 'pan';
    nodeId?: string;
    startX: number;
    startY: number;
    origCamX: number;
    origCamY: number;
    moved: boolean;
    pointerType: string;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    origCamX: 0,
    origCamY: 0,
    moved: false,
    pointerType: 'mouse',
  });
  const frameRef = useRef<number | null>(null);
  const alphaRef = useRef<number>(1.0);
  const lastAutoFitKeyRef = useRef<string>('');
  const lastExternalFocusRef = useRef<string | null>(null);

  const highlightNodeSet = useMemo(() => new Set(highlightNodeIds), [highlightNodeIds]);
  const highlightEdgeSet = useMemo(() => new Set(highlightEdgeIds), [highlightEdgeIds]);
  const hasPathHighlight = highlightNodeSet.size > 0 || highlightEdgeSet.size > 0;
  const canLocalFocus = hasPathHighlight || Boolean(activeSelectedId);

  // Turn off local focus gracefully when nothing is selected or highlighted
  useEffect(() => {
    if (!canLocalFocus && localFocusMode) {
      setLocalFocusMode(false);
    }
  }, [canLocalFocus, localFocusMode]);

  // Base type filter
  const baseFiltered = useMemo(() => {
    const allowed = visibleTypes ? new Set(visibleTypes) : null;
    const nodes = data.nodes.filter((n) => (!allowed ? true : allowed.has(n.type)));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = data.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    return { nodes, edges };
  }, [data, visibleTypes]);

  // Local subgraph filter (1-2 hop neighborhood or highlighted path only)
  const filtered = useMemo(() => {
    if (!localFocusMode || !canLocalFocus) return baseFiltered;

    if (hasPathHighlight) {
      const keepIds = new Set(highlightNodeIds);
      const edges = baseFiltered.edges.filter(
        (e) => highlightEdgeSet.has(e.id) || (keepIds.has(e.source) && keepIds.has(e.target))
      );
      const nodes = baseFiltered.nodes.filter((n) => keepIds.has(n.id));
      return { nodes, edges };
    }

    if (activeSelectedId) {
      const hop1 = new Set<string>([activeSelectedId]);
      for (const e of baseFiltered.edges) {
        if (e.source === activeSelectedId) hop1.add(e.target);
        if (e.target === activeSelectedId) hop1.add(e.source);
      }
      const keepIds = new Set(hop1);
      // Include selective 2-hop neighbors if neighborhood is compact enough
      if (hop1.size <= 10) {
        for (const e of baseFiltered.edges) {
          if (keepIds.size >= 22) break;
          if (hop1.has(e.source)) keepIds.add(e.target);
          else if (hop1.has(e.target)) keepIds.add(e.source);
        }
      }
      const nodes = baseFiltered.nodes.filter((n) => keepIds.has(n.id));
      const nodeIds = new Set(nodes.map((n) => n.id));
      const edges = baseFiltered.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
      return { nodes, edges };
    }

    return baseFiltered;
  }, [baseFiltered, localFocusMode, canLocalFocus, hasPathHighlight, highlightNodeIds, highlightEdgeSet, activeSelectedId]);

  // Parallel edge curve mapping so multiple edges between same pair fan out gracefully
  const edgeCurveMap = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const e of filtered.edges) {
      const key = e.source < e.target ? `${e.source}::${e.target}` : `${e.target}::${e.source}`;
      const list = groups.get(key) || [];
      list.push(e.id);
      groups.set(key, list);
    }
    const out = new Map<string, number>();
    for (const list of groups.values()) {
      list.forEach((id, idx) => {
        out.set(id, hashCurvature(id, idx, list.length));
      });
    }
    return out;
  }, [filtered.edges]);

  // Observe container size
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

  // Initialize radial-clustered layout by domain
  useEffect(() => {
    const degMap = new Map<string, number>();
    for (const e of filtered.edges) {
      degMap.set(e.source, (degMap.get(e.source) || 0) + 1);
      degMap.set(e.target, (degMap.get(e.target) || 0) + 1);
    }

    const typeGroups: Record<EntityType, { cx: number; cy: number; r: number }> = {
      Movie: { cx: 0, cy: 0, r: compact ? 115 : 160 },
      Book: { cx: compact ? -205 : -295, cy: -25, r: compact ? 90 : 122 },
      Music: { cx: compact ? 205 : 295, cy: -25, r: compact ? 85 : 118 },
      Person: { cx: 0, cy: compact ? -175 : -230, r: compact ? 120 : 178 },
      Theme: { cx: 0, cy: compact ? 165 : 228, r: compact ? 95 : 132 },
      Genre: { cx: compact ? -185 : -260, cy: compact ? 150 : 205, r: compact ? 68 : 88 },
      Mood: { cx: compact ? 185 : 260, cy: compact ? 150 : 205, r: compact ? 64 : 84 },
      Era: { cx: 0, cy: compact ? 240 : 320, r: 72 },
    };

    const grouped: Partial<Record<EntityType, EntityNode[]>> = {};
    for (const n of filtered.nodes) {
      if (!grouped[n.type]) grouped[n.type] = [];
      grouped[n.type]!.push(n);
    }

    const existingPos = new Map<string, { x: number; y: number }>();
    for (const prev of simNodesRef.current) {
      existingPos.set(prev.id, { x: prev.x, y: prev.y });
    }

    const nextNodes: SimNode[] = [];
    for (const [typeKey, group] of Object.entries(grouped)) {
      const cfg = typeGroups[typeKey as EntityType] || { cx: 0, cy: 0, r: 120 };
      const count = group.length;
      group.forEach((n, idx) => {
        const prev = existingPos.get(n.id);
        const angle = (idx / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
        const ring = count > 14 ? (idx % 2 === 0 ? cfg.r : cfg.r * 0.56) : cfg.r;
        nextNodes.push({
          ...n,
          x: prev ? prev.x : cfg.cx + Math.cos(angle) * ring,
          y: prev ? prev.y : cfg.cy + Math.sin(angle) * ring,
          vx: 0,
          vy: 0,
          degree: degMap.get(n.id) || 0,
        });
      });
    }

    simNodesRef.current = nextNodes;
    simEdgesRef.current = filtered.edges;
    alphaRef.current = 0.85;
  }, [filtered, compact]);

  // Smoothly fit a set of node IDs into the visible viewport
  const fitNodes = useCallback(
    (ids: string[], maxZoom = 1.42) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const targets = simNodesRef.current.filter((n) => idSet.has(n.id));
      if (targets.length === 0) return;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const n of targets) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
      }
      const isMobile = size.width < 640;
      const hasCard = showNodeCard && Boolean(activeSelectedNode);
      const reserveRight = !isMobile && hasCard ? (compact ? 270 : 306) : 0;
      const reserveBottom = isMobile && hasCard ? size.height * 0.44 : 0;

      const availW = Math.max(160, size.width - reserveRight - 104);
      const availH = Math.max(140, size.height - reserveBottom - 116);
      const spanW = Math.max(140, maxX - minX + 90);
      const spanH = Math.max(120, maxY - minY + 90);
      const k = Math.max(0.45, Math.min(maxZoom, Math.min(availW / spanW, availH / spanH)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;

      targetCamRef.current = {
        x: -cx * k - reserveRight / 2,
        y: -cy * k - reserveBottom / 2,
        k,
      };
    },
    [size.width, size.height, showNodeCard, activeSelectedNode, compact]
  );

  // Smoothly fly camera to focus a single node (respecting right card on desktop / bottom sheet on mobile)
  const flyToNode = useCallback(
    (nodeId: string, zoom?: number) => {
      const target = simNodesRef.current.find((n) => n.id === nodeId);
      if (!target) return;
      const isMobile = size.width < 640;
      const nextK = Math.max(0.65, Math.min(1.6, zoom ?? Math.max(camRef.current.k, isMobile ? 1.05 : 1.02)));
      const offsetX = !isMobile && showNodeCard ? (compact ? -110 : -132) : 0;
      const offsetY = isMobile && showNodeCard ? -Math.min(105, size.height * 0.21) : 0;
      targetCamRef.current = {
        x: -target.x * nextK + offsetX,
        y: -target.y * nextK + offsetY,
        k: nextK,
      };
    },
    [size.width, size.height, showNodeCard, compact]
  );

  // Auto-fit viewport whenever a new path highlight arrives
  useEffect(() => {
    const key = highlightNodeIds.join('|');
    if (!key) {
      lastAutoFitKeyRef.current = '';
      return;
    }
    if (key === lastAutoFitKeyRef.current) return;
    lastAutoFitKeyRef.current = key;
    const timer = window.setTimeout(() => {
      fitNodes(highlightNodeIds, 1.38);
    }, 90);
    return () => window.clearTimeout(timer);
  }, [highlightNodeIds, fitNodes]);

  // Smoothly fly when parent externally changes selectedNodeId (e.g., clicking Path Step Timeline)
  useEffect(() => {
    if (!selectedNodeId) {
      lastExternalFocusRef.current = null;
      return;
    }
    if (selectedNodeId === lastExternalFocusRef.current) return;
    lastExternalFocusRef.current = selectedNodeId;
    const timer = window.setTimeout(() => {
      flyToNode(selectedNodeId);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [selectedNodeId, flyToNode]);

  // Physics + Apple-style Canvas Render loop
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

    const stepPhysics = () => {
      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const alpha = alphaRef.current;
      if (alpha < 0.012 || nodes.length === 0) return;

      const nodeIdx = new Map<string, SimNode>();
      for (const n of nodes) nodeIdx.set(n.id, n);

      const repulsion = localFocusMode ? 3200 : compact ? 1650 : 2350;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        a.vx += -a.x * (localFocusMode ? 0.008 : 0.0042) * alpha;
        a.vy += -a.y * (localFocusMode ? 0.008 : 0.0042) * alpha;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 1) {
            dx = 0.5;
            dy = 0.5;
            distSq = 1;
          }
          if (distSq > 110000) continue;
          const force = (repulsion / distSq) * alpha;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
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
        const ideal = localFocusMode
          ? 122
          : RELATION_META[e.type]?.isCrossDomain
            ? 138
            : 100;
        const pull = (dist - ideal) * 0.019 * alpha;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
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
        n.vx *= 0.78;
        n.vy *= 0.78;
        n.x += Math.max(-18, Math.min(18, n.vx));
        n.y += Math.max(-18, Math.min(18, n.vy));
      }

      alphaRef.current *= 0.962;
    };

    const stepCamera = () => {
      const target = targetCamRef.current;
      if (!target) return;
      const cam = camRef.current;
      const ease = prefersReducedMotion.current ? 1 : 0.14;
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

    const draw = (now: number) => {
      stepPhysics();
      stepCamera();

      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const nodeMap = new Map<string, SimNode>();
      for (const n of nodes) nodeMap.set(n.id, n);

      const nodeRadius = (n: SimNode) => {
        const base = compact ? ENTITY_META[n.type].radius * 0.84 : ENTITY_META[n.type].radius;
        return Math.min(22, base + Math.min(5, n.degree * 0.25));
      };

      const focusId = hoveredId || activeSelectedId;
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

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size.width, size.height);

      // Apple light canvas surface + subtle radial spotlight
      ctx.fillStyle = '#F5F5F7';
      ctx.fillRect(0, 0, size.width, size.height);
      const bgGlow = ctx.createRadialGradient(
        size.width / 2,
        size.height / 2,
        24,
        size.width / 2,
        size.height / 2,
        Math.max(size.width, size.height) * 0.65
      );
      bgGlow.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
      bgGlow.addColorStop(1, 'rgba(245, 245, 247, 0)');
      ctx.fillStyle = bgGlow;
      ctx.fillRect(0, 0, size.width, size.height);

      // Restrained architectural dot grid
      const cam = camRef.current;
      const gridStep = 28 * cam.k;
      if (gridStep >= 13) {
        ctx.fillStyle = 'rgba(29, 29, 31, 0.085)';
        const offX = ((size.width / 2 + cam.x) % gridStep + gridStep) % gridStep;
        const offY = ((size.height / 2 + cam.y) % gridStep + gridStep) % gridStep;
        for (let gx = offX; gx < size.width; gx += gridStep) {
          for (let gy = offY; gy < size.height; gy += gridStep) {
            ctx.beginPath();
            ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.translate(size.width / 2 + cam.x, size.height / 2 + cam.y);
      ctx.scale(cam.k, cam.k);

      // Collect edge label jobs to draw cleanly AFTER edges (above curves)
      const edgeLabels: Array<{
        x: number;
        y: number;
        text: string;
        color: string;
        borderColor: string;
      }> = [];

      // 1. Draw curved Bezier edges (background first, highlighted on top)
      const normalEdges: RelationEdge[] = [];
      const activeEdges: RelationEdge[] = [];
      for (const e of edges) {
        if (highlightEdgeSet.has(e.id) || focusEdgeSet.has(e.id)) activeEdges.push(e);
        else normalEdges.push(e);
      }

      const renderEdgeList = (list: RelationEdge[]) => {
        for (const e of list) {
          const s = nodeMap.get(e.source);
          const t = nodeMap.get(e.target);
          if (!s || !t) continue;

          const isHighlightedEdge = highlightEdgeSet.has(e.id);
          const isFocusEdge = focusEdgeSet.has(e.id);
          const isDimmed =
            (hasPathHighlight && !isHighlightedEdge) ||
            (Boolean(focusId) && !hasPathHighlight && !isFocusEdge);

          const curvature = edgeCurveMap.get(e.id) ?? 0.55;
          const { cpx, cpy } = computeControlPoint(s.x, s.y, t.x, t.y, curvature);

          // Soft ambient outer glow on highlighted path edges
          if (isHighlightedEdge) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(s.x, s.y);
            ctx.quadraticCurveTo(cpx, cpy, t.x, t.y);
            ctx.strokeStyle = 'rgba(217, 83, 47, 0.22)';
            ctx.lineWidth = 7.5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          } else if (isFocusEdge && !hasPathHighlight) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(s.x, s.y);
            ctx.quadraticCurveTo(cpx, cpy, t.x, t.y);
            ctx.strokeStyle = 'rgba(0, 113, 227, 0.16)';
            ctx.lineWidth = 5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.quadraticCurveTo(cpx, cpy, t.x, t.y);
          ctx.lineCap = 'round';

          if (isHighlightedEdge) {
            ctx.strokeStyle = '#D9532F';
            ctx.lineWidth = 2.6;
            ctx.globalAlpha = 0.96;
          } else if (isFocusEdge) {
            ctx.strokeStyle = '#0071E3';
            ctx.lineWidth = 1.9;
            ctx.globalAlpha = 0.88;
          } else if (e.type === 'ADAPTED_FROM') {
            ctx.strokeStyle = '#1E6B52';
            ctx.lineWidth = 1.35;
            ctx.globalAlpha = isDimmed ? 0.06 : 0.42;
          } else if (e.type === 'HAS_SOUNDTRACK') {
            ctx.strokeStyle = '#9E4B2F';
            ctx.lineWidth = 1.35;
            ctx.globalAlpha = isDimmed ? 0.06 : 0.42;
          } else {
            ctx.strokeStyle = '#8E8E93';
            ctx.lineWidth = 0.95;
            ctx.globalAlpha = isDimmed ? 0.05 : 0.22;
          }
          ctx.stroke();
          ctx.restore();

          // Directional arrowhead & flowing light pulse on highlighted / focused edges
          if (isHighlightedEdge || (isFocusEdge && !hasPathHighlight)) {
            const tr = nodeRadius(t);
            const approxLen = Math.hypot(t.x - s.x, t.y - s.y) || 1;
            const arrowT = Math.max(0.2, Math.min(0.92, 1 - (tr + 8) / approxLen));
            const ap = quadPoint(s.x, s.y, cpx, cpy, t.x, t.y, arrowT);
            const tan = quadTangent(s.x, s.y, cpx, cpy, t.x, t.y, arrowT);
            const angle = Math.atan2(tan.dy, tan.dx);
            const headLen = isHighlightedEdge ? 8 : 6.5;

            ctx.save();
            ctx.translate(ap.x, ap.y);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(-headLen, -headLen * 0.56);
            ctx.lineTo(-headLen * 0.72, 0);
            ctx.lineTo(-headLen, headLen * 0.56);
            ctx.closePath();
            ctx.fillStyle = isHighlightedEdge ? '#D9532F' : '#0071E3';
            ctx.globalAlpha = isHighlightedEdge ? 0.96 : 0.86;
            ctx.fill();
            ctx.restore();

            // Flowing light-pulse particle along active path
            if (!prefersReducedMotion.current) {
              const speed = isHighlightedEdge ? 0.00055 : 0.00042;
              const phase = ((now * speed + (isHighlightedEdge ? 0 : 0.35)) % 1 + 1) % 1;
              const pt = quadPoint(s.x, s.y, cpx, cpy, t.x, t.y, phase);
              const pulseColor = isHighlightedEdge ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.9)';
              const haloColor = isHighlightedEdge ? 'rgba(217, 83, 47, 0.55)' : 'rgba(0, 113, 227, 0.48)';

              ctx.save();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, isHighlightedEdge ? 5.2 : 3.8, 0, Math.PI * 2);
              ctx.fillStyle = haloColor;
              ctx.fill();
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, isHighlightedEdge ? 2.4 : 1.8, 0, Math.PI * 2);
              ctx.fillStyle = pulseColor;
              ctx.fill();
              ctx.restore();
            }
          }

          // Queue rounded pill relation labels for active edges
          if (
            isHighlightedEdge ||
            (isFocusEdge && !hasPathHighlight && (localFocusMode || !compact || focusId === activeSelectedId))
          ) {
            const mp = quadPoint(s.x, s.y, cpx, cpy, t.x, t.y, 0.5);
            const label = RELATION_META[e.type]?.label || e.type;
            edgeLabels.push({
              x: mp.x,
              y: mp.y,
              text: label,
              color: isHighlightedEdge ? '#B83D1D' : '#0066CC',
              borderColor: isHighlightedEdge ? 'rgba(217, 83, 47, 0.28)' : 'rgba(0, 113, 227, 0.22)',
            });
          }
        }
      };

      renderEdgeList(normalEdges);
      renderEdgeList(activeEdges);

      // 2. Draw porcelain double-ring nodes
      const labelCandidates: Array<{
        n: SimNode;
        r: number;
        priority: number;
        isStrong: boolean;
      }> = [];

      for (const n of nodes) {
        const meta = ENTITY_META[n.type];
        const r = nodeRadius(n);
        const isSelected = n.id === activeSelectedId;
        const isHovered = n.id === hoveredId;
        const isPathNode = highlightNodeSet.has(n.id);
        const isDimmed =
          (hasPathHighlight && !isPathNode) ||
          (Boolean(focusId) && !hasPathHighlight && !neighborSet.has(n.id));

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.16 : 1;

        // Ambient selection / path breathing halo
        if (isSelected || isHovered || isPathNode) {
          const pulse = prefersReducedMotion.current
            ? 0
            : Math.sin(now * 0.004) * 1.4;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 6.5 + (isSelected ? pulse : 0), 0, Math.PI * 2);
          ctx.fillStyle = isPathNode
            ? 'rgba(217, 83, 47, 0.16)'
            : 'rgba(0, 113, 227, 0.16)';
          ctx.fill();
        }

        // Porcelain surface with soft Apple drop shadow
        ctx.shadowColor = isSelected || isPathNode
          ? isPathNode
            ? 'rgba(217, 83, 47, 0.28)'
            : 'rgba(0, 113, 227, 0.28)'
          : 'rgba(0, 0, 0, 0.09)';
        ctx.shadowBlur = isSelected || isPathNode ? 14 : 9;
        ctx.shadowOffsetY = 2;

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isSelected || isPathNode ? meta.color : '#FFFFFF';
        ctx.fill();

        // Clear shadow before crisp rings
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = isSelected ? 2.6 : isPathNode || isHovered ? 2.2 : 1.75;
        ctx.strokeStyle = isSelected ? '#0071E3' : meta.color;
        ctx.stroke();

        // Inner ring / center dot for layered porcelain feel
        if (isSelected || isPathNode) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r - 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(n.x, n.y, Math.max(3.1, r * 0.36), 0, Math.PI * 2);
          ctx.fillStyle = meta.color;
          ctx.fill();
        }

        ctx.restore();

        const shouldAttemptLabel =
          !isDimmed || isSelected || isHovered || isPathNode;
        if (shouldAttemptLabel && (cam.k >= 0.48 || isSelected || isHovered || isPathNode || localFocusMode)) {
          const isPrimary = n.type === 'Movie' || n.type === 'Book' || n.type === 'Music';
          const priority = isSelected
            ? 100
            : isHovered
              ? 95
              : isPathNode
                ? 90
                : neighborSet.has(n.id) && focusId
                  ? 70
                  : (isPrimary ? 40 : 20) + Math.min(18, n.degree);
          labelCandidates.push({
            n,
            r,
            priority,
            isStrong: isSelected || isHovered || isPathNode,
          });
        }
      }

      // 3. Draw rounded frosted edge relation pills
      for (const el of edgeLabels) {
        ctx.save();
        ctx.font = '500 9.5px "Noto Sans SC", -apple-system, sans-serif';
        const tw = ctx.measureText(el.text).width;
        const pw = tw + 11;
        const ph = 16;
        const px = el.x - pw / 2;
        const py = el.y - ph / 2;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.06)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 1;
        drawRoundedRect(ctx, px, py, pw, ph, ph / 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = el.borderColor;
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.fillStyle = el.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(el.text, el.x, el.y + 0.5);
        ctx.restore();
      }

      // 4. Draw anti-overlapping rounded frosted node pill labels
      labelCandidates.sort((a, b) => b.priority - a.priority);
      const placedRects: PlacedRect[] = [];
      for (const item of labelCandidates) {
        const { n, r, isStrong } = item;
        const shortName = n.name.length > 13 ? n.name.slice(0, 12) + '…' : n.name;
        ctx.font = isStrong
          ? '600 11px "Noto Sans SC", -apple-system, sans-serif'
          : '500 10.2px "Noto Sans SC", -apple-system, sans-serif';
        const tw = ctx.measureText(shortName).width;
        const pw = tw + 12;
        const ph = isStrong ? 19 : 17;
        const px = n.x - pw / 2;
        const py = n.y + r + 5;
        const rect: PlacedRect = { x1: px, y1: py, x2: px + pw, y2: py + ph };

        // High-priority labels always win; low-priority labels skip if overlapping
        if (!isStrong && placedRects.some((existing) => rectsOverlap(existing, rect, 2))) {
          continue;
        }
        placedRects.push(rect);

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.05)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 1;
        drawRoundedRect(ctx, px, py, pw, ph, ph / 2);
        ctx.fillStyle = isStrong ? 'rgba(255, 255, 255, 0.96)' : 'rgba(255, 255, 255, 0.86)';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = isStrong
          ? n.id === activeSelectedId
            ? 'rgba(0, 113, 227, 0.35)'
            : 'rgba(217, 83, 47, 0.32)'
          : 'rgba(0, 0, 0, 0.06)';
        ctx.lineWidth = isStrong ? 1 : 0.7;
        ctx.stroke();

        ctx.fillStyle = isStrong ? '#1D1D1F' : '#3A3A3C';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortName, n.x, py + ph / 2 + 0.5);
        ctx.restore();
      }

      ctx.restore();
      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [size, activeSelectedId, hoveredId, highlightNodeSet, highlightEdgeSet, hasPathHighlight, compact, edgeCurveMap, localFocusMode]);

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

  const hitTest = (wx: number, wy: number, pointerType: string): SimNode | null => {
    const nodes = simNodesRef.current;
    const pad = pointerType === 'touch' ? 18 : 7;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const baseR = compact ? ENTITY_META[n.type].radius * 0.85 : ENTITY_META[n.type].radius;
      const r = baseR + pad;
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    targetCamRef.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Start two-finger pinch-to-zoom when second finger touches down
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const worldMid = screenToWorld(midX, midY);
      pinchRef.current = {
        dist,
        camK: camRef.current.k,
        midWorldX: worldMid.x,
        midWorldY: worldMid.y,
      };
      dragRef.current.mode = 'none';
      dragRef.current.moved = true;
      return;
    }

    const { x, y } = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(x, y, e.pointerType);
    if (hit) {
      dragRef.current = {
        mode: 'node',
        nodeId: hit.id,
        startX: e.clientX,
        startY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
        pointerType: e.pointerType,
      };
    } else {
      dragRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origCamX: camRef.current.x,
        origCamY: camRef.current.y,
        moved: false,
        pointerType: e.pointerType,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Pinch-to-zoom anchored at midpoint
    if (activePointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const rect = canvasRef.current!.getBoundingClientRect();
      const sx = midX - rect.left;
      const sy = midY - rect.top;

      const nextK = Math.max(0.35, Math.min(2.6, pinchRef.current.camK * (dist / pinchRef.current.dist)));
      camRef.current.k = nextK;
      camRef.current.x = sx - size.width / 2 - pinchRef.current.midWorldX * nextK;
      camRef.current.y = sy - size.height / 2 - pinchRef.current.midWorldY * nextK;
      return;
    }

    const d = dragRef.current;
    if (d.mode === 'none') {
      if (e.pointerType !== 'touch') {
        const { x, y } = screenToWorld(e.clientX, e.clientY);
        const hit = hitTest(x, y, e.pointerType);
        setHoveredId(hit ? hit.id : null);
      }
      return;
    }

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    const moveThreshold = d.pointerType === 'touch' ? 7 : 3;
    if (Math.abs(dx) > moveThreshold || Math.abs(dy) > moveThreshold) d.moved = true;

    if (d.mode === 'pan') {
      camRef.current.x = d.origCamX + dx;
      camRef.current.y = d.origCamY + dy;
    } else if (d.mode === 'node' && d.nodeId && d.moved) {
      const world = screenToWorld(e.clientX, e.clientY);
      const target = simNodesRef.current.find((n) => n.id === d.nodeId);
      if (target) {
        target.x = world.x;
        target.y = world.y;
        alphaRef.current = Math.max(alphaRef.current, 0.25);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasPinching = pinchRef.current !== null;
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (wasPinching) {
      dragRef.current.mode = 'none';
      return;
    }

    const d = dragRef.current;
    if (!d.moved) {
      const { x, y } = screenToWorld(e.clientX, e.clientY);
      const hit = hitTest(x, y, e.pointerType);
      const nextNode = hit ? data.nodes.find((n) => n.id === hit.id) || null : null;
      setCardDismissedForId(null);
      setMobileLegendOpen(false);
      if (isSelectionControlled && onSelectNode) {
        onSelectNode(nextNode);
      } else {
        setInternalSelectedId(nextNode ? nextNode.id : null);
      }
      if (nextNode) {
        flyToNode(nextNode.id);
      }
    }
    dragRef.current.mode = 'none';
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) pinchRef.current = null;
    dragRef.current.mode = 'none';
  };

  const handleCloseCard = () => {
    if (activeSelectedId) setCardDismissedForId(activeSelectedId);
    if (isSelectionControlled && onSelectNode) {
      onSelectNode(null);
    } else {
      setInternalSelectedId(null);
    }
  };

  const handleFocusRelatedNode = (target: EntityNode) => {
    setCardDismissedForId(null);
    if (isSelectionControlled && onSelectNode) {
      onSelectNode(target);
    } else {
      setInternalSelectedId(target.id);
    }
    flyToNode(target.id);
  };

  const handleToggleLocalFocus = () => {
    setLocalFocusMode((prev) => {
      const next = !prev;
      window.setTimeout(() => {
        if (next && hasPathHighlight) {
          fitNodes(highlightNodeIds, 1.38);
        } else if (next && activeSelectedId) {
          const ids = [activeSelectedId];
          for (const e of baseFiltered.edges) {
            if (e.source === activeSelectedId) ids.push(e.target);
            if (e.target === activeSelectedId) ids.push(e.source);
          }
          fitNodes(ids, 1.25);
        } else {
          targetCamRef.current = { x: 0, y: 0, k: compact ? 0.9 : 0.86 };
        }
      }, 60);
      return next;
    });
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    targetCamRef.current = null;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camRef.current.k = Math.max(0.35, Math.min(2.6, camRef.current.k * factor));
  };

  const zoomBy = (factor: number) => {
    const cam = camRef.current;
    targetCamRef.current = {
      x: cam.x,
      y: cam.y,
      k: Math.max(0.35, Math.min(2.6, cam.k * factor)),
    };
  };

  const resetView = () => {
    if (hasPathHighlight && localFocusMode) {
      fitNodes(highlightNodeIds, 1.38);
    } else {
      targetCamRef.current = { x: 0, y: 0, k: compact ? 0.9 : 0.86 };
    }
    alphaRef.current = 0.55;
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden border border-black/[0.06] bg-[#F5F5F7] rounded-[22px] select-none"
      style={{ height }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => {
          dragRef.current.mode = 'none';
          setHoveredId(null);
        }}
        onWheel={handleWheel}
        className={`w-full h-full block touch-none ${
          hoveredId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Top-left subtle counter pill */}
      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 bg-white/82 backdrop-blur-xl border border-black/[0.06] rounded-full px-3 py-1 text-[11px] text-[#515154] tabular-nums shadow-[0_2px_12px_-6px_rgba(0,0,0,0.12)]">
        <span>节点 {filtered.nodes.length}</span>
        <span aria-hidden="true" className="text-[#AEAEB2]">·</span>
        <span>关系 {filtered.edges.length}</span>
        {highlightEdgeSet.size > 0 && (
          <>
            <span aria-hidden="true" className="text-[#AEAEB2]">·</span>
            <span className="text-[#D9532F] font-medium">路径边 {highlightEdgeSet.size}</span>
          </>
        )}
      </div>

      {/* Top-right focus toggle + desktop interaction hint */}
      <div className="absolute right-3 top-3 flex items-center gap-1.5">
        {canLocalFocus && (
          <button
            type="button"
            onClick={handleToggleLocalFocus}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium backdrop-blur-xl border transition-all shadow-[0_2px_12px_-6px_rgba(0,0,0,0.12)] ${
              localFocusMode
                ? 'bg-[#0071E3] text-white border-[#0071E3] hover:bg-[#0077ED]'
                : 'bg-white/86 text-[#1D1D1F] border-black/[0.08] hover:bg-white'
            }`}
          >
            <Focus className="w-3 h-3" />
            <span>
              {localFocusMode
                ? hasPathHighlight
                  ? '显示全图'
                  : '退出聚焦'
                : hasPathHighlight
                  ? '仅看路径'
                  : '仅看周边'}
            </span>
          </button>
        )}
        {!compact && !activeSelectedNode && (
          <div className="pointer-events-none hidden md:flex items-center gap-1.5 bg-white/82 backdrop-blur-xl border border-black/[0.06] rounded-full px-3 py-1 text-[11px] text-[#6E6E73] shadow-[0_2px_12px_-6px_rgba(0,0,0,0.12)]">
            <Maximize2 className="w-3 h-3" />
            <span>滚轮/双指缩放 · 拖拽平移 · 点击查看详情</span>
          </div>
        )}
      </div>

      {/* Desktop inline frosted legend */}
      <div className="pointer-events-none hidden sm:flex absolute left-3 bottom-3 flex-wrap items-center gap-x-3 gap-y-1 bg-white/84 backdrop-blur-xl border border-black/[0.06] rounded-full px-3.5 py-1.5 text-[11px] text-[#515154] shadow-[0_4px_16px_-8px_rgba(0,0,0,0.14)]">
        {(['Movie', 'Book', 'Music', 'Person', 'Theme', 'Genre'] as EntityType[]).map((t) => (
          <span key={t} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="w-2.5 h-2.5 rounded-full border-2 bg-white"
              style={{ borderColor: ENTITY_META[t].color }}
            />
            {ENTITY_META[t].label}
          </span>
        ))}
      </div>

      {/* Mobile collapsible legend pill (keeps graph clear!) */}
      <div className="sm:hidden absolute left-3 bottom-3 z-20">
        {mobileLegendOpen && (
          <div
            className="mb-2 grid grid-cols-3 gap-x-3 gap-y-1.5 bg-white/90 backdrop-blur-2xl border border-black/[0.08] rounded-[16px] px-3 py-2.5 text-[11px] text-[#1D1D1F]"
            style={{ boxShadow: '0 12px 28px -12px rgba(0,0,0,0.2)' }}
          >
            {(['Movie', 'Book', 'Music', 'Person', 'Theme', 'Genre'] as EntityType[]).map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="w-2.5 h-2.5 rounded-full border-2 bg-white shrink-0"
                  style={{ borderColor: ENTITY_META[t].color }}
                />
                {ENTITY_META[t].label}
              </span>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setMobileLegendOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium backdrop-blur-xl border shadow-[0_4px_16px_-8px_rgba(0,0,0,0.16)] transition-colors ${
            mobileLegendOpen
              ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
              : 'bg-white/88 text-[#1D1D1F] border-black/[0.08]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>图例</span>
        </button>
      </div>

      {/* Camera controls */}
      <div className="absolute right-3 bottom-3 z-20 flex items-center gap-0.5 bg-white/86 backdrop-blur-xl border border-black/[0.06] rounded-full p-1 shadow-[0_4px_16px_-8px_rgba(0,0,0,0.14)]">
        <button
          type="button"
          onClick={() => zoomBy(1.2)}
          title="放大图谱"
          aria-label="放大图谱"
          className="p-1.5 text-[#515154] hover:text-[#1D1D1F] hover:bg-black/[0.05] rounded-full transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.83)}
          title="缩小图谱"
          aria-label="缩小图谱"
          className="p-1.5 text-[#515154] hover:text-[#1D1D1F] hover:bg-black/[0.05] rounded-full transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title={hasPathHighlight ? '聚焦到当前路径' : '重置视角'}
          aria-label={hasPathHighlight ? '聚焦到当前路径' : '重置视角'}
          className="p-1.5 text-[#515154] hover:text-[#1D1D1F] hover:bg-black/[0.05] rounded-full transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Responsive Frosted Node Inspector (Desktop right card / Mobile bottom sheet) */}
      {showNodeCard && (
        <GraphNodePopover
          node={activeSelectedNode}
          data={data}
          compact={compact}
          localFocusActive={localFocusMode}
          onToggleLocalFocus={canLocalFocus ? handleToggleLocalFocus : undefined}
          onClose={handleCloseCard}
          onFocusNode={handleFocusRelatedNode}
        />
      )}
    </div>
  );
};
