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
    {
      key: 'general.dev_error_detect',
      macro: 'CAN_DEV_ERROR_DETECT',
      type: 'boolean',
      default: true,
    },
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
      ],
    },
  ],
};

const resolvedPort: ResolvedModule = validateProjectAgainstContracts(
  [
    {
      name: 'Port',
      values: {},
      containers: [
        {
          name: 'PortPin',
          instances: [
            { values: { pin_id: 1, pin_direction: 'PORT_PIN_IN' } },
            { values: { pin_id: 2 } },
          ],
        },
      ],
    },
  ],
  [portContract]
).modules[0];

describe('容器实例 ARXML 往返', () => {
  it('每个实例导出为独立 ECUC-CONTAINER-VALUE，定义引用指向容器定义', () => {
    const arxml = projectToArxml([resolvedPort]);
    expect(arxml).toContain('<SHORT-NAME>PortPin_0</SHORT-NAME>');
    expect(arxml).toContain('<SHORT-NAME>PortPin_1</SHORT-NAME>');
    expect(
      arxml.match(/<DEFINITION-REF DEST="ECUC-PARAM-CONF-CONTAINER-DEF">\/AUTOSAR\/EcucDefs\/Port\/PortPin</g)
    ).toHaveLength(2);
  });

  it('ARXML → 工程后容器实例可重新校验通过', () => {
    const modules = arxmlToProject(projectToArxml([resolvedPort]), 'port.arxml');
    expect(modules[0].containers).toEqual([
      {
        name: 'PortPin',
        instances: [
          {
            values: { pin_id: 1, pin_direction: 'PORT_PIN_IN' },
            children: undefined,
          },
          {
            values: { pin_id: 2, pin_direction: 'PORT_PIN_OUT' },
            children: undefined,
          },
        ],
      },
    ]);

    const validation = validateProjectAgainstContracts(modules, [portContract]);
    expect(validation.ok).toBe(true);
    expect(validation.modules[0].containers[0].instances).toHaveLength(2);
  });

  it('子容器导出为 SUB-CONTAINERS 并可还原', () => {
    const canContract: ModuleContract = {
      schemaVersion: '0.1',
      module: 'Can',
      moduleVersion: '1.0.0',
      arRelease: '4.4.0',
      variant: 'pre-compile',
      artifacts: [{ kind: 'header', path: 'config/generated/can_Cfg.h' }],
      parameters: [
        { key: 'controllers', macro: 'CAN_NUM_CONTROLLERS', type: 'integer', default: 1 },
      ],
      containers: [
        {
          key: 'can_controller',
          name: 'CanController',
          multiplicity: '0..*',
          parameters: [{ key: 'controller_id', type: 'integer', default: 0, min: 0 }],
          containers: [
            {
              key: 'baudrate_config',
              name: 'BaudrateConfig',
              multiplicity: '0..*',
              parameters: [{ key: 'baud_rate', type: 'integer', default: 500000, min: 1 }],
            },
          ],
        },
      ],
    };

    const resolvedCan = validateProjectAgainstContracts(
      [
        {
          name: 'Can',
          values: {},
          containers: [
            {
              name: 'CanController',
              instances: [
                {
                  values: { controller_id: 0 },
                  children: [
                    { name: 'BaudrateConfig', instances: [{ values: { baud_rate: 250000 } }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
      [canContract]
    ).modules[0];

    const arxml = projectToArxml([resolvedCan]);
    expect(arxml).toContain('<SUB-CONTAINERS>');
    expect(arxml).toContain('<SHORT-NAME>CanController_0_BaudrateConfig_0</SHORT-NAME>');

    const modules = arxmlToProject(arxml, 'can.arxml');
    const controller = modules[0].containers?.[0].instances[0];
    expect(controller?.children?.[0]).toEqual({
      name: 'BaudrateConfig',
      instances: [{ values: { baud_rate: 250000 }, children: undefined }],
    });

    const validation = validateProjectAgainstContracts(modules, [canContract]);
    expect(validation.ok).toBe(true);
    expect(
      validation.modules[0].containers[0].instances[0].children[0].instances[0].values
    ).toEqual({ baud_rate: 250000 });
  });
});

describe('引用值 ARXML 往返', () => {
  const contract = {
    ...portContract,
    containers: [
      {
        ...portContract.containers![0],
        references: [{ key: 'linked_pin', target: 'PortPin', multiplicity: '0..*' }],
      },
    ],
  };

  it('导出 REFERENCE-VALUES 并可还原为实例路径', () => {
    const resolved = validateProjectAgainstContracts(
      [
        {
          name: 'Port',
          values: {},
          containers: [
            {
              name: 'PortPin',
              instances: [
                { values: { pin_id: 1 } },
                { values: { pin_id: 2, linked_pin: ['PortPin.0'] } },
              ],
            },
          ],
        },
      ],
      [contract]
    ).modules[0];

    const arxml = projectToArxml([resolved]);
    expect(arxml).toContain('<REFERENCE-VALUES>');
    expect(arxml).toContain('<VALUE-REF DEST="ECUC-CONTAINER-VALUE">/PortPin_0</VALUE-REF>');

    const modules = arxmlToProject(arxml, 'port.arxml');
    expect(modules[0].containers?.[0].instances[1].values.linked_pin).toBe('PortPin.0');
    expect(validateProjectAgainstContracts(modules, [contract]).ok).toBe(true);
  });
});
