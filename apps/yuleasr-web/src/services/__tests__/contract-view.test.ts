/**
 * 契约元模型 → 编辑器视图模型 映射测试
 *
 * 覆盖 contractContainersToConfig:
 *  1. 容器基础字段（id/name/displayName/description）
 *  2. 参数映射（id 前缀、type 映射、default 作为初始 value、postBuild 透传）
 *  3. multiple 判定（parseMultiplicity 的 max > 1）
 *  4. choice 透传
 *  5. references 映射（name / target / multiple）
 *  6. 子容器递归
 *  7. instances 注入（容器名命中才写入）
 */

import type { ContractContainer } from '@yuletech/core';
import { describe, expect, it } from 'vitest';

import { contractContainersToConfig } from '@/services/contract-view';

function makeContract(): ContractContainer[] {
  return [
    {
      key: 'dem_general',
      name: 'DemGeneral',
      multiplicity: '1',
      description: 'Dem 通用配置',
      parameters: [
        { key: 'dev_error_detect', type: 'boolean', default: true, postBuild: false },
        { key: 'main_function_period', type: 'integer', default: 10, min: 1, max: 1000 },
      ],
      references: [
        { key: 'dem_operation_cycle_ref', target: 'DemOperationCycle', multiplicity: '0..1' },
      ],
      containers: [
        {
          key: 'dem_operation_cycle',
          name: 'DemOperationCycle',
          multiplicity: '0..*',
          choice: true,
          description: '诊断操作循环',
          parameters: [
            {
              key: 'cycle_type',
              type: 'enum',
              default: 'DEM_CYCLE_IGNITION',
              values: ['DEM_CYCLE_IGNITION', 'DEM_CYCLE_OBD'],
            },
          ],
          references: [
            { key: 'dem_event_ref', target: 'DemEvent', multiplicity: '0..*' },
          ],
          containers: [
            {
              key: 'dem_event',
              name: 'DemEvent',
              multiplicity: '0..1',
              parameters: [{ key: 'event_ref', type: 'string', default: '', postBuild: true }],
            },
          ],
        },
      ],
    },
  ];
}

describe('contractContainersToConfig - 容器与参数基础映射', () => {
  it('容器 id/name/displayName/description 来自契约', () => {
    const [general] = contractContainersToConfig(makeContract());

    expect(general.id).toBe('DemGeneral');
    expect(general.name).toBe('DemGeneral');
    expect(general.displayName).toBe('DemGeneral');
    expect(general.description).toBe('Dem 通用配置');
  });

  it('参数 id 为 `${容器名}.${参数key}`，name 为参数 key，default 作为初始 value', () => {
    const [general] = contractContainersToConfig(makeContract());
    const period = general.parameters.find(p => p.name === 'main_function_period');

    expect(period?.id).toBe('DemGeneral.main_function_period');
    expect(period?.value).toBe(10);
    expect(period?.min).toBe(1);
    expect(period?.max).toBe(1000);
  });

  it('契约类型映射到 ParameterType（boolean/integer/enum/string/array）', () => {
    const containers = contractContainersToConfig([
      {
        key: 'type_probe',
        name: 'TypeProbe',
        multiplicity: '1',
        parameters: [
          { key: 'flag', type: 'boolean', default: false },
          { key: 'count', type: 'integer', default: 1 },
          { key: 'text', type: 'string', default: 'x' },
          { key: 'mode', type: 'enum', default: 'A', values: ['A', 'B'] },
          { key: 'items', type: 'array', default: [], items: 'integer' },
        ],
      },
    ]);

    const types = containers[0].parameters.map(p => [p.name, p.type]);
    expect(types).toEqual([
      ['flag', 'boolean'],
      ['count', 'integer'],
      ['text', 'string'],
      ['mode', 'enum'],
      ['items', 'array'],
    ]);
    // enum 的 values 转成现有 options（编辑器下拉需要）
    expect(containers[0].parameters[3].options?.map(o => o.value)).toEqual(['A', 'B']);
  });
});

describe('contractContainersToConfig - postBuild 透传', () => {
  it('postBuild: true 透传，未标记时该字段不出现', () => {
    const [general] = contractContainersToConfig(makeContract());
    const flag = general.parameters.find(p => p.name === 'dev_error_detect');
    const period = general.parameters.find(p => p.name === 'main_function_period');

    expect(flag?.postBuild).toBe(false);
    expect(period?.postBuild).toBeUndefined();
  });

  it('嵌套子容器参数的 postBuild 同样透传', () => {
    const [general] = contractContainersToConfig(makeContract());
    const event = general.subContainers?.[0]?.subContainers?.[0];

    expect(event?.parameters[0].postBuild).toBe(true);
  });
});

describe('contractContainersToConfig - multiple / choice', () => {
  it('multiplicity 的 max > 1 时 multiple 为 true', () => {
    const [general] = contractContainersToConfig(makeContract());
    const cycle = general.subContainers?.[0];
    const event = cycle?.subContainers?.[0];

    expect(general.multiple).toBe(false); // 1
    expect(cycle?.multiple).toBe(true); // 0..*
    expect(event?.multiple).toBe(false); // 0..1
  });

  it('0..n 与 m..n 也按 max 判定 multiple', () => {
    const probe = [{ key: 'flag', type: 'boolean' as const, default: false }];
    const [zeroToFour, twoToSix, exactThree] = contractContainersToConfig([
      { key: 'a', name: 'ZeroToFour', multiplicity: '0..4', parameters: probe },
      { key: 'b', name: 'TwoToSix', multiplicity: '2..6', parameters: probe },
      { key: 'c', name: 'ExactThree', multiplicity: '3', parameters: probe },
    ]);

    expect(zeroToFour.multiple).toBe(true);
    expect(twoToSix.multiple).toBe(true);
    expect(exactThree.multiple).toBe(true); // 3 > 1
  });

  it('choice 仅透传为 true，未声明时不写该字段', () => {
    const [general] = contractContainersToConfig(makeContract());
    const cycle = general.subContainers?.[0];

    expect(cycle?.choice).toBe(true);
    expect(general.choice).toBeUndefined();
  });
});

describe('contractContainersToConfig - references', () => {
  it('引用映射为 { name, target, multiple }', () => {
    const [general] = contractContainersToConfig(makeContract());

    expect(general.references).toEqual([
      { name: 'dem_operation_cycle_ref', target: 'DemOperationCycle', multiple: false },
    ]);
    expect(general.subContainers?.[0].references).toEqual([
      { name: 'dem_event_ref', target: 'DemEvent', multiple: true },
    ]);
  });

  it('无引用的容器 references 为 undefined', () => {
    const [general] = contractContainersToConfig(makeContract());
    expect(general.subContainers?.[0].subContainers?.[0].references).toBeUndefined();
  });
});

describe('contractContainersToConfig - 子容器递归', () => {
  it('subContainers 逐层递归，参数 id 带各自容器名前缀', () => {
    const [general] = contractContainersToConfig(makeContract());
    const cycle = general.subContainers?.[0];
    const event = cycle?.subContainers?.[0];

    expect(cycle?.id).toBe('DemOperationCycle');
    expect(cycle?.description).toBe('诊断操作循环');
    expect(cycle?.parameters[0].id).toBe('DemOperationCycle.cycle_type');
    expect(event?.id).toBe('DemEvent');
    expect(event?.parameters[0].id).toBe('DemEvent.event_ref');
  });

  it('无子容器时 subContainers 为 undefined', () => {
    const [general] = contractContainersToConfig(makeContract());
    expect(general.subContainers?.[0].subContainers?.[0].subContainers).toBeUndefined();
  });
});

describe('contractContainersToConfig - instances 注入', () => {
  it('容器名命中 instances 时写入 ConfigContainer.instances', () => {
    const [general] = contractContainersToConfig(makeContract(), {
      DemOperationCycle: [{ cycle_type: 'DEM_CYCLE_OBD' }, { cycle_type: 'DEM_CYCLE_IGNITION' }],
    });
    const cycle = general.subContainers?.[0];

    expect(cycle?.instances).toEqual([
      { name: 'DemOperationCycle.0', paramValues: { cycle_type: 'DEM_CYCLE_OBD' } },
      { name: 'DemOperationCycle.1', paramValues: { cycle_type: 'DEM_CYCLE_IGNITION' } },
    ]);
  });

  it('未命中的容器不写 instances', () => {
    const [general] = contractContainersToConfig(makeContract(), {
      DemOperationCycle: [{ cycle_type: 'DEM_CYCLE_OBD' }],
    });

    expect(general.instances).toBeUndefined();
    expect(general.subContainers?.[0].subContainers?.[0].instances).toBeUndefined();
  });

  it('不传 instances 时所有容器均无 instances', () => {
    const [general] = contractContainersToConfig(makeContract());
    expect(general.instances).toBeUndefined();
    expect(general.subContainers?.[0].instances).toBeUndefined();
  });
});
