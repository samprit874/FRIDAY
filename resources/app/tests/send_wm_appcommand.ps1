Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class SpotifyWin {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public static void SendPlayCommand() {
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            StringBuilder sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, 256);
            string title = sb.ToString();
            
            if (title.Length > 0) {
                try {
                    System.Diagnostics.Process proc = System.Diagnostics.Process.GetProcessById((int)pid);
                    if (proc.ProcessName.Equals("Spotify", StringComparison.OrdinalIgnoreCase)) {
                        Console.WriteLine("Posting to Spotify window " + hWnd + " (" + title + ")");
                        PostMessage(hWnd, 0x0319, IntPtr.Zero, (IntPtr)0x000E0000);
                    }
                } catch {}
            }
            return true;
        }, IntPtr.Zero);
    }
}
"@

[SpotifyWin]::SendPlayCommand()
