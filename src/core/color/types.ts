/**
 * 有限彩色标记网（Finite Colored Token Net）领域模型。
 *
 * 与基础加权标记网的区别：
 * - 库所容量按【令牌个数】计，不按字段值合计；
 * - 每个令牌有全局唯一身份 id，以及该库所彩色模式声明的固定字段
 *   （整数字段带声明的有限闭区间 [min, max]，另有文本字段）；
 * - 字段值完全相同的两个令牌仍是不同令牌，绑定必须落到具体 ID；
 * - 输入弧携带有限个【令牌模式】：每个字段要么是常量，要么是命名变量；
 *   同一变量跨模式必须同型同值（这正是跨库所批次连接的方式）；
 * - 守卫只允许“已绑定整数比较 + 布尔组合”，输出字段只允许
 *   “已绑定变量/字段、整数常量、加减表达式”，全部安全整数运算；
 * - 一次绑定为每个输入模式选一个实际令牌 ID，所有消费位全局 ID 互异；
 * - 发射时先完成匹配 / 守卫 / 算术范围 / 最终容量全部检查，再原子采用；
 *   输出令牌一律生成全新身份，绝不沿用被消费（或仍在库）的旧 ID。
 *
 * 本文件只放纯数据类型与少量常量，不含可执行脚本求值。
 */

/** 字段种类：整数（带有限闭区间）或文本 */
export type FieldKind = 'int' | 'text';

export interface FieldDecl {
  /** 字段名，同一库所内唯一 */
  name: string;
  kind: FieldKind;
  /** 整数字段声明的有限闭区间下界（安全整数）；text 字段省略 */
  min?: number;
  /** 整数字段声明的有限闭区间上界（安全整数） */
  max?: number;
}

/** 令牌字段值：整数为安全整数，文本为字符串 */
export type FieldValue = number | string;

/** 彩色令牌：唯一身份 + 所属库所 + 固定声明字段 */
export interface ColorToken {
  /** 全局唯一令牌身份（如 ct_xxx_1）；值相同的令牌 id 不同 */
  id: string;
  /** 当前所在彩色库所 id */
  placeId: string;
  /** 字段名 -> 字段值；键集合应与所属库所 FieldDecl 一致 */
  fields: Record<string, FieldValue>;
}

/** 彩色库所：容量按令牌个数计 */
export interface ColorPlace {
  id: string;
  label: string;
  /** 令牌个数容量，正整数 */
  capacity: number;
  /** 该库所令牌的固定彩色字段声明（有序） */
  fields: FieldDecl[];
}

/**
 * 模式字段项：常量 或 命名变量。
 * - const：该字段必须等于给定常量（类型需与字段声明一致）；
 * - var：绑定到所选中令牌的该字段值；同名变量在所有模式间同型同值。
 */
export type PatternTerm =
  | { kind: 'const'; value: FieldValue }
  | { kind: 'var'; name: string };

/**
 * 一个输入令牌模式（对应一条库所→变迁输入弧上的一个消费位）。
 * fields 为稀疏约束：未列出的字段不约束；列出的每个字段都按 PatternTerm 匹配。
 */
export interface TokenPattern {
  id: string;
  /** 源彩色库所 id（输入弧起点） */
  placeId: string;
  /** 字段名 -> 模式项 */
  fields: Record<string, PatternTerm>;
}

/**
 * 一个输出令牌规格（对应一条变迁→库所输出弧）。
 * 每个规格在一次发射中构造【一枚】全新身份令牌；
 * exprs 为 目标库所字段名 -> 表达式源文本：
 *   整数字段：整数常量 / $变量 / 加减表达式，如 "$b + 10 - 2"；
 *   文本字段：引号常量（如 '"PAIR"'）或单个 $文本变量（如 "$tag"）。
 */
export interface OutputTokenSpec {
  id: string;
  /** 目标彩色库所 id（输出弧终点） */
  placeId: string;
  /** 目标字段名 -> 表达式源文本 */
  exprs: Record<string, string>;
}

/** 彩色变迁：若干输入模式 + 守卫 + 若干输出规格 */
export interface ColorTransition {
  id: string;
  label: string;
  /** 输入模式，顺序即消费槽位顺序 */
  patterns: TokenPattern[];
  /**
   * 守卫 DSL 源文本；空串表示无守卫。
   * 仅支持已绑定整数变量/常量的比较（== != < <= > >=）与 && || ! 括号组合。
   */
  guard: string;
  /** 输出令牌规格（每个产出一枚新令牌） */
  outputs: OutputTokenSpec[];
  /**
   * 输入槽位是否声明为可交换：
   * true 时，同一组消费 ID 的不同槽位排列在候选列表中归并为一个可选项
   * （显示“2 种有序排列”），但发射只消费同一集合一次，不会把两次序当两个副本。
   */
  commutative: boolean;
}

/** 彩色模式（一个可保存、可建在基础应用里的完整彩色网定义） */
export interface ColorMode {
  id: string;
  name: string;
  places: ColorPlace[];
  transitions: ColorTransition[];
  createdAt: number;
  updatedAt: number;
}

/* ------------------------------------------------------------------ */
/* 绑定与评估结果（引擎输出，全部可序列化、可并排展示）                  */
/* ------------------------------------------------------------------ */

/** 一个变量在某次绑定中解析出的值与来源 */
export interface BoundVar {
  name: string;
  value: FieldValue;
  type: FieldKind;
  /** 首次绑定它的字段名 / 库所 / 槽位 */
  field: string;
  placeId: string;
  slotIndex: number;
}

/** 单个消费槽位的具体选择 */
export interface SlotChoice {
  slotIndex: number;
  patternId: string;
  placeId: string;
  /** 选中的实际令牌 ID */
  tokenId: string;
  /** 选中的具体令牌（快照引用，展示用） */
  token: ColorToken;
  /** 该槽位内变量项 -> 绑定值 */
  varValues: Record<string, FieldValue>;
}

/** 一个输出字段的求值结果 */
export interface ResolvedOutputField {
  field: string;
  value: FieldValue;
  /** 是否落在目标整数字段声明区间内（文本字段恒 true） */
  rangeOk: boolean;
  /** 越界等问题说明 */
  problem?: string;
}

/** 一枚待生成新令牌的完整求值结果 */
export interface ResolvedOutput {
  specId: string;
  placeId: string;
  fields: ResolvedOutputField[];
  /** 目标库所容量检查（按令牌个数） */
  capacityOk: boolean;
  capacityProblem?: string;
}

/** 单个库所的最终容量核算 */
export interface CapacityAccount {
  placeId: string;
  /** 发射前该库所令牌数 */
  current: number;
  /** 本次从该库所消费的令牌数（槽位数，ID 互异） */
  consumedHere: number;
  /** 本次向该库所生产的新令牌数 */
  producedHere: number;
  /** 最终令牌数 = current - consumedHere + producedHere */
  projected: number;
  capacity: number;
  ok: boolean;
}

/** 一条有序绑定的完整评估（匹配 + 变量 + 守卫 + 输出 + 容量） */
export interface Binding {
  /** 查询内唯一键 */
  key: string;
  /** 按槽位顺序的具体令牌选择 */
  slots: SlotChoice[];
  /** 变量名 -> 绑定值（跨模式同型同值后） */
  env: Record<string, BoundVar>;
  /** 消费的全部令牌 ID（按槽位顺序，天然互异） */
  consumedIds: string[];
  /** 排序去重后的消费 ID 集合键（可交换归并依据） */
  distinctKey: string;
  /** 守卫是否通过 */
  guardOk: boolean;
  guardError?: string;
  /** 守卫中实际求值的比较次数（真实计数） */
  guardComparisons: number;
  /** 输出令牌求值 */
  outputs: ResolvedOutput[];
  /** 逐库所容量核算 */
  capacities: CapacityAccount[];
  /** 综合是否可发射（匹配/互斥/变量已在枚举阶段保证） */
  feasible: boolean;
  /** 不可发射原因（守卫失败 / 输出越界 / 容量不足） */
  reasons: string[];
}

/** 去重后的可选项：同一消费集合只保留一项（可交换排列数记在 orderings） */
export interface DistinctChoice {
  distinctKey: string;
  /** 消费 ID 集合（排序） */
  consumedIds: string[];
  /** 代表有序绑定（含全部评估，发射时按其槽位 ID 执行） */
  representative: Binding;
  /** 归并到该消费集合的有序绑定数量（不可交换时恒为 1） */
  orderings: number;
  feasible: boolean;
  reasons: string[];
}

/** 引擎真实操作计数（基准面板展示，来自执行而非渲染） */
export interface BindingStats {
  /** 输入槽位数 */
  slots: number;
  /** 索引桶读取次数 */
  bucketLookups: number;
  /** 索引桶返回的候选 ID 总次数（字段筛后的候选，含随后被身份互斥淘汰者） */
  bucketCandidates: number;
  /** 常量字段匹配比较次数 */
  fieldComparisons: number;
  /** 跨模式同名变量同型同值检查次数 */
  variableComparisons: number;
  /** 守卫比较求值次数 */
  guardComparisons: number;
  /** 回溯访问的槽位赋值节点数 */
  partialNodes: number;
  /** 候选令牌因全局 ID 互异被跳过的次数（同一 ID 不得消费两次） */
  mutexRejects: number;
  /** 到达的完整有序绑定数（通过匹配 + 全局 ID 互斥 + 变量一致） */
  bindingsFound: number;
  /** 其中综合可行（守卫/范围/容量全过）的数量 */
  feasibleCount: number;
  /** 按消费集合去重后的可选项数 */
  distinctChoices: number;
  /** 索引桶成员变更累计次数（add/remove/move 维护） */
  bucketUpdates: number;
  /** 令牌库版本号：每次令牌增删改/移动递增，使绑定缓存失效 */
  revision: number;
  /** 索引驻留快照 */
  residency: {
    tokens: number;
    /** 字段桶 + 库所全量桶的桶总数 */
    buckets: number;
    /** 索引成员条目总数（令牌 × 被索引桶数） */
    indexedEntries: number;
    /** 最大桶大小 */
    largestBucket: number;
  };
  /** 绑定结果缓存命中 / 未命中（引擎级累计） */
  cacheHits: number;
  cacheMisses: number;
}

/** 模式/定义静态校验问题（带机器可读 code，供 UI 与测试断言） */
export interface ModeProblem {
  code:
    | 'place-field'
    | 'place-capacity'
    | 'token-invalid'
    | 'transition-ref'
    | 'pattern-field'
    | 'pattern-term'
    | 'cross-place-var-type'
    | 'unbound-variable'
    | 'guard-syntax'
    | 'guard-text-var'
    | 'output-ref'
    | 'output-expr'
    | 'output-field-missing';
  message: string;
  placeId?: string;
  transitionId?: string;
  tokenId?: string;
}

/** 一次绑定查询的完整结果 */
export interface BindingQueryResult {
  transitionId: string;
  /** 静态校验问题；非空时不进行枚举 */
  problems: ModeProblem[];
  /** 全部有序绑定（每个都带守卫/输出/容量评估） */
  bindings: Binding[];
  /** 按消费 ID 集合归并后的可选项（UI 选择用） */
  choices: DistinctChoice[];
  stats: BindingStats;
  /** 本次结果是否来自缓存（同 revision 重复查询） */
  fromCache: boolean;
}

/** 一次彩色发射的成功记录（用于历史与整批撤销） */
export interface ColorFireRecord {
  seq: number;
  at: number;
  transitionId: string;
  transitionLabel: string;
  /** 实际采用的每槽位令牌 ID（用户选定的精确绑定） */
  slotTokenIds: string[];
  /** 变量值快照（变量名 -> 值） */
  env: Record<string, BoundVar>;
  /** 被消费令牌的完整快照（撤销时原样放回） */
  consumed: ColorToken[];
  /** 本次新生成的令牌（含全新身份） */
  produced: ColorToken[];
}

/** 彩色实验持久化记录 */
export interface ColorExperimentRecord {
  id: string;
  mode: ColorMode;
  tokens: ColorToken[];
  history: ColorFireRecord[];
  savedAt: number;
}
