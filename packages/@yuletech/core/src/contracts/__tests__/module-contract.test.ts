import { describe, it, expect } from 'vitest';

import {
  parseModuleContract,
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
    { key: 'controllers', macro: 'CAN_NUM_CONTROLLERS', type: 'integer', default: 2, min: 1, max: 4 },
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
