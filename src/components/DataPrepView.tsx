import React, { useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Globe, Loader2, Play, Plus, RotateCcw, Upload } from 'lucide-react';
import {
  CleanedImportItem,
  CleanedRecordResult,
  CleaningRuleConfig,
  RawSourceRecord,
} from '../types/kg';
import { RAW_DIRTY_RECORDS } from '../data/seedGraph';
import { runPreprocessingPipeline } from '../lib/preprocessor';
import {
  detectCsvFormat,
  downloadCsvTemplate,
  MovieLensPreview,
  parseCsvToRawRecords,
  parseMovieLensCsv,
  sliceMovieLensRecords,
} from '../lib/csvHelper';
import { GroundedSource } from '../lib/kgEnrichClient';

interface DataPrepViewProps {
  existingNodeNames: Set<string>;
  onImportToGraph: (items: CleanedImportItem[]) => { addedNodes: number; addedEdges: number };
  onNotify: (msg: string) => void;
}

const SCHEMA_MAPPING = [
  { unified: 'entityId', movie: 'tmdb_id / subject_id', book: 'isbn_13 / book_id', music: 'mbid / track_id', note: '统一主键前缀 (m_/b_/s_)' },
  { unified: 'name', movie: 'title（去除年份后缀）', book: 'title（去除书名号）', music: 'track_name（去除OST后缀）', note: 'Trim + 规范化' },
  { unified: 'creator', movie: 'director / cast', book: 'author', music: 'artist / composer', note: '映射为 Person 实体' },
  { unified: 'year', movie: 'release_date[:4]', book: 'pub_year', music: 'release_year', note: '边界校验 [1880, 2026]' },
  { unified: 'rating', movie: 'vote_average (0–10)', book: 'avg_rating (0–10)', music: 'popularity_score (0–10)', note: '统一十分制归一化' },
  { unified: 'duration', movie: 'runtime (分钟)', book: 'page_count (页)', music: 'duration_sec (秒)', note: '非正值修复/剔除' },
];

export const DataPrepView: React.FC<DataPrepViewProps> = ({
  existingNodeNames,
  onImportToGraph,
  onNotify,
}) => {
  const [rawRecords, setRawRecords] = useState<RawSourceRecord[]>(RAW_DIRTY_RECORDS);
  const [rules, setRules] = useState<CleaningRuleConfig>({
    handleMissing: true,
    deduplicate: true,
    filterAnomalies: true,
    normalizeFormat: true,
    missingStrategy: 'impute',
  });
  const [domainFilter, setDomainFilter] = useState<'ALL' | 'Movie' | 'Book' | 'Music'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'repaired' | 'dropped' | 'kept'>('ALL');
  const [search, setSearch] = useState('');
  const [syncedOnce, setSyncedOnce] = useState(false);
  const [runStamp, setRunStamp] = useState(0);
  const [batchKeyword, setBatchKeyword] = useState('宫崎骏');
  const [batchDomain, setBatchDomain] = useState<'ALL' | 'Movie' | 'Book' | 'Music'>('Movie');
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchSources, setBatchSources] = useState<GroundedSource[]>([]);
  const [mlPreview, setMlPreview] = useState<MovieLensPreview | null>(null);
  const [mlLimit, setMlLimit] = useState<number>(100);
  const [mlMinYear, setMlMinYear] = useState<string>('2000');
  const [mlSortMode, setMlSortMode] = useState<'recent' | 'original'>('recent');
  const [visibleRows, setVisibleRows] = useState<number>(100);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const pipelineOutput = useMemo(() => {
    void runStamp;
    return runPreprocessingPipeline(rawRecords, rules);
  }, [rawRecords, rules, runStamp]);

  const filteredResults = useMemo(() => {
    return pipelineOutput.results.filter((r) => {
      if (domainFilter !== 'ALL' && r.raw.domain !== domainFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${r.raw.rawId} ${r.raw.title} ${r.raw.creator ?? ''} ${r.raw.genre ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pipelineOutput.results, domainFilter, statusFilter, search]);

  const chartData = useMemo(() => {
    const domains: Array<'Movie' | 'Book' | 'Music'> = ['Movie', 'Book', 'Music'];
    const labels = { Movie: '电影', Book: '图书', Music: '音乐' };
    return domains.map((d) => ({
      domain: labels[d],
      原始记录: rawRecords.filter((x) => x.domain === d).length,
      清洗后有效: pipelineOutput.results.filter((x) => x.raw.domain === d && x.status !== 'dropped').length,
      问题修复项: pipelineOutput.results
        .filter((x) => x.raw.domain === d)
        .reduce((acc, x) => acc + x.issues.length, 0),
    }));
  }, [rawRecords, pipelineOutput.results]);

  const handleExportJson = () => {
    const cleanRows = pipelineOutput.results
      .filter((r) => r.unified !== null)
      .map((r) => r.unified);
    const blob = new Blob([JSON.stringify(cleanRows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cleaned_cross_domain_dataset.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已导出 ${cleanRows.length} 条清洗后统一数据 JSON`);
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isCsv = file.name.toLowerCase().endsWith('.csv');
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (isCsv) {
        const format = detectCsvFormat(content);
        if (format === 'movielens') {
          const { preview, error } = parseMovieLensCsv(content, file.name);
          if (error || !preview) {
            onNotify(error || 'MovieLens 文件解析失败');
          } else {
            setMlPreview(preview);
            onNotify(`已识别 MovieLens 数据集「${file.name}」（共 ${preview.totalCount.toLocaleString()} 部电影），请确认导入条数与年份范围`);
          }
          return;
        }
        const { records, error } = parseCsvToRawRecords(content);
        if (error) {
          onNotify(error);
        } else {
          setRawRecords((prev) => {
            const existingIds = new Set(prev.map((r) => r.rawId));
            const unique = records.filter((r) => !existingIds.has(r.rawId));
            return [...unique, ...prev];
          });
          setVisibleRows(100);
          onNotify(`已从 CSV 导入 ${records.length} 条待清洗记录`);
        }
      } else {
        try {
          const parsed = JSON.parse(content);
          if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].title) {
            setRawRecords((prev) => [...parsed, ...prev]);
            setVisibleRows(100);
            onNotify(`成功从 JSON 导入 ${parsed.length} 条待清洗记录`);
          } else {
            onNotify('JSON 格式需为包含 title / domain 字段的数组');
          }
        } catch {
          onNotify('文件解析失败，请确认 CSV 或 JSON 格式有效');
        }
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const mlMatchedCount = useMemo(() => {
    if (!mlPreview) return 0;
    const minY = mlMinYear === 'ALL' ? null : Number(mlMinYear);
    return minY === null
      ? mlPreview.totalCount
      : mlPreview.allRecords.filter((r) => r.year !== null && r.year >= minY).length;
  }, [mlPreview, mlMinYear]);

  const mlSamplePreview = useMemo(() => {
    if (!mlPreview) return [];
    const minY = mlMinYear === 'ALL' ? null : Number(mlMinYear);
    return sliceMovieLensRecords(mlPreview.allRecords, {
      limit: 3,
      minYear: minY,
      sortMode: mlSortMode,
    });
  }, [mlPreview, mlMinYear, mlSortMode]);

  const handleConfirmMovieLensImport = () => {
    if (!mlPreview) return;
    const minY = mlMinYear === 'ALL' ? null : Number(mlMinYear);
    const sliced = sliceMovieLensRecords(mlPreview.allRecords, {
      limit: mlLimit,
      minYear: minY,
      sortMode: mlSortMode,
    });
    if (sliced.length === 0) {
      onNotify('当前年份筛选下没有匹配的电影，请放宽年份条件');
      return;
    }
    let addedCount = 0;
    setRawRecords((prev) => {
      const existingIds = new Set(prev.map((r) => r.rawId));
      const unique = sliced.filter((r) => !existingIds.has(r.rawId));
      addedCount = unique.length;
      return [...unique, ...prev];
    });
    setMlPreview(null);
    setVisibleRows(100);
    onNotify(
      addedCount > 0
        ? `已从 MovieLens 导入 ${addedCount} 部电影（已拆出年份、还原片名并翻译中文类型）`
        : '所选电影已在待清洗队列中，未重复导入'
    );
  };

  const handleBatchCollect = async (overrideKeyword?: string) => {
    const kw = (overrideKeyword ?? batchKeyword).trim();
    if (!kw || batchLoading) return;
    if (overrideKeyword) setBatchKeyword(overrideKeyword);
    setBatchLoading(true);
    setBatchError(null);
    try {
      const res = await fetch('/api/kg/batch-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: kw, domain: batchDomain, limit: 8 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `采集失败 (HTTP ${res.status})`);
      }
      const fetched = Array.isArray(data.records) ? (data.records as RawSourceRecord[]) : [];
      if (fetched.length === 0) {
        throw new Error('未获取到有效记录');
      }
      setRawRecords((prev) => {
        const existingIds = new Set(prev.map((r) => r.rawId));
        const unique = fetched.filter((r) => !existingIds.has(r.rawId));
        return [...unique, ...prev];
      });
      setBatchSources(Array.isArray(data.sources) ? data.sources : []);
      onNotify(
        `已从 ${data.provider || '公开知识库'} 拉取 ${fetched.length} 条真实样本并加入待清洗队列（保留真实缺失字段供清洗演示）`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '公开知识库采集失败';
      setBatchError(msg);
      onNotify(msg);
    } finally {
      setBatchLoading(false);
    }
  };

  const handleResetRaw = () => {
    setRawRecords(RAW_DIRTY_RECORDS);
    setBatchSources([]);
    setBatchError(null);
    onNotify('已恢复初始演示原始样本');
  };

  const handleSyncToGraph = () => {
    const candidates: CleanedImportItem[] = pipelineOutput.results
      .filter(
        (r): r is CleanedRecordResult & { unified: NonNullable<CleanedRecordResult['unified']> } =>
          r.unified !== null
      )
      .filter((r) => !existingNodeNames.has(r.unified.name))
      .map((r) => ({
        node: {
          id: r.unified.entityId,
          name: r.unified.name,
          type: r.unified.domain,
          year: r.unified.year,
          rating: r.unified.rating,
          popularity: 78,
          duration: r.unified.duration,
          country: r.unified.country,
          source: r.unified.source,
          description: r.unified.description,
          coverVariant: r.unified.domain === 'Movie' ? 'drama' : undefined,
        },
        creator: r.unified.creator,
        genre: r.unified.genre,
      }));
    const { addedNodes, addedEdges } = onImportToGraph(candidates);
    setSyncedOnce(true);
    onNotify(
      addedNodes > 0 || addedEdges > 0
        ? `已写入 ${addedNodes} 个实体节点，并自动建立 ${addedEdges} 条创作者/类型/年代关系边`
        : '所有清洗实体已在图谱中存在，无需重复导入'
    );
  };

  const statusLabel: Record<CleanedRecordResult['status'], { text: string; cls: string }> = {
    kept: { text: '原始合格', cls: 'text-[#1E6B52]' },
    repaired: { text: '已清洗修复', cls: 'text-[#2B4C7E]' },
    dropped: { text: '已剔除/去重', cls: 'text-[#9E4B2F]' },
  };

  return (
    <div className="space-y-8">
      {/* Apple Editorial Header Toolbar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[#6E6E73]">01 · 数据预处理</div>
          <h1 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-[#1D1D1F]">
            多源数据收集与清洗流水线
          </h1>
          <p className="text-[14.5px] text-[#6E6E73] max-w-2xl">
            对电影、图书、音乐三域异构数据进行字段对齐、缺失值处理、重复记录消歧与异常修正（支持直接上传 MovieLens <span className="font-mono text-[13px] text-[#1D1D1F]">movies.csv</span>）。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.json"
            onChange={handleUploadFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => {
              downloadCsvTemplate();
              onNotify('已下载 CSV 导入模板（可用 Excel 直接打开编辑）');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium bg-white border border-black/[0.08] text-[#515154] rounded-full hover:bg-[#FBFBFD] hover:text-[#1D1D1F] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            CSV 模板
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium bg-white border border-black/[0.08] text-[#1D1D1F] rounded-full hover:bg-[#FBFBFD] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            导入 CSV / JSON
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium bg-white border border-black/[0.08] text-[#1D1D1F] rounded-full hover:bg-[#FBFBFD] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            导出数据
          </button>
          <button
            type="button"
            onClick={handleSyncToGraph}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-medium bg-[#0071E3] text-white rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {syncedOnce ? '再次同步图谱' : '写入图谱'}
          </button>
        </div>
      </div>

      {/* MovieLens Import Options Panel */}
      {mlPreview && (
        <div className="apple-surface rounded-[24px] p-6 ring-1 ring-[#0071E3]/25 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[#1D1D1F]">
                已识别 MovieLens 电影数据集 · {mlPreview.fileName}
              </h2>
              <p className="text-[12.5px] text-[#6E6E73] mt-0.5 tabular-nums">
                共解析出 {mlPreview.totalCount.toLocaleString()} 部电影
                {mlPreview.yearMin && mlPreview.yearMax ? `（年份跨度 ${mlPreview.yearMin}–${mlPreview.yearMax}）` : ''}
                ，当前筛选命中 {mlMatchedCount.toLocaleString()} 部。已自动拆分年份、还原英文冠词并将类型译为中文；导演、评分、时长、国家保留真实空值供清洗规则演示。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMlPreview(null)}
              className="text-[12.5px] text-[#6E6E73] hover:text-[#1D1D1F] whitespace-nowrap shrink-0 self-start"
            >
              取消
            </button>
          </div>

          <div className="flex flex-col md:flex-row md:items-center gap-3 text-[12.5px]">
            <label className="flex items-center gap-2 text-[#515154]">
              <span>导入条数</span>
              <select
                value={mlLimit}
                onChange={(e) => setMlLimit(Number(e.target.value))}
                className="px-3 py-1.5 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] tabular-nums"
              >
                <option value={50}>前 50 部（推荐演示）</option>
                <option value={100}>前 100 部</option>
                <option value={200}>前 200 部</option>
                <option value={500}>前 500 部</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[#515154]">
              <span>年份范围</span>
              <select
                value={mlMinYear}
                onChange={(e) => setMlMinYear(e.target.value)}
                className="px-3 py-1.5 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
              >
                <option value="2010">2010 年及以后</option>
                <option value="2000">2000 年及以后</option>
                <option value="1990">1990 年及以后</option>
                <option value="ALL">全部年份</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[#515154]">
              <span>选取顺序</span>
              <select
                value={mlSortMode}
                onChange={(e) => setMlSortMode(e.target.value as 'recent' | 'original')}
                className="px-3 py-1.5 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F]"
              >
                <option value="recent">最新年份优先</option>
                <option value="original">按原文件顺序</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleConfirmMovieLensImport}
              className="md:ml-auto inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-[#0071E3] text-white font-medium rounded-full hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              导入至待清洗队列
            </button>
          </div>

          {mlSamplePreview.length > 0 && (
            <div className="pt-3 border-t border-black/[0.06] text-[12px] text-[#6E6E73] space-y-1">
              <div className="font-medium text-[#515154]">转换预览（前 {mlSamplePreview.length} 条）：</div>
              {mlSamplePreview.map((item) => (
                <div key={item.rawId} className="flex flex-wrap items-center gap-x-2">
                  <span className="font-mono text-[#86868B]">{item.rawId}</span>
                  <span className="text-[#1D1D1F] font-medium">{item.title}</span>
                  <span className="tabular-nums text-[#515154]">{item.year ?? '无年份'}</span>
                  <span className="text-[#0066CC]">{item.genre ?? '未标注类型'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* One-Click Batch Collection from Public Knowledge Base */}
      <div className="apple-surface rounded-[24px] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0071E3]" />
              一键从公开知识库采集真实样本
            </h2>
            <p className="text-[12.5px] text-[#6E6E73] mt-0.5">
              无需爬虫，直接从 Wikidata / OpenLibrary 批量拉取真实作品加入待清洗列表；保留原始缺失项以便直观演示清洗与自动连线入库。
            </p>
          </div>
          {rawRecords.length > RAW_DIRTY_RECORDS.length && (
            <button
              type="button"
              onClick={handleResetRaw}
              className="inline-flex items-center gap-1 text-[12px] text-[#6E6E73] hover:text-[#1D1D1F] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              恢复初始样本
            </button>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 text-[13px]">
          <select
            value={batchDomain}
            onChange={(e) => setBatchDomain(e.target.value as 'ALL' | 'Movie' | 'Book' | 'Music')}
            className="px-3.5 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] sm:w-28"
          >
            <option value="ALL">全部领域</option>
            <option value="Movie">电影</option>
            <option value="Book">图书</option>
            <option value="Music">音乐</option>
          </select>
          <input
            value={batchKeyword}
            onChange={(e) => setBatchKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleBatchCollect();
              }
            }}
            placeholder="输入主题或创作者，如：宫崎骏、科幻、诺兰、村上春树…"
            className="flex-1 px-4 py-2 border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] placeholder:text-[#86868B]"
          />
          <button
            type="button"
            disabled={batchLoading}
            onClick={() => handleBatchCollect()}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2 bg-[#1D1D1F] text-white font-medium rounded-full hover:bg-[#333336] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {batchLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Globe className="w-3.5 h-3.5" />
            )}
            {batchLoading ? '采集中…' : '拉取一批样本'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-[#6E6E73]">快捷尝试：</span>
          {[
            { label: '宫崎骏', kw: '宫崎骏', domain: 'Movie' as const },
            { label: '科幻电影', kw: '科幻', domain: 'Movie' as const },
            { label: '村上春树', kw: '村上春树', domain: 'Book' as const },
            { label: '坂本龙一', kw: '坂本龙一', domain: 'Music' as const },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setBatchDomain(preset.domain);
                setBatchKeyword(preset.kw);
              }}
              className="px-3 py-1 rounded-full bg-[#F5F5F7] text-[#515154] hover:bg-[#E8E8ED] hover:text-[#1D1D1F] transition-colors whitespace-nowrap shrink-0"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {batchError && <div className="text-[12.5px] text-[#9E4B2F]">{batchError}</div>}
        {batchSources.length > 0 && (
          <div className="text-[11.5px] text-[#6E6E73] flex flex-wrap gap-x-3 gap-y-1">
            <span>本次样本来源：</span>
            {batchSources.map((s) => (
              <a
                key={s.url}
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="text-[#0066CC] hover:underline truncate max-w-[200px]"
              >
                {s.title || s.url}
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Cleaning Rules + Summary KPIs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 apple-surface rounded-[24px] p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between pb-3.5 border-b border-black/[0.06]">
              <h2 className="text-[16px] font-semibold text-[#1D1D1F]">预处理规则配置</h2>
              <button
                type="button"
                onClick={() => {
                  setRunStamp((s) => s + 1);
                  onNotify('已完成一轮多源数据清洗流水线计算');
                }}
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#0066CC] hover:underline whitespace-nowrap"
              >
                <Play className="w-3 h-3" />
                重新执行
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              {[
                { key: 'normalizeFormat' as const, title: '标题与字段规范化', sub: '去除书名号、年份括注、OST 后缀与多余空格' },
                { key: 'deduplicate' as const, title: '跨源重复记录去重', sub: '按规范化标题 + 领域键识别并合并重复条目' },
                { key: 'handleMissing' as const, title: '缺失值检测与处理', sub: '检测创作者、年份、评分、时长、国家空值' },
                { key: 'filterAnomalies' as const, title: '异常边界数值修正', sub: '修复年份(>2026)、评分(>10或<0)、负时长' },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 cursor-pointer py-0.5"
                >
                  <input
                    type="checkbox"
                    checked={rules[item.key]}
                    onChange={(e) =>
                      setRules((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="mt-1 accent-[#0071E3]"
                  />
                  <div>
                    <div className="text-[13.5px] font-medium text-[#1D1D1F]">{item.title}</div>
                    <div className="text-[12px] text-[#6E6E73]">{item.sub}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-black/[0.06] flex items-center justify-between text-[12.5px]">
            <span className="text-[#515154]">缺失值策略</span>
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#E8E8ED] rounded-full">
              <button
                type="button"
                onClick={() => setRules((r) => ({ ...r, missingStrategy: 'impute' }))}
                className={`px-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors ${
                  rules.missingStrategy === 'impute'
                    ? 'bg-white text-[#1D1D1F] shadow-xs'
                    : 'text-[#515154]'
                }`}
              >
                域均值插补
              </button>
              <button
                type="button"
                onClick={() => setRules((r) => ({ ...r, missingStrategy: 'drop' }))}
                className={`px-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors ${
                  rules.missingStrategy === 'drop'
                    ? 'bg-white text-[#1D1D1F] shadow-xs'
                    : 'text-[#515154]'
                }`}
              >
                整行剔除
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 apple-surface rounded-[24px] p-6 flex flex-col gap-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-black/[0.06]">
            <div>
              <div className="text-[12px] text-[#6E6E73]">原始输入</div>
              <div className="text-[28px] font-bold tracking-[-0.025em] text-[#1D1D1F] tabular-nums mt-0.5 leading-none">
                {pipelineOutput.summary.totalRaw}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[#6E6E73]">清洗修复</div>
              <div className="text-[28px] font-bold tracking-[-0.025em] text-[#0071E3] tabular-nums mt-0.5 leading-none">
                {pipelineOutput.summary.repaired}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[#6E6E73]">去重/剔除</div>
              <div className="text-[28px] font-bold tracking-[-0.025em] text-[#9E4B2F] tabular-nums mt-0.5 leading-none">
                {pipelineOutput.summary.dropped}
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[#6E6E73]">问题处理总数</div>
              <div className="text-[28px] font-bold tracking-[-0.025em] text-[#1E6B52] tabular-nums mt-0.5 leading-none">
                {pipelineOutput.summary.missingHandled +
                  pipelineOutput.summary.duplicatesRemoved +
                  pipelineOutput.summary.anomaliesHandled +
                  pipelineOutput.summary.normalizedCount}
              </div>
            </div>
          </div>

          <div className="h-[210px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" vertical={false} />
                <XAxis dataKey="domain" tick={{ fill: '#515154', fontSize: 12 }} axisLine={{ stroke: 'rgba(0,0,0,0.08)' }} tickLine={false} />
                <YAxis tick={{ fill: '#86868B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(0,0,0,0.025)' }}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1px solid rgba(0,0,0,0.08)',
                    boxShadow: '0 12px 30px -10px rgba(0,0,0,0.16)',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="原始记录" fill="#D2D2D7" radius={[6, 6, 0, 0]} maxBarSize={28} />
                <Bar dataKey="清洗后有效" fill="#0071E3" radius={[6, 6, 0, 0]} maxBarSize={28} />
                <Bar dataKey="问题修复项" fill="#9E4B2F" radius={[6, 6, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Cleaning Detail Table */}
      <div className="apple-surface rounded-[24px] overflow-hidden">
        <div className="p-5 border-b border-black/[0.06] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#E8E8ED] rounded-full">
              {(['ALL', 'Movie', 'Book', 'Music'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDomainFilter(d)}
                  className={`px-3 py-1 text-[12px] font-medium rounded-full whitespace-nowrap transition-colors ${
                    domainFilter === d ? 'bg-white text-[#1D1D1F] shadow-xs' : 'text-[#515154]'
                  }`}
                >
                  {d === 'ALL' ? '全部领域' : d === 'Movie' ? '电影' : d === 'Book' ? '图书' : '音乐'}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#E8E8ED] rounded-full">
              {(['ALL', 'repaired', 'dropped', 'kept'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`px-3 py-1 text-[12px] font-medium rounded-full whitespace-nowrap transition-colors ${
                    statusFilter === s ? 'bg-white text-[#1D1D1F] shadow-xs' : 'text-[#515154]'
                  }`}
                >
                  {s === 'ALL' ? '全部状态' : s === 'repaired' ? '已修复' : s === 'dropped' ? '已剔除' : '原始合格'}
                </button>
              ))}
            </div>
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题、创作者或原始编号…"
            className="w-full lg:w-64 px-4 py-1.5 text-[12.5px] border border-black/[0.08] rounded-full bg-[#F5F5F7] text-[#1D1D1F] placeholder:text-[#86868B]"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="bg-[#FBFBFD] border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
                <th className="py-3 px-5 font-medium whitespace-nowrap">编号</th>
                <th className="py-3 px-3.5 font-medium whitespace-nowrap">领域</th>
                <th className="py-3 px-3.5 font-medium whitespace-nowrap">原始标题 → 规范名称</th>
                <th className="py-3 px-3.5 font-medium whitespace-nowrap">年份 / 评分 / 长度</th>
                <th className="py-3 px-3.5 font-medium whitespace-nowrap">状态</th>
                <th className="py-3 px-5 font-medium">清洗与修复日志</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {filteredResults.slice(0, visibleRows).map((row) => (
                <tr key={row.raw.rawId} className="hover:bg-[#F5F5F7]/70 transition-colors">
                  <td className="py-3 px-5 font-mono text-[12px] text-[#6E6E73] whitespace-nowrap">
                    {row.raw.rawId}
                  </td>
                  <td className="py-3 px-3.5 whitespace-nowrap text-[#515154]">
                    {row.raw.domain === 'Movie' ? '电影' : row.raw.domain === 'Book' ? '图书' : '音乐'}
                  </td>
                  <td className="py-3 px-3.5">
                    <div className="font-medium text-[#1D1D1F]">
                      {row.unified ? row.unified.name : row.raw.title}
                    </div>
                    {row.unified && row.unified.name !== row.raw.title && (
                      <div className="text-[11.5px] text-[#86868B]">原始：{row.raw.title}</div>
                    )}
                  </td>
                  <td className="py-3 px-3.5 font-mono text-[12px] tabular-nums text-[#515154] whitespace-nowrap">
                    {row.unified
                      ? `${row.unified.year} · ${row.unified.rating.toFixed(1)} · ${row.unified.duration}`
                      : `${row.raw.year ?? 'NULL'} · ${row.raw.rating ?? 'NULL'} · ${row.raw.durationOrLength ?? 'NULL'}`}
                  </td>
                  <td className={`py-3 px-3.5 text-[12px] font-medium whitespace-nowrap ${statusLabel[row.status].cls}`}>
                    {statusLabel[row.status].text}
                  </td>
                  <td className="py-3 px-5 text-[12px] text-[#515154]">
                    {row.issues.length === 0 ? (
                      <span className="text-[#86868B]">无异常，直接保留</span>
                    ) : (
                      row.issues.map((iss, idx) => (
                        <div key={idx} className="leading-snug">
                          {iss.field}: <span className="line-through text-[#9E4B2F]">{iss.before}</span> →{' '}
                          <span className="text-[#1E6B52]">{iss.after}</span>
                        </div>
                      ))
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredResults.length > visibleRows && (
          <div className="px-5 py-3.5 border-t border-black/[0.06] bg-[#FBFBFD] flex items-center justify-between text-[12.5px] text-[#6E6E73]">
            <span className="tabular-nums">
              当前显示前 {visibleRows} 条，共 {filteredResults.length} 条记录
            </span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setVisibleRows((v) => v + 100)}
                className="text-[#0066CC] font-medium hover:underline whitespace-nowrap"
              >
                再显示 100 条
              </button>
              <button
                type="button"
                onClick={() => setVisibleRows(filteredResults.length)}
                className="text-[#515154] hover:text-[#1D1D1F] hover:underline whitespace-nowrap"
              >
                展开全部
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Unified Schema Mapping Reference */}
      <div className="apple-surface rounded-[24px] overflow-hidden">
        <div className="px-6 py-5 border-b border-black/[0.06]">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
            多源异构数据统一字段映射规范
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="bg-[#FBFBFD] border-b border-black/[0.06] text-[12px] text-[#6E6E73]">
                <th className="py-3 px-6 font-medium">统一字段</th>
                <th className="py-3 px-3.5 font-medium">电影数据源 (TMDB/豆瓣)</th>
                <th className="py-3 px-3.5 font-medium">图书数据源 (OpenLibrary/豆瓣)</th>
                <th className="py-3 px-3.5 font-medium">音乐数据源 (MusicBrainz/网易云)</th>
                <th className="py-3 px-6 font-medium">标准化规则</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {SCHEMA_MAPPING.map((m) => (
                <tr key={m.unified} className="hover:bg-[#F5F5F7]/65 transition-colors">
                  <td className="py-3 px-6 font-mono text-[#0066CC] font-medium">{m.unified}</td>
                  <td className="py-3 px-3.5 text-[#515154]">{m.movie}</td>
                  <td className="py-3 px-3.5 text-[#515154]">{m.book}</td>
                  <td className="py-3 px-3.5 text-[#515154]">{m.music}</td>
                  <td className="py-3 px-6 text-[#6E6E73]">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
