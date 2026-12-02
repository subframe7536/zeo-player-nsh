use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    /// 三态展开；全空跳过。
    #[test]
    pub(crate) fn batch_edits_builds_per_file() {
        let paths: Vec<String> = (1..=3).map(|i| format!("/m/{i}.mp3")).collect();
        let mut modes = HashMap::new();
        modes.insert(TagField::Artist, Tri::Set);
        modes.insert(TagField::Album, Tri::Clear);
        let mut values = HashMap::new();
        values.insert(TagField::Artist, "艺术家".to_owned());
        let items = batch_edits(&paths, &modes, &values, false, &CoverMode::Keep, |_, _| {
            String::new()
        });
        assert_eq!(items.len(), 3);
        let get = |e: &TagEdits, f: TagField| {
            e.fields
                .iter()
                .find(|(k, _)| *k == f)
                .map(|(_, v)| v.clone())
        };
        assert_eq!(
            get(&items[0].1, TagField::Artist),
            Some(Edit::Set("艺术家".to_owned()))
        );
        assert_eq!(get(&items[0].1, TagField::Album), Some(Edit::Clear));
        // 全 Keep 的跳过。
        let empty = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            false,
            &CoverMode::Keep,
            |_, _| String::new(),
        );
        assert!(empty.is_empty());
    }

    /// 「用已有值」：选定非空值时生成 `Edit::Set` 且计入改动；未选定 / 空值视作不改。
    #[test]
    pub(crate) fn batch_edits_and_has_changes_handle_existing_mode() {
        let paths = vec!["/m/1.mp3".to_owned(), "/m/2.mp3".to_owned()];
        let mut draft = BatchDraft::default();
        draft.modes.insert(TagField::Artist, Tri::Existing);
        assert!(!draft.has_changes());
        let empty = batch_edits(
            &paths,
            &draft.modes,
            &draft.values,
            false,
            &draft.cover,
            |_, _| String::new(),
        );
        assert!(empty.is_empty());

        draft
            .values
            .insert(TagField::Artist, "已有艺术家".to_owned());
        assert!(draft.has_changes());
        let items = batch_edits(
            &paths,
            &draft.modes,
            &draft.values,
            false,
            &draft.cover,
            |_, _| String::new(),
        );
        assert_eq!(items.len(), 2);
        let artist = items[0]
            .1
            .fields
            .iter()
            .find(|(k, _)| *k == TagField::Artist)
            .map(|(_, v)| v.clone());
        assert_eq!(artist, Some(Edit::Set("已有艺术家".to_owned())));
    }

    /// 已有值收集：去重、跳过空串与纯空白、保持所选顺序，且优先取已加载的 `rows`。
    #[test]
    pub(crate) fn existing_values_of_dedupes_and_skips_empty() {
        let paths = vec![
            "/m/1.flac".to_owned(),
            "/m/2.flac".to_owned(),
            "/m/3.flac".to_owned(),
            "/m/4.flac".to_owned(),
        ];
        let entries = HashMap::from([
            (
                "/m/1.flac".to_owned(),
                entry("/m/1.flac", "t1", "艺术家甲", 1),
            ),
            ("/m/2.flac".to_owned(), entry("/m/2.flac", "t2", "  ", 2)),
            (
                "/m/3.flac".to_owned(),
                entry("/m/3.flac", "t3", "艺术家乙", 3),
            ),
            (
                "/m/4.flac".to_owned(),
                entry("/m/4.flac", "t4", "艺术家甲", 4),
            ),
        ]);
        let mut rows = HashMap::new();
        assert_eq!(
            existing_values_of(&paths, &entries, &rows, TagField::Artist),
            vec!["艺术家甲".to_owned(), "艺术家乙".to_owned()]
        );
        rows.insert(
            "/m/2.flac".to_owned(),
            Arc::new(MetaRow {
                fields: HashMap::from([(TagField::Artist, "艺术家丙".to_owned())]),
                has_lyrics: false,
                tag_type: Some("FLAC"),
                stamp: 1,
            }),
        );
        assert_eq!(
            existing_values_of(&paths, &entries, &rows, TagField::Artist),
            vec![
                "艺术家甲".to_owned(),
                "艺术家丙".to_owned(),
                "艺术家乙".to_owned()
            ]
        );
    }

    #[component]
    pub(crate) fn MultiRowOverflowTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let p = "mock.flac".to_owned();
        let rows = signal(HashMap::new());
        let full = signal(Some((
            HashMap::from([
                (TagField::Lyrics, "line\n".repeat(100)),
                (TagField::Comment, "comment\n".repeat(50)),
            ]),
            Some("FLAC"),
            None,
        )));
        let draft = signal(SingleDraft {
            path: p.clone(),
            original: HashMap::new(),
            values: HashMap::new(),
            cover: None,
            cover_src: None,
            saving: false,
            saved: false,
            error: None,
        });
        scroll().flex_1().min_h(px(0.0)).child(
            view()
                .overflow_hidden()
                .child(single_form(p, draft, rows, full)),
        )
    }

    #[test]
    pub(crate) fn multiline_overflow_does_not_expand_scroll_content() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<MultiRowOverflowTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(400.0), px(800.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("基本信息").unwrap();
        // Since lyrics and comment have overflow_hidden, their 100 lines of text
        // are clipped within max_h (260pt and 120pt) and do not expand the scroll content.
        let err = app.scroll("text:基本信息", px(-1.0)).unwrap_err();
        assert!(err.contains("cannot scroll by -1"));
    }

    fn entry(path: &str, title: &str, artist: &str, track: u32) -> TrackEntry {
        let meta = Arc::new(zeo_metadata::MetaInfo {
            title: title.to_owned(),
            artist: artist.to_owned(),
            track: Some(track),
            ..Default::default()
        });
        TrackEntry(Arc::new(zeo_types::config::TrackShared {
            provider: zeo_types::config::ProviderId::Local,
            path: path.to_owned(),
            file_name: path.rsplit('/').next().unwrap().to_owned(),
            album_artist: String::new(),
            genres: Vec::new(),
            artists: Vec::new(),
            size_bytes: 1,
            modified: 0,
            stamp: 1,
            meta,
        }))
    }

    /// 乱码修复：Latin-1 乱码按识别出的编码还原，三态已定值的字段不动；
    /// 预览显示 `乱码 → 修复后`。
    #[test]
    pub(crate) fn encoding_fix_respects_tri_state_and_previews() {
        // 「周杰伦」的 GBK 字节被当 Latin-1 读出来。
        let garbled = "\u{d6}\u{dc}\u{bd}\u{dc}\u{c2}\u{d7}";
        let sample = vec![entry("/m/a.mp3", "my song", garbled, 1)];
        let path = vec!["/m/a.mp3".to_owned()];
        let get = |items: &[(String, TagEdits)], f: TagField| {
            items[0]
                .1
                .fields
                .iter()
                .find(|(k, _)| *k == f)
                .map(|(_, e)| e.clone())
        };
        let field_of = |_: &str, f: TagField| match f {
            TagField::Title => "my song".to_owned(),
            TagField::Artist => garbled.to_owned(),
            _ => String::new(),
        };
        let run = |modes: &HashMap<TagField, Tri>, values: &HashMap<TagField, String>| {
            batch_edits(&path, modes, values, true, &CoverMode::Keep, field_of)
        };
        let items = run(&HashMap::new(), &HashMap::new());
        assert_eq!(
            get(&items, TagField::Artist),
            Some(Edit::Set("周杰伦".to_owned()))
        );
        // 歌词与注释的完整文本在文件里：留给写回时解析（Redecode）。
        assert_eq!(get(&items, TagField::Lyrics), Some(Edit::Redecode));
        assert_eq!(get(&items, TagField::Comment), Some(Edit::Redecode));
        // 艺术家、注释被三态定了值：乱码修复不碰它们。
        let modes = HashMap::from([
            (TagField::Artist, Tri::Set),
            (TagField::Comment, Tri::Clear),
        ]);
        let values = HashMap::from([(TagField::Artist, "X".to_owned())]);
        let items = run(&modes, &values);
        assert_eq!(
            get(&items, TagField::Artist),
            Some(Edit::Set("X".to_owned()))
        );
        assert_eq!(get(&items, TagField::Comment), Some(Edit::Clear));

        let lines = encoding_preview(&sample, &HashMap::new(), &HashMap::new());
        assert_eq!(lines[0].text, format!("艺术家：{garbled} → 周杰伦"));
    }

    /// 重命名预览：模板按当前标签值渲染；坏模板标红；空模板无预览。
    #[test]
    pub(crate) fn rename_preview_renders_and_flags_bad_templates() {
        let dir = std::env::temp_dir().join(format!("zeo-preview-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = |name: &str| dir.join(name).to_string_lossy().replace('\\', "/");
        let sample = vec![
            entry(&path("a.flac"), "My Song", "me", 1),
            entry(&path("b.flac"), "Other", "Me", 2),
        ];
        let rows = HashMap::new();
        assert!(rename_preview("", &sample, &rows).is_empty());

        let p = rename_preview("{track:02d} - {title}", &sample, &rows);
        assert!(p[0].text.ends_with("01 - My Song.flac"), "{:?}", p);
        assert!(p[1].text.ends_with("02 - Other.flac"), "{:?}", p);
        assert!(p.iter().all(|l| !l.bad));

        let p = rename_preview("{nope}", &sample, &rows);
        assert!(p[0].bad, "{:?}", p);
        assert!(template_error("{nope}").is_some());

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 面板最窄宽度下的批量面板。
    #[component]
    pub(crate) fn NarrowBatchPanelTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let paths = Rc::new(vec!["a.flac".to_owned(), "b.flac".to_owned()]);
        let displayed = computed(|| Rc::new(Vec::<TrackEntry>::new()));
        let rows = signal(HashMap::new());
        view()
            .w(px(240.0))
            .h(px(800.0))
            .test_id("host")
            .child(batch_panel(paths, displayed, rows, Rc::new(|| {})))
    }

    /// 窄面板里批量表单的控件折行而不是溢出：任何可见节点都不越过面板右缘。
    #[test]
    pub(crate) fn batch_panel_wraps_controls_instead_of_overflowing() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<NarrowBatchPanelTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(400.0), px(800.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:字段").unwrap();
        let nodes = app.screen().layout_nodes();
        let host = nodes
            .iter()
            .find(|n| n.test_id.as_deref() == Some("host"))
            .expect("host")
            .bounds;
        let right = host.origin.x.0 + host.size.width.0;
        // 行首标签与同行的矮控件（按钮）在同一条水平中线上；「封面」不再有
        // 独立的节标题（整个面板只有行首这一个）。
        let center_y = |text: &str| {
            let hits: Vec<_> = nodes
                .iter()
                .filter(|n| n.text.as_ref().is_some_and(|t| t.text.text == text))
                .collect();
            assert_eq!(hits.len(), 1, "{text}: {} 处", hits.len());
            hits[0].bounds.origin.y.0 + hits[0].bounds.size.height.0 / 2.0
        };
        let (label, button) = (center_y("封面"), center_y("替换…"));
        assert!(
            (label - button).abs() <= 1.0,
            "封面标签与按钮未对齐：{label} vs {button}"
        );
        for n in nodes.iter().filter(|n| !n.hidden) {
            let edge = n.bounds.origin.x.0 + n.bounds.size.width.0;
            assert!(
                edge <= right + 0.5,
                "{:?} {:?} overflows the panel: {edge} > {right}",
                n.kind,
                n.text.as_ref().map(|t| &t.text)
            );
        }
    }

    #[component]
    pub(crate) fn BatchExistingSelectTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let paths = Rc::new(vec!["/m/a.flac".to_owned(), "/m/b.flac".to_owned()]);
        let shown = vec![
            entry("/m/a.flac", "t1", "艺术家甲", 1),
            entry("/m/b.flac", "t2", "艺术家乙", 2),
        ];
        let displayed = computed(move || Rc::new(shown.clone()));
        let rows = signal(HashMap::new());
        view()
            .w(px(380.0))
            .h(px(800.0))
            .child(batch_panel(paths, displayed, rows, Rc::new(|| {})))
    }

    /// 批量面板「用已有值」模式：切到该模式后右侧切为 Select 下拉，列出所选曲目
    /// 已有值并可切换，同时「应用到 N 首」变为可按。
    #[test]
    pub(crate) fn batch_panel_existing_mode_switches_to_select() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<BatchExistingSelectTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(500.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:批量修改").unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(false));

        app.press("label:艺术家").unwrap();
        app.press("role:option[用已有值]").unwrap();
        app.wait_for("label:艺术家已有值").unwrap();
        app.wait_for("text:艺术家甲").unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(true));

        app.press("label:艺术家已有值").unwrap();
        app.press("role:option[艺术家乙]").unwrap();
        app.wait_for("text:艺术家乙").unwrap();
    }

    /// 「全部设为」一次切换所有字段的模式；标题也在批量字段里。
    #[test]
    pub(crate) fn batch_panel_set_all_switches_every_field() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<BatchExistingSelectTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(500.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:批量修改").unwrap();
        app.wait_for("label:标题输入").unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(false));

        app.press("label:全部设为").unwrap();
        app.press("role:option[用已有值]").unwrap();
        // 每个字段都切到「用已有值」：标题与艺术家各自换成已有值下拉。
        app.wait_for("label:标题已有值").unwrap();
        app.wait_for("label:艺术家已有值").unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(true));

        app.press("label:全部设为").unwrap();
        app.press("role:option[保持原值]").unwrap();
        app.wait_for_gone("label:标题已有值", std::time::Duration::from_secs(3))
            .unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(false));
    }

    /// 工具栏批量工具测试组件：两颗入口钮 + 各自的页面级弹窗（与页面同款
    /// `when` 挂载），选中集固定两首。
    #[component]
    pub(crate) fn ToolDialogsTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let shown = vec![entry("a.flac", "t0", "a", 1), entry("b.flac", "t1", "a", 2)];
        let displayed = computed(move || Rc::new(shown.clone()));
        let rows = signal(HashMap::new());
        let selected = signal(BTreeSet::from(["a.flac".to_owned(), "b.flac".to_owned()]));
        let encoding_open = signal(false);
        let rename_open = signal(false);
        let can = computed(move || !selected.get().is_empty());
        view()
            .flex_row()
            .child(encoding_button(encoding_open, can))
            .child(rename_button(rename_open, can))
            .child(when(
                move || encoding_open.get() && can.get(),
                move || {
                    let (order, entries, sample) = tool_context(displayed, selected);
                    encoding_dialog(order, entries, sample, rows, encoding_open)
                },
            ))
            .child(when(
                move || rename_open.get() && can.get(),
                move || {
                    let (order, entries, sample) = tool_context(displayed, selected);
                    rename_dialog(order, entries, sample, rows, selected, rename_open)
                },
            ))
    }

    /// 工具栏「批量重命名」点开模板弹窗：有占位符速查；点预设整个替换模板，
    /// 点占位符追加；空模板时「重命名 N 首」不可按；右上角 ✕ 收弹窗。
    /// 「乱码修复」点开预览弹窗，「取消」收掉。
    #[test]
    pub(crate) fn tool_buttons_open_rename_and_encoding_dialogs() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<ToolDialogsTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(600.0), px(800.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:批量重命名").unwrap();
        app.press("label:批量重命名").unwrap();
        app.wait_for("text:{filename}").unwrap();
        // 空模板：应用钮不可按。
        assert_eq!(app.screen().enabled("label:执行重命名"), Ok(false));
        app.press("text:{artist} - {title}").unwrap();
        assert_eq!(
            app.screen().input_text("label:模板").unwrap(),
            Some("{artist} - {title}")
        );
        app.press("label:插入 {year}").unwrap();
        assert_eq!(
            app.screen().input_text("label:模板").unwrap(),
            Some("{artist} - {title}{year}")
        );
        app.wait_for("text:重命名 2 首").unwrap();
        assert_eq!(app.screen().enabled("label:执行重命名"), Ok(true));
        app.press("label:关闭重命名模板").unwrap();
        app.wait_for_gone("label:模板", Duration::from_secs(5))
            .unwrap();

        app.press("label:乱码修复").unwrap();
        app.wait_for("text:乱码修复").unwrap();
        app.wait_for("text:修复 2 首").unwrap();
        app.press("取消").unwrap();
        app.wait_for_gone("text:修复 2 首", Duration::from_secs(5))
            .unwrap();
    }

    /// 批量重命名：所选里混着 CUE 分轨时，它不计入「重命名 N 首」、预览下
    /// 说明跳过原因；渲染后全都不变时按钮禁用。
    #[component]
    pub(crate) fn RenameSkipsCueTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let shown = vec![
            entry("a.flac", "t0", "a", 1),
            entry("b.flac", "t1", "a", 2),
            entry("album.cue#3", "t2", "a", 3),
        ];
        let displayed = computed(move || Rc::new(shown.clone()));
        let rows = signal(HashMap::new());
        let selected = signal(BTreeSet::from([
            "a.flac".to_owned(),
            "b.flac".to_owned(),
            "album.cue#3".to_owned(),
        ]));
        let open = signal(true);
        let (order, entries, sample) = tool_context(displayed, selected);
        rename_dialog(order, entries, sample, rows, selected, open)
    }

    #[test]
    pub(crate) fn rename_count_skips_cue_and_unchanged() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<RenameSkipsCueTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(600.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:模板").unwrap();

        app.type_text("label:模板", "{title}").unwrap();
        // 三首里 CUE 分轨不支持改名：只算两首，预览下方说明跳过原因。
        app.wait_for("text:重命名 2 首").unwrap();
        app.wait_for("text:将跳过 1 首：CUE 分轨曲目不支持重命名 1 首")
            .unwrap();
        assert_eq!(app.screen().enabled("label:执行重命名"), Ok(true));

        // 原文件名模板：普通文件渲染后不变、CUE 仍跳过——没有可改的，按钮禁用。
        app.clear("label:模板").unwrap();
        app.type_text("label:模板", "{filename}").unwrap();
        app.wait_for("text:重命名 0 首").unwrap();
        assert_eq!(app.screen().enabled("label:执行重命名"), Ok(false));
    }

    /// 「转换格式」测试组件：入口钮 + 页面同款弹窗挂载，选中两首。
    #[component]
    pub(crate) fn ConvertDialogTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let shown = vec![
            entry("/m/a.flac", "t0", "a", 1),
            entry("/m/b.mp3", "t1", "a", 2),
        ];
        let displayed = computed(move || Rc::new(shown.clone()));
        let selected = signal(BTreeSet::from([
            "/m/a.flac".to_owned(),
            "/m/b.mp3".to_owned(),
        ]));
        let open = signal(false);
        let state = signal(ConvertState::default());
        let can = computed(move || !selected.get().is_empty());
        view()
            .flex_row()
            .child(convert_button(open, can))
            .child(when(
                move || open.get() && can.get(),
                move || {
                    let (order, _, sample) = tool_context(displayed, selected);
                    convert_dialog(order, sample, state, open)
                },
            ))
    }

    /// 「转换格式」点开弹窗：默认 FLAC 同目录，预览标出与源相同（a.flac）会跳过、
    /// 无损显示位深；换成 WAV 后两首都改写扩展名；另存到文件夹未选时不能开始。
    #[test]
    pub(crate) fn convert_dialog_previews_targets() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<ConvertDialogTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(600.0), px(800.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:转换格式").unwrap();
        app.press("label:转换格式").unwrap();
        app.wait_for("text:转换 2 首").unwrap();
        app.wait_for("text:a.flac → 与源文件相同，将跳过").unwrap();
        app.wait_for("text:b.mp3 → b.flac").unwrap();
        app.wait_for("text:位深").unwrap();
        // 能否开始取决于本机有没有 ffmpeg（CI 不一定装），这里不断言。
        app.press("label:目标格式").unwrap();
        app.press("role:option[WAV]").unwrap();
        app.wait_for("text:a.flac → a.wav").unwrap();
        app.wait_for("text:b.mp3 → b.wav").unwrap();
        app.press("label:输出位置").unwrap();
        app.press("role:option[另存到文件夹]").unwrap();
        app.wait_for("text:请先选择输出文件夹").unwrap();
        assert_eq!(app.screen().enabled("label:开始转换"), Ok(false));
        app.press("完成").unwrap();
        app.wait_for_gone("text:转换 2 首", Duration::from_secs(5))
            .unwrap();
    }

    /// 「文件」节：导出歌词 / 封面、标签历史各开自己的弹窗；导出弹窗的选项可改、
    /// 另存模式才出现文件夹与文件名模板。
    #[test]
    pub(crate) fn export_and_history_dialogs_open() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<NarrowBatchPanelTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(600.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:字段").unwrap();

        app.press("导出歌词…").unwrap();
        app.wait_for("text:把内嵌歌词写成外部文本文件（UTF-8，无 BOM），不改动标签。")
            .unwrap();
        // 同目录模式没有文件名模板；切到另存才出现。
        assert!(!app.shows("label:导出文件名模板"));
        app.press("label:去除时间戳").unwrap();
        app.press("label:导出位置").unwrap();
        app.press("role:option[另存到文件夹]").unwrap();
        app.wait_for("label:导出文件名模板").unwrap();
        app.press("完成").unwrap();
        app.wait_for_gone("label:导出文件名模板", Duration::from_secs(5))
            .unwrap();

        app.press("导出封面…").unwrap();
        app.wait_for("text:把内嵌封面保存成图片文件，不改动标签。")
            .unwrap();
        app.press("完成").unwrap();

        // 批量面板没有标签历史（入口在页面工具栏）。
        assert!(!app.shows("标签历史…"));
    }

    /// `ApplyButtonTest` 的所选路径（真实文件副本，`paths` 要在组件挂载前填好）。
    static APPLY_PATHS: Mutex<Vec<String>> = Mutex::new(Vec::new());

    #[component]
    pub(crate) fn ApplyButtonTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let paths = Rc::new(APPLY_PATHS.lock().unwrap().clone());
        let shown: Vec<TrackEntry> = paths
            .iter()
            .enumerate()
            .map(|(i, p)| entry(p, &format!("t{i}"), "a", i as u32 + 1))
            .collect();
        let displayed = computed(move || Rc::new(shown.clone()));
        let rows = signal(HashMap::new());
        view()
            .w(px(480.0))
            .h(px(800.0))
            .child(batch_panel(paths, displayed, rows, Rc::new(|| {})))
    }

    /// 「应用到 N 首」：草稿没动时不可按；有改动时可按，应用成功后文字换
    /// ✓（无障碍名「应用成功」），三秒还原；下方不再出「已保存」类消息行。
    #[test]
    pub(crate) fn apply_button_gating_and_success_check() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;

        let corpus = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../.nsh/tmp/zeo-player-test-music/sine.flac"
        );
        let src = std::path::Path::new(corpus);
        if !src.is_file() {
            return eprintln!("跳过：没有 {corpus}");
        }
        let dir = std::env::temp_dir().join(format!("zeo-apply-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut paths = Vec::new();
        for name in ["x1.flac", "x2.flac"] {
            let p = dir.join(name);
            std::fs::copy(src, &p).unwrap();
            paths.push(p.to_string_lossy().into_owned());
        }
        *APPLY_PATHS.lock().unwrap() = paths;

        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<ApplyButtonTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(500.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:批量修改").unwrap();
        // 草稿里没有任何改动：不可按。
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(false));
        // 封面选「移除」（一处改动）：可按。
        app.press("text:移除").unwrap();
        assert_eq!(app.screen().enabled("label:应用批量修改"), Ok(true));
        app.press("label:应用批量修改").unwrap();
        // 成功：按钮文字换 ✓，消息行不出现。
        app.wait_for("label:应用成功").unwrap();
        assert!(!app.shows("标签没有需要修改的内容"));
        // 三秒后还原。
        app.wait_for_gone("label:应用成功", Duration::from_secs(10))
            .unwrap();
        app.wait_for("label:应用批量修改").unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `SingleSaveTest` 的曲目路径（真实文件副本，挂载前填好）。
    static SINGLE_SAVE_PATH: Mutex<String> = Mutex::new(String::new());

    #[component]
    pub(crate) fn SingleSaveTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let p = SINGLE_SAVE_PATH.lock().unwrap().clone();
        let shown = vec![entry(&p, "t0", "a", 1)];
        let displayed = computed(move || Rc::new(shown.clone()));
        let rows = signal(HashMap::new());
        let selected = signal(BTreeSet::from([p.clone()]));
        view().w(px(480.0)).h(px(800.0)).child(single_panel(
            p,
            displayed,
            rows,
            selected,
            Rc::new(|| {}),
            false,
        ))
    }

    /// 单选「保存」：状态只体现在按钮上——成功后按钮换 ✓（无障碍名「已保存」），
    /// 面板里不出「已保存」文字；再改一处，按钮回到可按的「保存」。
    #[test]
    pub(crate) fn single_save_state_lives_on_the_button() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;

        let corpus = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../.nsh/tmp/zeo-player-test-music/sine.flac"
        );
        let src = std::path::Path::new(corpus);
        if !src.is_file() {
            return eprintln!("跳过：没有 {corpus}");
        }
        let dir = std::env::temp_dir().join(format!("zeo-single-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("s.flac");
        std::fs::copy(src, &p).unwrap();
        *SINGLE_SAVE_PATH.lock().unwrap() = p.to_string_lossy().into_owned();

        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<SingleSaveTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(500.0), px(900.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:标题").unwrap();
        assert_eq!(app.screen().enabled("label:保存"), Ok(false));

        app.clear("label:标题").unwrap();
        app.type_text("label:标题", "新标题").unwrap();
        assert_eq!(app.screen().enabled("label:保存"), Ok(true));
        app.press("label:保存").unwrap();
        app.wait_for("label:已保存").unwrap();
        assert!(!app.shows("text:已保存"));

        app.type_text("label:标题", "2").unwrap();
        app.wait_for_gone("label:已保存", Duration::from_secs(5))
            .unwrap();
        assert_eq!(app.screen().enabled("label:保存"), Ok(true));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[component]
    pub(crate) fn LyricsRemountTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let full = signal(Some((
            HashMap::from([(TagField::Lyrics, "old".to_owned())]),
            Some("FLAC"),
            None,
        )));
        let draft = signal(SingleDraft {
            path: "mock.flac".to_owned(),
            original: HashMap::new(),
            values: HashMap::from([(TagField::Lyrics, "old".to_owned())]),
            cover: None,
            cover_src: None,
            saving: false,
            saved: false,
            error: None,
        });
        let remount = signal(0u32);
        view()
            .child(multi_row(
                "歌词",
                TagField::Lyrics,
                draft,
                full,
                40.0,
                120.0,
                Some(remount),
            ))
            .child(text_button(
                Variant::Outline,
                Size::Sm,
                None,
                "换歌词",
                move || {
                    draft.update(|d| {
                        d.values.insert(TagField::Lyrics, "new".to_owned());
                    });
                    remount.update(|r| *r += 1);
                },
            ))
    }

    /// 导入歌词靠「改草稿 + 递增 remount」让非受控的歌词输入框重新挂载出新文本。
    #[test]
    pub(crate) fn lyrics_input_remounts_with_new_text() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<LyricsRemountTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(500.0), px(400.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:歌词").unwrap();
        assert_eq!(app.screen().input_text("label:歌词").unwrap(), Some("old"));
        app.press("换歌词").unwrap();
        app.wait_until(
            "歌词输入框换成新文本",
            std::time::Duration::from_secs(5),
            |s| s.input_text("label:歌词") == Ok(Some("new")),
        )
        .unwrap();
    }

    #[component]
    pub(crate) fn SinglePanelInstantSeedTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let p = "mock.flac".to_owned();
        let meta = Arc::new(zeo_metadata::MetaInfo {
            title: "Mock Title".to_owned(),
            artist: "Mock Artist".to_owned(),
            lyrics: Some("[00:01.00]测试歌词".to_owned()),
            comment: Some("测试注释".to_owned()),
            ..Default::default()
        });
        let entry = TrackEntry(Arc::new(zeo_types::config::TrackShared {
            provider: zeo_types::config::ProviderId::Local,
            path: p.clone(),
            file_name: "mock.flac".to_owned(),
            album_artist: "Mock Artist".to_owned(),
            genres: vec!["二次元".to_owned(), "JPOP".to_owned()],
            artists: Vec::new(),
            size_bytes: 1024,
            modified: 0,
            stamp: 1,
            meta,
        }));
        let displayed = computed(move || Rc::new(vec![entry.clone()]));
        let rows = signal(HashMap::new());
        let selected = signal(BTreeSet::from([p.clone()]));
        single_panel(p, displayed, rows, selected, Rc::new(|| {}), false)
    }

    /// 页面级标签历史弹窗（入口在工具栏图标钮）。
    #[component]
    pub(crate) fn HistoryDialogTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let open = signal(true);
        // 和页面（lib.rs）一样用 `when(open)` 挂载：「完成」关掉信号才会卸载弹窗。
        view().child(when(
            move || open.get(),
            move || {
                history_dialog_with(
                    vec!["mock.flac".to_owned()],
                    signal(HashMap::new()),
                    open,
                    signal(0u32),
                    Rc::new(Vec::new),
                )
            },
        ))
    }

    /// 没有历史记录时弹窗给提示；「完成」收起弹窗。
    #[test]
    pub(crate) fn history_dialog_shows_empty_state_and_closes() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<HistoryDialogTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(720.0), px(600.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("text:还没有标签历史。保存写回前会自动记下旧值。")
            .unwrap();
        app.press("完成").unwrap();
        app.wait_for_gone(
            "text:还没有标签历史。保存写回前会自动记下旧值。",
            std::time::Duration::from_secs(5),
        )
        .unwrap();
    }

    #[component]
    pub(crate) fn HistoryRichDialogTest() -> impl IntoElement {
        zeo_ui_store::install(nsh_core::element::desktop::main_window());
        let open = signal(true);
        let batches = vec![
            store::TagBatchDetail {
                id: 2,
                created_at: 1_700_000_100,
                summary: "批量修改：艺术家".to_owned(),
                snapshots: vec![
                    store::TagSnapshotSummary {
                        path: "/m/a.flac".to_owned(),
                        fields: vec![("Artist".to_owned(), "旧艺术家甲".to_owned())],
                        cover_touched: false,
                        had_cover: false,
                    },
                    store::TagSnapshotSummary {
                        path: "/m/b.flac".to_owned(),
                        fields: vec![("Artist".to_owned(), "".to_owned())],
                        cover_touched: true,
                        had_cover: true,
                    },
                ],
            },
            store::TagBatchDetail {
                id: 1,
                created_at: 1_700_000_000,
                summary: "编辑元数据：标题".to_owned(),
                snapshots: vec![store::TagSnapshotSummary {
                    path: "/m/other.flac".to_owned(),
                    fields: vec![("Title".to_owned(), "隐藏旧标题".to_owned())],
                    cover_touched: false,
                    had_cover: false,
                }],
            },
        ];
        view().child(when(
            move || open.get(),
            move || {
                let batches = batches.clone();
                history_dialog_with(
                    vec!["/m/a.flac".to_owned()],
                    signal(HashMap::new()),
                    open,
                    signal(0u32),
                    Rc::new(move || batches.clone()),
                )
            },
        ))
    }

    /// 标签历史弹窗：默认按「当前选中」过滤，可切到「全部历史」、按旧值/文件名搜索、
    /// 展开查看字段旧值并多选批次内曲目。
    #[test]
    pub(crate) fn history_dialog_supports_all_search_and_multi_select() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        use std::time::Duration;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<HistoryRichDialogTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(760.0), px(720.0));
        let mut app = Headless::start(config).expect("start");
        // 当前选中只有 a.flac：只看到批次 2，看不到只含 other.flac 的批次 1。
        app.wait_for("text:批量修改：艺术家").unwrap();
        assert!(!app.shows("编辑元数据：标题"));

        // 展开批次 2：看到逐曲文件名与字段旧值，且默认勾选命中的 1 首（a.flac）。
        app.press("label:展开批次 2").unwrap();
        app.wait_for("text:艺术家：旧艺术家甲").unwrap();
        app.wait_for("text:艺术家：（空） · 封面：有旧封面")
            .unwrap();
        app.wait_for("text:已选 1 / 2 首").unwrap();

        // 勾选同批次的第二首 b.flac：还原按钮随之更新为「还原 2 首」。
        app.press("label:选择 b.flac").unwrap();
        app.wait_for("text:已选 2 / 2 首").unwrap();
        app.wait_for("text:还原 2 首").unwrap();

        // 切到「全部历史」：批次 1 出现。
        app.press("label:全部历史").unwrap();
        app.wait_for("text:编辑元数据：标题").unwrap();

        // 搜索旧值关键词：只保留命中的批次 1。
        app.type_text("label:搜索标签历史", "隐藏旧标题").unwrap();
        app.wait_for_gone("text:批量修改：艺术家", Duration::from_secs(3))
            .unwrap();
        app.wait_for("text:编辑元数据：标题").unwrap();
    }

    #[test]
    pub(crate) fn single_panel_prefills_lyrics_instantly_from_seed() {
        use nsh_core::geometry::{px, size};
        use nsh_engine::{EngineConfig, Root};
        use nsh_testing::Headless;
        let theme =
            nsh_base::Theme::from_json(include_str!("../../../../theme.json")).expect("theme.json");
        let mut config =
            EngineConfig::new(Root::of::<SinglePanelInstantSeedTest>().tokens(theme.into_tokens()));
        config.ui_sets = vec![nsh_base::registry(), zeo_player::registry()];
        config.viewport = size(px(400.0), px(800.0));
        let mut app = Headless::start(config).expect("start");
        app.wait_for("label:歌词").unwrap();
        assert_eq!(
            app.screen().input_text("label:歌词").unwrap(),
            Some("[00:01.00]测试歌词")
        );
        assert_eq!(
            app.screen().input_text("label:注释").unwrap(),
            Some("测试注释")
        );
        assert_eq!(
            app.screen().input_text("label:标题").unwrap(),
            Some("Mock Title")
        );
        app.wait_for("text:二次元").unwrap();
        app.wait_for("text:JPOP").unwrap();
        app.wait_for("text:标签").unwrap();
        app.wait_for("text:流派：二次元; JPOP").unwrap();
        // 标签历史入口在页面工具栏：单选面板里没有这颗按钮。
        assert!(!app.shows("标签历史…"));
    }

    /// CUE 单曲与批量封面改动路由到同名外部侧车图片（`cover_file`），不写内嵌封面。
    #[test]
    pub(crate) fn cue_cover_edits_route_to_sidecar() {
        let replace = CoverEdit::Replace {
            data: vec![1, 2, 3],
            mime: "image/png".to_owned(),
        };
        let single = SingleDraft {
            path: "/music/album.cue#1".to_owned(),
            original: HashMap::new(),
            values: HashMap::new(),
            cover: Some(replace.clone()),
            cover_src: Some("/tmp/cover.png".to_owned()),
            saving: false,
            saved: false,
            error: None,
        };
        let edits = build_edits(&single);
        assert!(edits.cover.is_none());
        assert_eq!(edits.cover_file, Some(replace.clone()));

        let paths = vec![
            "/music/album.cue#1".to_owned(),
            "/music/normal.flac".to_owned(),
        ];
        let mode = CoverMode::Replace {
            data: vec![1, 2, 3],
            mime: "image/png".to_owned(),
            src: "/tmp/cover.png".to_owned(),
        };
        let batch = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            false,
            &mode,
            |_, _| String::new(),
        );
        assert_eq!(batch.len(), 2);
        assert!(batch[0].1.cover.is_none());
        assert_eq!(batch[0].1.cover_file, Some(replace.clone()));
        assert_eq!(batch[1].1.cover, Some(replace));
        assert!(batch[1].1.cover_file.is_none());
    }

    /// 标签选择框输入带首尾空白（如 `"asd "`）时，下拉项仍可被 combobox 匹配，
    /// 选中值为 trim 后文本，且已有标签带尾随空格同样保持匹配。
    #[test]
    pub(crate) fn genre_items_keep_trimmed_add_option_when_query_has_spaces() {
        let known = vec!["Pop".to_owned(), "Rock".to_owned()];

        let raw = "asd ";
        let items = build_genre_items(raw, &known);
        let add = items.first().expect("add item present");
        assert_eq!(add.value.as_str(), "asd");
        assert!(add.title.to_lowercase().contains(&raw.to_lowercase()));
        assert!(add.title.starts_with("添加“"));

        let raw_both = "  asd  ";
        let items_both = build_genre_items(raw_both, &known);
        assert_eq!(items_both[0].value.as_str(), "asd");
        assert!(
            items_both[0]
                .title
                .to_lowercase()
                .contains(&raw_both.to_lowercase())
        );

        let raw_known = "Pop ";
        let items_known = build_genre_items(raw_known, &known);
        assert!(items_known.iter().all(|i| !i.title.starts_with("添加“")));
        let pop = items_known
            .iter()
            .find(|i| i.value.as_str() == "Pop")
            .unwrap();
        assert!(pop.title.to_lowercase().contains(&raw_known.to_lowercase()));

        let items_blank = build_genre_items("   ", &known);
        assert!(items_blank.iter().all(|i| !i.title.starts_with("添加“")));
    }
}
