import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import { BENCHMARK_USERS, PRESET_USER_PROFILES } from '../data/seedGraph';
import { KnowledgeGraphData } from '../types/kg';
import {
  evaluateAlgorithms,
  runBetaAblationSweep,
  runSystemTestSuite,
} from '../lib/evaluator';

interface EvaluateViewProps {
  graphData: KnowledgeGraphData;
  onNotify: (msg: string) => void;
}

const TOOLTIP_STYLE = {
  borderRadius: 14,
  border: '1px solid rgba(0,0,0,0.08)',
  boxShadow: '0 12px 30px -10px rgba(0,0,0,0.16)',
  fontSize: 12,
};

export const EvaluateView: React.FC<EvaluateViewProps> = ({ graphData, onNotify }) => {
  const [topK, setTopK] = useState(8);
  const [cohort, setCohort] = useState<'all' | 'cold'>('all');
  const [runVersion, setRunVersion] = useState(0);

  const evalUsers = useMemo(
    () =>
      cohort === 'cold'
        ? BENCHMARK_USERS.filter((u) => u.isColdStart)
        : BENCHMARK_USERS,
    [cohort]
  );

  const metrics = useMemo(() => {
    void runVersion;
    return evaluateAlgorithms(graphData, evalUsers, topK);
  }, [graphData, evalUsers, topK, runVersion]);

  const kCurveData = useMemo(() => {
    void runVersion;
    return [4, 6, 8, 10, 12].map((k) => {
      const res = evaluateAlgorithms(graphData, evalUsers, k);
      const cross = res.find((r) => r.algorithm === 'kg_cross')!;
      const single = res.find((r) => r.algorithm === 'kg_single')!;
      const cf = res.find((r) => r.algorithm === 'item_cf')!;
      return {
        k: `K=${k}`,
        跨域图谱NDCG: cross.ndcg,
        单域图谱NDCG: single.ndcg,
        属性协同NDCG: cf.ndcg,
      };
    });
  }, [graphData, evalUsers, runVersion]);

  const ablationData = useMemo(() => {
    void runVersion;
    return runBetaAblationSweep(graphData, evalUsers, topK);
  }, [graphData, evalUsers, topK, runVersion]);

  const testResults = useMemo(() => {
    void runVersion;
    return runSystemTestSuite(graphData, PRESET_USER_PROFILES[0]);
  }, [graphData, runVersion]);

  const barChartData = useMemo(
    () =>
      metrics.map((m) => ({
        name:
          m.algorithm === 'kg_cross'
            ? '跨域图谱'
            : m.algorithm === 'kg_single'
              ? '单域图谱'
              : m.algorithm === 'item_cf'
                ? '属性协同'
                : '热度基线',
        [`Precision@${topK}`]: m.precision,
        [`Recall@${topK}`]: m.recall,
        [`NDCG@${topK}`]: m.ndcg,
      })),
    [metrics, topK]
  );

  const passedCount = testResults.filter((t) => t.passed).length;
  const crossMetric = metrics.find((m) => m.algorithm === 'kg_cross')!;
  const singleMetric = metrics.find((m) => m.algorithm === 'kg_single')!;
  const recallGain =
    singleMetric.recall > 0
      ? (((crossMetric.recall - singleMetric.recall) / singleMetric.recall) * 100).toFixed(1)
      : '∞';

  return (
    <div className="space-y-8">
      {/* Apple Editorial Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[#6E6E73]">05 · 测试与分析</div>
          <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-[#1D1D1F]">
            离线评测与消融实验
          </h1>
          <p className="text-[14.5px] text-[#6E6E73] max-w-2xl">
            基于留出法在 {BENCHMARK_USERS.length} 组真实标注测试画像上实时运行 4 种推荐算法与功能/性能回归断言。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-0.5 p-1 bg-[#E8E8ED] rounded-full">
            {[
              { id: 'all' as const, label: '全部测试集 (16)' },
              { id: 'cold' as const, label: '纯冷启动 (8)' },
            ].map((c) => {
              const active = cohort === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCohort(c.id)}
                  className={`relative px-3.5 py-1.5 text-[12px] font-medium rounded-full whitespace-nowrap transition-colors ${
                    active ? 'text-[#1D1D1F]' : 'text-[#515154] hover:text-[#1D1D1F]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="eval-cohort-pill"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute inset-0 bg-white rounded-full"
                      style={{ boxShadow: 'var(--shadow-apple-pill)' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{c.label}</span>
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center gap-0.5 p-1 bg-[#E8E8ED] rounded-full">
            {[5, 8, 10, 12].map((k) => {
              const active = topK === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTopK(k)}
                  className={`relative px-2.5 py-1.5 text-[12px] font-mono font-medium rounded-full tabular-nums transition-colors ${
                    active ? 'text-[#1D1D1F]' : 'text-[#515154] hover:text-[#1D1D1F]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="eval-topk-pill"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute inset-0 bg-white rounded-full"
                      style={{ boxShadow: 'var(--shadow-apple-pill)' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">K={k}</span>
                </button>
              );
            })}
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={() => {
              setRunVersion((v) => v + 1);
              onNotify('已完成全量离线对比评测与自动化测试套件重跑');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0071E3] text-white text-[12.5px] font-medium rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            运行对比实验
          </motion.button>
        </div>
      </div>

      {/* Apple Borderless Oversized Headline Metrics */}
      <div className="border-y border-black/[0.08] py-8 grid grid-cols-2 lg:grid-cols-4 gap-8">
        <div>
          <div className="text-[12.5px] text-[#6E6E73]">跨域图谱 Recall@{topK}</div>
          <div className="mt-1.5 text-[34px] sm:text-[40px] font-bold tracking-[-0.03em] text-[#0071E3] font-mono tabular-nums leading-none">
            {(crossMetric.recall * 100).toFixed(1)}%
          </div>
          <div className="mt-2 text-[12px] text-[#1E6B52] font-medium tabular-nums">
            较单域图谱提升 {recallGain}%
          </div>
        </div>
        <div>
          <div className="text-[12.5px] text-[#6E6E73]">跨域图谱 NDCG@{topK}</div>
          <div className="mt-1.5 text-[34px] sm:text-[40px] font-bold tracking-[-0.03em] text-[#1D1D1F] font-mono tabular-nums leading-none">
            {crossMetric.ndcg.toFixed(3)}
          </div>
          <div className="mt-2 text-[12px] text-[#6E6E73] tabular-nums">
            Hit Rate {(crossMetric.hitRate * 100).toFixed(0)}%
          </div>
        </div>
        <div>
          <div className="text-[12.5px] text-[#6E6E73]">目录覆盖率 / 多样性</div>
          <div className="mt-1.5 text-[34px] sm:text-[40px] font-bold tracking-[-0.03em] text-[#1D1D1F] font-mono tabular-nums leading-none">
            {(crossMetric.coverage * 100).toFixed(0)}%
          </div>
          <div className="mt-2 text-[12px] text-[#6E6E73] tabular-nums">
            题材熵多样性 {crossMetric.diversity.toFixed(3)}
          </div>
        </div>
        <div>
          <div className="text-[12.5px] text-[#6E6E73]">自动化测试通过率</div>
          <div className="mt-1.5 text-[34px] sm:text-[40px] font-bold tracking-[-0.03em] text-[#1E6B52] font-mono tabular-nums leading-none">
            {passedCount}/{testResults.length}
          </div>
          <div className="mt-2 text-[12px] text-[#6E6E73] tabular-nums">
            平均耗时 {crossMetric.avgLatencyMs}ms
          </div>
        </div>
      </div>

      {/* Metrics Comparison Table */}
      <div className="apple-surface rounded-[24px] overflow-hidden">
        <div className="px-6 py-5 border-b border-black/[0.06] flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
            算法离线评测指标对比 ({cohort === 'cold' ? '纯跨域冷启动用户' : '全部测试用户'}, Top-{topK})
          </h2>
          <span className="text-[12px] text-[#6E6E73]">实测实时计算</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13.5px] border-collapse">
            <thead>
              <tr className="bg-[#FBFBFD] border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
                <th className="py-3 px-6 font-medium">算法模型</th>
                <th className="py-3 px-3.5 font-medium text-right">Precision@{topK}</th>
                <th className="py-3 px-3.5 font-medium text-right">Recall@{topK}</th>
                <th className="py-3 px-3.5 font-medium text-right">F1@{topK}</th>
                <th className="py-3 px-3.5 font-medium text-right">NDCG@{topK}</th>
                <th className="py-3 px-3.5 font-medium text-right">Hit Rate</th>
                <th className="py-3 px-3.5 font-medium text-right">Coverage</th>
                <th className="py-3 px-6 font-medium text-right">耗时 (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] tabular-nums">
              {metrics.map((m) => {
                const isBest = m.algorithm === 'kg_cross';
                return (
                  <tr
                    key={m.algorithm}
                    className={
                      isBest
                        ? 'bg-[#0071E3]/[0.055] font-semibold'
                        : 'hover:bg-[#F5F5F7]/70 transition-colors'
                    }
                  >
                    <td className="py-3.5 px-6 text-[#1D1D1F] whitespace-nowrap">{m.label}</td>
                    <td className="py-3.5 px-3.5 text-right font-mono">{m.precision.toFixed(3)}</td>
                    <td className="py-3.5 px-3.5 text-right font-mono">{m.recall.toFixed(3)}</td>
                    <td className="py-3.5 px-3.5 text-right font-mono">{m.f1.toFixed(3)}</td>
                    <td className="py-3.5 px-3.5 text-right font-mono text-[#0071E3]">{m.ndcg.toFixed(3)}</td>
                    <td className="py-3.5 px-3.5 text-right font-mono">{(m.hitRate * 100).toFixed(1)}%</td>
                    <td className="py-3.5 px-3.5 text-right font-mono">{(m.coverage * 100).toFixed(1)}%</td>
                    <td className="py-3.5 px-6 text-right font-mono text-[#6E6E73]">
                      {m.avgLatencyMs.toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="apple-surface rounded-[24px] p-6 sm:p-7">
          <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
            各算法核心指标对比 (K={topK})
          </h3>
          <p className="text-[12.5px] text-[#6E6E73] mt-0.5 mb-5">
            跨域图谱在冷启动与混合场景下均具备显著召回与排序优势
          </p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: '#515154', fontSize: 12 }}
                  axisLine={{ stroke: 'rgba(0,0,0,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 1]}
                  tick={{ fill: '#86868B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip cursor={{ fill: 'rgba(0,0,0,0.025)' }} contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey={`Precision@${topK}`} fill="#86868B" radius={[6, 6, 0, 0]} maxBarSize={24} />
                <Bar dataKey={`Recall@${topK}`} fill="#1E6B52" radius={[6, 6, 0, 0]} maxBarSize={24} />
                <Bar dataKey={`NDCG@${topK}`} fill="#0071E3" radius={[6, 6, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="apple-surface rounded-[24px] p-6 sm:p-7">
          <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
            跨域权重 β 参数消融与灵敏度分析
          </h3>
          <p className="text-[12.5px] text-[#6E6E73] mt-0.5 mb-5">
            考察 β ∈ [0.0, 0.5] 时对 Recall@{topK} 与 NDCG@{topK} 的影响
          </p>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={ablationData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
                <XAxis
                  dataKey="beta"
                  tick={{ fill: '#515154', fontSize: 12 }}
                  axisLine={{ stroke: 'rgba(0,0,0,0.08)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 1]}
                  tick={{ fill: '#86868B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="ndcg" name={`NDCG@${topK}`} stroke="#0071E3" strokeWidth={2.4} dot={{ r: 3.5 }} />
                <Line type="monotone" dataKey="recall" name={`Recall@${topK}`} stroke="#1E6B52" strokeWidth={2.2} dot={{ r: 3.5 }} />
                <Line type="monotone" dataKey="precision" name={`Precision@${topK}`} stroke="#9E4B2F" strokeWidth={1.8} strokeDasharray="4 3" dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* K-Curve */}
      <div className="apple-surface rounded-[24px] p-6 sm:p-7">
        <h3 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
          Top-K 截断长度对 NDCG 的影响曲线
        </h3>
        <p className="text-[12.5px] text-[#6E6E73] mt-0.5 mb-5">
          比较不同推荐列表长度下跨域图谱与基线模型的排序质量稳定性
        </p>
        <div className="h-[230px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={kCurveData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
              <XAxis
                dataKey="k"
                tick={{ fill: '#515154', fontSize: 12 }}
                axisLine={{ stroke: 'rgba(0,0,0,0.08)' }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 1]}
                tick={{ fill: '#86868B', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="monotone" dataKey="跨域图谱NDCG" stroke="#0071E3" strokeWidth={2.6} dot={{ r: 3.5 }} />
              <Line type="monotone" dataKey="单域图谱NDCG" stroke="#9E4B2F" strokeWidth={2} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="属性协同NDCG" stroke="#86868B" strokeWidth={1.8} strokeDasharray="4 3" dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Functional & Performance Test Suite */}
      <div className="apple-surface rounded-[24px] overflow-hidden">
        <div className="px-6 py-5 border-b border-black/[0.06] flex items-center justify-between">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
            自动化功能测试、一致性校验与性能测试
          </h2>
          <span className="text-[12.5px] text-[#1E6B52] font-medium tabular-nums">
            通过 {passedCount} / {testResults.length} 项用例
          </span>
        </div>
        <div className="divide-y divide-black/[0.05]">
          {testResults.map((t) => (
            <div
              key={t.id}
              className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13.5px] hover:bg-[#F5F5F7]/55 transition-colors"
            >
              <div className="flex items-start gap-3 min-w-0">
                {t.passed ? (
                  <CheckCircle2 className="w-[18px] h-[18px] text-[#1E6B52] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-[18px] h-[18px] text-[#9E4B2F] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[#1D1D1F]">
                    <span className="text-[12px] text-[#6E6E73] mr-2 font-normal">{t.category}</span>
                    {t.name}
                  </div>
                  <div className="text-[12.5px] text-[#6E6E73] mt-0.5">{t.detail}</div>
                </div>
              </div>
              <div className="flex items-center gap-4 shrink-0 tabular-nums text-[12px]">
                <span className="text-[#86868B] font-mono">{t.elapsedMs.toFixed(2)} ms</span>
                <span className={t.passed ? 'text-[#1E6B52] font-medium' : 'text-[#9E4B2F] font-medium'}>
                  {t.passed ? '通过' : '未通过'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
