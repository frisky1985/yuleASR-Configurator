/**
 * @yuletech/core - yuleASR Project Exporter
 *
 * 把 yuleASR 工程（config/bsw_config.json 的 modules 对象，或 *.yuleasr.json 的
 * modules 数组）解析为与文件格式无关的 ProjectModuleValues，再由契约推导出
 * 生成器所需的 ModuleSchema / ModuleConfig。
 *
 * 单向数据流：契约（可配置空间 + 默认值） ⊕ 工程（覆盖值） → 生成器输入。
 */

import {
  parseMultiplicity,
  type ContractContainer,
  type ContractParameter,
  type ModuleContract,
  type ProjectContainerValues,
  type ProjectModuleValues,
  type ResolvedContainer,
  type ResolvedModule,
} from '../contracts/module-contract';
import type {
  ContainerConfig,
  ContainerSchema,
  ModuleConfig,
  ModuleLayer,
  ModuleSchema,
  ModuleParameter,
  ParameterType,
} from '../types';

/** MCAL 层模块名；用于给没有 layer 字段的契约补默认层级 */
const MCAL_MODULES = new Set([
  'Adc',
  'Can',
  'Crc',
  'Dio',
  'Eth',
  'Fee',
  'Fls',
  'Fr',
  'Gpt',
  'Icu',
  'Lin',
  'Mcu',
  'Port',
  'Pwm',
  'Spi',
  'Wdg',
]);

const SERVICE_MODULES = new Set(['Com', 'PduR', 'NvM', 'Dcm', 'Dem']);

function inferLayer(moduleName: string): ModuleLayer {
  if (MCAL_MODULES.has(moduleName)) return 'MCAL';
  if (SERVICE_MODULES.has(moduleName)) return 'Service';
  return 'ECUAL';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 扁平化嵌套对象：{ general: { dev: true } } → { 'general.dev': true } */
function flattenValues(source: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      Object.assign(out, flattenValues(value, path));
    } else {
      out[path] = value;
    }
  }
  return out;
}

/**
 * 解析工程里的容器实例段：`[{ name, instances: [{ ..., children: [...] }] }]`。
 * 实例内的 `children` 为保留键，递归解析为子容器实例；其余键为实例参数。
 * 结构非法直接抛错（fail-closed），避免静默丢实例。
 */
function parseContainers(
  raw: unknown,
  source: string,
  where: string
): ProjectContainerValues[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error(`${source}: ${where} 必须是数组`);
  }
  return raw.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Error(`${source}: ${where}[${index}] 必须是对象`);
    }
    if (typeof entry.name !== 'string' || entry.name.length === 0) {
      throw new Error(`${source}: ${where}[${index}].name 缺失`);
    }
    const instances = entry.instances ?? [];
    if (!Array.isArray(instances)) {
      throw new Error(`${source}: ${where}[${index}].instances 必须是数组`);
    }
    const at = `${where}[${index}].instances`;
    return {
      name: entry.name,
      instances: instances.map((instance, instanceIndex) => {
        if (!isPlainObject(instance)) {
          throw new Error(`${source}: ${at}[${instanceIndex}] 必须是对象`);
        }
        const { children, ...values } = instance;
        return {
          values,
          children: parseContainers(children, source, `${at}[${instanceIndex}].children`),
        };
      }),
    };
  });
}

/**
 * 解析工程文档（两种受支持格式）。
 * 格式 A：{ version, modules: { Can: { name, enabled, general: {...} } } }（bsw_config.json）
 * 格式 B：{ id, name, modules: [{ name, enabled, parameters: [{ name, value }] }] }（*.yuleasr.json）
 */
export function parseProjectDocument(raw: unknown, source = '<project>'): ProjectModuleValues[] {
  if (!isPlainObject(raw)) {
    throw new Error(`${source}: 工程根节点必须是对象`);
  }
  const modules = raw.modules;
  if (isPlainObject(modules)) {
    return Object.entries(modules).map(([moduleName, value]) => {
      if (!isPlainObject(value)) {
        throw new Error(`${source}: modules.${moduleName} 必须是对象`);
      }
      const { name: _name, enabled, version, containers, ...rest } = value;
      return {
        name: typeof value.name === 'string' ? value.name : moduleName,
        version: typeof version === 'string' ? version : undefined,
        enabled: enabled === undefined ? true : Boolean(enabled),
        values: flattenValues(rest),
        containers: parseContainers(containers, source, `modules.${moduleName}.containers`),
      };
    });
  }
  if (Array.isArray(modules)) {
    return modules.map((value, index) => {
      if (!isPlainObject(value)) {
        throw new Error(`${source}: modules[${index}] 必须是对象`);
      }
      if (typeof value.name !== 'string' || value.name.length === 0) {
        throw new Error(`${source}: modules[${index}].name 缺失`);
      }
      const values: Record<string, unknown> = {};
      if (Array.isArray(value.parameters)) {
        value.parameters.forEach((parameter, parameterIndex) => {
          if (!isPlainObject(parameter) || typeof parameter.name !== 'string') {
            throw new Error(`${source}: modules[${index}].parameters[${parameterIndex}] 缺少 name`);
          }
          values[parameter.name] = parameter.value;
        });
      }
      if (isPlainObject(value.values)) {
        Object.assign(values, flattenValues(value.values));
      }
      return {
        name: value.name,
        version: typeof value.version === 'string' ? value.version : undefined,
        enabled: value.enabled === undefined ? true : Boolean(value.enabled),
        values,
        containers: parseContainers(value.containers, source, `modules[${index}].containers`),
      };
    });
  }
  throw new Error(`${source}: 未找到 modules（应为对象或数组）`);
}

/**
 * 契约参数的宏名 → 生成器使用的参数名。
 * 生成器按 `<MODULE>_<NAME.toUpperCase()>` 拼宏，因此这里取契约宏名去掉模块前缀的小写形式，
 * 保证产出的宏与契约声明逐字一致。
 */
export function parameterNameOf(contract: ModuleContract, parameter: ContractParameter): string {
  const prefix = `${contract.module.toUpperCase()}_`;
  const derived =
    parameter.macro ??
    `${contract.module.toUpperCase()}_${parameter.key.replace(/\./g, '_').toUpperCase()}`;
  const withoutPrefix = derived.startsWith(prefix) ? derived.slice(prefix.length) : derived;
  return withoutPrefix.toLowerCase();
}

function typeOfContractParameter(parameter: ContractParameter): ParameterType {
  return parameter.type === 'array' ? 'object' : parameter.type;
}

/**
 * 选定参与生成的契约参数并分配生成器参数名（数组参数不参与宏头/ECUC 生成）。
 * schema 与 config 必须走同一套命名，否则宏名会与契约声明不一致。
 */
function selectedParameters(
  contract: ModuleContract
): Array<{ name: string; parameter: ContractParameter }> {
  const used = new Set<string>();
  const selected: Array<{ name: string; parameter: ContractParameter }> = [];

  for (const parameter of contract.parameters) {
    if (parameter.type === 'array') continue;
    let name = parameterNameOf(contract, parameter);
    if (used.has(name)) {
      name = parameter.key.replace(/\./g, '_');
    }
    if (used.has(name)) continue;
    used.add(name);
    selected.push({ name, parameter });
  }
  return selected;
}

/**
 * 契约容器 → 生成器容器声明。
 * 容器参数名沿用契约相对 key，并带上类型（容器级作用域，不依赖模块级参数表）。
 */
function containerSchemaOf(container: ContractContainer): ContainerSchema {
  const { min, max } = parseMultiplicity(container.multiplicity);
  return {
    name: container.name,
    label: container.name,
    description: container.description,
    parameters: container.parameters.map(parameter => parameter.key),
    parameterDefs: container.parameters.map(parameter => ({
      name: parameter.key,
      type: typeOfContractParameter(parameter),
      description: parameter.description,
    })),
    references: container.references?.map(reference => ({
      name: reference.key,
      target: reference.target,
      multiple: parseMultiplicity(reference.multiplicity).max > 1,
    })),
    xChoiceContainer: container.choice,
    children: container.containers?.map(containerSchemaOf),
    multiple: max > 1,
    minInstances: min,
    maxInstances: Number.isFinite(max) ? max : undefined,
  };
}

/** 由契约推导 ModuleSchema（数组参数不参与宏头生成） */
export function schemaFromContract(contract: ModuleContract): ModuleSchema {
  const parameters: ModuleParameter[] = selectedParameters(contract).map(({ name, parameter }) => ({
    name,
    label: parameter.key,
    type: typeOfContractParameter(parameter),
    description: parameter.description,
    default: parameter.default,
    min: parameter.min,
    max: parameter.max,
    postBuild: parameter.postBuild,
    options:
      parameter.type === 'enum'
        ? (parameter.values ?? []).map(value => ({
            label: String(value),
            value: value as string | number | boolean,
          }))
        : undefined,
    required: false,
  }));

  return {
    name: contract.module,
    label: contract.module,
    layer: inferLayer(contract.module),
    variant: contract.variant,
    version: contract.moduleVersion,
    description: `${contract.module} 模块配置（来自 ${contract.module}.contract.json）`,
    parameters,
    containers: contract.containers?.map(containerSchemaOf),
  };
}

/** 已解析容器实例 → 生成器 ModuleConfig.containers（递归子容器） */
function containersFromResolved(
  containers: ResolvedContainer[]
): Record<string, ContainerConfig[]> {
  const out: Record<string, ContainerConfig[]> = {};
  for (const resolved of containers) {
    out[resolved.contract.name] = resolved.instances.map((instance, index) => {
      const id = `${resolved.contract.name}_${index}`;
      const children = containersFromResolved(instance.children);
      return {
        id,
        name: id,
        parameters: instance.values,
        children: Object.keys(children).length > 0 ? children : undefined,
      };
    });
  }
  return out;
}

/** 由契约 + 工程值构造生成器所需的 ModuleConfig */
export function configFromContract(module: ResolvedModule): ModuleConfig {
  const contract = module.contract;
  const parameters: Record<string, unknown> = {};

  for (const { name, parameter } of selectedParameters(contract)) {
    const value = module.values[parameter.key];
    if (value !== undefined) {
      parameters[name] = value;
    }
  }

  return {
    module: contract.module,
    version: contract.moduleVersion,
    parameters,
    containers: containersFromResolved(module.containers),
    metadata: {
      createdAt: '',
      updatedAt: '',
      author: 'yuleASR',
    },
  };
}

export interface GenerationInputs {
  schemas: Record<string, ModuleSchema>;
  configs: Record<string, ModuleConfig>;
}

/** 批量构造生成器输入（键为模块名） */
export function buildGenerationInputs(modules: ResolvedModule[]): GenerationInputs {
  const schemas: Record<string, ModuleSchema> = {};
  const configs: Record<string, ModuleConfig> = {};
  for (const module of modules) {
    schemas[module.name] = schemaFromContract(module.contract);
    configs[module.name] = configFromContract(module);
  }
  return { schemas, configs };
}
