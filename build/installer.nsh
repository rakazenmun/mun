!macro customInit
  ${if} ${isUpdated}
    SetSilent silent
  ${endIf}
!macroend

!macro munCommand
  ReadEnvStr $R7 LOCALAPPDATA
  StrCpy $R7 "$R7\Microsoft\WindowsApps\mun.cmd"
!macroend

!macro customInstall
  ClearErrors
  ${GetParameters} $R9
  ${GetOptions} $R9 "/command" $R8
  ${ifNot} ${Errors}
    !insertmacro munCommand
    ${ifNot} ${FileExists} "$R7"
      FileOpen $R6 "$R7" w
      FileWrite $R6 '@"$INSTDIR\resources\bin\mun.cmd" %*$\r$\n'
      FileClose $R6
    ${endIf}
  ${endIf}
  ClearErrors
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro munCommand
    ${if} ${FileExists} "$R7"
      FileOpen $R6 "$R7" r
      FileRead $R6 $R8
      FileClose $R6
      ${if} $R8 == '@"$INSTDIR\resources\bin\mun.cmd" %*$\r$\n'
        Delete "$R7"
      ${endIf}
    ${endIf}
    ClearErrors
  ${endIf}
!macroend
