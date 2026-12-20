#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif

#ifndef MySourceDir
  #define MySourceDir "..\build\megabrowser"
#endif

#ifndef MyOutputDir
  #define MyOutputDir "..\build\release"
#endif

#ifndef MyOutputBaseFilename
  #define MyOutputBaseFilename "MegaBrowser-" + MyAppVersion + "-win-x64-setup"
#endif

#define MyAppName "MegaBrowser"
#define MyAppPublisher "Vibe Game Engine"
#define MyAppURL "https://github.com/vibegameengine/megabrowser"
#define MyAppExeName "MegaBrowser.exe"
#define MyAppAumid "VibeGameEngine.MegaBrowser"
#define MyProgId "MegaBrowserHTML"

[Setup]
AppId={{7B2E6E2E-6E3B-4A18-9A4E-8F1C3A7D2C91}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableWelcomePage=yes
DisableDirPage=yes
DisableReadyPage=yes
ShowComponentSizes=no
ShowLanguageDialog=auto
LanguageDetectionMethod=uilanguage
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
ChangesAssociations=yes
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=no
OutputDir={#MyOutputDir}
OutputBaseFilename={#MyOutputBaseFilename}
SetupIconFile=..\host\megabrowser.ico
WizardImageFile=wizard-large.bmp
WizardSmallImageFile=wizard-small.bmp
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes
LZMADictionarySize=65536
WizardStyle=modern
#ifndef MyAppFileVersion
  #define MyAppFileVersion MyAppVersion + ".0"
#endif
VersionInfoVersion={#MyAppFileVersion}
VersionInfoCompany={#MyAppPublisher}
VersionInfoProductName={#MyAppName}
VersionInfoDescription={#MyAppName} Setup
#ifdef MySignTool
SignTool=megabrowser
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; AppUserModelID: "{#MyAppAumid}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; AppUserModelID: "{#MyAppAumid}"
[Files]
Source: "{#MySourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.log,*.pdb"
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\release\README.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\release\THIRD_PARTY_NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
; App Paths (per-user HKCU, zero UAC)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\{#MyAppExeName}"; ValueType: string; ValueName: ""; ValueData: "{app}\{#MyAppExeName}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\{#MyAppExeName}"; ValueType: string; ValueName: "Path"; ValueData: "{app}"

; ProgID for HTML documents and HTTP(S) URLs
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}"; ValueType: string; ValueName: ""; ValueData: "MegaBrowser HTML Document"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}"; ValueType: string; ValueName: "AppUserModelId"; ValueData: "{#MyAppAumid}"
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}\Application"; ValueType: string; ValueName: "ApplicationName"; ValueData: "{#MyAppName}"
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}\Application"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: "{app}\{#MyAppExeName},0"
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}\Application"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Fast, lightweight web browser powered by Magma"
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\{#MyAppExeName},0"
Root: HKCU; Subkey: "Software\Classes\{#MyProgId}\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"" -- ""%1"""

; StartMenuInternet & Capabilities (Windows 10/11 Default Apps)
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}"; ValueType: string; ValueName: ""; ValueData: "{#MyAppName}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\{#MyAppExeName},0"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExeName}"""
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "{#MyAppName}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Fast, lightweight web browser powered by Magma"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: "{app}\{#MyAppExeName},0"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\Startmenu"; ValueType: string; ValueName: "StartMenuInternet"; ValueData: "{#MyAppName}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\URLAssociations"; ValueType: string; ValueName: "http"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\URLAssociations"; ValueType: string; ValueName: "https"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".htm"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".html"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".shtml"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".xhtml"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".xht"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".svg"; ValueData: "{#MyProgId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".webp"; ValueData: "{#MyProgId}"

; Register browser in Windows Default Apps list
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "{#MyAppName}"; ValueData: "Software\Clients\StartMenuInternet\{#MyAppName}\Capabilities"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
const
  WM_CLOSE = $0010;

procedure CloseRunningMegaBrowser();
var
  Wnd: HWND;
  Attempts: Integer;
begin
  Attempts := 0;
  while Attempts < 20 do
  begin
    Wnd := FindWindowByClassName('megabrowser_host');
    if Wnd = 0 then
      Break;
    PostMessage(Wnd, WM_CLOSE, 0, 0);
    Sleep(200);
    Attempts := Attempts + 1;
  end;
end;

function HasUninstallSwitch(const SwitchName: string): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if CompareText(ParamStr(I), SwitchName) = 0 then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

procedure InitializeWizard();
begin
  WizardForm.FilenameLabel.Visible := False;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = wpSelectTasks) or (PageID = wpSelectDir);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  DataDir: string;
  Lang: string;
begin
  if CurStep = ssPostInstall then
  begin
    DataDir := ExpandConstant('{localappdata}\Megabrowser');
    ForceDirectories(DataDir);
    if CompareText(ActiveLanguage(), 'russian') = 0 then
      Lang := 'ru'
    else
      Lang := 'en';
    SaveStringToFile(DataDir + '\installer-lang.txt', Lang, False);
  end;
end;

function InitializeUninstall(): Boolean;
begin
  CloseRunningMegaBrowser();
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: string;
  ShouldDelete: Boolean;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{localappdata}\Megabrowser');
    if DirExists(DataDir) then
    begin
      ShouldDelete := HasUninstallSwitch('/DELETEPROFILES');
      if (not ShouldDelete) and (not UninstallSilent) then
      begin
        ShouldDelete := MsgBox(
          'Also delete your MegaBrowser profiles, tabs, and settings?' + #13#10 + #13#10 +
          'Location: ' + DataDir + #13#10 + #13#10 +
          'Choose No to keep your data for future installations.',
          mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
      end;
      if ShouldDelete then
        DelTree(DataDir, True, True, True);
    end;
  end;
end;
