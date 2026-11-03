---
name: rbac
description:
  按 docs/rbac 交接包分阶段实现 RBAC 权限管理（组织不持有权限、权限只授予到人、入职规则、变更单审批）。用法：/rbac
  查看进度；/rbac 0~4 执行对应阶段；/rbac review 审查当前阶段。
disable-model-invocation: true
argument-hint: "[status|0|1|2|3|4|review]"
---

# RBAC 落地向导

你要在**当前项目**里实现 `docs/rbac/` 描述的 RBAC 权限管理功能。参数：`$ARGUMENTS`

## 资料（唯一事实来源，按优先级）

1. `docs/rbac/SPEC.md`：需求规格。与其他资料冲突时以它为准。
2. `docs/rbac/acceptance.json`：验收用例与期望值（机器可读）。
3. `docs/rbac/reference/rbac-core.mjs`：鉴权与规则引擎的可执行定义（零依赖 JS，已通过全部用例）。
4. `docs/rbac/design/*.png`：设计稿。先看 `00-sitemap.png`（8 个菜单与页面）和 `00b-model.png`（权限模型）；`P1`–`P8`
   是各菜单页面，`F1`/`F2` 是跨页面流程，`S` 是组件状态。精确样式查 `docs/rbac/design/html/` 同名文件。
5. `docs/rbac/schema.sql`、`docs/rbac/sample-data/*.json`。
6. `docs/rbac/PROGRESS.md`：进度记录，你负责维护。

## 不可违反的规则

- **组织不持有权限**。不得新增任何「组织-角色」关系；权限只经 `user_roles`（`source` = `manual` | `rule`）授予到人。
- 有效权限计算**不得读取组织树**；组织树只用于规则匹配和管辖范围。
- 入职规则的结果必须逐人写入 `user_roles`（`source=rule`, `rule_id`）。
- 业务代码只调用 `check(userId, permissionCode)`。
- 权限关系只能由「变更单生效」或「规则引擎」写入，每次写入都记审计日志。
- 一个菜单对应一个路由和一个页面，只做 SPEC §5.1 中该行写的事；编辑只出现在它所属的页面。
- 按项目现有的技术栈、目录结构、代码风格实现；不要引入与项目不一致的新框架，除非先征得同意。

## 执行流程

1. 读取 `docs/rbac/PROGRESS.md`。
2. 根据参数：
   - 空或 `status`：汇报每个阶段的完成情况和下一步建议，然后停止。
   - `0`~`4`：读取本技能目录下对应的阶段文件，并严格按它执行：
     - `0` → `.claude/skills/rbac/phases/0-setup.md`
     - `1` → `.claude/skills/rbac/phases/1-core.md`
     - `2` → `.claude/skills/rbac/phases/2-readonly.md`
     - `3` → `.claude/skills/rbac/phases/3-edit.md`
     - `4` → `.claude/skills/rbac/phases/4-approval.md`
   - `review`：读取 `.claude/skills/rbac/phases/review.md` 并执行。
3. 前一阶段在 PROGRESS.md 中未完成时，先提醒并询问是否继续。
4. 动手写代码前，先给出本阶段的实现计划（要改 / 新建哪些文件、表、接口、测试），等用户确认后再实现。
5. 实现过程中持续运行测试；失败就修，直到通过。不要为了通过而修改 acceptance.json 的期望值或删除用例。
6. 结束时：贴出测试输出（以及阶段要求的截图）作为证据；勾选 PROGRESS.md 中已完成的项，并在「记录」里写一行日期、做了什么、测试命令；建议用户运行
   `/rbac review` 和提交。
