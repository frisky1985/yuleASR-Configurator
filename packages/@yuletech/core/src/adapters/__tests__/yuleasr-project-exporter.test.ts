import { describe, it, expect } from 'vitest';

import {
  parseModuleContract,
  validateProjectAgainstContracts,
} from '../../contracts/module-contract';
import { EcucCodeGenerator } from '../../generator/ecuc-generator';
import { projectToArxml } from '../yuleasr-arxml-bridge';
import {
  buildGenerationInputs,
  configFromContract,
  parseProjectDocument,
  schemaFromContract,
} from '../yuleasr-project-exporter';

const portContractRaw = {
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
        {
          key: 'initial_level',
          type: 'enum',
          default: 'PORT_PIN_LEVEL_LOW',
          values: ['PORT_PIN_LEVEL_LOW', 'PORT_PIN_LEVEL_HIGH'],
        },
        { key: 'direction_changeable', type: 'boolean', default: false },
      ],
    },
  ],
};

const projectDocument = {
  id: 'demo',
  modules: [
    {
      name: 'Port',
      parameters: [{ name: 'ports', value: 8 }],
      containers: [
        {
          name: 'PortPin',
          instances: [
            { pin_id: 1, pin_direction: 'PORT_PIN_IN', initial_level: 'PORT_PIN_LEVEL_HIGH' },
            { pin_id: 2 },
          ],
        },
      ],
    },
  ],
};

function resolvePort() {
  const parsed = parseModuleContract(portContractRaw, 'Port.contract.json');
  expect(parsed.errors).toEqual([]);
  const modules = parseProjectDocument(projectDocument, 'demo.yuleasr.json');
  const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
  expect(validation.errors).toEqual([]);
  return validation.modules[0];
}

describe('容器实例 → 生成器输入', () => {
  it('工程文件里的 containers 段被解析为容器实例', () => {
    const modules = parseProjectDocument(projectDocument, 'demo.yuleasr.json');
    expect(modules[0].containers).toEqual([
      {
        name: 'PortPin',
        instances: [
          {
            values: {
              pin_id: 1,
              pin_direction: 'PORT_PIN_IN',
              initial_level: 'PORT_PIN_LEVEL_HIGH',
            },
            children: undefined,
          },
          { values: { pin_id: 2 }, children: undefined },
        ],
      },
    ]);
  });

  it('containers 段结构非法时抛错；instances 缺省视为空', () => {
    expect(() =>
      parseProjectDocument({
        modules: [{ name: 'Port', containers: [{ name: 'PortPin', instances: 5 }] }],
      })
    ).toThrow(/instances/);
    expect(
      parseProjectDocument({ modules: [{ name: 'Port', containers: [{ name: 'PortPin' }] }] })[0]
        .containers
    ).toEqual([{ name: 'PortPin', instances: [] }]);
  });

  it('schema 暴露容器声明，config 按容器名给出实例', () => {
    const module = resolvePort();
    const schema = schemaFromContract(module.contract);
    const config = configFromContract(module);

    expect(schema.containers?.[0]).toMatchObject({
      name: 'PortPin',
      multiple: true,
      minInstances: 0,
      parameters: ['pin_id', 'pin_direction', 'initial_level', 'direction_changeable'],
    });
    expect(config.containers?.['PortPin']).toHaveLength(2);
    expect(config.containers?.['PortPin'][1].parameters).toEqual({
      pin_id: 2,
      pin_direction: 'PORT_PIN_OUT',
      initial_level: 'PORT_PIN_LEVEL_LOW',
      direction_changeable: false,
    });
  });

  it('Service 模块契约推导为 Service 层而非默认 ECUAL', () => {
    const parsed = parseModuleContract({ ...portContractRaw, module: 'Com' }, 'Com.contract.json');
    expect(parsed.errors).toEqual([]);
    expect(schemaFromContract(parsed.contract!).layer).toBe('Service');
  });

  it('生成器把容器实例落成 Port_PinConfigType 静态表', async () => {
    const { schemas, configs } = buildGenerationInputs([resolvePort()]);
    const result = await new EcucCodeGenerator().generate(configs.Port, schemas.Port, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    expect(result.success).toBe(true);
    const source = result.files.find(file => /Ecuc_Port\.c$/.test(file.path))?.content ?? '';
    expect(source).toContain('static const Port_PinConfigType Port_PinConfigs[2]');
    expect(source).toContain('.Pin = ((uint16)1U)');
    expect(source).toContain('.Direction = (Port_PinDirectionType)PORT_PIN_IN');
    expect(source).toContain('.InitialLevel = (Port_PinLevelType)PORT_PIN_LEVEL_HIGH');
    expect(source).toContain('.Pin = ((uint16)2U)');
  });
});

const canContractRaw = {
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
  ],
  containers: [
    {
      key: 'can_controller',
      name: 'CanController',
      multiplicity: '0..*',
      parameters: [
        { key: 'controller_id', type: 'integer', default: 0, min: 0, max: 15 },
        { key: 'base_address', type: 'integer', default: 0 },
      ],
      containers: [
        {
          key: 'baudrate_config',
          name: 'BaudrateConfig',
          multiplicity: '1..*',
          parameters: [
            { key: 'baud_rate', type: 'integer', default: 500000, min: 1 },
            { key: 'prescaler', type: 'integer', default: 0, min: 0 },
          ],
        },
        {
          key: 'hardware_object',
          name: 'HardwareObject',
          multiplicity: '0..*',
          parameters: [
            { key: 'hoh', type: 'integer', default: 0, min: 0 },
            {
              key: 'hoh_type',
              type: 'enum',
              default: 'CAN_HOH_TYPE_RECEIVE',
              values: ['CAN_HOH_TYPE_RECEIVE', 'CAN_HOH_TYPE_TRANSMIT'],
            },
            { key: 'filtering', type: 'boolean', default: false },
          ],
        },
      ],
    },
  ],
};

const canProjectDocument = {
  modules: [
    {
      name: 'Can',
      parameters: [{ name: 'CanDevErrorDetect', value: true }],
      containers: [
        {
          name: 'CanController',
          instances: [
            {
              controller_id: 0,
              base_address: 0xff000000,
              children: [
                { name: 'BaudrateConfig', instances: [{ baudRate: 500000, prescaler: 4 }] },
                {
                  name: 'HardwareObject',
                  instances: [{ hoh: 1, hohType: 'CAN_HOH_TYPE_RECEIVE', filtering: true }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

function resolveCan() {
  const parsed = parseModuleContract(canContractRaw, 'Can.contract.json');
  expect(parsed.errors).toEqual([]);
  const modules = parseProjectDocument(canProjectDocument, 'demo.yuleasr.json');
  const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
  expect(validation.errors).toEqual([]);
  return validation.modules[0];
}

describe('嵌套容器实例', () => {
  it('子容器实例递归解析并回填默认值', () => {
    const module = resolveCan();
    const controller = module.containers[0];
    expect(controller.contract.name).toBe('CanController');
    expect(controller.instances).toHaveLength(1);
    expect(controller.instances[0].values).toEqual({ controller_id: 0, base_address: 0xff000000 });

    const baudrate = controller.instances[0].children.find(
      child => child.contract.name === 'BaudrateConfig'
    );
    expect(baudrate?.instances[0].values).toEqual({ baud_rate: 500000, prescaler: 4 });
    expect(baudrate?.instances[0].children).toEqual([]);

    const hoh = controller.instances[0].children.find(
      child => child.contract.name === 'HardwareObject'
    );
    expect(hoh?.instances[0].values).toEqual({
      hoh: 1,
      hoh_type: 'CAN_HOH_TYPE_RECEIVE',
      filtering: true,
    });
  });

  it('缺少必需子容器时报错', () => {
    const parsed = parseModuleContract(canContractRaw, 'Can.contract.json');
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Can',
            containers: [{ name: 'CanController', instances: [{ values: {}, children: [] }] }],
          },
        ],
      },
      'broken.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join('\n')).toContain('CanController.0.BaudrateConfig');
    expect(validation.errors.join('\n')).toContain('E_CONTAINER_MISSING');
  });

  it('config 把子容器映射到 ContainerConfig.children', () => {
    const config = configFromContract(resolveCan());
    const controller = config.containers?.['CanController'][0];
    expect(controller?.parameters).toEqual({ controller_id: 0, base_address: 0xff000000 });
    expect(controller?.children?.['BaudrateConfig'][0].parameters).toEqual({
      baud_rate: 500000,
      prescaler: 4,
    });
    expect(controller?.children?.['HardwareObject'][0].parameters.hoh_type).toBe(
      'CAN_HOH_TYPE_RECEIVE'
    );
  });

  it('生成器把控制器与子配置落成 Can_ControllerConfigType 数组', async () => {
    const { schemas, configs } = buildGenerationInputs([resolveCan()]);
    const result = await new EcucCodeGenerator().generate(configs.Can, schemas.Can, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    expect(result.success).toBe(true);
    const source = result.files.find(file => /Ecuc_Can\.c$/.test(file.path))?.content ?? '';
    expect(source).toContain('static const Can_ControllerConfigType Can_Controllers[1]');
    expect(source).toContain('.BaseAddress = ((uint32)4278190080U)');
    expect(source).toContain('.BaudRate = ((uint32)500000U)');
    expect(source).toContain('.Prescaler = ((uint16)4U)');
    expect(source).toContain('.HohType = (Can_HohTypeType)CAN_HOH_TYPE_RECEIVE');
    expect(source).toContain('.Filtering = STD_ON');
  });

  it('参数宏带 #ifndef 保护，不与驱动 own Cfg.h 重复定义', async () => {
    const { schemas, configs } = buildGenerationInputs([resolveCan()]);
    const result = await new EcucCodeGenerator().generate(configs.Can, schemas.Can, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    const header = result.files.find(file => /Ecuc_Can_Cfg\.h$/.test(file.path))?.content ?? '';
    // 只看「parameter macros」段：每一条参数宏都必须带 #ifndef 保护
    const paramBlock =
      header.split('/*==================[parameter macros]')[1]?.split('/*==================[')[0] ??
      '';
    const defines = (paramBlock.match(/^#define CAN_.*/gm) ?? []).filter(
      line => !line.includes('_COUNT')
    );
    const guards = paramBlock.match(/^#ifndef CAN_/gm) ?? [];
    expect(defines.length).toBeGreaterThan(0);
    expect(guards.length).toBeGreaterThanOrEqual(defines.length);
  });
});

const adcContractRaw = {
  schemaVersion: '0.1',
  module: 'Adc',
  moduleVersion: '1.0.0',
  arRelease: '4.4.0',
  variant: 'pre-compile',
  artifacts: [{ kind: 'header', path: 'config/generated/adc_Cfg.h' }],
  parameters: [
    {
      key: 'general.dev_error_detect',
      macro: 'ADC_DEV_ERROR_DETECT',
      type: 'boolean',
      default: true,
    },
  ],
  containers: [
    {
      key: 'adc_group',
      name: 'AdcGroup',
      multiplicity: '0..*',
      parameters: [
        { key: 'group_id', type: 'integer', default: 0, min: 0, max: 255 },
        { key: 'hw_unit', type: 'integer', default: 0, min: 0, max: 15 },
        { key: 'group_notification', type: 'boolean', default: false },
      ],
      containers: [
        {
          key: 'adc_channel',
          name: 'AdcChannel',
          multiplicity: '0..*',
          parameters: [
            { key: 'channel_id', type: 'integer', default: 0, min: 0, max: 255 },
            { key: 'channel_input', type: 'integer', default: 0, min: 0, max: 255 },
          ],
        },
      ],
    },
  ],
};

function resolveAdc() {
  const parsed = parseModuleContract(adcContractRaw, 'Adc.contract.json');
  expect(parsed.errors).toEqual([]);
  const modules = parseProjectDocument(
    {
      modules: [
        {
          name: 'Adc',
          parameters: [{ name: 'AdcDevErrorDetect', value: true }],
          containers: [
            {
              name: 'AdcGroup',
              instances: [
                {
                  group_id: 1,
                  hw_unit: 0,
                  group_notification: true,
                  children: [
                    {
                      name: 'AdcChannel',
                      instances: [{ channel_id: 3, channel_input: 7 }, { channel_id: 4 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    'demo.yuleasr.json'
  );
  const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
  expect(validation.errors).toEqual([]);
  return validation.modules[0];
}

describe('非桥接模块的通用容器生成', () => {
  it('容器类型定义使用容器级参数类型', () => {
    const { schemas } = buildGenerationInputs([resolveAdc()]);
    const group = schemas.Adc.containers?.[0];
    expect(group?.parameterDefs).toEqual([
      { name: 'group_id', type: 'integer', description: undefined },
      { name: 'hw_unit', type: 'integer', description: undefined },
      { name: 'group_notification', type: 'boolean', description: undefined },
    ]);
  });

  it('生成容器类型、实例数组与嵌套子容器引用', async () => {
    const { schemas, configs } = buildGenerationInputs([resolveAdc()]);
    const result = await new EcucCodeGenerator().generate(configs.Adc, schemas.Adc, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    expect(result.success).toBe(true);
    const header = result.files.find(file => /Ecuc_Adc_Cfg\.h$/.test(file.path))?.content ?? '';
    expect(header).toContain('uint32 group_id;');
    expect(header).toContain('boolean group_notification;');
    expect(header).toContain('uint32 channel_input;');

    const source = result.files.find(file => /Ecuc_Adc_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(source).toContain('AdcGroup_Instance_0');
    expect(source).toContain('.group_id = ((uint16)1U)');
    expect(source).toContain('.group_notification = STD_ON');
    expect(source).toContain('AdcGroup_0_AdcChannel_Instances[2]');
    expect(source).toContain('.AdcChannels = AdcGroup_0_AdcChannel_Instances');
    expect(source).toContain('.NumAdcChannels = 2U');
  });
});

describe('引用参数与 CHOICE 容器', () => {
  const adcWithReference = {
    ...adcContractRaw,
    containers: [
      {
        ...adcContractRaw.containers[0],
        references: [{ key: 'adc_group_definition', target: 'AdcChannel', multiplicity: '1..*' }],
      },
    ],
  };

  function resolveWith(values: Record<string, unknown>) {
    const parsed = parseModuleContract(adcWithReference, 'Adc.contract.json');
    expect(parsed.errors).toEqual([]);
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Adc',
            containers: [
              {
                name: 'AdcGroup',
                instances: [
                  {
                    group_id: 0,
                    children: [
                      {
                        name: 'AdcChannel',
                        instances: [{ channel_id: 0 }, { channel_id: 1 }],
                      },
                    ],
                    ...values,
                  },
                ],
              },
            ],
          },
        ],
      },
      'ref.yuleasr.json'
    );
    return validateProjectAgainstContracts(modules, [parsed.contract!]);
  }

  it('引用值按实例路径校验并生成指针数组', async () => {
    const validation = resolveWith({
      adc_group_definition: ['AdcGroup.0.AdcChannel.0', 'AdcGroup.0.AdcChannel.1'],
    });
    expect(validation.errors).toEqual([]);

    const { schemas, configs } = buildGenerationInputs(validation.modules);
    expect(schemas.Adc.containers?.[0].references).toEqual([
      { name: 'adc_group_definition', target: 'AdcChannel', multiple: true },
    ]);

    const result = await new EcucCodeGenerator().generate(configs.Adc, schemas.Adc, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });
    const header = result.files.find(file => /Ecuc_Adc_Cfg\.h$/.test(file.path))?.content ?? '';
    // 多值引用是指针数组：成员类型必须是指针的指针，才能与 *_Refs 数组名对上
    expect(header).toContain('const Adc_AdcGroup_AdcChannelType* const* adc_group_definition;');
    expect(header).toContain('uint16 NumAdcGroupDefinition;');

    const lcfg = result.files.find(file => /Ecuc_Adc_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(lcfg).toContain('AdcGroup_0_adc_group_definition_Refs[2]');
    expect(lcfg).toContain('&AdcGroup_0_AdcChannel_Instances[0]');
    expect(lcfg).toContain('.NumAdcGroupDefinition = 2U');
  });

  it('引用不存在的实例路径时报错', () => {
    const validation = resolveWith({ adc_group_definition: ['AdcGroup.0.AdcChannel.9'] });
    expect(validation.ok).toBe(false);
    expect(validation.errors.join('\n')).toContain('E_REFERENCE_UNKNOWN');
  });

  it('引用到错误的目标容器时报错', () => {
    const parsed = parseModuleContract(
      {
        ...adcContractRaw,
        containers: [
          {
            ...adcContractRaw.containers[0],
            references: [
              { key: 'adc_group_definition', target: 'AdcHWUnit', multiplicity: '0..*' },
            ],
          },
          {
            key: 'adc_hw_unit',
            name: 'AdcHWUnit',
            multiplicity: '0..*',
            parameters: [{ key: 'hw_unit_id', type: 'integer', default: 0 }],
          },
        ],
      },
      'Adc.contract.json'
    );
    expect(parsed.errors).toEqual([]);

    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Adc',
            containers: [
              {
                name: 'AdcGroup',
                instances: [
                  {
                    adc_group_definition: ['AdcGroup.0.AdcChannel.0'],
                    children: [{ name: 'AdcChannel', instances: [{ channel_id: 0 }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
      'ref.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join('\n')).toContain('E_REFERENCE_TARGET');
  });

  it('CHOICE 容器同时设置多个参数时报错', () => {
    const parsed = parseModuleContract(
      {
        ...adcContractRaw,
        containers: [
          {
            ...adcContractRaw.containers[0],
            choice: true,
          },
        ],
      },
      'Adc.contract.json'
    );
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Adc',
            containers: [{ name: 'AdcGroup', instances: [{ group_id: 0, hw_unit: 1 }] }],
          },
        ],
      },
      'choice.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join('\n')).toContain('E_CHOICE_MULTIPLE');
  });

  it('配置对象落在 Lcfg，Ecuc_<Module>.c 只保留模块骨架', async () => {
    const { schemas, configs } = buildGenerationInputs([resolveAdc()]);
    const result = await new EcucCodeGenerator().generate(configs.Adc, schemas.Adc, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });
    const source = result.files.find(file => /Ecuc_Adc\.c$/.test(file.path))?.content ?? '';
    const lcfg = result.files.find(file => /Ecuc_Adc_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(source).toContain('link-time variant');
    expect(source).not.toContain('Adc_AdcGroup_Instances');
    expect(lcfg).toContain('const Adc_ConfigSetType Adc_ConfigSet');
    expect(lcfg).toContain('AdcGroup_Instances[1]');
  });
});

describe('深层容器与 post-build 变体', () => {
  const spiDeepContract = {
    schemaVersion: '0.1',
    module: 'Spi',
    moduleVersion: '1.0.0',
    arRelease: '4.4.0',
    variant: 'link-time',
    artifacts: [{ kind: 'header', path: 'config/generated/spi_Cfg.h' }],
    parameters: [
      {
        key: 'general.dev_error_detect',
        macro: 'SPI_DEV_ERROR_DETECT',
        type: 'boolean',
        default: true,
      },
    ],
    containers: [
      {
        key: 'spi_sequence',
        name: 'SpiSequence',
        multiplicity: '0..*',
        parameters: [{ key: 'sequence_id', type: 'integer', default: 0, min: 0 }],
        containers: [
          {
            key: 'spi_job',
            name: 'SpiJob',
            multiplicity: '0..*',
            parameters: [{ key: 'job_id', type: 'integer', default: 0, min: 0 }],
            containers: [
              {
                key: 'spi_channel_assignment',
                name: 'SpiChannelAssignment',
                multiplicity: '0..*',
                parameters: [{ key: 'assignment_id', type: 'integer', default: 0, min: 0 }],
                references: [{ key: 'channel', target: 'SpiChannel', multiplicity: '1..1' }],
              },
            ],
          },
        ],
      },
      {
        key: 'spi_channel',
        name: 'SpiChannel',
        multiplicity: '0..*',
        parameters: [
          { key: 'channel_id', type: 'integer', default: 0, min: 0 },
          { key: 'baud_rate', type: 'integer', default: 1000000, min: 1 },
        ],
      },
    ],
  };

  it('三层容器与跨层引用都能生成，被引用容器先定义', async () => {
    const parsed = parseModuleContract(spiDeepContract, 'Spi.contract.json');
    expect(parsed.errors).toEqual([]);
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Spi',
            containers: [
              {
                name: 'SpiSequence',
                instances: [
                  {
                    sequence_id: 0,
                    children: [
                      {
                        name: 'SpiJob',
                        instances: [
                          {
                            job_id: 0,
                            children: [
                              {
                                name: 'SpiChannelAssignment',
                                instances: [{ assignment_id: 0, channel: 'SpiChannel.0' }],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              { name: 'SpiChannel', instances: [{ channel_id: 3, baud_rate: 2000000 }] },
            ],
          },
        ],
      },
      'deep.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.errors).toEqual([]);

    const { schemas, configs } = buildGenerationInputs(validation.modules);
    const result = await new EcucCodeGenerator().generate(configs.Spi, schemas.Spi, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    const header = result.files.find(file => /Ecuc_Spi_Cfg\.h$/.test(file.path))?.content ?? '';
    expect(header).toContain('Spi_SpiSequence_SpiJob_SpiChannelAssignmentType');
    expect(header).toContain('const Spi_SpiChannelType* channel;');

    const lcfg = result.files.find(file => /Ecuc_Spi_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(lcfg).toContain('SpiSequence_0_SpiJob_0_SpiChannelAssignment_Instances[1]');
    expect(lcfg).toContain('.channel = &SpiChannel_Instance_0');
    expect(lcfg.indexOf('SpiChannel_Instance_0 = {')).toBeLessThan(
      lcfg.indexOf('SpiSequence_0_SpiJob_0_SpiChannelAssignment_Instances')
    );
  });

  it('post-build 变体把完整配置集落进 PBcfg 并给出配置集数组', async () => {
    const parsed = parseModuleContract(
      { ...adcContractRaw, variant: 'post-build' },
      'Adc.contract.json'
    );
    expect(parsed.errors).toEqual([]);
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Adc',
            containers: [{ name: 'AdcGroup', instances: [{ group_id: 1, hw_unit: 0 }] }],
          },
        ],
      },
      'pb.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.errors).toEqual([]);

    const { schemas, configs } = buildGenerationInputs(validation.modules);
    const result = await new EcucCodeGenerator().generate(configs.Adc, schemas.Adc, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    const lcfg = result.files.find(file => /Ecuc_Adc_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(lcfg).toContain('Post-Build variant');
    expect(lcfg).not.toContain('Adc_ConfigSetType Adc_ConfigSet =');

    const pbcfg = result.files.find(file => /Ecuc_Adc_PBcfg\.c$/.test(file.path))?.content ?? '';
    expect(pbcfg).toContain('const Adc_ConfigSetType Adc_ConfigSet =');
    expect(pbcfg).toContain('const Adc_ConfigSetType Adc_PBcfgConfigSet[1]');
    expect(pbcfg).toContain('AdcGroup_Instances[1]');
  });

  it('显式 postBuild 标记只把可修改参数落入 PostBuildConfig', async () => {
    const parsed = parseModuleContract(
      {
        ...adcContractRaw,
        parameters: [
          { ...adcContractRaw.parameters[0], postBuild: false },
          {
            key: 'general.sample_rate',
            macro: 'ADC_SAMPLE_RATE',
            type: 'integer',
            default: 1000,
            postBuild: true,
          },
          { key: 'general.resolution', macro: 'ADC_RESOLUTION', type: 'integer', default: 12 },
        ],
      },
      'Adc.contract.json'
    );
    expect(parsed.errors).toEqual([]);
    const modules = parseProjectDocument({ modules: [{ name: 'Adc' }] }, 'pb-params.yuleasr.json');
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.errors).toEqual([]);

    const { schemas, configs } = buildGenerationInputs(validation.modules);
    expect(schemas.Adc.parameters.map(parameter => parameter.postBuild)).toEqual([
      false,
      true,
      undefined,
    ]);
    const result = await new EcucCodeGenerator().generate(configs.Adc, schemas.Adc, {
      outputDir: '.',
      generateComments: true,
      deterministic: true,
      compiler: 'gcc',
    });

    const pbcfg = result.files.find(file => /Ecuc_Adc_PBcfg\.c$/.test(file.path))?.content ?? '';
    expect(pbcfg).toContain('Adc_ConfigSetType Adc_PostBuildConfig = {');
    expect(pbcfg).toContain('.sample_rate = ((uint16)1000U)');
    expect(pbcfg).not.toContain('.dev_error_detect =');
    expect(pbcfg).not.toContain('.resolution =');

    const lcfg = result.files.find(file => /Ecuc_Adc_Lcfg\.c$/.test(file.path))?.content ?? '';
    expect(lcfg).toContain('.dev_error_detect =');
    expect(lcfg).toContain('.resolution =');
    expect(lcfg).not.toContain('.sample_rate =');
  });

  it('CHOICE 容器在 ARXML 中用 ECUC-CHOICE-CONTAINER-DEF', () => {
    const parsed = parseModuleContract(
      {
        ...adcContractRaw,
        containers: [{ ...adcContractRaw.containers[0], choice: true }],
      },
      'Adc.contract.json'
    );
    const modules = parseProjectDocument(
      {
        modules: [
          {
            name: 'Adc',
            containers: [{ name: 'AdcGroup', instances: [{ group_id: 1 }] }],
          },
        ],
      },
      'choice.yuleasr.json'
    );
    const validation = validateProjectAgainstContracts(modules, [parsed.contract!]);
    expect(validation.errors).toEqual([]);

    const arxml = projectToArxml(validation.modules);
    expect(arxml).toContain('DEST="ECUC-CHOICE-CONTAINER-DEF"');
  });
});
