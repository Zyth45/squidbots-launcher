!include "LogicLib.nsh"

; The launcher never goes into a server or game folder: uninstalling or updating it would remove its folder, and the
; launcher refuses a server inside its own folder. With such a folder chosen, Next stays greyed.
!macro customHeader
  !define MUI_DIRECTORYPAGE_TEXT_TOP "Choose a folder of its own for the launcher. Not the folder of your server or of your game: those stay where they are."
!macroend

; The install folder must be a real folder: never empty, never the root of a drive. electron-builder closes the
; running app by stopping EVERY process whose path starts with $INSTDIR; with an empty $INSTDIR (a Setup started with
; an empty /D=) or a drive root, that was every process of the user (server, database...), and its uninstaller
; removes the whole folder. Sets _OUT to 1 when the folder is safe, 0 otherwise.
!macro sqbSafeDir _PATH _OUT
  Push $R7
  Push $R9
  Push $R8
  StrCpy $R9 "${_PATH}"
  StrCpy $R7 "1"
  StrLen $R8 $R9
  ${If} $R8 < 4
    StrCpy $R7 "0"
  ${Else}
    StrCpy $R8 $R9 2 1
    ${If} $R8 == ":\"
      StrCpy $R8 $R9 1 3
      ${If} $R8 == "\"
        StrCpy $R7 "0"
      ${EndIf}
    ${Else}
      StrCpy $R8 $R9 2
      ${If} $R8 != "\\"
        StrCpy $R7 "0"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $R8
  Pop $R9
  Exch $R7
  Pop ${_OUT}
!macroend

; Before anything is done: the folder given (registry, /D=) and the folder of the installed launcher must both be safe.
; Otherwise the Setup stops at once and touches nothing (error level 2).
!macro customInit
  !insertmacro sqbSafeDir "$INSTDIR" $R0
  ReadRegStr $R1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCpy $R2 "1"
  ${If} $R1 != ""
    !insertmacro sqbSafeDir "$R1" $R2
  ${EndIf}
  ${If} $R0 != "1"
  ${OrIf} $R2 != "1"
    MessageBox MB_OK|MB_ICONSTOP "The install folder is not valid: [$INSTDIR] (installed: [$R1]). Nothing was changed. Run the Setup again without /D= or with a full folder path." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

; Replaces the check of electron-builder: only the processes started from "$INSTDIR\" (the launcher itself) are
; stopped, the folder reaches PowerShell through an environment variable (never inside the command), and nothing is
; stopped if the folder is not safe.
!macro customCheckAppRunning
  !insertmacro sqbSafeDir "$INSTDIR" $R0
  ${If} $R0 != "1"
    MessageBox MB_OK|MB_ICONSTOP "The install folder is not valid: [$INSTDIR]. Nothing was changed." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  System::Call 'Kernel32::SetEnvironmentVariable(t "SQB_INSTDIR", t "$INSTDIR\")i'
  ${If} ${isUpdated}
    Sleep 300
  ${EndIf}
  StrCpy $R1 0
  ${Do}
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "$$d=$$env:SQB_INSTDIR; if (-not $$d -or $$d.Length -lt 5) { exit 2 }; if (@(Get-CimInstance -ClassName Win32_Process | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0) { exit 0 } else { exit 1 }"`
    Pop $R0
    ${If} $R0 == "2"
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R0 != "0"
      ${Break}
    ${EndIf}
    ${If} $R1 == 0
    ${AndIfNot} ${isUpdated}
      ${If} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDCANCEL`
        Quit
      ${EndIf}
    ${EndIf}
    ${If} $R1 > 4
      ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
        Quit
      ${EndIf}
      StrCpy $R1 0
    ${EndIf}
    DetailPrint "$(appClosing)"
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "$$d=$$env:SQB_INSTDIR; if (-not $$d -or $$d.Length -lt 5) { exit 2 }; Get-CimInstance -ClassName Win32_Process | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) } | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
    Pop $R0
    Sleep 1000
    IntOp $R1 $R1 + 1
  ${Loop}
!macroend

!ifndef BUILD_UNINSTALLER
Function .onVerifyInstDir
  Push $R0
  !insertmacro sqbSafeDir "$INSTDIR" $R0
  ${If} $R0 != "1"
    Pop $R0
    Abort
  ${EndIf}
  Pop $R0
  IfFileExists "$INSTDIR\Start_All_Server.bat" bad
  IfFileExists "$INSTDIR\mysql\bin\mysqld.exe" bad
  IfFileExists "$INSTDIR\Ascension.exe" bad
  IfFileExists "$INSTDIR\Data\*.MPQ" bad
  IfFileExists "$INSTDIR\..\Start_All_Server.bat" bad
  IfFileExists "$INSTDIR\..\Ascension.exe" bad
  Return
  bad:
    Abort
FunctionEnd
!endif

; The launcher keeps its settings under %APPDATA%\CoA Launcher Lite (its app name), which the uninstaller of
; electron-builder does not know: removed too on a real uninstall, never on an update (--updated).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    RMDir /r "$APPDATA\CoA Launcher Lite"
  ${endIf}
!macroend
