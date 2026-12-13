Dim shell, files, folder, command
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
folder = files.GetParentFolderName(WScript.ScriptFullName)
command = Chr(34) & folder & "\node.exe" & Chr(34) & " " & Chr(34) & folder & "\server.cjs" & Chr(34)
shell.Run command, 0, False
