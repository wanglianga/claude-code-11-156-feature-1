import { useEffect, useState } from 'react';
import { ColorLabApi } from './useColorLab';
import { compileColorMode, validateTokens } from '../../core/color/engine';
import { parseArith, parseGuard, parseTextExpr } from '../../core/color/expr';
import { ColorPlace, ColorTransition, FieldDecl, FieldValue, PatternTerm } from '../../core/color/types';

let editorSeq = 0;
function uid(prefix: string): string {
  editorSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${editorSeq}`;
}

/**
 * 彩色模式与令牌字段编辑器：
 * 直接编辑当前彩色模式（自动持久化），可建库所/字段（整数区间/文本）、
 * 增删令牌并编辑字段值、在库所间移动令牌、配置输入模式（常量/变量/通配）、
 * 守卫 DSL 与输出加减表达式，实时显示编译/校验问题。
 */
export function ColorModeEditor({ lab }: { lab: ColorLabApi }) {
  const { mode, store } = lab;
  const compiled = compileColorMode(mode);
  const tokenProblems = validateTokens(mode, [...store.tokens]);
  const problems = [...compiled.problems];
  for (const tr of mode.transitions) {
    const ct = compiled.transitions.get(tr.id);
    if (ct) problems.push(...ct.problems);
  }

  const addPlace = () => {
    lab.updateMode((m) => {
      m.places.push({ id: uid('pl'), label: `彩色库所 ${m.places.length + 1}`, capacity: 200, fields: [{ name: 'batch', kind: 'int', min: 1, max: 10 }] });
    });
  };

  const deletePlace = (id: string) => {
    if (!confirm('删除该库所？引用它的输入模式与输出规格会一并移除，该库所令牌保留在库中但不再属于任何库所展示。')) return;
    lab.updateMode((m) => {
      m.places = m.places.filter((p) => p.id !== id);
      for (const t of m.transitions) {
        t.patterns = t.patterns.filter((p) => p.placeId !== id);
        t.outputs = t.outputs.filter((o) => o.placeId !== id);
      }
    });
  };

  const addTransition = () => {
    lab.updateMode((m) => {
      m.transitions.push({
        id: uid('tr'),
        label: `彩色变迁 ${m.transitions.length + 1}`,
        patterns: m.places[0] ? [{ id: uid('pat'), placeId: m.places[0].id, fields: {} }] : [],
        guard: '',
        outputs: m.places[0]
          ? [{ id: uid('out'), placeId: m.places[0].id, exprs: Object.fromEntries(m.places[0].fields.map((f) => [f.name, f.kind === 'int' ? '0' : '""'])) }]
          : [],
        commutative: false,
      });
    });
  };

  const deleteTransition = (id: string) => {
    lab.updateMode((m) => { m.transitions = m.transitions.filter((t) => t.id !== id); });
  };

  return (
    <div className="color-editor">
      <section className="panel">
        <h3>彩色模式定义（字段声明 · 容量按令牌个数）</h3>
        <p className="muted small">
          每个库所声明有序字段：整数字段必须给有限闭区间 [min,max]，文本字段任意字符串。令牌有唯一 ID，
          字段值相同仍是不同令牌。编辑自动存入 IndexedDB。
        </p>
        {problems.length > 0 && (
          <div className="failure-box">
            <b>模式校验问题（{problems.length}）：</b>
            <ul className="small">{problems.map((p, i) => <li key={i}>[{p.code}] {p.message}</li>)}</ul>
          </div>
        )}
        {tokenProblems.length > 0 && (
          <div className="failure-box">
            <b>令牌字段问题（{tokenProblems.length}，不影响已合法部分）：</b>
            <ul className="small">{tokenProblems.slice(0, 8).map((p, i) => <li key={i}>{p.message}</li>)}</ul>
          </div>
        )}

        <div className="editor-places">
          {mode.places.map((p) => (
            <PlaceCard key={p.id} place={p} lab={lab} onDelete={() => deletePlace(p.id)} />
          ))}
        </div>
        <div className="btn-row">
          <button className="btn small" onClick={addPlace}>+ 新建彩色库所</button>
        </div>
      </section>

      <section className="panel">
        <h3>变迁 · 输入模式 · 守卫 · 输出表达式</h3>
        <p className="muted small">
          输入模式每个字段可选「不约束 / 常量 / 命名变量」；同名变量跨模式必须同型同值。守卫只支持整数比较与
          &amp;&amp; || ! 括号；输出字段用 $变量、整数常量与 + - 构造新令牌，发射时生成全新 ID。
        </p>
        {mode.transitions.length === 0 && <p className="muted small">暂无变迁，点下方按钮新建。</p>}
        <div className="editor-transitions">
          {mode.transitions.map((tr) => (
            <TransitionCard key={tr.id} tr={tr} lab={lab} onDelete={() => deleteTransition(tr.id)} />
          ))}
        </div>
        <div className="btn-row">
          <button className="btn small primary" onClick={addTransition}>+ 新建彩色变迁</button>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function PlaceCard({ place, lab, onDelete }: { place: ColorPlace; lab: ColorLabApi; onDelete: () => void }) {
  const { mode, store } = lab;
  const tokens = store.tokensInPlace(place.id);

  const patchPlace = (patch: Partial<Pick<ColorPlace, 'label' | 'capacity'>>) => {
    lab.updateMode((m) => {
      const p = m.places.find((x) => x.id === place.id);
      if (!p) return;
      if (patch.label !== undefined) p.label = patch.label;
      if (patch.capacity !== undefined && Number.isSafeInteger(patch.capacity) && patch.capacity > 0) p.capacity = patch.capacity;
    });
  };

  const patchField = (idx: number, patch: Partial<FieldDecl>) => {
    lab.updateMode((m) => {
      const p = m.places.find((x) => x.id === place.id);
      const f = p?.fields[idx];
      if (!f) return;
      Object.assign(f, patch);
    });
  };

  const addField = () => {
    lab.updateMode((m) => {
      const p = m.places.find((x) => x.id === place.id);
      if (!p) return;
      p.fields.push({ name: `字段${p.fields.length + 1}`, kind: 'int', min: 0, max: 10 });
    });
  };

  const removeField = (idx: number) => {
    lab.updateMode((m) => {
      const p = m.places.find((x) => x.id === place.id);
      if (p) p.fields = p.fields.filter((_, i) => i !== idx);
    });
  };

  return (
    <div className="place-card">
      <div className="place-card-head">
        <input className="place-label-input" value={place.label} onChange={(e) => patchPlace({ label: e.target.value })} />
        <label className="field inline">
          容量（令牌数）
          <input type="number" min={1} step={1} value={place.capacity} onChange={(e) => patchPlace({ capacity: Number(e.target.value) })} />
        </label>
        <span className="chip chip-ok">令牌 {tokens.length}/{place.capacity}</span>
        <button className="btn small danger" onClick={onDelete}>删库所</button>
      </div>

      <table className="field-schema-table">
        <thead><tr><th>字段名</th><th>类型</th><th>区间 min</th><th>区间 max</th><th></th></tr></thead>
        <tbody>
          {place.fields.map((f, i) => (
            <tr key={i}>
              <td><input value={f.name} onChange={(e) => patchField(i, { name: e.target.value })} /></td>
              <td>
                <select value={f.kind} onChange={(e) => patchField(i, { kind: e.target.value as FieldDecl['kind'], ...(e.target.value === 'int' ? { min: f.min ?? 0, max: f.max ?? 10 } : {}) })}>
                  <option value="int">整数（闭区间）</option>
                  <option value="text">文本</option>
                </select>
              </td>
              <td>{f.kind === 'int'
                ? <input type="number" step={1} value={f.min ?? 0} onChange={(e) => patchField(i, { min: Number(e.target.value) })} />
                : <span className="muted small">—</span>}</td>
              <td>{f.kind === 'int'
                ? <input type="number" step={1} value={f.max ?? 0} onChange={(e) => patchField(i, { max: Number(e.target.value) })} />
                : <span className="muted small">—</span>}</td>
              <td><button className="btn small danger" onClick={() => removeField(i)}>删字段</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn small" onClick={addField}>+ 字段</button>

      <div className="token-table-wrap">
        <div className="token-table-head">
          <b>令牌字段（身份唯一，值同 ID 不同）</b>
          <button className="btn small primary" onClick={() => lab.addToken(place.id)}>+ 添加令牌</button>
        </div>
        {tokens.length === 0 && <p className="muted small">空库所（空域）。点“添加令牌”或载入示例后再到检查器查询绑定。</p>}
        <table className="token-table">
          <thead>
            <tr>
              <th>令牌 ID</th>
              {place.fields.map((f) => <th key={f.name}>{f.name}{f.kind === 'int' ? ` [${f.min},${f.max}]` : ' (文本)'}</th>)}
              <th>移动到</th><th></th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td><code className="token-id">{t.id}</code></td>
                {place.fields.map((f) => (
                  <td key={f.name}>
                    <TokenFieldInput field={f} value={t.fields[f.name]} onCommit={(v) => lab.setTokenField(t.id, f.name, v)} />
                  </td>
                ))}
                <td>
                  <select value={t.placeId} onChange={(e) => lab.moveToken(t.id, e.target.value)}>
                    {mode.places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </td>
                <td><button className="btn small danger" onClick={() => lab.removeToken(t.id)}>删</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 字段值输入：整数只接受整数字面量才提交，文本即时提交；本地编辑态避免受控回跳 */
function TokenFieldInput({ field, value, onCommit }: { field: FieldDecl; value: FieldValue | undefined; onCommit: (v: FieldValue) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => { setText(value === undefined ? '' : String(value)); }, [value]);

  if (field.kind === 'text') {
    return <input value={text} onChange={(e) => { setText(e.target.value); onCommit(e.target.value); }} />;
  }
  const validInt = /^-?\d+$/.test(text.trim()) && Number.isSafeInteger(Number(text));
  const inRange = validInt && Number(text) >= (field.min as number) && Number(text) <= (field.max as number);
  return (
    <input
      type="number" step={1}
      className={!inRange && text !== '' ? 'input-invalid' : ''}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (/^-?\d+$/.test(e.target.value.trim()) && Number.isSafeInteger(Number(e.target.value))) {
          onCommit(Number(e.target.value));
        }
      }}
      title={!inRange ? `需为区间 [${field.min}, ${field.max}] 内整数` : undefined}
    />
  );
}

/* ------------------------------------------------------------------ */

function TransitionCard({ tr, lab, onDelete }: { tr: ColorTransition; lab: ColorLabApi; onDelete: () => void }) {
  const { mode } = lab;
  const guardCheck = parseGuard(tr.guard);

  const patchTr = (patch: Partial<Pick<ColorTransition, 'label' | 'guard' | 'commutative'>>) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      if (!t) return;
      Object.assign(t, patch);
    });
  };

  const patchPattern = (patId: string, fn: (p: ColorTransition['patterns'][number]) => void) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      const p = t?.patterns.find((x) => x.id === patId);
      if (p) fn(p);
    });
  };

  const addPattern = () => {
    const first = mode.places[0];
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      if (!t) return;
      t.patterns.push({ id: uid('pat'), placeId: first?.id ?? '', fields: {} });
    });
  };
  const removePattern = (patId: string) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      if (t) t.patterns = t.patterns.filter((p) => p.id !== patId);
    });
  };

  const addOutput = () => {
    const first = mode.places[0];
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      if (!t || !first) return;
      t.outputs.push({ id: uid('out'), placeId: first.id, exprs: Object.fromEntries(first.fields.map((f) => [f.name, f.kind === 'int' ? '0' : '""'])) });
    });
  };
  const removeOutput = (outId: string) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      if (t) t.outputs = t.outputs.filter((o) => o.id !== outId);
    });
  };
  const patchOutputExpr = (outId: string, field: string, src: string) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      const o = t?.outputs.find((x) => x.id === outId);
      if (o) o.exprs[field] = src;
    });
  };
  const patchOutputPlace = (outId: string, placeId: string) => {
    lab.updateMode((m) => {
      const t = m.transitions.find((x) => x.id === tr.id);
      const o = t?.outputs.find((x) => x.id === outId);
      const p = m.places.find((x) => x.id === placeId);
      if (!o || !p) return;
      o.placeId = placeId;
      // 切换目标库所后补齐字段表达式
      for (const f of p.fields) {
        if (o.exprs[f.name] === undefined) o.exprs[f.name] = f.kind === 'int' ? '0' : '""';
      }
    });
  };

  return (
    <div className="transition-card">
      <div className="transition-card-head">
        <input className="place-label-input" value={tr.label} onChange={(e) => patchTr({ label: e.target.value })} />
        <label className="check-inline">
          <input type="checkbox" checked={tr.commutative} onChange={(e) => patchTr({ commutative: e.target.checked })} />
          输入槽位可交换（显示归并，消费集合不变）
        </label>
        <button className="btn small danger" onClick={onDelete}>删变迁</button>
      </div>

      <div className="guard-editor">
        <label className="field">
          守卫（整数比较 + &amp;&amp; || ! 括号；留空=无守卫）
          <input
            className={guardCheck.ok ? '' : 'input-invalid'}
            value={tr.guard}
            placeholder='例如 $b == 1 && $b <= 10'
            onChange={(e) => patchTr({ guard: e.target.value })}
          />
        </label>
        <span className={`small ${guardCheck.ok ? 'ok-text' : 'bad-text'}`}>
          {guardCheck.ok ? (tr.guard.trim() === '' ? '空守卫' : '✓ 守卫语法正确') : `✗ ${guardCheck.error}`}
        </span>
      </div>

      <div className="pattern-list">
        <div className="editor-subhead">输入令牌模式（{tr.patterns.length} 个消费位，全局 ID 互异）</div>
        {tr.patterns.map((pat, pi) => {
          const place = mode.places.find((p) => p.id === pat.placeId);
          return (
            <div key={pat.id} className="pattern-card">
              <div className="pattern-card-head">
                <span className="chip">槽位 {pi + 1}</span>
                <select value={pat.placeId} onChange={(e) => patchPattern(pat.id, (p) => { p.placeId = e.target.value; })}>
                  {mode.places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                <button className="btn small danger" onClick={() => removePattern(pat.id)}>移除模式</button>
              </div>
              {!place && <div className="bad-text small">引用的库所已删除。</div>}
              {place && (
                <div className="term-grid">
                  {place.fields.map((f) => {
                    const term: PatternTerm | undefined = pat.fields[f.name];
                    const modeKind = term?.kind ?? 'wild';
                    return (
                      <div key={f.name} className="term-row">
                        <span className="term-field-name">{f.name}{f.kind === 'int' ? ` [${f.min},${f.max}]` : ' 文本'}</span>
                        <select
                          value={modeKind}
                          onChange={(e) => {
                            const k = e.target.value as 'wild' | 'const' | 'var';
                            patchPattern(pat.id, (p) => {
                              if (k === 'wild') delete p.fields[f.name];
                              else if (k === 'const') p.fields[f.name] = { kind: 'const', value: f.kind === 'int' ? (f.min ?? 0) : '' };
                              else p.fields[f.name] = { kind: 'var', name: 'b' };
                            });
                          }}
                        >
                          <option value="wild">不约束</option>
                          <option value="const">常量</option>
                          <option value="var">命名变量</option>
                        </select>
                        {modeKind === 'const' && (
                          f.kind === 'int' ? (
                            <input
                              type="number" step={1}
                              value={term?.kind === 'const' && typeof term.value === 'number' ? term.value : 0}
                              onChange={(e) => patchPattern(pat.id, (p) => { p.fields[f.name] = { kind: 'const', value: Number(e.target.value) }; })}
                            />
                          ) : (
                            <input
                              value={term?.kind === 'const' && typeof term.value === 'string' ? term.value : ''}
                              onChange={(e) => patchPattern(pat.id, (p) => { p.fields[f.name] = { kind: 'const', value: e.target.value }; })}
                            />
                          )
                        )}
                        {modeKind === 'var' && (
                          <input
                            className="var-name-input"
                            value={term?.kind === 'var' ? term.name : ''}
                            onChange={(e) => patchPattern(pat.id, (p) => { p.fields[f.name] = { kind: 'var', name: e.target.value.trim() }; })}
                            placeholder="变量名（如 b）"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <button className="btn small" onClick={addPattern}>+ 输入模式（消费位）</button>
      </div>

      <div className="output-list">
        <div className="editor-subhead">输出新令牌规格（每个规格生成一枚全新 ID 令牌）</div>
        {tr.outputs.map((o) => {
          const target = mode.places.find((p) => p.id === o.placeId);
          return (
            <div key={o.id} className="output-card">
              <div className="pattern-card-head">
                <span className="chip">输出</span>
                <select value={o.placeId} onChange={(e) => patchOutputPlace(o.id, e.target.value)}>
                  {mode.places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                <button className="btn small danger" onClick={() => removeOutput(o.id)}>移除输出</button>
              </div>
              {target && (
                <div className="term-grid">
                  {target.fields.map((f) => {
                    const src = o.exprs[f.name] ?? '';
                    const check = f.kind === 'int' ? parseArith(src) : parseTextExpr(src);
                    return (
                      <div key={f.name} className="term-row">
                        <span className="term-field-name">{f.name}{f.kind === 'int' ? ` [${f.min},${f.max}]` : ' 文本'}</span>
                        <input
                          className={`expr-input ${check.ok ? '' : 'input-invalid'}`}
                          value={src}
                          placeholder={f.kind === 'int' ? '整数表达式，如 $b + 1' : '引号常量 "X" 或 $文本变量'}
                          onChange={(e) => patchOutputExpr(o.id, f.name, e.target.value)}
                        />
                        <span className={`small ${check.ok ? 'ok-text' : 'bad-text'}`} title={check.ok ? '表达式可解析' : check.error}>
                          {check.ok ? '✓' : '✗'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        <button className="btn small" onClick={addOutput}>+ 输出令牌规格</button>
      </div>
    </div>
  );
}
