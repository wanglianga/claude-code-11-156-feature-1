/**
 * 彩色绑定引擎基准：三输入库所各 200 令牌、batch 仅 10 种。
 *
 * 流程（计数全部来自引擎/索引的真实累加，不来自渲染）：
 * 1. 建库并维护字段索引，记录索引桶更新数与驻留快照；
 * 2. 对同一连接变迁反复查询多轮：首轮未命中完整枚举，后续轮命中 revision 缓存；
 * 3. 移动一枚令牌（摘旧桶/挂新桶，索引桶更新 +4，revision++），
 *    再查询：缓存失效、按新索引重算，绑定数随桶大小变化；
 * 4. 汇总候选组合、索引桶更新、变量比较、守卫比较、驻留与缓存命中。
 */

import { ColorBindingEngine, ColorTokenStore } from './engine';
import { BindingStats } from './types';
import { buildBatchJoinScenario, JOIN_TRANSITION } from './colorExamples';

export interface QueryPhaseReport {
  round: number;
  fromCache: boolean;
  elapsedMs: number;
  bindings: number;
  choices: number;
  feasible: number;
  stats: BindingStats;
}

export interface ColorBenchmarkReport {
  perPlace: number;
  batchKinds: number;
  totalTokens: number;
  transitionId: string;
  build: {
    elapsedMs: number;
    bucketUpdates: number;
    residency: BindingStats['residency'];
  };
  repeated: {
    rounds: number;
    cacheHits: number;
    cacheMisses: number;
    totalElapsedMs: number;
    phases: QueryPhaseReport[];
    firstEnumeration: BindingStats;
  };
  move: {
    tokenId: string;
    batch: number;
    fromPlace: string;
    toPlace: string;
    bucketUpdatesDelta: number;
    elapsedMs: number;
  };
  requery: QueryPhaseReport;
  /** 关键指标汇总（面板与测试直接断言） */
  summary: {
    firstBindings: number;
    afterMoveBindings: number;
    candidateCombinations: number;
    bucketCandidatesFirst: number;
    bucketLookupsFirst: number;
    variableComparisonsFirst: number;
    guardComparisonsFirst: number;
    mutexRejectsFirst: number;
    bucketUpdatesAfterBuild: number;
    moveBucketUpdates: number;
    residencyAfterMove: BindingStats['residency'];
    cacheHits: number;
  };
}

export interface ColorBenchmarkOptions {
  perPlace?: number;
  batchKinds?: number;
  repeatRounds?: number;
  /** 移动的令牌 id（默认移动 P1 的第一枚 batch=1 令牌） */
  moveTokenId?: string;
  moveToPlace?: string;
}

function phaseFromResult(round: number, r: ReturnType<ColorBindingEngine['query']>, elapsedMs: number): QueryPhaseReport {
  return {
    round,
    fromCache: r.fromCache,
    elapsedMs,
    bindings: r.bindings.length,
    choices: r.choices.length,
    feasible: r.stats.feasibleCount,
    stats: r.stats,
  };
}

export function runColorBenchmark(opts: ColorBenchmarkOptions = {}): ColorBenchmarkReport {
  const perPlace = opts.perPlace ?? 200;
  const batchKinds = opts.batchKinds ?? 10;
  const repeatRounds = opts.repeatRounds ?? 5;
  const scenario = buildBatchJoinScenario({ perPlace, batchKinds });

  const tBuild0 = performance.now();
  const store = new ColorTokenStore(scenario.tokens);
  const buildElapsed = performance.now() - tBuild0;
  const buildBucketUpdates = store.bucketUpdates;
  const buildResidency = store.residency();

  const engine = new ColorBindingEngine(scenario.mode, store);

  // 反复查同批绑定
  const phases: QueryPhaseReport[] = [];
  let repeatedElapsed = 0;
  let firstStats: BindingStats | null = null;
  let firstBindings = 0;
  for (let round = 1; round <= repeatRounds; round += 1) {
    const t0 = performance.now();
    const r = engine.query(JOIN_TRANSITION);
    const elapsed = performance.now() - t0;
    repeatedElapsed += elapsed;
    const phase = phaseFromResult(round, r, elapsed);
    phases.push(phase);
    if (round === 1) {
      firstStats = r.stats;
      firstBindings = r.bindings.length;
    }
  }
  // 反复查询阶段结束时的缓存计数（不含后面移动后的重查）
  const repeatedCacheHits = engine.cacheHits;
  const repeatedCacheMisses = engine.cacheMisses;

  // 移动一令牌（P1 的第一枚 -> P2），维护索引后重查
  const moveTokenId = opts.moveTokenId ?? `bj_1_${String(1).padStart(4, '0')}`;
  const moveToPlace = opts.moveToPlace ?? 'bj_p2';
  const moved = store.get(moveTokenId);
  const batch = moved ? Number(moved.fields.batch) : -1;
  const fromPlace = moved?.placeId ?? 'bj_p1';
  const updatesBefore = store.bucketUpdates;
  const tMove0 = performance.now();
  const movedOk = store.moveToken(moveTokenId, moveToPlace);
  const moveElapsed = performance.now() - tMove0;
  const moveDelta = store.bucketUpdates - updatesBefore;
  if (!movedOk) throw new Error(`基准移动令牌失败：${moveTokenId}`);

  const tQ0 = performance.now();
  const r2 = engine.query(JOIN_TRANSITION);
  const requeryElapsed = performance.now() - tQ0;
  const requery = phaseFromResult(repeatRounds + 1, r2, requeryElapsed);

  const first = firstStats!;
  return {
    perPlace,
    batchKinds,
    totalTokens: scenario.tokens.length,
    transitionId: JOIN_TRANSITION,
    build: { elapsedMs: buildElapsed, bucketUpdates: buildBucketUpdates, residency: buildResidency },
    repeated: {
      rounds: repeatRounds,
      cacheHits: repeatedCacheHits,
      cacheMisses: repeatedCacheMisses,
      totalElapsedMs: repeatedElapsed,
      phases,
      firstEnumeration: first,
    },
    move: { tokenId: moveTokenId, batch, fromPlace, toPlace: moveToPlace, bucketUpdatesDelta: moveDelta, elapsedMs: moveElapsed },
    requery,
    summary: {
      firstBindings,
      afterMoveBindings: r2.bindings.length,
      candidateCombinations: first.bindingsFound,
      bucketCandidatesFirst: first.bucketCandidates,
      bucketLookupsFirst: first.bucketLookups,
      variableComparisonsFirst: first.variableComparisons,
      guardComparisonsFirst: first.guardComparisons,
      mutexRejectsFirst: first.mutexRejects,
      bucketUpdatesAfterBuild: buildBucketUpdates,
      moveBucketUpdates: moveDelta,
      residencyAfterMove: r2.stats.residency,
      cacheHits: engine.cacheHits,
    },
  };
}
