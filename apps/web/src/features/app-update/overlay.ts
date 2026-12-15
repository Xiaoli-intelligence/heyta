/** 后台检查不能抢走用户正在编辑或操作的浮层。 */
export function canPresentUpdate(): boolean {
  if (document.hidden || document.querySelector('[aria-modal="true"], dialog[open], [role="menu"]')) return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return true;
  return !active.isContentEditable && !active.matches('textarea, select, [role="textbox"]')
    && !(active instanceof HTMLInputElement && active.value !== '');
}
