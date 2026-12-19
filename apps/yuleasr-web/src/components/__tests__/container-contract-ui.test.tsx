// @vitest-environment jsdom
/**
 * 容器编辑器消费契约元模型标记的组件测试
 *
 * 覆盖 ContainerParameterList：
 *  1. 参数 postBuild → 「Post-Build 可改」徽标
 *  2. 容器 choice → 「CHOICE」徽标 + 多参数非默认值告警
 *  3. references → 「名字 → 目标类型」行；传 referenceCandidates 时渲染 select，否则只读
 *  4. 未携带契约标记时行为与改造前一致（无徽标/无 select）
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ContainerParameterList } from '@/components/ContainerParameterList';
import type { ConfigContainer, ConfigParameter } from '@/types';

// vitest 未开 globals，RTL 自动清理不注册；显式清理避免跨用例 DOM 累积
afterEach(cleanup);

function makeParam(overrides: Partial<ConfigParameter>): ConfigParameter {
  return {
    id: 'p',
    name: 'param',
    type: 'string',
    value: '',
    ...overrides,
  };
}

function makeContainer(overrides: Partial<ConfigContainer>): ConfigContainer {
  return {
    id: 'c',
    name: 'DemoContainer',
    parameters: [],
    ...overrides,
  };
}

function renderContainer(
  container: ConfigContainer,
  props: { referenceCandidates?: string[] } = {}
) {
  return render(
    <ContainerParameterList container={container} onParamChange={() => {}} {...props} />
  );
}

// ─── 1. postBuild 徽标 ────────────────────────────────────────────────

describe('ContainerParameterList - postBuild 标记', () => {
  it('postBuild === true 的参数显示「Post-Build 可改」徽标', () => {
    const { container } = renderContainer(
      makeContainer({
        parameters: [
          makeParam({ id: 'p1', name: 'eventRef', value: 'DemEvent.0', postBuild: true }),
        ],
      })
    );

    const badge = screen.getByText('Post-Build 可改');
    expect(badge).toBeTruthy();
    expect(badge.getAttribute('title')).toContain('PostBuild');
    // 参数本身仍然渲染
    expect(container.textContent).toContain('eventRef');
  });

  it('未标记 postBuild 的参数不显示徽标', () => {
    renderContainer(
      makeContainer({
        parameters: [makeParam({ id: 'p1', name: 'cycleType', value: 'IGNITION' })],
      })
    );

    expect(screen.queryByText('Post-Build 可改')).toBeNull();
  });

  it('子容器内的 postBuild 参数同样显示徽标', () => {
    renderContainer(
      makeContainer({
        subContainers: [
          makeContainer({
            id: 'sub',
            name: 'DemEvent',
            parameters: [makeParam({ id: 'p2', name: 'eventRef', postBuild: true })],
          }),
        ],
      })
    );

    expect(screen.getAllByText('Post-Build 可改')).toHaveLength(1);
  });
});

// ─── 2. CHOICE 徽标与告警 ──────────────────────────────────────────────

describe('ContainerParameterList - CHOICE 标记', () => {
  it('choice === true 显示「CHOICE」徽标并说明互斥语义', () => {
    renderContainer(
      makeContainer({
        choice: true,
        parameters: [makeParam({ id: 'p1', name: 'operationCycleRef', value: '' })],
      })
    );

    const badge = screen.getByText('CHOICE');
    expect(badge.getAttribute('title')).toContain('一个参数');
  });

  it('choice 容器有 2 个参数被设为非默认值 → 出现告警文案', () => {
    const { container } = renderContainer(
      makeContainer({
        choice: true,
        parameters: [
          makeParam({ id: 'p1', name: 'operationCycleRef', value: 'DemOperationCycle.0', defaultValue: '' }),
          makeParam({ id: 'p2', name: 'eventRef', value: 'DemEvent.1', defaultValue: '' }),
        ],
      })
    );

    expect(container.textContent).toContain('同一时刻只应配置一个参数');
  });

  it('只有 1 个参数非默认值 → 不出现告警', () => {
    const { container } = renderContainer(
      makeContainer({
        choice: true,
        parameters: [
          makeParam({ id: 'p1', name: 'operationCycleRef', value: 'DemOperationCycle.0', defaultValue: '' }),
          makeParam({ id: 'p2', name: 'eventRef', value: '', defaultValue: '' }),
        ],
      })
    );

    expect(container.textContent).not.toContain('同一时刻只应配置一个参数');
  });

  it('非 choice 容器不显示 CHOICE 徽标', () => {
    renderContainer(
      makeContainer({ parameters: [makeParam({ id: 'p1', name: 'period', value: 10 })] })
    );

    expect(screen.queryByText('CHOICE')).toBeNull();
  });
});

// ─── 3. references 引用行 ──────────────────────────────────────────────

describe('ContainerParameterList - references 引用', () => {
  const references = [
    { name: 'demOperationCycleRef', target: 'DemOperationCycle', multiple: false, value: 'DemOperationCycle.0' },
  ];

  it('每个引用渲染「名字 → 目标类型」', () => {
    const { container } = renderContainer(
      makeContainer({
        references,
        parameters: [makeParam({ id: 'p1', name: 'period', value: 10 })],
      })
    );

    expect(container.textContent).toContain('demOperationCycleRef');
    expect(container.textContent).toContain('DemOperationCycle');
    expect(container.textContent).toContain('→');
  });

  it('传入 referenceCandidates 时渲染 select，选项为候选实例路径且选中当前值', () => {
    const { container } = renderContainer(
      makeContainer({ references, parameters: [makeParam({ id: 'p1', name: 'period', value: 10 })] }),
      { referenceCandidates: ['DemOperationCycle.0', 'DemOperationCycle.1'] }
    );

    const select = container.querySelector('select');
    expect(select).toBeTruthy();
    const optionValues = [...(select as HTMLSelectElement).options].map(o => o.value);
    expect(optionValues).toEqual(['', 'DemOperationCycle.0', 'DemOperationCycle.1']);
    expect((select as HTMLSelectElement).value).toBe('DemOperationCycle.0');
  });

  it('未传 referenceCandidates 时只读展示 value（不渲染 select）', () => {
    const { container } = renderContainer(
      makeContainer({ references, parameters: [makeParam({ id: 'p1', name: 'period', value: 10 })] })
    );

    expect(container.querySelector('select')).toBeNull();
    expect(container.textContent).toContain('DemOperationCycle.0');
  });
});

// ─── 4. 向后兼容 ───────────────────────────────────────────────────────

describe('ContainerParameterList - 无契约标记时的兼容行为', () => {
  it('无 choice/references/postBuild → 不出现任何契约徽标，参数照常渲染', () => {
    const { container } = renderContainer(
      makeContainer({
        parameters: [
          makeParam({ id: 'p1', name: 'baudrate', type: 'integer', value: 500 }),
          makeParam({ id: 'p2', name: 'mode', value: 'NORMAL' }),
        ],
      })
    );

    expect(container.textContent).toContain('baudrate');
    expect(container.textContent).toContain('mode');
    expect(screen.queryByText('CHOICE')).toBeNull();
    expect(screen.queryByText('Post-Build 可改')).toBeNull();
    expect(container.querySelector('select')).toBeNull();
  });
});
