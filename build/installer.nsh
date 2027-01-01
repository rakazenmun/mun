!macro customInit
  ${if} ${isUpdated}
    SetSilent silent
  ${endIf}
!macroend

!macro munCommand
  ReadEnvStr $R7 LOCALAPPDATA
  StrCpy $R7 "$R7\Microsoft\WindowsApps\mun.cmd"
!macroend

# cmd reads the file in its own old letters, so a name with an accent in the path led nowhere
!macro munTarget
  ReadEnvStr $R5 USERPROFILE
  StrLen $R4 "$R5\"
  StrCpy $R3 $INSTDIR $R4
  ${if} $R3 == "$R5\"
    IntOp $R4 $R4 - 1
    StrCpy $R3 $INSTDIR "" $R4
    StrCpy $R5 '@"%USERPROFILE%$R3\resources\bin\mun.cmd" %*$\r$\n'
  ${else}
    StrCpy $R5 '@"$INSTDIR\resources\bin\mun.cmd" %*$\r$\n'
  ${endIf}
!macroend

!macro customInstall
  ClearErrors
  ${GetParameters} $R9
  ${GetOptions} $R9 "/command" $R8
  ${ifNot} ${Errors}
    !insertmacro munCommand
    !insertmacro munTarget
    ${ifNot} ${FileExists} "$R7"
      FileOpen $R6 "$R7" w
      FileWrite $R6 $R5
      FileClose $R6
    ${endIf}
  ${endIf}
  ClearErrors
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro munCommand
    !insertmacro munTarget
    ${if} ${FileExists} "$R7"
      FileOpen $R6 "$R7" r
      FileRead $R6 $R8
      FileClose $R6
      ${if} $R8 == $R5
      ${orIf} $R8 == '@"$INSTDIR\resources\bin\mun.cmd" %*$\r$\n'
        Delete "$R7"
      ${endIf}
    ${endIf}
    ClearErrors
  ${endIf}
!macroend
