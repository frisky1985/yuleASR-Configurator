/**
 * @yuletech/core - Module Configuration Contract (M1)
 *
 * ASR 发布、ASRCFG 消费的模块配置契约：描述一个 BSW 模块的可配置空间、默认值、
 * 变体与产物。本文件只做纯校验（无文件 IO），以便浏览器端与 CLI 共用。
 *
 * 契约格式事实源：yuleASR config/contracts/*.contract.json
 * 元模型校验事实源：yuleASR config/tools/check_contracts.py（CI 门禁）
 */

export const CONTRACT_SCHEMA_VERSION = '0.1';

export type ContractVariant = 'pre-compile' | 'link-time';
export type ContractParameterType = 'boolean' | 'integer' | 'string' | 'enum' | 'array';

export interface ContractParameter {
  /** 工程配置中的字段路径，如 general.dev_error_detect */
  key: string;
  /** pre-compile 变体对应的宏名 */
  macro?: string;
  type: ContractParameterType;
  default: unknown;
  min?: number;
  max?: number;
  values?: unknown[];
  items?: 'boolean' | 'integer' | 'string';
  description?: string;
}

export interface ContractArtifact {
  kind: 'header' | 'source';
  path: string;
}

export interface ModuleContract {
  schemaVersion: string;
  module: string;
  moduleVersion: string;
  arRelease: string;
  variant: ContractVariant;
  defaultsSource?: string;
  artifacts: ContractArtifact[];
  dependencies?: string[];
  parameters: ContractParameter[];
}

/** 工程中的模块实例（与具体工程文件格式解耦） */
export interface ProjectModuleValues {
  name: string;
  version?: string;
  enabled?: boolean;
  /** 键为工程中出现的参数名（契约 key / 宏名 / AUTOSAR 驼峰名均可） */
  values: Record<string, unknown>;
}

export interface ProjectValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  module: string;
  parameter?: string;
  message: string;
}

export interface ResolvedModule {
  name: string;
  contract: ModuleContract;
  /** 契约 key → 最终生效值（工程值优先，缺省回落契约 default） */
  values: Record<string, unknown>;
  /** 工程里出现但无法映射到契约的参数名 */
  unresolved: string[];
}

export interface ProjectValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  issues: ProjectValidationIssue[];
  modules: ResolvedModule[];
}

const VARIANT_VALUES: ContractVariant[] = ['pre-compile', 'link-time'];
const PARAM_TYPES: ContractParameterType[] = ['boolean', 'integer', 'string', 'enum', 'array'];

const MODULE_NAME_RE = /^[A-Z][A-Za-z0-9]*$/;
const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const MACRO_RE = /^[A-Z][A-Z0-9_]*$/;

/**
 * 解析并校验契约文本（fail-closed）。
 * 返回 null 时 errors 非空，调用方必须中止生成。
 */
export function parseModuleContract(
  raw: unknown,
  source: string
): { contract: ModuleContract | null; errors: string[] } {
  const errors: string[] = [];
  const fail = (message: string): string => {
    errors.push(`${source}: ${message}`);
    return message;
  };

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    fail('契约根节点必须是对象');
    return { contract: null, errors };
  }
  const value = raw as Record<string, unknown>;

  if (value.schemaVersion !== CONTRACT_SCHEMA_VERSION) {
    fail(`schemaVersion 必须为 "${CONTRACT_SCHEMA_VERSION}"`);
  }
  if (typeof value.module !== 'string' || !MODULE_NAME_RE.test(value.module)) {
    fail('module 缺失或格式非法（应为首字母大写的标识符）');
  }
  if (typeof value.moduleVersion !== 'string' || !VERSION_RE.test(value.moduleVersion)) {
    fail('moduleVersion 缺失或不是 x.y.z');
  }
  if (typeof value.arRelease !== 'string' || !VERSION_RE.test(value.arRelease)) {
    fail('arRelease 缺失或不是 x.y.z');
  }
  if (typeof value.variant !== 'string' || !VARIANT_VALUES.includes(value.variant as ContractVariant)) {
    fail(`variant 必须为 ${VARIANT_VALUES.join(' | ')}`);
  }
  if (value.defaultsSource !== undefined && typeof value.defaultsSource !== 'string') {
    fail('defaultsSource 必须是字符串');
  }
  if (value.dependencies !== undefined) {
    if (!Array.isArray(value.dependencies)) {
      fail('dependencies 必须是数组');
    } else if (!value.dependencies.every(d => typeof d === 'string' && MODULE_NAME_RE.test(d))) {
      fail('dependencies 元素必须是模块名');
    }
  }
  if (!Array.isArray(value.artifacts) || value.artifacts.length === 0) {
    fail('artifacts 至少需要一个产物');
  } else {
    value.artifacts.forEach((artifact, index) => {
      const item = artifact as Record<string, unknown>;
      if (typeof item !== 'object' || item === null) {
        fail(`artifacts[${index}] 必须是对象`);
        return;
      }
      if (item.kind !== 'header' && item.kind !== 'source') {
        fail(`artifacts[${index}].kind 必须是 header | source`);
      }
      if (typeof item.path !== 'string' || item.path.length === 0) {
        fail(`artifacts[${index}].path 必须是非空字符串`);
      }
    });
  }
  if (!Array.isArray(value.parameters) || value.parameters.length === 0) {
    fail('parameters 至少需要一个参数');
  } else {
    const seen = new Set<string>();
    value.parameters.forEach((parameter, index) => {
      const item = parameter as Record<string, unknown>;
      const field = `parameters[${index}]`;
      if (typeof item !== 'object' || item === null) {
        fail(`${field} 必须是对象`);
        return;
      }
      if (typeof item.key !== 'string' || !KEY_RE.test(item.key)) {
        fail(`${field}.key 缺失或不是点分小写路径`);
      } else if (seen.has(item.key)) {
        fail(`${field}.key 重复: ${item.key}`);
      } else {
        seen.add(item.key);
      }
      if (item.macro !== undefined && (typeof item.macro !== 'string' || !MACRO_RE.test(item.macro))) {
        fail(`${field}.macro 必须是全大写宏名`);
      }
      if (typeof item.type !== 'string' || !PARAM_TYPES.includes(item.type as ContractParameterType)) {
        fail(`${field}.type 必须为 ${PARAM_TYPES.join(' | ')}`);
      }
      if (!('default' in item)) {
        fail(`${field}.default 缺失`);
      }
      if (item.type === 'enum' && !Array.isArray(item.values)) {
        fail(`${field}: type=enum 时必须提供 values`);
      }
      if (item.type === 'array' && item.items === undefined) {
        fail(`${field}: type=array 时必须提供 items`);
      }
    });
  }

  if (errors.length > 0) {
    return { contract: null, errors };
  }
  return { contract: value as unknown as ModuleContract, errors };
}

// ---------------------------------------------------------------------------
// 工程参数名 → 契约参数 的别名匹配
// ---------------------------------------------------------------------------

function tokenize(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toLowerCase()
    .split('_')
    .filter(Boolean);
}

function dropPrefix(tokens: string[], first: string): string[] {
  if (tokens.length > 1 && tokens[0] === first) {
    return tokens.slice(1);
  }
  return tokens;
}

/** 为一个契约参数构建别名集合：契约 key、去 general 前缀的 key、宏名、去模块前缀的宏名 */
function aliasesOf(contract: ModuleContract, parameter: ContractParameter): string[] {
  const moduleToken = contract.module.toLowerCase();
  const keyTokens = tokenize(parameter.key);
  const aliases = new Set<string>([keyTokens.join('.')]);
  aliases.add(dropPrefix(keyTokens, 'general').join('.'));
  if (parameter.macro) {
    const macroTokens = tokenize(parameter.macro);
    aliases.add(macroTokens.join('.'));
    aliases.add(dropPrefix(macroTokens, moduleToken).join('.'));
  }
  return [...aliases].filter(Boolean);
}

interface ParameterIndex {
  byAlias: Map<string, ContractParameter>;
  ambiguous: Set<string>;
}

function buildIndex(contract: ModuleContract): ParameterIndex {
  const byAlias = new Map<string, ContractParameter>();
  const ambiguous = new Set<string>();
  for (const parameter of contract.parameters) {
    for (const alias of aliasesOf(contract, parameter)) {
      const existing = byAlias.get(alias);
      if (existing && existing.key !== parameter.key) {
        ambiguous.add(alias);
        continue;
      }
      byAlias.set(alias, parameter);
    }
  }
  return { byAlias, ambiguous };
}

function lookupParameter(
  contract: ModuleContract,
  index: ParameterIndex,
  projectName: string
): ContractParameter | undefined {
  const moduleToken = contract.module.toLowerCase();
  const raw = tokenize(projectName);
  const candidates = new Set<string>([raw.join('.'), dropPrefix(raw, moduleToken).join('.')]);
  const hits = new Set<ContractParameter>();
  for (const candidate of candidates) {
    if (index.ambiguous.has(candidate)) continue;
    const hit = index.byAlias.get(candidate);
    if (hit) hits.add(hit);
  }
  return hits.size === 1 ? [...hits][0] : undefined;
}

// ---------------------------------------------------------------------------
// 工程值校验
// ---------------------------------------------------------------------------

function typeMatches(value: unknown, type: ContractParameterType): boolean {
  switch (type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'string':
      return typeof value === 'string';
    case 'enum':
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    default:
      return false;
  }
}

function checkValue(
  contract: ModuleContract,
  parameter: ContractParameter,
  value: unknown,
  issues: ProjectValidationIssue[]
): void {
  const add = (code: string, message: string): void => {
    issues.push({ severity: 'error', code, module: contract.module, parameter: parameter.key, message });
  };

  if (!typeMatches(value, parameter.type)) {
    add('E_TYPE', `参数 ${parameter.key} 期望 ${parameter.type}，实际为 ${describe(value)}`);
    return;
  }
  if (parameter.type === 'enum' && Array.isArray(parameter.values) && !parameter.values.includes(value)) {
    add('E_ENUM', `参数 ${parameter.key} 取值 ${JSON.stringify(value)} 不在允许集合 ${JSON.stringify(parameter.values)}`);
    return;
  }
  if (parameter.type === 'array' && parameter.items) {
    const items = value as unknown[];
    const badIndex = items.findIndex(item => !typeMatches(item, parameter.items as ContractParameterType));
    if (badIndex >= 0) {
      add('E_ITEMS', `参数 ${parameter.key}[${badIndex}] 期望 ${parameter.items}`);
    }
  }
  if (parameter.type === 'integer') {
    const numeric = value as number;
    if (parameter.min !== undefined && numeric < parameter.min) {
      add('E_RANGE', `参数 ${parameter.key} = ${numeric} 小于最小值 ${parameter.min}`);
    }
    if (parameter.max !== undefined && numeric > parameter.max) {
      add('E_RANGE', `参数 ${parameter.key} = ${numeric} 大于最大值 ${parameter.max}`);
    }
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * 工程校验（fail-closed）：模块必须有契约；映射到契约的参数必须类型/范围合法。
 * 未映射的参数只记 warning——工程可能带有契约尚未声明的扩展字段。
 */
export function validateProjectAgainstContracts(
  projectModules: ProjectModuleValues[],
  contracts: ModuleContract[]
): ProjectValidationResult {
  const issues: ProjectValidationIssue[] = [];
  const contractByModule = new Map(contracts.map(contract => [contract.module, contract]));
  const resolved: ResolvedModule[] = [];

  for (const module of projectModules) {
    const contract = contractByModule.get(module.name);
    if (!contract) {
      issues.push({
        severity: 'error',
        code: 'E_CONTRACT_MISSING',
        module: module.name,
        message: `模块 ${module.name} 没有配置契约，无法生成`,
      });
      continue;
    }
    if (module.enabled === false) {
      issues.push({
        severity: 'warning',
        code: 'W_MODULE_DISABLED',
        module: module.name,
        message: `模块 ${module.name} 在工程中被禁用，已跳过生成`,
      });
      continue;
    }

    const index = buildIndex(contract);
    const values: Record<string, unknown> = {};
    for (const parameter of contract.parameters) {
      values[parameter.key] = parameter.default;
    }

    const unresolved: string[] = [];
    for (const [name, value] of Object.entries(module.values)) {
      const parameter = lookupParameter(contract, index, name);
      if (!parameter) {
        unresolved.push(name);
        continue;
      }
      checkValue(contract, parameter, value, issues);
      values[parameter.key] = value;
    }

    if (unresolved.length > 0) {
      issues.push({
        severity: 'warning',
        code: 'W_PARAM_UNKNOWN',
        module: module.name,
        message: `以下参数未映射到契约，已忽略: ${unresolved.join(', ')}`,
      });
    }

    resolved.push({ name: module.name, contract, values, unresolved });
  }

  const errors = issues.filter(issue => issue.severity === 'error').map(formatIssue);
  const warnings = issues.filter(issue => issue.severity !== 'error').map(formatIssue);
  return { ok: errors.length === 0, errors, warnings, issues, modules: resolved };
}

function formatIssue(issue: ProjectValidationIssue): string {
  const location = issue.parameter ? `${issue.module}.${issue.parameter}` : issue.module;
  return `[${issue.code}] ${location}: ${issue.message}`;
}
