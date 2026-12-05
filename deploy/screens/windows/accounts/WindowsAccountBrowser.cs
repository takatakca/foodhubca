using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Globalization;
using System.Security.Principal;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;

namespace FoodHub.Accounts
{
    public sealed class WindowsAccountBrowser : IAccountBrowser
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CommandLineToArgvW(string commandLine, out int count);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr memory);
        private delegate bool WindowCallback(IntPtr window, IntPtr context);
        [DllImport("user32.dll")]
        private static extern bool EnumWindows(WindowCallback callback, IntPtr context);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr window, StringBuilder text, int capacity);
        [DllImport("user32.dll")]
        private static extern bool ShowWindowAsync(IntPtr window, int command);
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")]
        private static extern bool FlashWindow(IntPtr window, bool invert);

        private static string FindExecutable(string browser)
        {
            string relative;
            if (browser == "chrome") relative = @"Google\Chrome\Application\chrome.exe";
            else if (browser == "edge") relative = @"Microsoft\Edge\Application\msedge.exe";
            else return null;
            string[] roots = {
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                Environment.GetEnvironmentVariable("ProgramW6432"),
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
            };
            foreach (string root in roots)
            {
                if (String.IsNullOrEmpty(root)) continue;
                string exe = Path.Combine(root, relative);
                if (File.Exists(exe)) return exe;
            }
            return null;
        }

        public string Choose(string provider)
        {
            Providers.Entry(provider);
            if (FindExecutable("chrome") != null) return "chrome";
            if (provider == "ubereats") throw new InvalidOperationException("Uber Eats Orders sur PC nécessite Google Chrome. Installez Chrome, puis rouvrez ce compte.");
            if (FindExecutable("edge") != null) return "edge";
            throw new InvalidOperationException("Installez Google Chrome ou Microsoft Edge sur ce PC, puis rouvrez le compte.");
        }

        // Parse the process arguments exactly: a renderer, a similarly named directory and an ordinary browsing
        // session must never be mistaken for this restaurant's window. Neither cookies nor page contents are read.
        public static bool UsesProfile(string commandLine, string profile)
        {
            return MatchesBrowserArguments(commandLine, profile, null);
        }

        private static bool MatchesBrowserArguments(string commandLine, string profile, int? port)
        {
            if (String.IsNullOrEmpty(commandLine)) return false;
            int count;
            IntPtr args = CommandLineToArgvW(commandLine, out count);
            if (args == IntPtr.Zero) return false;
            try
            {
                string found = null, debugPort = null;
                for (int i = 1; i < count; i++)
                {
                    string arg = Marshal.PtrToStringUni(Marshal.ReadIntPtr(args, i * IntPtr.Size));
                    if (arg.StartsWith("--type=", StringComparison.OrdinalIgnoreCase)) return false;
                    if (arg.StartsWith("--user-data-dir=", StringComparison.OrdinalIgnoreCase))
                    {
                        if (found != null) return false;
                        found = arg.Substring("--user-data-dir=".Length);
                    }
                    else if (arg.Equals("--user-data-dir", StringComparison.OrdinalIgnoreCase) && i + 1 < count)
                    {
                        if (found != null) return false;
                        found = Marshal.PtrToStringUni(Marshal.ReadIntPtr(args, ++i * IntPtr.Size));
                    }
                    else if (port.HasValue && arg.StartsWith("--remote-debugging-port=", StringComparison.OrdinalIgnoreCase))
                    {
                        if (debugPort != null) return false;
                        debugPort = arg.Substring("--remote-debugging-port=".Length);
                    }
                }
                if (port.HasValue && debugPort != port.Value.ToString(CultureInfo.InvariantCulture)) return false;
                if (String.IsNullOrEmpty(found) || !Path.IsPathRooted(found)) return false;
                try { return String.Equals(Path.GetFullPath(found).TrimEnd('\\'), Path.GetFullPath(profile).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase); }
                catch (ArgumentException) { return false; }
                catch (NotSupportedException) { return false; }
                catch (PathTooLongException) { return false; }
            }
            finally { LocalFree(args); }
        }

        private static int FindProcess(string browser, string profile)
        {
            string expected = browser == "chrome" ? "chrome.exe" : "msedge.exe";
            try
            {
                using (var search = new ManagementObjectSearcher(
                    "SELECT ProcessId,Name,CommandLine FROM Win32_Process WHERE Name='chrome.exe' OR Name='msedge.exe'"))
                using (var results = search.Get())
                {
                    foreach (ManagementObject process in results)
                    using (process)
                    {
                        if (!UsesProfile(process["CommandLine"] as string, profile)) continue;
                        if (!String.Equals(process["Name"] as string, expected, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidOperationException("Ce profil est déjà ouvert dans un autre navigateur. Utilisez la fenêtre ouverte.");
                        return Convert.ToInt32(process["ProcessId"]);
                    }
                }
            }
            catch (ManagementException)
            {
                throw new InvalidOperationException("Windows ne peut pas vérifier les fenêtres ouvertes. Réessayez avec la session Windows du restaurant.");
            }
            catch (UnauthorizedAccessException)
            {
                throw new InvalidOperationException("Ouvrez Food Hub avec la session Windows qui utilise ces comptes.");
            }
            return 0;
        }

        internal static void ActivateRelay(string profile, int port)
        {
            int found = 0;
            string createdAt = null;
            try
            {
                using (var current = Process.GetCurrentProcess())
                using (var identity = WindowsIdentity.GetCurrent())
                using (var search = new ManagementObjectSearcher(
                    "SELECT Handle,ProcessId,CreationDate,CommandLine FROM Win32_Process WHERE (Name='chrome.exe' OR Name='msedge.exe') AND SessionId=" +
                    current.SessionId.ToString(CultureInfo.InvariantCulture)))
                using (var results = search.Get())
                {
                    foreach (ManagementObject process in results)
                    using (process)
                    {
                        string args = process["CommandLine"] as string;
                        if (!UsesProfile(args, profile)) continue;
                        if (!MatchesBrowserArguments(args, profile, port))
                            throw new InvalidOperationException("Le port de cette fenêtre ne correspond pas à l’écran installé. Vérifiez le diagnostic du relais.");
                        using (var owner = process.InvokeMethod("GetOwnerSid", null, null))
                        {
                            if (identity.User == null || owner == null || Convert.ToUInt32(owner["ReturnValue"]) != 0 ||
                                !String.Equals(owner["Sid"] as string, identity.User.Value, StringComparison.OrdinalIgnoreCase))
                                throw new InvalidOperationException("Cette fenêtre ne peut pas être attribuée à votre session Windows. Utilisez la session du restaurant.");
                        }
                        if (found != 0) throw new InvalidOperationException("Plusieurs navigateurs utilisent ce profil. Vérifiez le diagnostic du relais avant de choisir sa fenêtre.");
                        found = Convert.ToInt32(process["ProcessId"]);
                        createdAt = process["CreationDate"] as string;
                    }
                }
            }
            catch (ManagementException) { throw new InvalidOperationException("Windows ne peut pas vérifier le navigateur. Ouvrez l’application dans la session du restaurant et actualisez."); }
            catch (UnauthorizedAccessException) { throw new InvalidOperationException("Windows refuse la lecture de la session du relais. Utilisez la session du restaurant."); }
            const string stopped = "Aucune fenêtre active pour cet écran. Vérifiez le relais installé sur ce PC puis actualisez la liste.";
            if (found == 0 || String.IsNullOrEmpty(createdAt)) throw new InvalidOperationException(stopped);
            try
            {
                // Holding a handle prevents Windows from recycling this PID while we locate its top-level window.
                using (var candidate = Process.GetProcessById(found))
                {
                    if (candidate.Handle == IntPtr.Zero || candidate.HasExited ||
                        Math.Abs((candidate.StartTime.ToUniversalTime() - ManagementDateTimeConverter.ToDateTime(createdAt).ToUniversalTime()).Ticks) > TimeSpan.TicksPerMillisecond ||
                        !ActivateWindow(found, true)) throw new InvalidOperationException(stopped);
                }
            }
            catch (ArgumentException) { throw new InvalidOperationException(stopped); }
            catch (Win32Exception) { throw new InvalidOperationException("Windows ne permet pas d’afficher cette fenêtre. Utilisez la session du restaurant puis actualisez."); }
        }

        private static bool ActivateWindow(int pid, bool requireSingle = false)
        {
            if (pid == 0) return false;
            IntPtr found = IntPtr.Zero;
            int count = 0;
            EnumWindows(delegate(IntPtr window, IntPtr context) {
                uint owner;
                GetWindowThreadProcessId(window, out owner);
                if (owner != (uint)pid || !IsWindowVisible(window)) return true;
                var kind = new StringBuilder(64);
                GetClassName(window, kind, kind.Capacity);
                if (!String.Equals(kind.ToString(), "Chrome_WidgetWin_1", StringComparison.Ordinal)) return true;
                found = window;
                count++;
                return requireSingle && count < 2;
            }, IntPtr.Zero);
            if (requireSingle && count > 1)
                throw new InvalidOperationException("Plusieurs fenêtres appartiennent à cet écran. Choisissez la fenêtre du restaurant dans la barre des tâches Windows.");
            if (found == IntPtr.Zero) return false;
            if (IsIconic(found)) ShowWindowAsync(found, 9);
            if (!SetForegroundWindow(found)) FlashWindow(found, true);
            return true;
        }

        public OpenResult Open(string browser, string profileDir, Uri portal)
        {
            int pid = FindProcess(browser, profileDir);
            if (ActivateWindow(pid)) return OpenResult.AlreadyOpen;
            string executable = FindExecutable(browser);
            if (executable == null)
                throw new InvalidOperationException("Réinstallez le navigateur utilisé par ce compte (" +
                    (browser == "chrome" ? "Google Chrome" : "Microsoft Edge") + ") pour retrouver sa session.");
            // Chrome can continue in the background with no window. Sending its own profile and official URL
            // then opens a new window. A second launcher holds the same per-user lock until startup settles.
            var start = new ProcessStartInfo(executable,
                "--user-data-dir=\"" + profileDir + "\" --no-first-run --no-default-browser-check --new-window " + portal.AbsoluteUri);
            start.UseShellExecute = false;
            try
            {
                using (Process child = Process.Start(start))
                {
                    if (child != null)
                    {
                        try { child.WaitForInputIdle(4000); }
                        catch (InvalidOperationException) { }
                    }
                }
            }
            catch (Win32Exception) { throw new InvalidOperationException("Windows n’a pas pu ouvrir le navigateur. Rouvrez le compte dans un instant."); }
            return OpenResult.Opened;
        }
    }
}
