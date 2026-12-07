; Windows installer for Zeo Player (compiled by `release.yml` on the runner via iscc:
;   iscc /DAppVersion=<version> /DSourceDir=<packaged dir> scripts/setup.iss
; Output: `SetupOutput\ZeoPlayer-Setup.exe` — per-user install into LocalAppData,
; no admin privileges required so self-update (`zeo-updater` in-place replace) can write.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir ".nsh\out\ZeoPlayer"
#endif

[Setup]
AppName=Zeo Player
AppVersion={#AppVersion}
AppPublisher=subframe7536
AppPublisherURL=https://github.com/subframe7536/zeo-player-nsh
AppSupportURL=https://github.com/subframe7536/zeo-player-nsh/issues
DefaultDirName={autopf}\ZeoPlayer
DefaultGroupName=Zeo Player
; Per-user install: self-update install check (`can_install`) requires user-writable dir.
PrivilegesRequired=lowest
OutputDir=.nsh\out
OutputBaseFilename=ZeoPlayer-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\ZeoPlayer.exe
; Installer exe icon (shared by Setup/Uninstall): relative paths resolve from
; this script's directory, using `SourcePath` to point to `resources/` at repo
; root; `.ico` is converted from `icon-windows.png` (Pillow: `Image.save(..., sizes=[16..256])`).
SetupIconFile={#SourcePath}\..\resources\icon-windows.ico

[Files]
; Full `nsh package` directory (exe + `nsh/` resources incl. updater config), preserving structure.
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{group}\Zeo Player"; Filename: "{app}\ZeoPlayer.exe"
Name: "{group}\Uninstall Zeo Player"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Zeo Player"; Filename: "{app}\ZeoPlayer.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional tasks:"

[Run]
Filename: "{app}\ZeoPlayer.exe"; Description: "Launch Zeo Player"; Flags: nowait postinstall skipifsilent
