; Isola Aux - additions to the NSIS installer built by electron-builder (electron-builder.yml).
; Uninstall: on request, remove what the app keeps for itself: settings, Electron profile,
; downloaded models, temporary files and logs, in %LOCALAPPDATA%\Isola Aux and in the work
; and log folders chosen by the user (cartelle.ini, written by the app). In a chosen folder
; only what the app created is deleted: subfolders carrying the .isola-aux marker and the
; app's own log files, never the folder itself while something else is in it. The song
; library and the exports are never touched: their folders go only when empty.
; Not asked during an update. Tested by app/installer.test.ts (compiled with makensis).
; ASCII only.

; answer of the question in a silent uninstall (the test compiles it with IDYES too)
!ifndef ISOLA_SILENT_ANSWER
  !define ISOLA_SILENT_ANSWER IDNO
!endif

; deletes folder $R9 (recursively) only when the app created it (marker file inside)
!macro isolaRemoveOwned DIR
  StrCpy $R9 "${DIR}"
  IfFileExists "$R9\.isola-aux" 0 +2
    RMDir /r "$R9"
!macroend

; deletes the app's log files from folder ${DIR}, then the folder if it is left empty
!macro isolaRemoveLogs DIR
  Delete "${DIR}\app.log"
  Delete "${DIR}\backend.log"
  Delete "${DIR}\backend.log.1"
  Delete "${DIR}\backend.log.2"
  Delete "${DIR}\backend.log.3"
  Delete "${DIR}\backend-console.log"
  !insertmacro isolaRemoveOwned "${DIR}\crash"
  RMDir "${DIR}"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $R9
    ReadEnvStr $0 LOCALAPPDATA
    StrCmp $0 "" isola_done
    StrCpy $0 "$0\Isola Aux"
    IfFileExists "$0\*.*" 0 isola_done
    ; the folders chosen by the user (empty when the file is missing)
    ReadINIStr $1 "$0\cartelle.ini" cartelle library
    ReadINIStr $2 "$0\cartelle.ini" cartelle exports
    ReadINIStr $3 "$0\cartelle.ini" cartelle work
    ReadINIStr $4 "$0\cartelle.ini" cartelle logs
    StrCpy $5 ""
    StrCmp $1 "" +2
      StrCpy $5 ": restano in $1"
    MessageBox MB_YESNO|MB_ICONQUESTION "Eliminare anche le impostazioni, i modelli AI scaricati, i file temporanei e i log di Isola Aux?$\r$\n$\r$\nI tuoi brani e i file esportati NON vengono toccati$5.$\r$\n$\r$\nScegli No se pensi di reinstallare l'app: ritroverai le cartelle scelte e i modelli." /SD ${ISOLA_SILENT_ANSWER} IDNO isola_done
      ; work folder chosen by the user: models and temporary files
      StrCmp $3 "" isola_no_work
        !insertmacro isolaRemoveOwned "$3\modelli"
        !insertmacro isolaRemoveOwned "$3\temp"
        RMDir "$3"
      isola_no_work:
      StrCmp $4 "" isola_no_logs
        !insertmacro isolaRemoveLogs "$4"
      isola_no_logs:
      ; exports and library: only folders left empty (never a song or an exported file)
      StrCmp $2 "" +2
        RMDir "$2"
      StrCmp $1 "" isola_no_library
        RMDir "$1\brani"
        IfFileExists "$1\brani\*.*" isola_no_library
        Delete "$1\libreria.json"
        RMDir "$1"
      isola_no_library:
      ; the app's own folder in %LOCALAPPDATA% (the proposed work and log folders)
      RMDir /r "$0\profilo"
      RMDir /r "$0\modelli"
      RMDir /r "$0\temp"
      RMDir /r "$0\log"
      Delete "$0\settings.json"
      Delete "$0\cartelle.ini"
      RMDir "$0"
    isola_done:
    Pop $R9
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${endIf}
!macroend
