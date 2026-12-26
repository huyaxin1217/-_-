import React, { useMemo, useState } from 'react';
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
import { ArrowRight } from 'lucide-react';
import { GraphStats, KnowledgeGraphData, NavModule } from '../types/kg';
import { ASSETS, ENTITY_META, PRIMARY_ENTITY_ORDER, RELATION_META } from '../lib/constants';

interface OverviewViewProps {
  graphData: KnowledgeGraphData;
  stats: GraphStats;
  onNavigate: (module: NavModule) => void;
}

const ARCH_LAYERS: Array<{
  num: string;
  title: string;
  desc: string;
  target: NavModule;
}> = [
  {
    num: '01',
    title: '多源数据采集与预处理',
    desc: '电影 · 图书 · 音乐异构字段映射、缺失值插补、实体去重与异常边界修复',
    target: 'data',
  },
  {
    num: '02',
    title: '跨领域知识图谱构建',
    desc: '本体模式定义（8类实体 · 11类关系）、双语实体对齐消歧与规则化三元组抽取',
    target: 'kg_build',
  },
  {
    num: '03',
    title: '属性图存储与管理引擎',
    desc: '邻接索引持久化存储、类 Cypher 语义检索、BFS 多跳最短路径查询与 CRUD 维护',
    target: 'graph',
  },
  {
    num: '04',
    title: '跨域推荐与可解释排序',
    desc: '融合多跳路径能量、跨域桥接增益、属性余弦相似度与 MMR 多样性重排',
    target: 'recommend',
  },
  {
    num: '05',
    title: '交互展示与偏好反馈',
    desc: '冷启动画像构建、权重实时调优、证据路径可视化与即时反馈闭环重排',
    target: 'recommend',
  },
  {
    num: '06',
    title: '系统测试与消融分析',
    desc: '功能/性能断言校验、4算法离线对比（P@K / R@K / NDCG）与参数灵敏度分析',
    target: 'evaluate',
  },
];

export const OverviewView: React.FC<OverviewViewProps> = ({ stats, onNavigate }) => {
  const [imgFailed, setImgFailed] = useState(false);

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
    <div className="space-y-8">
      {/* Editorial Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch bg-white border border-[#E3E7ED] rounded-lg overflow-hidden">
        <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="text-xs text-[#5A6577] tracking-wide">
              毕业设计课题实现 · 知识图谱与跨域推荐
            </div>
            <h1
              className="text-3xl lg:text-[2.45rem] font-bold text-[#111827] leading-[1.22] tracking-tight"
              style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
            >
              融合电影、图书与音乐的跨域知识图谱电影推荐系统
            </h1>
            <p className="text-[15px] leading-relaxed text-[#4B5565] max-w-[62ch]">
              针对传统单域推荐在冷启动与兴趣稀疏场景下的局限，本系统以电影为推荐目标，联合文学原著与影视原声构建异构语义网络，通过多跳路径推理生成可解释的个性化推荐结果，并提供完整的预处理、图谱查询与离线评测工作台。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('recommend')}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#2B4C7E] text-white text-sm font-medium rounded-md hover:bg-[#1E3A63] transition-colors whitespace-nowrap shrink-0"
            >
              进入跨域推荐
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('graph')}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-white text-[#111827] border border-[#CBD2DC] text-sm font-medium rounded-md hover:bg-[#F3F5F8] transition-colors whitespace-nowrap shrink-0"
            >
              浏览知识图谱
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[260px] bg-[#ECEFF3]">
          {!imgFailed ? (
            <img
              src={ASSETS.heroArchive}
              alt="电影胶片、文学图书与黑胶唱片代表的跨域知识图谱"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover lg:absolute lg:inset-0"
            />
          ) : (
            <div className="w-full h-full min-h-[260px] flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-[#EEF3F9] via-[#EBF4F0] to-[#F8EFEA] text-[#4B5565]">
              <div className="text-base font-semibold text-[#111827]">电影 · 图书 · 音乐</div>
              <div className="text-xs mt-1">Cross-Domain Semantic Archive</div>
            </div>
          )}
        </div>
      </section>

      {/* Full-width 4-Column Live KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E7ED] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E3E7ED]">
        <div className="p-5">
          <div className="text-xs text-[#697586]">图谱实体总数</div>
          <div className="mt-1.5 text-2xl font-semibold text-[#111827] tabular-nums">
            {stats.totalNodes}
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            电影 {stats.byType.Movie} · 图书 {stats.byType.Book} · 音乐 {stats.byType.Music}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">语义关系三元组</div>
          <div className="mt-1.5 text-2xl font-semibold text-[#111827] tabular-nums">
            {stats.totalEdges}
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            跨领域桥接边 {stats.crossDomainEdges} 条
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">平均节点度数</div>
          <div className="mt-1.5 text-2xl font-semibold text-[#111827] tabular-nums">
            {stats.avgDegree.toFixed(2)}
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            连通分量 {stats.connectedComponents} 个
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">图谱稀疏密度</div>
          <div className="mt-1.5 text-2xl font-semibold text-[#111827] tabular-nums">
            {(stats.density * 100).toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            本体类型 8 类实体 · 11 类关系
          </div>
        </div>
      </section>

      {/* Interactive 6-Layer System Architecture */}
      <section className="bg-white border border-[#E3E7ED] rounded-lg p-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-5 border-b border-[#E3E7ED]">
          <div>
            <h2 className="text-lg font-semibold text-[#111827]">系统总体架构与研究任务映射</h2>
            <p className="text-sm text-[#5A6577] mt-0.5">
              点击任意研究模块卡片，可直接跳转至对应的交互式功能界面
            </p>
          </div>
          <div className="text-xs text-[#697586]">数据驱动 · 模块解耦 · 可实时验证</div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6 pt-5">
          {ARCH_LAYERS.map((layer) => (
            <button
              key={layer.num}
              type="button"
              onClick={() => onNavigate(layer.target)}
              className="group text-left pb-4 border-b border-[#E3E7ED] hover:border-[#2B4C7E] transition-colors flex flex-col justify-between gap-2"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-xs text-[#2B4C7E] tabular-nums">{layer.num}.</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#9AA4B2] group-hover:text-[#2B4C7E] group-hover:translate-x-0.5 transition-transform" />
              </div>
              <div className="text-[15px] font-semibold text-[#111827] group-hover:text-[#2B4C7E] transition-colors">
                {layer.title}
              </div>
              <p className="text-[13px] leading-relaxed text-[#5A6577]">{layer.desc}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Distribution Analytics Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E3E7ED] rounded-lg p-6">
          <div className="mb-4">
            <h3 className="text-base font-semibold text-[#111827]">跨领域实体类型分布</h3>
            <p className="text-xs text-[#697586] mt-0.5">当前知识图谱中 8 类实体的实时节点统计</p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={entityChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF0F4" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#4B5565', fontSize: 12 }} axisLine={{ stroke: '#E3E7ED' }} tickLine={false} />
                <YAxis tick={{ fill: '#697586', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: '#F3F5F8' }}
                  contentStyle={{
                    borderRadius: 6,
                    border: '1px solid #E3E7ED',
                    boxShadow: 'none',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="count" name="实体数量" radius={[4, 4, 0, 0]} maxBarSize={36}>
                  {entityChartData.map((entry, idx) => (
                    <Cell key={`cell-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-[#E3E7ED] rounded-lg p-6">
          <div className="mb-4">
            <h3 className="text-base font-semibold text-[#111827]">语义关系类型分布</h3>
            <p className="text-xs text-[#697586] mt-0.5">
              深赭石色为跨领域核心桥接关系（改编/配乐/启发/主题/氛围）
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={relationChartData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF0F4" horizontal={false} />
                <XAxis type="number" tick={{ fill: '#697586', fontSize: 11 }} axisLine={{ stroke: '#E3E7ED' }} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={68}
                  tick={{ fill: '#4B5565', fontSize: 11.5 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F3F5F8' }}
                  contentStyle={{
                    borderRadius: 6,
                    border: '1px solid #E3E7ED',
                    boxShadow: 'none',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="count" name="边数量" radius={[0, 4, 4, 0]} maxBarSize={18}>
                  {relationChartData.map((entry, idx) => (
                    <Cell key={`rcell-${idx}`} fill={entry.isCross ? '#9E4B2F' : '#2B4C7E'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>
    </div>
  );
};
