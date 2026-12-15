import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Circle, G, Path, Rect, Svg } from 'react-native-svg';
import type { StateIllustrationVariant } from './StateIllustration.js';
import { useHeytaTokens, useHeytaUiTheme } from '../theme.js';

type PaperSubject = 'update' | StateIllustrationVariant;

interface Props {
  subject: PaperSubject;
  width: number;
  animate?: boolean;
  testID?: string;
}

type Palette = { ink: string; blue: string; wash: string; paper: string; gold: string };

/** 统一使用 160 × 116 的绘图坐标。分离底图、运动主体、前景遮挡，使信纸可以落到托盘里。 */
function layers(subject: PaperSubject, { ink, blue, wash, paper, gold }: Palette) {
  const flight = (
    <G stroke={ink} fill={paper}>
      <Path d="M49 54 125 19 102 80 83 65 70 77 70 63Z" />
      <Path d="M70 63 125 19 83 65 70 77Z" fill={wash} />
      <Path d="M83 65 102 80 125 19Z" fill={blue} />
      <Path d="M70 77 76 60 125 19" />
    </G>
  );
  const sheet = (
    <G stroke={ink} fill={paper}>
      <Path d="M54 23H92L107 38V87Q107 92 102 92H54Q49 92 49 87V28Q49 23 54 23Z" />
      <Path d="M92 23V34Q92 38 96 38H107" fill={wash} />
      <Path d="M61 42H77M61 53H94M61 64H82" stroke={blue} />
    </G>
  );
  switch (subject) {
    case 'update':
      return {
        back: <Path d="M13 87C54 103 66 68 45 71C23 75 51 111 82 74" stroke={blue} strokeDasharray="4 6" />,
        hero: flight,
      };
    case 'tasks':
      return {
        back: <Path d="M32 72 47 48Q49 45 53 45H107Q111 45 113 48L128 72V90H32Z" fill={wash} />,
        hero: <G transform="rotate(-9 80 56)">
          <Rect x="52" y="22" width="56" height="59" rx="6" fill={paper} />
          <Path d="M63 36H81M63 46H96M63 56H87" stroke={blue} />
        </G>,
        front: <G>
          <Path d="M32 70H62Q65 70 66 73C70 83 90 83 94 73Q95 70 98 70H128V90Q128 96 122 96H38Q32 96 32 90Z" fill={paper} />
          <Path d="M46 87H58" stroke={blue} />
        </G>,
      };
    case 'today':
      return {
        hero: <G>
          <Circle cx="82" cy="60" r="25" fill={gold} fillOpacity={0.72} />
          <Path d="M82 24V15M56 34 49 27M45 57 36 56M108 34 115 27M118 56 127 54" />
        </G>,
        front: <G>
          <Path d="M18 79Q46 47 85 76Q113 99 139 74V98H18Z" fill={paper} stroke="none" />
          <Path d="M18 79Q46 47 85 76Q113 99 139 74" />
          <Path d="M83 74Q110 54 142 69L139 74Q113 99 85 76Z" fill={paper} stroke="none" />
          <Path d="M83 74Q110 54 142 69" />
          <Path d="M36 91H70M78 91H89" stroke={blue} />
        </G>,
      };
    case 'week':
    case 'calendar':
      return {
        back: <G>
          <Rect x="40" y="28" width="80" height="64" rx="9" fill={paper} />
          <Path d="M40 46H120M59 20V35M101 20V35" />
          <Path d="M54 60H58M71 60H75M88 60H92M105 60H109M54 76H58M71 76H75" strokeWidth={4} stroke={blue} />
        </G>,
        hero: <G>
          <Circle cx="110" cy="80" r="18" fill={blue} />
          <Path d="M102 80 108 86 119 74" stroke={paper} strokeWidth={3.5} />
        </G>,
      };
    case 'complete':
    case 'completed':
      return {
        back: <G>
          <Path d="M58 68 46 100 64 94 73 104 82 75 92 104 101 94 118 100 104 65" fill={wash} />
          <Circle cx="81" cy="51" r="34" fill={paper} />
          <Circle cx="81" cy="51" r="26" stroke={blue} fill={wash} />
        </G>,
        hero: <Path d="M66 51 77 62 98 39" stroke={blue} strokeWidth={6} />,
      };
    case 'search':
      return {
        back: sheet,
        hero: <G>
          <Path d="M110 81 126 97" strokeWidth={8} />
          <Circle cx="95" cy="66" r="23" fill={paper} />
          <Circle cx="95" cy="66" r="17" fill={wash} stroke={blue} />
          <Path d="M85 66Q86 58 94 57" stroke={blue} />
        </G>,
      };
    case 'projects':
      return {
        back: <Path d="M35 81V35Q35 29 41 29H66L75 39H118Q123 39 123 45V84Z" fill={wash} />,
        hero: <G transform="translate(0 -5) rotate(9 80 54)">{sheet}</G>,
        front: <Path d="M33 55H127L121 88Q120 94 113 94H46Q39 94 38 88Z" fill={paper} />,
      };
    case 'tags':
      return {
        back: <Path d="M41 33H81L119 70 90 99 41 55Z" fill={wash} />,
        hero: <G>
          <Path d="M65 27H98L130 58 99 89 65 55Z" fill={paper} />
          <Circle cx="79" cy="41" r="5" stroke={blue} />
          <Path d="M79 41C61 7 12 32 52 43" />
          <Path d="M94 63 105 52" stroke={blue} />
        </G>,
      };
    case 'notes':
      return {
        back: sheet,
        hero: <G>
          <Path d="M77 85 80 70 119 31Q123 27 128 32L131 35Q135 39 130 43L91 82Z" fill={wash} />
          <Path d="M80 70 91 82M113 37 124 49" />
        </G>,
      };
    case 'quadrant':
      return {
        back: <G>
          <Rect x="43" y="20" width="74" height="76" rx="10" fill={paper} />
          <Path d="M43 58H117M80 20V96" />
          <Path d="M54 38H68M54 73H68M92 73H106" stroke={blue} />
        </G>,
        hero: <G transform="rotate(8 105 32)">
          <Rect x="85" y="15" width="36" height="36" rx="7" fill={blue} />
          <Path d="M95 32 101 38 112 26" stroke={paper} />
        </G>,
      };
    case 'trash':
      return {
        back: <G>
          <Path d="M49 38H111L105 90Q104 96 98 96H62Q56 96 55 90Z" fill={paper} />
          <Path d="M68 53 70 80M80 53V80M92 53 90 80" stroke={blue} />
        </G>,
        hero: <G transform="rotate(-9 48 34)">
          <Path d="M69 26V19H91V26" />
          <Rect x="44" y="26" width="72" height="10" rx="4" fill={wash} />
        </G>,
      };
    case 'timeline':
      return {
        back: <G>
          <Path d="M35 85C110 85 29 31 111 31" stroke={blue} strokeDasharray="4 6" />
          <Circle cx="35" cy="85" r="6" fill={paper} />
          <Circle cx="67" cy="56" r="6" fill={paper} />
        </G>,
        hero: <G>
          <Path d="M88 38A20 20 0 1 1 128 38Q128 50 108 72Q88 50 88 38Z" fill={blue} />
          <Circle cx="108" cy="38" r="8" fill={paper} />
        </G>,
      };
    case 'countdown':
      return {
        back: <G>
          <Path d="M54 24Q54 48 73 57Q54 69 54 92H106Q106 69 87 57Q106 48 106 24Z" fill={paper} />
          <Path d="M49 24H111M49 92H111" strokeWidth={5} />
          <Path d="M63 85Q80 66 97 85Z" stroke="none" fill={gold} />
        </G>,
        hero: <Path d="M65 38H95L80 52ZM80 56V65" fill={gold} stroke={gold} />,
      };
    case 'notifications':
      return {
        back: <G>
          <Path d="M41 30 35 22M37 41 27 40M119 30 125 22M123 41 133 40" stroke={blue} />
          <Circle cx="80" cy="84" r="12" fill={gold} />
        </G>,
        hero: <G>
          <Path d="M74 28V21Q80 14 86 21V28" fill={wash} />
          <Path d="M44 79Q55 68 55 50A25 25 0 0 1 105 50Q105 68 116 79V82H44Z" fill={paper} />
          <Path d="M67 49Q67 41 76 38" stroke={blue} />
        </G>,
      };
    case 'habits':
      return {
        hero: <G>
          <Path d="M80 73Q74 37 110 25Q116 55 80 61M78 60Q47 62 45 32Q76 31 78 60" fill={wash} />
          <Path d="M62 46 78 60M80 59 98 40" stroke={blue} />
        </G>,
        front: <G>
          <Path d="M57 70H103L98 95H62Z" fill={paper} />
          <Rect x="53" y="64" width="54" height="10" rx="4" fill={wash} />
        </G>,
      };
  }
}

export function PaperScene({ subject, width, animate = true, testID }: Props): React.JSX.Element {
  const tokens = useHeytaTokens();
  const { reducedMotion } = useHeytaUiTheme();
  const motion = animate && !reducedMotion;
  const progress = useRef(new Animated.Value(motion ? 0 : 1)).current;
  const duration = tokens['duration.slow'];
  useEffect(() => {
    if (!motion) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1, easing: Easing.out(Easing.cubic), duration: duration * 2, useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [subject, progress, motion, duration]);

  const palette = {
    ink: tokens['color.foreground'], blue: tokens['color.primary'], wash: tokens['color.primary-subtle'],
    paper: tokens['color.surface-raised'], gold: tokens['color.warning'],
  };
  const { ink, blue, wash, gold } = palette;
  const { back, hero, front } = layers(subject, palette);
  const height = Math.round(width * 116 / 160);
  const svg = (children: React.ReactNode) => (
    <Svg width={width} height={height} viewBox="0 0 160 116">
      <G stroke={ink} fill="none" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
        {children}
      </G>
    </Svg>
  );
  const fly = subject === 'update';
  const drop = subject === 'tasks' || subject === 'projects';
  const shift = (from: number) => progress.interpolate({
    inputRange: [0, 0.72, 1], outputRange: [from * width, -from * width / 14, 0],
  });
  return (
    <View testID={testID} accessible={false} aria-hidden style={{ width, height }}>
      {svg(<>
        <Path d="M25 78C8 36 74 5 117 30C159 54 134 102 79 102Q35 103 25 78Z" fill={wash} stroke="none" />
        <Path d="M26 28V40M20 34H32" stroke={fly ? gold : blue} />
        <Path d="M136 50V58M132 54H140" stroke={fly ? blue : gold} />
        <Circle cx="39" cy="17" r="2.8" stroke="none" fill={gold} />
        {back}
      </>)}
      <Animated.View style={[StyleSheet.absoluteFill, {
        opacity: progress.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 1, 1] }),
        transform: [
          { translateX: shift(fly ? -0.22 : subject === 'search' ? -0.12 : 0) },
          { translateY: shift(drop ? -0.13 : fly ? 0.16 : 0.11) },
          { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: [drop ? '10deg' : '-8deg', '0deg'] }) },
        ],
      }]}>{svg(hero)}</Animated.View>
      {front && <View style={StyleSheet.absoluteFill}>{svg(front)}</View>}
    </View>
  );
}
