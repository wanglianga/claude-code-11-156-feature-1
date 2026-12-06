import { useState } from 'react';
import { runColorBenchmark, ColorBenchmarkReport } from '../../core/color/colorBenchmark';

/**
 * 彩色绑定引擎基准面板：3 库所 ×200 令牌、batch 10 种，
 * 反复查询同批绑定 → 移动一令牌 → 重查。所有数字来自引擎真实计数。
 */
export function ColorBenchmarkPanel() {
  const [perPlace, setPerPlace] = useState(200);
  const [report, setReport] = useState<ColorBenchmarkReport | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);

  const run = () => {
    setRunning(true);
    // 让按钮状态先渲染一帧，再跑同步重枚举
    setTimeout(() => {
      const t0 = performance.now();
      const r = runColorBenchmark({ perPlace: Math.max(10, Math.min(1000, perPlace)), batchKinds: 10, repeatRounds: 5 });
      setMs(performance.now() - t0);
      setReport(r);
      setRunning(false);
    }, 30);
  };

  const s = report?.summary;
  return (
    <section className="panel color-bench">
      <h3>彩色绑定基准（字段索引 + 身份互斥回溯，单引擎）</h3>
      <p className="muted small">
        构造三个输入库所各 {perPlace} 枚令牌、整数字段 batch ∈ [1,10]（每桶 20 枚）；变迁用同一变量 $b
        做三库所等值连接。先反复查询同批绑定（首轮枚举、后续命中 revision 缓存），再把一枚
        {report ? ` ${report.move.tokenId}` : ' P1 的 batch=1 令牌'} 移到 P2 并重查。
        下表记录候选组合、索引桶更新、变量比较与索引驻留，全部为引擎真实累加。
      </p>
      <div className="btn-row">
        <label className="field inline">
          每库所令牌数
          <input
            type="number" min={10} max={1000} step={10} value={perPlace}
            onChange={(e) => setPerPlace(Number(e.target.value) || 200)}
          />
        </label>
        <button className="btn primary" onClick={run} disabled={running}>{running ? '枚举中…' : '运行彩色绑定基准'}</button>
        {ms !== null && <span className="small muted">总耗时 {ms.toFixed(1)} ms（含两次 8 万级枚举）</span>}
      </div>

      {report && s && (
        <>
          <div className="color-metric-grid">
            <Metric label="首轮完整候选组合（有序绑定）" value={s.candidateCombinations.toLocaleString()} />
            <Metric label="移动后重查绑定数" value={s.afterMoveBindings.toLocaleString()} tone={s.afterMoveBindings < s.firstBindings ? 'warn' : undefined} />
            <Metric label="索引桶候选 ID 次" value={s.bucketCandidatesFirst.toLocaleString()} />
            <Metric label="索引桶读取次数" value={s.bucketLookupsFirst.toLocaleString()} />
            <Metric label="变量同型同值比较" value={s.variableComparisonsFirst.toLocaleString()} />
            <Metric label="守卫比较求值" value={s.guardComparisonsFirst.toLocaleString()} />
            <Metric label="全局 ID 互斥跳过" value={s.mutexRejectsFirst.toLocaleString()} />
            <Metric label="建库索引桶更新" value={s.bucketUpdatesAfterBuild.toLocaleString()} />
            <Metric label="移动一令牌桶更新" value={s.moveBucketUpdates} tone="ok" />
            <Metric label="缓存命中 / 未命中（反复查询）" value={`${report.repeated.cacheHits} / ${report.repeated.cacheMisses}`} />
          </div>

          <table className="bench-table">
            <thead>
              <tr><th>阶段</th><th>来自缓存</th><th>绑定数</th><th>可选项</th><th>变量比较</th><th>桶候选</th><th>耗时 ms</th></tr>
            </thead>
            <tbody>
              {report.repeated.phases.map((p) => (
                <tr key={p.round}>
                  <td>第 {p.round} 次同批查询</td>
                  <td>{p.fromCache ? '是（缓存驻留）' : '否（完整枚举）'}</td>
                  <td>{p.bindings.toLocaleString()}</td>
                  <td>{p.choices.toLocaleString()}</td>
                  <td>{p.stats.variableComparisons.toLocaleString()}</td>
                  <td>{p.stats.bucketCandidates.toLocaleString()}</td>
                  <td>{p.elapsedMs.toFixed(2)}</td>
                </tr>
              ))}
              <tr>
                <td>移动 {report.move.tokenId} → {report.move.toPlace} 后重查</td>
                <td>{report.requery.fromCache ? '是' : '否（revision 失效重算）'}</td>
                <td>{report.requery.bindings.toLocaleString()}</td>
                <td>{report.requery.choices.toLocaleString()}</td>
                <td>{report.requery.stats.variableComparisons.toLocaleString()}</td>
                <td>{report.requery.stats.bucketCandidates.toLocaleString()}</td>
                <td>{report.requery.elapsedMs.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>

          <div className="stat-box">
            <b>索引驻留（residency）</b>
            <div className="small">
              建库后：令牌 {report.build.residency.tokens} · 桶 {report.build.residency.buckets} ·
              索引成员条目 {report.build.residency.indexedEntries} · 最大桶 {report.build.residency.largestBucket}（每库所每 batch 20 枚）。
            </div>
            <div className="small">
              移动后：令牌 {s.residencyAfterMove.tokens} · 桶 {s.residencyAfterMove.buckets} ·
              条目 {s.residencyAfterMove.indexedEntries} · 最大桶 {s.residencyAfterMove.largestBucket}
              （P1 的 batch=1 桶 20→19，P2 的 batch=1 桶 20→21）。
            </div>
            <div className="small muted">
              移动操作本身真实维护索引：摘除旧库所桶/字段桶并挂上新桶，共 {report.move.bucketUpdatesDelta} 次成员变更、
              耗时 {report.move.elapsedMs.toFixed(3)} ms；revision 递增使绑定缓存失效。
            </div>
          </div>

          <p className="small muted">
            解读：字段索引把“同 batch 的 20 枚”先做成桶，连接时按已绑定变量值走桶求交，避免在 600 枚令牌上做全组合；
            但值连接之后仍逐槽位核对具体身份并做全局 ID 互斥——字段相同的令牌依然是不同 ID，绝不能只做值连接。
            可交换排列在候选列表按消费集合归并，发射只消费同一集合一次。
          </p>
        </>
      )}
    </section>
  );
}

function Metric({ label, value, tone }: { label: string; value: string | number; tone?: 'ok' | 'warn' }) {
  return (
    <div className={`color-metric ${tone ? `metric-${tone}` : ''}`}>
      <div className="color-metric-value">{value}</div>
      <div className="color-metric-label">{label}</div>
    </div>
  );
}
