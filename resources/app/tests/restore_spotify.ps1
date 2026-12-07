Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class Win32Helper {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    public static IntPtr SpotifyHwnd = IntPtr.Zero;

    public static bool FindSpotify(IntPtr hWnd, IntPtr lParam) {
        StringBuilder sb = new StringBuilder(256);
        GetWindowText(hWnd, sb, 256);
        string title = sb.ToString();
        if (title.Contains("Spotify") || title.Contains("Anuv Jain")) {
            SpotifyHwnd = hWnd;
            return false;
        }
        return true;
    }
}
"@

[Win32Helper]::EnumWindows([Win32Helper+EnumWindowsProc][Win32Helper]::FindSpotify, [IntPtr]::Zero) | Out-Null
$h = [Win32Helper]::SpotifyHwnd
Write-Host "Found Spotify HWND: $h"
if ($h -ne [IntPtr]::Zero) {
    [Win32Helper]::ShowWindow($h, 9) | Out-Null
    [Win32Helper]::SetForegroundWindow($h) | Out-Null
}
