import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import {
  ColorBindingEngine,
  ColorTokenStore,
  applyColorFire,
  compileColorMode,
  inspectSelection,
  validateTokens,
} from '../engine';
import { parseArith, parseGuard, parseTextExpr, evalArith, evalGuard } from '../expr';
import {
  FAULT_SCENARIOS,
  PAIR_MODE_ID,
  PAIR_PLACE_P,
  PAIR_PLACE_Q,
  PAIR_TRANSITION,
  buildBatchJoinScenario,
  pairExample,
  textField,
} from '../colorExamples';
import { runColorBenchmark } from '../colorBenchmark';
import { colorStore, _resetColorDatabaseConnection } from '../colorStorage';
import type { ColorMode, ColorToken } from '../types';

/** 确定性 ID 工厂 */
function idFactory(prefix = 'new'): () => string {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

describe('安全表达式 DSL（无 eval）', () => {
  it('整数加减：变量/常量/括号/一元负号，保持整数精度', () => {
    const a = parseArith('$b + $b');
    expect(a.ok).toBe(true);
    if (a.ok) expect(evalArith(a.ast, { b: 1 })).toEqual({ ok: true, value: 2 });

    const b = parseArith('$b + 10 - 2');
    if (b.ok) expect(evalArith(b.ast, { b: 10 })).toEqual({ ok: true, value: 18 });

    const c = parseArith('$b - 1');
    if (c.ok) expect(evalArith(c.ast, { b: 0 })).toEqual({ ok: true, value: -1 });

    const d = parseArith('-( $b + 3 )');
    if (d.ok) expect(evalArith(d.ast, { b: 2 })).toEqual({ ok: true, value: -5 });
  });

  it('拒绝非法算术（空、残缺、函数调用、浮点字面量越界）', () => {
    expect(parseArith('').ok).toBe(false);
    expect(parseArith('1 +').ok).toBe(false);
    expect(parseArith('foo(1)').ok).toBe(false); // $ 变量之外的裸标识符无法词法化
    expect(parseArith('1.5').ok).toBe(false);
    expect(parseArith('9007199254740993').ok).toBe(false);
  });

  it('守卫：整数比较 + 布尔组合，计数真实比较次数与短路', () => {
    const g = parseGuard('$b == 1');
    expect(g.ok).toBe(true);
    if (g.ok && g.ast) {
      const r1 = evalGuard(g.ast, { b: 1 });
      expect(r1.value).toBe(true);
      expect(r1.comparisons).toBe(1);
      const r2 = evalGuard(g.ast, { b: 2 });
      expect(r2.value).toBe(false);
    }

    const g2 = parseGuard('$b >= 1 && $b <= 10');
    if (g2.ok && g2.ast) {
      const r = evalGuard(g2.ast, { b: 5 });
      expect(r.value).toBe(true);
      expect(r.comparisons).toBe(2);
    }

    // 短路：左假时右侧不求值（这里右侧引用未绑定变量也不应抛错计数）
    const g3 = parseGuard('$b > 100 && $ghost == 1');
    if (g3.ok && g3.ast) {
      const r = evalGuard(g3.ast, { b: 1 });
      expect(r.value).toBe(false);
      expect(r.comparisons).toBe(1);
    }

    expect(parseGuard('$b = 1').ok).toBe(false); // 单 = 不是合法比较
    expect(parseGuard('$b + 1 > 2').ok).toBe(false); // 守卫操作数不接受算术
    expect(parseGuard('').ok).toBe(true); // 空守卫 = 无守卫
  });

  it('文本输出表达式只接受引号常量或单个 $文本变量', () => {
    const t = parseTextExpr('"PAIR"');
    expect(t.ok).toBe(true);
    if (t.ok) expect(t.ast).toEqual({ kind: 'str', value: 'PAIR' });
    const v = parseTextExpr('$tag');
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.ast).toEqual({ kind: 'var', name: 'tag' });
    expect(parseTextExpr('PAIR').ok).toBe(false);
    expect(parseTextExpr('"a" + "b"').ok).toBe(false);
  });
});

describe('题目最小例 P{A(id1),A(id2),B(id3)}', () => {
  it('只枚举 id1/id2 的两个有序绑定，并把可交换排列归并为 1 项', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const engine = new ColorBindingEngine(mode, store);
    const res = engine.query(PAIR_TRANSITION);

    expect(res.problems).toEqual([]);
    expect(res.bindings).toHaveLength(2);
    const sets = res.bindings.map((b) => b.consumedIds.join(',').split(',').sort().join(','));
    expect(sets).toEqual(['id1,id2', 'id1,id2']);
    // 两个有序排列的槽位分配相反
    const orders = res.bindings.map((b) => b.slots.map((s) => s.tokenId).join('>'));
    expect(orders.sort()).toEqual(['id1>id2', 'id2>id1']);

    // 归并：只有一个可选项，orderings=2，消费集合相同
    expect(res.choices).toHaveLength(1);
    expect(res.choices[0].orderings).toBe(2);
    expect(res.choices[0].consumedIds).toEqual(['id1', 'id2']);
    expect(res.choices[0].feasible).toBe(true);

    expect(res.stats.bindingsFound).toBe(2);
    expect(res.stats.distinctChoices).toBe(1);
    // 每个有序顺序在第二槽位都会遇到“与第一槽位同一 ID”的桶候选并被互斥跳过，共 2 次
    expect(res.stats.mutexRejects).toBe(2);
    // 变量 $b 跨两槽同值检查确实发生
    expect(res.stats.variableComparisons).toBeGreaterThan(0);
    // 守卫 $b == 1 在每个叶子各比较一次
    expect(res.stats.guardComparisons).toBe(2);
  });

  it('发射选定绑定：消费 id1/id2，生成全新身份令牌，字段由绑定+算术构造', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const beforeIds = new Set(tokens.map((t) => t.id));
    const result = applyColorFire(mode, store, PAIR_TRANSITION, ['id1', 'id2'], idFactory(), { seq: 0, at: 1000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rec = result.record;
    expect(rec.slotTokenIds).toEqual(['id1', 'id2']);
    expect(rec.consumed.map((t) => t.id).sort()).toEqual(['id1', 'id2']);
    expect(rec.produced).toHaveLength(1);

    const nt = rec.produced[0];
    expect(beforeIds.has(nt.id)).toBe(false); // 全新身份，不沿用旧 ID
    expect(nt.id).toBe('new_1');
    expect(nt.placeId).toBe(PAIR_PLACE_Q);
    expect(nt.fields).toEqual({ code: 'PAIR', batch: 1, checksum: 2 }); // $b + $b

    // 库状态原子更新：P 只剩 id3，Q 有新令牌
    expect(store.tokens).toHaveLength(2);
    expect(store.tokensInPlace(PAIR_PLACE_P).map((t) => t.id)).toEqual(['id3']);
    const qTokens = store.tokensInPlace(PAIR_PLACE_Q);
    expect(qTokens).toHaveLength(1);
    expect(qTokens[0].id).toBe('new_1');
  });

  it('另一个有序顺序 [id2 > id1] 发射消费同一集合，且只产生一次发射', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const r1 = applyColorFire(mode, store, PAIR_TRANSITION, ['id2', 'id1'], idFactory(), { seq: 0, at: 1 });
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.record.consumed.map((t) => t.id).sort()).toEqual(['id1', 'id2']);
    // 再次发射同一变迁已无 id1/id2：空域，不能把两个次序当成两个可同时发射副本
    const res2 = new ColorBindingEngine(mode, store).query(PAIR_TRANSITION);
    expect(res2.bindings).toHaveLength(0);
  });

  it('同一字段值的不同令牌始终是不同身份：候选与互斥都按 ID', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const res = new ColorBindingEngine(mode, store).query(PAIR_TRANSITION);
    // id1 与 id2 字段完全相同，但两个绑定都真实使用了不同 ID
    for (const b of res.bindings) {
      expect(new Set(b.consumedIds).size).toBe(2);
    }
  });
});

describe('全局 ID 互斥与选定绑定复核', () => {
  it('手动把同一 ID 选给两个槽位：报 duplicate-id 且发射被拒、令牌不变', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const snap = structuredClone(store.tokens);
    const insp = inspectSelection(mode, store, PAIR_TRANSITION, ['id1', 'id1']);
    expect(insp.binding).toBeNull();
    expect(insp.errors.some((e) => e.code === 'duplicate-id')).toBe(true);

    const fire = applyColorFire(mode, store, PAIR_TRANSITION, ['id1', 'id1'], idFactory(), { seq: 0, at: 1 });
    expect(fire.ok).toBe(false);
    expect(store.tokens.map((t) => t.id).sort()).toEqual(snap.map((t) => t.id).sort());
  });

  it('选定后某 ID 被移动离开原库所：报 token-moved，要求重选而非同值暗替', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    store.moveToken('id1', PAIR_PLACE_Q); // 用户在令牌编辑器里把 id1 移走
    const insp = inspectSelection(mode, store, PAIR_TRANSITION, ['id1', 'id2']);
    expect(insp.errors.some((e) => e.code === 'token-moved' && /id1/.test(e.message))).toBe(true);
    const fire = applyColorFire(mode, store, PAIR_TRANSITION, ['id1', 'id2'], idFactory(), { seq: 0, at: 1 });
    expect(fire.ok).toBe(false);
    // id2 仍在 P、id1 现在 Q；没有发生任何消费
    expect(store.get('id2')?.placeId).toBe(PAIR_PLACE_P);
    expect(store.get('id1')?.placeId).toBe(PAIR_PLACE_Q);
  });

  it('选定后令牌字段被改得不再匹配常量：报 token-changed', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    store.updateTokenFields('id1', { part: 'B', batch: 1 });
    const insp = inspectSelection(mode, store, PAIR_TRANSITION, ['id1', 'id2']);
    expect(insp.errors.some((e) => e.code === 'token-changed')).toBe(true);
  });
});

describe('跨库所同变量连接（小规模精确计数）', () => {
  it('3 库所 × 每库所 3 令牌、batch 2 种：连接绑定数 = Σ bucketSize³', () => {
    const scenario = buildBatchJoinScenario({ perPlace: 3, batchKinds: 2 });
    const store = new ColorTokenStore(scenario.tokens);
    const res = new ColorBindingEngine(scenario.mode, store).query('bj_join');
    expect(res.problems).toEqual([]);
    // 每库所 batch1 有 2 枚、batch2 有 1 枚 => 2³ + 1³ = 9
    expect(res.bindings).toHaveLength(9);
    for (const b of res.bindings) {
      // 三个槽位分别来自三个不同库所，ID 全局互异
      expect(new Set(b.consumedIds).size).toBe(3);
      const batches = b.slots.map((s) => s.token.fields.batch);
      expect(batches.every((x) => x === batches[0])).toBe(true); // 同变量同值
    }
  });
});

describe('五类故障场景都被引擎/校验正确识别', () => {
  it('空域：模式合法但 0 绑定', () => {
    const f = FAULT_SCENARIOS.find((s) => s.key === 'empty')!;
    const sc = f.build();
    const res = new ColorBindingEngine(sc.mode, new ColorTokenStore(sc.tokens)).query('fe_t_empty');
    expect(res.problems).toEqual([]);
    expect(res.bindings).toHaveLength(0);
    expect(res.choices).toHaveLength(0);
  });

  it('变量未绑定：编译问题 unbound-variable，不枚举', () => {
    const f = FAULT_SCENARIOS.find((s) => s.key === 'unbound')!;
    const sc = f.build();
    const res = new ColorBindingEngine(sc.mode, new ColorTokenStore(sc.tokens)).query('fe_t_unbound');
    expect(res.problems.some((p) => p.code === 'unbound-variable')).toBe(true);
    expect(res.bindings).toHaveLength(0);
  });

  it('输出越界：绑定存在但不可发射，原因含越界；发射原子失败', () => {
    const f = FAULT_SCENARIOS.find((s) => s.key === 'outofrange')!;
    const sc = f.build();
    const store = new ColorTokenStore(sc.tokens);
    const engine = new ColorBindingEngine(sc.mode, store);
    const res = engine.query('oor_t');
    expect(res.bindings).toHaveLength(2); // oor1/oor2 两枚 batch=10
    expect(res.bindings.every((b) => !b.feasible)).toBe(true);
    expect(res.bindings[0].reasons.join('；')).toContain('越界');
    const snap = store.tokens.length;
    const fire = applyColorFire(sc.mode, store, 'oor_t', ['oor1'], idFactory(), { seq: 0, at: 1 });
    expect(fire.ok).toBe(false);
    expect(store.tokens).toHaveLength(snap); // 失败不删一半输入
  });

  it('跨库所同变量不同型：cross-place-var-type 静态报错', () => {
    const f = FAULT_SCENARIOS.find((s) => s.key === 'crosstype')!;
    const sc = f.build();
    const compiled = compileColorMode(sc.mode);
    expect(compiled.problems.some((p) => p.code === 'cross-place-var-type')).toBe(false); // 问题挂在变迁上
    const res = new ColorBindingEngine(sc.mode, new ColorTokenStore(sc.tokens)).query('ct_t');
    expect(res.problems.some((p) => p.code === 'cross-place-var-type')).toBe(true);
  });

  it('重复 ID 演练预填两个 id1 被复核拒绝', () => {
    const f = FAULT_SCENARIOS.find((s) => s.key === 'duplicate')!;
    expect(f.manualSlotIds).toEqual(['id1', 'id1']);
    const sc = f.build();
    const insp = inspectSelection(sc.mode, new ColorTokenStore(sc.tokens), PAIR_TRANSITION, f.manualSlotIds!);
    expect(insp.errors.some((e) => e.code === 'duplicate-id')).toBe(true);
  });
});

describe('容量按令牌个数与最终容量闸门', () => {
  it('输出库所已有令牌 + 新令牌超过容量：绑定不可发射且发射拒绝', () => {
    const mode: ColorMode = {
      id: 'cm_cap', name: 'cap', createdAt: 0, updatedAt: 0,
      places: [
        { id: 'src', label: '源', capacity: 10, fields: [{ name: 'b', kind: 'int', min: 1, max: 9 }] },
        { id: 'dst', label: '目的（容量1，已有1枚）', capacity: 1, fields: [{ name: 'b', kind: 'int', min: 1, max: 9 }] },
      ],
      transitions: [{
        id: 't', label: '生产', commutative: false, guard: '',
        patterns: [{ id: 'p1', placeId: 'src', fields: { b: { kind: 'var', name: 'b' } } }],
        outputs: [{ id: 'o1', placeId: 'dst', exprs: { b: '$b' } }],
      }],
    };
    const tokens: ColorToken[] = [
      { id: 's1', placeId: 'src', fields: { b: 3 } },
      { id: 'd0', placeId: 'dst', fields: { b: 1 } },
    ];
    const store = new ColorTokenStore(tokens);
    const res = new ColorBindingEngine(mode, store).query('t');
    expect(res.bindings).toHaveLength(1);
    expect(res.bindings[0].feasible).toBe(false);
    expect(res.bindings[0].reasons.join('')).toContain('容量');
    const fire = applyColorFire(mode, store, 't', ['s1'], idFactory(), { seq: 0, at: 1 });
    expect(fire.ok).toBe(false);
    expect(store.tokens).toHaveLength(2);
  });
});

describe('文本变量输出端到端', () => {
  it('模式绑定文本变量并构造新令牌的文本字段，身份全新且源库所清空', () => {
    const mode: ColorMode = {
      id: 'cm_txt', name: 'txt', createdAt: 0, updatedAt: 0,
      places: [
        { id: 'src', label: '文本源', capacity: 10, fields: [textField('tag')] },
        { id: 'dst', label: '文本目标', capacity: 10, fields: [textField('label')] },
      ],
      transitions: [{
        id: 't', label: '文本搬运', commutative: false, guard: '',
        patterns: [{ id: 'p1', placeId: 'src', fields: { tag: { kind: 'var', name: 'tag' } } }],
        outputs: [{ id: 'o1', placeId: 'dst', exprs: { label: '$tag' } }],
      }],
    };
    const tokens: ColorToken[] = [{ id: 's1', placeId: 'src', fields: { tag: 'COLOR-A' } }];
    const store = new ColorTokenStore(tokens);
    const res = new ColorBindingEngine(mode, store).query('t');
    expect(res.problems).toEqual([]);
    expect(res.bindings).toHaveLength(1);
    expect(res.bindings[0].feasible).toBe(true);
    expect(res.bindings[0].outputs[0].fields).toEqual([{ field: 'label', value: 'COLOR-A', rangeOk: true }]);

    const fire = applyColorFire(mode, store, 't', ['s1'], idFactory('txt'), { seq: 0, at: 1 });
    expect(fire.ok).toBe(true);
    if (fire.ok) {
      expect(fire.record.produced[0].fields).toEqual({ label: 'COLOR-A' });
      expect(fire.record.produced[0].id).toBe('txt_1');
      expect(store.tokensInPlace('src')).toHaveLength(0);
      expect(store.tokensInPlace('dst')[0].fields.label).toBe('COLOR-A');
    }
  });
});

describe('索引维护与查询缓存', () => {
  it('add/move/update 都维护桶计数与驻留；move 一次产生 4 次桶成员变更', () => {
    const store = new ColorTokenStore([]);
    const u0 = store.bucketUpdates;
    store.addToken({ id: 'a1', placeId: 'p1', fields: { batch: 1 } });
    store.addToken({ id: 'a2', placeId: 'p1', fields: { batch: 1 } });
    expect(store.bucketUpdates - u0).toBe(4); // 每令牌：库所桶 + 字段桶
    const res = store.residency();
    expect(res.tokens).toBe(2);
    expect(res.largestBucket).toBe(2);

    const before = store.bucketUpdates;
    store.moveToken('a1', 'p2');
    expect(store.bucketUpdates - before).toBe(4); // 摘旧两桶 + 挂新两桶
    expect(store.tokensInPlace('p1').map((t) => t.id)).toEqual(['a2']);
    expect(store.tokensInPlace('p2').map((t) => t.id)).toEqual(['a1']);

    const beforeU = store.bucketUpdates;
    store.updateTokenFields('a2', { batch: 2 });
    expect(store.bucketUpdates - beforeU).toBe(4); // 摘旧字段桶/库所桶? 库所不变：unindex 摘 place+field(2)，index 挂 place(已存在? place bucket still has a2? unindex deletes from place then index re-adds =>2) + field => 共 4
  });

  it('同 revision 重复查询命中缓存；移动令牌后失效重算', () => {
    const { mode, tokens } = pairExample();
    const store = new ColorTokenStore(tokens);
    const engine = new ColorBindingEngine(mode, store);
    const q1 = engine.query(PAIR_TRANSITION);
    const q2 = engine.query(PAIR_TRANSITION);
    expect(q1.fromCache).toBe(false);
    expect(q2.fromCache).toBe(true);
    expect(engine.cacheHits).toBe(1);
    store.moveToken('id3', PAIR_PLACE_Q); // 移动一令牌到另一库所：索引更新且 revision++
    const q3 = engine.query(PAIR_TRANSITION);
    expect(q3.fromCache).toBe(false);
    expect(engine.cacheMisses).toBe(2);
  });

  it('validateTokens 能检出越界/缺字段/重复身份', () => {
    const { mode } = pairExample();
    const bad: ColorToken[] = [
      { id: 'x1', placeId: PAIR_PLACE_P, fields: { part: 'A', batch: 99 } }, // batch 超 [1,5]
      { id: 'x1', placeId: PAIR_PLACE_P, fields: { part: 'A' } }, // 重复 id + 缺 batch
    ];
    const problems = validateTokens(mode, bad);
    expect(problems.some((p) => p.code === 'token-invalid')).toBe(true);
    expect(problems.length).toBeGreaterThanOrEqual(3);
  });
});

describe('3×200 / batch10 基准（真实计数）', () => {
  it('首轮 80000 绑定，5 轮查询 4 次缓存命中；移动一令牌后 79980，移动桶更新 4', () => {
    const report = runColorBenchmark({ perPlace: 200, batchKinds: 10, repeatRounds: 5 });
    expect(report.totalTokens).toBe(600);
    expect(report.summary.firstBindings).toBe(80000);
    expect(report.repeated.cacheMisses).toBe(1);
    expect(report.repeated.cacheHits).toBe(4);
    expect(report.move.bucketUpdatesDelta).toBe(4);
    expect(report.summary.afterMoveBindings).toBe(79980);
    expect(report.summary.candidateCombinations).toBe(80000);
    expect(report.summary.variableComparisonsFirst).toBe(84200);
    expect(report.summary.guardComparisonsFirst).toBe(160000);
    expect(report.build.residency.largestBucket).toBe(20);
    expect(report.requery.fromCache).toBe(false);
    // 基准应在合理时间内完成（两次 8 万级枚举 + 缓存轮）
    expect(report.repeated.totalElapsedMs + report.requery.elapsedMs).toBeLessThan(5000);
  });
});

describe('彩色实验 IndexedDB 持久化（fake-indexeddb）', () => {
  it('保存并读回模式/令牌/历史', async () => {
    _resetColorDatabaseConnection();
    const sc = pairExample();
    const record = {
      id: 'current-color',
      mode: sc.mode,
      tokens: sc.tokens,
      history: [],
      savedAt: 123,
    };
    await colorStore.save(record);
    const loaded = await colorStore.load();
    expect(loaded).toBeDefined();
    expect(loaded?.mode.id).toBe(PAIR_MODE_ID);
    expect(loaded?.tokens.map((t) => t.id)).toEqual(['id1', 'id2', 'id3']);
    _resetColorDatabaseConnection();
  });
});
