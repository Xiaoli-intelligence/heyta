import { showcaseTasksByQuadrant } from '../mockup/showcase-data.js';
import { AssistantIcon } from './AssistantIcon.js';
import { ICON_SIZE } from '@heyta/design-system';
/** 六个能力格。四象限复用演示任务，其余示意按入场顺序播放。 */
import { useMemo, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, CloudOff, Repeat, Zap } from 'lucide-react';

import { useI18n } from '@heyta/i18n/provider';

import { revealVariants, staggerContainer, useMotionPreset, VIEWPORT } from '../lib/motion.js';

/** 迷你四象限。用与真实界面同一套象限 token。 */
function MiniQuadrant(): React.JSX.Element {
  const { t } = useI18n();
  const tasks = showcaseTasksByQuadrant();
  const cells = [
    { label: t('landing.quadrant.do'), slot: 'q1' },
    { label: t('landing.quadrant.plan'), slot: 'q2' },
    { label: t('landing.quadrant.delegate'), slot: 'q3' },
    { label: t('landing.quadrant.drop'), slot: 'q4' },
  ] as const;
  return (
    <div className="lp-mini-quad" aria-hidden="true">
      {cells.map((cell, index) => (
        <div key={cell.label} className="lp-mini-quad__cell" style={{ '--lp-order': index * 2 } as CSSProperties}>
          <span className="lp-mini-quad__name">
            <span className={`mk-swatch mk-swatch--${cell.slot}`} />
            {cell.label}
          </span>
          {tasks[cell.slot].slice(0, 2).map(task => (
            <span key={task.id} className="lp-mini-quad__task">{t(task.titleKey)}</span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** 迷你热力图条：用与真实习惯视图同一套 heat token。 */
function MiniHeat(): React.JSX.Element {
  // 固定的档位序列（**不用随机** —— 随机会让每次刷新都不一样，看着像数据在跳）
  const levels = [0, 1, 2, 3, 2, 4, 1, 0, 2, 3, 4, 3, 1, 2, 0, 3, 4, 2, 1, 3, 0, 2, 4, 3];
  return (
    <div className="lp-mini-heat" aria-hidden="true">
      {levels.map((level, index) => (
        <span
          key={index}
          style={{ '--lp-order': index } as CSSProperties}
          className={`mk-heat__cell${level > 0 ? ` mk-heat__cell--${String(level)}` : ''}`}
        />
      ))}
    </div>
  );
}

/** 迷你进度环：番茄钟。 */
function MiniRing(): React.JSX.Element {
  const size = 72;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = 0.62;

  return (
    <svg
      className="lp-mini-ring"
      width="4.5rem"
      height="4.5rem"
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      aria-hidden="true"
      style={{ transform: 'rotate(-90deg)' }}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--ht-color-border)"
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--ht-color-focus-work)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - progress)}
      />
    </svg>
  );
}

/** 一个提案分成三个可勾选的步骤。 */
function MiniBreakdown(): React.JSX.Element {
  return (
    <svg viewBox="0 0 162 72" className="lp-mini-plan" fill="none" stroke="currentColor" aria-hidden="true">
      <rect x="1" y="25" width="48" height="22" rx="6" fill="var(--ht-color-primary-subtle)" />
      <path d="M9 36h32M49 36h17V11q0-1 2-1h14M66 36h16M66 36v24q0 2 2 2h14" />
      {[10, 36, 62].map((y, index) => (
        <g key={y} style={{ '--lp-order': index * 4 } as CSSProperties}>
          <circle cx="93" cy={y} r="6" />
          <path d={`M108 ${y}h${48 - index * 9}`} strokeWidth="4" strokeLinecap="round" />
        </g>
      ))}
    </svg>
  );
}

interface Capability {
  title: string;
  body: string;
  span: string;
  visual?: React.ReactNode;
  icon?: React.ReactNode;
}

export function Capabilities(): React.JSX.Element {
  const preset = useMotionPreset();
  const { t } = useI18n();

  // 数据挪进组件内是文案迁移的硬要求（模块级拿不到 `t`）。取舍见 `Landing.tsx` 文件头。
  const capabilities = useMemo<Capability[]>(
    () => [
      {
        title: t('landing.feature.quadrant'),
        body: t('landing.capabilities.quadrant.body'),
        span: 'lp-bento__cell--tall',
        visual: <MiniQuadrant />,
      },
      {
        title: t('landing.capabilities.habits.title'),
        body: t('landing.capabilities.habits.body'),
        span: 'lp-bento__cell--wide',
        visual: <MiniHeat />,
      },
      {
        title: t('landing.feature.focus'),
        body: t('landing.capabilities.focus.body'),
        span: '',
        visual: <MiniRing />,
      },
      {
        title: t('landing.capabilities.breakdown.title'),
        body: t('landing.capabilities.breakdown.body'),
        span: '',
        icon: <AssistantIcon size={ICON_SIZE.md} />,
        visual: <MiniBreakdown />,
      },
      {
        title: t('landing.capabilities.repeat.title'),
        body: t('landing.capabilities.repeat.body'),
        span: 'lp-bento__cell--half',
        icon: <Repeat size={ICON_SIZE.md} />,
      },
      {
        title: t('landing.capabilities.offline.title'),
        body: t('landing.capabilities.offline.body'),
        span: 'lp-bento__cell--half',
        icon: <CloudOff size={ICON_SIZE.md} />,
      },
    ],
    [t],
  );

  return (
    <section className="lp-section" id="capabilities">
      <div className="lp-wrap">
        <motion.header
          className="lp-section__head"
          variants={revealVariants(preset.reduced, preset.ui)}
          initial="hidden"
          whileInView="visible"
          viewport={VIEWPORT}
        >
          <h2 className="lp-h2">{t('landing.capabilities.title')}</h2>
          <p className="lp-section__lede">
            {t('landing.capabilities.lede')}
          </p>
        </motion.header>

        <motion.div
          className="lp-bento"
          variants={staggerContainer(preset.reduced)}
          initial="hidden"
          whileInView="visible"
          viewport={VIEWPORT}
        >
          {capabilities.map((capability) => (
            <motion.article
              key={capability.title}
              className={`lp-bento__cell ${capability.span}`}
              variants={revealVariants(preset.reduced, preset.ui)}
              onViewportEnter={entry => entry?.target.setAttribute('data-revealed', 'true')}
              viewport={{ once: true, amount: 0.25 }}
            >
              {capability.visual !== undefined && (
                <div className="lp-bento__visual">{capability.visual}</div>
              )}

              <div className="lp-bento__body">
                <h3 className="lp-bento__title">
                  {capability.icon !== undefined && (
                    <span className="lp-bento__icon">{capability.icon}</span>
                  )}
                  {capability.title}
                </h3>
                <p className="lp-bento__text">{capability.body}</p>
              </div>
            </motion.article>
          ))}
        </motion.div>
      </div>
    </section>
  );
}

/** 供其他区块复用的小图标组（避免各处重复 import 同一个集合）。 */
export const CapabilityIcons = { CheckCircle2, Zap };
