import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ColorLabPanel } from '../ColorLabPanel';

/**
 * 彩色绑定页 SSR 冒烟（node 环境，不触发 effect/IndexedDB）：
 * 默认小例应在服务端渲染出检查器、id1/id2/id3、可交换归并说明与并排核对区。
 */
describe('ColorLab 彩色绑定页渲染冒烟', () => {
  it('默认 id1/id2/id3 小例渲染出检查器、候选归并、变量/令牌/输出并排区与故障入口', () => {
    const html = renderToString(<ColorLabPanel />);
    expect(html).toContain('彩色绑定检查器');
    expect(html).toContain('id1');
    expect(html).toContain('id2');
    expect(html).toContain('id3');
    // 可交换的两个有序排列归并为一项（orderings=2）
    expect(html).toContain('可交换');
    expect(html).toContain('种有序排列归并为 1 项');
    // 并排检查三要素
    expect(html).toContain('变量值');
    expect(html).toContain('具体令牌');
    expect(html).toContain('新输出');
    // 五类故障演练入口
    expect(html).toContain('空域');
    expect(html).toContain('变量未绑定');
    expect(html).toContain('输出越界');
    expect(html).toContain('跨库所同变量');
    expect(html).toContain('同一 ID 重复输入');
    // 三个视图页签
    expect(html).toContain('绑定检查器');
    expect(html).toContain('模式与令牌');
    expect(html).toContain('彩色绑定基准');
  });
});
