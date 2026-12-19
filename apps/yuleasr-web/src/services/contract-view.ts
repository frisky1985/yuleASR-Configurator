/**
 * 契约元模型 → 编辑器视图模型 适配器
 *
 * M1 契约（@yuletech/core contracts/module-contract）是模块可配置空间的真相源，
 * 本模块把它递归映射为 web 容器编辑器使用的 ConfigContainer[]，并透传契约标记：
 *  - choice：CHOICE 容器（容器内参数互斥）；
 *  - references：引用参数（指向同模块内其它容器实例）；
 *  - postBuild：参数级 PostBuild 可修改标记。
 *
 * 边界：纯映射，不做校验、不落盘；实例值（instances）由调用方按容器名注入。
 */

import { parseMultiplicity } from '@yuletech/core';
import type { ContractContainer, ContractParameter, ContractParameterType } from '@yuletech/core';

import type {
  ConfigContainer,
  ConfigContainerInstance,
  ConfigParameter,
  ConfigReference,
  ParameterValue,
} from '@/types/config';

/** 容器名 → 实例参数数组（每个元素为该实例的容器内相对参数键值） */
export type ContractContainersInstances = Record<string, Array<Record<string, unknown>>>;

/** 契约参数类型 → 编辑器 ParameterType（契约无 float，range 用 min/max 表达） */
const PARAMETER_TYPE_MAP: Record<ContractParameterType, ConfigParameter['type']> = {
  boolean: 'boolean',
  integer: 'integer',
  string: 'string',
  enum: 'enum',
  array: 'array',
};

function mapParameter(containerName: string, parameter: ContractParameter): ConfigParameter {
  const mapped: ConfigParameter = {
    id: `${containerName}.${parameter.key}`,
    name: parameter.key,
    type: PARAMETER_TYPE_MAP[parameter.type] ?? 'string',
    value: parameter.default as ParameterValue,
    defaultValue: parameter.default as ParameterValue,
    postBuild: parameter.postBuild,
  };
  if (parameter.description !== undefined) mapped.description = parameter.description;
  if (parameter.min !== undefined) mapped.min = parameter.min;
  if (parameter.max !== undefined) mapped.max = parameter.max;
  if (Array.isArray(parameter.values)) {
    mapped.options = parameter.values.map(value => ({ value: String(value), label: String(value) }));
  }
  if (parameter.items === 'integer' || parameter.items === 'string') {
    mapped.itemType = parameter.items;
  }
  return mapped;
}

/**
 * 契约容器 → 编辑器容器（递归）。
 *
 * @param container 契约容器定义
 * @param instances 容器名 → 实例参数数组（可选，命中时写入 ConfigContainer.instances）
 */
function mapContainer(
  container: ContractContainer,
  instances: ContractContainersInstances | undefined
): ConfigContainer {
  const { max } = parseMultiplicity(container.multiplicity);
  const mapped: ConfigContainer = {
    id: container.name,
    name: container.name,
    displayName: container.name,
    parameters: container.parameters.map(p => mapParameter(container.name, p)),
    multiple: max > 1,
  };
  if (container.description !== undefined) mapped.description = container.description;
  if (container.choice) mapped.choice = true;

  if (container.references && container.references.length > 0) {
    mapped.references = container.references.map(
      (reference): ConfigReference => ({
        name: reference.key,
        target: reference.target,
        multiple: parseMultiplicity(reference.multiplicity).max > 1,
      })
    );
  }

  if (container.containers && container.containers.length > 0) {
    mapped.subContainers = container.containers.map(sub => mapContainer(sub, instances));
  }

  const instanceValues = instances?.[container.name];
  if (instanceValues && instanceValues.length > 0) {
    mapped.instances = instanceValues.map(
      (paramValues, index): ConfigContainerInstance => ({
        name: `${container.name}.${index}`,
        paramValues,
      })
    );
  }

  return mapped;
}

/**
 * 把契约容器树映射为编辑器使用的 ConfigContainer[]。
 *
 * @param containers 契约容器列表（ModuleContract.containers）
 * @param instances 容器名 → 实例参数数组（可选）
 * @returns 编辑器容器树（id/name = 契约容器 name，参数 id = `${容器名}.${参数 key}`）
 *
 * @example
 * ```ts
 * const containers = contractContainersToConfig(contract.containers, { AdcGroup: [{ conversion: 'LINEAR' }] });
 * containers[0].parameters[0].postBuild; // 契约参数级 PostBuild 标记
 * ```
 */
export function contractContainersToConfig(
  containers: ContractContainer[] | undefined,
  instances?: ContractContainersInstances
): ConfigContainer[] {
  if (!containers || containers.length === 0) return [];
  return containers.map(container => mapContainer(container, instances));
}
