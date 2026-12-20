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

export type ContractVariant = 'pre-compile' | 'link-time' | 'post-build';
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
  /** post-build 可修改（对应 AUTOSAR VariantPostBuild）；未标记时按模块默认策略 */
  postBuild?: boolean;
  description?: string;
}

export interface ContractArtifact {
  kind: 'header' | 'source';
  path: string;
}

/**
 * ECUC 引用参数（ECUC-REFERENCE-DEF）：指向同模块内其它容器实例。
 * 工程值语法为容器实例路径，如 `AdcGroup.0.AdcChannel.1`。
 */
export interface ContractReference {
  /** 工程配置中的引用键，如 adc_group_definition */
  key: string;
  /** 目标容器定义名，如 AdcChannel */
  target: string;
  /** 引用数量约束：0..* / 0..n / m..n / n */
  multiplicity: string;
  description?: string;
}

/**
 * ECUC 容器（对应 AUTOSAR ECUC-PARAM-CONF-CONTAINER-DEF）。
 * 容器不产生实例宏，只进 ECUC 配置对象与 ARXML。
 */
export interface ContractContainer {
  /** 工程配置中的容器键，如 port_pin */
  key: string;
  /** ECUC 容器定义名（SHORT-NAME），如 PortPin */
  name: string;
  /** 实例数量约束：0..* / 0..n / m..n / n */
  multiplicity: string;
  /** CHOICE 容器：容器内参数互斥，实例最多设置一个 */
  choice?: boolean;
  /** 实例唯一性：同容器内这些参数的值不得重复 */
  unique?: string[];
  description?: string;
  /** 容器内参数；key 为容器内相对小写路径 */
  parameters: ContractParameter[];
  /** 引用参数（指向其它容器实例） */
  references?: ContractReference[];
  /** 子容器（SUB-CONTAINERS） */
  containers?: ContractContainer[];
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
  containers?: ContractContainer[];
}

/** 工程中的容器实例（与具体工程文件格式解耦） */
/** 工程中的一个容器实例：平铺参数 + 可选子容器实例 */
export interface ProjectContainerInstanceValues {
  /** 实例参数（键为工程中出现的参数名，容器内相对） */
  values: Record<string, unknown>;
  /** 子容器实例（键为子容器 name/key） */
  children?: ProjectContainerValues[];
}

export interface ProjectContainerValues {
  /** 容器定义名，按契约 name/key 归一化匹配 */
  name: string;
  instances: ProjectContainerInstanceValues[];
}

/** 工程中的模块实例（与具体工程文件格式解耦） */
export interface ProjectModuleValues {
  name: string;
  version?: string;
  enabled?: boolean;
  /** 键为工程中出现的参数名（契约 key / 宏名 / AUTOSAR 驼峰名均可） */
  values: Record<string, unknown>;
  containers?: ProjectContainerValues[];
}

export interface ProjectValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  module: string;
  parameter?: string;
  message: string;
}

/** 已解析的容器实例：参数已回填契约默认值，子容器递归解析 */
export interface ResolvedContainerInstance {
  /** 实例路径，如 `AdcGroup.0.AdcChannel.1`；引用参数按此路径书写 */
  path: string;
  /** 键为契约容器参数 / 引用参数的 key */
  values: Record<string, unknown>;
  children: ResolvedContainer[];
}

export interface ResolvedContainer {
  contract: ContractContainer;
  instances: ResolvedContainerInstance[];
}

export interface ResolvedModule {
  name: string;
  contract: ModuleContract;
  /** 契约 key → 最终生效值（工程值优先，缺省回落契约 default） */
  values: Record<string, unknown>;
  /** 工程里出现但无法映射到契约的参数名 */
  unresolved: string[];
  /** 工程里出现的容器实例（按契约声明顺序补齐缺省参数） */
  containers: ResolvedContainer[];
}

export interface ProjectValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  issues: ProjectValidationIssue[];
  modules: ResolvedModule[];
}

const VARIANT_VALUES: ContractVariant[] = ['pre-compile', 'link-time', 'post-build'];
const PARAM_TYPES: ContractParameterType[] = ['boolean', 'integer', 'string', 'enum', 'array'];

const MODULE_NAME_RE = /^[A-Z][A-Za-z0-9]*$/;
const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const MACRO_RE = /^[A-Z][A-Z0-9_]*$/;
const CONTAINER_KEY_RE = /^[a-z][a-z0-9_]*$/;
/** 0..* / 0..n / m..n / n */
const MULTIPLICITY_RE = /^([01]\.\.(\*|[1-9][0-9]*)|[1-9][0-9]*)$/;

type ContractFail = (message: string) => string;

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
  if (
    typeof value.variant !== 'string' ||
    !VARIANT_VALUES.includes(value.variant as ContractVariant)
  ) {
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
    validateParameterList(fail, value.parameters, 'parameters');
  }
  validateContainers(fail, value.containers, 'containers');
  validateReferenceTargets(fail, value.containers);

  if (errors.length > 0) {
    return { contract: null, errors };
  }
  return { contract: value as unknown as ModuleContract, errors };
}

/** 参数列表校验（模块级与容器级共用；seen 按同级作用域隔离） */
function validateParameterList(
  fail: ContractFail,
  list: unknown[],
  field: string,
  seen = new Set<string>()
): void {
  list.forEach((parameter, index) => {
    const item = parameter as Record<string, unknown>;
    const at = `${field}[${index}]`;
    if (typeof item !== 'object' || item === null) {
      fail(`${at} 必须是对象`);
      return;
    }
    if (typeof item.key !== 'string' || !KEY_RE.test(item.key)) {
      fail(`${at}.key 缺失或不是点分小写路径`);
    } else if (seen.has(item.key)) {
      fail(`${at}.key 重复: ${item.key}`);
    } else {
      seen.add(item.key);
    }
    if (
      item.macro !== undefined &&
      (typeof item.macro !== 'string' || !MACRO_RE.test(item.macro))
    ) {
      fail(`${at}.macro 必须是全大写宏名`);
    }
    if (
      typeof item.type !== 'string' ||
      !PARAM_TYPES.includes(item.type as ContractParameterType)
    ) {
      fail(`${at}.type 必须为 ${PARAM_TYPES.join(' | ')}`);
    }
    if (!('default' in item)) {
      fail(`${at}.default 缺失`);
    }
    if (item.postBuild !== undefined && typeof item.postBuild !== 'boolean') {
      fail(`${at}.postBuild 必须是布尔值`);
    }
    if (item.type === 'enum' && !Array.isArray(item.values)) {
      fail(`${at}: type=enum 时必须提供 values`);
    }
    if (item.type === 'array' && item.items === undefined) {
      fail(`${at}: type=array 时必须提供 items`);
    }
  });
}

/** 容器树校验：同级 key/name 唯一，multiplicity 合法，参数列表合法 */
function validateContainers(fail: ContractFail, list: unknown, field: string): void {
  if (list === undefined) return;
  if (!Array.isArray(list) || list.length === 0) {
    fail(`${field} 必须是非空数组`);
    return;
  }
  const keys = new Set<string>();
  const names = new Set<string>();
  list.forEach((container, index) => {
    const item = container as Record<string, unknown>;
    const at = `${field}[${index}]`;
    if (typeof item !== 'object' || item === null) {
      fail(`${at} 必须是对象`);
      return;
    }
    if (typeof item.key !== 'string' || !CONTAINER_KEY_RE.test(item.key)) {
      fail(`${at}.key 缺失或不是小写标识符`);
    } else if (keys.has(item.key)) {
      fail(`${at}.key 重复: ${item.key}`);
    } else {
      keys.add(item.key);
    }
    if (typeof item.name !== 'string' || !MODULE_NAME_RE.test(item.name)) {
      fail(`${at}.name 缺失或不是首字母大写的标识符`);
    } else if (names.has(item.name)) {
      fail(`${at}.name 重复: ${item.name}`);
    } else {
      names.add(item.name);
    }
    if (typeof item.multiplicity !== 'string' || !MULTIPLICITY_RE.test(item.multiplicity)) {
      fail(`${at}.multiplicity 必须为 0..* / 0..n / m..n / n`);
    }
    if (item.choice !== undefined && typeof item.choice !== 'boolean') {
      fail(`${at}.choice 必须是布尔值`);
    }
    if (item.references !== undefined) {
      if (!Array.isArray(item.references) || item.references.length === 0) {
        fail(`${at}.references 必须是非空数组`);
      } else {
        const refKeys = new Set<string>();
        item.references.forEach((reference, refIndex) => {
          const ref = reference as Record<string, unknown>;
          const refAt = `${at}.references[${refIndex}]`;
          if (typeof ref.key !== 'string' || !CONTAINER_KEY_RE.test(ref.key)) {
            fail(`${refAt}.key 缺失或不是小写标识符`);
          } else if (refKeys.has(ref.key)) {
            fail(`${refAt}.key 重复: ${ref.key}`);
          } else {
            refKeys.add(ref.key);
          }
          if (typeof ref.target !== 'string' || !MODULE_NAME_RE.test(ref.target)) {
            fail(`${refAt}.target 缺失或不是容器定义名`);
          }
          if (typeof ref.multiplicity !== 'string' || !MULTIPLICITY_RE.test(ref.multiplicity)) {
            fail(`${refAt}.multiplicity 必须为 0..* / 0..n / m..n / n`);
          }
        });
      }
    }
    if (!Array.isArray(item.parameters) || item.parameters.length === 0) {
      fail(`${at}.parameters 至少需要一个参数`);
    } else {
      validateParameterList(fail, item.parameters, `${at}.parameters`);
    }
    validateContainers(fail, item.containers, `${at}.containers`);
  });
}

/** 引用参数的 target 必须指向本模块内已声明的容器 */
function validateReferenceTargets(fail: ContractFail, list: unknown): void {
  const names = new Set<string>();
  const targets: Array<{ at: string; target: string }> = [];

  const walk = (containers: unknown, path: string): void => {
    if (!Array.isArray(containers)) return;
    containers.forEach((container, index) => {
      const item = container as Record<string, unknown>;
      const at = `${path}[${index}]`;
      if (typeof item.name === 'string') names.add(item.name);
      if (Array.isArray(item.references)) {
        item.references.forEach((reference, refIndex) => {
          const ref = reference as Record<string, unknown>;
          if (typeof ref.target === 'string') {
            targets.push({ at: `${at}.references[${refIndex}]`, target: ref.target });
          }
        });
      }
      walk(item.containers, `${at}.containers`);
    });
  };

  walk(list, 'containers');
  for (const target of targets) {
    if (!names.has(target.target)) {
      fail(`${target.at}.target 引用了未声明的容器 ${target.target}`);
    }
  }
}

/** 解析 multiplicity：`0..*` / `0..8` / `1..4` / `3` → { min, max }（`*` 为 Infinity） */
export function parseMultiplicity(text: string): { min: number; max: number } {
  const [low, high] = text.split('..');
  const min = Number(low);
  if (high === undefined) return { min, max: min };
  return { min, max: high === '*' ? Number.POSITIVE_INFINITY : Number(high) };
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

/** 参数名归一化（camelCase / 点号 / 下划线视为等价）；生成器与契约共用 */
export function normalizeKeyName(name: string): string {
  return tokenize(name).join('_');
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
  moduleName: string,
  parameter: ContractParameter,
  value: unknown,
  issues: ProjectValidationIssue[],
  label = parameter.key
): void {
  const add = (code: string, message: string): void => {
    issues.push({ severity: 'error', code, module: moduleName, parameter: label, message });
  };

  if (!typeMatches(value, parameter.type)) {
    add('E_TYPE', `参数 ${label} 期望 ${parameter.type}，实际为 ${describe(value)}`);
    return;
  }
  if (
    parameter.type === 'enum' &&
    Array.isArray(parameter.values) &&
    !parameter.values.includes(value)
  ) {
    add(
      'E_ENUM',
      `参数 ${label} 取值 ${JSON.stringify(value)} 不在允许集合 ${JSON.stringify(parameter.values)}`
    );
    return;
  }
  if (parameter.type === 'array' && parameter.items) {
    const items = value as unknown[];
    const badIndex = items.findIndex(
      item => !typeMatches(item, parameter.items as ContractParameterType)
    );
    if (badIndex >= 0) {
      add('E_ITEMS', `参数 ${label}[${badIndex}] 期望 ${parameter.items}`);
    }
  }
  if (parameter.type === 'integer') {
    const numeric = value as number;
    if (parameter.min !== undefined && numeric < parameter.min) {
      add('E_RANGE', `参数 ${label} = ${numeric} 小于最小值 ${parameter.min}`);
    }
    if (parameter.max !== undefined && numeric > parameter.max) {
      add('E_RANGE', `参数 ${label} = ${numeric} 大于最大值 ${parameter.max}`);
    }
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// 容器实例解析
// ---------------------------------------------------------------------------

function buildContainerIndex(container: ContractContainer): ParameterIndex {
  const byAlias = new Map<string, ContractParameter>();
  const ambiguous = new Set<string>();
  for (const parameter of container.parameters) {
    const aliases = new Set<string>([tokenize(parameter.key).join('.')]);
    if (parameter.macro) aliases.add(tokenize(parameter.macro).join('.'));
    for (const alias of aliases) {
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

/** 容器实例字段 → 契约容器参数：去掉容器 name/key 前缀后按词元比对 */
function lookupContainerParameter(
  container: ContractContainer,
  index: ParameterIndex,
  projectName: string
): ContractParameter | undefined {
  const raw = tokenize(projectName);
  const candidates = new Set<string>([raw.join('.')]);
  for (const prefix of [container.name, container.key]) {
    const prefixTokens = tokenize(prefix);
    if (prefixTokens.length === 0 || raw.length <= prefixTokens.length) continue;
    if (prefixTokens.every((token, position) => raw[position] === token)) {
      candidates.add(raw.slice(prefixTokens.length).join('.'));
    }
  }
  const hits = new Set<ContractParameter>();
  for (const candidate of candidates) {
    if (index.ambiguous.has(candidate)) continue;
    const hit = index.byAlias.get(candidate);
    if (hit) hits.add(hit);
  }
  return hits.size === 1 ? [...hits][0] : undefined;
}

/** 工程容器名 → 契约同级容器（name/key 归一化后等价匹配） */
function findContractContainer(
  declared: ContractContainer[],
  projectName: string
): ContractContainer | undefined {
  const normalized = normalizeKeyName(projectName);
  return declared.find(
    container =>
      normalizeKeyName(container.name) === normalized ||
      normalizeKeyName(container.key) === normalized
  );
}

function resolveContainers(
  moduleName: string,
  declared: ContractContainer[],
  provided: ProjectContainerValues[],
  issues: ProjectValidationIssue[],
  label = ''
): ResolvedContainer[] {
  const add = (severity: 'error' | 'warning', code: string, at: string, message: string): void => {
    issues.push({ severity, code, module: moduleName, parameter: at, message });
  };
  const qualify = (name: string): string => (label ? `${label}.${name}` : name);

  const resolved: ResolvedContainer[] = [];
  const seen = new Set<string>();

  for (const projectContainer of provided) {
    const container = findContractContainer(declared, projectContainer.name);
    if (!container) {
      add(
        'error',
        'E_CONTAINER_UNKNOWN',
        qualify(projectContainer.name),
        `工程容器 ${qualify(projectContainer.name)} 未在契约中声明`
      );
      continue;
    }
    seen.add(container.name);

    const instances = projectContainer.instances;
    const { min, max } = parseMultiplicity(container.multiplicity);
    if (instances.length < min || instances.length > max) {
      add(
        'error',
        'E_CONTAINER_MULTIPLICITY',
        qualify(container.name),
        `容器 ${qualify(container.name)} 实例数 ${instances.length} 不满足 multiplicity ${container.multiplicity}`
      );
    }

    const index = buildContainerIndex(container);
    const defaults: Record<string, unknown> = {};
    for (const parameter of container.parameters) {
      defaults[parameter.key] = parameter.default;
    }

    const referenceIndex = new Map(
      (container.references ?? []).map(reference => [normalizeKeyName(reference.key), reference])
    );

    const uniqueKeys = container.unique ?? [];
    const uniqueSeen = new Map<string, Map<string, string>>(
      uniqueKeys.map(key => [key, new Map<string, string>()])
    );

    const resolvedInstances: ResolvedContainerInstance[] = instances.map(
      (instance, instanceIndex) => {
        const path = `${qualify(container.name)}.${instanceIndex}`;
        const at = path;
        const values: Record<string, unknown> = { ...defaults };
        const unknown: string[] = [];
        let providedParams = 0;
        for (const [name, value] of Object.entries(instance.values)) {
          const parameter = lookupContainerParameter(container, index, name);
          if (parameter) {
            checkValue(moduleName, parameter, value, issues, `${at}.${parameter.key}`);
            values[parameter.key] = value;
            providedParams += 1;
            continue;
          }
          const reference = referenceIndex.get(normalizeKeyName(name));
          if (reference) {
            values[reference.key] = value;
            continue;
          }
          unknown.push(name);
        }
        if (unknown.length > 0) {
          add(
            'warning',
            'W_CONTAINER_PARAM_UNKNOWN',
            at,
            `容器 ${at} 的以下参数未映射到契约，已忽略: ${unknown.join(', ')}`
          );
        }
        if (container.choice && providedParams > 1) {
          add(
            'error',
            'E_CHOICE_MULTIPLE',
            at,
            `容器 ${at} 是 CHOICE 容器，最多只能设置一个参数，实际设置了 ${providedParams} 个`
          );
        }
        for (const uniqueKey of uniqueKeys) {
          const seen = uniqueSeen.get(uniqueKey);
          if (!seen) continue;
          const value = values[uniqueKey];
          if (value === undefined) continue;
          const fingerprint = JSON.stringify(value);
          const previous = seen.get(fingerprint);
          if (previous !== undefined) {
            add(
              'error',
              'E_UNIQUE_VIOLATED',
              `${at}.${uniqueKey}`,
              `容器 ${container.name} 的 ${uniqueKey} 重复：${previous} 与 ${at} 取值相同（${fingerprint}）`
            );
            continue;
          }
          seen.set(fingerprint, at);
        }
        return {
          path,
          values,
          children: resolveContainers(
            moduleName,
            container.containers ?? [],
            instance.children ?? [],
            issues,
            at
          ),
        };
      }
    );

    resolved.push({ contract: container, instances: resolvedInstances });
  }

  for (const container of declared) {
    const { min } = parseMultiplicity(container.multiplicity);
    if (min > 0 && !seen.has(container.name)) {
      add(
        'error',
        'E_CONTAINER_MISSING',
        qualify(container.name),
        `契约要求容器 ${qualify(container.name)} 至少 ${min} 个实例，工程未提供`
      );
    }
  }

  return resolved;
}

/** 收集容器实例路径 → 容器名，用于引用目标校验 */
function validateReferences(
  moduleName: string,
  containers: ResolvedContainer[],
  issues: ProjectValidationIssue[]
): void {
  const targets = new Map<string, string>();
  const pending: Array<{ at: string; reference: ContractReference; value: unknown }> = [];

  const walk = (list: ResolvedContainer[]): void => {
    for (const resolved of list) {
      for (const instance of resolved.instances) {
        targets.set(instance.path, resolved.contract.name);
        for (const reference of resolved.contract.references ?? []) {
          const value = instance.values[reference.key];
          if (value !== undefined) {
            pending.push({ at: `${instance.path}.${reference.key}`, reference, value });
          }
        }
        walk(instance.children);
      }
    }
  };
  walk(containers);

  for (const item of pending) {
    const values = Array.isArray(item.value) ? item.value : [item.value];
    const { min, max } = parseMultiplicity(item.reference.multiplicity);
    if (values.length < min || values.length > max) {
      issues.push({
        severity: 'error',
        code: 'E_REFERENCE_MULTIPLICITY',
        module: moduleName,
        parameter: item.at,
        message: `引用 ${item.at} 的数量 ${values.length} 不满足 multiplicity ${item.reference.multiplicity}`,
      });
    }
    for (const value of values) {
      if (typeof value !== 'string') {
        issues.push({
          severity: 'error',
          code: 'E_REFERENCE_TYPE',
          module: moduleName,
          parameter: item.at,
          message: `引用 ${item.at} 的值必须是实例路径字符串，实际为 ${describe(value)}`,
        });
        continue;
      }
      const targetName = targets.get(value);
      if (!targetName) {
        issues.push({
          severity: 'error',
          code: 'E_REFERENCE_UNKNOWN',
          module: moduleName,
          parameter: item.at,
          message: `引用 ${item.at} 指向不存在的实例路径 ${value}（应形如 AdcGroup.0.AdcChannel.1）`,
        });
        continue;
      }
      if (targetName !== item.reference.target) {
        issues.push({
          severity: 'error',
          code: 'E_REFERENCE_TARGET',
          module: moduleName,
          parameter: item.at,
          message: `引用 ${item.at} 目标为 ${targetName}，契约要求 ${item.reference.target}`,
        });
      }
    }
  }
}

/** 容器实例路径 → 生成的 C 对象地址表达式（任意嵌套深度） */
export function referenceTargetCName(path: string): string | null {
  const segments = path.split('.');
  if (segments.length < 2 || segments.length % 2 !== 0) return null;
  if (segments.length === 2) {
    return `&${segments[0]}_Instance_${segments[1]}`;
  }
  // 子容器实例数组名为完整父链 + 容器名 + `_Instances`
  const arrayName = `${segments.slice(0, -1).join('_')}_Instances`;
  return `&${arrayName}[${segments[segments.length - 1]}]`;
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

    // 工程里以"对象数组"表达的实例表（如 Os.tasks），只要契约声明了同名容器，
    // 就按容器实例校验，而不是当成未映射参数丢弃。
    const implicitContainers: ProjectContainerValues[] = [];
    const flatValues: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(module.values)) {
      const items = Array.isArray(value) ? (value as unknown[]) : undefined;
      const container = items
        ? findContractContainer(contract.containers ?? [], name)
        : undefined;
      if (container && items && items.every(isPlainObject)) {
        implicitContainers.push({
          name: container.name,
          instances: items.map(item => ({ values: item as Record<string, unknown> })),
        });
        continue;
      }
      flatValues[name] = value;
    }

    const unresolved: string[] = [];
    for (const [name, value] of Object.entries(flatValues)) {
      const parameter = lookupParameter(contract, index, name);
      if (!parameter) {
        unresolved.push(name);
        continue;
      }
      checkValue(module.name, parameter, value, issues);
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

    const containers = resolveContainers(
      module.name,
      contract.containers ?? [],
      [...(module.containers ?? []), ...implicitContainers],
      issues
    );
    validateReferences(module.name, containers, issues);
    resolved.push({ name: module.name, contract, values, unresolved, containers });
  }

  const errors = issues.filter(issue => issue.severity === 'error').map(formatIssue);
  const warnings = issues.filter(issue => issue.severity !== 'error').map(formatIssue);
  return { ok: errors.length === 0, errors, warnings, issues, modules: resolved };
}

function formatIssue(issue: ProjectValidationIssue): string {
  const location = issue.parameter ? `${issue.module}.${issue.parameter}` : issue.module;
  return `[${issue.code}] ${location}: ${issue.message}`;
}
