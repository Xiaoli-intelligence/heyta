/** 真实界面和下载入口可直接访问，故事画布在接近视口后加载。 */
import { lazy, Suspense } from 'react';

import { Hero, Facts } from './components/Hero.js';
import { Capabilities } from './components/Capabilities.js';
import { Showcase } from './components/Showcase.js';
import { Deferred } from './components/Deferred.js';
import { SceneBoundary } from './components/SceneBoundary.js';
import { SyncStory } from './components/SyncStory.js';
import { useMotionPreset } from './lib/motion.js';
import { Privacy } from './components/Privacy.js';
import { Pricing } from './components/Pricing.js';
import { SelfHost } from './components/SelfHost.js';
import { FinalCta } from './components/FinalCta.js';

const SyncScene = lazy(async () => {
  const module = await import('./components/SyncScene.js');
  return { default: module.SyncScene };
});

export function Landing(): React.JSX.Element {
  const { reduced } = useMotionPreset();
  const still = <SyncStory />;
  return (
    <>
      <Hero />
      <div id="sync">
        {reduced ? still : (
          <Deferred minBlockSize="0">
            <SceneBoundary fallback={still}>
              <Suspense fallback={<div className="lp-sync-loading">{still}</div>}>
                <SyncScene />
              </Suspense>
            </SceneBoundary>
          </Deferred>
        )}
      </div>
      <Showcase />
      <Facts />
      <Capabilities />
      <Privacy />
      <Pricing />
      <SelfHost />
      <FinalCta />
    </>
  );
}
