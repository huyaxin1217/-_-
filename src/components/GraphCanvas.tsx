import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EntityNode, EntityType, KnowledgeGraphData, RelationEdge } from '../types/kg';
import { ENTITY_META, RELATION_META } from '../lib/constants';
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';

interface GraphCanvasProps {
  data: KnowledgeGraphData;
  visibleTypes?: EntityType[];
  selectedNodeId?: string | null;
  highlightNodeIds?: string[];
  highlightEdgeIds?: string[];
  height?: number;
  compact?: boolean;
  onSelectNode?: (node: EntityNode | null) => void;
}

interface SimNode extends EntityNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  degree: number;
}

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  data,
  visibleTypes,
  selectedNodeId = null,
  highlightNodeIds = [],
  highlightEdgeIds = [],
  height = 520,
  compact = false,
  onSelectNode,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 880, height });

  // Camera transform stored in ref for smooth 60fps pan/zoom without React thrashing
  const camRef = useRef({ x: 0, y: 0, k: compact ? 0.92 : 0.88 });
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<RelationEdge[]>([]);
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

  const highlightNodeSet = useMemo(() => new Set(highlightNodeIds), [highlightNodeIds]);
  const highlightEdgeSet = useMemo(() => new Set(highlightEdgeIds), [highlightEdgeIds]);

  // Filter nodes & edges by visible types
  const filtered = useMemo(() => {
    const allowed = visibleTypes ? new Set(visibleTypes) : null;
    const nodes = data.nodes.filter((n) => (!allowed ? true : allowed.has(n.type)));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = data.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    return { nodes, edges };
  }, [data, visibleTypes]);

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

  // Initialize deterministic radial-clustered layout by domain for clean first impression
  useEffect(() => {
    const degMap = new Map<string, number>();
    for (const e of filtered.edges) {
      degMap.set(e.source, (degMap.get(e.source) || 0) + 1);
      degMap.set(e.target, (degMap.get(e.target) || 0) + 1);
    }

    const typeGroups: Record<EntityType, { cx: number; cy: number; r: number }> = {
      Movie: { cx: 0, cy: 0, r: compact ? 115 : 155 },
      Book: { cx: compact ? -200 : -280, cy: -30, r: compact ? 90 : 120 },
      Music: { cx: compact ? 200 : 280, cy: -30, r: compact ? 85 : 115 },
      Person: { cx: 0, cy: compact ? -170 : -220, r: compact ? 120 : 175 },
      Theme: { cx: 0, cy: compact ? 160 : 220, r: compact ? 95 : 130 },
      Genre: { cx: compact ? -185 : -250, cy: compact ? 145 : 200, r: compact ? 65 : 85 },
      Mood: { cx: compact ? 185 : 250, cy: compact ? 145 : 200, r: compact ? 60 : 80 },
      Era: { cx: compact ? 0 : 0, cy: compact ? 235 : 310, r: 70 },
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

  // Physics + Canvas Render loop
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
      if (alpha < 0.015 || nodes.length === 0) return;

      const nodeIdx = new Map<string, SimNode>();
      for (const n of nodes) nodeIdx.set(n.id, n);

      const repulsion = compact ? 1500 : 2100;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        // Gentle centering force
        a.vx += -a.x * 0.004 * alpha;
        a.vy += -a.y * 0.004 * alpha;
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
          if (distSq > 90000) continue;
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
        const ideal = RELATION_META[e.type]?.isCrossDomain ? 130 : 95;
        const pull = (dist - ideal) * 0.018 * alpha;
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

      alphaRef.current *= 0.965;
    };

    const draw = () => {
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

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size.width, size.height);

      // Subtle architectural dot grid background
      ctx.fillStyle = '#FAFBFD';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.fillStyle = '#E6EAF0';
      const cam = camRef.current;
      const gridStep = 28 * cam.k;
      if (gridStep >= 12) {
        const offX = ((size.width / 2 + cam.x) % gridStep + gridStep) % gridStep;
        const offY = ((size.height / 2 + cam.y) % gridStep + gridStep) % gridStep;
        for (let gx = offX; gx < size.width; gx += gridStep) {
          for (let gy = offY; gy < size.height; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.2, 1.2);
          }
        }
      }

      ctx.translate(size.width / 2 + cam.x, size.height / 2 + cam.y);
      ctx.scale(cam.k, cam.k);

      // Draw edges
      for (const e of edges) {
        const s = nodeMap.get(e.source);
        const t = nodeMap.get(e.target);
        if (!s || !t) continue;

        const isHighlightedEdge = highlightEdgeSet.has(e.id);
        const isFocusEdge = focusEdgeSet.has(e.id);
        const isDimmed = (hasPathHighlight && !isHighlightedEdge) || (focusId && !hasPathHighlight && !isFocusEdge);

        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);

        if (isHighlightedEdge) {
          ctx.strokeStyle = '#9E4B2F';
          ctx.lineWidth = 2.6;
          ctx.globalAlpha = 0.95;
        } else if (isFocusEdge) {
          ctx.strokeStyle = '#2B4C7E';
          ctx.lineWidth = 1.8;
          ctx.globalAlpha = 0.82;
        } else if (e.type === 'ADAPTED_FROM') {
          ctx.strokeStyle = '#1E6B52';
          ctx.lineWidth = 1.3;
          ctx.globalAlpha = isDimmed ? 0.08 : 0.45;
        } else if (e.type === 'HAS_SOUNDTRACK') {
          ctx.strokeStyle = '#9E4B2F';
          ctx.lineWidth = 1.3;
          ctx.globalAlpha = isDimmed ? 0.08 : 0.45;
        } else {
          ctx.strokeStyle = '#94A3B8';
          ctx.lineWidth = 0.9;
          ctx.globalAlpha = isDimmed ? 0.06 : 0.24;
        }
        ctx.stroke();

        // Draw relation label on highlighted or hovered edges
        if (isHighlightedEdge || (isFocusEdge && !compact && focusId === selectedNodeId)) {
          const mx = (s.x + t.x) / 2;
          const my = (s.y + t.y) / 2;
          const label = RELATION_META[e.type]?.label || e.type;
          ctx.globalAlpha = 1;
          ctx.font = '500 10px "Noto Sans SC", sans-serif';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(mx - tw / 2 - 4, my - 7, tw + 8, 14);
          ctx.fillStyle = isHighlightedEdge ? '#9E4B2F' : '#2B4C7E';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, mx, my);
        }
      }

      // Draw nodes
      ctx.globalAlpha = 1;
      for (const n of nodes) {
        const meta = ENTITY_META[n.type];
        const r = Math.min(20, (compact ? meta.radius * 0.82 : meta.radius) + Math.min(4, n.degree * 0.22));
        const isSelected = n.id === selectedNodeId;
        const isHovered = n.id === hoveredId;
        const isPathNode = highlightNodeSet.has(n.id);
        const isDimmed =
          (hasPathHighlight && !isPathNode) ||
          (focusId && !hasPathHighlight && !neighborSet.has(n.id));

        ctx.globalAlpha = isDimmed ? 0.16 : 1;

        if (isSelected || isHovered || isPathNode) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 5, 0, Math.PI * 2);
          ctx.fillStyle = isPathNode ? 'rgba(158, 75, 47, 0.18)' : 'rgba(43, 76, 126, 0.16)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isSelected || isPathNode ? meta.color : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = isSelected || isPathNode || isHovered ? 2.4 : 1.75;
        ctx.strokeStyle = meta.color;
        ctx.stroke();

        // Inner domain dot for crisp non-selected nodes
        if (!isSelected && !isPathNode) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, Math.max(3, r * 0.34), 0, Math.PI * 2);
          ctx.fillStyle = meta.color;
          ctx.fill();
        }

        // Crisp label rendering
        const showLabel =
          !isDimmed ||
          isSelected ||
          isHovered ||
          isPathNode ||
          (!compact && (n.type === 'Movie' || n.type === 'Book' || n.type === 'Music'));

        if (showLabel && (cam.k >= 0.55 || isSelected || isHovered || isPathNode)) {
          const shortName = n.name.length > 12 ? n.name.slice(0, 11) + '…' : n.name;
          ctx.font =
            isSelected || isPathNode || isHovered
              ? '600 11.5px "Noto Sans SC", sans-serif'
              : '500 10.5px "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const ly = n.y + r + 5;
          const tw = ctx.measureText(shortName).width;
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.fillRect(n.x - tw / 2 - 3, ly - 1, tw + 6, 14);
          ctx.fillStyle = isSelected || isPathNode ? '#111827' : '#334155';
          ctx.fillText(shortName, n.x, ly);
        }
      }

      ctx.restore();
      frameRef.current = requestAnimationFrame(draw);
    };

    frameRef.current = requestAnimationFrame(draw);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [size, selectedNodeId, hoveredId, highlightNodeSet, highlightEdgeSet, compact]);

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
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camRef.current.k = Math.max(0.35, Math.min(2.6, camRef.current.k * factor));
  };

  const zoomBy = (factor: number) => {
    camRef.current.k = Math.max(0.35, Math.min(2.6, camRef.current.k * factor));
  };

  const resetView = () => {
    camRef.current = { x: 0, y: 0, k: compact ? 0.92 : 0.88 };
    alphaRef.current = 0.6;
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden border border-[#E3E7ED] bg-[#FAFBFD] rounded-lg select-none"
      style={{ height }}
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

      {/* Minimal inline legend */}
      <div className="pointer-events-none absolute left-3 bottom-3 flex flex-wrap items-center gap-x-3 gap-y-1 bg-white/92 backdrop-blur-sm border border-[#E3E7ED] rounded-md px-2.5 py-1.5 text-[11px] text-[#4B5565]">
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

      {/* Camera controls */}
      <div className="absolute right-3 bottom-3 flex items-center gap-1 bg-white border border-[#E3E7ED] rounded-md p-1">
        <button
          type="button"
          onClick={() => zoomBy(1.18)}
          title="放大图谱"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.84)}
          title="缩小图谱"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="重置视角"
          className="p-1.5 text-[#4B5565] hover:text-[#111827] hover:bg-[#F3F5F8] rounded transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Edge count & interaction hint */}
      <div className="pointer-events-none absolute left-3 top-3 bg-white/90 border border-[#E3E7ED] rounded-md px-2.5 py-1 text-[11px] text-[#5A6577] tabular-nums">
        节点 {filtered.nodes.length} · 关系 {filtered.edges.length}
        {highlightEdgeSet.size > 0 && ` · 高亮路径边 ${highlightEdgeSet.size}`}
      </div>
      {!compact && (
        <div className="pointer-events-none absolute right-3 top-3 hidden sm:flex items-center gap-1.5 bg-white/90 border border-[#E3E7ED] rounded-md px-2.5 py-1 text-[11px] text-[#697586]">
          <Maximize2 className="w-3 h-3" />
          <span>滚轮缩放 · 拖拽平移或移动节点 · 点击查看属性</span>
        </div>
      )}
    </div>
  );
};
