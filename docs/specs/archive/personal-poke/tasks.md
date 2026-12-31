# 执行与验证 1.0.0
1. server/tests/integration 新增本地双端测量，先跑现状。server/tests/websocket-connection.service.spec.ts 锁定连续输入、调度取消和多写者。
2. 修改 server/src/sync/services/websocket-connection.service.ts 和 server/PROVENANCE.md，回归通知与同一双端测量。
3. 在 packages/app-host 的 auto-sync 单测先证实漏推，接入共享调度器和 Web、移动端生命周期，验证退避、前后台和退出。执行各包 vitest run 与类型检查，将方式写进自动同步恢复计划。
