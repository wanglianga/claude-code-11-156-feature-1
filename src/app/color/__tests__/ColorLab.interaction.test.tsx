// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ColorLabPanel } from '../ColorLabPanel';
import App from '../../App';
import { colorStore, _resetColorDatabaseConnection } from '../../../core/color/colorStorage';

// React act 在自定义 jsdom 挂载下需要显式开启 act 环境
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  _resetColorDatabaseConnection();
  await colorStore.clear();
  _resetColorDatabaseConnection();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function render(el: ReactElement): void {
  act(() => {
    root.render(el);
  });
}

function buttonByText(text: string): HTMLButtonElement {
  const el = [...container.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(text));
  if (!el) throw new Error(`找不到按钮：${text}；现有按钮：${[...container.querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`);
  return el as HTMLButtonElement;
}

function clickButton(text: string): void {
  act(() => {
    buttonByText(text).click();
  });
}

describe('ColorLab 浏览器交互（jsdom + fake-indexeddb）', () => {
  it('默认小例：选定归并绑定 → 原子发射（全新 ID）→ 撤销恢复 id1/id2', async () => {
    render(<ColorLabPanel />);
    await flush();

    // 检查器默认选中第一个（也是唯一归并）可选项，复核通过、发射按钮可用
    const fireBtn = buttonByText('采用此绑定并原子发射');
    expect(fireBtn.disabled).toBe(false);
    expect(container.textContent).toContain('复核通过');
    expect(container.textContent).toContain('id1');
    expect(container.textContent).toContain('id2');

    clickButton('采用此绑定并原子发射');
    await flush();

    const text = container.textContent ?? '';
    expect(text).toContain('原子发射成功');
    expect(text).toContain('消费 id1、id2');
    expect(text).toContain('全新生成');
    expect(text).toMatch(/ct_[a-z0-9]+_\d+/); // 新令牌全新身份
    // 消费后 P 只剩 id3，候选消失并给出空域/无绑定提示
    expect(text).toContain('没有可发射的绑定');
    expect(text).toContain('彩色发射历史（1）');

    // 撤销：整批恢复 id1/id2，历史清零、候选重新出现
    clickButton('撤销最近一次彩色发射');
    await flush();
    expect(container.textContent).toContain('彩色发射历史（0）');
    expect(container.textContent).toContain('还没有成功的彩色发射');
    expect(container.textContent).toContain('消费集合：');
  });

  it('故障演练“同一 ID 重复输入”：手动选择被实时拦截，发射按钮禁用', async () => {
    render(<ColorLabPanel />);
    await flush();

    clickButton('同一 ID 重复输入');
    await flush();

    const text = container.textContent ?? '';
    // 预填 ['id1','id1'] 后，复核给出精确的重复 ID 错误
    expect(text).toContain('同一 ID 重复输入');
    expect(text).toContain('被第 2 个消费位再次选中');
    const manualFire = buttonByText('按手动选择发射');
    expect(manualFire.disabled).toBe(true);

    // 切换到“变量未绑定”演练：模式编译问题直接列出
    clickButton('变量未绑定');
    await flush();
    expect(container.textContent).toContain('[unbound-variable]');
  });

  it('模式与令牌页：为库所添加令牌会真实进入令牌表', async () => {
    render(<ColorLabPanel />);
    await flush();
    clickButton('模式与令牌');
    await flush();

    const before = container.querySelectorAll('.token-table tbody tr').length;
    expect(before).toBe(3); // P 的 id1/id2/id3（Q 初始无令牌）
    clickButton('+ 添加令牌'); // 第一个为 P 库所的添加按钮
    await flush();
    const after = container.querySelectorAll('.token-table tbody tr').length;
    expect(after).toBe(4);
    expect(container.textContent).toMatch(/ct_[a-z0-9]+_\d+/);
  });

  it('主应用 App 可切到彩色页并挂载检查器（两套 IndexedDB 互不干扰）', async () => {
    render(<App />);
    await flush(30);
    expect(container.textContent).toContain('加权标记网实验室');
    clickButton('彩色标记网绑定');
    await flush(30);
    expect(container.textContent).toContain('彩色绑定检查器');
    expect(container.textContent).toContain('采用此绑定并原子发射');
  });

  it('彩色绑定基准页：运行后渲染 80000→79980 等真实计数', async () => {
    render(<ColorLabPanel />);
    await flush();
    clickButton('彩色绑定基准'); // 视图页签
    await flush(50);
    clickButton('运行彩色绑定基准');
    // 面板在 setTimeout 中同步跑两次 8 万级枚举，给足时间
    await flush(6000);
    await flush(100);
    const text = container.textContent ?? '';
    expect(text).toContain('80,000');
    expect(text).toContain('79,980');
    expect(text).toContain('84,200');
    expect(text).toContain('160,000');
    expect(text).toContain('索引驻留');
  }, 20000);
});
