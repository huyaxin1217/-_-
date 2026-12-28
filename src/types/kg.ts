export type EntityType =
  | 'Movie'
  | 'Book'
  | 'Music'
  | 'Person'
  | 'Genre'
  | 'Theme'
  | 'Mood'
  | 'Era';

export type RelationType =
  | 'ADAPTED_FROM'
  | 'HAS_SOUNDTRACK'
  | 'DIRECTED_BY'
  | 'WRITTEN_BY'
  | 'COMPOSED_BY'
  | 'ACTED_IN'
  | 'HAS_GENRE'
  | 'SHARES_THEME'
  | 'HAS_MOOD'
  | 'PRODUCED_IN'
  | 'INSPIRED_BY';

export type DomainSource = 'TMDB/豆瓣电影' | '豆瓣读书/OpenLibrary' | '网易云音乐/MusicBrainz' | 'Wikidata对齐' | 'MovieLens公开集' | 'DeepSeek补全' | '人工维护' | '三元组抽取';

export interface EntityNode {
  id: string;
  name: string;
  enName?: string;
  type: EntityType;
  year?: number;
  rating?: number; // 0-10 normalized
  popularity?: number; // 0-100 normalized
  duration?: number; // minutes (Movie), pages (Book), seconds (Music)
  country?: string;
  role?: string; // for Person: 导演/作家/作曲家/演员
  description?: string;
  source?: DomainSource;
  coverVariant?: 'scifi' | 'drama' | 'score';
  aliases?: string[];
}

export interface RelationEdge {
  id: string;
  source: string;
  target: string;
  type: RelationType;
  weight: number; // 0-1 semantic edge strength
  evidence?: string;
}

export interface KnowledgeGraphData {
  nodes: EntityNode[];
  edges: RelationEdge[];
}

export interface RawSourceRecord {
  rawId: string;
  source: 'TMDB/豆瓣电影' | '豆瓣读书/OpenLibrary' | '网易云音乐/MusicBrainz' | 'Wikidata公开库' | 'MovieLens公开集';
  domain: 'Movie' | 'Book' | 'Music';
  title: string;
  creator: string | null;
  year: number | null;
  rating: number | null;
  durationOrLength: number | null; // minutes / pages / seconds
  genre: string | null;
  country: string | null;
  description: string | null;
}

export type CleaningIssueType = 'missing_value' | 'duplicate' | 'anomaly_year' | 'anomaly_rating' | 'anomaly_duration' | 'format_normalize';

export interface CleaningIssue {
  type: CleaningIssueType;
  field: string;
  before: string;
  after: string;
  action: 'imputed' | 'dropped' | 'normalized' | 'deduplicated';
}

export interface CleanedRecordResult {
  raw: RawSourceRecord;
  status: 'kept' | 'repaired' | 'dropped';
  unified: {
    entityId: string;
    domain: 'Movie' | 'Book' | 'Music';
    name: string;
    creator: string;
    year: number;
    rating: number;
    duration: number;
    genre: string;
    country: string;
    source: DomainSource;
    description: string;
  } | null;
  issues: CleaningIssue[];
}

export interface CleanedImportItem {
  node: EntityNode;
  creator?: string;
  genre?: string;
}

export interface CleaningRuleConfig {
  handleMissing: boolean;
  deduplicate: boolean;
  filterAnomalies: boolean;
  normalizeFormat: boolean;
  missingStrategy: 'impute' | 'drop';
}

export interface AlignmentCandidate {
  id: string;
  entityType: EntityType;
  leftName: string;
  leftSource: string;
  leftMeta: string;
  rightName: string;
  rightSource: string;
  rightMeta: string;
  targetNodeId: string;
  status: 'pending' | 'merged' | 'rejected';
}

export interface ExtractedTriple {
  id: string;
  headName: string;
  headType: EntityType;
  relation: RelationType;
  tailName: string;
  tailType: EntityType;
  confidence: number;
  snippet: string;
  added?: boolean;
}

export interface PathStep {
  nodeId: string;
  nodeName: string;
  nodeType: EntityType;
  edgeType?: RelationType;
  edgeDirection?: 'out' | 'in';
}

export interface SemanticPath {
  steps: PathStep[];
  score: number;
  isCrossDomain: boolean;
  sourceSeedId: string;
  sourceSeedName: string;
  sourceSeedDomain: EntityType;
  summary: string;
}

export interface UserInteraction {
  nodeId: string;
  rating: number; // 1-5
}

export interface UserProfile {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  interactions: UserInteraction[];
  preferredGenres: string[];
  preferredThemes: string[];
  isColdStart?: boolean;
  holdoutMovieIds?: string[]; // ground truth for offline evaluation
}

export type AlgorithmMode = 'kg_cross' | 'kg_single' | 'item_cf' | 'popularity';

export interface AlgorithmParams {
  alphaPath: number;     // multi-hop semantic path score
  betaCross: number;     // cross-domain bridge boost (Book/Music -> Movie)
  gammaAttr: number;     // attribute/genre/theme/mood cosine similarity
  deltaQuality: number;  // normalized rating/popularity prior
  mmrLambda: number;     // relevance vs diversity (1 = pure relevance)
  topK: number;
}

export interface ScoreBreakdown {
  pathScore: number;
  crossDomainScore: number;
  attrScore: number;
  qualityScore: number;
  total: number;
}

export interface RecommendationItem {
  movie: EntityNode;
  score: number;
  breakdown: ScoreBreakdown;
  evidencePaths: SemanticPath[];
  sharedGenres: string[];
  sharedThemes: string[];
  sharedMoods: string[];
  linkedBooks: string[];
  linkedMusic: string[];
  linkedPeople: string[];
  reasonSummary: string;
  rank: number;
}

export interface EvalAlgorithmMetrics {
  algorithm: AlgorithmMode;
  label: string;
  precision: number;
  recall: number;
  f1: number;
  ndcg: number;
  hitRate: number;
  coverage: number;
  diversity: number;
  avgLatencyMs: number;
}

export interface TestCaseResult {
  id: string;
  category: '功能测试' | '数据一致性' | '性能测试';
  name: string;
  assertion: string;
  passed: boolean;
  elapsedMs: number;
  detail: string;
}

export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  byType: Record<EntityType, number>;
  byRelation: Record<RelationType, number>;
  crossDomainEdges: number;
  avgDegree: number;
  density: number;
  connectedComponents: number;
}

export type NavModule =
  | 'overview'
  | 'data'
  | 'kg_build'
  | 'graph'
  | 'recommend'
  | 'evaluate';

export type EnrichSourceModule = '跨域电影推荐' | '路径查找' | '数据维护';

export type EnrichProvider = 'Wikidata公开库' | 'OpenLibrary公开库' | 'MusicBrainz公开库' | 'DeepSeek兜底';

export interface EnrichSourceRef {
  url: string;
  title?: string;
}

export interface IncrementalBuildLog {
  id: string;
  timestamp: string;
  sourceModule: EnrichSourceModule;
  provider?: EnrichProvider;
  sources?: EnrichSourceRef[];
  query: string;
  addedNodes: Array<{ id: string; name: string; type: EntityType }>;
  addedEdges: Array<{ sourceName: string; relation: RelationType; targetName: string }>;
}
