; Installiert nur für den angemeldeten Benutzer, ohne Admin-Rechte. Aufruf: makensis installer.nsi
Unicode true
SetCompressor /SOLID lzma
!include LogicLib.nsh
!define APP "Musikwunsch DJ"
!define VERSION "1.3.0"
!define UN "Software\Microsoft\Windows\CurrentVersion\Uninstall\MusikwunschDJ"
Name "${APP}"
OutFile "dist\Musikwunsch-DJ-Setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${APP}"
Icon "icon.ico"
UninstallIcon "icon.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "GeTim13"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\German.nlf"
AutoCloseWindow true
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section
  ; Läuft das Programm noch, vorher schließen, sonst lassen sich die Dateien nicht ersetzen.
  nsExec::Exec 'taskkill /IM "${APP}.exe" /F'
  Pop $0
  ${If} $0 == 0
    Sleep 1500
  ${EndIf}
  SetOutPath "$INSTDIR"
  File /r "dist\win-unpacked\*"
  WriteUninstaller "$INSTDIR\Deinstallieren.exe"
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${APP}.exe"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${APP}.exe"
  WriteRegStr HKCU "${UN}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UN}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UN}" "Publisher" "GeTim13"
  WriteRegStr HKCU "${UN}" "DisplayIcon" "$INSTDIR\${APP}.exe"
  WriteRegStr HKCU "${UN}" "UninstallString" '"$INSTDIR\Deinstallieren.exe"'
  WriteRegDWORD HKCU "${UN}" "NoModify" 1
  WriteRegDWORD HKCU "${UN}" "NoRepair" 1
  Exec '"$INSTDIR\${APP}.exe"'
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM "${APP}.exe" /F'
  Pop $0
  Sleep 1000
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  RMDir /r "$LOCALAPPDATA\Programs\${APP}"
  DeleteRegKey HKCU "${UN}"
SectionEnd
