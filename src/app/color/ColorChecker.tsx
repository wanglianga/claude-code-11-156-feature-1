import { useEffect, useMemo, useState } from 'react';
import { ColorLabApi, ColorDrill } from './useColorLab';
import { inspectSelection, FireError } from '../../core/color/engine';
import { Binding, DistinctChoice } from '../../core/color/types';

const VISIBLE_CAP = 60;

/**
 * 彩色绑定检查器：
 * - 列出引擎枚举并按消费集合归并后的可选项（可交换排列显示 orderings）；
 * - 并排展示变量值 / 每个槽位的具体令牌 / 新输出令牌 / 容量核算；
 * - 选定后用当前令牌库实时复核这些 ID 是否仍在原库所、字段是否仍匹配；
 *   失去 ID 时明确要求重选，绝不拿同值令牌暗替；
 * - 也支持逐槽位手动选令牌（可制造“同一 ID 重复输入”），实时校验并发射；
 * - 成功发射后展示消费/新身份，并可整批撤销。
 */
export function ColorChecker({ lab, drill }: { lab: ColorLabApi; drill: ColorDrill | null }) {
  const { mode, engine, version, store, history, fire, undoLast } = lab;
  const transitions = mode.transitions;
  const [tid, setTid] = useState('');
  const activeTid = transitions.some((t) => t.id === tid) ? tid : (transitions[0]?.id ?? '');
  const activeTr = transitions.find((t) => t.id === activeTid) ?? null;

  const query = useMemo(
    () => (activeTid ? engine.query(activeTid) : null),
    [engine, activeTid, version],
  );

  const [choiceKey, setChoiceKey] = useState<string | null>(null);
  const [manualIds, setManualIds] = useState<string[]>([]);
  const [manualTouched, setManualTouched] = useState(false);
  const [fireMsg, setFireMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState('');

  // 每次查询结果变化（切变迁 / 令牌变动 / 发射后 / 载入新场景）默认选中第一个可选项，
  // 并清空手动槽位；故障演练的预填 effect 在本 effect 之后运行，会重新写入重复 ID 等预填。
  useEffect(() => {
    setChoiceKey(query && query.choices.length > 0 ? query.choices[0].distinctKey : null);
    setManualIds([]);
    setManualTouched(false);
  }, [query]);

  // 故障演练预填（如 duplicate 的 ['id1','id1']）
  useEffect(() => {
    if (drill?.manualSlotIds) {
      setManualIds(drill.manualSlotIds);
      setManualTouched(true);
      setChoiceKey(null);
    } else if (drill) {
      setManualIds([]);
      setManualTouched(false);
    }
  }, [drill]);

  const choice: DistinctChoice | null = query?.choices.find((c) => c.distinctKey === choiceKey) ?? null;
  const detailBinding: Binding | null = choice?.representative ?? query?.choices[0]?.representative ?? null;

  // 引擎所选绑定的实时复核（依赖 version，令牌一动就重核）
  const engineLive = useMemo(() => {
    if (!activeTid || !choice) return null;
    const ids = choice.representative.slots.map((s) => s.tokenId);
    return inspectSelection(mode, store, activeTid, ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, store, activeTid, choice, version]);

  // 手动选择的实时复核
  const manualLengthOk = !!activeTr && manualIds.length === activeTr.patterns.length;
  const manualComplete = manualLengthOk && manualIds.every((x) => x !== '');
  const manualLive = useMemo(() => {
    if (!activeTid || !manualComplete) return null;
    return inspectSelection(mode, store, activeTid, manualIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, store, activeTid, manualIds, manualComplete, version]);

  const placeLabel = (pid: string): string => mode.places.find((p) => p.id === pid)?.label ?? pid;

  const filteredChoices = useMemo(() => {
    if (!query) return [];
    const f = filter.trim();
    let list = query.choices;
    const m = /^\s*\$?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/.exec(f);
    if (m) {
      const [, name, raw] = m;
      const num = Number(raw);
      const want: string | number = raw !== '' && Number.isSafeInteger(num) && String(num) === raw.trim() ? num : raw;
      list = list.filter((c) => {
        const bv = c.representative.env[name];
        return bv ? String(bv.value) === String(want) : false;
      });
    }
    return list.slice(0, VISIBLE_CAP);
  }, [query, filter]);

  const onFireEngine = () => {
    if (!choice || !activeTid) return;
    setFireMsg(null);
    const r = fire(activeTid, choice.representative.slots.map((s) => s.tokenId));
    if (r.ok) {
      setFireMsg({
        ok: true,
        text: `✓ 原子发射成功：消费 ${r.record.consumed.map((t) => t.id).join('、')}；全新生成 ${r.record.produced
          .map((t) => `${t.id}（→${placeLabel(t.placeId)}）`)
          .join('、')}。`,
      });
    } else {
      const text = r.ok ? '' : r.errors.length > 0 ? r.errors.map((e) => e.message).join('；') : r.problems.map((p) => p.message).join('；');
      setFireMsg({ ok: false, text: `发射被拒绝（令牌未改动）：${text}` });
    }
  };

  const onFireManual = () => {
    if (!activeTid || !manualComplete) return;
    setFireMsg(null);
    const r = fire(activeTid, manualIds);
    if (r.ok) {
      setFireMsg({
        ok: true,
        text: `✓ 手动绑定发射成功：消费 ${r.record.consumed.map((t) => t.id).join('、')}；全新生成 ${r.record.produced
          .map((t) => `${t.id}（→${placeLabel(t.placeId)}）`)
          .join('、')}。`,
      });
      setManualIds([]);
      setManualTouched(false);
    } else {
      const text = r.errors.length > 0 ? r.errors.map((e) => e.message).join('；') : r.problems.map((p) => p.message).join('；');
      setFireMsg({ ok: false, text: `手动绑定被拒绝（令牌未改动）：${text}` });
    }
  };

  if (transitions.length === 0) {
    return (
      <section className="panel">
        <h3>彩色绑定检查器</h3>
        <p className="muted small">当前彩色模式还没有变迁。请切到「模式与令牌」页签新建变迁、输入模式、守卫与输出。</p>
      </section>
    );
  }

  const stats = query?.stats;
  const engineOk = !!engineLive && engineLive.errors.length === 0 && !engineLive.problems.length;
  const engineSlotErrors = new Map<number, FireError>();
  engineLive?.errors.forEach((e) => {
    if (e.slotIndex !== undefined && !engineSlotErrors.has(e.slotIndex)) engineSlotErrors.set(e.slotIndex, e);
  });

  return (
    <section className="panel color-checker">
      <h3>彩色绑定检查器</h3>
      <div className="checker-toolbar">
        <label className="field inline">
          变迁
          <select value={activeTid} onChange={(e) => { setTid(e.target.value); setChoiceKey(null); setManualIds([]); setManualTouched(false); setFireMsg(null); }}>
            {transitions.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        {query?.fromCache && <span className="chip chip-ok">绑定结果缓存命中</span>}
      </div>

      {drill && (
        <div className="drill-banner">
          <b>故障演练 · {drill.key}</b>：{drill.note}
        </div>
      )}

      {query && query.problems.length > 0 && (
        <div className="failure-box">
          <b>模式校验未通过（引擎不枚举，先修正模式）：</b>
          <ul className="small">
            {query.problems.map((p, i) => <li key={i}>[{p.code}] {p.message}</li>)}
          </ul>
        </div>
      )}

      {stats && query && query.problems.length === 0 && (
        <div className="color-stats">
          <StatChip label="有序绑定" value={stats.bindingsFound} />
          <StatChip label="归并选项" value={stats.distinctChoices} />
          <StatChip label="可行" value={stats.feasibleCount} tone={stats.feasibleCount > 0 ? 'ok' : 'bad'} />
          <StatChip label="桶候选 ID 次" value={stats.bucketCandidates} />
          <StatChip label="变量比较" value={stats.variableComparisons} />
          <StatChip label="守卫比较" value={stats.guardComparisons} />
          <StatChip label="ID 互斥跳过" value={stats.mutexRejects} />
          <StatChip label="索引桶更新" value={stats.bucketUpdates} />
          <StatChip label="索引驻留" value={`${stats.residency.tokens} 令牌/${stats.residency.buckets} 桶`} />
        </div>
      )}

      {query && query.problems.length === 0 && query.choices.length === 0 && (
        <div className="bad-box precheck">
          <b>没有可发射的绑定（空域 / 字段不匹配 / 变量无法同值连接）。</b>
          <div className="small">
            索引桶读取 {stats?.bucketLookups} 次、桶候选 {stats?.bucketCandidates} 个 ID、变量比较 {stats?.variableComparisons} 次；
            当前库共 {store.size} 枚令牌。请在「模式与令牌」中放入/移动令牌或放宽模式约束。
          </div>
        </div>
      )}

      {/* 候选绑定列表 */}
      {query && query.choices.length > 0 && (
        <div className="binding-list">
          <div className="binding-list-head">
            <h4>候选绑定（按消费 ID 集合归并）</h4>
            <input
              className="filter-input"
              placeholder="过滤变量，如 b=3"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="binding-options">
            {filteredChoices.map((c) => {
              const checked = choice?.distinctKey === c.distinctKey;
              return (
                <label key={c.distinctKey} className={`binding-option ${checked ? 'selected' : ''} ${c.feasible ? '' : 'infeasible'}`}>
                  <input
                    type="radio"
                    name="binding-choice"
                    checked={checked}
                    onChange={() => { setChoiceKey(c.distinctKey); setFireMsg(null); }}
                  />
                  <span className="binding-option-main">
                    <span className="binding-ids">
                      消费集合：
                      {c.consumedIds.map((id) => <code key={id}>{id}</code>)}
                    </span>
                    <span className="binding-option-meta">
                      {c.orderings > 1 && <span className="chip chip-ok">可交换 · {c.orderings} 种有序排列归并为 1 项</span>}
                      <span className={`chip ${c.feasible ? 'chip-ok' : 'chip-bad'}`}>{c.feasible ? '守卫/范围/容量全过' : '不可发射'}</span>
                      {!c.feasible && <span className="bad-text small">{c.reasons.join('；')}</span>}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {query.choices.length > VISIBLE_CAP && (
            <p className="muted small">共 {query.choices.length.toLocaleString()} 个归并选项，当前显示前 {filteredChoices.length} 个；用变量过滤或下方手动指定槽位。</p>
          )}
        </div>
      )}

      {/* 并排检查：变量 / 具体令牌 / 新输出 */}
      {detailBinding && activeTr && (
        <BindingDetail
          binding={detailBinding}
          mode={mode}
          slotErrors={engineSlotErrors}
          title={`选中绑定 · ${activeTr.label}`}
          guardSource={activeTr.guard}
        />
      )}

      {/* 选定绑定的实时身份复核 + 发射 */}
      {choice && engineLive && (
        <div className={`residency-box ${engineOk ? 'ok-box' : 'bad-box'}`}>
          {engineOk ? (
            <div>✓ 复核通过：所选 {choice.representative.slots.length} 个 ID 仍在各自原库所，字段仍匹配，守卫/输出范围/最终容量仍满足。</div>
          ) : (
            <div>
              <b>绑定已失效，不能发射，也不会用同值令牌暗替：</b>
              <ul className="small">
                {engineLive.errors.map((e, i) => <li key={i}>{e.message}</li>)}
                {engineLive.problems.map((p, i) => <li key={`p${i}`}>[{p.code}] {p.message}</li>)}
              </ul>
              <div className="small">请在上方候选列表重新选择（查询已按当前令牌库重算），或到「模式与令牌」移动/恢复令牌后再回来。</div>
            </div>
          )}
          <div className="btn-row">
            <button className="btn primary" disabled={!engineOk} onClick={onFireEngine}>
              采用此绑定并原子发射
            </button>
          </div>
        </div>
      )}

      {/* 手动逐槽位选择 */}
      {activeTr && (
        <div className={`manual-picker ${drill?.key === 'duplicate' ? 'drill-highlight' : ''}`}>
          <h4>逐槽位手动指定令牌（高级 / 故障复现）</h4>
          <p className="muted small">每个消费位从对应输入库所的实际令牌中选一个 ID；所有位全局 ID 必须互异。选择后实时复核，不会自动替换。</p>
          <div className="manual-slots">
            {activeTr.patterns.map((pat, i) => {
              const candidates = store.tokensInPlace(pat.placeId).slice().sort((a, b) => a.id.localeCompare(b.id));
              const val = manualIds[i] ?? '';
              return (
                <label key={pat.id} className="manual-slot">
                  <span className="manual-slot-head">槽位 {i + 1} · {placeLabel(pat.placeId)}</span>
                  <select
                    value={val}
                    onChange={(e) => {
                      setManualIds((prev) => {
                        const next = activeTr.patterns.map((_, k) => prev[k] ?? '');
                        next[i] = e.target.value;
                        return next;
                      });
                      setManualTouched(true);
                      setFireMsg(null);
                    }}
                  >
                    <option value="">— 选择具体令牌 ID —</option>
                    {candidates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.id}  {Object.entries(t.fields).map(([k, v]) => `${k}=${String(v)}`).join(' ')}
                      </option>
                    ))}
                  </select>
                  <span className="manual-pattern small muted">
                    模式：{Object.entries(pat.fields).map(([f, term]) => `${f}=${term.kind === 'const' ? JSON.stringify(term.value) : `$${term.name}`}`).join('，') || '（全字段通配）'}
                  </span>
                </label>
              );
            })}
          </div>
          {manualTouched && manualComplete && manualLive && (
            <div className={`residency-box ${manualLive.errors.length === 0 && manualLive.binding?.feasible ? 'ok-box' : 'bad-box'}`}>
              {manualLive.errors.length === 0 && manualLive.binding?.feasible ? (
                <div>✓ 手动选择复核通过，可发射。</div>
              ) : (
                <ul className="small">
                  {manualLive.errors.map((e, i) => <li key={i}>{e.message}</li>)}
                  {manualLive.binding && !manualLive.binding.feasible && <li>{manualLive.binding.reasons.join('；')}</li>}
                </ul>
              )}
              <div className="btn-row">
                <button
                  className="btn primary"
                  disabled={!manualLive.binding || !manualLive.binding.feasible}
                  onClick={onFireManual}
                >
                  按手动选择发射
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {fireMsg && <div className={`fire-msg ${fireMsg.ok ? 'ok-box' : 'failure-box'}`}>{fireMsg.text}</div>}

      {/* 彩色发射历史 + 撤销 */}
      <div className="color-history">
        <div className="binding-list-head">
          <h4>彩色发射历史（{history.length}）</h4>
          <button className="btn small" disabled={history.length === 0} onClick={undoLast}>撤销最近一次彩色发射</button>
        </div>
        {history.length === 0 && <p className="muted small">还没有成功的彩色发射。匹配、守卫、范围、容量全部通过后才会原子采用。</p>}
        <ul className="color-history-list">
          {history.slice().reverse().slice(0, 10).map((r) => (
            <li key={r.seq} className="color-history-item">
              <span className="chip chip-ok">#{r.seq + 1} {r.transitionLabel}</span>
              <span className="small">消费 <IdCodes ids={r.consumed.map((t) => t.id)} /></span>
              <span className="small">→ 新令牌 <IdCodes ids={r.produced.map((t) => t.id)} />（全新身份）</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function StatChip({ label, value, tone }: { label: string; value: number | string; tone?: 'ok' | 'bad' }) {
  return (
    <span className={`color-stat chip ${tone === 'ok' ? 'chip-ok' : tone === 'bad' ? 'chip-bad' : ''}`}>
      <b>{typeof value === 'number' ? value.toLocaleString() : value}</b>
      <span className="color-stat-label">{label}</span>
    </span>
  );
}

/** 以顿号分隔的令牌 ID 代码列表（直接渲染数组，不能对 JSX 元素调 join） */
function IdCodes({ ids }: { ids: string[] }) {
  return (
    <>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && '、'}
          <code>{id}</code>
        </span>
      ))}
    </>
  );
}

/** 并排检查：变量值 | 具体令牌槽位 | 新输出 | 容量 */
function BindingDetail({
  binding,
  mode,
  slotErrors,
  title,
  guardSource,
}: {
  binding: Binding;
  mode: ColorLabApi['mode'];
  slotErrors: Map<number, FireError>;
  title: string;
  guardSource: string;
}) {
  const placeLabel = (pid: string): string => mode.places.find((p) => p.id === pid)?.label ?? pid;
  const vars = Object.values(binding.env);
  return (
    <div className="binding-detail">
      <h4>{title}（并排核对）</h4>

      <div className="detail-vars">
        <span className="detail-col-title">变量值（跨模式同型同值）</span>
        {vars.length === 0 && <span className="muted small">无命名变量</span>}
        <table className="var-table">
          <thead><tr><th>变量</th><th>值</th><th>类型</th><th>来源</th></tr></thead>
          <tbody>
            {vars.map((v) => (
              <tr key={v.name}>
                <td><code>${v.name}</code></td>
                <td><b>{String(v.value)}</b></td>
                <td>{v.type === 'int' ? '整数' : '文本'}</td>
                <td className="small">{placeLabel(v.placeId)}.{v.field}（槽位 {v.slotIndex + 1}）</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className={`small ${binding.guardOk ? 'ok-text' : 'bad-text'}`}>
          守卫 <code>{guardSource.trim() || '（无守卫）'}</code>：{binding.guardOk ? '✓ 通过' : `✗ ${binding.guardError ?? '不通过'}`}（本次求值比较 {binding.guardComparisons} 次）
        </div>
      </div>

      <div className="color-check-grid">
        {binding.slots.map((s) => {
          const err = slotErrors.get(s.slotIndex);
          return (
            <div key={s.slotIndex} className={`slot-card ${err ? 'slot-stale' : ''}`}>
              <div className="slot-card-head">
                消费槽位 {s.slotIndex + 1} · {placeLabel(s.placeId)}
              </div>
              <div className="token-id-line">具体令牌：<code className="token-id">{s.tokenId}</code></div>
              <div className="field-chips">
                {Object.entries(s.token.fields).map(([f, v]) => (
                  <span key={f} className="field-chip">{f}={String(v)}</span>
                ))}
              </div>
              {err && <div className="bad-text small">⚠ {err.message}</div>}
            </div>
          );
        })}

        {binding.outputs.map((o) => (
          <div key={o.specId} className="slot-card output-card">
            <div className="slot-card-head">新输出 → {placeLabel(o.placeId)}（生成全新 ID）</div>
            <div className="field-chips">
              {o.fields.map((f) => (
                <span key={f.field} className={`field-chip ${f.rangeOk ? '' : 'chip-bad'}`} title={f.problem ?? ''}>
                  {f.field} = {String(f.value)}{f.rangeOk ? '' : ` ✗ ${f.problem ?? '越界'}`}
                </span>
              ))}
            </div>
            <div className="small muted">新令牌身份在发射时由 ID 工厂生成，不沿用任何旧 ID。</div>
          </div>
        ))}
      </div>

      <table className="violation-table capacity-table">
        <thead><tr><th>库所容量（按令牌个数）</th><th>当前</th><th>消费</th><th>生产</th><th>发射后</th><th>容量</th><th>判定</th></tr></thead>
        <tbody>
          {binding.capacities.map((c) => (
            <tr key={c.placeId} className={c.ok ? '' : 'bad-row'}>
              <td>{placeLabel(c.placeId)}</td>
              <td>{c.current}</td>
              <td>{c.consumedHere}</td>
              <td>{c.producedHere}</td>
              <td><b>{c.projected}</b></td>
              <td>{c.capacity}</td>
              <td>{c.ok ? <span className="ok-text">✓</span> : <span className="bad-text">超容 {c.projected - c.capacity}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {!binding.feasible && (
        <div className="bad-box precheck">
          <b>该绑定综合不可发射：</b>
          <ul className="small">{binding.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
