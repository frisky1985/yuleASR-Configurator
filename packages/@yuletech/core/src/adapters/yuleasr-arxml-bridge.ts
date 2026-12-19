/**
 * @yuletech/core - yuleASR Project ↔ ARXML bridge
 *
 * 最小 ECUC 值层互转：工程模块（已按契约解析）→ ARXML，ARXML → 工程模块。
 * 只覆盖标量参数（boolean/integer/string/enum）；数组参数不进入 ARXML，
 * 与宏头生成保持一致（见 contract-header.ts）。
 */

import {
  serializeArxmlDocument,
  type ArxmlExportContainer,
  type ArxmlExportModule,
  type ArxmlExportOptions,
} from '../arxml-export/serializer';
import { parseSwcArxml } from '../arxml-import';
import type { EcucContainerValue, EcucParameterValue } from '../arxml-import/reader';
import type {
  ProjectContainerInstanceValues,
  ProjectContainerValues,
  ProjectModuleValues,
  ResolvedContainer,
  ResolvedModule,
} from '../contracts/module-contract';

/** ARXML 中参数 SHORT-NAME 不能含 '.'，契约 key 的点分路径转为下划线 */
export function arxmlParameterName(key: string): string {
  return key.replace(/\./g, '_');
}

function arxmlValue(value: unknown): string | number | boolean {
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  return String(value);
}

/** 契约容器实例 → ECUC 容器值（每实例一个，SHORT-NAME 唯一，DEFINITION-REF 指向容器定义） */
/** 容器实例路径 `A.0.B.1` → ARXML 短名 `A_0_B_1`（容器名不含下划线，可逆） */
export function pathToShortName(path: string): string {
  return path.split('.').join('_');
}

/** ARXML 短名 `A_0_B_1` → 容器实例路径 `A.0.B.1` */
export function shortNameToPath(shortName: string): string {
  const segments = shortName.split('_');
  if (segments.length < 2 || segments.length % 2 !== 0) return shortName;
  const translated: string[] = [];
  for (let i = 0; i < segments.length; i += 2) {
    if (!/^[0-9]+$/.test(segments[i + 1])) return shortName;
    translated.push(segments[i], segments[i + 1]);
  }
  return translated.join('.');
}

function exportContainers(
  containers: ResolvedContainer[],
  moduleName: string,
  arRelease: string
): ArxmlExportContainer[] {
  const baseRef = `/${arRelease}/${moduleName}/${moduleName}`;
  return containers.flatMap(resolved =>
    resolved.instances.map(instance => {
      const subContainers = exportContainers(instance.children, moduleName, arRelease);
      const references = (resolved.contract.references ?? [])
        .map(reference => {
          const value = instance.values[reference.key];
          if (value === undefined) return null;
          const list = Array.isArray(value) ? value : [value];
          const values = list
            .filter((item): item is string => typeof item === 'string')
            .map(item => `${baseRef}/${pathToShortName(item)}`);
          return values.length > 0 ? { name: reference.key, values } : null;
        })
        .filter((reference): reference is { name: string; values: string[] } => reference !== null);
      return {
        name: pathToShortName(instance.path),
        definition: resolved.contract.name,
        choice: resolved.contract.choice,
        parameters: resolved.contract.parameters
          .filter(parameter => parameter.type !== 'array')
          .map(parameter => ({
            name: arxmlParameterName(parameter.key),
            value: arxmlValue(instance.values[parameter.key] ?? parameter.default),
          })),
        references: references.length > 0 ? references : undefined,
        subContainers: subContainers.length > 0 ? subContainers : undefined,
      };
    })
  );
}

/**
 * 工程 → ARXML。参数值取工程生效值（缺省已由契约回填）。
 * 输出确定性：模块与参数顺序完全由契约声明顺序决定。
 */
export function projectToArxml(
  modules: ResolvedModule[],
  options: ArxmlExportOptions = {}
): string {
  const exported: ArxmlExportModule[] = modules.map(module => ({
    name: module.name,
    version: module.contract.arRelease,
    parameters: module.contract.parameters
      .filter(parameter => parameter.type !== 'array')
      .map(parameter => ({
        name: arxmlParameterName(parameter.key),
        value: arxmlValue(module.values[parameter.key] ?? parameter.default),
      })),
    containers: exportContainers(module.containers, module.name, module.contract.arRelease),
  }));
  return serializeArxmlDocument(exported, options);
}

/**
 * ARXML → 工程模块。参数名保持 ARXML 侧原样（DEFINITION-REF 末段）；
 * 契约匹配由 validateProjectAgainstContracts 的词元归一化负责（下划线与点号等价）。
 */
export function arxmlToProject(content: string, source = '<arxml>'): ProjectModuleValues[] {
  const project = parseSwcArxml(content, source);
  if (project.report.errors.length > 0) {
    throw new Error(`${source}: ARXML 解析失败: ${project.report.errors.join(', ')}`);
  }
  return project.ecucModules.map(module => {
    const containers = importContainers(module.containers);
    return {
      name: module.name,
      version: extractVersion(module.definitionRef) ?? undefined,
      enabled: true,
      values: collectParameters(module.parameters),
      containers: containers.length > 0 ? containers : undefined,
    };
  });
}

function extractVersion(definitionRef: string): string | null {
  const withEp = definitionRef.match(/\/Ep\/([^/]+)/);
  if (withEp) return withEp[1];
  const leading = definitionRef.match(/^\/([0-9]+\.[0-9]+\.[0-9]+)\//);
  return leading ? leading[1] : null;
}

function collectParameters(parameters: EcucParameterValue[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const parameter of parameters) {
    values[parameter.name] = parameter.value;
  }
  return values;
}

/** 同定义的容器实例归组：DEFINITION-REF 末段为容器定义名，子容器递归 */
function importContainers(
  containers: EcucContainerValue[],
  parentPath = ''
): ProjectContainerValues[] {
  const grouped = new Map<string, ProjectContainerInstanceValues[]>();
  for (const container of containers) {
    const segments = container.definitionRef.split('/').filter(Boolean);
    const name = segments.length > 0 ? segments[segments.length - 1] : container.name;
    const instances = grouped.get(name) ?? [];
    const path = `${parentPath ? `${parentPath}.` : ''}${name}.${instances.length}`;
    const children = importContainers(container.containers, path);
    const values = collectParameters(container.parameters);
    for (const reference of container.references ?? []) {
      const translated = reference.values.map(value =>
        shortNameToPath(value.split('/').pop() ?? '')
      );
      values[reference.name] = translated.length > 1 ? translated : translated[0];
    }
    instances.push({
      values,
      children: children.length > 0 ? children : undefined,
    });
    grouped.set(name, instances);
  }
  return [...grouped.entries()].map(([name, instances]) => ({ name, instances }));
}
