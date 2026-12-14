# GitHub Copilot 仓库指令

请始终遵守根目录 `AGENTS.md` 中的全部规范：
- 凡修改扩展运行期文件（根目录 `*.js`、`*.css`、`*.html`、`manifest.json`、`icons/*`、`updater/*`），任务完成前必须递增 `manifest.json` 的 `version`（可运行 `node scripts/bump-version.cjs patch|minor|major`）。
- 仅修改文档、测试或规则/辅助脚本时无需递增版本号。
- 严禁删除或改动 `manifest.json` 中的固定公钥 `key` 字段。
- 界面文案、错误提示及文档说明一律使用中文，并将实现总结更新到 `README.md`，阶段进展更新到 `doc/progress.md`。
