// Line icons (Lucide, lucide-static 1.66.0, ISC license, <https://lucide.dev>): one static 24x24 SVG
// per icon in ./svg, drawn in opaque black. `<Icon>` recolors them with `tintColor`, which follows
// the SVG's opaque shapes, so the files carry no theme colors.
import play from "./svg/play.svg";
import volume from "./svg/volume.svg";
import mute from "./svg/mute.svg";
import home from "./svg/home.svg";
import folder from "./svg/folder.svg";
import folderOpen from "./svg/folderOpen.svg";
import mic from "./svg/mic.svg";
import disc from "./svg/disc.svg";
import tag from "./svg/tag.svg";
import settings from "./svg/settings.svg";
import chevronDown from "./svg/chevronDown.svg";
import chevronUp from "./svg/chevronUp.svg";
import chevronRight from "./svg/chevronRight.svg";
import chevronLeft from "./svg/chevronLeft.svg";
import close from "./svg/close.svg";
import expand from "./svg/expand.svg";
import note from "./svg/note.svg";
import plus from "./svg/plus.svg";
import minus from "./svg/minus.svg";
import person from "./svg/person.svg";
import refresh from "./svg/refresh.svg";
import wave from "./svg/wave.svg";
import prevLine from "./svg/prevLine.svg";
import nextLine from "./svg/nextLine.svg";
import more from "./svg/more.svg";
import reveal from "./svg/reveal.svg";
import copy from "./svg/copy.svg";
import queue from "./svg/queue.svg";
import search from "./svg/search.svg";
import repeat from "./svg/repeat.svg";
import repeatOne from "./svg/repeatOne.svg";
import shuffle from "./svg/shuffle.svg";
import playlist from "./svg/playlist.svg";
import smart from "./svg/smart.svg";
import trash from "./svg/trash.svg";
import edit from "./svg/edit.svg";
import heart from "./svg/heart.svg";
import heartFilled from "./svg/heartFilled.svg";
import sun from "./svg/sun.svg";
import moon from "./svg/moon.svg";
import monitor from "./svg/monitor.svg";
import check from "./svg/check.svg";
import info from "./svg/info.svg";
import keyboard from "./svg/keyboard.svg";
import pause from "./svg/pause.svg";
import locate from "./svg/locate.svg";
import history from "./svg/history.svg";
import columns from "./svg/columns.svg";
import spellCheck from "./svg/spellCheck.svg";
import fileRename from "./svg/fileRename.svg";
import rotateCcw from "./svg/rotateCcw.svg";
import convert from "./svg/convert.svg";

export const GLYPHS = {
  play,
  volume,
  mute,
  home,
  folder,
  folderOpen,
  mic,
  disc,
  tag,
  settings,
  chevronDown,
  chevronUp,
  chevronRight,
  chevronLeft,
  close,
  expand,
  note,
  plus,
  minus,
  person,
  refresh,
  wave,
  prevLine,
  nextLine,
  more,
  reveal,
  copy,
  queue,
  search,
  repeat,
  repeatOne,
  shuffle,
  playlist,
  smart,
  trash,
  edit,
  heart,
  heartFilled,
  sun,
  moon,
  monitor,
  check,
  info,
  keyboard,
  pause,
  locate,
  history,
  columns,
  spellCheck,
  fileRename,
  rotateCcw,
  convert,
} as const;

/** Icon name. */
export type IconName = keyof typeof GLYPHS;
