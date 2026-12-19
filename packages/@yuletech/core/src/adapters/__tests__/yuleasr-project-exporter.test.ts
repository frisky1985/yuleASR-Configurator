import { describe, it, expect } from 'vitest';

import {
  parseModuleContract,
  validateProjectAgainstContracts,
} from '../../contracts/module-contract';
import { EcucCodeGenerator } from '../../generator/ecuc-generator';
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
          { pin_id: 1, pin_direction: 'PORT_PIN_IN', initial_level: 'PORT_PIN_LEVEL_HIGH' },
          { pin_id: 2 },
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
