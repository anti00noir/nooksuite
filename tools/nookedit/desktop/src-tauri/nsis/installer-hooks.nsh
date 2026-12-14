; Installs the native messaging host alongside NookEdit.
;
; The setup program is shipped as an app resource ($INSTDIR\nooksuite-host-setup.exe)
; rather than rebuilt here, because it embeds the host binary and derives the
; extension id from NookBin's manifest. It also works standalone, which is what
; the NookBin install instructions point at.
;
; See tools/nookedit/host-setup/README.md.

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Installing the NookSuite Helper..."
  ExecWait '"$INSTDIR\nooksuite-host-setup.exe" --silent' $0
  ${If} $0 != 0
    DetailPrint "NookSuite Helper setup exited with code $0."
    DetailPrint "NookBin will use its own browser storage until the helper is installed."
  ${EndIf}
!macroend

; The uninstaller deletes the resources after this hook runs, so the setup
; program is still there. An update uninstalls the old version first, and in
; that case the helper is left in place so the browser connection survives the
; upgrade.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    DetailPrint "Removing the NookSuite Helper..."
    ExecWait '"$INSTDIR\nooksuite-host-setup.exe" --uninstall --silent' $0
  ${EndIf}
!macroend
