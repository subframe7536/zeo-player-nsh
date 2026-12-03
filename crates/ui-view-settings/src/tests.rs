use zeo_ui_views_base::{last_segment, url_to_path};

#[test]
pub(crate) fn file_urls_decode() {
    assert_eq!(
        url_to_path("file:///Users/me/My%20Music/"),
        "/Users/me/My Music/"
    );
    assert_eq!(url_to_path("file:///tmp/%E9%9F%B3%E4%B9%90"), "/tmp/音乐");
    assert_eq!(
        url_to_path("file:///C:/Users/me/My%20Music"),
        "C:\\Users\\me\\My Music"
    );
    assert_eq!(last_segment("C:\\Users\\me\\Music\\"), "Music");
    assert_eq!(last_segment("/Users/me/Music"), "Music");
}

#[test]
pub(crate) fn settings_catalog_finds_waveform_toggle() {
    use crate::{Pane, SECTIONS, pane_hits, section_hits};

    assert!(pane_hits("波形", Pane::Appearance));
    assert!(SECTIONS.iter().any(|s| s.pane == Pane::Appearance
        && s.title == "波形进度条"
        && section_hits("waveform", s)));
}

#[test]
pub(crate) fn mirror_preview_strips_trailing_slash() {
    use crate::about::mirror_preview;

    assert_eq!(mirror_preview("  "), None);
    assert_eq!(mirror_preview("mirror.example.com"), None);
    assert_eq!(
        mirror_preview("https://gh-proxy.com/https://github.com/").as_deref(),
        Some(
            "https://gh-proxy.com/https://github.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        )
    );
    assert_eq!(
        mirror_preview("https://mirror.example.com///").as_deref(),
        Some(
            "https://mirror.example.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        )
    );
}

#[test]
pub(crate) fn settings_catalog_finds_update_mirror_and_proxy() {
    use crate::{Pane, SECTIONS, pane_hits, section_hits};

    assert!(pane_hits("镜像", Pane::About));
    assert!(pane_hits("更新地址", Pane::About));
    assert!(
        SECTIONS
            .iter()
            .any(|s| s.pane == Pane::About && section_hits("mirror", s))
    );

    assert!(pane_hits("代理", Pane::About));
    assert!(pane_hits("socks5", Pane::About));
    assert!(
        SECTIONS
            .iter()
            .any(|s| s.pane == Pane::About && s.title == "代理服务器" && section_hits("proxy", s))
    );
}
