/**
 * 公开仓库结构 smoke 测试（不依赖作者本机夹具，可在任意机器 / CI 运行）。
 * 覆盖：包契约、入口语法、组合树引用、客户端 bundle id、随包技能与规则、内部路径泄漏、运行时导出。
 * 运行：node test/public-smoke.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

let passed = 0
let failed = 0
const failures = []
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  PASS  ${name}${detail ? ` -> ${detail}` : ''}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`  FAIL  ${name}${detail ? ` -> ${detail}` : ''}`)
  }
}
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const exists = (rel) => fs.existsSync(path.join(root, rel))

console.log('\n[1] 包契约')
const pkg = JSON.parse(read('package.json'))
check('包名 dsh-plugin-ai-drama', pkg.name === 'dsh-plugin-ai-drama', pkg.name)
check('版本为 SemVer', /^\d+\.\d+\.\d+$/.test(String(pkg.version)), pkg.version)
check('license = MIT', pkg.license === 'MIT', String(pkg.license))
check('未声明 private', pkg.private !== true)
check('dsh.manifestVersion = 1', pkg.dsh && pkg.dsh.manifestVersion === 1)
check('dsh.bundle.patch 为数组', Array.isArray(pkg.dsh?.bundle?.patch) && pkg.dsh.bundle.patch.length >= 2, JSON.stringify(pkg.dsh?.bundle?.patch))
for (const patch of pkg.dsh?.bundle?.patch || []) {
  const rel = String(patch).replace(/^\.\//, '')
  check(`补丁文件存在：${rel}`, exists(rel))
}
check('客户端面 platform = web', pkg.dsh?.client?.platform === 'web', String(pkg.dsh?.client?.platform))
check('client.inject 含布局与侧栏', Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.length >= 2, JSON.stringify(pkg.dsh?.client?.inject))
check('Node engines 已声明', typeof pkg.engines?.node === 'string', String(pkg.engines?.node))
check('DSH 0.4 RC 范围与所有 DSH peer 一致', pkg.engines.dsh.includes('^0.4.0-rc.1') &&
  Object.entries(pkg.peerDependencies).every(([name, range]) => !name.startsWith('@deepseek-ai/dsh-') || range === pkg.engines.dsh))
check('官方包走 peerDependencies', pkg.peerDependencies?.['@deepseek-ai/dsh-skill-filesystem'] !== undefined && Object.keys(pkg.dependencies || {}).length === 0)

console.log('\n[2] 入口与语法')
for (const entry of ['index.js', 'client.js', 'preset.js']) {
  check(`${entry} 存在`, exists(entry))
  const result = spawnSync(process.execPath, ['--check', entry], { cwd: root, encoding: 'utf8' })
  check(`${entry} 语法检查`, result.status === 0, (result.stderr || '').slice(0, 160))
}
const indexMod = await import(pathToFileURL(path.join(root, 'index.js')).href)
check('index 导出 apply 函数', typeof indexMod.apply === 'function')
check('index 导出 METHODS 数组', Array.isArray(indexMod.METHODS) && indexMod.METHODS.length >= 60, String(indexMod.METHODS?.length))
check('index 导出 inject 数组', Array.isArray(indexMod.inject))
const toolsMod = await import(pathToFileURL(path.join(root, 'lib', 'tools.js')).href)
check('工具清单非空且含核心工具', Array.isArray(toolsMod.DRAMA_TOOL_NAMES) && toolsMod.DRAMA_TOOL_NAMES.includes('drama_export') && toolsMod.DRAMA_TOOL_NAMES.includes('drama_check_consistency'), String(toolsMod.DRAMA_TOOL_NAMES?.length))

const { listDataSources } = await import('../lib/sources.js')
const registry = {
  list: () => [{ defaultEnvironmentId: 'gone', path: here }, { defaultEnvironmentId: 'active', title: '新版', path: here }, { path: root }, { directory: here }],
  environments: { mainDirectory(id) {
    if (id !== 'active') throw new Error('Environment removed')
    return root
  } },
}
const { sources } = await listDataSources({ registry })
check('跳过失效环境、优先主目录并去重', sources.length === 2 && sources[0]?.path === root && sources[0].label === '新版')
check('兼容旧工作区目录字段', sources[1]?.path === here && sources[1].label === path.basename(here))

console.log('\n[3] 组合树引用')
const cordis = read('cordis.patch.yml')
check('cordis 补丁引用包名', cordis.includes(`'${pkg.name}'`), cordis.trim())
const preset = read('presets/drama.patch.yml')
check('预设引用 preset 入口', preset.includes(`'${pkg.name}/preset'`))
check('预设声明隔离服务 dramaMode', preset.includes('dramaMode: true'))
check('预设无 cwd 模板变量', !/\{\{\s*cwd\s*\}\}/.test(preset))
check('预设保留 model 模板变量', /\{\{\s*model\s*\}\}/.test(preset))
check('预设去掉 shell 类工具', !preset.includes('dsh-tool-pwsh') && !preset.includes('dsh-tool-bash'))

console.log('\n[4] 客户端 bundle')
const client = read('client.js')
check('客户端模块 id 为包名', client.includes(`id: '${pkg.name}'`))
check('客户端使用 __ModuleLoader__', client.includes('__ModuleLoader__'))
check('客户端无旧包名', !client.includes('@local/'))

console.log('\n[5] 随包技能与规则')
const skills = fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory())
check('随包技能数量 >= 10', skills.length >= 10, String(skills.length))
let skillWithHeader = 0
for (const skill of skills) {
  const skillMd = path.join(root, 'skills', skill.name, 'SKILL.md')
  const text = fs.existsSync(skillMd) ? fs.readFileSync(skillMd, 'utf8').replace(/^\uFEFF/, '') : ''
  if (text.startsWith('---') && text.includes(`name: ${skill.name}`)) skillWithHeader += 1
}
check('每个技能都有合法 SKILL.md 前置字段', skillWithHeader === skills.length, `${skillWithHeader}/${skills.length}`)
const rulesDir = path.join(root, 'presets', 'rules')
const rules = fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).filter((name) => name.endsWith('.json')) : []
check('判据规则文件 >= 5 且均为合法 JSON', rules.length >= 5 && rules.every((name) => {
  try { JSON.parse(fs.readFileSync(path.join(rulesDir, name), 'utf8')); return true } catch { return false }
}), String(rules.length))

console.log('\n[6] 内部路径 / 旧包名泄漏检查')
const needles = ['@local/dsh-ai-drama', '@Harness-workspace', 'aigc-workspace', 'C:\\\\Users\\\\Administrator', 'C:/Users/Administrator']
const offenders = []
const scanTargets = ['index.js', 'client.js', 'preset.js', 'cordis.patch.yml', 'package.json', 'README.md', 'CHANGELOG.md']
const walk = (relDir) => {
  for (const entry of fs.readdirSync(path.join(root, relDir), { withFileTypes: true })) {
    const rel = path.posix.join(relDir, entry.name)
    if (entry.isDirectory()) { walk(rel); continue }
    if (!/\.(js|mjs|json|yml|md)$/.test(entry.name)) continue
    scanTargets.push(rel)
  }
}
for (const dir of ['lib', 'presets', 'skills']) walk(dir)
for (const rel of scanTargets) {
  if (!exists(rel)) continue
  const text = read(rel)
  for (const needle of needles) if (text.includes(needle)) offenders.push(`${rel} :: ${needle}`)
}
check('产物中无内部路径 / 旧包名', offenders.length === 0, offenders.slice(0, 5).join('; '))

console.log('\n[7] 文档文件')
for (const doc of ['README.md', 'LICENSE', 'CHANGELOG.md', 'CONTRIBUTING.md']) check(`${doc} 存在`, exists(doc))

console.log('\n[8] 同一原生会话释放与恢复')
{
  const { apply } = await import('../index.js')
  let current, host
  const events = {}, agents = { list: () => current ? [current] : [], roots: () => current?.child ? [] : [current], get: id => current?.id === id ? current : undefined }
  apply({ provide(k, v) { if (k === 'aiDramaHost') host = v }, effect() {}, inject(keys, init) {
    if (keys.includes('agents')) init({ agents, on(k, fn) { events[k] = fn }, effect() {} })
  } }, { assetGenerationBackground: false })
  const start = (mode = 'drama', child = false) => {
    const registered = new Map(), denied = new Set()
    current = { id: 'relay-dm-test-member-1-main', child, registered, denied, session: { header: { agentPreset: mode } }, ctx: {
      agents, agentPresets: { serviceFor: () => ({ mode }) }, tools: {
        register(t) { if (registered.has(t.name)) throw Error('重复挂载'); registered.set(t.name,t); return () => registered.delete(t.name) },
        restrict({deny}) { deny.forEach(n => denied.add(n)); return () => denied.clear() },
      },
    } }
    events['agent/created']({agent:current});return current
  }
  const required = ['drama_list_projects','drama_create_project','drama_get_project','drama_save_contract','drama_save_world','drama_get_progress','drama_check_consistency']
  const ready = a => required.every(n => a.registered.has(n)) && a.registered.size === host.diagnostics().toolCount
  const first = start();check('首次注册完整工具',ready(first))
  first.registered.clear();current=undefined;events['agent/disposed']({agent:first})
  check('实例释放后清空注册状态',host.diagnostics().attachedAgents.length===0)
  const second=start();host.refresh();check('相同 ID 恢复后重新挂载且扫描幂等',ready(second))
  const third=start();events['agent/disposed']({agent:second})
  check('缺失或迟到的旧释放事件不影响新实例',ready(third)&&!second.registered.size)
  const child=start('drama',true);check('子代理仍受限制',!child.registered.size&&required.every(n=>child.denied.has(n)))
  check('普通模式不挂短剧工具',!start('standard').registered.size)
}
console.log(`\n结果：${passed} passed, ${failed} failed`)
if (failed) {
  console.log('失败项：')
  for (const item of failures) console.log(`  - ${item}`)
}
process.exit(failed === 0 ? 0 : 1)
