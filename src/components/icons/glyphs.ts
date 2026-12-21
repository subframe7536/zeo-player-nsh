import check from '../../assets/icons/check.svg'
import chevronDown from '../../assets/icons/chevronDown.svg'
import chevronLeft from '../../assets/icons/chevronLeft.svg'
import chevronRight from '../../assets/icons/chevronRight.svg'
import chevronUp from '../../assets/icons/chevronUp.svg'
import close from '../../assets/icons/close.svg'
import columns from '../../assets/icons/columns.svg'
import convert from '../../assets/icons/convert.svg'
import copy from '../../assets/icons/copy.svg'
import disc from '../../assets/icons/disc.svg'
import edit from '../../assets/icons/edit.svg'
import expand from '../../assets/icons/expand.svg'
import foldHorizontal from '../../assets/icons/foldHorizontal.svg'
import unfoldHorizontal from '../../assets/icons/unfoldHorizontal.svg'
import fileRename from '../../assets/icons/fileRename.svg'
import folder from '../../assets/icons/folder.svg'
import folderOpen from '../../assets/icons/folderOpen.svg'
import heart from '../../assets/icons/heart.svg'
import heartFilled from '../../assets/icons/heartFilled.svg'
import history from '../../assets/icons/history.svg'
import home from '../../assets/icons/home.svg'
import info from '../../assets/icons/info.svg'
import keyboard from '../../assets/icons/keyboard.svg'
import locate from '../../assets/icons/locate.svg'
import mic from '../../assets/icons/mic.svg'
import minus from '../../assets/icons/minus.svg'
import monitor from '../../assets/icons/monitor.svg'
import moon from '../../assets/icons/moon.svg'
import more from '../../assets/icons/more.svg'
import mute from '../../assets/icons/mute.svg'
import nextLine from '../../assets/icons/nextLine.svg'
import note from '../../assets/icons/note.svg'
import pause from '../../assets/icons/pause.svg'
import person from '../../assets/icons/person.svg'
import play from '../../assets/icons/play.svg'
import playlist from '../../assets/icons/playlist.svg'
import plus from '../../assets/icons/plus.svg'
import prevLine from '../../assets/icons/prevLine.svg'
import queue from '../../assets/icons/queue.svg'
import refresh from '../../assets/icons/refresh.svg'
import repeat from '../../assets/icons/repeat.svg'
import repeatOne from '../../assets/icons/repeatOne.svg'
import reveal from '../../assets/icons/reveal.svg'
import rotateCcw from '../../assets/icons/rotateCcw.svg'
import search from '../../assets/icons/search.svg'
import settings from '../../assets/icons/settings.svg'
import shuffle from '../../assets/icons/shuffle.svg'
import smart from '../../assets/icons/smart.svg'
import spellCheck from '../../assets/icons/spellCheck.svg'
import sun from '../../assets/icons/sun.svg'
import tag from '../../assets/icons/tag.svg'
import trash from '../../assets/icons/trash.svg'
import volume from '../../assets/icons/volume.svg'
import wave from '../../assets/icons/wave.svg'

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
  foldHorizontal,
  unfoldHorizontal,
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
} as const

/** Icon name. */
export type IconName = keyof typeof GLYPHS
