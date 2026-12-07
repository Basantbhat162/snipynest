# Lists the formats on the Windows clipboard without printing their content.
# Use it to see whether an app marks a copy as private, for example a browser's "Copy password" button.
# Usage: copy something, then run: powershell -NoProfile -STA -File scripts/clipboard-formats.ps1
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class ClipboardFormats {
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClipboardFormatName(uint format, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);

    static readonly Dictionary<uint, string> Standard = new Dictionary<uint, string> {
        {1, "CF_TEXT"}, {2, "CF_BITMAP"}, {7, "CF_OEMTEXT"}, {8, "CF_DIB"}, {13, "CF_UNICODETEXT"},
        {15, "CF_HDROP"}, {16, "CF_LOCALE"}, {17, "CF_DIBV5"}
    };

    static readonly string[] PrivacyMarkers = {
        "ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory",
        "CanUploadToCloudClipboard", "Clipboard Viewer Ignore"
    };

    public static List<string> Describe() {
        var lines = new List<string>();
        uint ownerProcess = 0;
        IntPtr owner = GetClipboardOwner();
        if (owner != IntPtr.Zero) GetWindowThreadProcessId(owner, out ownerProcess);
        lines.Add("Owner process id: " + ownerProcess);
        for (int attempt = 0; attempt < 10 && !OpenClipboard(IntPtr.Zero); attempt++) System.Threading.Thread.Sleep(50);
        try {
            uint format = 0;
            while ((format = EnumClipboardFormats(format)) != 0) {
                string name;
                if (!Standard.TryGetValue(format, out name)) {
                    var builder = new StringBuilder(256);
                    name = GetClipboardFormatName(format, builder, builder.Capacity) > 0 ? builder.ToString() : "(predefined " + format + ")";
                }
                string note = "";
                if (Array.IndexOf(PrivacyMarkers, name) >= 0) {
                    note = "  <- privacy marker";
                    if (name == "CanIncludeInClipboardHistory" || name == "CanUploadToCloudClipboard") {
                        IntPtr handle = GetClipboardData(format);
                        IntPtr data = handle == IntPtr.Zero ? IntPtr.Zero : GlobalLock(handle);
                        if (data != IntPtr.Zero) {
                            if ((ulong)GlobalSize(handle) >= 4) note += ", value " + Marshal.ReadInt32(data);
                            GlobalUnlock(handle);
                        }
                    }
                }
                lines.Add(format + "\t" + name + note);
            }
        } finally { CloseClipboard(); }
        return lines;
    }
}
'@
$lines = [ClipboardFormats]::Describe()
$ownerId = [int](($lines[0] -split ': ')[1])
if ($ownerId -gt 0) {
  $process = Get-Process -Id $ownerId -ErrorAction SilentlyContinue
  if ($process) { $lines[0] = "Owner: $($process.ProcessName) (process $ownerId)" }
}
$lines
