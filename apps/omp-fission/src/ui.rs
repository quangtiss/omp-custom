//! Graphite-styled desktop UI: top bar, tab strip, session rail, transcript,
//! composer and activity rail, ported from omp-web's CSS.

use crate::*;
use fission::theme::DesignMode;
use fission::op::{
    BorderSides, GradientExtend, LineCap, LineJoin, Stroke, TextLineBreakPolicy, TextOverflow,
    TextTypography,
};
use fission::theme::{
    ColorTokens, ComponentStateStyles, RadiusTokens, ResolvedComponentStyle, SpacingTokens, Theme,
    Tokens, TypographyTokens,
};
use fission::widgets::{Spacer, Spinner, SpinnerMotion};

// ── palette (ui/theme.css) ─────────────────────────────────────────────

const BG: u32 = 0x0d1017;
const BG2: u32 = 0x141926;
const BG3: u32 = 0x1b2233;
const ELEVATED: u32 = 0x1a2130;
const BORDER: u32 = 0x263044;
const BORDER_MUTED: u32 = 0x1e2636;
const BORDER_STRONG: u32 = 0x3a4a68;
const TEXT: u32 = 0xe9edf7;
const TEXT2: u32 = 0xc4cddd;
const DIM: u32 = 0x8d99ad;
const MUTED: u32 = 0x98a5ba;
const ACCENT: u32 = 0x8b7cff;
const ACCENT_BRIGHT: u32 = 0xb3a8ff;
const ACCENT_DIM: u32 = 0x211f3a;
const SUCCESS: u32 = 0x5fd0a0;
const WARNING: u32 = 0xf0b866;
const ERROR: u32 = 0xf27c87;
// Secondary hues so roles and states read apart at a glance.
const INFO: u32 = 0x6fb2ff;
const TEAL: u32 = 0x4fd1c5;
const PURPLE: u32 = 0xb18cff;
const PINK: u32 = 0xf28bb4;

/// Long unbroken tokens (paths, JSON, one-line bash) must wrap by character
/// instead of painting past their box.
fn any_wrap() -> TextTypography {
    TextTypography {
        line_break: TextLineBreakPolicy::Anywhere,
        ..Default::default()
    }
}

/// The app ships one typeface for every platform: IBM Plex Mono.
fn mono_family() -> &'static str {
    "Sono"
}

static FONTS: [fission::theme::PackagedFont; 9] = [
    fission::theme::PackagedFont {
        family: "Be Vietnam Pro",
        weight: 400,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/BeVietnamPro-Regular.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Be Vietnam Pro",
        weight: 500,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/BeVietnamPro-Medium.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Be Vietnam Pro",
        weight: 600,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/BeVietnamPro-SemiBold.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Be Vietnam Pro",
        weight: 700,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/BeVietnamPro-Bold.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Be Vietnam Pro",
        weight: 400,
        style: fission::theme::PackagedFontStyle::Italic,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/BeVietnamPro-Italic.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Sono",
        weight: 400,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/Sono-400.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Sono",
        weight: 500,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/Sono-500.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Sono",
        weight: 600,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/Sono-600.ttf"),
        axes: &[],
    },
    fission::theme::PackagedFont {
        family: "Sono",
        weight: 700,
        style: fission::theme::PackagedFontStyle::Normal,
        format: "truetype",
        data: include_bytes!("../Resources/Fonts/Sono-700.ttf"),
        axes: &[],
    },
];

/// 1000000 -> "1.0M", 65536 -> "64k"; used for context/output sizes.
fn fmt_tokens(n: u64) -> String {
    if n >= 1_000_000 {
        format!("{:.1}M", n as f64 / 1_000_000.0)
    } else if n >= 1_000 {
        format!("{}k", n / 1_000)
    } else {
        n.to_string()
    }
}

/// Stable accent per conversation/group, so the rail is not one flat grey.
fn thread_accent(key: &str) -> Color {
    const HUES: [u32; 6] = [0x8b7cff, 0x4fc3f7, 0x5fd0a0, 0xf0b866, 0xf28bb4, 0x4fd1c5];
    let mut h = 0u32;
    for b in key.bytes() {
        h = h.wrapping_mul(31).wrapping_add(b as u32);
    }
    c(HUES[(h % HUES.len() as u32) as usize])
}

/// theme.css `--omp-selected-bg`: the resting hover tint for controls.
fn hover_bg() -> Color {
    ca(0xffffff, 0.07)
}

fn c(hex: u32) -> Color {
    Color {
        r: (hex >> 16) as u8,
        g: (hex >> 8) as u8,
        b: hex as u8,
        a: 255,
    }
}

/// Stable brand-ish colour per provider; unknown providers stay neutral.
fn provider_color(provider: &str) -> Color {
    match provider {
        "commandcode" => c(0x8b7cff),
        "omniroute" => c(0x4fc3f7),
        "openrouter" => c(0x5fd0a0),
        "deepinfra" => c(0xf0b866),
        "openai" => c(0x9aa7bb),
        "anthropic" => c(0xe8a687),
        "google" => c(0x6fb2ff),
        _ => c(0x9aa7bb),
    }
}

fn ca(hex: u32, alpha: f32) -> Color {
    c(hex).with_alpha((alpha.clamp(0.0, 1.0) * 255.0) as u8)
}

fn stroke(color: Color) -> Stroke {
    Stroke {
        fill: Fill::Solid(color),
        width: 1.0,
        dash_array: None,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        dash_offset: 0.0,
        trim: None,
    }
}

fn theme() -> Theme {
    let mut t = Tokens::default();
    t.colors = ColorTokens {
        primary: c(ACCENT),
        on_primary: c(0x0d1017),
        primary_hover: c(ACCENT_BRIGHT),
        primary_subtle: c(ACCENT_DIM),
        secondary: c(BG3),
        on_secondary: c(TEXT),
        surface: c(BG2),
        on_surface: c(TEXT),
        surface_raised: c(ELEVATED),
        surface_sunken: c(0x0a0d13),
        background: c(BG),
        on_background: c(TEXT),
        error: c(ERROR),
        on_error: c(0x1f1f1f),
        success: c(SUCCESS),
        warning: c(WARNING),
        info: c(0x6fb2ff),
        border: c(BORDER),
        border_strong: c(BORDER_STRONG),
        divider: c(BORDER_MUTED),
        text_primary: c(TEXT),
        text_secondary: c(TEXT2),
        text_muted: c(DIM),
        text_link: c(0x9d8fff),
        heading: c(0xf2f5ff),
        focus_ring: c(ACCENT),
        accent: c(ACCENT),
        on_accent: c(0x0d1017),
        card: Some(c(ELEVATED)),
        on_card: Some(c(TEXT)),
        popover: Some(c(ELEVATED)),
        on_popover: Some(c(TEXT)),
        muted: Some(c(MUTED)),
        on_muted: Some(c(TEXT2)),
        destructive: Some(c(ERROR)),
        on_destructive: Some(c(0x0d1017)),
        input: Some(c(BG2)),
        ..t.colors.clone()
    };
    t.spacing = SpacingTokens {
        none: 0.0,
        xxs: 2.0,
        xs: 4.0,
        s: 6.0,
        ms: 8.0,
        m: 10.0,
        ml: 12.0,
        l: 14.0,
        xl: 18.0,
        xxl: 24.0,
        xxxl: 32.0,
        xxxxl: 40.0,
    };
    let mut ty = TypographyTokens::default();
    ty.font_family_sans = "Be Vietnam Pro".into();
    ty.font_family_mono = "Sono".into();
    ty.font_size_xs = 12.0;
    ty.font_size_sm = 14.0;
    ty.font_size_base = 16.0;
    ty.font_size_lg = 16.0;
    ty.font_size_xl = 17.0;
    ty.label_large_size = 16.0;
    ty.body_medium_size = 16.0;
    ty.body_large_size = 16.0;
    ty.heading_size = 20.0;
    ty.heading2_size = 24.0;
    ty.heading1_size = 30.0;
    // IBM Plex Mono Regular is light at UI sizes; keep the base at 400.
    ty.font_weight_regular = 400;
    ty.font_weight_medium = 500;
    ty.font_weight_semibold = 600;
    ty.font_weight_bold = 700;
    ty.line_height_normal = 1.5;
    ty.line_height_relaxed = 1.65;
    ty.line_height_snug = 1.35;
    t.typography = ty;
    t.radii = RadiusTokens {
        none: 0.0,
        small: 6.0,
        medium: 8.0,
        large: 10.0,
        xl: 12.0,
        xxl: 16.0,
        full: 999.0,
    };
    Theme::from_tokens(t, DesignMode::Dark)
}

fn hairline() -> Color {
    ca(0x2e3950, 0.8)
}

// ── small builders ─────────────────────────────────────────────────────

/// `replace_component_recipe` also drops the recipe's hover state, so declare
/// it here: without it every control feels dead under the cursor.
fn hover(
    base: ButtonStyleOverride,
    bg: Color,
    fg: Option<Color>,
) -> ButtonStyleOverride {
    let fg = fg.or(base.text_color);
    ButtonStyleOverride {
        state_styles: Some(ComponentStateStyles {
            default: ResolvedComponentStyle {
                background: base.background_fill.clone(),
                text_color: base.text_color,
                ..Default::default()
            },
            hover: Some(ResolvedComponentStyle {
                background: Some(Fill::Solid(bg)),
                text_color: fg,
                ..Default::default()
            }),
            active: Some(ResolvedComponentStyle {
                background: Some(Fill::Solid(bg)),
                text_color: fg,
                ..Default::default()
            }),
            ..Default::default()
        }),
        ..base
    }
}

fn pill_style(bg: u32, border: Color, fg: u32, radius: f32) -> ButtonStyleOverride {
    hover(
        ButtonStyleOverride {
        replace_component_recipe: true,
        background_fill: Some(Fill::Solid(c(bg))),
        text_color: Some(c(fg)),
        border: Some(stroke(border)),
        corner_radius: Some(radius),
        height: Some(26.0),
            padding: Some([9.0, 9.0, 0.0, 0.0]),
            font_size: Some(12.0),
            shadows: Some(Vec::new()),
            ..Default::default()
        },
        hover_bg(),
        Some(c(TEXT)),
    )
}
fn ghost_style(fg: u32) -> ButtonStyleOverride {
    // A resting surface and border make icon-only controls read as buttons,
    // not decoration; hover brightens both.
    hover(
        ButtonStyleOverride {
        replace_component_recipe: true,
        background_fill: Some(Fill::Solid(ca(0xffffff, 0.05))),
        text_color: Some(c(fg)),
        border: Some(stroke(ca(0xffffff, 0.10))),
        corner_radius: Some(8.0),
        width: Some(28.0),
        height: Some(28.0),
            padding: Some([0.0; 4]),
            font_size: Some(15.0),
            shadows: Some(Vec::new()),
            ..Default::default()
        },
        ca(0xffffff, 0.11),
        Some(c(TEXT)),
    )
}
// ── components ─────────────────────────────────────────────────────────

fission_component! {
    pub Dot<AppState>
    view(_d, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let (dot, _) = state.dot();
    } =>
    Container(Spacer(flex_grow: 1.0))
        .width_length(Length::points(8.0))
        .height_length(Length::points(8.0))
        .border_radius(4.0)
        .bg(dot)
}

fission_component! {
    pub Topbar<AppState>
    view(_t, state, cx) {
        let tab = state.tab();
        let (dot, _) = state.dot();
        let proj = basename(&tab.cwd);
        let toast = state.toast.clone();
        let update_latest = state.update_latest.clone();
        let refreshing = state
            .refreshing_until
            .map(|t| t > std::time::Instant::now())
            .unwrap_or(false);
    } =>
    Container(
        HStack(spacing: 10.0, children: [
            Container(Spacer(flex_grow: 1.0))
                .width_length(Length::points(9.0))
                .height_length(Length::points(9.0))
                .border_radius(4.5)
                .bg(dot),
            HStack(spacing: 7.0, children: [
                Text(proj).size(14.0).weight(650).color(c(TEXT)).max_lines(1).overflow(TextOverflow::Ellipsis),
                Text("›").size(13.0).color(c(DIM)),
                Text(tab.title.clone())
                    .size(13.5)
                    .color(c(TEXT2))
                    .max_lines(1)
                    .overflow(TextOverflow::Ellipsis)
                    .max_width(640.0),
            ]),
            if let Some(v) = update_latest.clone() {
                Button(
                    child: HStack(spacing: 6.0, children: [
                        Widget::from(
                            Icon::svg(fission::icons::material::navigation::refresh::regular())
                                .size(13.0)
                                .color(c(ACCENT_BRIGHT))
                                .semantic_label("Có bản cập nhật"),
                        ),
                        Text(format!("Cập nhật v{v}"))
                            .size(11.0)
                            .weight(650)
                            .color(c(ACCENT_BRIGHT)),
                    ]),
                    variant: ButtonVariant::Ghost,
                    style: Some(hover(ButtonStyleOverride {
                        replace_component_recipe: true,
                        background_fill: Some(Fill::Solid(ca(ACCENT, 0.14))),
                        text_color: Some(c(ACCENT_BRIGHT)),
                        border: Some(stroke(ca(ACCENT, 0.40))),
                        corner_radius: Some(999.0),
                        height: Some(26.0),
                        padding: Some([10.0, 10.0, 3.0, 3.0]),
                        font_size: Some(11.0),
                        shadows: Some(Vec::new()),
                        ..Default::default()
                    }, ca(ACCENT, 0.24), Some(c(TEXT)))),
                    motion: Some(ButtonMotion::HoverPressScale),
                    on_press: with_reducer!(cx.build, ShowUpdate, show_update),
                )
            } else {
                EmptyWidget()
            },
            if let Some((msg, _)) = toast {
                Container(Text(msg).size(11.0).weight(600).color(c(SUCCESS)).max_lines(1).overflow(TextOverflow::Ellipsis))
                    .padding_directional([9.0, 9.0, 4.0, 4.0])
                    .border_radius(999.0)
                    .bg(ca(SUCCESS, 0.10))
                    .border(ca(SUCCESS, 0.25), 1.0)
            } else {
                EmptyWidget()
            },
            Spacer(flex_grow: 1.0),
            Button(
                child: if refreshing {
                    Widget::from(Spinner {
                        id: WidgetId::explicit("omp.topbar.refresh"),
                        color: Some(c(ACCENT)),
                        motion: Some(SpinnerMotion::Pulse),
                        label: Some("Đang làm mới".into()),
                    })
                } else {
                    Widget::from(
                        Icon::svg(fission::icons::material::navigation::refresh::regular())
                            .size(16.0)
                            .color(c(TEXT2))
                            .semantic_label("Reload sessions"),
                    )
                },
                variant: ButtonVariant::Ghost,
                style: Some(ghost_style(TEXT2)),
                motion: Some(ButtonMotion::HoverPressScale),
                on_press: with_reducer!(cx.build, Refresh, refresh),
            ),
            Button(
                child: Widget::from(
                    Icon::svg(fission::icons::material::navigation::more_horiz::regular())
                        .size(16.0)
                        .color(c(TEXT2))
                        .semantic_label("More"),
                ),
                variant: ButtonVariant::Ghost,
                style: Some(ghost_style(TEXT2)),
                motion: Some(ButtonMotion::HoverPressScale),
                on_press: with_reducer!(cx.build, OpenMore, open_more),
            ),
        ]),
    )
    .height_length(Length::points(48.0))
    .padding_directional([16.0, 14.0, 0.0, 0.0])
    .border_bottom(hairline(), 1.0)
}

fission_component! {
    pub SessionRow<AppState> {
        props { title: String, path: String, age: String, active: bool, running: bool, done: bool, held: bool }
    }
    view(r, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
    } =>
    Button(
        child: Column(gap: 2.0, children: [
            HStack(spacing: 6.0, children: [
                Container(Spacer(flex_grow: 1.0))
                    .width_length(Length::points(6.0))
                    .height_length(Length::points(6.0))
                    .border_radius(3.0)
                    .bg(thread_accent(&r.path)),
                Text(r.title.clone())
                    .size(13.0)
                    .weight(if r.active { 600 } else { 400 })
                    .color(c(if r.active { TEXT } else { TEXT2 }))
                    .max_lines(1)
                    .overflow(TextOverflow::Ellipsis)
                    .flex_grow(1.0),
            ]),
            if r.running {
                HStack(spacing: 6.0, children: [
                    Widget::from(Spinner {
                        id: WidgetId::explicit(&format!("omp.rail.spin.{}", r.path)),
                        color: Some(c(INFO)),
                        motion: Some(SpinnerMotion::Pulse),
                        label: Some("Đang trả lời".into()),
                    }),
                    Text(format!("{} · responding", r.age))
                        .size(10.5)
                        .color(c(INFO)),
                    if r.held {
                        Widget::from(
                            Icon::svg(fission::icons::material::action::lock::regular())
                                .size(10.0)
                                .color(c(WARNING))
                                .semantic_label("Đang mở ở nơi khác"),
                        )
                    } else {
                        EmptyWidget()
                    },
                ])
            } else if r.done {
                HStack(spacing: 6.0, children: [
                    Container(Spacer(flex_grow: 1.0))
                        .width_length(Length::points(7.0))
                        .height_length(Length::points(7.0))
                        .border_radius(3.5)
                        .bg(c(SUCCESS)),
                    Text(r.age.clone()).size(10.5).color(c(DIM)),
                    Spacer(flex_grow: 1.0),
                    Text("Done")
                        .size(10.0)
                        .weight(650)
                        .color(c(SUCCESS)),
                ])
            } else {
                HStack(spacing: 5.0, children: [
                    Text(r.age.clone()).size(10.5).color(c(DIM)),
                    if r.held {
                        Widget::from(
                            Icon::svg(fission::icons::material::action::lock::regular())
                                .size(10.0)
                                .color(c(WARNING))
                                .semantic_label("Đang mở ở nơi khác"),
                        )
                    } else {
                        EmptyWidget()
                    },
                ])
            },
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(if r.active {
                ca(ACCENT, 0.12)
            } else {
                Color::TRANSPARENT
            })),
            text_color: Some(c(if r.active { TEXT } else { TEXT2 })),
            border: None,
            corner_radius: Some(7.0),
            height: None,
            padding: Some([8.0, 8.0, 6.0, 6.0]),
            font_size: Some(13.0),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, hover_bg(), None)),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: cx.bind(Open(r.path.clone()), reduce!(open_session)),
    )
}


fission_component! {
    pub SessionLine<AppState> {
        props { title: String, path: String, age: String, active: bool, running: bool, done: bool, held: bool }
    }
    view(l, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
    } =>
    HStack(spacing: 2.0, children: [
        Container(
            SessionRow(
                l.title.clone(),
                l.path.clone(),
                l.age.clone(),
                l.active,
                l.running,
                l.done,
                l.held,
            ),
        )
        .flex_grow(1.0),
        Button(
            child: Widget::from(
                Icon::svg(fission::icons::material::navigation::more_horiz::regular())
                    .size(14.0)
                    .color(c(DIM))
                    .semantic_label("Session actions"),
            ),
            variant: ButtonVariant::Ghost,
            style: Some(hover(ButtonStyleOverride {
                replace_component_recipe: true,
                background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                text_color: Some(c(DIM)),
                border: None,
                corner_radius: Some(6.0),
                width: Some(24.0),
                height: Some(24.0),
                padding: Some([0.0; 4]),
                font_size: Some(13.0),
                shadows: Some(Vec::new()),
                ..Default::default()
            }, hover_bg(), Some(c(TEXT)))),
            on_press: cx.bind(SessionMenu(l.path.clone()), reduce!(session_menu)),
        ),
    ])
}

fission_component! {
    pub GroupView<AppState> {
        props { cwd: String, rows: Vec<Sess>, collapsed: bool, active: String }
    }
    view(g, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let archived = g.cwd == ARCHIVED;
        let name = if archived { "Archived".to_string() } else { tilde(&g.cwd) };
        let count = g.rows.len();
    } =>
    Column(gap: 6.0, children: [
        Button(
            child: HStack(spacing: 6.0, children: [
                Widget::from(
                    Icon::svg(if g.collapsed {
                        fission::icons::material::navigation::chevron_right::regular()
                    } else {
                        fission::icons::material::navigation::expand_more::regular()
                    })
                    .size(14.0)
                    .color(c(MUTED)),
                ),
                Widget::from(
                    if archived {
                        Icon::svg(fission::icons::material::content::archive::regular()).size(13.0).color(c(MUTED))
                    } else {
                        Icon::svg(fission::icons::material::file::folder::regular()).size(13.0).color(thread_accent(&g.cwd))
                    },
                ),
                Text(name).size(12.5).weight(650).color(c(TEXT2)).max_lines(1).overflow(TextOverflow::Ellipsis),
                Spacer(flex_grow: 1.0),
                Container(Text(format!("{count}")).size(10.0).color(thread_accent(&g.cwd)))
                    .padding_directional([7.0, 7.0, 3.0, 3.0])
                    .border_radius(999.0)
                    .bg(ca(0x8b7cff, 0.10)),
            ]),
            variant: ButtonVariant::Ghost,
            style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                background_fill: Some(Fill::Solid(ca(0xffffff, 0.055))),
                text_color: Some(c(TEXT2)),
                border: Some(stroke(ca(0xffffff, 0.12))),
                corner_radius: Some(8.0),
                height: Some(32.0),
                padding: Some([8.0, 8.0, 8.0, 8.0]),
                font_size: Some(12.5),
                shadows: Some(Vec::new()),
                ..Default::default()
            }, ca(0xffffff, 0.10), None)),
            width_length: Length::percent(100.0),
            motion: Some(ButtonMotion::HoverPressScale),
            on_press: cx.bind(Toggle(g.cwd.clone()), reduce!(toggle)),
        ),
        if !g.collapsed {
            Container(
                Column(gap: 0.0, children: [
                    for row in g.rows.iter().cloned() {
                        SessionLine(
                            row.title.clone(),
                            row.path.clone(),
                            row.age.clone(),
                            row.path == g.active,
                            state.row_status(&row.path).0,
                            state.row_status(&row.path).1,
                            row.held,
                            key: row.path.clone(),
                        )
                    }
                ]),
            )
            .padding_directional([7.0, 0.0, 3.0, 2.0])
            .border_start(c(BORDER_MUTED), 1.0),
        }
    ])
}

fission_component! {
    pub Rail<AppState> {
        props { width: f32 }
    }
    view(r, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let groups = state.visible_groups();
        // Exactly one row lights up: the chat on screen. Other live tabs keep
        // running (and badge) but must not pretend to be selected.
        let active_path = state.tab().path.clone().unwrap_or_default();
        let empty = if state.search.trim().is_empty() {
            "No sessions yet.".to_string()
        } else {
            "No session matches this search.".to_string()
        };
    } =>
    Container(
        Column(gap: 14.0, children: [
            Button(
                child: HStack(spacing: 8.0, children: [
                    Spacer(flex_grow: 1.0),
                    Widget::from(
                        Icon::svg(fission::icons::material::content::add::regular())
                            .size(16.0)
                            .color(c(0x0d1017)),
                    ),
                    Text("New chat".to_string()).size(13.0).weight(650).color(c(0x0d1017)),
                    Spacer(flex_grow: 1.0),
                ]),
                variant: ButtonVariant::Ghost,
                style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                    background_fill: Some(Fill::LinearGradient {
                        start: (0.0, 0.0),
                        end: (1.0, 1.0),
                        stops: vec![(0.0, c(0xa496ff)), (0.55, c(ACCENT)), (1.0, c(0x6a7dff))],
                        extend: GradientExtend::Pad,
                    }),
                    text_color: Some(c(0x0d1017)),
                    border: None,
                    corner_radius: Some(8.0),
                    height: Some(36.0),
                    padding: Some([8.0, 8.0, 9.0, 9.0]),
                    font_size: Some(13.0),
                    shadows: Some(Vec::new()),
                    ..Default::default()
                }, c(ACCENT_BRIGHT), Some(c(0x0d1017)))),
                width_length: Length::percent(100.0),
                motion: Some(ButtonMotion::HoverPressScale),
                on_press: with_reducer!(cx.build, NewChat, new_chat),
            ),
            Container(TextInput(
                bind: state.search,
                placeholder: Some("Search sessions".into()),
                border_radius: Some(8.0),
                focus_border_color: Some(c(ACCENT)),
                focus_border_width: Some(1.5),
            ))
            .height_length(Length::points(32.0)),
            HStack(spacing: 6.0, children: [
                Text("Recent")
                    .size(11.0)
                    .weight(650)
                    .color(c(MUTED)),
                Spacer(flex_grow: 1.0),
            ]),
            if groups.is_empty() {
                Text(empty).size(12.5).color(c(DIM))
            } else {
                Container(
                    Scroll(
                        id: WidgetId::explicit("omp.rail"),
                        direction: FlexDirection::Column,
                        show_scrollbar: false,
                        flex_grow: 1.0,
                        flex_shrink: 1.0,
                        child: Column(gap: 8.0, children: [
                            for (cwd, rows) in groups {
                                GroupView(
                                    cwd.clone(),
                                    rows,
                                    state.collapsed.contains(&cwd),
                                    active_path.clone(),
                                    key: cwd.clone(),
                                )
                            }
                        ]),
                    )
                )
                .flex_grow(1.0)
                .width_length(Length::percent(100.0))
            },
        ]),
    )
    .width_length(Length::points(r.width))
    .height_length(Length::percent(100.0))
    .padding_directional([10.0, 10.0, 14.0, 18.0])
    .bg(c(0x1a1a1a))
    .border_sides(BorderSides {
        right: Some(stroke(hairline())),
        ..Default::default()
    })
}

fission_component! {
    pub ToolCard<AppState> {
        props { index: usize, name: String, hint: String, detail: String, failed: bool, done: bool, expanded: bool }
    }
    view(t, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let mark = if t.failed { c(ERROR) } else if t.done { c(TEAL) } else { c(ACCENT) };
        let bg = if t.failed {
            ca(ERROR, 0.06)
        } else if t.done {
            ca(SUCCESS, 0.04)
        } else {
            c(BG2)
        };
        let show_detail = t.expanded && !t.detail.is_empty();
    } =>
    Button(
        child: Column(gap: 6.0, children: [
            HStack(spacing: 8.0, children: [
                Container(Spacer(flex_grow: 1.0))
                    .width_length(Length::points(3.0))
                    .height_length(Length::points(14.0))
                    .border_radius(1.5)
                    .bg(mark),
                Text(t.name.clone())
                    .size(12.5)
                    .family(mono_family())
                    .weight(550)
                    .color(c(TEXT)),
                Text(t.hint.clone())
                    .size(12.0)
                    .family(mono_family())
                    .color(c(DIM))
                    .max_lines(1)
                    .overflow(TextOverflow::Ellipsis)
                    .flex_grow(1.0),
                Widget::from(
                    Icon::svg(if t.expanded {
                        fission::icons::material::navigation::expand_more::regular()
                    } else {
                        fission::icons::material::navigation::chevron_right::regular()
                    })
                    .size(14.0)
                    .color(c(DIM)),
                ),
            ]),
            if show_detail {
                Container(
                    Text(t.detail.clone())
                        .size(12.5)
                        .family(mono_family())
                        .line_height(18.0)
                        .color(c(TEXT2))
                        .typography(any_wrap())
                        .selectable(true),
                )
                .padding_all(10.0)
                .border_radius(6.0)
                .bg(c(0x181818))
                .clip_overflow(true)
            } else {
                EmptyWidget()
            },
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(bg)),
            text_color: Some(c(TEXT)),
            border: Some(stroke(c(BORDER_MUTED))),
            corner_radius: Some(8.0),
            padding: Some([10.0, 10.0, 6.0, 6.0]),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, hover_bg(), None)),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: cx.bind(ToggleTool(t.index), reduce!(toggle_tool)),
    )
}

fission_component! {
    pub ActivityGroup<AppState> {
        props { index: usize }
    }
    view(a, state, cx) {
        let tab = state.tab();
        let msgs = &tab.msgs;
        let end = {
            let mut e = a.index;
            while e < msgs.len() && is_activity(msgs[e].kind) {
                e += 1;
            }
            e
        };
        let count = end - a.index;
        let open = msgs.get(a.index).map(|m| m.group_open).unwrap_or(false);
        let running = msgs[a.index..end]
            .iter()
            .any(|m| m.kind == Kind::Tool && !m.done);
        let summary = match msgs.get(end.saturating_sub(1)) {
            Some(m) if m.kind == Kind::Tool => {
                let mut s = if m.done {
                    m.name.clone()
                } else {
                    format!("Đang chạy {}", m.name)
                };
                if !m.hint.is_empty() {
                    s.push_str(" · ");
                    s.push_str(&m.hint);
                }
                s
            }
            Some(_) => {
                if tab.busy {
                    "Đang suy nghĩ…".to_string()
                } else {
                    "Đã suy nghĩ".to_string()
                }
            }
            None => "Hoạt động".to_string(),
        };
    } =>
    Column(gap: 6.0, children: [
        Button(
            child: HStack(spacing: 8.0, children: [
                if running {
                    Widget::from(Spinner {
                        id: WidgetId::explicit(&format!("omp.act.spin.{}", a.index)),
                        color: Some(c(PURPLE)),
                        motion: Some(SpinnerMotion::Pulse),
                        label: Some("Đang chạy".into()),
                    })
                } else {
                    Widget::from(
                        Icon::svg(fission::icons::material::social::psychology::regular())
                            .size(12.0)
                            .color(c(PURPLE)),
                    )
                },
                Text(summary)
                    .size(11.5)
                    .weight(600)
                    .color(c(PURPLE))
                    .max_lines(1)
                    .overflow(TextOverflow::Ellipsis)
                    .flex_grow(1.0),
                Text(format!("{count} bước")).size(10.0).color(c(MUTED)),
                Widget::from(
                    Icon::svg(if open {
                        fission::icons::material::navigation::expand_more::regular()
                    } else {
                        fission::icons::material::navigation::chevron_right::regular()
                    })
                    .size(13.0)
                    .color(ca(PURPLE, 0.7)),
                ),
            ]),
            variant: ButtonVariant::Ghost,
            style: Some(hover(ButtonStyleOverride {
                replace_component_recipe: true,
                background_fill: Some(Fill::Solid(ca(0xffffff, 0.035))),
                text_color: Some(c(TEXT2)),
                border: Some(stroke(ca(PURPLE, 0.18))),
                corner_radius: Some(8.0),
                height: Some(28.0),
                padding: Some([10.0, 10.0, 5.0, 5.0]),
                font_size: Some(11.5),
                shadows: Some(Vec::new()),
                ..Default::default()
            }, ca(PURPLE, 0.10), None)),
            width_length: Length::percent(100.0),
            motion: Some(ButtonMotion::HoverPressScale),
            on_press: cx.bind(ToggleActivity(a.index), reduce!(toggle_activity)),
        ),
        if open {
            Container(Column(gap: 6.0, children: [
                for i in a.index..end {
                    ActivityPart(i, key: i)
                }
            ]))
            .padding_directional([8.0, 0.0, 0.0, 2.0])
            .border_start(ca(PURPLE, 0.35), 2.0)
        } else {
            EmptyWidget()
        },
    ])
}

fission_component! {
    pub ActivityPart<AppState> {
        props { index: usize }
    }
    view(p, state, cx) {
        let m = &state.tab().msgs[p.index];
        let think_h = (cx.view.viewport_size().height * 0.55).clamp(180.0, 460.0);
    } =>
    if m.kind == Kind::Thinking {
        if m.text.trim().is_empty() {
            EmptyWidget()
        } else {
            Container(
                Scroll(
                    id: WidgetId::explicit(&format!("omp.think.{}", p.index)),
                    direction: FlexDirection::Column,
                    show_scrollbar: true,
                    height: Some(think_h),
                    child: Column(children: [
                        Text(m.text.clone())
                            .size(12.5)
                            .color(c(TEXT2))
                            .line_height(18.5)
                            .typography(any_wrap())
                            .selectable(true),
                        Scroll(
                            id: WidgetId::explicit(&format!("omp.think.end.{}", p.index)),
                            direction: FlexDirection::Column,
                            height: Some(1.0),
                            child: EmptyWidget(),
                        ),
                    ]),
                ),
            )
            .padding_all(10.0)
            .bg(ca(PURPLE, 0.05))
            .border_radius(6.0)
            .clip_overflow(true)
        }
    } else {
        ToolCard(
            p.index,
            m.name.clone(),
            m.hint.clone(),
            m.detail.clone(),
            m.failed,
            m.done,
            m.expanded,
        )
    }
}

fission_component! {
    pub TranscriptRow<AppState> {
        props { index: usize }
    }
    view(r, state, cx) {
        let tab = state.tab();
        let m = &tab.msgs[r.index];
        let start = r.index == 0 || !is_activity(tab.msgs[r.index - 1].kind);
    } =>
    if is_activity(m.kind) {
        if start {
            ActivityGroup(r.index)
        } else {
            EmptyWidget()
        }
    } else {
        Turn(
            r.index,
            m.kind as u8,
            m.text.clone(),
            format!("omp.msg.{}", r.index),
            m.name.clone(),
            m.hint.clone(),
            m.detail.clone(),
            m.failed,
            m.done,
            m.expanded,
        )
    }
}

fission_component! {
    pub Turn<AppState> {
        props { index: usize, kind: u8, text: String, id: String, name: String, hint: String, detail: String, failed: bool, done: bool, expanded: bool }
    }
    view(m, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let think_h = (cx.view.viewport_size().height * 0.55).clamp(180.0, 460.0);
    } =>
    if m.kind == 0 {
        HStack(spacing: 0.0, children: [
            Spacer(flex_grow: 1.0),
            Container(
                Column(gap: 4.0, children: [
                    HStack(spacing: 5.0, children: [
                        Spacer(flex_grow: 1.0),
                        Text("You").size(10.5).weight(650).color(ca(PINK, 0.9)),
                    ]),
                    Container(
                        // line_height takes points, not a multiplier: 13.5 * 1.5
                        Text(m.text.clone())
                            .size(14.0)
                            .line_height(21.0)
                            .typography(any_wrap())
                            .selectable(true),
                    )
                        .padding([14.0, 14.0, 10.0, 10.0])
                        .border_radius(12.0)
                        .border(ca(ACCENT, 0.28), 1.0)
                        .bg(ca(ACCENT, 0.07))
                        .clip_overflow(true),
                ]),
            )
            .width_length(Length::percent(82.0)),
        ])
    } else if m.kind == 1 {
        HStack(spacing: 0.0, children: [
            Container(
                Container(RichBody(m.text.clone(), m.index))
                    .clip_overflow(true),
            )
                .flex_grow(1.0)
                .width_length(Length::percent(100.0))
                .id(WidgetId::explicit(&m.id)),
        ])
    } else if m.kind == 2 {
        ToolCard(
            m.index,
            m.name.clone(),
            m.hint.clone(),
            m.detail.clone(),
            m.failed,
            m.done,
            m.expanded,
        )
    } else if m.kind == 3 {
        Column(gap: 6.0, children: [
            Button(
                child: HStack(spacing: 6.0, children: [
                    Widget::from(
                        Icon::svg(fission::icons::material::social::psychology::regular())
                            .size(12.0)
                            .color(c(PURPLE)),
                    ),
                    Text("Thinking").size(10.5).weight(650).color(c(PURPLE)),
                    Widget::from(
                        Icon::svg(if m.expanded {
                            fission::icons::material::navigation::expand_more::regular()
                        } else {
                            fission::icons::material::navigation::chevron_right::regular()
                        })
                        .size(13.0)
                        .color(ca(PURPLE, 0.7)),
                    ),
                ]),
                variant: ButtonVariant::Ghost,
                style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                    background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                    text_color: Some(c(DIM)),
                    border: None,
                    corner_radius: Some(7.0),
                    height: Some(22.0),
                    padding: Some([8.0, 8.0, 3.0, 3.0]),
                    font_size: Some(10.5),
                    shadows: Some(Vec::new()),
                    ..Default::default()
                }, ca(PURPLE, 0.12), Some(c(ACCENT_BRIGHT)))),
                motion: Some(ButtonMotion::HoverPressScale),
                on_press: cx.bind(ToggleTool(m.index), reduce!(toggle_tool)),
            ),
            if m.expanded && !m.text.is_empty() {
                Container(
                    Scroll(
                        id: WidgetId::explicit(&format!("omp.think.{}", m.index)),
                        direction: FlexDirection::Column,
                        show_scrollbar: true,
                        height: Some(think_h),
                        child: Column(children: [
                            Text(m.text.clone())
                                .size(12.5)
                                .color(c(TEXT2))
                                .line_height(18.5)
                                .typography(any_wrap())
                                .selectable(true),
                            Scroll(
                                id: WidgetId::explicit(&format!("omp.think.end.{}", m.index)),
                                direction: FlexDirection::Column,
                                height: Some(1.0),
                                child: EmptyWidget(),
                            ),
                        ]),
                    ),
                )
                    .padding_directional([10.0, 12.0, 8.0, 12.0])
                    .border_start(ca(PURPLE, 0.45), 2.0)
                    .bg(ca(PURPLE, 0.06))
                    .border_radius(6.0)
                    .clip_overflow(true)
            } else {
                EmptyWidget()
            },
        ])
    } else {
        Text(m.text.clone())
            .size(13.5)
            .color(c(DIM))
            .typography(any_wrap())
            .selectable(true)
    }
}

fission_component! {
    pub PlanTask<AppState> {
        props { content: String, status: String }
    }
    view(t, _state, cx) {
    } =>
    HStack(spacing: 7.0, children: [
        Text(if t.status == "completed" || t.status == "abandoned" {
            "✓"
        } else if t.status == "in_progress" {
            "◐"
        } else {
            "○"
        })
        .size(12.0)
        .weight(700)
        .color(if t.status == "completed" {
            c(SUCCESS)
        } else if t.status == "in_progress" {
            c(ACCENT_BRIGHT)
        } else if t.status == "abandoned" {
            c(DIM)
        } else {
            c(MUTED)
        }),
        Text(t.content.clone())
            .size(12.0)
            .color(if t.status == "completed" || t.status == "abandoned" {
                c(DIM)
            } else {
                c(TEXT2)
            })
            .max_lines(2)
            .overflow(TextOverflow::Ellipsis)
            .flex_grow(1.0),
    ])
}

fission_component! {
    pub PlanPhase<AppState> {
        props { name: String, tasks: Vec<TodoItem> }
    }
    view(p, _state, cx) {
    } =>
    Column(gap: 5.0, children: [
        if !p.name.is_empty() {
            Text(p.name.clone())
                .size(10.5)
                .weight(600)
                .color(c(MUTED))
        } else {
            EmptyWidget()
        },
        for (i, task) in p.tasks.iter().enumerate() {
            PlanTask(task.content.clone(), task.status.clone(), key: i)
        },
    ])
}

fission_component! {
    pub QueueRow<AppState> {
        props { index: usize, text: String }
    }
    view(q, _state, cx) {
    } =>
    HStack(spacing: 7.0, children: [
        Text(format!("{}", q.index + 1)).size(10.0).color(c(DIM)),
        Text(q.text.clone())
            .size(12.0)
            .color(c(TEXT2))
            .max_lines(1)
            .overflow(TextOverflow::Ellipsis)
            .flex_grow(1.0),
        Button(
            child: Widget::from(
                Icon::svg(fission::icons::material::navigation::close::regular())
                    .size(12.0)
                    .color(c(DIM))
                    .semantic_label("Remove queued message"),
            ),
            variant: ButtonVariant::Ghost,
            style: Some(hover(ButtonStyleOverride {
                replace_component_recipe: true,
                background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                text_color: Some(c(DIM)),
                border: None,
                corner_radius: Some(5.0),
                width: Some(20.0),
                height: Some(20.0),
                padding: Some([0.0; 4]),
                font_size: Some(11.0),
                shadows: Some(Vec::new()),
                ..Default::default()
            }, hover_bg(), Some(c(TEXT)))),
            motion: Some(ButtonMotion::HoverPressScale),
            on_press: cx.bind(RemoveQueued(q.text.clone()), reduce!(remove_queued)),
        ),
    ])
}

fission_component! {
    pub PlanPanel<AppState> {
        props { }
    }
    view(_p, state, cx) {
        let todo = state.tab().todo.clone();
        let total: usize = todo.iter().map(|p| p.tasks.len()).sum();
        let done: usize = todo
            .iter()
            .flat_map(|p| p.tasks.iter())
            .filter(|t| t.status == "completed" || t.status == "abandoned")
            .count();
        let pane = (cx.view.viewport_size().height * 0.24).clamp(96.0, 220.0);
    } =>
    if todo.is_empty() {
        EmptyWidget()
    } else {
        Container(
            Column(gap: 6.0, children: [
                HStack(spacing: 7.0, children: [
                    Text("✓").size(12.0).weight(700).color(c(SUCCESS)),
                    Text("Plan").size(11.0).weight(650).color(c(TEXT2)),
                    Spacer(flex_grow: 1.0),
                    Text(format!("{done}/{total}"))
                        .size(10.5)
                        .color(if done == total { c(SUCCESS) } else { c(MUTED) }),
                ]),
                Scroll(
                    direction: FlexDirection::Column,
                    show_scrollbar: true,
                    height: Some(pane),
                    child: Column(gap: 5.0, children: [
                        for (i, phase) in todo.iter().enumerate() {
                            PlanPhase(phase.name.clone(), phase.tasks.clone(), key: i)
                        }
                    ]),
                ),
            ]),
        )
        .padding_directional([12.0, 12.0, 9.0, 9.0])
        .border(ca(SUCCESS, 0.18), 1.0)
        .border_radius(10.0)
        .bg(ca(SUCCESS, 0.035))
    }
}

fission_component! {
    pub QueuePanel<AppState> {
        props { }
    }
    view(_q, state, cx) {
        let queue = state.tab().queue.clone();
    } =>
    if queue.is_empty() {
        EmptyWidget()
    } else {
        Container(
            Column(gap: 4.0, children: [
                HStack(spacing: 6.0, children: [
                    Text("Queued").size(10.5).weight(650).color(c(INFO)),
                    Text(format!("{} · gửi sau khi trả lời xong", queue.len()))
                        .size(10.0)
                        .color(c(DIM)),
                    Spacer(flex_grow: 1.0),
                ]),
                for (i, msg) in queue.iter().enumerate() {
                    QueueRow(i, msg.clone(), key: i)
                },
            ]),
        )
        .padding_directional([10.0, 10.0, 7.0, 7.0])
        .border(ca(INFO, 0.20), 1.0)
        .border_radius(9.0)
        .bg(ca(INFO, 0.045))
    }
}

fission_component! {
    pub Starter<AppState> {
        props { icon: u8, title: String, prompt: String }
    }
    view(s, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let svg = match s.icon {
            0 => fission::icons::material::action::description::regular(),
            1 => fission::icons::material::action::build::regular(),
            2 => fission::icons::material::communication::chat_bubble::regular(),
            _ => fission::icons::material::action::lightbulb::regular(),
        };
    } =>
    Button(
        child: Column(gap: 8.0, children: [
            HStack(spacing: 8.0, children: [
                Widget::from(
                    Icon::svg(svg).size(15.0).color(c(ACCENT)),
                ),
                Text(s.title.clone()).size(13.0).weight(600).color(c(TEXT)).max_lines(1).overflow(TextOverflow::Ellipsis),
                Spacer(flex_grow: 1.0),
            ]),
            Text(s.prompt.clone()).size(12.0).color(c(DIM)).max_lines(3),
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(ca(0xffffff, 0.03))),
            text_color: Some(c(TEXT2)),
            border: Some(stroke(c(BORDER))),
            corner_radius: Some(10.0),
            height: Some(104.0),
            padding: Some([14.0, 14.0, 12.0, 12.0]),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, ca(ACCENT, 0.08), Some(c(TEXT)))),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: cx.bind(UseStarter(s.prompt.clone()), reduce!(use_starter)),
    )
}

fission_component! {
    pub EmptyState<AppState> {
        props { narrow: bool }
    }
    view(e, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let starters: [(u8, String, String); 4] = [
            (0, "Explain this repo".into(), "Explain what changed in this repo today".into()),
            (1, "Fix a failing test".into(), "Find and fix the failing test".into()),
            (2, "Draft a reply".into(), "Draft a reply to the latest email".into()),
            (3, "Plan a change".into(), "Plan how to add a feature to this project".into()),
        ];
    } =>
    Container(Column(gap: 0.0, children: [
        Container(Widget::from(
            Icon::svg(fission::icons::material::image::auto_awesome::regular())
                .size(24.0)
                .color(c(ACCENT)),
        ))
        .width_length(Length::points(52.0))
        .height_length(Length::points(52.0))
        .border_radius(14.0)
        .border(ca(ACCENT, 0.30), 1.0)
        .bg(ca(ACCENT, 0.12))
        .align_child(BoxAlignment::Center),
        Container(Spacer(flex_grow: 0.0)).height_length(Length::points(20.0)),
        Text("What should we build?").size(26.0).weight(650).color(c(TEXT)),
        Container(
            Text("omp runs on your own credentials. Each tab is its own session.")
                .size(13.5)
                .color(c(MUTED))
                .max_width(520.0),
        )
        .padding_directional([8.0, 0.0, 28.0, 0.0]),
        Container(if e.narrow {
            Column(gap: 12.0, children: [
                for (i, st) in starters.iter().enumerate() {
                    Starter(st.0, st.1.clone(), st.2.clone(), key: i)
                }
            ])
        } else {
            Column(gap: 12.0, children: [
                HStack(spacing: 12.0, children: [
                    Container(Starter(starters[0].0, starters[0].1.clone(), starters[0].2.clone(), key: 0)).flex_grow(1.0),
                    Container(Starter(starters[1].0, starters[1].1.clone(), starters[1].2.clone(), key: 1)).flex_grow(1.0),
                ]),
                HStack(spacing: 12.0, children: [
                    Container(Starter(starters[2].0, starters[2].1.clone(), starters[2].2.clone(), key: 2)).flex_grow(1.0),
                    Container(Starter(starters[3].0, starters[3].1.clone(), starters[3].2.clone(), key: 3)).flex_grow(1.0),
                ]),
            ])
        })
        .width_length(Length::Min(vec![Length::points(560.0), Length::percent(100.0)]))
        .padding_directional([0.0, 0.0, 32.0, 0.0]),
    ]))
    .padding_directional([0.0, 0.0, 60.0, 0.0])
    .align_child(BoxAlignment::Center)
}

fission_component! {
    pub Composer<AppState>
    view(_c, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let tab = state.tab();
        let ready = !state.composer.trim().is_empty();
        let busy = tab.busy;
        let folder = tilde(&tab.cwd);
        let model = if tab.model.is_empty() { "model".to_string() } else { tab.model.clone() };
        let effort = if tab.effort.is_empty() { "effort".to_string() } else { tab.effort.clone() };
        let ctx = state.context_label();
        let ctx_pct = state.context_pct();
        let vw = cx.view.viewport_size().width;
        let query = match state.panel.clone() {
            Some(crate::Panel::Commands(q)) => Some(q),
            _ => None,
        };
        let cmds: Vec<(String, String)> = match &query {
            Some(q) => {
                let mut v: Vec<(String, String)> = tab
                    .commands
                    .iter()
                    .filter(|(n, _)| n.to_lowercase().starts_with(q))
                    .cloned()
                    .collect();
                // Prefix hits first, then substring hits like the CLI palette.
                let have = v.len();
                if have < 6 {
                    v.extend(tab.commands.iter().filter(|(n, _)| {
                        !n.to_lowercase().starts_with(q) && n.to_lowercase().contains(q)
                    }).take(6 - have).cloned());
                }
                v.truncate(8);
                v
            }
            None => Vec::new(),
        };
        let show_palette = query.is_some();
        // TextInput does not shrink to content when given max_lines, so size
        // the field from an estimated visual line count and cap it at half
        // the window; the field scrolls internally past that.
        let chars_per_line = ((state.transcript_width() - 90.0) / (7.8 * state.settings.font_scale))
            .max(20.0);
        let visual_lines: f32 = state
            .composer
            .split('\n')
            .map(|line| ((line.chars().count() as f32) / chars_per_line).ceil().max(1.0))
            .sum();
        let line_h = 22.0 * state.settings.font_scale;
        let input_h = (visual_lines * line_h + 22.0)
            .clamp(40.0, (cx.view.viewport_size().height * 0.5).max(80.0));
        let phase = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_millis() as f32 / 1000.0)
            .unwrap_or(0.0);
        let ring = phase * std::f32::consts::TAU;
        let no_match = match &query {
            Some(_) if tab.commands.is_empty() => "This session has no slash commands yet.".to_string(),
            Some(q) => format!("No command matches \"{q}\""),
            None => String::new(),
        };
    } =>
    Column(gap: 8.0, children: [
        if show_palette {
            Container(
                Container(
                    Column(gap: 2.0, children: [
                        HStack(spacing: 7.0, children: [
                            Widget::from(
                                Icon::svg(fission::icons::material::action::terminal::regular())
                                    .size(13.0)
                                    .color(c(ACCENT)),
                            ),
                            Text("Commands").size(11.0).weight(650).color(c(MUTED)),
                            Spacer(flex_grow: 1.0),
                            Text("⏎ completes · Esc closes")
                                .size(10.5)
                                .color(c(DIM)),
                        ]),
                        if cmds.is_empty() {
                            Text(no_match).size(12.0).color(c(DIM))
                        } else {
                            Scroll(
                                direction: FlexDirection::Column,
                                show_scrollbar: false,
                                height: Some((cmds.len() as f32 * 30.0 + 4.0).min(244.0)),
                                child: Column(gap: 2.0, children: [
                                    for (n, d) in cmds {
                                        CmdRowButton(n, d, key: n.clone())
                                    }
                                ]),
                            )
                        },
                    ]),
                )
                .padding_directional([6.0, 6.0, 8.0, 8.0])
                .border(c(BORDER), 1.0)
                .border_radius(10.0)
                .shadow(BoxShadow {
                    color: ca(0x000000, 0.45),
                    blur_radius: 24.0,
                    spread_radius: -4.0,
                    offset: (0.0, 8.0),
                    inset: false,
                })
                .bg(c(ELEVATED)),
            )
        } else {
            EmptyWidget()
        },
        Container(
            Container(
            Row(gap: Some(6.0), align_items: fission::op::AlignItems::Center, children: [
                Container(TextInput(
                    value: state.composer.clone(),
                    placeholder: Some(if busy {
                        "Reply now — it joins the queue…".into()
                    } else {
                        "Ask omp anything…".into()
                    }),
                    multiline: true,
                    height: Some(input_h),
                    borderless: true,
                    background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                    semantics_identifier: Some("omp.composer".into()),
                    on_input: with_reducer!(cx.build, ComposerChanged, composer_changed),
                    on_submit: with_reducer!(cx.build, Send, send_prompt),
                ))
                .flex_grow(1.0)
                .padding_directional([14.0, 14.0, 6.0, 6.0]),
                Button(
                    child: Widget::from(
                        Icon::svg(fission::icons::material::action::code::regular())
                            .size(15.0)
                            .color(c(DIM))
                            .semantic_label("Slash commands"),
                    ),
                    variant: ButtonVariant::Ghost,
                    style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                        background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                        text_color: Some(c(TEXT2)),
                        border: None,
                        corner_radius: Some(8.0),
                        width: Some(30.0),
                        height: Some(30.0),
                        padding: Some([0.0; 4]),
                        font_size: Some(14.0),
                        shadows: Some(Vec::new()),
                        ..Default::default()
                    }, hover_bg(), Some(c(TEXT)))),
                    motion: Some(ButtonMotion::HoverPressScale),
                    on_press: with_reducer!(cx.build, Slash, slash),
                ),
                Button(
                    child: Widget::from(
                        Icon::svg(if busy {
                            fission::icons::material::av::stop::regular()
                        } else {
                            fission::icons::material::content::send::regular()
                        })
                        .semantic_label(if busy { "Stop turn" } else { "Send prompt" })
                        .size(17.0)
                        .color(if busy {
                            c(WARNING)
                        } else if ready {
                            c(0x0d1017)
                        } else {
                            c(DIM)
                        }),
                    ),
                    variant: ButtonVariant::Ghost,
                    style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                        background_fill: Some(if ready && !busy {
                            Fill::LinearGradient {
                                start: (0.0, 0.0),
                                end: (1.0, 1.0),
                                stops: vec![(0.0, c(0xa496ff)), (1.0, c(0x6a7dff))],
                                extend: GradientExtend::Pad,
                            }
                        } else {
                            Fill::Solid(if busy { ca(WARNING, 0.16) } else { c(BG3) })
                        }),
                        text_color: Some(c(if busy { WARNING } else { 0x10151a })),
                        border: None,
                        corner_radius: Some(15.0),
                        width: Some(30.0),
                        height: Some(30.0),
                        padding: Some([0.0; 4]),
                        font_size: Some(15.0),
                        shadows: Some(Vec::new()),
                        ..Default::default()
                    }, if busy { ca(WARNING, 0.28) } else if ready { c(ACCENT_BRIGHT) } else { hover_bg() }, None)),
                    motion: Some(ButtonMotion::HoverPressScale),
                    on_press: if busy {
                        with_reducer!(cx.build, Abort, abort_turn)
                    } else {
                        with_reducer!(cx.build, Send, send_prompt)
                    },
                ),
            ]),
        )
        .padding_directional([0.0, 10.0, 8.0, 10.0])
        .border_radius(11.0)
        .bg(c(BG2))
        )
        .padding_all(2.0)
        .border_radius(13.0)
        .bg_fill(if busy {
            Fill::LinearGradient {
                start: (0.5 - 0.45 * ring.cos(), 0.5 - 0.45 * ring.sin()),
                end: (0.5 + 0.45 * ring.cos(), 0.5 + 0.45 * ring.sin()),
                stops: vec![
                    (0.0, ca(ACCENT, 0.08)),
                    (0.28, c(ACCENT_BRIGHT)),
                    (0.50, c(TEAL)),
                    (0.72, c(PINK)),
                    (1.0, ca(ACCENT, 0.08)),
                ],
                extend: GradientExtend::Pad,
            }
        } else {
            Fill::Solid(ca(ACCENT, if ready { 0.45 } else { 0.16 }))
        })
        .shadow(BoxShadow {
            color: if busy { ca(ACCENT, 0.38) } else { ca(0x000000, 0.30) },
            blur_radius: if busy { 26.0 } else { 18.0 },
            spread_radius: -6.0,
            offset: (0.0, 6.0),
            inset: false,
        }),
        HStack(spacing: 8.0, children: [
            Spacer(flex_grow: 1.0),
            if ctx_pct > 0.0 {
                HStack(spacing: 7.0, children: [
                    Text(ctx).size(11.0).color(c(DIM)),
                    Container(
                        Container(Spacer(flex_grow: 1.0))
                            .height_length(Length::points(3.0))
                            .width_length(Length::percent(ctx_pct.min(100.0)))
                            .bg(c(ACCENT)),
                    )
                    .width_length(Length::points(46.0))
                    .height_length(Length::points(3.0))
                    .border_radius(2.0)
                    .bg(c(BORDER_STRONG)),
                ])
            } else {
                EmptyWidget()
            },
            Button(
                child: HStack(spacing: 5.0, children: [
                    Widget::from(
                        Icon::svg(fission::icons::material::image::auto_awesome::regular())
                            .size(12.0)
                            .color(c(ACCENT)),
                    ),
                    Text(model.clone())
                        .size(12.0)
                        .color(c(ACCENT))
                        .max_lines(1)
                        .overflow(TextOverflow::Ellipsis)
                        .max_width(240.0),
                    Widget::from(
                        Icon::svg(fission::icons::material::navigation::expand_more::regular())
                            .size(13.0)
                            .color(c(ACCENT)),
                    ),
                ]),
                variant: ButtonVariant::Ghost,
                style: Some(hover(ButtonStyleOverride {
                    replace_component_recipe: true,
                    background_fill: Some(Fill::Solid(ca(ACCENT, 0.08))),
                    text_color: Some(c(ACCENT)),
                    border: Some(stroke(ca(ACCENT, 0.30))),
                    corner_radius: Some(8.0),
                    height: Some(28.0),
                    padding: Some([9.0, 9.0, 0.0, 0.0]),
                    font_size: Some(12.0),
                    shadows: Some(Vec::new()),
                    ..Default::default()
                }, ca(ACCENT, 0.16), Some(c(ACCENT_BRIGHT)))),
                on_press: with_reducer!(cx.build, OpenModels, open_models),
            ),
            Button(
                child: HStack(spacing: 5.0, children: [
                    Text(effort.clone()).size(12.0).color(c(TEXT2)),
                    Widget::from(
                        Icon::svg(fission::icons::material::navigation::expand_more::regular())
                            .size(13.0)
                            .color(c(DIM)),
                    ),
                ]),
                variant: ButtonVariant::Ghost,
                style: Some(hover(ButtonStyleOverride {
                    replace_component_recipe: true,
                    background_fill: Some(Fill::Solid(c(BG2))),
                    text_color: Some(c(TEXT2)),
                    border: Some(stroke(c(BORDER))),
                    corner_radius: Some(8.0),
                    height: Some(28.0),
                    padding: Some([9.0, 9.0, 0.0, 0.0]),
                    font_size: Some(12.0),
                    shadows: Some(Vec::new()),
                    ..Default::default()
                }, hover_bg(), Some(c(TEXT)))),
                on_press: with_reducer!(cx.build, OpenEffort, open_effort),
            ),
        ]),
        HStack(spacing: 10.0, children: [
            Button(
                child: HStack(spacing: 5.0, children: [
                    Widget::from(
                        Icon::svg(fission::icons::material::file::folder::regular()).size(12.0),
                    ),
                    Text(folder).size(11.0).color(c(TEXT2)).max_lines(1).overflow(TextOverflow::Ellipsis).max_width(220.0),
                ]),
                variant: ButtonVariant::Ghost,
                style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
                    background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                    text_color: Some(c(TEXT2)),
                    border: None,
                    corner_radius: Some(6.0),
                    height: Some(24.0),
                    padding: Some([7.0, 7.0, 0.0, 0.0]),
                    font_size: Some(11.0),
                    shadows: Some(Vec::new()),
                    ..Default::default()
                }, hover_bg(), Some(c(TEXT)))),
                on_press: with_reducer!(cx.build, PickFolder, pick_folder),
            ),
            Spacer(flex_grow: 1.0),
            if vw >= 1100.0 {
                Text("⏎ send · ⇧⏎ newline · ⌘T new chat · ⌘K model · ⌘/ commands")
                    .size(10.5)
                    .color(ca(DIM, 0.75))
            } else {
                EmptyWidget()
            },
        ]),
    ])
}

fission_component! {
    pub Activity<AppState> {
        props { width: f32 }
    }
    view(a, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let tab = state.tab();
        let ctx = state.context_label();
        let recent = state.recent_tools();
    } =>
    Container(
        Column(gap: 24.0, children: [
            Column(gap: 9.0, children: [
                Text("SESSION")
                    .size(10.5)
                    .weight(700)
                    .color(ca(MUTED, 0.8)),
                HStack(spacing: 10.0, children: [
                    Text("Model").size(12.0).color(c(DIM)),
                    Spacer(flex_grow: 1.0),
                    Text(if tab.model.is_empty() { "—".to_string() } else { tab.model.clone() })
                        .size(12.0)
                        .color(c(TEXT2))
                        .max_lines(1)
                        .overflow(TextOverflow::Ellipsis)
                        .max_width(150.0),
                ]),
                HStack(spacing: 10.0, children: [
                    Text("Effort").size(12.0).color(c(DIM)),
                    Spacer(flex_grow: 1.0),
                    Text(if tab.effort.is_empty() { "—".to_string() } else { tab.effort.clone() })
                        .size(12.0)
                        .color(c(TEXT2)),
                ]),
                HStack(spacing: 10.0, children: [
                    Text("Context").size(12.0).color(c(DIM)),
                    Spacer(flex_grow: 1.0),
                    Text(ctx).size(12.0).color(c(TEXT2)),
                ]),
            ]),
            Column(gap: 8.0, children: [
                Text("ACTIVITY")
                    .size(10.5)
                    .weight(700)
                    .color(ca(MUTED, 0.8)),
                if recent.is_empty() {
                    Text("Nothing yet").size(12.0).color(c(DIM))
                } else {
                    Column(gap: 4.0, children: [
                        for (i, (name, failed, done)) in recent.iter().cloned().enumerate() {
                            ActivityRow(name, failed, done, key: i)
                        }
                    ]),
                },
            ]),
        ]),
    )
    .width_length(Length::points(a.width))
    .height_length(Length::percent(100.0))
    .padding_directional([16.0, 14.0, 16.0, 22.0])
    .bg(c(0x1a1a1a))
    .border_sides(BorderSides {
        left: Some(stroke(hairline())),
        ..Default::default()
    })
}

fission_component! {
    pub EmptyWidget<AppState>
    view(_e, _state, _cx) {
    } =>
    Container(Container(Spacer(flex_grow: 1.0)).height_length(Length::points(0.0)))
        .width_length(Length::points(0.0))
}

fission_component! {
    pub ActivityRow<AppState> {
        props { name: String, failed: bool, done: bool }
    }
    view(a, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
    } =>
    HStack(spacing: 7.0, children: [
        Container(Spacer(flex_grow: 1.0))
            .width_length(Length::points(2.0))
            .height_length(Length::points(12.0))
            .border_radius(1.0)
            .bg(if a.failed {
                c(ERROR)
            } else if a.done {
                c(SUCCESS)
            } else {
                c(ACCENT)
            }),
        Text(a.name.clone()).size(12.0).color(c(TEXT2)).max_lines(1).overflow(TextOverflow::Ellipsis),
    ])
}

fission_component! {
    pub MenuItem<AppState> {
        props { label: String, hint: String, danger: bool, action: u8, arg: String }
    }
    view(m, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let fg = if m.danger { c(ERROR) } else { c(TEXT) };
    } =>
    Button(
        child: HStack(spacing: 16.0, children: [
            Text(m.label.clone()).size(13.0).color(fg),
            Spacer(flex_grow: 1.0),
            if m.action == 10 || m.action == 11 {
                Widget::from(
                    Icon::svg(fission::icons::material::content::archive::regular())
                        .size(13.0)
                        .color(c(DIM))
                        .semantic_label(if m.action == 10 { "Archived" } else { "Not archived" }),
                )
            } else {
                EmptyWidget()
            },
            Text(m.hint.clone()).size(11.0).color(c(DIM)),
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
            text_color: Some(fg),
            border: None,
            corner_radius: Some(8.0),
            height: Some(28.0),
            padding: Some([10.0, 10.0, 6.0, 6.0]),
            font_size: Some(13.0),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, hover_bg(), None)),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: if m.action == 0 {
            with_reducer!(cx.build, NewChat, new_chat)
        } else if m.action == 1 {
            with_reducer!(cx.build, CloseTab, close_tab)
        } else if m.action == 2 {
            with_reducer!(cx.build, Refresh, refresh)
        } else if m.action == 3 {
            with_reducer!(cx.build, ToggleRail, toggle_rail)
        } else if m.action == 4 {
            with_reducer!(cx.build, Abort, abort_turn)
        } else if m.action == 5 {
            with_reducer!(cx.build, StartRename(m.arg.clone()), start_rename)
        } else if m.action == 6 {
            with_reducer!(cx.build, Trash(m.arg.clone()), trash)
        } else if m.action == 8 {
            with_reducer!(cx.build, StopTurn(m.arg.clone()), stop_turn)
        } else if m.action == 9 {
            with_reducer!(cx.build, OpenSettings, open_settings)
        } else if m.action == 10 || m.action == 11 {
            with_reducer!(cx.build, ToggleArchive(m.arg.clone()), toggle_archive)
        } else if m.action == 12 {
            with_reducer!(cx.build, ScaleDelta(-10), scale_delta)
        } else if m.action == 13 {
            with_reducer!(cx.build, ScaleDelta(10), scale_delta)
        } else if m.action == 14 {
            with_reducer!(cx.build, WidthDelta(-50), width_delta)
        } else if m.action == 15 {
            with_reducer!(cx.build, WidthDelta(50), width_delta)
        } else {
            with_reducer!(cx.build, ClosePanel, close_panel)
        },
    )
}

fission_component! {
    pub ModelPickerCell<AppState> {
        props { header: String, provider: String, count: usize, name: String, model_id: String, current: bool }
    }
    view(m, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let pc = provider_color(&m.provider);
        let meta = state
            .model_meta
            .get(&format!("{}/{}", m.provider, m.model_id))
            .copied();
        let ctx = meta
            .map(|(c, o)| format!("{} ctx · {} out", fmt_tokens(c), fmt_tokens(o)))
            .unwrap_or_default();
        let is_header = !m.header.is_empty();
        let row_label = m.name.clone();
        let row_provider = m.provider.clone();
        let row_id = m.model_id.clone();
        let cur = m.current;
    } =>
    if is_header {
        Container(
            HStack(spacing: 7.0, children: [
                Container(Spacer(flex_grow: 1.0))
                    .width_length(Length::points(6.0))
                    .height_length(Length::points(6.0))
                    .border_radius(3.0)
                    .bg(pc),
                Text(m.header.to_uppercase())
                    .size(10.0)
                    .weight(750)
                    .family(mono_family())
                    .color(pc)
                    .max_lines(1),
                Text(format!("{}", m.count)).size(10.0).color(c(DIM)),
                Spacer(flex_grow: 1.0),
            ]),
        )
        .padding_directional([10.0, 8.0, 10.0, 4.0])
    } else {
        Button(
            child: HStack(spacing: 8.0, children: [
                Text(row_label)
                    .size(13.0)
                    .color(c(if cur { ACCENT } else { TEXT }))
                    .max_lines(1)
                    .overflow(TextOverflow::Ellipsis)
                    .flex_grow(1.0),
                if !ctx.is_empty() {
                    Text(ctx)
                        .size(10.0)
                        .family(mono_family())
                        .color(c(DIM))
                        .max_lines(1)
                } else {
                    EmptyWidget()
                },
                if cur {
                    Widget::from(
                        Icon::svg(fission::icons::material::navigation::check::regular())
                            .size(14.0)
                            .color(c(ACCENT)),
                    )
                } else {
                    EmptyWidget()
                },
            ]),
            variant: ButtonVariant::Ghost,
            style: Some(hover(ButtonStyleOverride {
                replace_component_recipe: true,
                background_fill: Some(Fill::Solid(if cur {
                    ca(ACCENT, 0.13)
                } else {
                    Color::TRANSPARENT
                })),
                text_color: Some(c(if cur { ACCENT } else { TEXT })),
                border: None,
                corner_radius: Some(6.0),
                height: Some(28.0),
                padding: Some([10.0, 10.0, 5.0, 5.0]),
                font_size: Some(13.0),
                shadows: Some(Vec::new()),
                ..Default::default()
            }, hover_bg(), None)),
            width_length: Length::percent(100.0),
            motion: Some(ButtonMotion::HoverPressScale),
            on_press: cx.bind(
                PickModel(row_provider, row_id),
                reduce!(pick_model),
            ),
        )
    }
}

fission_component! {
    pub EffortRowButton<AppState> {
        props { level: String, current: bool }
    }
    view(e, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let label = e.level.clone();
    } =>
    Button(
        child: HStack(spacing: 7.0, children: [
            Container(
                if e.current {
                    Widget::from(
                        Icon::svg(fission::icons::material::navigation::check::regular())
                            .size(13.0)
                            .color(c(ACCENT)),
                    )
                } else {
                    EmptyWidget()
                },
            )
            .width_length(Length::points(14.0)),
            Text(label).size(13.0).color(c(if e.current { ACCENT } else { TEXT })),
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
            text_color: Some(c(if e.current { ACCENT } else { TEXT })),
            border: None,
            corner_radius: Some(8.0),
            height: Some(28.0),
            padding: Some([10.0, 10.0, 6.0, 6.0]),
            font_size: Some(13.0),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, hover_bg(), None)),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: cx.bind(PickEffort(e.level.clone()), reduce!(pick_effort)),
    )
}

fission_component! {
    pub CmdRowButton<AppState> {
        props { name: String, desc: String }
    }
    view(r, _state, cx) {
        let tokens = &cx.view.env().theme.tokens;
    } =>
    Button(
        child: HStack(spacing: 10.0, children: [
            Text(format!("/{}", r.name))
                .size(12.5)
                .family(mono_family())
                .weight(550)
                .color(c(ACCENT))
                .max_lines(1)
                .overflow(TextOverflow::Ellipsis),
            Text(r.desc.clone())
                .size(11.5)
                .color(c(DIM))
                .max_lines(1)
                .overflow(TextOverflow::Ellipsis)
                .flex_grow(1.0),
        ]),
        variant: ButtonVariant::Ghost,
        style: Some(hover(ButtonStyleOverride {
            replace_component_recipe: true,
            background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
            text_color: Some(c(TEXT)),
            border: None,
            corner_radius: Some(6.0),
            height: Some(28.0),
            padding: Some([10.0, 10.0, 6.0, 6.0]),
            font_size: Some(12.5),
            shadows: Some(Vec::new()),
            ..Default::default()
        }, hover_bg(), None)),
        width_length: Length::percent(100.0),
        motion: Some(ButtonMotion::HoverPressScale),
        on_press: cx.bind(PickCommand(r.name.clone()), reduce!(pick_command)),
    )
}

fission_component! {
    pub App<AppState>
    view(_app, state, cx) {
        let tokens = &cx.view.env().theme.tokens;
        let tab = state.tab();
        let panel = state.panel.clone();
        let show_rail = state.show_rail;
        let models = tab.models.clone();
        let picker_cells = model_cells(&models);
        let model_count = picker_cells.iter().filter(|c| c.header.is_empty()).count();
        let model_total = tab.models_total;
        let update_latest = state.update_latest.clone();
        let update_busy = state.update_busy;
        let installed_ver = installed_custom_version();
        let efforts = tab.efforts.clone();
        let current_effort = tab.effort.clone();
        let rename_path = state.renaming.clone();
        let context_ready = state.context_pct() > 0.0;
        let tools_recent = state.recent_tools();
        let copied = {
            let active = tab.msgs.iter().enumerate().find_map(|(i, m)| {
                if m.kind != Kind::Assistant {
                    return None;
                }
                let runtime = cx.view.runtime();
                if let Some(s) = SelectionRegionController::new(WidgetId::explicit(&format!(
                    "omp.sel.{i}"
                )))
                .selection(runtime)
                .filter(|s| !s.is_collapsed())
                {
                    return Some((i, s.base.node_id, s.base.offset.utf8_offset(), s.extent.node_id, s.extent.offset.utf8_offset()));
                }
                runtime
                    .selectable_text
                    .states
                    .iter()
                    .find(|(_, st)| st.anchor != st.caret)
                    .map(|(id, st)| (i, *id, st.anchor, *id, st.caret))
            });
            match active {
                Some((i, base_id, base_off, extent_id, extent_off)) => {
                    let fp = (i, base_id.as_u128(), base_off, extent_id.as_u128(), extent_off);
                    let mut last = state.copy_fingerprint.lock().unwrap();
                    if *last != Some(fp) {
                        *last = Some(fp);
                        *state.copy_until.lock().unwrap() =
                            Some(std::time::Instant::now() + std::time::Duration::from_millis(1600));
                    }
                    drop(last);
                    state
                        .copy_until
                        .lock()
                        .unwrap()
                        .is_some_and(|t| std::time::Instant::now() < t)
                }
                None => {
                    *state.copy_fingerprint.lock().unwrap() = None;
                    false
                }
            }
        };
        // theme.css breakpoints: 1040px hides the activity rail, 720px stacks
        // the starters.
        let vw = cx.view.viewport_size().width;
        let wide = vw >= 1040.0;
        let narrow = vw < 720.0;
        state.viewport_w.store(vw.to_bits(), Ordering::Relaxed);
        let (rail_w, activity_w) = state.column_widths(vw);
        let pad = if vw >= 900.0 { 38.0 } else { 12.0 };
        // Popup placement: menus anchor to the pointer that opened them;
        // keyboard-opened panels (no anchor) fall back to the top-right.
        let pt = state.anchor.clone().unwrap_or((vw - 240.0, 44.0));
        let vh = cx.view.viewport_size().height;
        let more_xy = menu_pos(pt, 200.0, 218.0, vw, vh);
        let sess_xy = menu_left(pt, 200.0, 158.0, vw, vh);
        let models_xy = menu_pos(pt, 520.0f32.min(vw * 0.92), 520.0, vw, vh);
        let effort_xy = menu_pos(
            pt,
            320.0f32.min(vw - 16.0),
            116.0 + efforts.len() as f32 * 34.0,
            vw,
            vh,
        );
        let rename_w = 440.0f32.min(vw - 24.0);
        let rename_xy = (
            ((vw - rename_w) / 2.0).max(12.0),
            ((vh - 252.0) / 2.0).max(8.0),
        );
        let settings_xy = menu_pos(pt, 280.0f32.min(vw - 16.0), 286.0, vw, vh);
        // Wheel scrolls update the runtime offset without rebuilding the tree;
        // this runs on every poll tick while streaming, so it sees the latest.
        // A falling offset is the reader's gesture; a lagging offset alone is
        // just the answer growing faster than the follow jump scrolls it.
        let tview = WidgetId::explicit("omp.transcript");
        let at_bottom = cx
            .view
            .layout()
            .and_then(|l| l.get_node_geometry(tview))
            .map(|g| {
                let max = (g.content_size.height - g.rect.height()).max(0.0);
                let off = cx.view.runtime().scroll.get_offset(tview);
                let prev = f32::from_bits(state.last_off.swap(off.to_bits(), Ordering::Relaxed));
                let up = off < prev - 4.0;
                let bottom = off >= max - 80.0;
                if up {
                    state.follow.store(false, Ordering::Relaxed);
                } else if bottom {
                    state.follow.store(true, Ordering::Relaxed);
                }
                bottom
            })
            .unwrap_or(true);
        let stick = at_bottom;
        // Idle still ticks (slowly): a wheel scroll repaints without rebuilding
        // the tree, and only a build re-measures the offset and shows the pill.
        {
            let any = state.tabs.iter().map(|t| (t.busy, t.pending, t.grace > 0)).collect::<Vec<_>>();
            let hot = any.iter().any(|(b, _, _)| *b);
            cx.build.with_resources(|resources| {
                resources.timer(
                    TimerResource::new(
                        ResourceKey::new("omp.rpc.poll"),
                        // 400ms keeps idle CPU ~10% yet shows the pill fast
                        // enough after a wheel scroll; any background chat
                        // streaming pulls the poll to 33ms so its rail badge
                        // (responding → done) stays live.
                        Duration::from_millis(if hot { 33 } else { 400 }),
                        Tick,
                    )
                    .deps((hot, tab.pending, state.active, any))
                    .on_tick(with_reducer!(cx.build, Tick, poll)),
                );
            });
        }
    } =>
    Overlay(
        content: Container(Column(children: [
            Topbar(),
            Container(
                Row(
                    id: WidgetId::explicit("omp.body"),
                    gap: Some(0.0),
                    align_items: fission::op::AlignItems::Stretch,
                    children: [
                    if show_rail { Rail(rail_w) } else { EmptyWidget() },
                    if show_rail {
                        Widget::from(GestureDetector {
                            child: Container::new(Widget::from(Spacer {
                                flex_grow: 1.0,
                                ..Default::default()
                            }))
                            .width_length(Length::points(12.0))
                            .height_length(Length::percent(100.0))
                            .bg(ca(0xffffff, 0.025))
                            .into(),
                            semantics_identifier: Some("omp.rail.resize".into()),
                            on_drag_update: Some(cx.bind(ResizeRail, reduce!(resize_rail))),
                            ..Default::default()
                        })
                    } else {
                        EmptyWidget()
                    },
                    Container(
                        Column(children: [
                            Overlay(
                                content: Container(Scroll(
                                    id: WidgetId::explicit("omp.transcript"),
                                direction: FlexDirection::Column,
                                show_scrollbar: true,
                                flex_grow: 1.0,
                                flex_shrink: 1.0,
                                child: HStack(spacing: 0.0, children: [
                                    Spacer(flex_grow: 1.0),
                                    Container(
                                        Column(gap: 18.0, children: [
                                            if !tab.msgs.iter().any(|m| m.kind != Kind::Notice) {
                                                EmptyState(narrow)
                                            } else {
                                                Column(gap: 18.0, children: [
                                                    for i in 0..tab.msgs.len() {
                                                        TranscriptRow(i, key: i)
                                                    },
                                                    if tab.busy {
                                                        HStack(spacing: 8.0, children: [
                                                            Widget::from(Spinner {
                                                                id: WidgetId::explicit("omp.transcript.spin"),
                                                                color: Some(c(ACCENT)),
                                                                motion: Some(SpinnerMotion::Pulse),
                                                                label: Some("omp đang trả lời".into()),
                                                            }),
                                                            Text("Working…").size(12.5).color(c(TEXT2)),
                                                        ])
                                                    } else {
                                                        EmptyWidget()
                                                    },
                                                    // Measured every build to learn
                                                    // whether the reader is at the bottom.
                                                    // Struct-literal id: chained .id() never
                                                    // reaches the layout snapshot (measured).
                                                    Scroll(
                                                        id: WidgetId::explicit("omp.transcript.end"),
                                                        direction: FlexDirection::Column,
                                                        height: Some(1.0),
                                                        child: EmptyWidget(),
                                                    )
                                                ])
                                            }
                                        ]),
                                    )
                                    .max_width(state.transcript_width())
                                    .width_length(Length::percent(100.0))
                                    .padding_directional([pad, pad, 0.0, 0.0]),
                                    Spacer(flex_grow: 1.0),
                                ]),
                            ))
                            .padding_directional([10.0, 10.0, 20.0, 12.0]),
                            overlay: if stick {
                                EmptyWidget()
                            } else {
                                Container(
                                    Button(
                                        child: HStack(spacing: 6.0, children: [
                                            Widget::from(
                                                Icon::svg(
                                                    fission::icons::material::navigation::arrow_downward::regular(),
                                                )
                                                .size(13.0)
                                                .color(c(TEXT2)),
                                            ),
                                            Text("Jump to latest").size(12.0).color(c(TEXT2)),
                                        ]),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(hover(ButtonStyleOverride {
                                            replace_component_recipe: true,
                                            background_fill: Some(Fill::Solid(c(ELEVATED))),
                                            text_color: Some(c(TEXT2)),
                                            border: Some(stroke(c(BORDER_STRONG))),
                                            corner_radius: Some(15.0),
                                            height: Some(30.0),
                                            padding: Some([13.0, 13.0, 0.0, 0.0]),
                                            font_size: Some(12.0),
                                            shadows: Some(Vec::new()),
                                            ..Default::default()
                                        }, hover_bg(), Some(c(TEXT)))),
                                        on_press: with_reducer!(cx.build, JumpLatest, jump_latest),
                                    ),
                                )
                                .positioned(None, None, Some(24.0), Some(12.0))
                                .align_child(BoxAlignment::End)
                            },
                            ),
                            Container(
                                Column(gap: 8.0, children: [
                                    if !tab.todo.is_empty() || !tab.queue.is_empty() {
                                        HStack(spacing: 0.0, children: [
                                            Spacer(flex_grow: 1.0),
                                            Container(Column(gap: 8.0, children: [
                                                PlanPanel(),
                                                QueuePanel(),
                                            ]))
                                            .max_width(state.transcript_width())
                                            .width_length(Length::percent(100.0))
                                            .padding_directional([pad, pad, 0.0, 0.0]),
                                            Spacer(flex_grow: 1.0),
                                        ])
                                    } else {
                                        EmptyWidget()
                                    },
                                    HStack(spacing: 0.0, children: [
                                        Spacer(flex_grow: 1.0),
                                        Container(Composer())
                                            .max_width(state.transcript_width())
                                            .width_length(Length::percent(100.0))
                                            .padding_directional([pad, pad, 0.0, 0.0]),
                                        Spacer(flex_grow: 1.0),
                                    ]),
                                ]),
                            )
                            .padding_directional([0.0, 0.0, 10.0, 14.0])                            .border_sides(BorderSides {
                                top: Some(stroke(c(BORDER_MUTED))),
                                ..Default::default()
                            }),
                        ]),
                    )
                    .flex_grow(1.0)
                    .height_length(Length::percent(100.0)),
                    if wide {
                        Widget::from(GestureDetector {
                            child: Container::new(Widget::from(Spacer {
                                flex_grow: 1.0,
                                ..Default::default()
                            }))
                            .width_length(Length::points(12.0))
                            .height_length(Length::percent(100.0))
                            .bg(ca(0xffffff, 0.025))
                            .into(),
                            semantics_identifier: Some("omp.activity.resize".into()),
                            on_drag_update: Some(cx.bind(ResizeActivity, reduce!(resize_activity))),
                            ..Default::default()
                        })
                    } else {
                        EmptyWidget()
                    },
                    if wide { Activity(activity_w) } else { EmptyWidget() },
                ]),
            )
            .flex_grow(1.0)
            .width_length(Length::percent(100.0)),
        ]))
        .bg_fill(Fill::RadialGradient {
            center: (0.86, -0.05),
            radius: 1.05,
            stops: vec![
                (0.0, ca(ACCENT, 0.17)),
                (0.35, ca(0x8b7cff, 0.07)),
                (0.75, ca(0x2a4bbb, 0.02)),
                (1.0, c(BG)),
            ],
            extend: GradientExtend::Pad,
        })
        .width_length(Length::percent(100.0))
        .height_length(Length::percent(100.0)),
        overlay: ZStack(children: [
            if matches!(
                panel,
                Some(Panel::More)
                    | Some(Panel::SessionMenu(_))
                    | Some(Panel::Models)
                    | Some(Panel::Effort)
                    | Some(Panel::Settings)
                    | Some(Panel::Update)
            ) || state.renaming.is_some() {
                backdrop(with_reducer!(cx.build, ClosePanel, close_panel))
            } else {
                EmptyWidget()
            },
            if panel == Some(Panel::More) {
                Positioned(
                    left: more_xy.0,
                    top: more_xy.1,
                    child: Some(Container(
                        Column(gap: 1.0, children: [
                                MenuItem("New chat".into(), "⌘T".into(), false, 0, String::new(), key: 0),
                                MenuItem("Close chat".into(), "⌘W".into(), false, 1, state.active.to_string(), key: 1),
                                MenuItem("Reload sessions".into(), String::new(), false, 2, String::new(), key: 2),
                                MenuItem("Toggle sidebar".into(), String::new(), false, 3, String::new(), key: 3),
                                MenuItem("Stop turn".into(), String::new(), false, 4, String::new(), key: 4),
                                MenuItem("Settings".into(), "⌘,".into(), false, 9, String::new(), key: 5),
                                MenuItem("Close".into(), String::new(), false, 7, String::new(), key: 7),
                        ]),
                    )
                        .padding_all(5.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .bg(c(ELEVATED))
                        .width_length(Length::points(200.0))),
                )
            } else {
                EmptyWidget()
            },
            if matches!(panel, Some(Panel::SessionMenu(_))) {
                Positioned(
                    left: sess_xy.0,
                    top: sess_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 1.0, children: [
                                MenuItem("Rename".into(), String::new(), false, 5, panel_arg(&panel), key: 0),
                                if state.row_status(&panel_arg(&panel)).0 {
                                    MenuItem("Stop responding".into(), String::new(), false, 8, panel_arg(&panel), key: 1)
                                } else {
                                    EmptyWidget()
                                },
                                MenuItem("Move to Trash".into(), String::new(), true, 6, panel_arg(&panel), key: 2),
                                if state.settings.archived.contains(&panel_arg(&panel)) {
                                    MenuItem("Unarchive".into(), String::new(), false, 11, panel_arg(&panel), key: 3)
                                } else {
                                    MenuItem("Archive".into(), String::new(), false, 10, panel_arg(&panel), key: 3)
                                },
                                MenuItem("Close".into(), String::new(), false, 7, String::new(), key: 7),
                            ]),
                        )
                        .padding_all(5.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED))
                        .width_length(Length::points(200.0)),
                )))
            } else {
                EmptyWidget()
            },
            if state.renaming.is_some() {
                Positioned(
                    left: rename_xy.0,
                    top: rename_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 10.0, children: [
                                HStack(spacing: 8.0, children: [
                                    Text("Rename session")
                                        .size(15.0)
                                        .weight(600)
                                        .color(c(TEXT)),
                                    Spacer(flex_grow: 1.0),
                                    Button(
                                        child: Widget::from(
                                            Icon::svg(
                                                fission::icons::material::navigation::close::regular(),
                                            )
                                            .size(14.0)
                                            .color(c(DIM))
                                            .semantic_label("Close"),
                                        ),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(ghost_style(DIM)),
                                        on_press: with_reducer!(cx.build, CancelRename, cancel_rename),
                                    ),
                                ]),
                                Column(gap: 4.0, children: [
                                    Text("Current title")
                                        .size(10.5)
                                        .weight(600)
                                        .color(c(MUTED)),
                                    Text(state.rename_old.clone())
                                        .size(12.0)
                                        .color(c(TEXT2))
                                        .max_lines(2)
                                        .overflow(TextOverflow::Ellipsis)
                                        .typography(any_wrap()),
                                ]),
                                Container(TextInput(
                                    bind: state.rename_text,
                                    autofocus: true,
                                    border_radius: Some(8.0),
                                    borderless: true,
                                    background_fill: Some(Fill::Solid(Color::TRANSPARENT)),
                                    focus_border_color: Some(c(ACCENT)),
                                    focus_border_width: Some(1.5),
                                    semantics_identifier: Some("omp.rename".into()),
                                ))
                                    .height_length(Length::points(36.0))
                                    .width_length(Length::percent(100.0))
                                    .padding_directional([10.0, 10.0, 0.0, 0.0])
                                    .border(ca(BORDER, 1.0), 1.0)
                                    .border_radius(8.0)
                                    .bg(c(0x0c0f16)),
                                HStack(spacing: 8.0, children: [
                                    Container(Button(
                                        child: Text("Cancel").size(13.0).color(c(TEXT2)),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(pill_style(BG2, c(BORDER), TEXT2, 6.0)),
                                        width_length: Length::percent(100.0),
                                        on_press: with_reducer!(cx.build, CancelRename, cancel_rename),
                                    ))
                                    .flex_grow(1.0),
                                    Container(Button(
                                        child: Text("Save").size(13.0).color(c(0x10151a)),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(pill_style(ACCENT, c(ACCENT), 0x10151a, 6.0)),
                                        width_length: Length::percent(100.0),
                                        on_press: with_reducer!(cx.build, SaveRename, save_rename),
                                    ))
                                    .flex_grow(1.0),
                                ]),
                            ]),
                        )
                        .width_length(Length::points(rename_w))
                        .padding_all(18.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED)),
                )))
            } else {
                EmptyWidget()
            },
            if panel == Some(Panel::Models) {
                Positioned(
                    left: models_xy.0,
                    top: models_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 8.0, children: [
                                HStack(spacing: 8.0, children: [
                                    Text("Model").size(15.0).weight(600).color(c(TEXT)),
                                    Text(if model_total > model_count {
                                        format!("{model_count}/{model_total} model")
                                    } else {
                                        format!("{model_count} model")
                                    })
                                        .size(11.0)
                                        .color(c(DIM)),
                                    Spacer(flex_grow: 1.0),
                                    Button(
                                        child: if tab.models_pending || state.meta_loading {
                                            Widget::from(Spinner {
                                                id: WidgetId::explicit("omp.models.refresh"),
                                                color: Some(c(ACCENT)),
                                                motion: Some(SpinnerMotion::Pulse),
                                                label: Some("Đang tải model".into()),
                                            })
                                        } else {
                                            Widget::from(
                                                Icon::svg(fission::icons::material::navigation::refresh::regular())
                                                    .size(15.0)
                                                    .color(c(TEXT2))
                                                    .semantic_label("Làm mới danh sách model"),
                                            )
                                        },
                                        variant: ButtonVariant::Ghost,
                                        style: Some(ghost_style(TEXT2)),
                                        motion: Some(ButtonMotion::HoverPressScale),
                                        on_press: with_reducer!(cx.build, RefreshModels, refresh_models),
                                    ),
                                    Button(
                                        child: Widget::from(
                                            Icon::svg(
                                                fission::icons::material::navigation::close::regular(),
                                            )
                                            .size(14.0)
                                            .color(c(TEXT2))
                                            .semantic_label("Close"),
                                        ),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(ghost_style(TEXT2)),
                                        motion: Some(ButtonMotion::HoverPressScale),
                                        on_press: with_reducer!(cx.build, ClosePanel, close_panel),
                                    ),
                                ]),
                                Container(TextInput(
                                    bind: state.model_query,
                                    placeholder: Some("Tìm model theo tên, provider hoặc id…".into()),
                                    border_radius: Some(8.0),
                                    focus_border_color: Some(c(ACCENT)),
                                    focus_border_width: Some(1.5),
                                ))
                                .height_length(Length::points(32.0)),
                                Scroll(
                                    id: WidgetId::explicit("omp.models"),
                                    direction: FlexDirection::Column,
                                    show_scrollbar: true,
                                    height: 440.0,
                                    child: Column(gap: 1.0, children: [
                                        if picker_cells.is_empty() {
                                            Text(if tab.models_pending {
                                                "Đang tải danh sách model…".to_string()
                                            } else if state.model_query.trim().is_empty() {
                                                "Không tải được danh sách model. Bấm nút làm mới để thử lại.".to_string()
                                            } else {
                                                format!("Không có model nào khớp “{}”.", state.model_query.trim())
                                            })
                                            .size(12.0)
                                            .color(c(DIM))
                                        } else {
                                            EmptyWidget()
                                        },
                                        for c in picker_cells {
                                            ModelPickerCell(
                                                c.header.clone(),
                                                c.provider.clone(),
                                                c.count,
                                                c.name.clone(),
                                                c.model_id.clone(),
                                                c.current,
                                                key: format!("{}:{}", c.provider, c.model_id),
                                            )
                                        }
                                    ]),
                                ),
                            ]),
                        )
                        .width_length(Length::Min(vec![Length::points(520.0), Length::percent(92.0)]))
                        .padding_all(14.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED)),
                )))
            } else {
                EmptyWidget()
            },
            if panel == Some(Panel::Effort) {
                Positioned(
                    left: effort_xy.0,
                    top: effort_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 8.0, children: [
                                HStack(spacing: 8.0, children: [
                                    Text("Thinking effort")
                                        .size(15.0)
                                        .weight(600)
                                        .color(c(TEXT)),
                                    Spacer(flex_grow: 1.0),
                                    Button(
                                        child: Widget::from(
                                            Icon::svg(
                                                fission::icons::material::navigation::close::regular(),
                                            )
                                            .size(14.0)
                                            .color(c(DIM))
                                            .semantic_label("Close"),
                                        ),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(ghost_style(DIM)),
                                        on_press: with_reducer!(cx.build, ClosePanel, close_panel),
                                    ),
                                ]),
                                for level in efforts {
                                    EffortRowButton(
                                        level.clone(),
                                        level == current_effort,
                                        key: level.clone(),
                                    )
                                },
                            ]),
                        )
                        .width_length(Length::points(320.0))
                        .padding_all(14.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED)),
                )))
            } else {
                EmptyWidget()
            },
            if panel == Some(Panel::Update) {
                Positioned(
                    left: settings_xy.0,
                    top: settings_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 12.0, children: [
                                HStack(spacing: 8.0, children: [
                                    Text("Cập nhật omp-custom")
                                        .size(15.0)
                                        .weight(600)
                                        .color(c(TEXT)),
                                    Spacer(flex_grow: 1.0),
                                    Button(
                                        child: Widget::from(
                                            Icon::svg(
                                                fission::icons::material::navigation::close::regular(),
                                            )
                                            .size(14.0)
                                            .color(c(TEXT2))
                                            .semantic_label("Close"),
                                        ),
                                        variant: ButtonVariant::Ghost,
                                        style: Some(ghost_style(TEXT2)),
                                        motion: Some(ButtonMotion::HoverPressScale),
                                        on_press: with_reducer!(cx.build, ClosePanel, close_panel),
                                    ),
                                ]),
                                Text(format!(
                                    "Bạn đang dùng v{installed_ver} · bản mới v{}",
                                    update_latest.clone().unwrap_or_default()
                                ))
                                .size(12.0)
                                .color(c(TEXT2))
                                .typography(any_wrap()),
                                Text("Cập nhật sẽ làm mới config, extension và app desktop, sau đó tự khởi động lại.")
                                    .size(11.0)
                                    .color(c(DIM))
                                    .typography(any_wrap()),
                                if update_busy {
                                    HStack(spacing: 8.0, children: [
                                        Widget::from(Spinner {
                                            id: WidgetId::explicit("omp.update.spin"),
                                            color: Some(c(ACCENT)),
                                            motion: Some(SpinnerMotion::Pulse),
                                            label: Some("Đang cập nhật".into()),
                                        }),
                                        Text("Đang cập nhật…").size(12.0).color(c(TEXT2)),
                                    ])
                                } else {
                                    HStack(spacing: 8.0, children: [
                                        Container(Button(
                                            child: Text("Để sau").size(13.0).color(c(TEXT2)),
                                            variant: ButtonVariant::Ghost,
                                            style: Some(pill_style(BG2, c(BORDER), TEXT2, 6.0)),
                                            width_length: Length::percent(100.0),
                                            on_press: with_reducer!(cx.build, ClosePanel, close_panel),
                                        ))
                                        .flex_grow(1.0),
                                        Container(Button(
                                            child: HStack(spacing: 6.0, children: [
                                                Widget::from(
                                                    Icon::svg(fission::icons::material::navigation::refresh::regular())
                                                        .size(13.0)
                                                        .color(c(0x10151a)),
                                                ),
                                                Text("Cập nhật ngay").size(13.0).weight(600).color(c(0x10151a)),
                                            ]),
                                            variant: ButtonVariant::Ghost,
                                            style: Some(pill_style(ACCENT, c(ACCENT), 0x10151a, 6.0)),
                                            width_length: Length::percent(100.0),
                                            motion: Some(ButtonMotion::HoverPressScale),
                                            on_press: with_reducer!(cx.build, RunUpdate, run_update),
                                        ))
                                        .flex_grow(1.0),
                                    ])
                                },
                            ]),
                        )
                        .width_length(Length::points(360.0))
                        .padding_all(14.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED)),
                    )))
            } else {
                EmptyWidget()
            },
            if panel == Some(Panel::Settings) {
                Positioned(
                    left: settings_xy.0,
                    top: settings_xy.1,
                    child: Some(Container(
                        Container(
                            Column(gap: 1.0, children: [
                                Container(Text("Settings").size(15.0).weight(600).color(c(TEXT)))
                                    .padding_directional([10.0, 10.0, 6.0, 6.0]),
                                MenuItem("Font size \u{2212}".into(), format!("{:.0}%", state.settings.font_scale * 100.0), false, 12, String::new(), key: 0),
                                MenuItem("Font size +".into(), "step 10%".into(), false, 13, String::new(), key: 1),
                                MenuItem("Narrower".into(), format!("{:.0}px", state.settings.transcript_width), false, 14, String::new(), key: 2),
                                MenuItem("Wider".into(), "transcript".into(), false, 15, String::new(), key: 3),
                                Container(Text("Aa — con cú mèo bay đêm 0123")
                                    .size(12.5)
                                    .color(c(MUTED))
                                    .max_lines(1)
                                    .overflow(TextOverflow::Ellipsis))
                                    .padding_directional([8.0, 10.0, 2.0, 10.0]),
                                MenuItem("Close".into(), String::new(), false, 7, String::new(), key: 5),
                            ]),
                        )
                        .padding_all(5.0)
                        .border(c(BORDER), 1.0)
                        .border_radius(10.0)
                        .shadow(BoxShadow {
                            color: ca(0x000000, 0.45),
                            blur_radius: 24.0,
                            spread_radius: -4.0,
                            offset: (0.0, 8.0),
                            inset: false,
                        })
                        .bg(c(ELEVATED))
                        .width_length(Length::points(280.0)),
                )))
            } else {
                EmptyWidget()
            },
            if copied {
                Container(
                    HStack(spacing: 7.0, children: [
                        Widget::from(
                            Icon::svg(fission::icons::material::action::check_circle::regular())
                                .size(14.0)
                                .color(c(SUCCESS)),
                        ),
                        Text("Đã copy đoạn đã chọn").size(12.0).color(c(TEXT2)),
                    ]),
                )
                .padding_directional([12.0, 12.0, 8.0, 8.0])
                .border(ca(SUCCESS, 0.30), 1.0)
                .border_radius(16.0)
                .bg(c(ELEVATED))
                .positioned(Some((vw - 190.0) / 2.0), None, None, Some(190.0))
            } else {
                EmptyWidget()
            },
        ]),
    )
}



/// Clamp a menu's top-left so a menu of (w,h) stays fully on screen below
/// the trigger point; flips above the point when there is no room below.
/// Per-chat menu: keep its right edge near the row's ⋮ so it stays visually
/// attached to the chat instead of opening across the transcript.
fn menu_left(pt: (f32, f32), w: f32, h: f32, vw: f32, vh: f32) -> (f32, f32) {
    let x = (pt.0 - w + 18.0).clamp(8.0, (vw - w - 8.0).max(8.0));
    let y = (pt.1 - 10.0).clamp(8.0, (vh - h - 8.0).max(8.0));
    (x, y)
}

fn menu_pos(pt: (f32, f32), w: f32, h: f32, vw: f32, vh: f32) -> (f32, f32) {
    let x = pt.0.clamp(8.0, (vw - w - 8.0).max(8.0));
    let mut y = pt.1 + 8.0;
    if y + h > vh - 8.0 {
        y = (pt.1 - h - 6.0).max(8.0);
    }
    (x, y)
}

/// Invisible full-viewport press target: a click anywhere closes the panel.
fn backdrop(on: ActionEnvelope) -> Widget {
    Widget::from(
        Pressable::new(EmptyWidget)
            .on_press(on)
            .focus_policy(FocusPolicy::PreserveCurrentOnPointer)
            .layout(
                BoxStyle::default()
                    .width(Length::percent(100.0))
                    .height(Length::percent(100.0)),
            ),
    )
}

fn panel_arg(panel: &Option<Panel>) -> String {
    match panel {
        Some(Panel::SessionMenu(p)) if !p.is_empty() => p.clone(),
        _ => String::new(),
    }
}

pub fn run() -> anyhow::Result<()> {
    // The packaged default face has Latin/Vietnamese but no colour emoji or
    // CJK. Let Parley enumerate the macOS collection so text fallback finds
    // Apple Color Emoji and the system faces for every script.
    std::env::set_var("FISSION_USE_SYSTEM_FONTS", "1");
    let mut env = fission::core::Env::default();
    env.theme = theme();
    DesktopApp::<AppState, _>::new(App)
        .with_title("omp")
        // The winit shell offers no initial-size API; a maximized window beats
        // the stock 800x600 for a three-column layout (omp-web opens 1200x860).
        .with_initial_maximized(true)
        // Windows groups the taskbar button with the embedded .ico identity.
        .with_windows_app_user_model_id("local.omp.fission")
        .with_fonts(&FONTS)
        .with_env(env)
        // Applied after the shell resets the platform scaler each build, so
        // user font size and typeface win and take effect live.
        .with_sync_env(|s, env| {
            env.text_scaler = TextScaler::Linear(s.settings.font_scale);
        })
        .with_key_handler(crate::shortcuts)
        .run()
}
// ── selectable markdown ────────────────────────────────────────────────
// Fission's MarkdownContent renders RichText without selectable text, and its
// table is a flat flex row. Assistant answers need selection, copyable code
// blocks and horizontally scrollable tables, so this renderer walks the same
// rushdown AST and emits selectable nodes.
mod rich_md {
    use super::*;
    use fission::core::ui::{RichText, RichTextRun};
    use rushdown::ast::{
        Arena, CodeBlock, KindData, NodeRef, TableCellAlignment, TextQualifier,
    };
    use rushdown::parser::{self, Parser};
    use rushdown::text::BasicReader;

    #[derive(Clone)]
    struct Style {
        size: f32,
        color: Color,
        line_height: f32,
        weight: Option<u16>,
        italic: bool,
        family: Option<String>,
        background: Option<Color>,
        link: Option<String>,
    }

    impl Style {
        fn body() -> Self {
            Self {
                size: 14.0,
                color: c(TEXT),
                line_height: 22.0,
                weight: None,
                italic: false,
                family: None,
                background: None,
                link: None,
            }
        }
    }

    struct Renderer<'a, F: Fn(&str) -> ActionEnvelope> {
        arena: &'a Arena,
        source: &'a str,
        copy: F,
    }

    pub fn render<F: Fn(&str) -> ActionEnvelope>(markdown: &str, copy: F) -> Widget {
        let parser = Parser::with_extensions(
            parser::Options::default(),
            parser::gfm(parser::GfmOptions::default()),
        );
        let mut reader = BasicReader::new(markdown);
        let (arena, document) = parser.parse(&mut reader);
        let r = Renderer {
            arena: &arena,
            source: markdown,
            copy,
        };
        r.blocks(document)
    }

    impl<'a, F: Fn(&str) -> ActionEnvelope> Renderer<'a, F> {
        fn blocks(&self, node: NodeRef) -> Widget {
            Column {
                gap: Some(10.0),
                children: self
                    .arena[node]
                    .children(self.arena)
                    .filter_map(|child| self.block(child))
                    .collect(),
                ..Default::default()
            }
            .into()
        }

        fn block(&self, node: NodeRef) -> Option<Widget> {
            match self.arena[node].kind_data() {
                KindData::Document(_) => Some(self.blocks(node)),
                KindData::Paragraph(_) => self.paragraph(node, Style::body()),
                KindData::Heading(h) => {
                    let level = h.level().clamp(1, 6);
                    let size = match level {
                        1 => 24.0,
                        2 => 21.0,
                        3 => 18.5,
                        _ => 16.0,
                    };
                    let mut st = Style::body();
                    st.size = size;
                    st.line_height = size * 1.35;
                    st.weight = Some(700);
                    st.color = c(0xf2f5ff);
                    self.paragraph(node, st)
                }
                KindData::CodeBlock(code) => Some(self.code_block(code)),
                KindData::Blockquote(_) => Some(self.blockquote(node)),
                KindData::List(list) => Some(self.list(node, list.is_ordered(), list.start())),
                KindData::Table(_) => Some(self.table(node)),
                KindData::ThematicBreak(_) => Some(
                    Container::new(Widget::from(Spacer {
                        flex_grow: 1.0,
                        ..Default::default()
                    }))
                    .height_length(Length::points(1.0))
                        .bg(c(BORDER_MUTED))
                        .into(),
                ),
                KindData::HtmlBlock(html) => {
                    let text = html
                        .value()
                        .iter(self.source)
                        .fold(String::new(), |mut out, line| {
                            out.push_str(line.as_ref());
                            out
                        });
                    Some(self.plain(text, Style::body()))
                }
                KindData::TableHeader(_) | KindData::TableBody(_) | KindData::TableRow(_) => {
                    Some(self.plain(self.plain_text(node), Style::body()))
                }
                KindData::TableCell(_) => self.paragraph(node, Style::body()),
                KindData::LinkReferenceDefinition(_) => None,
                _ => {
                    let text = self.plain_text(node);
                    if text.trim().is_empty() {
                        None
                    } else {
                        Some(self.plain(text, Style::body()))
                    }
                }
            }
        }

        fn paragraph(&self, node: NodeRef, style: Style) -> Option<Widget> {
            let runs = self.inline_runs(node, &style);
            if runs.is_empty() {
                return None;
            }
            Some(
                RichText::new(runs)
                    .selectable(true)
                    .strut_line_height(style.line_height)
                    .into(),
            )
        }

        fn plain(&self, text: String, style: Style) -> Widget {
            Text::new(text)
                .size(style.size)
                .color(style.color)
                .line_height(style.line_height)
                .typography(any_wrap())
                .selectable(true)
                .into()
        }

        fn inline_runs(&self, node: NodeRef, style: &Style) -> Vec<RichTextRun> {
            let mut runs = Vec::new();
            for child in self.arena[node].children(self.arena) {
                self.inline(child, style, &mut runs);
            }
            runs
        }

        fn inline(&self, node: NodeRef, style: &Style, runs: &mut Vec<RichTextRun>) {
            match self.arena[node].kind_data() {
                KindData::Text(text) => {
                    let mut value = text.str(self.source).to_string();
                    if text.has_qualifiers(TextQualifier::SOFT_LINE_BREAK)
                        || text.has_qualifiers(TextQualifier::HARD_LINE_BREAK)
                    {
                        value.push('\n');
                    }
                    self.push_run(value, style, runs);
                }
                KindData::CodeSpan(code) => {
                    let mut st = style.clone();
                    st.family = Some(mono_family().to_string());
                    st.background = Some(c(0x1b2233));
                    st.size = (style.size - 1.0).max(10.0);
                    self.push_run(code.str(self.source).into_owned(), &st, runs);
                }
                KindData::Emphasis(_) => {
                    let mut st = style.clone();
                    st.italic = true;
                    self.inline_children(node, &st, runs);
                }
                KindData::Strong(_) => {
                    let mut st = style.clone();
                    st.weight = Some(700);
                    self.inline_children(node, &st, runs);
                }
                KindData::Link(link) => {
                    if let Some(dest) = safe_link(link.destination_str(self.source).as_ref()) {
                        let mut st = style.clone();
                        st.color = c(0x9d8fff);
                        st.link = Some(dest);
                        self.inline_children(node, &st, runs);
                    } else {
                        self.inline_children(node, style, runs);
                    }
                }
                KindData::Image(image) => {
                    let alt = self.plain_text(node);
                    let label = if alt.trim().is_empty() {
                        format!("[image: {}]", image.destination_str(self.source))
                    } else {
                        format!("[image: {alt}]")
                    };
                    self.push_run(label, style, runs);
                }
                KindData::RawHtml(raw) => {
                    self.push_run(raw.str(self.source).into_owned(), style, runs)
                }
                _ => {
                    let text = self.plain_text(node);
                    if !text.is_empty() {
                        self.push_run(text, style, runs);
                    }
                }
            }
        }

        fn inline_children(&self, node: NodeRef, style: &Style, runs: &mut Vec<RichTextRun>) {
            for child in self.arena[node].children(self.arena) {
                self.inline(child, style, runs);
            }
        }

        fn push_run(&self, text: String, style: &Style, runs: &mut Vec<RichTextRun>) {
            if text.is_empty() {
                return;
            }
            let mut run = RichTextRun::new(text)
                .size(style.size)
                .color(style.color)
                .line_height(style.line_height);
            if let Some(weight) = style.weight {
                run = run.weight(weight);
            }
            if style.italic {
                run = run.italic(true);
            }
            if let Some(family) = &style.family {
                run = run.family(family.clone());
            }
            if let Some(bg) = style.background {
                run = run.background_color(bg);
            }
            if let Some(link) = &style.link {
                run = run.semantics_identifier(format!("markdown-link:{link}"));
            }
            runs.push(run);
        }

        fn code_block(&self, code: &CodeBlock) -> Widget {
            let text = code
                .value()
                .iter(self.source)
                .fold(String::new(), |mut out, line| {
                    out.push_str(line.as_ref());
                    out
                });
            let language = code
                .language_str(self.source)
                .unwrap_or("")
                .trim()
                .split(|ch: char| ch.is_whitespace() || ch == ',')
                .next()
                .unwrap_or("")
                .to_string();
            Container::new(Column {
                gap: Some(0.0),
                children: vec![
                    Container::new(Row {
                        gap: Some(8.0),
                        children: vec![
                            Text::new(if language.is_empty() {
                                "Code".to_string()
                            } else {
                                language
                            })
                            .size(10.5)
                            .weight(650)
                            .color(c(MUTED))
                            .into(),
                            Spacer { flex_grow: 1.0, ..Default::default() }.into(),
                            self.copy_button(&text),
                        ],
                        ..Default::default()
                    })
                    .padding_directional([12.0, 12.0, 7.0, 7.0])
                    .bg(c(0x11151e))
                    .into(),
                    Container::new(
                        Text::new(text)
                            .size(12.5)
                            .family(mono_family())
                            .line_height(18.5)
                            .color(c(TEXT2))
                            .typography(any_wrap())
                            .selectable(true),
                    )
                    .padding_all(12.0)
                    .bg(c(0x0c0f16))
                    .into(),
                ],
                ..Default::default()
            })
            .border(c(BORDER), 1.0)
            .border_radius(9.0)
            .clip_overflow(true)
            .into()
        }

        fn blockquote(&self, node: NodeRef) -> Widget {
            let quote = self.plain_text(node);
            Container::new(Column {
                gap: Some(8.0),
                children: vec![
                    Row {
                        gap: Some(8.0),
                        children: vec![
                            Text::new("Trích dẫn").size(10.5).weight(650).color(c(PURPLE)).into(),
                            Spacer { flex_grow: 1.0, ..Default::default() }.into(),
                            self.copy_button(&quote),
                        ],
                        ..Default::default()
                    }
                    .into(),
                    self.blocks(node),
                ],
                ..Default::default()
            })
            .padding_all(12.0)
            .border_start(ca(PURPLE, 0.55), 3.0)
            .bg(ca(PURPLE, 0.06))
            .border_radius(8.0)
            .into()
        }

        fn list(&self, node: NodeRef, ordered: bool, start: u32) -> Widget {
            let start = if ordered { start.max(1) } else { 0 };
            let rows = self.arena[node]
                .children(self.arena)
                .enumerate()
                .filter_map(|(index, item)| {
                    let marker = if ordered {
                        format!("{}.", start + index as u32)
                    } else {
                        "•".to_string()
                    };
                    if !matches!(self.arena[item].kind_data(), KindData::ListItem(_)) {
                        return self.block(item);
                    }
                    let content = {
                        let blocks: Vec<Widget> = self
                            .arena[item]
                            .children(self.arena)
                            .filter_map(|child| self.block(child))
                            .collect();
                        if blocks.len() == 1 {
                            blocks.into_iter().next().unwrap()
                        } else {
                            Column {
                                gap: Some(8.0),
                                children: blocks,
                                ..Default::default()
                            }
                            .into()
                        }
                    };
                    Some(
                        Row {
                            gap: Some(7.0),
                            align_items: fission::op::AlignItems::Start,
                            children: vec![
                                Container::new(
                                    Text::new(marker).size(13.0).color(c(MUTED)),
                                )
                                .width(if ordered { 26.0 } else { 16.0 })
                                .padding_directional([0.0, 0.0, 1.0, 0.0])
                                .into(),
                                Container::new(content).flex_grow(1.0).into(),
                            ],
                            ..Default::default()
                        }
                        .into(),
                    )
                })
                .collect();
            Column {
                gap: Some(6.0),
                children: rows,
                ..Default::default()
            }
            .into()
        }

        fn table(&self, table_ref: NodeRef) -> Widget {
            let mut rows: Vec<(bool, Vec<NodeRef>)> = Vec::new();
            for section in self.arena[table_ref].children(self.arena) {
                let is_header = matches!(self.arena[section].kind_data(), KindData::TableHeader(_));
                for row in self.arena[section].children(self.arena) {
                    if matches!(self.arena[row].kind_data(), KindData::TableRow(_)) {
                        rows.push((
                            is_header,
                            self.arena[row].children(self.arena).collect(),
                        ));
                    }
                }
            }
            let cols = rows.iter().map(|(_, cells)| cells.len()).max().unwrap_or(0);
            let mut widths = vec![84.0f32; cols];
            for (_, cells) in &rows {
                for (i, cell) in cells.iter().enumerate() {
                    let chars = self.plain_text(*cell).chars().count().min(48);
                    widths[i] = widths[i].max((chars as f32 * 7.2 + 22.0).clamp(84.0, 300.0));
                }
            }
            let mut out_rows: Vec<Widget> = Vec::new();
            for (is_header, cells) in rows {
                let mut rendered = Vec::new();
                for (i, cell) in cells.into_iter().enumerate() {
                    let align = match self.arena[cell].kind_data() {
                        KindData::TableCell(c) => c.alignment(),
                        _ => TableCellAlignment::None,
                    };
                    let mut style = Style::body();
                    style.size = 13.0;
                    style.line_height = 19.0;
                    if is_header {
                        style.weight = Some(700);
                        style.color = c(TEXT);
                    }
                    let runs = self.inline_runs(cell, &style);
                    let text = if runs.is_empty() {
                        RichText::new(vec![RichTextRun::new(" ")]).selectable(true)
                    } else {
                        RichText::new(runs).selectable(true)
                    };
                    let content = text.strut_line_height(style.line_height);
                    let cell_w = widths.get(i).copied().unwrap_or(84.0);
                    let mut container = Container::new(content)
                        .width(cell_w)
                        .padding_all(8.0)
                        .border(ca(BORDER, 0.8), 0.5)
                        .bg(if is_header { c(0x181f2d) } else { c(0x121722) });
                    match align {
                        TableCellAlignment::Center => {
                            container = container.align_child(fission::op::BoxAlignment::Center)
                        }
                        TableCellAlignment::Right => {
                            container = container.align_child(fission::op::BoxAlignment::End)
                        }
                        _ => {}
                    }
                    rendered.push(container.into());
                }
                out_rows.push(
                    Row {
                        gap: Some(0.0),
                        align_items: fission::op::AlignItems::Stretch,
                        children: rendered,
                        ..Default::default()
                    }
                    .into(),
                );
                let _ = is_header;
            }
            let table = Column {
                gap: Some(0.0),
                children: out_rows,
                ..Default::default()
            };
            // Horizontal scroll inside the transcript: wide tables keep their
            // columns readable instead of squeezing every cell.
            Scroll {
                direction: FlexDirection::Row,
                show_scrollbar: true,
                child: Some(
                    Container::new(table)
                        .border(c(BORDER), 1.0)
                        .border_radius(8.0)
                        .into(),
                ),
                ..Default::default()
            }
            .into()
        }

        fn copy_button(&self, text: &str) -> Widget {
            Button {
                child: Some(Text::new("Copy").size(10.0).color(c(DIM)).into()),
                variant: ButtonVariant::Ghost,
                style: Some(hover(
                    ButtonStyleOverride {
                        replace_component_recipe: true,
                        background_fill: Some(Fill::Solid(ca(0xffffff, 0.05))),
                        text_color: Some(c(DIM)),
                        border: Some(stroke(ca(0xffffff, 0.12))),
                        corner_radius: Some(6.0),
                        width: Some(46.0),
                        height: Some(21.0),
                        padding: Some([0.0; 4]),
                        font_size: Some(10.0),
                        shadows: Some(Vec::new()),
                        ..Default::default()
                    },
                    hover_bg(),
                    Some(c(TEXT)),
                )),
                motion: Some(ButtonMotion::HoverPressScale),
                on_press: Some((self.copy)(text)),
                ..Default::default()
            }
            .into()
        }

        fn plain_text(&self, node: NodeRef) -> String {
            let mut out = String::new();
            self.collect_plain(node, &mut out);
            out
        }

        fn collect_plain(&self, node: NodeRef, out: &mut String) {
            match self.arena[node].kind_data() {
                KindData::Text(text) => {
                    out.push_str(text.str(self.source));
                    if text.has_qualifiers(TextQualifier::SOFT_LINE_BREAK)
                        || text.has_qualifiers(TextQualifier::HARD_LINE_BREAK)
                    {
                        out.push('\n');
                    }
                }
                KindData::CodeSpan(code) => out.push_str(code.str(self.source).as_ref()),
                KindData::CodeBlock(code) => {
                    for line in code.value().iter(self.source) {
                        out.push_str(line.as_ref());
                    }
                }
                KindData::HtmlBlock(html) => {
                    for line in html.value().iter(self.source) {
                        out.push_str(line.as_ref());
                    }
                }
                KindData::RawHtml(raw) => out.push_str(raw.str(self.source).as_ref()),
                KindData::ThematicBreak(_) => out.push_str("---"),
                KindData::Image(image) => {
                    let before = out.len();
                    self.collect_plain_children(node, out);
                    if out.len() == before {
                        out.push_str(image.destination_str(self.source));
                    }
                }
                _ => self.collect_plain_children(node, out),
            }
        }

        fn collect_plain_children(&self, node: NodeRef, out: &mut String) {
            for child in self.arena[node].children(self.arena) {
                let before = out.len();
                self.collect_plain(child, out);
                if out.len() > before && !out.ends_with('\n') {
                    match self.arena[child].kind_data() {
                        KindData::Paragraph(_)
                        | KindData::Heading(_)
                        | KindData::ListItem(_)
                        | KindData::TableCell(_) => out.push('\n'),
                        _ => {}
                    }
                }
            }
        }
    }

    fn safe_link(destination: &str) -> Option<String> {
        let destination = destination.trim();
        if destination.is_empty() || destination.chars().any(char::is_control) {
            return None;
        }
        match destination
            .split_once(':')
            .map(|(scheme, _)| scheme.to_ascii_lowercase())
            .as_deref()
        {
            None | Some("http" | "https" | "mailto") => Some(destination.to_string()),
            _ => None,
        }
    }
}

fission_component! {
    pub RichBody<AppState> {
        props { text: String, index: usize }
    }
    view(m, _state, cx) {
        let copy = |s: &str| cx.bind(CopyText(s.to_string()), reduce!(copy_text));
        let id = WidgetId::explicit(&format!("omp.sel.{}", m.index));
    } =>
    // One region per answer lets a drag span paragraphs, code and table rows;
    // the shell copies the exact selected range as plain text on mouse-up.
    Widget::from(SelectionRegion {
        id: Some(id),
        child: rich_md::render(&m.text, copy),
        separator: "\n".into(),
        controls: Default::default(),
        excluded: false,
    })
}
