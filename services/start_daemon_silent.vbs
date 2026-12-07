' ==============================================================================
' FRIDAY Background Bridge - Zero Flash Silent Launcher
' Starts the headless daemon in the background with SW_HIDE (Window Style 0).
' Zero terminal flash on boot.
' ==============================================================================

Dim WshShell, fso, scriptDir, daemonScript, nodeExe

Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
daemonScript = scriptDir & "\friday_background_daemon.cjs"

' Verify node executable exists in standard path or PATH
nodeExe = "node.exe"

If fso.FileExists(daemonScript) Then
    ' Window style 0 = SW_HIDE (Invisible, no console window flash)
    ' WaitOnReturn False = Asynchronous background execution
    WshShell.Run """" & nodeExe & """ """ & daemonScript & """", 0, False
End If
