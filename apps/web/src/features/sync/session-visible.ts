/** 账号菜单、同步按钮、自动收集和共享入口按同一会话状态呈现。 */
export function hasSyncSession(baseUrl: string, token: string | undefined): boolean {
  return baseUrl.trim() !== '' && Boolean(token?.trim());
}
