import type {
  CurrencyCode,
  InstrumentTag,
  RawFeedEvent,
  StarRating,
  VolatilityMultiplier,
} from './types.ts';

export type UpstreamTier = RawFeedEvent['upstreamTier'];

export interface EventClassification {
  readonly ruleId: string;
  readonly stars: StarRating;
  readonly instruments: readonly InstrumentTag[];
  readonly titleZh: string;
  readonly volatilityMult: VolatilityMultiplier | null;
  readonly traderTipZh: string | null;
}

interface EventTierRule {
  readonly id: string;
  readonly currency: CurrencyCode;
  readonly pattern: RegExp;
  readonly exclude?: RegExp;
  readonly stars: StarRating;
  readonly instruments: readonly InstrumentTag[];
  readonly minUpstreamTier?: UpstreamTier;
  readonly titleZh: string | ((rawTitle: string) => string);
  readonly volatilityMult: VolatilityMultiplier | null;
  readonly traderTipZh: string;
}

const UPSTREAM_TIER_RANK: Readonly<Record<UpstreamTier, number>> = {
  low: 1,
  medium: 2,
  high: 3,
};

const ALL_US_FOCUS: readonly InstrumentTag[] = ['NQ', 'ES', 'GC'];
const SPILLOVER_FOCUS: readonly InstrumentTag[] = ['GC', 'NQ', 'ES'];

const FOMC_MULT: VolatilityMultiplier = { avg: 3.5, nq: 2.6, es: 2.7, gc: 5.2 };
const NFP_MULT: VolatilityMultiplier = { avg: 2.3, nq: 2.2, es: 2.3, gc: 2.2 };
const CPI_MULT: VolatilityMultiplier = { avg: 2.0, nq: 2.3, es: 2.1, gc: 1.8 };
const FOMC_MINUTES_MULT: VolatilityMultiplier = { avg: 1.5, nq: 1.3, es: 1.5, gc: 1.7 };
const PPI_MULT: VolatilityMultiplier = { avg: 1.3, nq: 1.4, es: 1.3, gc: 1.2 };
const PCE_MULT: VolatilityMultiplier = { avg: 1.3, nq: 1.3, es: 1.3, gc: 1.2 };
const GDP_MULT: VolatilityMultiplier = { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 };
const RETAIL_MULT: VolatilityMultiplier = { avg: 1.2, nq: 1.3, es: 1.2, gc: 1.3 };
const CLAIMS_MULT: VolatilityMultiplier = { avg: 1.2, nq: 1.1, es: 1.2, gc: 1.2 };
const UOM_MULT: VolatilityMultiplier = { avg: 1.1, nq: 1.1, es: 1.1, gc: 1.2 };
const JOLTS_MULT: VolatilityMultiplier = { avg: 1.1, nq: 1.1, es: 1.0, gc: 1.2 };
const DURABLE_MULT: VolatilityMultiplier = { avg: 1.0, nq: 1.0, es: 1.0, gc: 1.0 };
// Empirically measured on 2018-2026 15m NAS100/SPX500/XAUUSD K-lines via scripts/measure_cb_multipliers.py
const ECB_MULT: VolatilityMultiplier = { avg: 1.3, nq: 1.3, es: 1.5, gc: 1.1 };
const ECB_PRESS_CONF_MULT: VolatilityMultiplier = { avg: 1.3, nq: 1.4, es: 1.4, gc: 1.2 };
const BOJ_MULT: VolatilityMultiplier = { avg: 1.3, nq: 1.5, es: 1.3, gc: 1.2 };
const BOJ_PRESS_CONF_MULT: VolatilityMultiplier = { avg: 1.0, nq: 1.0, es: 1.1, gc: 0.9 };
const BOE_MULT: VolatilityMultiplier = { avg: 1.1, nq: 1.0, es: 1.0, gc: 1.2 };

const FOMC_TIP =
  '14:00 声明与 14:30 发布会常走两波双向扫盘，黄金实测达平时 5.2×，勿用窄止损硬扛。';
const NFP_TIP =
  '美股开盘前 1 小时公布，新增就业与失业率背离时易双边扫损，做开盘先看盘前已消化空间。';
const CPI_TIP =
  '公布前几分钟常走出全天大段空间（纳指 2.3×），忌窄止损赌第一秒方向。';
const PPI_TIP = 'CPI 上游指标，常走一波干脆短波动，出数前后十几分钟先别追。';
const PCE_TIP =
  '美联储最看重的通胀尺子，但因比 CPI 晚约两周公布多已提前消化，仅明显意外时猛动。';
const GDP_TIP = '分清初值与修正值，初值盘前节奏偏快，修正值通常波澜不大。';
const RETAIL_TIP = '常引发开盘前十来分钟短脉冲，很少单独改写全天波幅。';
const UOM_TIP = '样本较小，很少掀大浪，按美股开盘自身节奏应对。';
const DURABLE_TIP = '易受波音大飞机订单扭曲，三品种历史波幅均无明显加成。';
const ECB_TIP =
  '2018-2026 剔除美盘 8:30 重大数据实测 1.3×（NQ 1.3× / ES 1.5× / GC 1.1×），2022 后纯盘前 15 分钟脉冲约 1.5×，远低于 FOMC/CPI。';
const BOJ_TIP =
  '2022-2026 加息周期实测中位 1.3×（NQ 1.5× / ES 1.3× / GC 1.2×），但尾部 p90 达 3.7×（2022-12-20 曾现 NQ/ES 6.4×-7.0×），亚盘持仓防意外。';
const BOE_TIP =
  '2018-2026 纯美东 07:00 实测仅 1.1×（NQ 1.0× / ES 1.0× / GC 1.2×，超级周四仅 1.1×），低于美国初请，已降级移出 3★+ 提醒。';

function detectPeriodSuffix(rawTitle: string): string {
  if (/\b(?:m\/m|mom)\b/i.test(rawTitle)) {
    return '月率';
  }
  if (/\b(?:y\/y|yoy)\b/i.test(rawTitle)) {
    return '年率';
  }
  if (/\b(?:q\/q|qoq)\b/i.test(rawTitle)) {
    return '季率';
  }
  return '';
}

function withPeriod(baseZh: string): (rawTitle: string) => string {
  return (rawTitle: string) => `${baseZh}${detectPeriodSuffix(rawTitle)}`;
}

function detectRevisionSuffix(rawTitle: string): string {
  if (/\b(?:prelim|preliminary|flash|adv|advance)\b/i.test(rawTitle)) {
    return '初值';
  }
  if (/\b(?:revised|final)\b/i.test(rawTitle)) {
    return '终值';
  }
  return '';
}

function withRevision(baseZh: string): (rawTitle: string) => string {
  return (rawTitle: string) => `${baseZh}${detectRevisionSuffix(rawTitle)}`;
}

export const EVENT_TIER_REGISTRY: readonly EventTierRule[] = [
  // 5★ catalysts
  {
    id: 'us-core-cpi',
    currency: 'USD',
    pattern: /\bcore\s+(?:cpi|inflation\s+rate|consumer\s+price\s+index)\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国核心CPI'),
    volatilityMult: CPI_MULT,
    traderTipZh: CPI_TIP,
  },
  {
    id: 'us-cpi',
    currency: 'USD',
    pattern: /\b(?:cpi|inflation\s+rate|consumer\s+price\s+index)\b/i,
    exclude: /\bcore\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国CPI'),
    volatilityMult: CPI_MULT,
    traderTipZh: CPI_TIP,
  },
  {
    id: 'us-nfp',
    currency: 'USD',
    pattern: /\bnon[\s-]?farm\s+(?:payrolls?|employment\s+change)\b/i,
    exclude: /\b(?:adp|private)\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: '美国非农就业人口',
    volatilityMult: NFP_MULT,
    traderTipZh: NFP_TIP,
  },
  {
    id: 'us-fomc-rate',
    currency: 'USD',
    pattern: /\b(?:federal\s+funds\s+rate|fomc\s+(?:interest\s+)?rate\s+decision|fed\s+interest\s+rate\s+decision)\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储利率决议',
    volatilityMult: FOMC_MULT,
    traderTipZh: FOMC_TIP,
  },
  {
    id: 'us-fomc-statement',
    currency: 'USD',
    pattern: /\bfomc\s+(?:monetary\s+policy\s+)?statement\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储货币政策声明',
    volatilityMult: FOMC_MULT,
    traderTipZh: FOMC_TIP,
  },
  {
    id: 'us-fomc-projections',
    currency: 'USD',
    pattern: /\bfomc\s+economic\s+projections\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储经济预期与点阵图',
    volatilityMult: FOMC_MULT,
    traderTipZh: FOMC_TIP,
  },
  {
    id: 'us-fomc-press-conf',
    currency: 'USD',
    pattern: /\b(?:fomc|fed|powell)\s+press\s+conference\b/i,
    stars: 5,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储新闻发布会',
    volatilityMult: FOMC_MULT,
    traderTipZh: FOMC_TIP,
  },

  // 4★ catalysts
  {
    id: 'us-fomc-minutes',
    currency: 'USD',
    pattern: /\bfomc\s+(?:meeting\s+)?minutes\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储货币政策会议纪要',
    volatilityMult: FOMC_MINUTES_MULT,
    traderTipZh:
      '旧讨论详稿，仅在释放与决议声明明显不同的鹰/鸽信号时猛动，黄金与尾盘持仓需留意。',
  },
  {
    id: 'us-powell-speaks',
    currency: 'USD',
    pattern: /\b(?:fed\s+chair\s+powell|powell\s+(?:speaks|speech|testifies)|fed\s+chair\s+speaks)\b/i,
    exclude: /\bpress\s+conference\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美联储主席鲍威尔讲话',
    volatilityMult: null,
    traderTipZh: '主席临场表态与问答最易触发利率预期重定价，讲话期间谨防双向急扫。',
  },
  {
    id: 'us-ism-mfg',
    currency: 'USD',
    pattern: /\bism\s+manufacturing\s+pmi\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美国ISM制造业PMI',
    volatilityMult: null,
    traderTipZh: '50 荣枯线与物价支付分项是核心，美股开盘后 30 分钟常引发纳指与黄金急波。',
  },
  {
    id: 'us-ism-services',
    currency: 'USD',
    pattern: /\bism\s+(?:services|non[\s-]?manufacturing)\s+pmi\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美国ISM非制造业PMI',
    volatilityMult: null,
    traderTipZh: '服务业占比高，PMI 与价格分项直接牵动降息预期，盘面反应常不亚于制造业。',
  },
  {
    id: 'us-unemployment-rate',
    currency: 'USD',
    pattern: /^unemployment\s+rate\b|\bu\.?s\.?\s+unemployment\s+rate\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美国失业率',
    volatilityMult: NFP_MULT,
    traderTipZh: '与非农同步公布，失业率与新增就业背离时极易双边扫损，勿急追第一秒。',
  },
  {
    id: 'us-ahe',
    currency: 'USD',
    pattern: /\baverage\s+hourly\s+earnings\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国平均每小时工资'),
    volatilityMult: NFP_MULT,
    traderTipZh: '与非农同步公布，薪资增速超预期易推升通胀担忧并同步压制纳指与黄金。',
  },
  {
    id: 'us-10y-auction',
    currency: 'USD',
    pattern: /\b10[\s-]?(?:y|yr|year)\s+(?:note|bond|treasury)\s+auction\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美国10年期国债拍卖',
    volatilityMult: null,
    traderTipZh: '长端美债拍卖若尾差扩大或需求遇冷，美东午后易引发黄金与纳指同步急跌。',
  },
  {
    id: 'us-30y-auction',
    currency: 'USD',
    pattern: /\b30[\s-]?(?:y|yr|year)\s+(?:bond|treasury)\s+auction\b/i,
    stars: 4,
    instruments: ALL_US_FOCUS,
    titleZh: '美国30年期国债拍卖',
    volatilityMult: null,
    traderTipZh: '超长端国债拍卖直击长债收益率，认购偏弱时留意午后黄金与科技股承压。',
  },

  // 3★ catalysts
  {
    id: 'us-core-ppi',
    currency: 'USD',
    pattern: /\bcore\s+(?:ppi|producer\s+price\s+index)\b/i,
    exclude: /\b(?:machinery|commodities|services|goods|manufacturing)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国核心PPI'),
    volatilityMult: PPI_MULT,
    traderTipZh: PPI_TIP,
  },
  {
    id: 'us-ppi',
    currency: 'USD',
    pattern: /\b(?:ppi|producer\s+price\s+index)\b.*\b(?:m\/m|y\/y|mom|yoy)\b/i,
    exclude: /\b(?:core|machinery|commodities|services|goods|manufacturing|ex\s+food)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国PPI'),
    volatilityMult: PPI_MULT,
    traderTipZh: PPI_TIP,
  },
  {
    id: 'us-core-pce',
    currency: 'USD',
    pattern: /\bcore\s+pce\s+price\s+index\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国核心PCE物价指数'),
    volatilityMult: PCE_MULT,
    traderTipZh: PCE_TIP,
  },
  {
    id: 'us-pce',
    currency: 'USD',
    pattern: /\bpce\s+price\s+index\b/i,
    exclude: /\bcore\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国PCE物价指数'),
    volatilityMult: PCE_MULT,
    traderTipZh: PCE_TIP,
  },
  {
    id: 'us-advance-gdp',
    currency: 'USD',
    pattern: /\b(?:advance\s+gdp(?!\s+price)|gdp\s+growth\s+rate.*\badv(?:ance)?\b)/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国GDP初值'),
    volatilityMult: GDP_MULT,
    traderTipZh: GDP_TIP,
  },
  {
    id: 'us-gdp-revision',
    currency: 'USD',
    pattern: /\b(?:prelim|final)\s+gdp(?!\s+price)|\bgdp\s+growth\s+rate.*\b(?:2nd|second|prelim|final)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: (rawTitle: string) =>
      `${withRevision('美国GDP')(rawTitle)}${detectPeriodSuffix(rawTitle)}`,
    volatilityMult: GDP_MULT,
    traderTipZh: GDP_TIP,
  },
  {
    id: 'us-retail-sales-control',
    currency: 'USD',
    pattern: /\bretail\s+sales\s+control\s+group\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '美国零售销售控制组月率',
    volatilityMult: RETAIL_MULT,
    traderTipZh: RETAIL_TIP,
  },
  {
    id: 'us-core-retail-sales',
    currency: 'USD',
    pattern: /\b(?:core\s+retail\s+sales|retail\s+sales\s+ex\s+autos)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国核心零售销售'),
    volatilityMult: RETAIL_MULT,
    traderTipZh: RETAIL_TIP,
  },
  {
    id: 'us-retail-sales',
    currency: 'USD',
    pattern: /\bretail\s+sales\b/i,
    exclude: /\b(?:core|ex\s+autos|control|redbook)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国零售销售'),
    volatilityMult: RETAIL_MULT,
    traderTipZh: RETAIL_TIP,
  },
  {
    id: 'us-adp-nfp',
    currency: 'USD',
    pattern: /\badp\s+(?:non[\s-]?farm\s+)?employment\s+change\b/i,
    exclude: /\bweekly\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '美国ADP就业人数',
    volatilityMult: null,
    traderTipZh: '周三非农前瞻风向标，明显偏离预期时易带动美元与黄金短线波动。',
  },
  {
    id: 'us-flash-mfg-pmi',
    currency: 'USD',
    pattern: /\b(?:s&p\s+global\s+)?flash\s+manufacturing\s+pmi\b|\bs&p\s+global\s+manufacturing\s+pmi\s+flash\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '美国标普全球制造业PMI初值',
    volatilityMult: null,
    traderTipZh: '美股开盘后 15 分钟公布，明显偏离荣枯线预期时易带动短线情绪波动。',
  },
  {
    id: 'us-flash-services-pmi',
    currency: 'USD',
    pattern: /\b(?:s&p\s+global\s+)?flash\s+services\s+pmi\b|\bs&p\s+global\s+services\s+pmi\s+flash\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '美国标普全球服务业PMI初值',
    volatilityMult: null,
    traderTipZh: '服务业景气初值与价格分项偏离预期时，留意美债收益率与股指短线反应。',
  },
  {
    id: 'ecb-rate',
    currency: 'EUR',
    pattern: /\b(?:main\s+refinancing\s+rate|ecb\s+interest\s+rate\s+decision|deposit\s+facility\s+rate)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '欧洲央行利率决议',
    volatilityMult: ECB_MULT,
    traderTipZh: ECB_TIP,
  },
  {
    id: 'ecb-policy-statement',
    currency: 'EUR',
    pattern: /\b(?:ecb\s+)?monetary\s+policy\s+statement\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '欧洲央行货币政策声明',
    volatilityMult: ECB_MULT,
    traderTipZh: ECB_TIP,
  },
  {
    id: 'ecb-press-conf',
    currency: 'EUR',
    pattern: /\becb\s+press\s+conference\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '欧洲央行新闻发布会',
    volatilityMult: ECB_PRESS_CONF_MULT,
    traderTipZh:
      '剔除美盘重大数据实测 1.3×（NQ/ES 约 1.4×、GC 1.2×），常与 21:30 美盘初请重叠，留意行长意外表态。',
  },
  {
    id: 'boj-rate',
    currency: 'JPY',
    pattern: /\b(?:boj\s+(?:policy|interest)\s+rate(?:\s+decision)?|short[\s-]?term\s+policy\s+rate)\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '日本央行利率决议',
    volatilityMult: BOJ_MULT,
    traderTipZh: BOJ_TIP,
  },
  {
    id: 'boj-policy-statement',
    currency: 'JPY',
    pattern: /\b(?:boj\s+)?monetary\s+policy\s+statement\b/i,
    stars: 3,
    instruments: ALL_US_FOCUS,
    titleZh: '日本央行货币政策声明',
    volatilityMult: BOJ_MULT,
    traderTipZh: BOJ_TIP,
  },

  // 2★ / 1★ empirically demoted catalysts (excluded from 3★+ schedule & T-60min alerts)
  {
    id: 'boe-rate',
    currency: 'GBP',
    pattern: /\b(?:official\s+bank\s+rate|boe\s+interest\s+rate\s+decision)\b/i,
    exclude: /\bvotes?\b/i,
    stars: 2,
    instruments: SPILLOVER_FOCUS,
    titleZh: '英国央行利率决议',
    volatilityMult: BOE_MULT,
    traderTipZh: BOE_TIP,
  },
  {
    id: 'boe-press-conf',
    currency: 'GBP',
    pattern: /\bboe\s+press\s+conference\b/i,
    stars: 2,
    instruments: SPILLOVER_FOCUS,
    titleZh: '英国央行新闻发布会',
    volatilityMult: BOE_MULT,
    traderTipZh: BOE_TIP,
  },
  {
    id: 'boe-policy-summary',
    currency: 'GBP',
    pattern: /\b(?:monetary\s+policy\s+(?:summary|statement|report))\b/i,
    stars: 2,
    instruments: SPILLOVER_FOCUS,
    titleZh: '英国央行货币政策纪要',
    volatilityMult: BOE_MULT,
    traderTipZh: BOE_TIP,
  },
  {
    id: 'boe-rate-votes',
    currency: 'GBP',
    pattern: /\bmpc\s+official\s+bank\s+rate\s+votes\b/i,
    stars: 2,
    instruments: SPILLOVER_FOCUS,
    titleZh: '英国央行利率投票比例',
    volatilityMult: BOE_MULT,
    traderTipZh: BOE_TIP,
  },
  {
    id: 'ecb-meeting-accounts',
    currency: 'EUR',
    pattern: /\b(?:ecb\s+)?monetary\s+policy\s+meeting\s+accounts\b/i,
    stars: 2,
    instruments: ALL_US_FOCUS,
    titleZh: '欧洲央行货币政策会议纪要',
    volatilityMult: null,
    traderTipZh: '旧会议讨论详稿，常规对美股指与黄金影响有限。',
  },
  {
    id: 'boj-secondary-report',
    currency: 'JPY',
    pattern: /\b(?:boj\s+)?(?:summary\s+of\s+opinions|outlook\s+report)\b/i,
    stars: 2,
    instruments: ALL_US_FOCUS,
    titleZh: '日本央行意见摘要与展望报告',
    volatilityMult: null,
    traderTipZh: '日央行辅助政策文件，常规波幅有限，仅明显鹰派转向时留意亚盘日元。',
  },
  {
    id: 'boj-press-conf',
    currency: 'JPY',
    pattern: /\bboj\s+press\s+conference\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: '日本央行新闻发布会',
    volatilityMult: BOJ_PRESS_CONF_MULT,
    traderTipZh: '2018-2026 15:30 JST 发布会实测仅 1.0×（无显著波幅加成），常规无需特意盯盘。',
  },
  {
    id: 'us-initial-jobless-claims',
    currency: 'USD',
    pattern: /\b(?:initial\s+jobless\s+claims|unemployment\s+claims)\b/i,
    exclude: /\bcontinuing\b/i,
    stars: 2,
    instruments: ALL_US_FOCUS,
    minUpstreamTier: 'medium',
    titleZh: '美国初请失业金人数',
    volatilityMult: CLAIMS_MULT,
    traderTipZh:
      '每周四常规数据，除非人数突然跳出近期区间或衰退恐慌升温，多数不用改交易计划。',
  },
  {
    id: 'us-cb-consumer-confidence',
    currency: 'USD',
    pattern: /\bcb\s+consumer\s+confidence\b/i,
    stars: 2,
    instruments: ALL_US_FOCUS,
    titleZh: '美国谘商会消费者信心指数',
    volatilityMult: null,
    traderTipZh: '消费信心调查偏情绪参考，单独改写美盘全天波幅的概率较低。',
  },
  {
    id: 'us-uom-sentiment',
    currency: 'USD',
    pattern: /\b(?:uom|michigan)\s+consumer\s+sentiment\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: withRevision('美国密歇根大学消费者信心指数'),
    volatilityMult: UOM_MULT,
    traderTipZh: UOM_TIP,
  },
  {
    id: 'us-uom-inflation',
    currency: 'USD',
    pattern: /\b(?:uom|michigan)\s+(?:5[\s-]?year\s+)?inflation\s+expectations\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: withRevision('美国密歇根大学通胀预期'),
    volatilityMult: UOM_MULT,
    traderTipZh: UOM_TIP,
  },
  {
    id: 'us-jolts',
    currency: 'USD',
    pattern: /\bjolts\s+job\s+openings\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: '美国JOLTs职位空缺',
    volatilityMult: JOLTS_MULT,
    traderTipZh: '滞后非农约一个月，除非暴增暴减，很难单独走出大行情。',
  },
  {
    id: 'us-core-durable-goods',
    currency: 'USD',
    pattern: /\bcore\s+durable\s+goods\s+orders\b|\bdurable\s+goods\s+orders\s+ex\s+transp/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国核心耐用品订单'),
    volatilityMult: DURABLE_MULT,
    traderTipZh: DURABLE_TIP,
  },
  {
    id: 'us-durable-goods',
    currency: 'USD',
    pattern: /\bdurable\s+goods\s+orders\b/i,
    exclude: /\b(?:core|ex\s+transp|ex\s+defense)\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: withPeriod('美国耐用品订单'),
    volatilityMult: DURABLE_MULT,
    traderTipZh: DURABLE_TIP,
  },
  {
    id: 'us-empire-state-mfg',
    currency: 'USD',
    pattern: /\bempire\s+state\s+manufacturing\s+index\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: '美国纽约联储制造业指数',
    volatilityMult: null,
    traderTipZh: '区域制造业先行调查，单独对纳指、标普与黄金短线冲击有限。',
  },
  {
    id: 'us-philly-fed-mfg',
    currency: 'USD',
    pattern: /\b(?:philly|philadelphia)\s+fed\s+manufacturing\s+index\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    titleZh: '美国费城联储制造业指数',
    volatilityMult: null,
    traderTipZh: '区域制造业景气指标，单独冲击有限，偶发与同日数据共振。',
  },
  {
    id: 'us-housing-starts',
    currency: 'USD',
    pattern: /\bhousing\s+starts\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    minUpstreamTier: 'medium',
    titleZh: '美国新屋开工',
    volatilityMult: null,
    traderTipZh: '地产周期辅助数据，对三品种日内波幅加成有限。',
  },
  {
    id: 'us-existing-home-sales',
    currency: 'USD',
    pattern: /\bexisting\s+home\s+sales\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    minUpstreamTier: 'medium',
    titleZh: '美国成屋销售',
    volatilityMult: null,
    traderTipZh: '地产辅助数据，常规情况下按美股盘面自身节奏交易即可。',
  },
  {
    id: 'us-new-home-sales',
    currency: 'USD',
    pattern: /\bnew\s+home\s+sales\b/i,
    stars: 1,
    instruments: ALL_US_FOCUS,
    minUpstreamTier: 'medium',
    titleZh: '美国新屋销售',
    volatilityMult: null,
    traderTipZh: '地产辅助数据，短线很少改变主要趋势。',
  },
];

export function classifyRawEvent(raw: RawFeedEvent): EventClassification | null {
  const title = raw.title.trim();
  if (title.length === 0) {
    return null;
  }

  const upstreamRank = UPSTREAM_TIER_RANK[raw.upstreamTier];

  for (const rule of EVENT_TIER_REGISTRY) {
    if (rule.currency !== raw.currency) {
      continue;
    }
    if (rule.minUpstreamTier !== undefined && upstreamRank < UPSTREAM_TIER_RANK[rule.minUpstreamTier]) {
      continue;
    }
    if (!rule.pattern.test(title)) {
      continue;
    }
    if (rule.exclude !== undefined && rule.exclude.test(title)) {
      continue;
    }

    const titleZh = typeof rule.titleZh === 'function' ? rule.titleZh(title) : rule.titleZh;
    return {
      ruleId: rule.id,
      stars: rule.stars,
      instruments: rule.instruments,
      titleZh,
      volatilityMult: rule.volatilityMult,
      traderTipZh: rule.traderTipZh,
    };
  }

  return null;
}
