import React, { useMemo, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronRight } from 'lucide-react';
import { GraphStats, KnowledgeGraphData, NavModule } from '../types/kg';
import { ASSETS, ENTITY_META, PRIMARY_ENTITY_ORDER, RELATION_META } from '../lib/constants';
import { AnimatedNumber, EASE_OUT_EXPO } from './MotionPrimitives';
import { GraphCanvas } from './GraphCanvas';

interface OverviewViewProps {
  graphData: KnowledgeGraphData;
  stats: GraphStats;
  onNavigate: (module: NavModule) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  graphData,
  stats,
  onNavigate,
}) => {
  const [heroFailed, setHeroFailed] = useState(false);
  const heroStageRef = useRef<HTMLDivElement | null>(null);

  const { scrollYProgress } = useScroll({
    target: heroStageRef,
    offset: ['start end', 'end start'],
  });
  const imageY = useTransform(scrollYProgress, [0, 1], ['-4%', '5%']);
  const imageScale = useTransform(scrollYProgress, [0, 0.5, 1], [1.05, 1.0, 1.03]);

  const entityChartData = useMemo(
    () =>
      PRIMARY_ENTITY_ORDER.map((t) => ({
        name: ENTITY_META[t].label,
        count: stats.byType[t] || 0,
        color: ENTITY_META[t].color,
      })),
    [stats]
  );

  const relationChartData = useMemo(
    () =>
      Object.entries(stats.byRelation)
        .filter(([, count]) => count > 0)
        .map(([rel, count]) => ({
          name: RELATION_META[rel as keyof typeof RELATION_META]?.label || rel,
          count,
          isCross: RELATION_META[rel as keyof typeof RELATION_META]?.isCrossDomain,
        }))
        .sort((a, b) => b.count - a.count),
    [stats]
  );

  return (
    <div className="space-y-20 lg:space-y-24 pb-6">
      {/* Apple Theatrical Centered Hero */}
      <section className="pt-4 sm:pt-8 space-y-10 sm:space-y-12">
        <div className="max-w-3xl mx-auto text-center space-y-5 px-2">
          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
            className="text-[13px] font-medium tracking-[0.04em] text-[#6E6E73]"
          >
            影谱 · 知识图谱跨域电影推荐系统
          </motion.p>

          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.06, ease: EASE_OUT_EXPO }}
            className="text-[38px] sm:text-[52px] lg:text-[62px] font-bold tracking-[-0.03em] leading-[1.08] text-[#1D1D1F]"
            style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
          >
            电影、图书与音乐，
            <br />
            至此融会贯通。
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.14, ease: EASE_OUT_EXPO }}
            className="text-[16px] sm:text-[18px] leading-[1.6] text-[#515154] max-w-[54ch] mx-auto"
          >
            以异构语义网络打通文学原著与影视原声，在冷启动与兴趣稀疏场景中，通过多跳路径推理给出有据可查的电影推荐。
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.22, ease: EASE_OUT_EXPO }}
            className="pt-2 flex flex-wrap items-center justify-center gap-4"
          >
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => onNavigate('recommend')}
              className="px-7 py-3 bg-[#0071E3] text-white text-[15px] font-medium rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
            >
              开始跨域推荐
            </motion.button>
            <button
              type="button"
              onClick={() => onNavigate('graph')}
              className="inline-flex items-center gap-1 text-[15px] font-medium text-[#0066CC] hover:underline whitespace-nowrap shrink-0"
            >
              浏览知识图谱
              <ChevronRight className="w-4 h-4" />
            </button>
          </motion.div>
        </div>

        {/* Parallax Visual Showcase Stage */}
        <motion.div
          ref={heroStageRef}
          initial={{ opacity: 0, y: 20, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.65, delay: 0.18, ease: EASE_OUT_EXPO }}
          className="relative rounded-[28px] overflow-hidden aspect-[16/9] max-h-[540px] w-full bg-[#12161F] shadow-[0_24px_64px_-28px_rgba(0,0,0,0.3)]"
        >
          {!heroFailed ? (
            <motion.img
              src={ASSETS.heroArchive}
              alt="电影胶片、文学图书与黑胶唱片代表的跨域知识图谱"
              referrerPolicy="no-referrer"
              onError={() => setHeroFailed(true)}
              style={{ y: imageY, scale: imageScale }}
              className="w-full h-full object-cover will-change-transform"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1C2333] via-[#12161F] to-[#1D2B24] text-white/90">
              <div className="text-2xl font-semibold">电影 · 图书 · 音乐</div>
              <div className="text-sm text-white/60 mt-1">Cross-Domain Semantic Archive</div>
            </div>
          )}

          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/72 via-black/28 to-transparent"
            aria-hidden="true"
          />
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-9 flex flex-col sm:flex-row sm:items-end justify-between gap-4 text-white">
            <div className="space-y-1 max-w-xl">
              <div className="text-[12px] tracking-[0.04em] text-white/75">
                三域异构语义网络
              </div>
              <div className="text-[20px] sm:text-[26px] font-semibold tracking-[-0.02em] leading-snug">
                8 类核心实体与 11 类加权关系，构建可解释的推荐证据链。
              </div>
            </div>
            <div className="flex items-center gap-6 shrink-0 tabular-nums">
              <div>
                <div className="text-[24px] sm:text-[28px] font-semibold leading-none">
                  {stats.totalNodes}
                </div>
                <div className="text-[11.5px] text-white/72 mt-1">实体节点</div>
              </div>
              <div className="w-px h-8 bg-white/25" aria-hidden="true" />
              <div>
                <div className="text-[24px] sm:text-[28px] font-semibold leading-none">
                  {stats.crossDomainEdges}
                </div>
                <div className="text-[11.5px] text-white/72 mt-1">跨域桥接边</div>
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Borderless Oversized KPI Band */}
      <section className="border-y border-black/[0.08] py-12 sm:py-14">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-10 gap-x-6 text-center">
          <div>
            <div className="text-[40px] sm:text-[50px] font-bold tracking-[-0.03em] leading-none text-[#1D1D1F]">
              <AnimatedNumber value={stats.totalNodes} />
            </div>
            <div className="mt-2.5 text-[13.5px] font-medium text-[#1D1D1F]">图谱实体总数</div>
            <div className="mt-1 text-[12px] text-[#6E6E73] tabular-nums">
              电影 {stats.byType.Movie} · 图书 {stats.byType.Book} · 音乐 {stats.byType.Music}
            </div>
          </div>
          <div>
            <div className="text-[40px] sm:text-[50px] font-bold tracking-[-0.03em] leading-none text-[#1D1D1F]">
              <AnimatedNumber value={stats.totalEdges} />
            </div>
            <div className="mt-2.5 text-[13.5px] font-medium text-[#1D1D1F]">语义关系三元组</div>
            <div className="mt-1 text-[12px] text-[#6E6E73] tabular-nums">
              含跨域桥接 {stats.crossDomainEdges} 条
            </div>
          </div>
          <div>
            <div className="text-[40px] sm:text-[50px] font-bold tracking-[-0.03em] leading-none text-[#1D1D1F]">
              <AnimatedNumber value={stats.avgDegree} decimals={2} />
            </div>
            <div className="mt-2.5 text-[13.5px] font-medium text-[#1D1D1F]">平均节点度数</div>
            <div className="mt-1 text-[12px] text-[#6E6E73] tabular-nums">
              连通分量 {stats.connectedComponents} 个
            </div>
          </div>
          <div>
            <div className="text-[40px] sm:text-[50px] font-bold tracking-[-0.03em] leading-none text-[#1D1D1F]">
              <AnimatedNumber value={stats.density * 100} decimals={2} suffix="%" />
            </div>
            <div className="mt-2.5 text-[13.5px] font-medium text-[#1D1D1F]">图谱稀疏密度</div>
            <div className="mt-1 text-[12px] text-[#6E6E73] tabular-nums">
              实时随增删改重算
            </div>
          </div>
        </div>
      </section>

      {/* Asymmetric Bento Feature Showcase */}
      <section className="space-y-6">
        <div className="text-center space-y-2 max-w-2xl mx-auto">
          <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] text-[#1D1D1F]">
            从数据清洗到可解释推荐，一脉相承。
          </h2>
          <p className="text-[15px] text-[#6E6E73]">
            每个研究模块都拥有独立的交互工作台，彼此共享同一份实时演化的知识图谱。
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Primary Light Tile: Cross-domain Recommendation with fanned posters */}
          <motion.div
            whileHover={{ y: -3 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            onClick={() => onNavigate('recommend')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onNavigate('recommend');
            }}
            className="lg:col-span-7 apple-surface apple-surface-interactive rounded-[28px] p-8 sm:p-10 flex flex-col justify-between gap-8 overflow-hidden cursor-pointer group min-h-[380px]"
          >
            <div className="space-y-3 max-w-lg">
              <div className="text-[12.5px] font-medium text-[#0066CC]">04 · 跨域推荐工作台</div>
              <h3 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] leading-[1.2] text-[#1D1D1F]">
                读过的书与听过的配乐，
                <br />
                都能指向下一部心头好。
              </h3>
              <p className="text-[14.5px] leading-relaxed text-[#515154]">
                融合多跳路径能量、跨域桥接增益、属性余弦相似度与 MMR 多样性重排，支持实时权重滑块与一句话自然语言描述。
              </p>
              <span className="inline-flex items-center gap-0.5 pt-1 text-[14px] font-medium text-[#0066CC] group-hover:underline">
                进入推荐工作台
                <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>

            {/* Fanned Poster Cards */}
            <div className="relative h-[168px] flex items-end justify-center sm:justify-end pr-0 sm:pr-4 pt-2 select-none">
              <img
                src={ASSETS.coverDrama}
                alt="诗意剧情电影海报"
                referrerPolicy="no-referrer"
                className="w-[104px] sm:w-[116px] h-[146px] sm:h-[160px] object-cover rounded-[16px] shadow-[0_14px_30px_-10px_rgba(0,0,0,0.28)] -rotate-10 -mr-7 transition-transform duration-500 ease-out group-hover:-rotate-12 group-hover:-translate-x-2"
              />
              <img
                src={ASSETS.coverScifi}
                alt="科幻电影海报"
                referrerPolicy="no-referrer"
                className="relative z-10 w-[112px] sm:w-[126px] h-[156px] sm:h-[172px] object-cover rounded-[16px] shadow-[0_18px_38px_-12px_rgba(0,0,0,0.34)] transition-transform duration-500 ease-out group-hover:-translate-y-2"
              />
              <img
                src={ASSETS.coverScore}
                alt="电影原声与动画海报"
                referrerPolicy="no-referrer"
                className="w-[104px] sm:w-[116px] h-[146px] sm:h-[160px] object-cover rounded-[16px] shadow-[0_14px_30px_-10px_rgba(0,0,0,0.28)] rotate-10 -ml-7 transition-transform duration-500 ease-out group-hover:rotate-12 group-hover:translate-x-2"
              />
            </div>
          </motion.div>

          {/* Obsidian Contrast Pro Tile: Graph Storage & Path Reasoning */}
          <motion.div
            whileHover={{ y: -3 }}
            transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
            onClick={() => onNavigate('graph')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onNavigate('graph');
            }}
            className="lg:col-span-5 bg-[#12161F] text-white rounded-[28px] p-8 sm:p-10 flex flex-col justify-between gap-8 cursor-pointer group min-h-[380px] shadow-[0_16px_44px_-22px_rgba(0,0,0,0.42)] hover:shadow-[0_24px_56px_-22px_rgba(0,0,0,0.52)] transition-shadow"
          >
            <div className="space-y-3">
              <div className="text-[12.5px] font-medium text-[#7BB4FF]">03 · 图谱存储与查询</div>
              <h3 className="text-[26px] sm:text-[30px] font-bold tracking-[-0.02em] leading-[1.2]">
                多跳路径，
                <br />
                一眼洞察关联。
              </h3>
              <p className="text-[14.5px] leading-relaxed text-white/68">
                内置类 Cypher 语义检索控制台、BFS 最短路径高亮、同名实体消歧及实体关系 CRUD 维护。
              </p>
              <span className="inline-flex items-center gap-0.5 pt-1 text-[14px] font-medium text-[#7BB4FF] group-hover:underline">
                打开图谱控制台
                <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>

            <div className="rounded-[18px] bg-white/[0.06] border border-white/[0.1] p-4 font-mono text-[11.5px] leading-relaxed text-white/80 overflow-hidden">
              <div className="text-[#7BB4FF] mb-1">MATCH path = (b:Book)-[*1..4]-(m:Movie)</div>
              <div className="text-white/65">WHERE b.name = '三体'</div>
              <div className="text-white/65">RETURN path LIMIT 5</div>
              <div className="mt-3 pt-2.5 border-t border-white/10 text-[11px] text-[#7FE0B8]">
                三体 —[共享主题]→ 文明与宇宙 ←[聚焦]— 星际穿越
              </div>
            </div>
          </motion.div>

          {/* 3 Balanced Module Tiles */}
          {[
            {
              tag: '01 · 数据预处理',
              title: '多源清洗与 MovieLens 导入',
              desc: '异构字段统一映射、缺失值插补、异常边界修正，支持一键拉取公开样本与 CSV 上传。',
              cta: '打开流水线',
              target: 'data' as NavModule,
              accent: '#2B4C7E',
            },
            {
              tag: '02 · 知识图谱构建',
              title: '本体模式、对齐与三元组抽取',
              desc: '8 类实体与 11 类关系定义、跨语种实体对齐审核，以及实时增量入库审计日志。',
              cta: '查看本体设计',
              target: 'kg_build' as NavModule,
              accent: '#1E6B52',
            },
            {
              tag: '05 · 测试与分析',
              title: '4 算法对比与 β 参数消融实验',
              desc: '在冷启动与全部测试画像上实时测算 Precision、Recall、NDCG 与自动化断言回归。',
              cta: '运行评测分析',
              target: 'evaluate' as NavModule,
              accent: '#9E4B2F',
            },
          ].map((card) => (
            <motion.button
              key={card.tag}
              type="button"
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.99 }}
              transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
              onClick={() => onNavigate(card.target)}
              className="lg:col-span-4 text-left apple-surface apple-surface-interactive rounded-[24px] p-7 sm:p-8 flex flex-col justify-between gap-5 group"
            >
              <div className="space-y-2.5">
                <div className="text-[12px] font-medium" style={{ color: card.accent }}>
                  {card.tag}
                </div>
                <h3 className="text-[19px] font-semibold tracking-[-0.015em] text-[#1D1D1F] leading-snug">
                  {card.title}
                </h3>
                <p className="text-[13.5px] leading-relaxed text-[#6E6E73]">{card.desc}</p>
              </div>
              <span className="inline-flex items-center gap-0.5 text-[13.5px] font-medium text-[#0066CC] group-hover:underline">
                {card.cta}
                <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </motion.button>
          ))}
        </div>
      </section>

      {/* Embedded Live Interactive Graph Canvas Preview */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 px-1">
          <div>
            <h2 className="text-[26px] sm:text-[32px] font-bold tracking-[-0.025em] text-[#1D1D1F]">
              亲自拨动这张关系网。
            </h2>
            <p className="text-[14.5px] text-[#6E6E73] mt-1">
              点击任意节点即可弹出毛玻璃详情卡片，支持拖拽探索与直达外部资料。
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('graph')}
            className="inline-flex items-center gap-0.5 text-[14px] font-medium text-[#0066CC] hover:underline whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            完整图谱与路径检索
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="apple-surface rounded-[28px] p-2 sm:p-3 overflow-hidden">
          <GraphCanvas data={graphData} height={440} />
        </div>
      </section>

      {/* Distribution Analytics Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="apple-surface rounded-[24px] p-7">
          <div className="mb-5">
            <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
              跨领域实体类型分布
            </h3>
            <p className="text-[12.5px] text-[#6E6E73] mt-0.5">
              当前知识图谱中 8 类实体的实时节点统计
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={entityChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: '#515154', fontSize: 12 }}
                  axisLine={{ stroke: 'rgba(0,0,0,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#86868B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(0,0,0,0.028)' }}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1px solid rgba(0,0,0,0.08)',
                    boxShadow: '0 12px 30px -10px rgba(0,0,0,0.16)',
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey="count"
                  name="实体数量"
                  radius={[7, 7, 0, 0]}
                  maxBarSize={34}
                  animationDuration={650}
                >
                  {entityChartData.map((entry, idx) => (
                    <Cell key={`cell-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="apple-surface rounded-[24px] p-7">
          <div className="mb-5">
            <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
              语义关系类型分布
            </h3>
            <p className="text-[12.5px] text-[#6E6E73] mt-0.5">
              深赭石色为跨领域核心桥接关系（改编 / 配乐 / 启发 / 主题 / 氛围）
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={relationChartData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" horizontal={false} />
                <XAxis
                  type="number"
                  tick={{ fill: '#86868B', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(0,0,0,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={68}
                  tick={{ fill: '#515154', fontSize: 11.5 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(0,0,0,0.028)' }}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1px solid rgba(0,0,0,0.08)',
                    boxShadow: '0 12px 30px -10px rgba(0,0,0,0.16)',
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey="count"
                  name="边数量"
                  radius={[0, 7, 7, 0]}
                  maxBarSize={18}
                  animationDuration={650}
                >
                  {relationChartData.map((entry, idx) => (
                    <Cell key={`rcell-${idx}`} fill={entry.isCross ? '#9E4B2F' : '#2B4C7E'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Quiet Centered Closing CTA */}
      <section className="text-center py-8 sm:py-12 space-y-5">
        <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] text-[#1D1D1F]">
          准备好探索你的跨域片单了吗？
        </h2>
        <p className="text-[15px] text-[#6E6E73] max-w-xl mx-auto">
          输入喜欢的书、原声或一句话偏好，系统即刻沿知识图谱寻找意料之外的电影共振。
        </p>
        <div className="pt-1 flex flex-wrap items-center justify-center gap-4">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => onNavigate('recommend')}
            className="px-7 py-3 bg-[#0071E3] text-white text-[15px] font-medium rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap"
          >
            立即体验推荐
          </motion.button>
          <button
            type="button"
            onClick={() => onNavigate('evaluate')}
            className="inline-flex items-center gap-0.5 text-[15px] font-medium text-[#0066CC] hover:underline whitespace-nowrap"
          >
            查看算法评测报告
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </section>
    </div>
  );
};
