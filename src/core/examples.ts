import { Arc, NetDefinition, NetNode, genId } from './engine';

function def(name: string, nodes: NetNode[], arcs: Arc[]): NetDefinition {
  const now = Date.now();
  return { id: genId('p').replace(/^p_/, 'net_'), name, nodes, arcs, createdAt: now, updatedAt: now };
}

const P = (id: string, label: string, x: number, y: number, initialMarking: number, capacity: number): NetNode => ({
  id, kind: 'place', label, x, y, initialMarking, capacity,
});
const T = (id: string, label: string, x: number, y: number): NetNode => ({
  id, kind: 'transition', label, x, y,
});
const A = (source: string, target: string, weight = 1): Arc => ({ id: genId('a'), source, target, weight });

/** 两满库所交换：各自单发超容，合成一步原子成功 */
export function swapExample(): NetDefinition {
  return def(
    '满容交换（并发步语义）',
    [
      P('p1', 'P1 满 1/1', 180, 160, 1, 1),
      P('p2', 'P2 满 1/1', 480, 160, 1, 1),
      T('t1', 'T1 P1→P2', 330, 90),
      T('t2', 'T2 P2→P1', 330, 240),
    ],
    [
      A('p1', 't1'), A('t1', 'p2'),
      A('p2', 't2'), A('t2', 'p1'),
    ],
  );
}

/** 一库所 1 枚、两条各耗 1 的变迁：不能同发，次数 2 也失败 */
export function conflictExample(): NetDefinition {
  return def(
    '资源冲突（短缺解释）',
    [
      P('p', 'P 1/5', 330, 170, 1, 5),
      T('tA', 'TA 耗 1', 180, 300),
      T('tB', 'TB 耗 1', 480, 300),
    ],
    [A('p', 'tA'), A('p', 'tB')],
  );
}

/** 无输入生产者 / 无输出消费者 + 容量边界 */
export function producerConsumerExample(): NetDefinition {
  return def(
    '生产者 / 消费者',
    [
      P('buf', '缓冲 2/5', 360, 180, 2, 5),
      T('prod', '生产者（无输入）', 160, 180),
      T('cons', '消费者（无输出）', 580, 180),
    ],
    [A('prod', 'buf', 3), A('buf', 'cons', 2)],
  );
}

/** 净零自环：零标记时禁用，强调自环输入资格不省略 */
export function selfLoopExample(): NetDefinition {
  return def(
    '净零自环资格',
    [
      P('p', 'P 0/5', 360, 150, 0, 5),
      T('t', '自环变迁', 360, 300),
    ],
    [A('p', 't'), A('t', 'p')],
  );
}

export function defaultNet(): NetDefinition {
  return swapExample();
}

export const EXAMPLES: Array<{ key: string; title: string; build: () => NetDefinition }> = [
  { key: 'swap', title: '满容交换（并发步）', build: swapExample },
  { key: 'conflict', title: '资源冲突', build: conflictExample },
  { key: 'pc', title: '生产者/消费者', build: producerConsumerExample },
  { key: 'selfloop', title: '净零自环', build: selfLoopExample },
];
