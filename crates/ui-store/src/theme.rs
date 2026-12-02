//! 颜色与尺寸：全部取自主题（`theme.json`），全屏播放页固定深色。
//! 强调色（`primary`）可被「主题色」设置覆盖：预设色或当前曲目封面
//! 的主色调（`store::accent` 信号，读取即订阅）。

use nsh_base::theme;
use nsh_core::prelude::*;

use zeo_types::config::ThemeColor;

/// 侧栏宽度（固定，不随窗口宽度收缩）。
pub const SIDEBAR: f32 = 232.0;

/// 宽度断点（播放条布局档、曲目表列显隐、网格列数等）统一的取值：
/// 实时 `window().width`——窗口宽度变化引起的布局换档与元素显隐都
/// 即时生效（含拖动缩放途中），不做冻结。
pub fn layout_width() -> f32 {
    window().width.0
}
/// 自绘标题栏高度（交通灯居中其中）。
pub const TITLE_BAR: f32 = 40.0;
/// macOS 交通灯按钮（14pt 高）的上 / 左内边距：与窗口上下边视觉等距，
/// 写进窗口的 `title_bar.controls_offset`。
pub const TRAFFIC_LIGHTS_INSET: f32 = (TITLE_BAR - 14.0) / 2.0;
/// 底部播放条高度（含外边距），列表据此留出底部空间。
pub const BAR_SPACE: f32 = 104.0;
/// 各页内容的左右边距（页头、首页、元数据表等共用，内容线对齐）。
pub const PAGE_X: f32 = 32.0;
/// 页头大标题的字号（与行高相同、leading-none）。页头不留顶部内边距：
/// 标题框顶边与侧栏搜索框顶边同落在 `top_inset()` 上。
pub const PAGE_TITLE: f32 = 28.0;
/// 页头到正文的间距。
pub const PAGE_HEADER_PB: f32 = 20.0;
/// 标题与副标题（艺术家 / 说明）之间的竖向间距。
pub const STACK_GAP: f32 = 4.0;
/// 浮动播放条的最大宽度：窗口更宽时栏体居中、两侧留白。
pub const BAR_MAX_W: f32 = 880.0;
/// 卡片内边距、圆角、封面圆角与封面到文字的间距（首页卡与分组网格共用）。
pub const CARD_PAD: f32 = 8.0;
pub const CARD_RADIUS: f32 = 12.0;
pub const CARD_ART_RADIUS: f32 = 8.0;
pub const CARD_ART_GAP: f32 = 10.0;

/// 主体界面底色：同侧栏一样的饱和加值，但提亮度成粉彩（更亮的有色底）。
pub fn bg() -> AdaptiveColor {
    tinted(theme().background, 0.05, 0.04)
}
pub fn fg() -> AdaptiveColor {
    theme().foreground
}
pub fn muted() -> AdaptiveColor {
    theme().muted
}
pub fn muted_fg() -> AdaptiveColor {
    theme().muted_foreground
}
pub fn border() -> AdaptiveColor {
    theme().border
}
/// 凹陷控件的底（滑块轨道）：明暗两态都比 `muted` 离底色远一档。
pub fn input() -> AdaptiveColor {
    theme().input
}
/// 主色：「主题色」为强调色 / 跟随封面时返回覆盖色，否则主题默认（黑白）。
/// 在绑定 / `move ||` 里调用才会订阅覆盖信号。
pub fn primary() -> AdaptiveColor {
    crate::accent().unwrap_or_else(|| theme().primary)
}
/// 主色上的文字 / 图标：有覆盖色时统一近白（预设与封面色都压得够深），
/// 否则主题值。
pub fn primary_fg() -> AdaptiveColor {
    if crate::accent().is_some() {
        AdaptiveColor::rgb(0xffffff, 0xffffff)
    } else {
        theme().primary_foreground
    }
}
/// 预设强调色（`Neutral` / `Cover` 为 `None`，`Custom` 返回自适应强调色）。
pub fn preset_accent(color: ThemeColor) -> Option<AdaptiveColor> {
    match color {
        ThemeColor::Neutral | ThemeColor::Cover => None,
        ThemeColor::Custom(rgb) => Some(custom_accent(rgb)),
    }
}

/// 将 24-bit RGB（0xRRGGBB）转为浅色 / 深色自适应强调色。
/// 预设颜色保持原精准调校值，其余任意颜色按色相 / 饱和度生成自适应对比度。
pub fn custom_accent(rgb: u32) -> AdaptiveColor {
    match rgb {
        0xe5263f => AdaptiveColor::rgb(0xe5263f, 0xff4d63),
        0xea580c => AdaptiveColor::rgb(0xea580c, 0xfb923c),
        0x16a34a => AdaptiveColor::rgb(0x16a34a, 0x4ade80),
        0x2563eb => AdaptiveColor::rgb(0x2563eb, 0x60a5fa),
        0x9333ea => AdaptiveColor::rgb(0x9333ea, 0xc084fc),
        _ => {
            let (h, s, _) = rgb_to_hsl(rgb);
            if s < 0.08 {
                AdaptiveColor::rgb(rgb, rgb)
            } else {
                accent_of(h, s)
            }
        }
    }
}

fn rgb_to_hsl(rgb: u32) -> (f32, f32, f32) {
    let r = ((rgb >> 16) & 0xff) as f32 / 255.0;
    let g = ((rgb >> 8) & 0xff) as f32 / 255.0;
    let b = (rgb & 0xff) as f32 / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let delta = max - min;
    let mut h = if delta == 0.0 {
        0.0
    } else if (max - r).abs() < f32::EPSILON {
        60.0 * (((g - b) / delta) % 6.0)
    } else if (max - g).abs() < f32::EPSILON {
        60.0 * (((b - r) / delta) + 2.0)
    } else {
        60.0 * (((r - g) / delta) + 4.0)
    };
    if h < 0.0 {
        h += 360.0;
    }
    let l = (max + min) / 2.0;
    let s = if delta == 0.0 {
        0.0
    } else {
        delta / (1.0 - (2.0 * l - 1.0).abs())
    };
    (h, s, l)
}
/// 封面主色调（色相圈、饱和度）→ 浅 / 深色各一份强调色：饱和度与亮度
/// 压进可读范围，避免荧光色或太浅看不清。
pub fn accent_of(hue: f32, saturation: f32) -> AdaptiveColor {
    let s = saturation.clamp(0.45, 0.85);
    AdaptiveColor::new(hsla(hue, s, 0.42, 1.0), hsla(hue, s, 0.62, 1.0))
}
/// 「跟随封面」时向封面色相轻调的底色：保留各模式的透明，只加封面色
/// 的饱和（`store::tint` 信号，读取即订阅）。`sat_add` 是额外饱和度
///（0..1），`light` 是亮度加减（非 0 时夹在 0.04..0.96，让白底变成
/// 仍有色的粉彩）。
fn tinted(base: AdaptiveColor, sat_add: f32, light: f32) -> AdaptiveColor {
    let Some((h, s)) = crate::tint() else {
        return base;
    };
    base.map(|c| {
        let l = if light == 0.0 {
            c.l
        } else {
            (c.l + light).clamp(0.04, 0.96)
        };
        hsla(h, (s * 0.35 + sat_add).min(0.5), l, c.a)
    })
}
/// 主侧边栏与设置弹窗左栏的底色：压暗一档，比右侧内容区深（也多一点饱和）。
pub fn sidebar() -> AdaptiveColor {
    tinted(theme().sidebar, 0.05, -0.04)
}
pub fn sidebar_fg() -> AdaptiveColor {
    theme().sidebar_foreground
}
pub fn sidebar_border() -> AdaptiveColor {
    theme().sidebar_border
}
/// 浮动播放条的底色：macOS 上半透明（下面有背景模糊）；Windows 上不透明
/// 的 card 色，因为那里不做背景模糊（见 `frame::bar::player_bar`），半透明会让
/// 底下的封面直接透出来。
pub fn bar() -> AdaptiveColor {
    #[cfg(target_os = "windows")]
    return tinted(theme().card, 0.05, 0.0);
    #[cfg(not(target_os = "windows"))]
    tinted(theme().color("bar").unwrap_or(theme().card), 0.05, 0.0)
}
/// 最弱一级文字（列头、占位）。
pub fn faint() -> AdaptiveColor {
    theme().color("faint").unwrap_or(theme().muted_foreground)
}
/// 行的悬停底色。
pub fn hover() -> AdaptiveColor {
    theme().color("hover").unwrap_or(theme().accent)
}

/// 「喜欢」的红色（心形的描边与填充）。
pub fn like_red() -> AdaptiveColor {
    AdaptiveColor::rgb(0xe5484d, 0xf2555a)
}

/// 音质徽章的颜色：HQ 绿、SQ 蓝、Hi-Res 黄，其它标签回落 muted。
/// 深色的绿 / 黄压暗一档（500 阶），纯描边小标在暗底上 400 阶太亮。
pub fn quality_color(tag: &str) -> AdaptiveColor {
    match tag {
        "HQ" => AdaptiveColor::rgb(0x16a34a, 0x22c55e),
        "SQ" => AdaptiveColor::rgb(0x2563eb, 0x60a5fa),
        "Hi-Res" => AdaptiveColor::rgb(0xca8a04, 0xeab308),
        _ => muted_fg(),
    }
}

/// 全屏页上的白色（`alpha` 透明度）。
pub fn white_a(alpha: f32) -> AdaptiveColor {
    AdaptiveColor::rgb(0xffffff, 0xffffff).opacity(alpha)
}

/// 全屏页上的黑色（`alpha` 透明度）。
pub fn black_a(alpha: f32) -> AdaptiveColor {
    AdaptiveColor::rgb(0x000000, 0x000000).opacity(alpha)
}

/// 页面顶部留给标题栏的高度：macOS 交通灯居中在 [`TITLE_BAR`] 里；Windows
/// 的标题栏按钮在右上角，高度由系统报告。读取即订阅（进出全屏时变化）。
pub fn top_inset() -> f32 {
    let bar = nsh_core::element::desktop::title_bar();
    bar.top.0.max(TITLE_BAR)
}

/// 右上角被窗口按钮占去的宽度（Windows 约 138 pt，按钮由 NSH 画、经
/// `title_bar().right` 报告；macOS 为 0）。读取即订阅（进出全屏时变化）。
pub fn controls_right() -> f32 {
    nsh_core::element::desktop::title_bar().right.0
}
