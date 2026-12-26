import { EntityType, RelationType } from '../types/kg';

export const ASSETS = {
  heroArchive: '/src/assets/images/kg_hero_archive_1798298381747.jpg',
  coverScifi: '/src/assets/images/cover_scifi_cinema_1798298383458.jpg',
  coverDrama: '/src/assets/images/cover_poetic_drama_1798298382741.jpg',
  coverScore: '/src/assets/images/cover_score_animation_1798298381500.jpg',
} as const;

export const ENTITY_META: Record<
  EntityType,
  { label: string; enLabel: string; color: string; tint: string; radius: number; description: string }
> = {
  Movie: {
    label: '电影',
    enLabel: 'Movie',
    color: '#2B4C7E',
    tint: '#EEF3F9',
    radius: 17,
    description: '核心推荐目标实体，含上映年份、豆瓣/TMDB归一化评分与时长',
  },
  Book: {
    label: '图书',
    enLabel: 'Book',
    color: '#1E6B52',
    tint: '#EBF4F0',
    radius: 15,
    description: '文学原著与非虚构著作，提供改编溯源与思想主题桥接',
  },
  Music: {
    label: '音乐',
    enLabel: 'Music',
    color: '#9E4B2F',
    tint: '#F8EFEA',
    radius: 14,
    description: '电影原声、古典曲目与独立专辑，建立听觉氛围与作曲关联',
  },
  Person: {
    label: '人物',
    enLabel: 'Person',
    color: '#6E567F',
    tint: '#F2EEF5',
    radius: 13,
    description: '跨领域创作者（导演、作家、作曲家、主演）',
  },
  Genre: {
    label: '类型',
    enLabel: 'Genre',
    color: '#475569',
    tint: '#F1F5F9',
    radius: 11,
    description: '题材分类节点，支持属性相似度向量计算',
  },
  Theme: {
    label: '主题',
    enLabel: 'Theme',
    color: '#52657A',
    tint: '#EFF2F6',
    radius: 11,
    description: '深层母题与哲学命题（如时间与记忆、自由与救赎）',
  },
  Mood: {
    label: '氛围',
    enLabel: 'Mood',
    color: '#6B7280',
    tint: '#F3F4F6',
    radius: 10,
    description: '跨电影与音乐共享的审美情绪特征',
  },
  Era: {
    label: '年代',
    enLabel: 'Era',
    color: '#78716C',
    tint: '#F5F5F4',
    radius: 9,
    description: '作品所处的历史时期或发行年代段',
  },
};

export const RELATION_META: Record<
  RelationType,
  { label: string; enLabel: string; description: string; isCrossDomain: boolean; defaultWeight: number }
> = {
  ADAPTED_FROM: {
    label: '改编自',
    enLabel: 'ADAPTED_FROM',
    description: '电影由对应文学作品改编而来（电影 → 图书）',
    isCrossDomain: true,
    defaultWeight: 1.0,
  },
  HAS_SOUNDTRACK: {
    label: '原声配乐',
    enLabel: 'HAS_SOUNDTRACK',
    description: '电影采用的原声音乐或主题曲（电影 → 音乐）',
    isCrossDomain: true,
    defaultWeight: 0.95,
  },
  INSPIRED_BY: {
    label: '灵感源于',
    enLabel: 'INSPIRED_BY',
    description: '作品间的跨媒介精神启发与母题呼应',
    isCrossDomain: true,
    defaultWeight: 0.85,
  },
  DIRECTED_BY: {
    label: '导演',
    enLabel: 'DIRECTED_BY',
    description: '电影与导演实体之间的创作归属',
    isCrossDomain: false,
    defaultWeight: 0.85,
  },
  WRITTEN_BY: {
    label: '著作者',
    enLabel: 'WRITTEN_BY',
    description: '图书与作家实体之间的创作归属',
    isCrossDomain: false,
    defaultWeight: 0.85,
  },
  COMPOSED_BY: {
    label: '作曲',
    enLabel: 'COMPOSED_BY',
    description: '音乐/原声与作曲家实体之间的归属',
    isCrossDomain: false,
    defaultWeight: 0.85,
  },
  ACTED_IN: {
    label: '主演',
    enLabel: 'ACTED_IN',
    description: '演员参与演出的电影作品',
    isCrossDomain: false,
    defaultWeight: 0.72,
  },
  HAS_GENRE: {
    label: '属于类型',
    enLabel: 'HAS_GENRE',
    description: '作品所属题材类型标签',
    isCrossDomain: false,
    defaultWeight: 0.65,
  },
  SHARES_THEME: {
    label: '共享主题',
    enLabel: 'SHARES_THEME',
    description: '连接电影、图书与音乐的深层语义母题',
    isCrossDomain: true,
    defaultWeight: 0.82,
  },
  HAS_MOOD: {
    label: '营造氛围',
    enLabel: 'HAS_MOOD',
    description: '作品所传达的情感与审美氛围',
    isCrossDomain: true,
    defaultWeight: 0.68,
  },
  PRODUCED_IN: {
    label: '所属年代',
    enLabel: 'PRODUCED_IN',
    description: '作品发行的年代区间',
    isCrossDomain: false,
    defaultWeight: 0.4,
  },
};

export const PRIMARY_ENTITY_ORDER: EntityType[] = [
  'Movie',
  'Book',
  'Music',
  'Person',
  'Genre',
  'Theme',
  'Mood',
  'Era',
];

export const ALL_RELATION_TYPES: RelationType[] = [
  'ADAPTED_FROM',
  'HAS_SOUNDTRACK',
  'INSPIRED_BY',
  'DIRECTED_BY',
  'WRITTEN_BY',
  'COMPOSED_BY',
  'ACTED_IN',
  'SHARES_THEME',
  'HAS_GENRE',
  'HAS_MOOD',
  'PRODUCED_IN',
];

export function getCoverImage(variant?: 'scifi' | 'drama' | 'score'): string {
  if (variant === 'scifi') return ASSETS.coverScifi;
  if (variant === 'score') return ASSETS.coverScore;
  return ASSETS.coverDrama;
}
