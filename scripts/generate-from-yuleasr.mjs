#!/usr/bin/env node
/**
 * yuleASR → yuleASR-Configurator headless bridge.
 *
 * 读取 yuleASR 工程配置（config/bsw_config.json 或 *.yuleasr.json）与模块配置契约
 * （config/contracts/*.contract.json），校验后驱动 @yuletech/core 生成：
 *   - Ecuc_<Module>*.{c,h}（link-time ECUC 配置对象，供 CMake 编译）
 *   - <module>_Cfg.h（pre-compile 宏头，来自契约）
 *   - manifest.json（工程/契约/产物 sha256，供构建门禁校验）
 *
 * 用法：
 *   npx -y tsx scripts/generate-from-yuleasr.mjs \
 *     --yuleasr /path/to/yuleASR --out /path/to/out \
 *     [--project FILE] [--contracts DIR] [--modules Can,Mcu,Port] \
 *     [--export-arxml FILE] [--check] [--strict]
 *
 * 退出码：0 成功；1 校验/生成失败或输出不确定；2 用法错误。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

import {
  arxmlToProject,
  projectToArxml,
} from '../packages/@yuletech/core/src/adapters/yuleasr-arxml-bridge.ts';
import {
  buildGenerationInputs,
  parseProjectDocument,
} from '../packages/@yuletech/core/src/adapters/yuleasr-project-exporter.ts';
import {
  parseModuleContract,
  validateProjectAgainstContracts,
} from '../packages/@yuletech/core/src/contracts/module-contract.ts';
import { generateContractHeader } from '../packages/@yuletech/core/src/generator/contract-header.ts';
import { EcucCodeGenerator } from '../packages/@yuletech/core/src/generator/ecuc-generator.ts';

const MANIFEST_VERSION = '1';

function usage(message) {
  if (message) console.error(`error: ${message}`);
  console.error(
    'usage: generate-from-yuleasr.mjs --yuleasr <dir> --out <dir> ' +
      '[--project <file.json|file.arxml>] [--contracts <dir>] [--modules a,b,c] ' +
      '[--export-arxml <file>] [--check] [--strict]'
  );
  process.exit(2);
}

function parseArgs(argv) {
  const args = {
    modules: null,
    check: false,
    strict: false,
    project: null,
    contracts: null,
    exportArxml: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) usage(`${flag} 缺少取值`);
      i += 1;
      return value;
    };
    switch (flag) {
      case '--yuleasr':
        args.yuleasr = next();
        break;
      case '--out':
        args.out = next();
        break;
      case '--project':
        args.project = next();
        break;
      case '--export-arxml':
        args.exportArxml = next();
        break;
      case '--contracts':
        args.contracts = next();
        break;
      case '--modules':
        args.modules = next()
          .split(',')
          .map(item => item.trim())
          .filter(Boolean);
        break;
      case '--check':
        args.check = true;
        break;
      case '--strict':
        args.strict = true;
        break;
      case '-h':
      case '--help':
        usage();
        break;
      default:
        usage(`未知参数 ${flag}`);
    }
  }
  if (!args.yuleasr) usage('缺少 --yuleasr');
  if (!args.out) usage('缺少 --out');
  return args;
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

/** 读取全部契约；任一份不合法即整体失败（fail-closed）。 */
function loadContracts(contractsDir) {
  const files = readdirSync(contractsDir)
    .filter(name => name.endsWith('.contract.json'))
    .sort();
  if (files.length === 0) {
    throw new Error(`${contractsDir} 下没有 *.contract.json`);
  }
  const contracts = [];
  const errors = [];
  for (const file of files) {
    const path = join(contractsDir, file);
    const content = readFileSync(path, 'utf8');
    let raw;
    try {
      raw = JSON.parse(content);
    } catch (error) {
      errors.push(`${file}: JSON 解析失败: ${error instanceof Error ? error.message : error}`);
      continue;
    }
    const parsed = parseModuleContract(raw, file);
    errors.push(...parsed.errors);
    if (!parsed.contract) continue;
    if (`${parsed.contract.module}.contract.json` !== file) {
      errors.push(`${file}: module=${parsed.contract.module} 与文件名不一致`);
      continue;
    }
    contracts.push({ file, contract: parsed.contract, sha256: sha256(content) });
  }
  if (errors.length > 0) {
    throw new Error(`契约校验失败:\n  ${errors.join('\n  ')}`);
  }
  return contracts;
}

/** 生成全部产物（内存），不做任何落盘，便于 --check 二次比对。 */
async function buildOutputs({ modules, inputs, contracts }) {
  const generator = new EcucCodeGenerator();
  const files = new Map();

  for (const moduleName of modules) {
    const result = await generator.generate(
      inputs.configs[moduleName],
      inputs.schemas[moduleName],
      {
        outputDir: '.',
        generateComments: true,
        deterministic: true,
        compiler: 'gcc',
      }
    );
    if (!result.success) {
      throw new Error(
        `[${moduleName}] ECUC 生成失败:\n  ${(result.errors ?? ['未知错误']).join('\n  ')}`
      );
    }
    for (const file of result.files) {
      files.set(basename(file.path), file.content);
    }
  }

  for (const { file, contract } of contracts) {
    // pre-compile 参数宏与配置对象的落位变体正交：
    // link-time / post-build 模块同样需要宏头（数组参数仍按生成器规则处理）。
    if (!modules.includes(contract.module)) continue;
    const resolved = inputs.resolved.get(contract.module);
    if (!resolved) continue;
    const header = generateContractHeader(contract, resolved.values, { contractSource: file });
    files.set(header.fileName, header.content);
  }

  return files;
}

function compareOutputs(first, second) {
  const drifted = [];
  for (const [name, content] of first) {
    const other = second.get(name);
    if (other === undefined) {
      drifted.push(`${name}（第二次生成缺失）`);
    } else if (other !== content) {
      drifted.push(`${name}（两次生成内容不一致）`);
    }
  }
  for (const name of second.keys()) {
    if (!first.has(name)) drifted.push(`${name}（两次生成文件集合不一致）`);
  }
  return drifted;
}

function writeManifest(outDir, { projectRelPath, projectSha, modules, contracts, files }) {
  const manifest = {
    manifestVersion: MANIFEST_VERSION,
    generator: {
      name: '@yuletech/core EcucCodeGenerator',
      deterministic: true,
    },
    project: { path: projectRelPath, sha256: projectSha },
    modules: [...modules].sort(),
    contracts: contracts
      .filter(entry => modules.includes(entry.contract.module))
      .sort((a, b) => a.file.localeCompare(b.file))
      .map(entry => ({
        module: entry.contract.module,
        file: entry.file,
        sha256: entry.sha256,
      })),
    artifacts: [...files.keys()]
      .sort()
      .map(name => ({ file: name, sha256: sha256(files.get(name)) })),
  };
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(outDir, 'manifest.json'), content, 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const yuleasrDir = resolve(args.yuleasr);
  const outDir = resolve(args.out);
  const contractsDir = resolve(args.contracts ?? join(yuleasrDir, 'config', 'contracts'));
  const projectPath = resolve(args.project ?? join(yuleasrDir, 'config', 'bsw_config.json'));

  if (!existsSync(contractsDir)) usage(`契约目录不存在: ${contractsDir}`);
  if (!existsSync(projectPath)) usage(`工程文件不存在: ${projectPath}`);

  const contractEntries = loadContracts(contractsDir);
  const contracts = contractEntries.map(entry => entry.contract);

  const projectContent = readFileSync(projectPath, 'utf8');
  let projectModules;
  try {
    projectModules = projectPath.endsWith('.arxml')
      ? arxmlToProject(projectContent, basename(projectPath))
      : parseProjectDocument(JSON.parse(projectContent), basename(projectPath));
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : error}`);
    return 1;
  }

  const requested =
    args.modules ?? projectModules.filter(m => m.enabled !== false).map(m => m.name);
  const selected = requested
    .map(name => projectModules.find(module => module.name === name))
    .filter(Boolean);

  const validation = validateProjectAgainstContracts(selected, contracts);
  for (const warning of validation.warnings) console.error(`warn: ${warning}`);
  for (const error of validation.errors) console.error(`error: ${error}`);
  if (!validation.ok) return 1;

  const missing = requested.filter(name => !selected.some(module => module.name === name));
  for (const name of missing)
    console.warn(`warn: [W_MODULE_ABSENT] 工程中不存在模块 ${name}，已跳过`);

  const modules = validation.modules.map(module => module.name);
  if (modules.length === 0) {
    console.error('error: 没有任何可生成的模块');
    return 1;
  }

  if (args.exportArxml) {
    writeFileSync(resolve(args.exportArxml), projectToArxml(validation.modules), 'utf8');
    console.log(`exported ARXML -> ${resolve(args.exportArxml)}`);
  }

  const inputs = buildGenerationInputs(validation.modules);
  inputs.resolved = new Map(validation.modules.map(module => [module.name, module]));

  let files;
  try {
    files = await buildOutputs({ modules, inputs, contracts: contractEntries });
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : error}`);
    return 1;
  }

  if (args.check) {
    const rerun = await buildOutputs({ modules, inputs, contracts: contractEntries });
    const drift = compareOutputs(files, rerun);
    if (drift.length > 0) {
      console.error(`error: [E_NONDETERMINISTIC] 输出不确定:\n  ${drift.join('\n  ')}`);
      return 1;
    }
  }

  const warningsAsErrors = args.strict && validation.warnings.length > 0;
  if (warningsAsErrors) {
    console.error('error: [E_STRICT] --strict 下 warning 视为失败');
    return 1;
  }

  mkdirSync(outDir, { recursive: true });
  for (const [name, content] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    writeFileSync(join(outDir, name), content, 'utf8');
  }
  writeManifest(outDir, {
    projectRelPath: relative(yuleasrDir, projectPath).split('\\').join('/'),
    projectSha: sha256(projectContent),
    modules,
    contracts: contractEntries,
    files,
  });

  const summary = [...files.keys()].sort().join(', ');
  console.log(
    `generated ${files.size} file(s) for [${modules.join(', ')}] -> ${outDir}\n  ${summary}\n  manifest.json`
  );
  return 0;
}

main()
  .then(code => process.exit(code))
  .catch(error => {
    console.error(`error: ${error instanceof Error ? error.stack : error}`);
    process.exit(1);
  });
