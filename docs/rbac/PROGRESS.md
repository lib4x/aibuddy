# RBAC 落地进度

> 由 Claude Code 的 `/rbac` 维护。每完成一项打勾，并在「记录」追加一行。

## 阶段 0：接入与调查

- [ ] 参考实现测试通过（`node --test docs/rbac/reference/rbac-core.test.mjs`，11 项）
- [ ] CLAUDE.md 已引入 `@docs/rbac/CLAUDE.rbac.md`，测试命令已填写
- [ ] 项目调查总结（技术栈、复用、新建、冲突）
- [ ] SPEC §11 待决问题已列出并由用户确认

## 阶段 1：数据、鉴权与规则引擎

- [ ] 建表与迁移
- [ ] 示例数据 seed
- [ ] 鉴权（getUserRoles / getEffectivePermissions / check / explain）
- [ ] 统计与管辖范围（summary / roleOwners / canManage）
- [ ] 规则引擎（applyRule / updateRule / disableRule / onUserJoin / onUserMove / onUserDisable / expireManual）
- [ ] 变更单领域逻辑（previewChangeSet / applyChangeSet）
- [ ] acceptance.json 对应测试全部通过
- [ ] 鉴权缓存与失效
- [ ] （如需）旧系统对比

## 阶段 2：只读接口与页面

- [ ] SPEC §7 全部 GET 接口 + /rules/preview
- [ ] 导航框架：顶栏 + 四组八项导航，8 个菜单各有独立路由
- [ ] P1 概览
- [ ] P2 人员授权（员工详情、部门批量视图，只读）
- [ ] P3 入职规则（只读）
- [ ] P4 角色管理（详情、矩阵，只读）
- [ ] P5 权限点（只读）
- [ ] P6 权限查询（四个标签）
- [ ] P8 审计日志
- [ ] 截图与设计稿一致

## 阶段 3：草稿、编辑与提交

- [ ] 草稿 store 与预览
- [ ] 全局待提交变更栏与提交弹窗
- [ ] P2 编辑：手动授权、有效期、批量授权、保存为规则
- [ ] P3 编辑：规则抽屉、停用
- [ ] P4 编辑：新建 / 复制 / 停用角色、权限勾选、矩阵编辑
- [ ] P5 编辑：新建权限点、修改属性
- [ ] 草稿 / 预览 / 提交接口、冲突检测、管辖范围校验
- [ ] 测试通过（changeset 预览、冲突、管辖范围）

## 阶段 4：审批、审计与同步

- [ ] P7 变更单列表与审批详情
- [ ] 事务生效、审计、缓存失效、通知
- [ ] HR 同步回调（幂等）
- [ ] 到期与复核任务
- [ ] 审计查询
- [ ] 端到端测试通过
- [ ] 上线清单已给用户确认

## 记录

| 日期 | 阶段 | 做了什么 | 测试命令 / 结果 |
| ---- | ---- | -------- | --------------- |
