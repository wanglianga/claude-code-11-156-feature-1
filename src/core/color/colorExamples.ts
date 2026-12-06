/**
 * 彩色标记网内置示例与故障演练场景。
 *
 * - pairExample：题目最小例。P 中有 A(id1)、A(id2)、B(id3)；
 *   变迁 pair 有两个相同输入模式（part 常量 'A'、batch 共享变量 $b），
 *   声明可交换。引擎只能枚举出 id1/id2 的两个有序绑定，
 *   归并展示为 1 个可选项（orderings=2），实际消费集合始终是 {id1,id2}。
 * - buildBatchJoinScenario：三输入库所各 200 令牌、batch 仅 10 种（每种每库所 20 枚），
 *   三模式用同一变量 $b 做跨库所等值连接，供 80000 绑定规模基准。
 * - FAULT_SCENARIOS：题目要求覆盖的五类异常的可一键载入场景。
 */

import {
  ColorMode,
  ColorPlace,
  ColorToken,
  ColorTransition,
  FieldDecl,
  OutputTokenSpec,
  TokenPattern,
} from './types';

export interface ColorScenario {
  mode: ColorMode;
  tokens: ColorToken[];
}

const now = (): number => Date.now();

export function intField(name: string, min: number, max: number): FieldDecl {
  return { name, kind: 'int', min, max };
}
export function textField(name: string): FieldDecl {
  return { name, kind: 'text' };
}
export function cplace(id: string, label: string, capacity: number, fields: FieldDecl[]): ColorPlace {
  return { id, label, capacity, fields };
}
export function ctoken(id: string, placeId: string, fields: ColorToken['fields']): ColorToken {
  return { id, placeId, fields };
}
export function cpattern(
  id: string,
  placeId: string,
  fields: TokenPattern['fields'],
): TokenPattern {
  return { id, placeId, fields };
}
export function coutSpec(id: string, placeId: string, exprs: OutputTokenSpec['exprs']): OutputTokenSpec {
  return { id, placeId, exprs };
}
export function ctransition(t: ColorTransition): ColorTransition {
  return t;
}
export function cmode(id: string, name: string, places: ColorPlace[], transitions: ColorTransition[]): ColorMode {
  const t = now();
  return { id, name, places, transitions, createdAt: t, updatedAt: t };
}

/* ------------------------------------------------------------------ */
/* 小例：P{A(id1), A(id2), B(id3)}，两枚同 batch 的 A 配对             */
/* ------------------------------------------------------------------ */

export const PAIR_MODE_ID = 'cm_pair';
export const PAIR_PLACE_P = 'cp_p';
export const PAIR_PLACE_Q = 'cp_q';
export const PAIR_TRANSITION = 'cp_t_pair';

export function pairExample(): ColorScenario {
  const P = cplace(PAIR_PLACE_P, '零件库 P（按令牌计数）', 10, [
    textField('part'),
    intField('batch', 1, 5),
  ]);
  const Q = cplace(PAIR_PLACE_Q, '成品库 Q', 5, [
    textField('code'),
    intField('batch', 1, 5),
    intField('checksum', 0, 100),
  ]);

  const pat1 = cpattern('cp_pat_a', PAIR_PLACE_P, {
    part: { kind: 'const', value: 'A' },
    batch: { kind: 'var', name: 'b' },
  });
  const pat2 = cpattern('cp_pat_b', PAIR_PLACE_P, {
    part: { kind: 'const', value: 'A' },
    batch: { kind: 'var', name: 'b' },
  });

  const pair: ColorTransition = ctransition({
    id: PAIR_TRANSITION,
    label: '配对：取两枚同 batch 的 A',
    patterns: [pat1, pat2],
    guard: '$b == 1',
    outputs: [
      coutSpec('cp_out_q', PAIR_PLACE_Q, {
        code: '"PAIR"',
        batch: '$b',
        checksum: '$b + $b',
      }),
    ],
    commutative: true,
  });

  const mode = cmode(PAIR_MODE_ID, '小例 · 两枚同批 A 配对（身份互斥 + 可交换归并）', [P, Q], [pair]);
  const tokens: ColorToken[] = [
    ctoken('id1', PAIR_PLACE_P, { part: 'A', batch: 1 }),
    ctoken('id2', PAIR_PLACE_P, { part: 'A', batch: 1 }),
    ctoken('id3', PAIR_PLACE_P, { part: 'B', batch: 2 }),
  ];
  return { mode, tokens };
}

/* ------------------------------------------------------------------ */
/* 三库所 ×200、batch 10 种 的跨库所同变量连接                          */
/* ------------------------------------------------------------------ */

export const JOIN_MODE_ID = 'cm_batch_join';
export const JOIN_PLACES = ['bj_p1', 'bj_p2', 'bj_p3'] as const;
export const JOIN_OUT = 'bj_out';
export const JOIN_TRANSITION = 'bj_join';

export interface BatchJoinOptions {
  perPlace?: number;
  batchKinds?: number;
}

export function buildBatchJoinScenario(opts: BatchJoinOptions = {}): ColorScenario {
  const perPlace = opts.perPlace ?? 200;
  const batchKinds = opts.batchKinds ?? 10;

  const places: ColorPlace[] = JOIN_PLACES.map((pid, i) =>
    cplace(pid, `批次输入库所 P${i + 1}（${perPlace} 令牌）`, perPlace + 100, [intField('batch', 1, batchKinds)]),
  );
  places.push(cplace(JOIN_OUT, '连接成品库（容量按令牌数）', 100000, [
    intField('batch', 1, batchKinds),
    intField('weight', 0, 1000),
  ]));

  const patterns: TokenPattern[] = JOIN_PLACES.map((pid, i) =>
    cpattern(`bj_pat_${i + 1}`, pid, { batch: { kind: 'var', name: 'b' } }),
  );
  const join: ColorTransition = {
    id: JOIN_TRANSITION,
    label: '三库所同 batch 连接（$b 跨库所同型同值）',
    patterns,
    guard: `$b >= 1 && $b <= ${batchKinds}`,
    outputs: [
      coutSpec('bj_out_1', JOIN_OUT, {
        batch: '$b',
        weight: '$b - 1',
      }),
    ],
    commutative: false,
  };

  const mode = cmode(JOIN_MODE_ID, `基准 · 三库所各 ${perPlace} 令牌 / batch ${batchKinds} 种`, places, [join]);

  const tokens: ColorToken[] = [];
  for (let pi = 0; pi < JOIN_PLACES.length; pi += 1) {
    const pid = JOIN_PLACES[pi];
    for (let k = 0; k < perPlace; k += 1) {
      const batch = (k % batchKinds) + 1;
      tokens.push(ctoken(`bj_${pi + 1}_${String(k + 1).padStart(4, '0')}`, pid, { batch }));
    }
  }
  return { mode, tokens };
}

/* ------------------------------------------------------------------ */
/* 五类异常故障演练                                                     */
/* ------------------------------------------------------------------ */

export type FaultKey = 'empty' | 'unbound' | 'outofrange' | 'crosstype' | 'duplicate';

export interface FaultScenario {
  key: FaultKey;
  title: string;
  note: string;
  build: () => ColorScenario;
  /** duplicate 场景：直接在检查器里预填的重复槽位选择 */
  manualSlotIds?: string[];
}

/** 空域：输入库所声明了字段与容量，但一枚令牌都没有 */
function emptyFault(): ColorScenario {
  const P = cplace('fe_p', '空域库所 P（0 令牌）', 10, [intField('batch', 1, 5)]);
  const Q = cplace('fe_q', '输出 Q', 5, [intField('batch', 1, 5)]);
  const t: ColorTransition = {
    id: 'fe_t_empty',
    label: '空域取件',
    patterns: [cpattern('fe_pat_1', 'fe_p', { batch: { kind: 'var', name: 'b' } })],
    guard: '',
    outputs: [coutSpec('fe_out_1', 'fe_q', { batch: '$b' })],
    commutative: false,
  };
  return { mode: cmode('cm_fault_empty', '故障 · 空域（无令牌）', [P, Q], [t]), tokens: [] };
}

/** 变量未绑定：守卫引用了任何模式都没绑定的 $ghost */
function unboundFault(): ColorScenario {
  const base = pairExample();
  const mode: ColorMode = {
    ...base.mode,
    id: 'cm_fault_unbound',
    name: '故障 · 变量未绑定（守卫引用 $ghost）',
    transitions: base.mode.transitions.map((tr) => ({ ...tr, id: 'fe_t_unbound', guard: '$b == 1 && $ghost > 0' })),
  };
  return { mode, tokens: base.tokens };
}

/** 输出越界：$b+10 落不到输出字段声明的 [0,5] */
function outOfRangeFault(): ColorScenario {
  const P = cplace('oor_p', '越界输入 P', 10, [intField('batch', 1, 10)]);
  const Q = cplace('oor_q', '小区间输出 Q（big ∈ [0,5]）', 10, [
    intField('batch', 1, 10),
    intField('big', 0, 5),
  ]);
  const t: ColorTransition = {
    id: 'oor_t',
    label: '输出算术越界',
    patterns: [cpattern('oor_pat', 'oor_p', { batch: { kind: 'var', name: 'b' } })],
    guard: '',
    outputs: [coutSpec('oor_out', 'oor_q', { batch: '$b', big: '$b + 10' })],
    commutative: false,
  };
  const mode = cmode('cm_fault_oor', '故障 · 输出越界（$b+10 > 5）', [P, Q], [t]);
  const tokens = [ctoken('oor1', 'oor_p', { batch: 10 }), ctoken('oor2', 'oor_p', { batch: 10 })];
  return { mode, tokens };
}

/** 跨库所同变量但类型冲突：$b 一边绑整数 batch，一边绑文本 tag */
function crossTypeFault(): ColorScenario {
  const P1 = cplace('ct_p1', '跨库所 P1（整数 batch）', 10, [intField('batch', 1, 10)]);
  const P2 = cplace('ct_p2', '跨库所 P2（文本 tag）', 10, [textField('tag')]);
  const t: ColorTransition = {
    id: 'ct_t',
    label: '跨库所同名变量（型冲突）',
    patterns: [
      cpattern('ct_pat_1', 'ct_p1', { batch: { kind: 'var', name: 'b' } }),
      cpattern('ct_pat_2', 'ct_p2', { tag: { kind: 'var', name: 'b' } }),
    ],
    guard: '$b == 1',
    outputs: [],
    commutative: false,
  };
  const mode = cmode('cm_fault_crosstype', '故障 · 跨库所同变量不同型', [P1, P2], [t]);
  const tokens = [
    ctoken('ct1', 'ct_p1', { batch: 1 }),
    ctoken('ct2', 'ct_p2', { tag: 'X' }),
  ];
  return { mode, tokens };
}

/** 同一 ID 重复输入：复用小例，预填两个槽位都选 id1（由检查器复核拒绝） */
function duplicateFault(): ColorScenario {
  return pairExample();
}

export const FAULT_SCENARIOS: FaultScenario[] = [
  {
    key: 'empty',
    title: '空域',
    note: '输入库所没有任何令牌：查询结果为 0 个绑定，检查器提示先放入令牌。',
    build: emptyFault,
  },
  {
    key: 'unbound',
    title: '变量未绑定',
    note: '守卫引用了没有任何输入模式绑定的 $ghost：模式编译即报 unbound-variable，不进入枚举。',
    build: unboundFault,
  },
  {
    key: 'outofrange',
    title: '输出越界',
    note: '输出表达式 $b + 10 = 20 超出目标字段 big 的闭区间 [0,5]：绑定可见但判为不可发射。',
    build: outOfRangeFault,
  },
  {
    key: 'crosstype',
    title: '跨库所同变量',
    note: '同名变量 $b 跨两个库所却分别绑定整数字段与文本字段：静态校验报类型不一致。正确的跨库所同值连接见“三库所批次连接”示例。',
    build: crossTypeFault,
  },
  {
    key: 'duplicate',
    title: '同一 ID 重复输入',
    note: '预填把两个消费位都选为 id1：复核报“同一 ID 重复输入”并禁止发射；引擎自动枚举永不产生这种绑定。',
    build: duplicateFault,
    manualSlotIds: ['id1', 'id1'],
  },
];

/** 工具栏可选的正规示例 */
export const COLOR_EXAMPLES: Array<{ key: string; title: string; build: () => ColorScenario }> = [
  { key: 'pair', title: '小例：id1/id2/id3 配对', build: pairExample },
  { key: 'join', title: '三库所批次连接（600 令牌）', build: () => buildBatchJoinScenario() },
];
