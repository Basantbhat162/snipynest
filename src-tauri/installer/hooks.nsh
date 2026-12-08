; Remove only legacy shortcuts that point to the application being upgraded.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro IsShortcutTarget "$SMPROGRAMS\OmniCopy.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 == 1
    Delete "$SMPROGRAMS\OmniCopy.lnk"
  ${EndIf}
  !insertmacro IsShortcutTarget "$DESKTOP\OmniCopy.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 == 1
    Delete "$DESKTOP\OmniCopy.lnk"
  ${EndIf}
!macroend

; Remove our optional per-user control registration only on a real uninstall.
!macro RemoveCompanionHost VENDOR
  ReadRegStr $0 HKCU "Software\${VENDOR}\NativeMessagingHosts\com.snipynest.companion" ""
  ${If} $0 == "$APPDATA\omnicopy\OmniCopy\data\browser-control\host.json"
    DeleteRegKey HKCU "Software\${VENDOR}\NativeMessagingHosts\com.snipynest.companion"
  ${EndIf}
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    SetShellVarContext current
    !insertmacro RemoveCompanionHost "Google\Chrome"
    !insertmacro RemoveCompanionHost "Microsoft\Edge"
    !insertmacro RemoveCompanionHost "BraveSoftware\Brave-Browser"
    Delete "$APPDATA\omnicopy\OmniCopy\data\browser-control\endpoint.json"
    Delete "$APPDATA\omnicopy\OmniCopy\data\browser-control\host.json"
    ; Helpers contain no user data. Delete only these known generated filenames.
    FindFirst $0 $1 "$APPDATA\omnicopy\OmniCopy\data\browser-control\*"
    ${DoWhile} $1 != ""
      ${If} $1 != "."
      ${AndIf} $1 != ".."
        Delete /REBOOTOK "$APPDATA\omnicopy\OmniCopy\data\browser-control\$1\SnipyNestBrowserHost.exe"
        RMDir "$APPDATA\omnicopy\OmniCopy\data\browser-control\$1"
      ${EndIf}
      FindNext $0 $1
    ${Loop}
    FindClose $0
    RMDir "$APPDATA\omnicopy\OmniCopy\data\browser-control"
    ; Give Win+V back to Windows when SnipyNest switched it off ("Use SnipyNest for Win+V").
    ; Only the V that SnipyNest added; other letters stay. Explorer sees it at next sign-in.
    ReadRegStr $0 HKCU "Software\SnipyNest" "TurnedOffWindowsWinV"
    ${If} $0 == "1"
      ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "DisabledHotkeys"
      StrCpy $2 ""
      StrCpy $3 0
      ${Do}
        StrCpy $4 $1 1 $3
        ${IfThen} $4 == "" ${|} ${Break} ${|}
        ; LogicLib's == ignores case, so this drops v as well as V.
        ${IfThen} $4 != "V" ${|} StrCpy $2 "$2$4" ${|}
        IntOp $3 $3 + 1
      ${Loop}
      ${If} $2 == ""
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "DisabledHotkeys"
      ${Else}
        WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "DisabledHotkeys" $2
      ${EndIf}
      DeleteRegValue HKCU "Software\SnipyNest" "TurnedOffWindowsWinV"
      DeleteRegKey /ifempty HKCU "Software\SnipyNest"
    ${EndIf}
    ; "Also delete my clipboard history": history lives in the legacy OmniCopy folder, not
    ; in the bundle folders the template removes, so remove it here. Updates never do this.
    ${If} $DeleteAppDataCheckboxState = 1
      RMDir /r "$APPDATA\omnicopy\OmniCopy"
      RMDir "$APPDATA\omnicopy"
    ${EndIf}
  ${EndIf}
!macroend
