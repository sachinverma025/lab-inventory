Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = appDir
pyw = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Python\Python312\pythonw.exe"
If fso.FileExists(pyw) Then
    WshShell.Run """" & pyw & """ """ & appDir & "\app.py""", 1, False
Else
    WshShell.Run "pythonw """ & appDir & "\app.py""", 1, False
End If
