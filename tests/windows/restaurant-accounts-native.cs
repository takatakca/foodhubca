using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using FoodHub.Accounts;

// Exercise WindowsAccountBrowser itself. All navigations use a private loopback port and an empty,
// uniquely named test profile. Never open a merchant URL or close another Windows browser session.
internal static partial class NativeAccountBrowserFixture
{
    private delegate bool EnumerateWindow(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumerateWindow callback, IntPtr data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr handle, int command);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr handle, StringBuilder name, int length);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr handle, uint message, IntPtr wParam, IntPtr lParam);

    private sealed class LocalSite : IDisposable
    {
        private readonly TcpListener server = new TcpListener(IPAddress.Loopback, 0);
        private readonly Thread worker;
        private readonly object gate = new object();
        private int signIns, resumes;
        private bool persistedCookie;
        public readonly Uri Site;

        public LocalSite()
        {
            server.Start();
            Site = new Uri("http://127.0.0.1:" + ((IPEndPoint)server.LocalEndpoint).Port + "/");
            worker = new Thread(Listen) { IsBackground = true };
            worker.Start();
        }

        private void Listen()
        {
            try
            {
                while (true)
                {
                    TcpClient client = server.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(delegate { Serve(client); });
                }
            }
            catch (SocketException) { }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException) { }
        }

        private void Serve(TcpClient client)
        {
            try
            {
                using (client)
                {
                    client.ReceiveTimeout = 3000;
                    client.SendTimeout = 3000;
                    using (NetworkStream stream = client.GetStream())
                    using (var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true))
                    {
                        string first = reader.ReadLine() ?? "";
                        bool cookie = false;
                        string header;
                        while (!String.IsNullOrEmpty(header = reader.ReadLine()))
                            if (header.StartsWith("Cookie:", StringComparison.OrdinalIgnoreCase))
                                cookie = header.Substring(7).Split(';').Any(c => c.Trim() == "fh_fixture=atlas");

                        string status = "204 No Content";
                        string extra = "";
                        string body = "";
                        lock (gate)
                        {
                            if (first.StartsWith("GET /restaurant ", StringComparison.Ordinal))
                            {
                                signIns++;
                                extra = "Set-Cookie: fh_fixture=atlas; Max-Age=86400; Path=/; HttpOnly; SameSite=Lax\r\n";
                                status = "200 OK";
                            }
                            else if (first.StartsWith("GET /resume ", StringComparison.Ordinal))
                            {
                                resumes++;
                                persistedCookie |= cookie;
                                status = "200 OK";
                            }
                        }
                        if (status == "200 OK")
                            body = "<!doctype html><title>Food Hub local browser fixture</title><link rel=\"icon\" href=\"data:,\">";
                        var response = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + "\r\n" + extra +
                            "Cache-Control: no-store\r\nConnection: close\r\nContent-Type: text/html\r\nContent-Length: " + body.Length + "\r\n\r\n" + body);
                        stream.Write(response, 0, response.Length);
                    }
                }
            }
            catch (IOException) { } // The browser may close speculative connections without requesting a page.
            catch (SocketException) { }
        }

        public int SignIns { get { lock (gate) return signIns; } }
        public bool Restored { get { lock (gate) return resumes > 0 && persistedCookie; } }
        public void Dispose() { server.Stop(); worker.Join(3000); }
    }

    private static int[] Roots(string browser, string profile)
    {
        string binary = browser == "chrome" ? "chrome.exe" : "msedge.exe";
        var ids = new List<int>();
        using (var search = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='" + binary + "'"))
        using (var results = search.Get())
            foreach (ManagementObject process in results)
                using (process)
                    if (WindowsAccountBrowser.UsesProfile(process["CommandLine"] as string, profile))
                        ids.Add(Convert.ToInt32(process["ProcessId"]));
        return ids.ToArray();
    }

    private static IntPtr[] Windows(int[] processIds)
    {
        var found = new List<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr data) {
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            if (!processIds.Contains((int)pid) || !IsWindowVisible(window)) return true;
            var name = new StringBuilder(80);
            if (GetClassName(window, name, name.Capacity) > 0 && name.ToString() == "Chrome_WidgetWin_1") found.Add(window);
            return true;
        }, IntPtr.Zero);
        return found.ToArray();
    }

    private static void WaitFor(Func<bool> test, string message)
    {
        var clock = Stopwatch.StartNew();
        do { if (test()) return; Thread.Sleep(150); } while (clock.Elapsed < TimeSpan.FromSeconds(20));
        throw new InvalidOperationException(message);
    }

    private static void CloseWindows(int[] roots)
    {
        foreach (var window in Windows(roots)) PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    }

    public static void Run(string temp)
    {
        var browser = new WindowsAccountBrowser();
        string selected = browser.Choose("doordash"); // Prefer Chrome; Edge also supports this portal.
        string profile = Path.Combine(temp, "native browser " + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(profile);
        string ownCommand = "chrome.exe --user-data-dir=\"" + profile + "\"";
        if (!WindowsAccountBrowser.UsesProfile(ownCommand, profile) ||
            WindowsAccountBrowser.UsesProfile(ownCommand, profile + "-next") ||
            WindowsAccountBrowser.UsesProfile(ownCommand + " --type=renderer", profile))
            throw new InvalidOperationException("A neighboring profile or browser child process was mistaken for the restaurant window.");
        using (var site = new LocalSite())
        {
            try
            {
                var entry = new Uri(site.Site, "restaurant");
                if (browser.Open(selected, profile, entry) != OpenResult.Opened) throw new Exception("Expected a fresh browser window.");
                WaitFor(() => site.SignIns == 1 && Windows(Roots(selected, profile)).Length == 1, "New browser did not display the local fixture.");
                int pid = Roots(selected, profile).Single();
                IntPtr window = Windows(new[] { pid }).Single();
                ShowWindowAsync(window, 6); // Minimize the owned browser; the second Open should restore it.
                WaitFor(() => IsIconic(window), "The test browser window could not be minimized.");
                if (browser.Open(selected, profile, entry) != OpenResult.AlreadyOpen) throw new Exception("Reopen launched a second window.");
                WaitFor(() => !IsIconic(window), "The original minimized window was not restored.");
                Thread.Sleep(400);
                if (!Roots(selected, profile).SequenceEqual(new[] { pid }) || !Windows(new[] { pid }).SequenceEqual(new[] { window }) || site.SignIns != 1)
                    throw new Exception("Reopening duplicated the browser process, window or page request.");

                CloseWindows(new[] { pid });
                WaitFor(() => Windows(Roots(selected, profile)).Length == 0, "The local browser window did not close.");
                // Let a closing Chromium commit its profile before starting the next window. An installed
                // browser may also intentionally stay alive without windows when background mode is enabled.
                var shutdown = Stopwatch.StartNew();
                while (shutdown.Elapsed.TotalSeconds < 8 && Roots(selected, profile).Length > 0) Thread.Sleep(150);
                if (browser.Open(selected, profile, new Uri(site.Site, "resume")) != OpenResult.Opened) throw new Exception("Expected a reopened profile.");
                WaitFor(() => site.Restored, "The reopened local page did not receive its saved test cookie.");
                Console.WriteLine("PASS  Installed " + selected + " opened a loopback page, restored its original window without navigating, and reopened its own saved cookie.");
            }
            finally
            {
                CloseWindows(Roots(selected, profile));
                var clock = Stopwatch.StartNew();
                while (clock.Elapsed.TotalSeconds < 8 && Roots(selected, profile).Length > 0) Thread.Sleep(250);
                // A browser may remain in background mode. This temp profile was unique to this fixture.
                foreach (int pid in Roots(selected, profile))
                    try { using (var owned = Process.GetProcessById(pid)) { owned.Kill(); owned.WaitForExit(5000); } }
                    catch (ArgumentException) { }
            }
        }
    }
}
