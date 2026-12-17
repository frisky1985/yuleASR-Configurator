/**
 * @yuletech/core - yuleASR Project ↔ ARXML bridge
 *
 * 最小 ECUC 值层互转：工程模块（已按契约解析）→ ARXML，ARXML → 工程模块。
 * 只覆盖标量参数（boolean/integer/string/enum）；数组参数不进入 ARXML，
 * 与宏头生成保持一致（见 contract-header.ts）。
 */

import { parseSwcArxml } from '../arxml-import';
import type { EcucContainerValue, EcucParameterValue } from '../arxml-import/reader';
import {
  serializeArxmlDocument,
  type ArxmlExportModule,
  type ArxmlExportOptions,
} from '../arxml-export/serializer';
import type { ProjectModuleValues, ResolvedModule } from '../contracts/module-contract';

/** ARXML 中参数 SHORT-NAME 不能含 '.'，契约 key 的点分路径转为下划线 */
export function arxmlParameterName(key: string): string {
  return key.replace(/\./g, '_');
}

function arxmlValue(value: unknown): string | number | boolean {
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  return String(value);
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
  return project.ecucModules.map(module => ({
    name: module.name,
    version: extractVersion(module.definitionRef) ?? undefined,
    enabled: true,
    values: flattenEcucModule(module.parameters, module.containers),
  }));
}

function extractVersion(definitionRef: string): string | null {
  const withEp = definitionRef.match(/\/Ep\/([^/]+)/);
  if (withEp) return withEp[1];
  const leading = definitionRef.match(/^\/([0-9]+\.[0-9]+\.[0-9]+)\//);
  return leading ? leading[1] : null;
}

function flattenEcucModule(
  parameters: EcucParameterValue[],
  containers: EcucContainerValue[]
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const collect = (items: EcucParameterValue[]): void => {
    for (const parameter of items) {
      values[parameter.name] = parameter.value;
    }
  };
  const walk = (items: EcucContainerValue[]): void => {
    for (const container of items) {
      collect(container.parameters);
      walk(container.containers);
    }
  };
  collect(parameters);
  walk(containers);
  return values;
}
