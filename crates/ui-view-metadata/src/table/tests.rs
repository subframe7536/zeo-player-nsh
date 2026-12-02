use super::*;

#[cfg(test)]
mod tests {
    use super::*;

    /// 排序：数值列按数字（增益剥 ` dB`），文本列不分大小写，空值恒
    /// 排最后（与方向无关）。
    #[test]
    pub(crate) fn compare_cells_orders_values() {
        // 数值列：数字序（不是字典序——"9" < "12"）。
        assert_eq!(
            compare_cells("track_number", "9", "12", true),
            Ordering::Less
        );
        assert_eq!(
            compare_cells("track_number", "9", "12", false),
            Ordering::Greater
        );
        // 增益剥 " dB"：-6.5 < -3。
        assert_eq!(
            compare_cells("track_replay_gain", "-6.50 dB", "-3.00 dB", true),
            Ordering::Less
        );
        // 非数字的数值回落文本序。
        assert_eq!(compare_cells("year", "abc", "abd", true), Ordering::Less);
        // 文本列不分大小写。
        assert_eq!(
            compare_cells("title", "Beta", "alpha", true),
            Ordering::Greater
        );
        assert_eq!(
            compare_cells("title", "Beta", "alpha", false),
            Ordering::Less
        );
        // 空值恒排最后（两个方向都是）。
        assert_eq!(compare_cells("title", "", "a", true), Ordering::Greater);
        assert_eq!(compare_cells("title", "", "a", false), Ordering::Greater);
        assert_eq!(compare_cells("title", "a", "", false), Ordering::Less);
        assert_eq!(compare_cells("title", "", "", true), Ordering::Equal);
        // 评分星数：5 > 4 > 空。
        assert_eq!(
            compare_cells("rating", "★★★★★", "★★★★", true),
            Ordering::Greater
        );
    }

    #[test]
    pub(crate) fn column_width_defaults_and_clamping() {
        let def_w = |k: &str| {
            COLUMNS
                .iter()
                .find(|(col, ..)| *col == k)
                .map(|(.., w, _, _)| *w)
                .unwrap_or(120.0)
        };
        assert_eq!(def_w("file_name"), 200.0);
        assert_eq!(def_w("title"), 180.0);
        assert_eq!(def_w("artist"), 150.0);

        // 列宽拖拽计算：最小宽度为 50pt
        let cur_w = def_w("title");
        let min_w = 50.0f32;
        let delta = -200.0f32;
        let final_w = (cur_w + delta).max(min_w);
        assert_eq!(final_w, 50.0);

        let delta_expand = 50.0f32;
        let final_expand = (cur_w + delta_expand).max(min_w);
        assert_eq!(final_expand, 230.0);
    }

    fn mock_entry(path: &str) -> TrackEntry {
        TrackEntry(Arc::new(zeo_types::config::TrackShared {
            provider: zeo_types::config::ProviderId::Local,
            path: path.to_owned(),
            file_name: path.to_owned(),
            album_artist: String::new(),
            genres: Vec::new(),
            artists: Vec::new(),
            size_bytes: 1,
            modified: 0,
            stamp: 1,
            meta: Arc::new(zeo_metadata::MetaInfo::default()),
        }))
    }

    /// 多选后无修饰点击其中一行：只保留该行选中并取消其他行；
    /// 仅单选时再次无修饰点击该行：取消选中；修饰键点击保持逐行切换。
    #[test]
    pub(crate) fn row_press_multi_select_narrows_to_clicked_row() {
        let list = vec![
            mock_entry("a.flac"),
            mock_entry("b.flac"),
            mock_entry("c.flac"),
        ];
        let mut selected = BTreeSet::new();
        let mut anchor = None;

        // 点第 0 行：单选 a
        apply_row_press(&list, 0, false, false, &mut selected, &mut anchor);
        assert_eq!(selected, BTreeSet::from(["a.flac".to_owned()]));
        assert_eq!(anchor.as_deref(), Some("a.flac"));

        // Shift 点第 2 行：多选 a, b, c
        apply_row_press(&list, 2, true, false, &mut selected, &mut anchor);
        assert_eq!(
            selected,
            BTreeSet::from([
                "a.flac".to_owned(),
                "b.flac".to_owned(),
                "c.flac".to_owned()
            ])
        );

        // 多选态无修饰点击其中已选中的第 1 行 b：只选中 b，取消 a 和 c
        apply_row_press(&list, 1, false, false, &mut selected, &mut anchor);
        assert_eq!(selected, BTreeSet::from(["b.flac".to_owned()]));
        assert_eq!(anchor.as_deref(), Some("b.flac"));

        // 仅单选 b 时再次无修饰点击 b：取消选中
        apply_row_press(&list, 1, false, false, &mut selected, &mut anchor);
        assert!(selected.is_empty());
        assert_eq!(anchor, None);

        // 修饰键（Ctrl/Cmd）多选与取消单个
        apply_row_press(&list, 0, false, true, &mut selected, &mut anchor);
        apply_row_press(&list, 2, false, true, &mut selected, &mut anchor);
        assert_eq!(
            selected,
            BTreeSet::from(["a.flac".to_owned(), "c.flac".to_owned()])
        );
        apply_row_press(&list, 0, false, true, &mut selected, &mut anchor);
        assert_eq!(selected, BTreeSet::from(["c.flac".to_owned()]));
    }
}
