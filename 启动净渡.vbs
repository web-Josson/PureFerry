Const Q = """"
Dim ws, fso, dir, node, webPort, mixPort

Set ws  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

' ---------- 自动提权（TUN 需要管理员权限） ----------
' 用 net session 检测是否已是管理员；不是则用 ShellExecute runas 提权重启
Dim isElevated
isElevated = False
On Error Resume Next
ws.Run "cmd /c net session >nul 2>&1", 0, True
If Err.Number = 0 Then isElevated = True
Err.Clear
On Error GoTo 0

If Not isElevated Then
  On Error Resume Next
  Dim shellApp
  Set shellApp = CreateObject("Shell.Application")
  ' 以管理员身份重新运行本脚本
  shellApp.ShellExecute "wscript.exe", Q & WScript.ScriptFullName & Q, dir, "runas", 1
  If Err.Number = 0 Then
    ' 提权窗口已启动，本进程退出
    WScript.Quit 0
  End If
  Err.Clear
  On Error GoTo 0
  ' 用户拒绝提权：继续以普通权限运行（TUN 不可用，系统代理正常）
End If

node = dir & "\runtime\node.exe"


' ---------- 端口检测（纯 COM，零窗口弹出） ----------
' 通过尝试 TCP 连接判断：能连上=有服务；连不上=空闲
Function PortInUse(p)
  Dim http
  PortInUse = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP")
  http.setTimeouts 300, 300, 300, 300
  http.Open "GET", "http://127.0.0.1:" & p & "/", False
  http.Send
  If Err.Number = 0 Then PortInUse = True
  Err.Clear
  On Error GoTo 0
End Function

Function FindFree(startP)
  Dim p, i
  p = startP
  For i = 1 To 60
    If Not PortInUse(p) Then
      FindFree = p
      Exit Function
    End If
    p = p + 1
  Next
  FindFree = 0
End Function

Function ApiUp(p)
  Dim http
  ApiUp = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP")
  http.setTimeouts 500, 500, 500, 500
  http.Open "GET", "http://127.0.0.1:" & p & "/api/status", False
  http.Send
  If Err.Number = 0 Then
    If http.Status = 200 Then ApiUp = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

Sub SetProxy(enable, port)
  Dim reg
  reg = "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings\"
  On Error Resume Next
  If enable Then
    ws.RegWrite reg & "ProxyServer", "127.0.0.1:" & port, "REG_SZ"
    ws.RegWrite reg & "ProxyEnable", 1, "REG_DWORD"
  Else
    ws.RegWrite reg & "ProxyEnable", 0, "REG_DWORD"
  End If
  Err.Clear
  On Error GoTo 0
End Sub

Function FindBrowser()
  Dim paths, k
  paths = Array( _
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", _
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe", _
    "C:\Program Files\Google\Chrome\Application\chrome.exe", _
    "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe", _
    ws.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Microsoft\Edge\Application\msedge.exe", _
    ws.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Google\Chrome\Application\chrome.exe")
  FindBrowser = ""
  For k = 0 To UBound(paths)
    If fso.FileExists(paths(k)) Then
      FindBrowser = paths(k)
      Exit Function
    End If
  Next
End Function

' ---------- 环境自检 ----------
If Not fso.FileExists(node) Then
  MsgBox "缺少运行时: runtime\node.exe" & vbCrLf & vbCrLf & "请完整解压压缩包。", 16, "PureFerry"
  WScript.Quit 1
End If
If Not fso.FileExists(dir & "\core\mihomo.exe") Then
  MsgBox "缺少内核: core\mihomo.exe", 16, "PureFerry"
  WScript.Quit 1
End If

' ---------- 架构检测 ----------
Dim arch
arch = ws.ExpandEnvironmentStrings("%PROCESSOR_ARCHITECTURE%")
If LCase(arch) <> "amd64" Then
  Dim a2
  a2 = ws.ExpandEnvironmentStrings("%PROCESSOR_ARCHITEW6432%")
  If LCase(a2) <> "amd64" Then
    MsgBox "系统架构不兼容: " & arch & vbCrLf & vbCrLf & "净渡需要 64 位 Windows。", 16, "PureFerry"
    WScript.Quit 1
  End If
End If

' ---------- 创建桌面快捷方式（最早执行） ----------
Dim scDesktop, scLnkPath, scWS, scLnk
On Error Resume Next
scDesktop = ""
Set scWS = CreateObject("WScript.Shell")
scDesktop = scWS.SpecialFolders("Desktop")
If Err.Number = 0 And Len(scDesktop) > 0 Then
  scLnkPath = scDesktop & "\净渡 PureFerry.lnk"
  If Not fso.FileExists(scLnkPath) Then
    Set scLnk = scWS.CreateShortcut(scLnkPath)
    scLnk.TargetPath = "C:\Windows\System32\wscript.exe"
    scLnk.Arguments = """" & dir & "\启动净渡.vbs" & """"
    scLnk.WorkingDirectory = dir
    scLnk.Description = "净渡 PureFerry"
    scLnk.WindowStyle = 7
    If fso.FileExists(dir & "\assets\logo.ico") Then
      scLnk.IconLocation = dir & "\assets\pf-logo.ico,0"
    End If
    scLnk.Save
  End If
End If
Err.Clear
On Error GoTo 0

' ---------- 预启动 wintun 驱动服务（TUN 需要） ----------
On Error Resume Next
Dim wintunRunning, scOut
Set scOut = ws.Exec("sc query wintun")
If InStr(scOut.StdOut.ReadAll, "RUNNING") = 0 Then
  ws.Run "cmd /c sc start wintun >nul 2>&1", 0, True
End If
Err.Clear
On Error GoTo 0

' ---------- 端口分配 ----------
webPort = FindFree(17890)
If webPort = 0 Then
  MsgBox "找不到空闲界面端口", 16, "PureFerry"
  WScript.Quit 1
End If
mixPort = FindFree(7890)
If mixPort = 0 Then
  MsgBox "找不到空闲代理端口", 16, "PureFerry"
  WScript.Quit 1
End If

If Not fso.FolderExists(dir & "\user-data") Then fso.CreateFolder(dir & "\user-data")
Dim fh
Set fh = fso.CreateTextFile(dir & "\user-data\ports.json", True)
fh.Write "{""webPort"":" & webPort & ",""mixPort"":" & mixPort & "}"
fh.Close

SetProxy True, mixPort

' ---------- 启动服务（0 = 完全隐藏，不弹任何窗口） ----------
ws.CurrentDirectory = dir
Dim cmd
cmd = Q & node & Q & " " & Q & dir & "\server.js" & Q & " " & webPort & " " & mixPort
ws.Run cmd, 0, False

' ---------- 等服务就绪（纯 COM 轮询，无窗口） ----------
Dim ok, i2
ok = False
For i2 = 1 To 40
  If ApiUp(webPort) Then
    ok = True
    Exit For
  End If
  WScript.Sleep 350
Next

If Not ok Then
  SetProxy False, 0
  MsgBox "服务启动失败" & vbCrLf & vbCrLf & "日志: user-data\app.log", 16, "PureFerry"
  WScript.Quit 1
End If

' ---------- 打开应用窗口 ----------
Dim edge
edge = FindBrowser()
If edge = "" Then
  MsgBox "未找到 Edge 或 Chrome", 16, "PureFerry"
  SetProxy False, 0
  WScript.Quit 1
End If

Dim appArgs
appArgs = " --app=http://127.0.0.1:" & webPort & _
          " --user-data-dir=" & Q & dir & "\appdata" & Q & _
          " --window-size=1000,843 --no-first-run --no-default-browser-check" & _
          " --disable-background-networking --disable-component-update" & _
          " --disable-features=Translate,DefaultBrowserSetting,msEdgeUpdate" & _
          " --disable-sync --force-dark-mode --enable-features=WebUIDarkMode"
ws.Run Q & edge & Q & appArgs, 1, False
