import {
  AlgorithmMode,
  AlgorithmParams,
  EvalAlgorithmMetrics,
  KnowledgeGraphData,
  TestCaseResult,
  UserProfile,
} from '../types/kg';
import { RAW_DIRTY_RECORDS } from '../data/seedGraph';
import { buildAdjacency, buildNodeMap, executeCypherQuery, findSemanticPaths } from './graphStore';
import { runPreprocessingPipeline } from './preprocessor';
import { DEFAULT_ALGO_PARAMS, recommendMovies } from './recommender';

const ALGO_LIST: Array<{ mode: AlgorithmMode; label: string }> = [
  { mode: 'popularity', label: '热度基线 (Popularity)' },
  { mode: 'item_cf', label: '属性协同 (Item-CF)' },
  { mode: 'kg_single', label: '单域图谱 (KG-Single)' },
  { mode: 'kg_cross', label: '跨域图谱 (KG-CrossDomain)' },
];

export function evaluateAlgorithms(
  data: KnowledgeGraphData,
  users: UserProfile[],
  k: number,
  paramsOverride?: Partial<AlgorithmParams>
): EvalAlgorithmMetrics[] {
  const totalMovies = data.nodes.filter((n) => n.type === 'Movie').length || 1;
  const nodeMap = buildNodeMap(data);
  const adj = buildAdjacency(data);

  return ALGO_LIST.map(({ mode, label }) => {
    let pSum = 0;
    let rSum = 0;
    let ndcgSum = 0;
    let hitCount = 0;
    let divSum = 0;
    let totalMs = 0;
    const recommendedCatalog = new Set<string>();

    const params: AlgorithmParams = {
      ...DEFAULT_ALGO_PARAMS,
      ...paramsOverride,
      topK: k,
    };

    for (const user of users) {
      const truth = new Set(user.holdoutMovieIds || []);
      if (truth.size === 0) continue;

      const t0 = performance.now();
      const recs = recommendMovies(data, user, mode, params);
      totalMs += performance.now() - t0;

      let hits = 0;
      let dcg = 0;
      const genreSet = new Set<string>();

      recs.forEach((rec, idx) => {
        recommendedCatalog.add(rec.movie.id);
        for (const nb of adj.get(rec.movie.id) || []) {
          const nd = nodeMap.get(nb.neighborId);
          if (nd && (nd.type === 'Genre' || nd.type === 'Theme')) {
            genreSet.add(nd.name);
          }
        }
        if (truth.has(rec.movie.id)) {
          hits++;
          dcg += 1 / Math.log2(idx + 2);
        }
      });

      let idcg = 0;
      const idealHits = Math.min(truth.size, k);
      for (let i = 0; i < idealHits; i++) {
        idcg += 1 / Math.log2(i + 2);
      }

      pSum += hits / k;
      rSum += hits / truth.size;
      ndcgSum += idcg > 0 ? dcg / idcg : 0;
      if (hits > 0) hitCount++;
      divSum += Math.min(1, genreSet.size / (k * 1.4));
    }

    const n = Math.max(1, users.length);
    const precision = pSum / n;
    const recall = rSum / n;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

    return {
      algorithm: mode,
      label,
      precision: Number(precision.toFixed(3)),
      recall: Number(recall.toFixed(3)),
      f1: Number(f1.toFixed(3)),
      ndcg: Number((ndcgSum / n).toFixed(3)),
      hitRate: Number((hitCount / n).toFixed(3)),
      coverage: Number((recommendedCatalog.size / totalMovies).toFixed(3)),
      diversity: Number((divSum / n).toFixed(3)),
      avgLatencyMs: Number((totalMs / n).toFixed(2)),
    };
  });
}

export function runBetaAblationSweep(
  data: KnowledgeGraphData,
  users: UserProfile[],
  k = 8
): Array<{ beta: string; ndcg: number; recall: number; precision: number }> {
  const betas = [0, 0.1, 0.2, 0.3, 0.4, 0.5];
  return betas.map((beta) => {
    const res = evaluateAlgorithms(data, users, k, { betaCross: beta }).find(
      (r) => r.algorithm === 'kg_cross'
    )!;
    return {
      beta: beta.toFixed(1),
      ndcg: res.ndcg,
      recall: res.recall,
      precision: res.precision,
    };
  });
}

export function runSystemTestSuite(
  data: KnowledgeGraphData,
  sampleProfile: UserProfile
): TestCaseResult[] {
  const tests: TestCaseResult[] = [];

  // 1. Preprocessing test
  {
    const t0 = performance.now();
    const res = runPreprocessingPipeline(RAW_DIRTY_RECORDS, {
      handleMissing: true,
      deduplicate: true,
      filterAnomalies: true,
      normalizeFormat: true,
      missingStrategy: 'impute',
    });
    const passed = res.summary.duplicatesRemoved >= 2 && res.summary.anomaliesHandled >= 2 && res.summary.missingHandled >= 2;
    tests.push({
      id: 't_prep',
      category: '功能测试',
      name: '多源脏数据清洗与去重验证',
      assertion: 'duplicates ≥ 2 且 anomalies ≥ 2 且 missing ≥ 2',
      passed,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: `处理 ${res.summary.totalRaw} 条，修复 ${res.summary.repaired} 条，去重 ${res.summary.duplicatesRemoved} 条，修正异常 ${res.summary.anomaliesHandled} 处`,
    });
  }

  // 2. Graph schema integrity
  {
    const t0 = performance.now();
    const nodeIds = new Set(data.nodes.map((n) => n.id));
    const dangling = data.edges.filter((e) => !nodeIds.has(e.source) || !nodeIds.has(e.target)).length;
    tests.push({
      id: 't_integrity',
      category: '数据一致性',
      name: '图谱边引用完整性校验',
      assertion: '悬空边数量 = 0',
      passed: dangling === 0,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: `检查 ${data.nodes.length} 个实体节点与 ${data.edges.length} 条关系边，悬空边 ${dangling} 条`,
    });
  }

  // 3. Cross-domain edge coverage
  {
    const t0 = performance.now();
    const adapted = data.edges.filter((e) => e.type === 'ADAPTED_FROM').length;
    const ost = data.edges.filter((e) => e.type === 'HAS_SOUNDTRACK').length;
    tests.push({
      id: 't_cross_links',
      category: '数据一致性',
      name: '跨领域核心桥接关系检查',
      assertion: 'ADAPTED_FROM ≥ 10 且 HAS_SOUNDTRACK ≥ 10',
      passed: adapted >= 10 && ost >= 10,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: `改编自(电影→图书) ${adapted} 条，原声配乐(电影→音乐) ${ost} 条`,
    });
  }

  // 4. Cypher query test
  {
    const t0 = performance.now();
    const qRes = executeCypherQuery(data, 'MATCH (m:Movie)-[r:ADAPTED_FROM]->(b:Book) RETURN m, r, b LIMIT 20');
    const passed = !qRes.error && qRes.rows.length > 0;
    tests.push({
      id: 't_cypher',
      category: '功能测试',
      name: '类 Cypher 语义查询引擎验证',
      assertion: 'MATCH 查询无语法错误且返回非空记录',
      passed,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: `返回 ${qRes.rows.length} 条电影-图书关系记录`,
    });
  }

  // 5. BFS multi-hop shortest path test
  {
    const t0 = performance.now();
    const paths = findSemanticPaths(data, 'b_threebody', 'm_interstellar', 4, 3);
    const passed = paths.length > 0 && paths[0].length >= 2;
    tests.push({
      id: 't_bfs',
      category: '功能测试',
      name: '跨域多跳语义路径可达性 (三体 → 星际穿越)',
      assertion: '4 跳内至少发现 1 条语义路径',
      passed,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: paths.length > 0 ? `发现 ${paths.length} 条路径，最短 ${paths[0].length - 1} 跳` : '未找到路径',
    });
  }

  // 6. Recommendation latency test
  {
    const t0 = performance.now();
    const recs = recommendMovies(data, sampleProfile, 'kg_cross', { ...DEFAULT_ALGO_PARAMS, topK: 8 });
    const elapsed = performance.now() - t0;
    const passed = recs.length === 8 && elapsed < 50;
    tests.push({
      id: 't_rec_perf',
      category: '性能测试',
      name: '单用户跨域推荐响应耗时测试',
      assertion: '返回 8 部电影且耗时 < 50ms',
      passed,
      elapsedMs: Number(elapsed.toFixed(2)),
      detail: `生成 ${recs.length} 条带解释路径推荐结果，实测耗时 ${elapsed.toFixed(2)}ms`,
    });
  }

  // 7. No-leakage test (recommendations exclude already interacted movies)
  {
    const t0 = performance.now();
    const warmUser: UserProfile = {
      ...sampleProfile,
      interactions: [{ nodeId: 'm_interstellar', rating: 5 }, { nodeId: 'm_inception', rating: 5 }, { nodeId: 'b_threebody', rating: 5 }],
    };
    const recs = recommendMovies(data, warmUser, 'kg_cross', { ...DEFAULT_ALGO_PARAMS, topK: 10 });
    const leaked = recs.some((r) => r.movie.id === 'm_interstellar' || r.movie.id === 'm_inception');
    tests.push({
      id: 't_noleak',
      category: '数据一致性',
      name: '已交互电影去重过滤校验',
      assertion: '推荐结果不包含用户已评分电影',
      passed: !leaked,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      detail: leaked ? '检测到重复推荐已交互电影' : '已严格过滤用户历史交互集合',
    });
  }

  return tests;
}
