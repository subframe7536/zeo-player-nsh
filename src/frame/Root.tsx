// 主窗口的内容（原 zeo-ui-frame 的 `app_content`）：侧栏 + 内容区 +
// 浮动播放条，标题栏透明地浮在上面，全屏播放盖住整个窗口；弹窗按叠放顺序在最上。
// 窗口隐藏到托盘时整个界面拆掉（视图、图片、列表都释放），只留播放与状态轮询；
// 再次显示时重建，导航位置在状态里，不丢。
import { signal, untracked, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { Boot, ShellHook } from "zeo-native";
import { bg, fontClass, topInset } from "../ui/theme";
import {
  bindWindowKeys,
  closePrompt,
  deleteAsk,
  editInfoPath,
  editor,
  fontFamily,
  fullCovered,
  hidden,
  autoCheckUpdates,
  installWindow,
  nav,
  newTagPaths,
  searchOpen,
  settingsOpen,
  updatePrompt,
  welcome,
  setFullScreen,
} from "../store";
import { bench } from "../dev/bench";
import { AlbumsPage, ArtistsPage, GenresPage, LibraryPage } from "../views/browse/Browse";
import { HomePage } from "../views/home/Home";
import { DeleteFilesDialog, NewTagDialog } from "../views/base/FileDialogs";
import { EditInfoDialog } from "../views/metadata/EditInfoDialog";
import { CommandPalette } from "../views/palette/CommandPalette";
import { UpdateDialog } from "../views/settings/About";
import { SettingsDialog } from "../views/settings/Settings";
import { WelcomePage } from "../views/welcome/Welcome";
import { MetadataPage } from "../views/metadata/MetadataPage";
import { DragGhost, DropOverlay, FolderOpDialog, FoldersPage } from "../views/folders/Folders";
import { EditorDialog } from "../views/playlists/Editor";
import { PlaylistPage } from "../views/playlists/Playlists";
import { FullPlayerHost } from "../views/now-playing/FullPlayer";
import { ClosePrompt } from "./ClosePrompt";
import { PlayerBar } from "./PlayerBar";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

export function Root() {
  // 启动：监视器、播放器配置、恢复上次的曲目（暂停态）、外壳、启动扫描。
  const win = currentWindow();
  const startup = Boot.startup();
  void startup.then((path) => {
    installWindow(win, path != null);
    autoCheckUpdates();
  });
  bindWindowKeys();
  bench(startup);
  const queueOpen = signal(false);
  return (
    <View
      // 文字色与字体由里面的文字继承：整个界面跟着设置里的字体走。
      class={`text-foreground transition-colors duration-300 ${fontClass(fontFamily())}`}
      style={{ flex: 1, backgroundColor: bg() }}
    >
      <ShellHook />
      <If when={!hidden()}>
        <View style={{ flex: 1 }}>
          {/* 全屏播放完全盖住窗口（淡入结束）时不再绘制底下的主界面：Windows 按脏区
              重画、没有遮挡剔除，歌词滚动的每一帧都会把被盖住的界面再画一遍。 */}
          <View style={{ flex: 1, flexDirection: "row", visibility: fullCovered() ? "hidden" : "visible" }}>
            <Sidebar />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ height: topInset(), flexShrink: 0 }} />
              <View style={{ flex: 1 }}>
                <Pages />
              </View>
              <PlayerBar onExpand={() => setFullScreen(true)} queueOpen={queueOpen} />
            </View>
          </View>
          <TitleBar />
          <FullPlayerHost />
        </View>
      </If>
      <If when={!hidden()}>
        <DragGhost />
        <DropOverlay />
        <FolderOpDialog />
        <Each of={editInfoPath() != null ? [editInfoPath()!] : []}>{(p) => <EditInfoDialog path={p()} />}</Each>
        <If when={welcome()}>
          <WelcomePage />
        </If>
        <If when={settingsOpen()}>
          <SettingsDialog />
        </If>
        <If when={searchOpen()}>
          <CommandPalette />
        </If>
        <If when={updatePrompt()}>
          <UpdateDialog />
        </If>
        <If when={newTagPaths()}>{(p) => <NewTagDialog paths={p()} />}</If>
        <If when={deleteAsk()}>{(a) => <DeleteFilesDialog paths={a().paths} permanent={a().permanent} />}</If>
      </If>
      <If when={editor() != null && !hidden()}>
        <EditorDialog />
      </If>
      <If when={closePrompt() && !hidden()}>
        <ClosePrompt />
      </If>
    </View>
  );
}

/** 主内容区：按导航换页（换页整页重建）。 */
function Pages() {
  const key = () => `${nav().page}:${nav().playlistId ?? ""}`;
  return (
    <Each of={[key()]}>
      {() => {
        const { page, playlistId } = untracked(nav);
        switch (page) {
          case "home":
            return <HomePage />;
          case "library":
            return <LibraryPage />;
          case "artists":
            return <ArtistsPage />;
          case "albums":
            return <AlbumsPage />;
          case "genres":
            return <GenresPage />;
          case "metadata":
            return <MetadataPage />;
          case "folders":
            return <FoldersPage />;
          default:
            return <PlaylistPage id={playlistId ?? 0} />;
        }
      }}
    </Each>
  );
}
