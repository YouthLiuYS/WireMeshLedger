Unicode true
!if "${ARCHITECTURE}" == "x64"
  Target amd64-unicode
!endif
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WinVer.nsh"

!define APP_NAME "丝网账本"
!define APP_EXE "WiremeshLedger.exe"
!define APP_REGISTRY "Software\Microsoft\Windows\CurrentVersion\Uninstall\WiremeshLedger"
!define APP_PROFILE "$APPDATA\Wiremesh Ledger"

Name "${APP_NAME}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Wiremesh Ledger"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP_NAME}安装程序 (${ARCHITECTURE})"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"

Var InstallWork
Var Candidate
Var Previous
Var UpdatePID

!define MUI_ICON "${APP_ICON}"
!define MUI_UNICON "${APP_ICON}"
!define MUI_WELCOMEPAGE_TITLE "安装丝网账本"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "打开丝网账本"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Wiremesh Ledger"
  ${GetParameters} $0
  ${GetOptions} $0 "/UPDATEPID=" $UpdatePID
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\WiremeshLedgerSetup") p.r0 ?e'
  Pop $1
  ${If} $0 = 0
  ${OrIf} $1 = 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "安装或卸载已经在进行。请稍后重试。" /SD IDOK
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONEXCLAMATION "丝网账本需要 Windows 10 或更新版本。" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Function WaitForUpdate
  ${If} $UpdatePID != ""
    StrCpy $0 $UpdatePID
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i r0) p.r1'
    ${If} $1 != 0
      System::Call 'kernel32::WaitForSingleObject(p r1, i 45000) i.r2'
      System::Call 'kernel32::CloseHandle(p r1)'
      ${If} $2 != 0
        Abort "等待丝网账本退出超时，请关闭应用后重试。"
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function WriteUpdateResult
  CreateDirectory "${APP_PROFILE}"
  ClearErrors
  FileOpen $1 "${APP_PROFILE}\update-result" w
  ${IfNot} ${Errors}
    FileWrite $1 "$0$\r$\n"
    FileClose $1
  ${EndIf}
FunctionEnd

Section "安装"
  Call WaitForUpdate
check_running:
  FindWindow $0 "Chrome_WidgetWin_1" "${APP_NAME}"
  ${If} $0 != 0
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请先退出丝网账本，再点重试。" /SD IDCANCEL IDRETRY check_running
    Abort "丝网账本仍在运行。"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\*.*"
  ${AndIfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
    Abort "安装位置已有其他文件。请先检查再继续。"
  ${EndIf}

  CreateDirectory "$LOCALAPPDATA\Programs"
  ClearErrors
  GetTempFileName $InstallWork "$LOCALAPPDATA\Programs"
  IfErrors stage_failed
  Delete "$InstallWork"
  StrCpy $Candidate "$InstallWork\app"
  StrCpy $Previous "$InstallWork\previous"
  ClearErrors
  SetOutPath "$Candidate"
  File /r "${APP_DIR}/*"
  WriteUninstaller "$Candidate\Uninstall.exe"
  IfErrors stage_failed

  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} ${FileExists} "$INSTDIR\*.*"
    ClearErrors
    Rename "$INSTDIR" "$Previous"
    IfErrors replace_failed
  ${EndIf}
  ClearErrors
  Rename "$Candidate" "$INSTDIR"
  IfErrors replace_failed

  SetOutPath "$INSTDIR"
  CreateDirectory "$SMPROGRAMS\丝网账本"
  CreateShortCut "$SMPROGRAMS\丝网账本\丝网账本.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortCut "$DESKTOP\丝网账本.lnk" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${APP_REGISTRY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${APP_REGISTRY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APP_REGISTRY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${APP_REGISTRY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APP_REGISTRY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${APP_REGISTRY}" "NoModify" 1
  WriteRegDWORD HKCU "${APP_REGISTRY}" "NoRepair" 1
  RMDir /r "$InstallWork"
  Goto finished

stage_failed:
  Abort "解包失败，请检查可用磁盘空间和安装目录权限。"

replace_failed:
  Abort "应用目录正在使用或无法写入。请退出丝网账本后重试。"

finished:
SectionEnd

Function .onInstSuccess
  ${If} $UpdatePID != ""
    StrCpy $0 "updated"
    Call WriteUpdateResult
    Exec '"$INSTDIR\${APP_EXE}"'
  ${EndIf}
FunctionEnd

Function .onInstFailed
  SetOutPath "$LOCALAPPDATA\Programs"
  ${If} $Previous != ""
  ${AndIf} ${FileExists} "$Previous\${APP_EXE}"
  ${AndIfNot} ${FileExists} "$INSTDIR\*.*"
    Rename "$Previous" "$INSTDIR"
  ${EndIf}
  ${If} $InstallWork != ""
  ${AndIfNot} ${FileExists} "$Previous\${APP_EXE}"
    RMDir /r "$InstallWork"
  ${EndIf}
  ${If} $UpdatePID != ""
    StrCpy $0 "failed"
    Call WriteUpdateResult
    ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
      Exec '"$INSTDIR\${APP_EXE}"'
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  SetShellVarContext current
  ${If} $INSTDIR != "$LOCALAPPDATA\Programs\Wiremesh Ledger"
    Abort "卸载程序需要从原安装目录运行。"
  ${EndIf}
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\WiremeshLedgerSetup") p.r0 ?e'
  Pop $1
  ${If} $0 = 0
  ${OrIf} $1 = 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "安装或卸载已经在进行。请稍后重试。" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  FindWindow $0 "Chrome_WidgetWin_1" "${APP_NAME}"
  ${If} $0 != 0
    Abort "请先退出丝网账本，再卸载软件。"
  ${EndIf}
  ClearErrors
  RMDir /r "$INSTDIR"
  IfErrors 0 +2
    Abort "应用目录正在使用。请关闭丝网账本后重试。"
  Delete "$SMPROGRAMS\丝网账本\丝网账本.lnk"
  RMDir "$SMPROGRAMS\丝网账本"
  Delete "$DESKTOP\丝网账本.lnk"
  DeleteRegKey HKCU "${APP_REGISTRY}"
SectionEnd
