import { useMemo, useRef } from 'react';
import { motion } from 'motion/react';

import { useI18n, useLocale } from '@heyta/i18n/provider';

import { ArrowDown, Download } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { startCta } from '../lib/app-url.js';
import { pageById } from '../site/pages.js';
import { siteHref } from '../site/paths.js';
import { AppWindow } from '../mockup/AppWindow.js';
import { PlaybackButton, usePlayback, useSwipe } from './Playback.js';
import { Magnetic } from './Magnetic.js';
import {
  HERO_ENTRANCE_DELAY,
  maskedRevealVariants,
  revealVariants,
  staggerContainer,
  useMotionPreset,
  VIEWPORT,
} from '../lib/motion.js';

const previews = [
  ['tasks', 'landing.feature.tasks'],
  ['quadrant', 'landing.feature.quadrant'],
  ['habits', 'landing.feature.habits'],
  ['focus', 'landing.feature.focus'],
  ['timeline', 'web.shell.views.timeline'],
] as const;

/** 首屏独立播放。转场仅保留前后两景，滑动后从选中的视图重新计时。 */
function HeroPreview({ reduced }: { reduced: boolean }): React.JSX.Element {
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const { dragging, handlers } = useSwipe(true, direction => seek(active + direction));
  const { active, previous, meter, paused, setPaused, seek } = usePlayback<HTMLDivElement>(
    viewport, previews.length, 4, !reduced && !dragging,
  );
  const backwards = (active - previous + previews.length) % previews.length > previews.length / 2;
  return (
    <div className="lp-hero__player" ref={viewport} data-paused={paused || dragging}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        seek(active + (event.key === 'ArrowRight' ? 1 : -1));
      }}>
      <div className="lp-hero__card" {...handlers}
        data-direction={previous < 0 ? 'initial' : backwards ? 'back' : 'forward'}>
        {previews.map(([view], index) => {
          if (index !== active && (reduced || index !== previous)) return null;
          return (
            <div className="lp-hero__slide" key={view} aria-hidden={index !== active} data-view={view}>
              <AppWindow view={view} />
            </div>
          );
        })}
      </div>
      <div className="lp-hero__controls">
        <div className="lp-hero__chapters" ref={meter}>
          {previews.map(([view, label], index) => (
            <button key={view} type="button" aria-label={t(label)} onClick={() => seek(index)}
              aria-current={active === index ? 'step' : undefined}>
              <span>{t(label)}</span>
            </button>
          ))}
        </div>
        {!reduced && <PlaybackButton paused={paused} onToggle={() => setPaused(!paused)} />}
      </div>
    </div>
  );
}

export function Hero(): React.JSX.Element {
  const preset = useMotionPreset();
  const { t } = useI18n();

  const locale = useLocale();
  const start = startCta(locale);
  const download = siteHref(pageById('download'), locale);
  const copy = revealVariants(preset.reduced, preset.ui, '1rem');

  return (
    <section className="lp-hero" id="top">
      <motion.div
        className="lp-hero__copy"
        variants={staggerContainer(preset.reduced)}
        initial="hidden"
        animate="visible"
      >
        <motion.span className="lp-eyebrow" variants={copy}>
          {t('landing.hero.eyebrow')}
        </motion.span>

        {/*
          标题走遮罩式显现（maskedRevealVariants）：外层 h1 是裁剪槽，
          内层块从槽底升起 —— keynote 的"文字从缝里长出来"。
          h1 自身的 variants 是空壳，只为占住错峰序列的第二个节拍；
          视觉完全由内层承担（结构理由见 motion.ts 该函数的注释）。
        */}
        <motion.h1 className="lp-h1 lp-mask" variants={{ hidden: {}, visible: {} }}>
          <motion.span
            className="lp-mask__inner"
            variants={maskedRevealVariants(preset.reduced, preset.ui)}
          >
            {t('landing.hero.titleLead')}
            <em>{t('landing.hero.titleEmphasis')}</em>
          </motion.span>
        </motion.h1>

        <motion.p className="lp-lede" variants={copy}>
          {t('landing.hero.lede')}
        </motion.p>

        <motion.div className="lp-hero__ctas" variants={copy}>
          <Magnetic>
            <a className="lp-btn lp-btn--primary lp-btn--lg"
              href={start.external ? start.href : '#showcase'}
              rel={start.external ? 'noopener noreferrer' : undefined}>
              {t(start.external ? 'site.download.finder.web' : 'landing.hero.ctaShowcase')}
            </a>
          </Magnetic>
          <a className="lp-btn lp-btn--secondary lp-btn--lg" href={download}>
            <Download size={ICON_SIZE.sm} aria-hidden="true" />
            {t('site.nav.download')}
          </a>
        </motion.div>
        <motion.div className="lp-hero__links" variants={copy}>
          <a href="#sync"><ArrowDown size={ICON_SIZE.sm} aria-hidden="true" />{t('landing.story.link')}</a>
          {start.external && <a href="#showcase">{t('landing.story.try')}</a>}
        </motion.div>
      </motion.div>

      <div className="lp-hero__stage">
        <div className="lp-hero__glow" aria-hidden="true" />
        <svg className="lp-hero__orbits" viewBox="0 0 800 560" aria-hidden="true" fill="none">
          {[0, 1, 2].map(index => (
            <g key={index} transform={`rotate(${-17 + index * 6} 400 280)`}>
              <ellipse cx="400" cy="280" rx="465" ry="245" stroke="currentColor" opacity="0.16" />
              <ellipse className="lp-hero__spark" cx="400" cy="280" rx="465" ry="245"
                pathLength="100" stroke="currentColor" strokeLinecap="round"
                strokeWidth={index === 1 ? 7 : 4} strokeDasharray="0.1 99.9" strokeDashoffset={index * 33} />
            </g>
          ))}
        </svg>

        {/* 卡片只做一次轻微入场；它是产品证据，不应持续跟随指针漂移。 */}
        <motion.div
          className="lp-hero__enter"
          initial={preset.reduced ? { opacity: 0 } : { opacity: 0, y: '2rem', scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ ...preset.sheet, delay: preset.reduced ? 0 : HERO_ENTRANCE_DELAY }}
        >
          <HeroPreview reduced={preset.reduced} />
        </motion.div>
      </div>
    </section>
  );
}

/**
 * 事实条。**刻意不是 logo 墙。**
 *
 * taste skill 要求信任区用真实素材而不是文字伪装 —— 但这个项目还没有
 * 任何客户或合作方，编一排 logo 就是造假。所以这里放的是**可核实的事实**，
 * 每一条都能在仓库里查到出处。
 *
 * 数据挪进组件内是文案迁移的硬要求（模块级拿不到 `t`）。取舍见 `Landing.tsx` 文件头。
 *
 * 🔴 选哪四条也是**受众排序**问题，不只是事实问题。这一条紧贴在首屏下面，
 * 所以放的是大众能用的理由（离线、不限设备、加密同步、一套数据）。
 * 「MIT 许可」和「一条命令自建」同样是可核实的事实，但它们只对开发者构成理由 ——
 * 那两条在 Footer 与 SelfHost，愿意读到那里的人才关心。
 */
export function Facts(): React.JSX.Element {
  const preset = useMotionPreset();
  const { t } = useI18n();

  const facts = useMemo(
    () => [
      {
        value: t('landing.facts.offline.value'),
        label: t('landing.facts.offline.label'),
      },
      {
        value: t('landing.facts.devices.value'),
        label: t('landing.facts.devices.label'),
      },
      {
        value: t('landing.facts.encrypted.value'),
        label: t('landing.facts.encrypted.label'),
      },
      {
        value: t('landing.facts.oneData.value'),
        label: t('landing.facts.oneData.label'),
      },
    ],
    [t],
  );

  return (
    <section className="lp-facts" aria-label={t('landing.facts.ariaLabel')}>
      <div className="lp-wrap">
        <motion.div
          className="lp-facts__grid"
          variants={staggerContainer(preset.reduced)}
          initial="hidden"
          whileInView="visible"
          viewport={VIEWPORT}
        >
          {facts.map((fact) => (
            <motion.div key={fact.value} className="lp-fact" variants={revealVariants(preset.reduced, preset.ui)}>
              <span className="lp-fact__value">{fact.value}</span>
              <span className="lp-fact__label">{fact.label}</span>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
