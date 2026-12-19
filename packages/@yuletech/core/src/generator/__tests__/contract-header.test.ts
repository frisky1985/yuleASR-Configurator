import { describe, it, expect } from 'vitest';

import type { ModuleContract } from '../../contracts/module-contract';
import { generateContractHeader } from '../contract-header';

const contract: ModuleContract = {
  schemaVersion: '0.1',
  module: 'Adc',
  moduleVersion: '1.0.0',
  arRelease: '4.4.0',
  variant: 'pre-compile',
  artifacts: [{ kind: 'header', path: 'config/generated/adc_Cfg.h' }],
  parameters: [
    { key: 'general.dev_error_detect', macro: 'ADC_DEV_ERROR_DETECT', type: 'boolean', default: true },
    { key: 'groups', macro: 'ADC_NUM_GROUPS', type: 'integer', default: 8, min: 1 },
    { key: 'name', macro: 'ADC_NAME', type: 'string', default: 'adc0' },
    { key: 'mode', macro: 'ADC_MODE', type: 'enum', default: 'ADC_MODE_NORMAL', values: ['ADC_MODE_NORMAL'] },
    { key: 'channels', macro: 'ADC_CHANNEL', type: 'array', items: 'integer', default: [0, 1] },
    { key: 'unsupported', type: 'integer', default: 1 },
  ],
};

const values = {
  'general.dev_error_detect': true,
  groups: 8,
  name: 'adc0',
  mode: 'ADC_MODE_NORMAL',
  channels: [0, 1],
  unsupported: 1,
};

describe('generateContractHeader', () => {
  it('按契约生成宏，含布尔/整数/字符串/枚举/数组', () => {
    const { content } = generateContractHeader(contract, values, {
      contractSource: 'Adc.contract.json',
    });
    expect(content).toContain('#define ADC_DEV_ERROR_DETECT');
    expect(content).toContain('(STD_ON)');
    expect(content).toContain('#define ADC_NUM_GROUPS');
    expect(content).toContain('(8U)');
    expect(content).toContain('("adc0")');
    expect(content).toContain('(ADC_MODE_NORMAL)');
    expect(content).toContain('ADC_CHANNEL_COUNT');
    expect(content).toContain('ADC_CHANNEL_1');
  });

  it('无宏的参数不生成宏', () => {
    const { content, macros } = generateContractHeader(contract, values);
    expect(content).not.toContain('ADC_UNSUPPORTED');
    expect(macros).not.toContain('ADC_UNSUPPORTED');
  });

  it('头文件保护宏取自产物 basename', () => {
    const { fileName, content } = generateContractHeader(contract, values);
    expect(fileName).toBe('adc_Cfg.h');
    expect(content).toContain('#ifndef ADC_CFG_H');
    expect(content).toContain('#endif /* ADC_CFG_H */');
  });

  it('确定性：同输入两次生成字节一致且不含时间戳', () => {
    const first = generateContractHeader(contract, values, { contractSource: 'Adc.contract.json' });
    const second = generateContractHeader(contract, values, { contractSource: 'Adc.contract.json' });
    expect(second.content).toBe(first.content);
    expect(first.content).not.toMatch(/\b(19|20)\d\d-\d\d-\d\d\b/);
  });

  it('工程覆盖值优先于契约默认值', () => {
    const { content } = generateContractHeader(contract, { ...values, groups: 2 });
    expect(content).toContain('(2U)');
  });

  it('宏名达到对齐列宽时仍保留分隔空格', () => {
    // 40 字符 = MACRO_COLUMN，历史上会被 padEnd 吞掉分隔空格，生成
    // `#define NAME(224U)` 这种不可编译的函数式宏。
    const macro = 'DOIP_ROUTING_ACTIVATION_CENTRAL_SECURITY';
    expect(macro).toHaveLength(40);
    const longContract: ModuleContract = {
      ...contract,
      parameters: [{ key: 'activation.central_security', macro, type: 'integer', default: 224 }],
    };
    const { content } = generateContractHeader(longContract, { 'activation.central_security': 224 });
    expect(content).toContain(`#define ${macro} (224U)`);
    expect(content).not.toContain(`${macro}(224U);`);
  });
});
