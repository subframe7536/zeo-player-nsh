use super::*;

#[derive(Clone)]
pub(crate) struct FolderUi {
    pub(crate) here: Memo<Place>,
    pub(crate) all_rows: Memo<Rc<Vec<TreeRow>>>,
    pub(crate) files: Memo<Rc<Vec<usize>>>,
    pub(crate) select: Rc<dyn Fn(&str)>,
    pub(crate) toggle: Rc<dyn Fn(&str, bool)>,
    pub(crate) ops: Rc<Ops>,
    pub(crate) ctx: Rc<DragCtx>,
    pub(crate) list_ref: ElementRef,
    pub(crate) scroll: Signal<f32>,
    /// 有外部文件拖在任一文件夹拖放目标（本页 / 侧栏树）上：全窗遮罩
    /// 据此显示。拖出窗口、取消或落下都会清掉。
    pub(crate) dragging: Signal<bool>,
    /// 系统文件夹选择器已开着：「+」钮去抖，别连开出两个。
    pub(crate) picking: Signal<bool>,
    /// 曲目列表的列头排序（`None` = 文件夹的默认顺序；切换文件夹保留）。
    pub(crate) sort: Signal<Option<TrackSort>>,
}

pub(crate) fn create_folder_ui() -> FolderUi {
    let s = store();
    let select: Rc<dyn Fn(&str)> = Rc::new(move |path: &str| {
        s.folder_sel.set(Some(path.to_owned()));
        s.folder_expanded.update(|e| {
            e.insert(path.to_owned());
            expand_ancestors(e, path, SEP);
        });
        zeo_ui_store::navigate(zeo_ui_store::Nav::Folders);
    });
    let toggle: Rc<dyn Fn(&str, bool)> = Rc::new(move |path: &str, open: bool| {
        s.folder_expanded.update(|e| {
            if open {
                e.remove(path);
            } else {
                e.insert(path.to_owned());
            }
        });
    });
    let ops = Rc::new(Ops {
        op: s.folder_op,
        extra: s.folder_extra,
        cwd: s.folder_sel,
        expanded: s.folder_expanded,
        message: s.folder_message,
    });
    let roots_memo = computed(move || s.library.with(|l| l.config.roots.clone()));
    let tree = computed(move || {
        let roots = roots_memo.get();
        let tracks = s.tracks.get();
        let mut extra: BTreeSet<String> = s.dirs.get().iter().cloned().collect();
        for d in s.folder_extra.get() {
            if Path::new(&d).is_dir() {
                extra.insert(d);
            }
        }
        let extra_vec: Vec<String> = extra.into_iter().collect();
        let t = build_tree(&roots, &tracks, &extra_vec);
        Same(Arc::new(t))
    });
    let here = computed(move || {
        let tree = tree.get();
        place(&tree, s.folder_sel.get().as_deref())
    });
    let all_rows = computed(move || {
        let t = tree.get();
        let r = s.folder_expanded.with(|exp| flatten_with(&t, exp));
        Rc::new(r)
    });
    let files = computed(move || here.with(|p| p.all.clone()));

    let active = signal(None::<DragState>);
    let over = signal(None::<String>);
    let anchor = signal((-10000.0, -10000.0));
    let scroll = signal(0.0_f32);
    let dragging = signal(false);
    let picking = signal(false);
    let sort = signal(None::<TrackSort>);
    let gx = animated_value(0.0);
    let gy = animated_value(0.0);
    let list_ref = element_ref();
    let ctx = Rc::new(DragCtx {
        active,
        over,
        anchor,
        extra: s.folder_extra,
        rows: all_rows,
        scroll,
        geo: Rc::new(Cell::new(None)),
        down: Rc::new(Cell::new(None)),
        gx,
        gy,
        list: list_ref,
        select: select.clone(),
        message: s.folder_message,
    });

    FolderUi {
        here,
        all_rows,
        files,
        select,
        toggle,
        ops,
        ctx,
        list_ref,
        scroll,
        dragging,
        picking,
        sort,
    }
}

thread_local! {
    static FOLDER_UI: RefCell<Option<FolderUi>> = const { RefCell::new(None) };
}

/// 侧栏树、文件夹页、拖拽浮层与增删改弹窗共用的一份状态。首次调用可能在
/// 任何视图里（换页的 `dynamic`、隐藏到托盘会拆掉的界面壳），所以建在根
/// owner 下（`in_root`），缓存才不会随调用处 dispose 变成死信号。
pub(crate) fn folder_ui() -> FolderUi {
    FOLDER_UI.with(|cell| {
        let mut b = cell.borrow_mut();
        if let Some(ui) = b.as_ref() {
            return ui.clone();
        }
        let ui = zeo_ui_store::in_root(create_folder_ui);
        *b = Some(ui.clone());
        ui
    })
}
