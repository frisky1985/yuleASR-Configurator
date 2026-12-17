import { describe, it, expect } from 'vitest';

import type { ModuleContract, ResolvedModule } from '../../contracts/module-contract';
import { validateProjectAgainstContracts } from '../../contracts/module-contract';
import { arxmlToProject, projectToArxml } from '../yuleasr-arxml-bridge';

const contract: ModuleContract = {
  schemaVersion: '0.1',
  module: 'Can',
  moduleVersion: '1.0.0',
  arRelease: '4.4.0',
  variant: 'pre-compile',
  artifacts: [{ kind: 'header', path: 'config/generated/can_Cfg.h' }],
  parameters: [
    { key: 'general.dev_error_detect', macro: 'CAN_DEV_ERROR_DETECT', type: 'boolean', default: true },
    { key: 'controllers', macro: 'CAN_NUM_CONTROLLERS', type: 'integer', default: 2, min: 1 },
    { key: 'supported_baudrates', type: 'array', items: 'integer', default: [125000, 500000] },
  ],
};

const resolved: ResolvedModule = validateProjectAgainstContracts(
  [{ name: 'Can', values: { controllers: 4 } }],
  [contract]
).modules[0];

describe('yuleASR project ↔ ARXML', () => {
  it('导出标量参数，跳过数组参数', () => {
    const arxml = projectToArxml([resolved]);
    expect(arxml).toContain('/general_dev_error_detect');
    expect(arxml).toContain('/controllers');
    expect(arxml).not.toContain('supported_baudrates');
  });

  it('ARXML → 工程后可被契约重新校验通过', () => {
    const arxml = projectToArxml([resolved]);
    const modules = arxmlToProject(arxml, 'can.arxml');
    expect(modules).toHaveLength(1);
    expect(modules[0].name).toBe('Can');

    const validation = validateProjectAgainstContracts(modules, [contract]);
    expect(validation.ok).toBe(true);
    expect(validation.modules[0].values['general.dev_error_detect']).toBe(true);
    expect(validation.modules[0].values.controllers).toBe(4);
  });

  it('导出结果确定性', () => {
    expect(projectToArxml([resolved])).toBe(projectToArxml([resolved]));
  });
});
