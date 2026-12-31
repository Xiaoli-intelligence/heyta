/** 落定 S。以 512 画布表示获选稿，横排加载点顺时针转为清单项目符号。 */
export const BRAND_MARK_CANVAS = 512;
export const BRAND_MARK_RADIUS = 114;

export interface BrandMarkTransform {
  scale: number;
  offset: number;
}

/** 铺满画布（不缩不放）。 */
export const BRAND_MARK_SAFE = { scale: 1, offset: 0 } as const;

/** PWA `maskable` 安全区：内容落在中心 80%（512*0.72，留边 72）。 */
export const BRAND_MARK_PWA_SAFE = { scale: 0.72, offset: 72 } as const;

/** Android 自适应图标安全区：中心 66dp/108dp ≈ 0.61，取 0.60 留余量。 */
export const BRAND_MARK_ANDROID_SAFE = { scale: 0.6, offset: (BRAND_MARK_CANVAS * (1 - 0.6)) / 2 } as const;

/** 原稿为 256 方格。行中心和横条长度同时决定静态图、启动动效和安全区。 */
const rows = [
  { y: 70, end: 212 },
  { y: 128, end: 201 },
  { y: 186, end: 168 },
] as const;
const dotX = 63;
const dotR = 17;
const start = 99;
const half = 13;
const curl = 24;

export interface GlyphElement {
  tag: 'circle' | 'path';
  accent: boolean;
  attrs: Record<string, string | number>;
}

export function brandMarkElements(t: BrandMarkTransform): GlyphElement[] {
  const at = (x: number) => t.offset + x * 2 * t.scale;
  const dots = rows.map(({ y }, i): GlyphElement => ({
    tag: 'circle', accent: i === rows.length - 1,
    attrs: { cx: at(dotX), cy: at(y), r: dotR * 2 * t.scale },
  }));
  const lines = rows.map(({ y, end }, i): GlyphElement => {
    const top = at(y - half);
    const bottom = at(y + half);
    const left = at(start);
    const right = at(end);
    return {
      tag: 'path', accent: i === rows.length - 1,
      attrs: { d: `M${left} ${bottom} Q${left} ${top} ${at(start + curl)} ${top} H${right} Q${right} ${bottom} ${at(end - curl)} ${bottom}Z` },
    };
  });
  return [...dots, ...lines];
}

/** 六个完整包围盒，曲线控制点也在横条的包围盒内。 */
export function brandMarkRects(t: BrandMarkTransform) {
  const rect = (x: number, y: number, width: number, height: number, rx = 0) => ({
    x: t.offset + x * 2 * t.scale, y: t.offset + y * 2 * t.scale,
    width: width * 2 * t.scale, height: height * 2 * t.scale, rx: rx * 2 * t.scale,
  });
  return [
    ...rows.map(({ y }) => rect(dotX - dotR, y - dotR, 2 * dotR, 2 * dotR, dotR)),
    ...rows.map(({ y, end }) => rect(start, y - half, end - start, 2 * half)),
  ];
}

/** 单色环境沿用前景色。 */
export function brandMarkGlyphMarkup(t: BrandMarkTransform, fill: string, accent = fill): string {
  return brandMarkElements(t)
    .map((el) => {
      const attrs = Object.entries(el.attrs)
        .map(([k, v]) => `${k}="${v}"`)
        .join(' ');
      return `<${el.tag} ${attrs} fill="${el.accent ? accent : fill}"/>`;
    })
    .join('\n    ');
}

export interface BrandMarkOptions extends BrandMarkTransform {
  /** 画布边长（px）。 */
  size: number;
  /** 底板圆角；`0` = 满幅方底（iOS / MSIX 贴图交给系统遮罩）。 */
  radius: number;
  /** 底板色（必须是 token 值，不要在这里写字面量）。 */
  background: string;
  /** 字形色。 */
  glyph: string;
  accent?: string;
}

/** 完整图标：底板 + 字形（圆点与横条）。 */
export function brandMarkSvg(opts: BrandMarkOptions): string {
  const glyph = brandMarkGlyphMarkup(opts, opts.glyph, opts.accent);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.size}" height="${opts.size}" viewBox="0 0 ${opts.size} ${opts.size}">
  <rect width="${opts.size}" height="${opts.size}" rx="${opts.radius}" fill="${opts.background}"/>
  <g>
    ${glyph}
  </g>
</svg>
`;
}

/** 只画字形（底透明）。自适应图标的 foreground / monochrome 层用它。 */
export function brandMarkGlyphSvg(size: number, t: BrandMarkTransform, glyph: string, accent = glyph): string {
  const markup = brandMarkGlyphMarkup(t, glyph, accent);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${BRAND_MARK_CANVAS} ${BRAND_MARK_CANVAS}">
  <g>
    ${markup}
  </g>
</svg>
`;
}

/** 圆底版（Android `roundIcon`）：圆形底板 + 安全区字形。 */
export function brandMarkCircleSvg(opts: BrandMarkOptions): string {
  const glyph = brandMarkGlyphMarkup(opts, opts.glyph, opts.accent);
  const r = opts.size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.size}" height="${opts.size}" viewBox="0 0 ${opts.size} ${opts.size}">
  <circle cx="${r}" cy="${r}" r="${r}" fill="${opts.background}"/>
  <g>
    ${glyph}
  </g>
</svg>
`;
}
