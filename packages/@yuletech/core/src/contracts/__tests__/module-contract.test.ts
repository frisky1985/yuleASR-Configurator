import { describe, it, expect } from 'vitest';

import {
  parseModuleContract,
  parseMultiplicity,
  validateProjectAgainstContracts,
  type ModuleContract,
} from '../module-contract';

const contract: ModuleContract = {
  schemaVersion: '0.1',
  module: 'Can',
  moduleVersion: '1.0.0',
  arRelease: '4.4.0',
  variant: 'pre-compile',
  artifacts: [{ kind: 'header', path: 'config/generated/can_Cfg.h' }],
  parameters: [
    {
      key: 'general.dev_error_detect',
      macro: 'CAN_DEV_ERROR_DETECT',
      type: 'boolean',
      default: true,
    },
    {
      key: 'controllers',
      macro: 'CAN_NUM_CONTROLLERS',
      type: 'integer',
      default: 2,
      min: 1,
      max: 4,
    },
    { key: 'baudrate', type: 'integer', default: 500000 },
  ],
};

describe('parseModuleContract', () => {
  it('接受合法契约', () => {
    const result = parseModuleContract(contract, 'Can.contract.json');
    expect(result.errors).toEqual([]);
    expect(result.contract?.module).toBe('Can');
  });

  it('缺少 parameters 时 fail-closed', () => {
    const { parameters: _parameters, ...broken } = contract;
    const result = parseModuleContract(broken, 'Can.contract.json');
    expect(result.contract).toBeNull();
    expect(result.errors.join('\n')).toContain('parameters');
  });

  it('enum 缺少 values 时报错', () => {
    const broken = {
      ...contract,
      parameters: [{ key: 'mode', type: 'enum', default: 'A' }],
    };
    const result = parseModuleContract(broken, 'Can.contract.json');
    expect(result.contract).toBeNull();
    expect(result.errors.join('\n')).toContain('values');
  });

  it('postBuild 非布尔值时 fail-closed', () => {
    const broken = {
      ...contract,
      parameters: [{ key: 'baudrate', type: 'integer', default: 500000, postBuild: 'yes' }],
    };
    const result = parseModuleContract(broken, 'Can.contract.json');
    expect(result.contract).toBeNull();
    expect(result.errors.join('\n')).toContain('parameters[0].postBuild 必须是布尔值');
  });
});

describe('validateProjectAgainstContracts', () => {
  it('工程未覆盖的参数回落契约默认值', () => {
    const result = validateProjectAgainstContracts(
      [{ name: 'Can', values: { controllers: 4 } }],
      [contract]
    );
    expect(result.ok).toBe(true);
    expect(result.modules[0].values).toEqual({
      'general.dev_error_detect': true,
      controllers: 4,
      baudrate: 500000,
    });
  });

  it('驼峰参数名按宏名别名映射到契约', () => {
    const result = validateProjectAgainstContracts(
      [{ name: 'Can', values: { CanDevErrorDetect: false, CanNumControllers: 3 } }],
      [contract]
    );
    expect(result.ok).toBe(true);
    expect(result.modules[0].values['general.dev_error_detect']).toBe(false);
    expect(result.modules[0].values.controllers).toBe(3);
    expect(result.modules[0].unresolved).toEqual([]);
  });

  it('未知参数只记 warning', () => {
    const result = validateProjectAgainstContracts(
      [{ name: 'Can', values: { fifo_enable: true } }],
      [contract]
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.join('\n')).toContain('fifo_enable');
    expect(result.modules[0].unresolved).toEqual(['fifo_enable']);
  });

  it('类型或范围非法时报错', () => {
    const result = validateProjectAgainstContracts(
      [{ name: 'Can', values: { controllers: 9, 'general.dev_error_detect': 'yes' } }],
      [contract]
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('E_RANGE');
    expect(result.errors.join('\n')).toContain('E_TYPE');
  });

  it('模块没有契约时报错', () => {
    const result = validateProjectAgainstContracts([{ name: 'Dio', values: {} }], [contract]);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('E_CONTRACT_MISSING');
  });

  it('被禁用的模块跳过并告警', () => {
    const result = validateProjectAgainstContracts(
      [{ name: 'Can', enabled: false, values: {} }],
      [contract]
    );
    expect(result.ok).toBe(true);
    expect(result.modules).toEqual([]);
    expect(result.warnings.join('\n')).toContain('W_MODULE_DISABLED');
  });
});

const portContract: ModuleContract = {
  schemaVersion: '0.1',
  module: 'Port',
  moduleVersion: '1.0.0',
  arRelease: '4.4.0',
  variant: 'pre-compile',
  artifacts: [{ kind: 'header', path: 'config/generated/port_Cfg.h' }],
  parameters: [{ key: 'ports', macro: 'PORT_NUM_PORTS', type: 'integer', default: 8, min: 1 }],
  containers: [
    {
      key: 'port_pin',
      name: 'PortPin',
      multiplicity: '0..*',
      parameters: [
        { key: 'pin_id', type: 'integer', default: 0, min: 0, max: 255 },
        {
          key: 'pin_direction',
          type: 'enum',
          default: 'PORT_PIN_OUT',
          values: ['PORT_PIN_IN', 'PORT_PIN_OUT'],
        },
        { key: 'direction_changeable', type: 'boolean', default: false },
      ],
    },
  ],
};

describe('契约容器', () => {
  it('接受带容器的契约', () => {
    const result = parseModuleContract(portContract, 'Port.contract.json');
    expect(result.errors).toEqual([]);
    expect(result.contract?.containers?.[0].name).toBe('PortPin');
  });

  it('非法 multiplicity 时 fail-closed', () => {
    const broken = {
      ...portContract,
      containers: [{ ...portContract.containers![0], multiplicity: '0..' }],
    };
    const result = parseModuleContract(broken, 'Port.contract.json');
    expect(result.contract).toBeNull();
    expect(result.errors.join('\n')).toContain('multiplicity');
  });

  it('同级容器 name 重复时报错', () => {
    const broken = {
      ...portContract,
      containers: [
        portContract.containers![0],
        { ...portContract.containers![0], key: 'port_pin2' },
      ],
    };
    const result = parseModuleContract(broken, 'Port.contract.json');
    expect(result.contract).toBeNull();
    expect(result.errors.join('\n')).toContain('name 重复');
  });

  it('parseMultiplicity 解析区间与固定值', () => {
    expect(parseMultiplicity('0..*')).toEqual({ min: 0, max: Number.POSITIVE_INFINITY });
    expect(parseMultiplicity('1..4')).toEqual({ min: 1, max: 4 });
    expect(parseMultiplicity('3')).toEqual({ min: 3, max: 3 });
  });

  it('容器实例回填默认值并按词元匹配参数', () => {
    const result = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [
            { name: 'PortPin', instances: [{ values: { pinId: 3, pinDirection: 'PORT_PIN_IN' } }] },
          ],
        },
      ],
      [portContract]
    );
    expect(result.ok).toBe(true);
    expect(result.modules[0].containers[0].instances).toEqual([
      {
        path: 'PortPin.0',
        values: { pin_id: 3, pin_direction: 'PORT_PIN_IN', direction_changeable: false },
        children: [],
      },
    ]);
  });

  it('容器实例参数非法时报错', () => {
    const result = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [
            {
              name: 'PortPin',
              instances: [{ values: { pin_id: 999, pin_direction: 'PORT_PIN_SIDEWAYS' } }],
            },
          ],
        },
      ],
      [portContract]
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('E_RANGE');
    expect(result.errors.join('\n')).toContain('E_ENUM');
  });

  it('实例数不满足 multiplicity 时报错', () => {
    const bounded: ModuleContract = {
      ...portContract,
      containers: [{ ...portContract.containers![0], multiplicity: '2..4' }],
    };
    const result = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [{ name: 'PortPin', instances: [{ values: {} }] }],
        },
      ],
      [bounded]
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('E_CONTAINER_MULTIPLICITY');
  });

  it('契约要求最小实例数但工程未提供时报错', () => {
    const bounded: ModuleContract = {
      ...portContract,
      containers: [{ ...portContract.containers![0], multiplicity: '1..*' }],
    };
    const result = validateProjectAgainstContracts([{ name: 'Port', values: {} }], [bounded]);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('E_CONTAINER_MISSING');
  });

  it('工程对象数组按契约容器校验，而不是当作未映射参数', () => {
    const osLike: ModuleContract = {
      ...contract,
      module: 'Os',
      parameters: [{ key: 'general.dev_error_detect', type: 'boolean', default: true }],
      containers: [
        {
          key: 'tasks',
          name: 'OsTask',
          multiplicity: '0..*',
          parameters: [
            { key: 'name', type: 'string', default: 'Init' },
            { key: 'id', type: 'integer', default: 0, min: 0 },
          ],
        },
      ],
    };
    const ok = validateProjectAgainstContracts(
      [
        {
          name: 'Os',
          values: { 'general.dev_error_detect': true, tasks: [{ name: 'Init', id: 0 }] },
        },
      ],
      [osLike]
    );
    expect(ok.ok).toBe(true);
    expect(ok.warnings.join('\n')).not.toContain('W_PARAM_UNKNOWN');
    expect(ok.modules[0].containers[0].instances).toHaveLength(1);

    const bad = validateProjectAgainstContracts(
      [{ name: 'Os', values: { tasks: [{ name: 'Init', id: -1 }] } }],
      [osLike]
    );
    expect(bad.ok).toBe(false);
    expect(bad.errors.join('\n')).toContain('E_RANGE');
  });

  it('容器声明 unique 时，重复实例值报 E_UNIQUE_VIOLATED', () => {
    const osLike: ModuleContract = {
      ...contract,
      module: 'Os',
      parameters: [{ key: 'general.dev_error_detect', type: 'boolean', default: true }],
      containers: [
        {
          key: 'tasks',
          name: 'OsTask',
          multiplicity: '0..*',
          unique: ['id'],
          parameters: [
            { key: 'name', type: 'string', default: 'Init' },
            { key: 'id', type: 'integer', default: 0, min: 0 },
          ],
        },
      ],
    };
    const duplicated = validateProjectAgainstContracts(
      [
        {
          name: 'Os',
          values: { tasks: [{ name: 'A', id: 1 }, { name: 'B', id: 1 }] },
        },
      ],
      [osLike]
    );
    expect(duplicated.ok).toBe(false);
    expect(duplicated.errors.join('\n')).toContain('E_UNIQUE_VIOLATED');

    const distinct = validateProjectAgainstContracts(
      [{ name: 'Os', values: { tasks: [{ name: 'A', id: 1 }, { name: 'B', id: 2 }] } }],
      [osLike]
    );
    expect(distinct.ok).toBe(true);
  });

  it('未声明容器时报错，未知实例字段只告警', () => {
    const unknownContainer = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [{ name: 'PortPinGroup', instances: [{ values: {} }] }],
        },
      ],
      [portContract]
    );
    expect(unknownContainer.ok).toBe(false);
    expect(unknownContainer.errors.join('\n')).toContain('E_CONTAINER_UNKNOWN');

    const unknownField = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [
            { name: 'port_pin', instances: [{ values: { pin_id: 1, pull_strength: 2 } }] },
          ],
        },
      ],
      [portContract]
    );
    expect(unknownField.ok).toBe(true);
    expect(unknownField.warnings.join('\n')).toContain('W_CONTAINER_PARAM_UNKNOWN');
  });
});
