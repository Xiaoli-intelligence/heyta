import { usePrivacyStore } from '../src/features/privacy/store.js';

/** 常规导航测试从已完成首次引导的本地设备开始。首启行为另测。 */
export function prepareReturningDevice(): void {
  localStorage.setItem('heyta.onboarded', '1');
  localStorage.setItem('privacy.consent', JSON.stringify({ decision: 'local-only', decidedAt: new Date().toISOString() }));
  usePrivacyStore.setState({ open: false, reason: 'first-launch', notPersisted: false });
}
