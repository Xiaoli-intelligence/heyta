/**
 * 欢迎页（移动端 · 规范 §3.1）
 * =============================
 *
 * 冷启动第一屏，也是「注册 / 登录」在旅程上的**前置落点**：
 * 规范 §3.1 的判据是"冷启动后**不超过 1 次点击**就能看到注册/登录"。
 *
 * ## 🔴 2026-10-26 第三版：整屏动效 + 底部动作区 + 几乎不写字
 *
 * 产品负责人的原话（连着四句，按说的顺序）：
 *
 * > 「你能看得到二者的差距吗？我们完全可以更加有创意一点。」
 * > 「把那个注册登录放到最底部，然后以背景作为动效……用那种滚动的动效去展示各个功能。」
 * > 「还是要有文字跟着动效走，不然都不知道这个图标是什么意思。」
 * > 「为什么是左右相同的内容在这儿滚动呢？」「上下是割裂的……注册登录那个地方背景是完全黑色的，
 * >   这不应该。整个动效都应该作为背景图，包括注册登录按钮的背景图。」
 *
 * 于是这一屏只有**一层背景 + 一层动作区**：
 *
 *   1. **背景**：四个功能面（任务 / 日历 / 专注 / 统计）的生成图**铺满整屏**，
 *      每 3.6 秒交叉淡入换一张，同时整层极缓慢地放大（Ken Burns）。
 *      它**一路铺到按钮下面** —— 上一版在底部叠了四段压暗，于是上下像两块屏拼的，
 *      而按钮区是纯黑。现在压暗只到"文字读得清"为止（最深处 0.45，不是 0.95）。
 *   2. **功能标题 + 圆点**：文字**跟着当前这张图**走（产品负责人：没有文字就不知道
 *      图标是什么）。标题只用已有的短标签（任务 / 日历 / 专注 / 统计），不新写文案 ——
 *      这一屏"文字只要一点点"，说明性内容属于落地页与文档中心。
 *   3. **底部动作区**：`注册 / 登录` + `先离线使用`，浮在背景上，**不铺黑底**。
 *      点登录时认证面板从底部升起（覆盖背景，但仍能看到顶部的一条缝）。
 *
 * ⚠️ 素材是**生成图**（`gpt-image-2`，创业OS 路由），四张 512px JPEG 共 77 KB；
 * 提示词、出处与后处理写在 `assets/illustrations/onboarding/provenance.json`。
 * 图里**没有文字**是提示词硬约束：一张带字的图会在两种语言下同时错。
 *
 * ## 它不是登录墙
 *
 * 「先离线使用」必须一直可达（ADR-0003：不联网也能开始用）。面板升起之后它仍在
 * 面板内容底部。这一屏**不进 tab**（规范 §2-A8，底部 5 个标签不变）。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveHeytaUiTheme } from '@heyta/ui';
import type { HeytaNativeTokens } from '@heyta/design-system';
import type { MessageKey } from '@heyta/i18n';
import { useI18n } from '@heyta/i18n';

import { Button, Text } from '../ui/kit';
import { AuthScreen, type SavedAuthSession } from './AuthScreen';
import { ThemeProvider, useTheme, useTokens } from '../theme';

/** 四个功能面：图 + **跟随它的**短标题（借用已存在的 tab 标签，不新增文案）。 */
const SLIDES = [
  {
    art: require('../../../../assets/illustrations/onboarding/bg-tasks.jpg'),
    titleKey: 'mobile.tab.tasks',
    lineKey: 'mobile.welcome.line.tasks',
  },
  {
    art: require('../../../../assets/illustrations/onboarding/bg-calendar.jpg'),
    titleKey: 'mobile.tab.calendar',
    lineKey: 'mobile.welcome.line.calendar',
  },
  {
    art: require('../../../../assets/illustrations/onboarding/bg-focus.jpg'),
    titleKey: 'mobile.tab.focus',
    lineKey: 'mobile.welcome.line.focus',
  },
  {
    art: require('../../../../assets/illustrations/onboarding/bg-stats.jpg'),
    titleKey: 'mobile.tab.categories',
    lineKey: 'mobile.welcome.line.stats',
  },
] as const satisfies ReadonlyArray<{ art: number; titleKey: MessageKey; lineKey: MessageKey }>;

function makeStyles(tokens: HeytaNativeTokens) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: tokens['color.background'], overflow: 'hidden' },
    /**
     * 背景层：整屏铺满，`cover` 裁切。
     * ⚠️ 它是**氛围**不是内容 —— `pointerEvents="none"` + 无障碍隐藏。
     */
    /*
     * 🔴 2026-11-16（iPad 真机实测）：原来只写 `...StyleSheet.absoluteFillObject`，
     * 在 Fabric 上 `<Image>` 会按**原图像素尺寸**布局（这几张背景图是 506×900 的手机竖版图），
     * 于是 iPad 上只画出左上角一块 ≈506pt 宽、右侧与下方全露底色（真机截图可见）。
     * 显式给 `width/height: '100%'` 才能让 `cover` 真正铺满父层。父层（root）已是 flex:1 整屏，
     * 逐层 100% 就能到边。
     */
    bgLayer: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
    /**
     * 底部渐隐区。
     * 🔴 2026-11-16（iPad 真机实测）：这里原来是 **6 条纯色横带叠出的"假渐变"**
     * （每条 `height:'8%'`、不同 opacity），真机上肉眼就是一条条横棱 + 发灰
     * （因为最高只有 0.55，永远盖不到底色）。渐变不能用叠色条做。
     * 现在这段区域只圈定位置，真正的过渡交给下面 SVG 的 `LinearGradient`
     * （`react-native-svg` 已是本仓依赖，不新增第三方库）。
     */
    fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '58%' },
    /** 功能标题 + 圆点：跟着当前那张图走，位置在下方三分之一，眼睛从图滑到按钮的路上。 */
    caption: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: 'center',
      gap: tokens['space.3'],
      paddingHorizontal: tokens['screen.gutter'],
    },
    dots: { flexDirection: 'row', gap: tokens['space.2'] },
    dot: {
      width: tokens['space.2'],
      height: tokens['space.2'],
      borderRadius: tokens['radius.full'],
      backgroundColor: tokens['color.border-strong'],
      opacity: 0.5,
    },
    dotOn: { backgroundColor: tokens['color.primary'], opacity: 1 },
    /**
     * 底部动作区：**浮在背景上**，不铺黑底（上一版正是那块黑底把屏幕切成两半）。
     * 两枚按钮自己带底色（`primary` / `ghost`），所以不需要给容器加底色。
     */
    dock: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: tokens['screen.gutter'],
      gap: tokens['space.2'],
    },
    /**
     * 登录抽屉：**暖纸卡浮在插画上**。
     * 🔴 高度从 88% 收到 72%：88% 时揭开的漫画只剩顶部一条被切半的第三格，
     * 等于"插画被盖没了"；72% 能留出上方一整块完整漫画，眼睛先看到图、再落到表单。
     * 底色是暖纸（与漫画同色），所以卡顶与漫画之间没有冷灰接缝 —— 是一张纸的延续。
     */
    sheet: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      maxHeight: '72%',
      borderTopLeftRadius: tokens['radius.xl'],
      borderTopRightRadius: tokens['radius.xl'],
      /**
       * 🔴 2026-11-27：**不再铺实心底**。底色交给抽屉里那层 SVG 竖向渐变
       * （顶部近乎透明 → 正文暖纸），于是漫画在抽屉上沿透出来、渐隐到可读的表单，
       * 读起来是一张"玻璃纸"压插画上，而不是一块冷/暖实心板。
       * `overflow:hidden` 让那层渐变被圆角裁住。
       */
      overflow: 'hidden',
      borderTopWidth: tokens['border-width.thin'],
      borderColor: tokens['color.border'],
    },
    sheetBody: {
      paddingHorizontal: tokens['screen.gutter'],
      paddingTop: tokens['space.4'],
      gap: tokens['space.4'],
    },
    /**
     * 🔴 键盘弹起、面板可升高的空间变小时，多出来的内容必须由一个**能缩的孩子**
     * 吸收，否则它只是把裁切从屏幕底边挪到面板底边（与 TasksScreen 的 composer 同一条）。
     */
    sheetScroll: { flexShrink: 1 },
    grabber: {
      alignSelf: 'center',
      width: tokens['space.10'],
      height: tokens['border-width.thick'] * 2,
      borderRadius: tokens['radius.full'],
      backgroundColor: tokens['color.border-strong'],
      marginTop: tokens['space.2'],
    },
    offline: { alignSelf: 'center', padding: tokens['space.2'] },
  });
}

export interface WelcomeScreenProps {
  /** 同步设置里已有的服务端地址（一般还没有，回落到默认值）。 */
  initialServerUrl: string;
  /** 点「先离线使用」。宿主负责**持久化**并离开本屏。 */
  onUseOffline: () => void;
  /** 登录成功（会话已写进活配置、同步已触发）。宿主据此离开本屏。 */
  onSignedIn: (saved: SavedAuthSession) => void;
}

/**
 * 🔴 2026-11-16：这一屏**固定用亮色**，不跟随系统。
 *
 * 素材换成了"纸感漫画"（`assets/illustrations/onboarding/bg-*.jpg`，米白纸底
 * #FAF7F1 + 靛蓝）。系统在深色模式下时，`color.background` 是近黑 ——
 * 底部那层渐隐会把亮色漫画压成灰黑，白字也读不出来。
 *
 * 固定亮色是这类首启页的常规做法：它只有几秒、是品牌第一次露面，
 * 不该被"用户当前是深色还是浅色"撕成两套素材。屏内所有 token
 * （渐隐色、标题色、按钮色）都来自这层 Provider。
 */
export function WelcomeScreen(props: Parameters<typeof WelcomeScreenInner>[0]) {
  const { locale } = useI18n();
  /**
   * 🔴 首启页固定「浅色 + 暖纸」表面：四张漫画的纸底是 #FAF7F1，`paper-50` 是 #FBFAF7，
   * 几乎同一张纸。登录抽屉的底色取 `tokens['color.background']`，
   * 只要不锁暖纸，就会落回默认的**冷石板灰 #F1F5F9** —— 点开登录那一刻，
   * 整屏从暖纸掉进冷灰，读起来就是"插画没了、上下两块"。
   *
   * 必须用 `value`（而不是 `schemeOverride`）：`HeytaUiProvider` 嵌在外层 Provider 里时
   * 会**沿用外层主题**，`schemeOverride`/`preset` 在这种位置会被忽略（见 ui/theme.tsx 的
   * `inherited` 分支）。`value` 是唯一会覆盖外层的入口。
   */
  const theme = useMemo(() => resolveHeytaUiTheme({ scheme: 'light', preset: 'warm' }), []);
  return (
    <ThemeProvider locale={locale} value={theme}>
      <WelcomeScreenInner {...props} />
    </ThemeProvider>
  );
}

function WelcomeScreenInner({
  initialServerUrl,
  onUseOffline,
  onSignedIn,
}: WelcomeScreenProps): React.JSX.Element {
  const { t } = useI18n();
  const tokens = useTokens();
  const { reducedMotion, native } = useTheme();
  const styles = useMemo(() => makeStyles(tokens), [tokens]);
  const insets = useSafeAreaInsets();
  /** 视口高度：键盘弹起时用它给认证面板算一个"够得着但不出屏"的高度上限。 */
  const { height: windowHeight } = useWindowDimensions();

  const [authOpen, setAuthOpen] = useState(false);
  const [slide, setSlide] = useState(0);
  /**
   * 键盘高度（dp）。认证面板是**绝对定位、贴屏幕底部的抽屉**，
   * 它不会随键盘上移 —— 于是键盘弹起时输入框被盖住。
   *
   * 🔴 为什么自己在壳里量，而不是套 `KeyboardAvoidingView`：
   * 这一层是 `position:'absolute'; bottom:0` 的抽屉，KAV 的 padding/height
   * 作用在它自己的盒子上，绝对定位的孩子仍然贴盒底，实测盖住不变。
   * 这个形状与 TasksScreen 的 composer 不同（那个是 Modal 内的普通流面板）。
   *
   * ⚠️ Android 从 targetSdk 35 起强制 edge-to-edge，`adjustResize` 不再让窗口
   * 变矮，所以**只能**靠键盘事件拿高度把抽屉整体抬到键盘上沿；
   * iOS 本来就不 resize。两端同一套处理。
   */
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  /**
   * 键盘未弹起时的视口高度基线。
   * 🔴 用途：区分「系统是否已经把窗口压矮了」。Android 15 以下仍可能走 `adjustResize`
   * （窗口变矮 ⇒ 绝对定位的抽屉天然贴在键盘上沿），此时再 `bottom: keyboardHeight`
   * 就是抬两次。键盘收起时刷新基线，这样转屏也能跟上。
   */
  const baseWindowHeight = useRef(windowHeight);
  useEffect(() => {
    if (keyboardHeight === 0) baseWindowHeight.current = windowHeight;
  }, [keyboardHeight, windowHeight]);

  /**
   * Android 返回键 / 返回手势 = 关闭登录抽屉。
   * 🔴 移动端登录面板**不摆 Back/返回文字**（用户 2026-11-26：「左滑不就是返回吗」），
   * 所以抽屉的关闭必须由系统返回手势承担 —— 否则删掉 Back 之后抽屉就关不掉了
   * （面板顶部那个 × 仍可关，但手势是主路径）。返回 true = 由我们消费，不上交系统退栈。
   */
  useEffect(() => {
    if (!authOpen) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAuthOpen(false);
      return true;
    });
    return () => {
      sub.remove();
    };
  }, [authOpen]);

  /**
   * 换页节奏与交叉淡入时长都从 token 推，不写裸毫秒。
   * `reducedMotion` 时**不自动轮播**（停在第 0 张），而不是"切快一点"。
   */
  const fade = tokens['duration.slow'] * 4;
  const hold = tokens['duration.slow'] * 12;
  useEffect(() => {
    if (reducedMotion) return undefined;
    const timer = setInterval(() => {
      setSlide((current) => (current + 1) % SLIDES.length);
    }, hold);
    return () => {
      clearInterval(timer);
    };
  }, [hold, reducedMotion]);

  /**
   * 四张图层**常驻**、只切不透明度：这样交叉淡入时两张同时在，不会闪一帧黑。
   * 每层一个 `Animated.Value`，由 `slide` 驱动。
   */
  const opacities = useRef(SLIDES.map((_, i) => new Animated.Value(i === 0 ? 1 : 0))).current;
  useEffect(() => {
    // 🔴 曲线走 token，和 `StateIllustration` / `SwipeReveal` 同一条取法
    // （`native.easing(key)`），不再硬编码 `Easing.inOut(Easing.quad)`。
    //
    // 选 `ease.standard`（`cubic-bezier(0.2, 0, 0.2, 1)`）：这一格是**对称**动作 ——
    // 循环里对每一层都跑一遍，`i === slide` 的那层 0→1、其余层 1→0，
    // 同一时刻既有"淡入"又有"淡出"，没有单向的进/出语义可挑，
    // 而 `ease.standard` 正是 token 表里为"两向都说得通"准备的那条。
    // 形状上也最贴合原来的 `Easing.inOut(Easing.quad)`：两者都是两端缓、
    // 中间快的 ease-in-out 族；换 `ease.enter`（ease-out）或 `ease.exit`（ease-in）
    // 都会把一次对称交叉淡入变成偏斜的。
    const easing = native.easing('ease.standard');
    SLIDES.forEach((_, i) => {
      const to = i === slide ? 1 : 0;
      if (reducedMotion) {
        opacities[i]?.setValue(to);
        return;
      }
      Animated.timing(opacities[i] as Animated.Value, {
        toValue: to,
        duration: fade,
        // 回退到 `Easing.linear`（与 `SwipeReveal` / `StateIllustration` 同一条）：
        // 解析不出来 = token 被改成 RN 不认的形状，属**配置缺陷**，不该在调用点掩盖。
        easing: easing === null ? Easing.linear : Easing.bezier(...easing),
        useNativeDriver: true,
      }).start();
    });
  }, [fade, native, opacities, reducedMotion, slide]);

  /*
    🔴 **不要加无限循环的装饰动画**（2026-10-26 实测）。
    这里原来有一层 Ken Burns（整层缓慢放大再回落，`Animated.loop`），看起来更"活"，
    但它让窗口**永远不会进入 idle** —— `adb shell uiautomator dump` 直接报
    `could not get idle state`，于是设备腿的**每一条**基于 dump 的断言都拿不到界面，
    报出来是"拿不到真实界面（环境失败）"。一屏永远在动 = 天然不可自动化，
    而这条验收恰恰是这一屏唯一的真机回归网。
    换页的交叉淡入是**有终点**的（几百毫秒后静止），所以留着；常驻循环去掉。
  */

  /** 面板升起：位移 + 淡入。 */
  const rise = useRef(new Animated.Value(authOpen ? 1 : 0)).current;
  const panelDuration = tokens['duration.normal'];
  useEffect(() => {
    if (reducedMotion) {
      rise.setValue(authOpen ? 1 : 0);
      return;
    }
    // 🔴 曲线走 token，与上面两处同一条取法。
    //
    // 选 `ease.enter`（`cubic-bezier(0, 0, 0.2, 1)`，token 里标着"ease-out：进入"）：
    // 同一个 `Animated.Value` 两个方向都跑（`authOpen ? 1 : 0`），但**升起面板**
    // 才是用户盯着看的那一次，收起是它的反动作 —— 以"进入"这个主语义取值，
    // 与 `AuthScreen` 的入场淡入同一口径。
    // 形状上它也正是原来 `Easing.out(Easing.cubic)` 的同族（起步快、收尾慢）；
    // ⚠️ 收起时它会表现为"起步快"（原来的 cubic 同样如此），所以这次替换
    // **没有引入新的不对称**，只是数值略有差别。
    const easing = native.easing('ease.enter');
    Animated.timing(rise, {
      toValue: authOpen ? 1 : 0,
      duration: panelDuration,
      // 回退到 `Easing.linear`，理由同上（token 形状不可解析 = 配置缺陷，不掩盖）。
      easing: easing === null ? Easing.linear : Easing.bezier(...easing),
      useNativeDriver: true,
    }).start();
  }, [authOpen, native, panelDuration, reducedMotion, rise]);

  /**
   * 键盘弹起时抽屉的定位：**贴着键盘上沿**，同时收窄高度上限，保证面板顶部不出屏。
   * 键盘收起（`keyboardHeight === 0`）时返回 `null`，沿用样式里的 `bottom:0` / `maxHeight:'88%'`。
   *
   * ⚠️ 两种系统的行为不同，这里合并处理：
   *   · iOS / Android 15+（edge-to-edge）：窗口不缩，抽屉必须自己抬 `keyboardHeight`；
   *   · 老 Android（`adjustResize`）：窗口已经压矮，抽屉贴底就已在键盘上沿，**不能再抬**。
   */
  const windowShrunkByKeyboard = keyboardHeight > 0 && windowHeight < baseWindowHeight.current - 1;
  const availableHeight = windowShrunkByKeyboard ? windowHeight : windowHeight - keyboardHeight;
  const keyboardSheet =
    keyboardHeight > 0
      ? {
          bottom: windowShrunkByKeyboard ? 0 : keyboardHeight,
          maxHeight: Math.max(
            availableHeight - insets.top - tokens['space.4'],
            // 兜底：极小的屏幕也不让上限变成负数（否则面板会被压成一条线）。
            tokens['space.16'] * 4,
          ),
        }
      : null;

  return (
    <View style={styles.root}>
      {/*
        背景就是**一张连续的竖版整屏图**（`bg-*.jpg`，主体在上 2/3、底部 1/3 自带渐隐），
        四张交叉淡入 + 整层极缓慢放大。

        🔴 这一版之前的两次错法，都记在这里免得再犯：
          · 拿**方形卡片图** `cover` 铺满整屏 —— 方图下半部是空的，屏幕上必然出现
            "上半截有东西、下半截纯黑"，压暗怎么调都救不回来；
          · 把图画成一块**浮在中间的卡** —— 那又变回"上下两块"，正是产品负责人说的割裂。
        素材侧的正解是"生成时就按竖版整屏构图"，代码侧只负责铺满与切换。
      */}
      <Animated.View
        style={styles.bgLayer}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {SLIDES.map((item, index) => (
          <Animated.View key={item.titleKey} style={[styles.bgLayer, { opacity: opacities[index] }]}>
            <Image source={item.art} style={styles.bgLayer} resizeMode="cover" />
          </Animated.View>
        ))}
      </Animated.View>

      {/*
        底部渐隐：**一条真正的 SVG 线性渐变**（透明 → 底色），不是叠色条。
        真机上看不出任何横棱，最底部到实底色，标题与按钮落在干净底色上。
      */}
      <View style={styles.fade} pointerEvents="none">
        <Svg width="100%" height="100%">
          <Defs>
            {/*
              🔴 2026-11-16：渐隐提前并加重。
              素材换成三格漫画后，第三格的内容（人物/桌面）一直画到 0.75 屏高，
              而标题与副标题正好落在那一带 —— 真机上"专注"压在人背上，读得清但脏。
              现在的四档让 0.62 处就到 0.72，标题区基本是干净纸色。
            */}
            <LinearGradient id="welcomeBottomFade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={tokens['color.background']} stopOpacity={0} />
              <Stop offset="0.30" stopColor={tokens['color.background']} stopOpacity={0.20} />
              <Stop offset="0.60" stopColor={tokens['color.background']} stopOpacity={0.86} />
              <Stop offset="0.80" stopColor={tokens['color.background']} stopOpacity={0.97} />
              <Stop offset="1" stopColor={tokens['color.background']} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#welcomeBottomFade)" />
        </Svg>
      </View>

      {/* 功能标题 + 圆点：**跟着当前这张图**。 */}
      {authOpen ? null : (
        <View style={[styles.caption, { paddingBottom: insets.bottom + tokens['space.16'] * 2 }]} pointerEvents="none">
          <Text variant="row-title">{t((SLIDES[slide] ?? SLIDES[0]).titleKey)}</Text>
          {/*
            🔴 2026-11-16：一行说明。
            之前这里**只有一个词**（"任务""日历""专注""统计"）—— 四页翻完，
            人知道了四个栏目名，却仍不知道这应用到底替他做了什么。
            漫画负责"看见"，这一行负责"说清"；两样都有，才叫介绍功能。
          */}
          <Text variant="row-meta" tone="muted" style={{ textAlign: 'center' }}>
            {t((SLIDES[slide] ?? SLIDES[0]).lineKey)}
          </Text>
          <View style={styles.dots}>
            {SLIDES.map((item, index) => (
              <View key={item.titleKey} style={[styles.dot, index === slide ? styles.dotOn : null]} />
            ))}
          </View>
        </View>
      )}

      {/* 底部动作区：浮在背景上，不铺黑底。 */}
      {authOpen ? null : (
        <View style={[styles.dock, { paddingBottom: insets.bottom + tokens['space.4'] }]}>
          {/*
            🔴 这里**不放品牌标识**（2026-10-26 产品负责人：「heyta 这几个字不需要出现在
            产品界面。我都是在 APP 当中点进去的……所以产品界面不需要留这个品牌标识」）。
            这一屏是**应用内部**的登录入口，不是落地页 —— 品牌名只属于后者的首屏。
          */}
          <Button
            label={t('mobile.welcome.signIn')}
            onPress={() => {
              setAuthOpen(true);
            }}
            tone="primary"
            testID="welcome-signin"
            fullWidth
          />
          {/* 🔴 testID 不是给用户看的：设备腿按它定位（`content-desc` 在 MIUI 上
              会被合成的字符串顶掉，精确匹配会落空，而失败信息只会说"入口不在第一屏"）。 */}
          {/*
            🔴 `tone="ghost"`：次要动作应"融入纸面"，不该有一块填充底。
            默认 secondary 的填充是 `color.surface-sunken` —— 冷灰主题下它和页面底同色（等于看不见），
            切到暖纸后它就和纸底不同色，浮出一块浅灰 chips（"先离线使用"因此变脏）。
            ghost = 透明底 + 静音文字，语义也更对（这是一次退路，不是一块按钮板）。
          */}
          <Button
            label={t('mobile.welcome.offline')}
            onPress={onUseOffline}
            tone="ghost"
            testID="welcome-offline"
            fullWidth
          />
        </View>
      )}

      {/* 认证面板：从底部升起；背景仍露一条缝，所以它读起来是"抽屉"而不是"另一个页面"。 */}
      {authOpen ? (
        <Animated.View
          style={[
            styles.sheet,
            keyboardSheet,
            {
              transform: [
                { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [tokens['space.16'] * 6, 0] }) },
              ],
              opacity: rise,
            },
          ]}
        >
          {/*
            🔴 2026-11-27：「玻璃纸」底板。抽屉本身不再铺实心色，改由这层竖向渐变承托：
            顶部近乎透明（漫画从抽屉上沿透出来，能看见）→ 迅速收成实心暖纸（表单正文可读）。
            只用 token 色 + stopOpacity，不写裸 rgba（无硬编码门禁）；圆角由 `sheet` 的 overflow:hidden 裁住。
          */}
          <Svg
            style={StyleSheet.absoluteFillObject}
            width="100%"
            height="100%"
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Defs>
              <LinearGradient id="authSheetGlass" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={tokens['color.background']} stopOpacity={0.80} />
                <Stop offset="0.12" stopColor={tokens['color.background']} stopOpacity={0.92} />
                <Stop offset="0.28" stopColor={tokens['color.background']} stopOpacity={0.96} />
                <Stop offset="0.50" stopColor={tokens['color.background']} stopOpacity={0.98} />
                <Stop offset="1" stopColor={tokens['color.background']} stopOpacity={0.985} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#authSheetGlass)" />
          </Svg>
          <View style={styles.grabber} />
          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={[styles.sheetBody, { paddingBottom: insets.bottom + tokens['space.6'] }]}
            keyboardShouldPersistTaps="handled"
          >
            <AuthScreen
              embedded
              initialServerUrl={initialServerUrl}
              onBack={() => {
                setAuthOpen(false);
              }}
              onSignedIn={onSignedIn}
            />
            <Pressable accessibilityRole="button" onPress={onUseOffline} style={styles.offline}>
              <Text variant="body-sm" tone="muted">{t('mobile.welcome.offline')}</Text>
            </Pressable>
          </ScrollView>
        </Animated.View>
      ) : null}
    </View>
  );
}
