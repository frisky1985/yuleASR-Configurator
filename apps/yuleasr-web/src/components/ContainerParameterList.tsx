import { ConditionEvaluator, parseCondition } from '@yuletech/core/conditions';
import type { ModuleConfig } from '@yuletech/core/types';
import { ChevronRight, ChevronDown } from 'lucide-react';
import { useState, useMemo } from 'react';

import { ParameterEditor } from '@/components/ParameterEditor';
import { cn } from '@/lib/utils';
import type { ConfigContainer, ConfigParameter, ConfigReference } from '@/types/config';

interface ContainerParameterListProps {
  container: ConfigContainer;
  level?: number;
  onParamChange: (name: string, value: unknown) => void;
  /** Fix 17: 条件引擎求值用的 ModuleConfig[]（core 约定 module.param 寻址）。缺省时 condition 不生效（向后兼容） */
  moduleConfigs?: ModuleConfig[];
  /**
   * 引用参数的可选实例路径（如 ['DemOperationCycle.0']）。
   * 传入时引用渲染为下拉框；缺省时只读展示引用值（向后兼容）。
   */
  referenceCandidates?: string[];
}

/** Fix 17: 用 core 条件引擎求值容器 condition，fails-closed（解析失败按隐藏处理）。 */
function useConditionVisible(
  condition: string | undefined,
  moduleConfigs: ModuleConfig[] | undefined
): boolean {
  const evaluator = useMemo(() => new ConditionEvaluator(), []);
  return useMemo(() => {
    if (!condition) return true;
    try {
      const ast = parseCondition(condition);
      return evaluator.evaluate(ast, moduleConfigs ?? []);
    } catch (err) {
      console.warn(`[ContainerParameterList] 条件表达式解析失败，按不可见处理: ${condition}`, err);
      return false;
    }
  }, [condition, moduleConfigs, evaluator]);
}

// ─── 契约元模型标记（CHOICE / references / postBuild） ─────────────────

/** 契约标记小徽标（沿用 ParameterEditor 的类型徽标样式风格） */
const contractBadgeClass = 'text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0';

function PostBuildBadge() {
  return (
    <span
      className={cn(
        contractBadgeClass,
        'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300'
      )}
      title="该参数属于 PostBuild 可修改项（AUTOSAR VariantPostBuild）"
    >
      Post-Build 可改
    </span>
  );
}

function ChoiceBadge() {
  return (
    <span
      className={cn(
        contractBadgeClass,
        'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300'
      )}
      title="CHOICE 容器：同一容器实例同一时刻只应配置一个参数"
    >
      CHOICE
    </span>
  );
}

/** 参数是否被设为非默认值（缺 defaultValue 时无法判定，按默认处理） */
function isNonDefault(parameter: ConfigParameter): boolean {
  return parameter.defaultValue !== undefined && parameter.value !== parameter.defaultValue;
}

/** 一个引用参数行：「名字 → 目标类型」+ 值（候选存在时可下拉选择实例路径） */
function ReferenceRow({
  reference,
  referenceCandidates,
}: {
  reference: ConfigReference;
  referenceCandidates?: string[];
}) {
  const [selected, setSelected] = useState(reference.value ?? '');
  const selectable = (referenceCandidates?.length ?? 0) > 0;

  return (
    <div className="flex items-center gap-1.5 text-xs">
      <span className="font-medium text-app-text-primary">{reference.name}</span>
      <span className="text-app-text-tertiary">→</span>
      <span className="text-app-text-primary">{reference.target}</span>
      {selectable ? (
        <select
          value={selected}
          onChange={event => setSelected(event.target.value)}
          aria-label={`${reference.name} 引用实例`}
          className="ml-auto px-1.5 py-0.5 rounded border border-app-border-primary bg-app-bg-primary text-xs text-app-text-primary focus:outline-none focus:ring-1 focus:ring-primary-500"
        >
          <option value="">(未设置)</option>
          {referenceCandidates?.map(candidate => (
            <option key={candidate} value={candidate}>
              {candidate}
            </option>
          ))}
        </select>
      ) : (
        <span className="ml-auto font-mono text-app-text-tertiary">{reference.value || '—'}</span>
      )}
    </div>
  );
}

/** 容器的契约告警/引用区：CHOICE 多值告警 + 引用列表 */
function ContainerContractNotice({
  container,
  referenceCandidates,
}: {
  container: ConfigContainer;
  referenceCandidates?: string[];
}) {
  const references = container.references ?? [];
  const nonDefaultCount = container.parameters.filter(isNonDefault).length;
  const showChoiceWarning = container.choice === true && nonDefaultCount > 1;

  if (!showChoiceWarning && references.length === 0) return null;

  return (
    <div className="px-2 pt-1.5 space-y-1">
      {showChoiceWarning && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          CHOICE 容器 {container.displayName || container.name} 有 {nonDefaultCount}{' '}
          个参数被设为非默认值：同一时刻只应配置一个参数
        </p>
      )}
      {references.map(reference => (
        <ReferenceRow
          key={reference.name}
          reference={reference}
          referenceCandidates={referenceCandidates}
        />
      ))}
    </div>
  );
}

/** 参数编辑行（postBuild 参数在名称行右侧挂「Post-Build 可改」徽标） */
function ParameterRow({
  parameter,
  onParamChange,
  moduleConfigs,
}: {
  parameter: ConfigParameter;
  onParamChange: (name: string, value: unknown) => void;
  moduleConfigs?: ModuleConfig[];
}) {
  return (
    <div className="py-1.5">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <ParameterEditor
            parameter={parameter}
            onChange={value => onParamChange(parameter.name, value)}
            moduleConfigs={moduleConfigs}
          />
        </div>
        {parameter.postBuild === true && <PostBuildBadge />}
      </div>
    </div>
  );
}

export function ContainerParameterList({
  container,
  level = 0,
  onParamChange,
  moduleConfigs,
  referenceCandidates,
}: ContainerParameterListProps) {
  const visible = useConditionVisible(container.condition, moduleConfigs);
  const hasSubContainers = (container.subContainers?.length ?? 0) > 0;
  const hasParams = container.parameters.length > 0;
  const hasReferences = (container.references?.length ?? 0) > 0;

  if (!visible) {
    // 容器整体隐藏（含直接参数与子容器）
    return null;
  }

  if (!hasParams && !hasSubContainers && !hasReferences) {
    return (
      <p className="text-xs text-app-text-tertiary italic px-2 py-1">
        No parameters in {container.displayName || container.name}
      </p>
    );
  }

  return (
    <div className={cn(level > 0 && 'ml-4 border-l-2 border-app-border-primary pl-3')}>
      {/* 契约标记：CHOICE 徽标 + 多值告警 + 引用行 */}
      {container.choice === true && (
        <div className="px-2 pt-1.5">
          <ChoiceBadge />
        </div>
      )}
      <ContainerContractNotice container={container} referenceCandidates={referenceCandidates} />

      {/* Direct parameters of this container */}
      {container.parameters.map(param => (
        <ParameterRow
          key={param.id}
          parameter={param}
          onParamChange={onParamChange}
          moduleConfigs={moduleConfigs}
        />
      ))}

      {/* Sub-containers - recursively render */}
      {container.subContainers?.map(sub => (
        <SubContainerGroup
          key={sub.id}
          container={sub}
          level={level + 1}
          onParamChange={onParamChange}
          moduleConfigs={moduleConfigs}
          referenceCandidates={referenceCandidates}
        />
      ))}
    </div>
  );
}

interface SubContainerGroupProps {
  container: ConfigContainer;
  level: number;
  onParamChange: (name: string, value: unknown) => void;
  moduleConfigs?: ModuleConfig[];
  referenceCandidates?: string[];
}

function SubContainerGroup({
  container,
  level,
  onParamChange,
  moduleConfigs,
  referenceCandidates,
}: SubContainerGroupProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const visible = useConditionVisible(container.condition, moduleConfigs);

  if (!visible) {
    // 子容器整体隐藏（含头部与内容）
    return null;
  }

  return (
    <div className="mt-2">
      {/* Clickable sub-container header */}
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center gap-1.5 w-full text-left py-1.5 px-2 rounded hover:bg-app-bg-secondary transition-colors text-xs font-medium text-app-text-primary"
      >
        {isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-app-text-tertiary flex-shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-app-text-tertiary flex-shrink-0" />
        )}
        <span>{container.displayName || container.name}</span>
        <span className="text-app-text-tertiary font-normal">
          ({container.parameters.length} params)
        </span>
        {container.choice === true && <ChoiceBadge />}
      </button>

      {/* 契约告警与引用行（不放按钮内，避免交互元素嵌套） */}
      <ContainerContractNotice container={container} referenceCandidates={referenceCandidates} />

      {/* Expanded content */}
      {isExpanded && (
        <div className="ml-4 border-l-2 border-app-border-primary pl-3 mt-1">
          {container.parameters.length > 0 ? (
            container.parameters.map(param => (
              <ParameterRow
                key={param.id}
                parameter={param}
                onParamChange={onParamChange}
                moduleConfigs={moduleConfigs}
              />
            ))
          ) : (
            <p className="text-xs text-app-text-tertiary italic px-2 py-1">No parameters</p>
          )}

          {/* Nested sub-containers */}
          {container.subContainers?.map(sub => (
            <SubContainerGroup
              key={sub.id}
              container={sub}
              level={level + 1}
              onParamChange={onParamChange}
              moduleConfigs={moduleConfigs}
              referenceCandidates={referenceCandidates}
            />
          ))}
        </div>
      )}
    </div>
  );
}
