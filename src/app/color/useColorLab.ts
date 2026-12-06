/**
 * 彩色标记网实验室状态管理。
 *
 * - mode：彩色模式定义（库所/字段/模式/守卫/输出），编辑走 updateMode（不可变更新）；
 * - store：ColorTokenStore 权威令牌库 + 字段索引（ref 持有，跨渲染稳定），
 *   任何 add/remove/move/update/commit/undo 都真实维护索引并递增 revision；
 * - version：令牌库变动计数，驱动 React 重渲染与检查器重新查询（引擎内另有 revision 缓存）；
 * - history：彩色发射记录（含被消费令牌快照与新令牌），支持整批撤销；
 * - 防抖 400ms 持久化到独立 IndexedDB（colored-net-lab-db）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorFireRecord,
  ColorMode,
  ColorToken,
  FieldValue,
} from '../../core/color/types';
import { ColorBindingEngine, ColorTokenStore, FireResult, applyColorFire } from '../../core/color/engine';
import { makeColorIdFactory } from '../../core/color/expr';
import { ColorScenario, pairExample } from '../../core/color/colorExamples';
import { COLOR_STORAGE_ID, colorStore } from '../../core/color/colorStorage';

export interface ColorDrill {
  key: string;
  note: string;
  manualSlotIds?: string[];
  nonce: number;
}

let drillNonce = 0;

export function useColorLab() {
  const storeRef = useRef<ColorTokenStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = new ColorTokenStore(pairExample().tokens);
  }
  const store = storeRef.current;

  const [mode, setMode] = useState<ColorMode>(() => pairExample().mode);
  const [history, setHistory] = useState<ColorFireRecord[]>([]);
  const [version, setVersion] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [loaded, setLoaded] = useState(false);
  const [drill, setDrill] = useState<ColorDrill | null>(null);
  const idFactoryRef = useRef<() => string>(makeColorIdFactory('ct'));
  const saveTimer = useRef<number | null>(null);

  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const engine = useMemo(() => new ColorBindingEngine(mode, store), [mode, store]);

  /* ---------------- 启动恢复 ---------------- */
  useEffect(() => {
    let cancelled = false;
    colorStore
      .load(COLOR_STORAGE_ID)
      .then((rec) => {
        if (cancelled || !rec) return;
        setMode(rec.mode);
        store.replaceAll(rec.tokens);
        setHistory(rec.history ?? []);
        setDrill(null);
        setVersion((v) => v + 1);
      })
      .catch((e) => console.error('彩色实验加载失败', e))
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store]);

  /* ---------------- 防抖持久化 ---------------- */
  useEffect(() => {
    if (!loaded) return;
    setSaveState('saving');
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const record = {
        id: COLOR_STORAGE_ID,
        mode,
        tokens: [...store.tokens],
        history,
        savedAt: Date.now(),
      };
      colorStore
        .save(record)
        .then(() => setSaveState('saved'))
        .catch((e) => {
          console.error('彩色实验保存失败', e);
          setSaveState('error');
        });
    }, 400);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [mode, history, version, loaded, store]);

  /* ---------------- 场景 / 示例 / 故障演练 ---------------- */

  const loadScenario = useCallback(
    (sc: ColorScenario, drillInfo?: Omit<ColorDrill, 'nonce'> | null) => {
      setMode(structuredClone(sc.mode));
      store.replaceAll(structuredClone(sc.tokens));
      setHistory([]);
      setDrill(drillInfo ? { ...drillInfo, nonce: ++drillNonce } : null);
      setVersion((v) => v + 1);
    },
    [store],
  );

  const resetToPair = useCallback(() => {
    loadScenario(pairExample(), null);
  }, [loadScenario]);

  /* ---------------- 模式编辑（只改 mode 状态） ---------------- */

  const updateMode = useCallback((fn: (m: ColorMode) => void) => {
    setMode((prev) => {
      const next = structuredClone(prev) as ColorMode;
      fn(next);
      next.updatedAt = Date.now();
      return next;
    });
  }, []);

  /* ---------------- 令牌操作（直接维护索引库） ---------------- */

  const addToken = useCallback(
    (placeId: string) => {
      const place = mode.places.find((p) => p.id === placeId);
      if (!place) return;
      const fields: Record<string, FieldValue> = {};
      for (const f of place.fields) {
        fields[f.name] = f.kind === 'int' ? (f.min ?? 0) : '';
      }
      const token: ColorToken = { id: idFactoryRef.current(), placeId, fields };
      store.addToken(token);
      bump();
    },
    [mode.places, store, bump],
  );

  const setTokenField = useCallback(
    (tokenId: string, fieldName: string, value: FieldValue) => {
      const t = store.get(tokenId);
      if (!t) return;
      const nextFields = { ...t.fields, [fieldName]: value };
      store.updateTokenFields(tokenId, nextFields);
      bump();
    },
    [store, bump],
  );

  const moveToken = useCallback(
    (tokenId: string, placeId: string) => {
      if (store.moveToken(tokenId, placeId)) bump();
    },
    [store, bump],
  );

  const removeToken = useCallback(
    (tokenId: string) => {
      if (store.removeToken(tokenId)) bump();
    },
    [store, bump],
  );

  /* ---------------- 发射 / 撤销 ---------------- */

  const fire = useCallback(
    (transitionId: string, slotTokenIds: string[]): FireResult => {
      const result = applyColorFire(mode, store, transitionId, slotTokenIds, idFactoryRef.current, {
        seq: history.length,
        at: Date.now(),
      });
      if (result.ok) {
        setHistory((h) => [...h, result.record]);
        bump();
      }
      return result;
    },
    [mode, store, history.length, bump],
  );

  const undoLast = useCallback(() => {
    setHistory((h) => {
      const last = h[h.length - 1];
      if (!last) return h;
      store.undoFire(last.consumed, last.produced.map((t) => t.id));
      bump();
      return h.slice(0, -1);
    });
  }, [store, bump]);

  return {
    // 数据
    mode,
    store,
    engine,
    history,
    version,
    saveState,
    loaded,
    drill,
    // 场景
    loadScenario,
    resetToPair,
    // 编辑
    updateMode,
    addToken,
    setTokenField,
    moveToken,
    removeToken,
    // 运行
    fire,
    undoLast,
  };
}

export type ColorLabApi = ReturnType<typeof useColorLab>;
