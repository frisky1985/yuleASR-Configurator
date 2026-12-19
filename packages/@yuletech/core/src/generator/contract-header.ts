/**
 * @yuletech/core - Contract Header Generator
 *
 * pre-compile 变体：契约 + 工程值 → 宏头（<module>_Cfg.h）。
 * 输出完全确定性（无时间戳、无环境相关路径），可在 CI 中做字节级比对。
 */

import type { ContractParameter, ModuleContract } from '../contracts/module-contract';

export interface ContractHeaderOptions {
  /** 契约文件名，用于头部溯源注释（只放文件名，避免绝对路径破坏确定性） */
  contractSource?: string;
}

export interface ContractHeaderResult {
  /** 头文件名（取自契约 header 产物路径的 basename） */
  fileName: string;
  content: string;
  /** 生成的宏名列表，便于调用方做漂移比对 */
  macros: string[];
}

const MACRO_COLUMN = 40;

function formatBoolean(value: unknown): string {
  return value === true ? 'STD_ON' : 'STD_OFF';
}

function formatInteger(value: unknown): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return String(value);
  }
  if (!Number.isInteger(numeric)) {
    return String(numeric);
  }
  if (numeric < 0) {
    return `(${numeric})`;
  }
  return `(${numeric}U)`;
}

function formatScalar(parameter: ContractParameter, value: unknown): string {
  switch (parameter.type) {
    case 'boolean':
      return `(${formatBoolean(value)})`;
    case 'integer':
      return formatInteger(value);
    case 'string':
      return `("${String(value)}")`;
    case 'enum':
      return `(${String(value)})`;
    default:
      return `(${String(value)})`;
  }
}

function headerFileName(contract: ModuleContract): string {
  const header = contract.artifacts.find(artifact => artifact.kind === 'header');
  const path = header?.path ?? `config/generated/${contract.module}_Cfg.h`;
  return path.split(/[\\/]/).pop() as string;
}

function guardName(fileName: string): string {
  return `${fileName
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toUpperCase()
    .replace(/_+$/, '')}`.replace(/^_+/, '');
}

function define(macro: string, value: string): string {
  // 宏名长度达到或超过对齐列宽时必须显式补一个空格，否则会粘成
  // `NAME(224U)` 这种函数式宏定义，生成的头文件无法编译。
  const padded = macro.length >= MACRO_COLUMN ? `${macro} ` : macro.padEnd(MACRO_COLUMN);
  return `#define ${padded}${value}`;
}

/**
 * 生成宏头。参数顺序与契约声明顺序一致，缺省值已由工程校验阶段回填。
 */
export function generateContractHeader(
  contract: ModuleContract,
  values: Record<string, unknown>,
  options: ContractHeaderOptions = {}
): ContractHeaderResult {
  const fileName = headerFileName(contract);
  const guard = guardName(fileName);
  const source = options.contractSource
    ? `config/contracts/${options.contractSource}`
    : `${contract.module}.contract.json`;
  const macros: string[] = [];
  const lines: string[] = [];

  lines.push('/**');
  lines.push(` * @file    ${fileName}`);
  lines.push(` * @brief   ${contract.module} pre-compile configuration header`);
  lines.push(' * @details');
  lines.push(` * Generated from ${source} and the project configuration.`);
  lines.push(' * Change the module contract or the project values — never this file.');
  lines.push(' *');
  lines.push(` * @module     ${contract.module}`);
  lines.push(` * @arVersion  ${contract.arRelease}`);
  lines.push(` * @swVersion  ${contract.moduleVersion}`);
  lines.push(' * @note  Deterministic output: no timestamps, no absolute paths.');
  lines.push(' */');
  lines.push('');
  lines.push(`#ifndef ${guard}`);
  lines.push(`#define ${guard}`);
  lines.push('');
  lines.push('/*==================[includes]==============================================*/');
  lines.push('#include "Std_Types.h"');
  lines.push('');
  lines.push('/*==================[pre-compile configuration]=============================*/');

  for (const parameter of contract.parameters) {
    const value = values[parameter.key] ?? parameter.default;
    if (parameter.type === 'array') {
      if (!parameter.macro) continue;
      const items = Array.isArray(value) ? value : [];
      macros.push(`${parameter.macro}_COUNT`);
      lines.push(define(`${parameter.macro}_COUNT`, formatInteger(items.length)));
      items.forEach((item, index) => {
        const macro = `${parameter.macro}_${index}`;
        macros.push(macro);
        lines.push(
          define(
            macro,
            formatScalar(
              { ...parameter, type: (parameter.items ?? 'integer') as ContractParameter['type'] },
              item
            )
          )
        );
      });
      continue;
    }
    if (!parameter.macro) continue;
    macros.push(parameter.macro);
    lines.push(define(parameter.macro, formatScalar(parameter, value)));
  }

  lines.push('');
  lines.push(`#endif /* ${guard} */`);
  lines.push('');
  lines.push('/*==================[end of file]===========================================*/');
  lines.push('');

  return { fileName, content: lines.join('\n'), macros };
}
