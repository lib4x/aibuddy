# RBAC 权限管理（由项目 CLAUDE.md 通过 @docs/rbac/CLAUDE.rbac.md 引入）

- 实现 RBAC 时使用 `/rbac` 命令；需求唯一来源是 `docs/rbac/SPEC.md`，验收以 `docs/rbac/acceptance.json` 为准，进度记在
  `docs/rbac/PROGRESS.md`
- IMPORTANT：组织不持有权限。权限只经 `user_roles`（source = manual | rule）授予到人；不得新增任何「组织-角色」关系
- IMPORTANT：业务代码只能调用 `check(userId, permissionCode)`；有效权限计算不得读取组织树
- 入职规则的结果逐人写入 `user_roles`（source=rule, rule_id）；调部门、停用、到期由规则引擎处理并写审计日志
- 权限关系只能通过「变更单生效」或「规则引擎」写入，其他代码不得直接改关系表
- 不得为了通过测试修改 `acceptance.json` 的期望值
- 一个菜单 = 一个路由 = 一个页面，只做 SPEC §5.1 中该行写的事；菜单与页面对应见 docs/rbac/design/00-sitemap.png
- 测试命令：<在阶段 0 中替换为本项目的测试命令>
