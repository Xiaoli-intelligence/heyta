export function guideKey(input: {
  key: string;
  editing: boolean;
  modified: boolean;
  composing: boolean;
  repeat: boolean;
  prevented: boolean;
  interactive: boolean;
}): 'dismiss' | 'back' | 'next' | 'ignore' {
  if (input.prevented || input.repeat || input.composing || input.modified) return 'ignore';
  if (input.key === 'Escape') return 'dismiss';
  if (input.editing) return 'ignore';
  if (input.key === 'ArrowLeft') return 'back';
  if (input.key === 'ArrowRight' && !input.interactive) return 'next';
  return 'ignore';
}

export function focusNext(index: number, count: number, backward: boolean): number {
  const size = Number.isFinite(count) ? Math.trunc(count) : 0;
  if (size <= 0) return -1;
  const current = Number.isInteger(index) && index >= -1 && index < size ? index : -1;
  if (backward) return current === -1 ? size - 1 : (current - 1 + size) % size;
  return current === -1 ? 0 : (current + 1) % size;
}
