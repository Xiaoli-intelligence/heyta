/** 平台共用同一调度策略，移动端只注入生命周期与网络接线。 */
export {
  createAutoSyncScheduler,
  FAILURE_BACKOFF_MS,
  type AutoSyncScheduler,
  type TimerHandle,
} from '@heyta/app-host';
