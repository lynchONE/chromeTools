# 项目 AI 协作规则（适用于所有 AI 编程助手）

本仓库是一个 Chrome Manifest V3 扩展项目（内置固定扩展 ID 与一键热更新能力）。**任何 AI 助手在本仓库修改代码时，必须严格遵守以下规则：**

## 1. 扩展版本号强制递增规则（触发热更新的关键）
- **凡修改了扩展运行期文件**（包括但不限于根目录 `*.js`、`*.css`、`*.html`、`manifest.json`、`icons/*`、`updater/*`），在本次任务完成前**必须递增 `manifest.json` 中的 `version` 字段**，否则用户端的热更新检查无法识别新版本。
- **版本递增标准（语义化版本 `MAJOR.MINOR.PATCH`）**：
  - 缺陷修复、样式微调、细节优化 → 递增补丁位（如 `1.15.0` → `1.15.1`），推荐执行：`node scripts/bump-version.cjs patch`
  - 新增功能或重要能力扩展 → 递增次版本位（如 `1.15.1` → `1.16.0`），推荐执行：`node scripts/bump-version.cjs minor`
  - 重大架构或破坏性变更 → 递增主版本位（如 `1.16.0` → `2.0.0`），推荐执行：`node scripts/bump-version.cjs major`
- **豁免条件**：如果本次改动**仅涉及**文档、测试、AI 规则或辅助脚本（`README.md`、`doc/*`、`tests/*`、`AGENTS.md`、`CLAUDE.md`、`.cursor/*`、`.github/*`、`.githooks/*`、`scripts/*`），**无需**递增 `manifest.json` 的 `version`。
- **同一次任务只递增一次**：若一次任务中已按本次改动递增过版本号（当前 `manifest.json` 的 `version` 已高于 `HEAD` 中的版本），不要反复叠加递增。
- **Git 提交兜底**：本仓库已配置 `.githooks/pre-commit`；如果提交扩展代码时忘记递增版本，钩子会自动将补丁位 `+1` 并同步暂存。

## 2. 热更新与扩展 ID 安全红线
- **严禁删除或改动 `manifest.json` 中的 `"key"` 字段**，它用于固定扩展 ID（`didapcllkbckpgjeogbhnibhkfhaphdp`），改动会导致已安装的本地热更新助手失效并重置用户本地配置。
- `updater/` 中的原生宿主脚本不得放宽下载来源白名单（仅允许固定仓库 `lynchONE/chromeTools` 的 `master` 分支或合法 Release Tag），也不得移除 Zip Slip 校验与 `.git` 保护。

## 3. 语言与文档规范
- 所有面向用户的界面提示、状态文案、错误提示及文档说明一律使用**中文**。
- 完成代码实现与验证后，将功能总结更新到 `README.md`（不新建零散总结文档），并将阶段进展记录在 `doc/progress.md`。
- 修改 JS 文件后须通过 `node --check` 语法校验并运行对应的 `tests/*.cjs` 单元测试。
