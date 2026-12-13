import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

it('Windows 独立窗口按设置目录顺序接受全部分区及兼容链接', () => {
  const menu = source('../src/App.tsx');
  const links = source('../src/lib/settings-deep-link.ts');
  const windows = source('../../desktop-windows/Heyta.Windows.Core/SettingsSurface.cs');
  const ids = Array.from(menu.matchAll(/\{ id: '(settings-group-[^']+)'/g), (m) => m[1]);
  const aliases = Array.from(links.matchAll(/^  '(settings-group-[^']+)':/gm), (m) => m[1]);
  const allowed = windows.split('KnownSections =')[1]?.split('];')[0] ?? '';
  expect(ids.length).toBeGreaterThan(0);
  expect(aliases.length).toBeGreaterThan(0);
  expect(Array.from(allowed.matchAll(/"(settings-group-[^"]+)"/g), (m) => m[1])).toEqual([
    ...ids,
    ...aliases,
  ]);
});
