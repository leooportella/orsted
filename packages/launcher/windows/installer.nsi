Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
RequestExecutionLevel user
!ifdef OFFLINE
SetCompress off
!else
SetCompressor /SOLID lzma
!endif
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!include FileFunc.nsh

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\OrstedLauncher"
Name "Orsted Launcher"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Orsted Launcher"
BrandingText "Orsted Launcher ${VERSION}"
VIProductVersion "${NUMBER}"
VIAddVersionKey "ProductName" "Orsted Launcher"
VIAddVersionKey "CompanyName" "Orsted"
VIAddVersionKey "FileDescription" "Orsted Launcher Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Created by Leonardo Portella"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_TITLE "Orsted Launcher is installed"
!define MUI_FINISHPAGE_TEXT "Open it to install the tools you want in Premiere Pro."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Orsted Launcher.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Orsted Launcher"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "This removes Orsted Launcher only. Tools already installed in Premiere Pro keep working. To remove them too, cancel now and uninstall each one in Orsted Launcher first."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro CLOSED un
Function ${un}Closed
  again:
  FindWindow $0 "" "Orsted Launcher"
  IntCmp $0 0 done
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close Orsted Launcher to continue." /SD IDCANCEL IDRETRY again
  SetErrorLevel 3
  Abort
  done:
FunctionEnd
!macroend
!insertmacro CLOSED ""
!insertmacro CLOSED "un."

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Orsted needs a 64-bit version of Windows." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${AtLeastBuild} 17763
    MessageBox MB_OK|MB_ICONSTOP "Orsted needs Windows 10 version 1809 or later." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  Call Closed
FunctionEnd

Function un.onInit
  Call un.Closed
FunctionEnd

Section "Orsted Launcher"
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\Packages"
  File "${APP}/Orsted Launcher.exe"
  File "${APP}/Orsted Launcher.exe.config"
  File "${APP}/orsted-core.exe"
  File "${APP}/THIRD_PARTY_NOTICES.md"
  File "${APP}/LICENSE"
  SetOutPath "$INSTDIR\Packages"
  File "${PACKAGES}/*.*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Orsted Launcher.lnk" "$INSTDIR\Orsted Launcher.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Orsted Launcher"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Leonardo Portella"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Orsted Launcher.exe"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\Orsted Launcher.exe"
  Delete "$INSTDIR\Orsted Launcher.exe.config"
  Delete "$INSTDIR\orsted-core.exe"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.md"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\Packages"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Orsted Launcher.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
