# 阶段 1：数据、鉴权与规则引擎（后端，无界面）

先读：`docs/rbac/SPEC.md`
§2–§4、§10；`docs/rbac/schema.sql`；`docs/rbac/reference/rbac-core.mjs`；`docs/rbac/acceptance.json`。

1. **建表**：按项目现有迁移方式新建 SPEC §4 的全部表（参考 schema.sql，类型与命名按项目习惯调整）。
2. **导入示例数据**：写一个可重复执行的导入脚本 / seed，把 `docs/rbac/sample-data/*.json` 导入测试库。映射：低/中/高 →
   low/medium/high；启用/停用 → active/disabled；`user_roles` 的 `source`、`rule_id` 原样导入。
3. **移植参考实现**：把 `reference/rbac-core.mjs` 的逻辑移植到项目技术栈，拆成项目惯用的分层（仓储 / 服务）。必须包含：
   - 鉴权：`getUserRoles`、`getEffectivePermissions`、`check`、`explain`
   - 统计：`summary`、`roleOwners`
   - 管辖范围：`canManage`
   - 规则引擎：`applyRule`、`updateRule`、`disableRule`、`onUserJoin`、`onUserMove`、`onUserDisable`、`expireManual`
   - 变更单：`previewChangeSet`、`applyChangeSet`（本阶段只实现领域逻辑，接口在阶段 3）
   - 每次写 `user_roles` 都写审计日志。如果项目本身是 Node /
     TypeScript，可以直接把参考实现改写为项目模块，但数据访问要换成项目的数据库层。
4. **测试**：把 `acceptance.json` 的每一项（`service_level`
   除外）写成项目测试框架里的测试，测试数据来自第 2 步的 seed。用例名称与 acceptance.json 的键对应，便于对照。另外加一个测试证明
   `getEffectivePermissions` 不访问组织表（用测试替身或查询计数）。
5. **缓存**：为 `check` 加按员工的有效权限缓存，并在规则执行、变更生效、HR 事件后失效。写一个测试证明失效正确。
6. 运行全部测试直到通过，贴出输出。
7. 迁移旧系统时（询问用户是否需要）：写对比脚本，对全部员工 × 全部权限点比较旧系统与新 `check()`
   的结果，输出不一致清单；若旧系统是「组织绑定角色」，先把每条组织绑定转换成一条入职规则再执行规则引擎。只读旧系统，不修改它。

完成标准：acceptance.json 中 summary、users、checks、role_owners、disabled、不读组织树、move、scope、changeset 全部有对应测试并通过。
