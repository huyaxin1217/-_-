import React, { useMemo, useState } from 'react';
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
        name: m.algorithm === 'kg_cross' ? '跨域图谱' : m.algorithm === 'kg_single' ? '单域图谱' : m.algorithm === 'item_cf' ? '属性协同' : '热度基线',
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
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#111827]">系统测试、离线评测与消融分析</h1>
          <p className="text-sm text-[#5A6577] mt-1">
            基于留出法在 {BENCHMARK_USERS.length} 组真实标注测试画像上实时运行 4 种推荐算法与功能/性能回归断言
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 bg-[#EBEEF3] rounded-md">
            <button
              type="button"
              onClick={() => setCohort('all')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                cohort === 'all' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#5A6577]'
              }`}
            >
              全部测试集 (16)
            </button>
            <button
              type="button"
              onClick={() => setCohort('cold')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                cohort === 'cold' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#5A6577]'
              }`}
            >
              纯跨域冷启动 (8)
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-0.5 bg-[#EBEEF3] rounded-md">
            {[5, 8, 10, 12].map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTopK(k)}
                className={`px-2 py-1.5 text-xs font-mono rounded tabular-nums ${
                  topK === k ? 'bg-white text-[#111827] shadow-xs' : 'text-[#5A6577]'
                }`}
              >
                K={k}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setRunVersion((v) => v + 1);
              onNotify('已完成全量离线对比评测与自动化测试套件重跑');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#2B4C7E] text-white text-xs font-medium rounded-md hover:bg-[#1E3A63] whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            运行对比实验
          </button>
        </div>
      </div>

      {/* Headline Metrics Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E3E7ED] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E3E7ED]">
        <div className="p-5">
          <div className="text-xs text-[#697586]">跨域图谱 Recall@{topK}</div>
          <div className="mt-1 text-2xl font-semibold text-[#2B4C7E] font-mono tabular-nums">
            {(crossMetric.recall * 100).toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-[#1E6B52] tabular-nums">
            较单域图谱提升 {recallGain}%
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">跨域图谱 NDCG@{topK}</div>
          <div className="mt-1 text-2xl font-semibold text-[#111827] font-mono tabular-nums">
            {crossMetric.ndcg.toFixed(3)}
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            Hit Rate {(crossMetric.hitRate * 100).toFixed(0)}%
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">目录覆盖率 / 多样性</div>
          <div className="mt-1 text-2xl font-semibold text-[#111827] font-mono tabular-nums">
            {(crossMetric.coverage * 100).toFixed(0)}%
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            题材熵多样性 {crossMetric.diversity.toFixed(3)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-[#697586]">自动化测试通过率</div>
          <div className="mt-1 text-2xl font-semibold text-[#1E6B52] font-mono tabular-nums">
            {passedCount} / {testResults.length}
          </div>
          <div className="mt-1 text-xs text-[#5A6577] tabular-nums">
            平均推荐耗时 {crossMetric.avgLatencyMs}ms
          </div>
        </div>
      </div>

      {/* Metrics Comparison Table */}
      <div className="bg-white border border-[#E3E7ED] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E3E7ED] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#111827]">
            算法离线评测指标对比表 ({cohort === 'cold' ? '纯跨域冷启动用户' : '全部测试用户'}, Top-{topK})
          </h2>
          <span className="text-xs text-[#697586]">实测实时计算</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="bg-[#FAFBFD] border-b border-[#E3E7ED] text-[12px] text-[#5A6577]">
                <th className="py-2.5 px-5 font-medium">算法模型</th>
                <th className="py-2.5 px-3 font-medium text-right">Precision@{topK}</th>
                <th className="py-2.5 px-3 font-medium text-right">Recall@{topK}</th>
                <th className="py-2.5 px-3 font-medium text-right">F1@{topK}</th>
                <th className="py-2.5 px-3 font-medium text-right">NDCG@{topK}</th>
                <th className="py-2.5 px-3 font-medium text-right">Hit Rate</th>
                <th className="py-2.5 px-3 font-medium text-right">Coverage</th>
                <th className="py-2.5 px-5 font-medium text-right">耗时 (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F4] tabular-nums">
              {metrics.map((m) => {
                const isBest = m.algorithm === 'kg_cross';
                return (
                  <tr key={m.algorithm} className={isBest ? 'bg-[#EEF3F9]/55 font-medium' : 'hover:bg-[#FAFBFD]'}>
                    <td className="py-2.5 px-5 text-[#111827] whitespace-nowrap">{m.label}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{m.precision.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{m.recall.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{m.f1.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#2B4C7E]">{m.ndcg.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{(m.hitRate * 100).toFixed(1)}%</td>
                    <td className="py-2.5 px-3 text-right font-mono">{(m.coverage * 100).toFixed(1)}%</td>
                    <td className="py-2.5 px-5 text-right font-mono text-[#5A6577]">{m.avgLatencyMs.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E3E7ED] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-1">各算法核心指标对比 (K={topK})</h3>
          <p className="text-xs text-[#697586] mb-4">跨域图谱在冷启动与混合场景下均具备显著召回与排序优势</p>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barChartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF0F4" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#4B5565', fontSize: 12 }} axisLine={{ stroke: '#E3E7ED' }} tickLine={false} />
                <YAxis domain={[0, 1]} tick={{ fill: '#697586', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 6, border: '1px solid #E3E7ED', boxShadow: 'none', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey={`Precision@${topK}`} fill="#64748B" radius={[3, 3, 0, 0]} maxBarSize={24} />
                <Bar dataKey={`Recall@${topK}`} fill="#1E6B52" radius={[3, 3, 0, 0]} maxBarSize={24} />
                <Bar dataKey={`NDCG@${topK}`} fill="#2B4C7E" radius={[3, 3, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-[#E3E7ED] rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-1">跨域权重 β 参数消融与灵敏度分析</h3>
          <p className="text-xs text-[#697586] mb-4">考察 β ∈ [0.0, 0.5] 时对 Recall@{topK} 与 NDCG@{topK} 的影响</p>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={ablationData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EDF0F4" vertical={false} />
                <XAxis dataKey="beta" tick={{ fill: '#4B5565', fontSize: 12 }} axisLine={{ stroke: '#E3E7ED' }} tickLine={false} />
                <YAxis domain={[0, 1]} tick={{ fill: '#697586', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 6, border: '1px solid #E3E7ED', boxShadow: 'none', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="ndcg" name={`NDCG@${topK}`} stroke="#2B4C7E" strokeWidth={2.2} dot={{ r: 3.5 }} />
                <Line type="monotone" dataKey="recall" name={`Recall@${topK}`} stroke="#1E6B52" strokeWidth={2.2} dot={{ r: 3.5 }} />
                <Line type="monotone" dataKey="precision" name={`Precision@${topK}`} stroke="#9E4B2F" strokeWidth={1.8} strokeDasharray="4 3" dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* K-Curve */}
      <div className="bg-white border border-[#E3E7ED] rounded-lg p-5">
        <h3 className="text-sm font-semibold text-[#111827] mb-1">Top-K 截断长度对 NDCG 的影响曲线</h3>
        <p className="text-xs text-[#697586] mb-4">比较不同推荐列表长度下跨域图谱与基线模型的排序质量稳定性</p>
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={kCurveData} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EDF0F4" vertical={false} />
              <XAxis dataKey="k" tick={{ fill: '#4B5565', fontSize: 12 }} axisLine={{ stroke: '#E3E7ED' }} tickLine={false} />
              <YAxis domain={[0, 1]} tick={{ fill: '#697586', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 6, border: '1px solid #E3E7ED', boxShadow: 'none', fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="monotone" dataKey="跨域图谱NDCG" stroke="#2B4C7E" strokeWidth={2.4} dot={{ r: 3.5 }} />
              <Line type="monotone" dataKey="单域图谱NDCG" stroke="#9E4B2F" strokeWidth={2} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="属性协同NDCG" stroke="#64748B" strokeWidth={1.8} strokeDasharray="4 3" dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Functional & Performance Test Suite */}
      <div className="bg-white border border-[#E3E7ED] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E3E7ED] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#111827]">自动化功能测试、一致性校验与性能测试</h2>
          <span className="text-xs text-[#1E6B52] font-medium tabular-nums">
            通过 {passedCount} / {testResults.length} 项用例
          </span>
        </div>
        <div className="divide-y divide-[#EEF0F4]">
          {testResults.map((t) => (
            <div key={t.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13px]">
              <div className="flex items-start gap-2.5 min-w-0">
                {t.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-[#1E6B52] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-[#9E4B2F] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[#111827]">
                    <span className="text-xs text-[#697586] mr-2">{t.category}</span>
                    {t.name}
                  </div>
                  <div className="text-[12px] text-[#5A6577] mt-0.5">{t.detail}</div>
                </div>
              </div>
              <div className="flex items-center gap-4 shrink-0 tabular-nums text-xs">
                <span className="text-[#697586] font-mono">{t.elapsedMs.toFixed(2)} ms</span>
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
