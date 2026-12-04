using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using FoodHub.Accounts;

internal static partial class RestaurantAccountsFixture
{
    private sealed class FixtureRelay : IInstalledRelay
    {
        public string DefaultRoot { get; private set; }
        public readonly List<string> Reads = new List<string>();
        public readonly List<RelayScreen> Activations = new List<RelayScreen>();
        public readonly List<RelayScreen> Screens = new List<RelayScreen> {
            new RelayScreen("s01", "Cuisine fictive", "doordash", 9222),
            new RelayScreen("s02", "Cuisine fictive", "doordash", 9223)
        };
        public bool Stopped;
        public bool Complete = true;
        public List<string> Roots = new List<string>();
        public RelayDiscovery Discover() { return new RelayDiscovery(Complete, new List<string>(Roots)); }

        public FixtureRelay(string root) { DefaultRoot = root; Roots.Add(root); }
        public List<RelayScreen> ListScreens(string root)
        {
            Reads.Add(root);
            if (!Roots.Contains(root)) throw new InvalidOperationException("Dossier de test introuvable.");
            return new List<RelayScreen>(Screens);
        }
        public void Activate(string root, RelayScreen screen)
        {
            Check(root == DefaultRoot, "The UI passed an outdated installation folder.");
            Activations.Add(screen);
            if (Stopped) throw new InvalidOperationException("Fenêtre de test arrêtée.");
        }
    }

    private static void WaitForDiscovery(AccountsForm form)
    {
        var clock = Stopwatch.StartNew();
        while (!Get<Button>(form, "SearchRelayButton").Enabled && clock.Elapsed.TotalSeconds < 10)
        {
            Application.DoEvents();
            Thread.Sleep(20);
        }
        Application.DoEvents();
        Check(Get<Button>(form, "SearchRelayButton").Enabled, "The discovery operation did not become ready.");
    }

    private static Button[] FolderChoices(AccountsForm form)
    {
        return Get<TableLayoutPanel>(form, "RelayFolders").Controls.OfType<Button>()
            .Where(button => button.Name == "RelayFolderOption").ToArray();
    }

    private static void CheckNoFolderOpened(FixtureRelay relay, int reads, ListView list, Button activate, string phase)
    {
        Check(relay.Reads.Count == reads, phase + " read an installation without a click.");
        Check(list.Items.Count == 0, phase + " showed screens before choosing a folder.");
        Check(!activate.Enabled, phase + " enabled window activation without a selected screen.");
    }

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    private static void FocusFolder(AccountsForm form, Button button)
    {
        uint pid;
        uint formThread = GetWindowThreadProcessId(form.Handle, out pid);
        uint buttonThread = GetWindowThreadProcessId(button.Handle, out pid);
        Check(formThread == buttonThread, "Folder button belongs to a different Windows UI thread.");
        Check(button.Focus(), String.Format(
            "Folder could not receive keyboard focus (CanFocus {0}, CanSelect {1}, Bounds {2}, parent {3}, active form {4}).",
            button.CanFocus, button.CanSelect, button.Bounds, button.Parent.Name, Form.ActiveForm == form));
        Application.DoEvents();
    }

    private static void RunRelayForm(string temp)
    {
        var browser = new RecordingBrowser();
        var local = new LocalAccounts(Path.Combine(temp, "managed accounts"), browser);
        var relay = new FixtureRelay(Path.Combine(temp, "installation sélectionnée"));
        Control.CheckForIllegalCrossThreadCalls = true;
        using (var form = new AccountsForm(local, relay))
        {
            Exception failure = null;
            form.Shown += delegate
            {
                form.BeginInvoke((MethodInvoker)delegate
                {
                    try { ExerciseRelayForm(form, relay, browser, temp); }
                    catch (Exception error) { failure = error; }
                    finally { form.Close(); }
                });
            };
            // The production entry point uses this same message loop for the async discovery continuation.
            Application.Run(form);
            if (failure != null) throw new InvalidOperationException("Windows relay form failed.", failure);
        }
        Console.WriteLine("PASS  The form required an explicit relay ID, showed failed reads/activations, and left four local accounts untouched.");
    }

    private static void ExerciseRelayForm(AccountsForm form, FixtureRelay relay, RecordingBrowser browser, string temp)
    {
        Click(Get<Button>(form, "FindRelayButton"));
        WaitForDiscovery(form);
        var list = Get<ListView>(form, "RelayScreenList");
        var activate = Get<Button>(form, "ActivateRelayButton");
        Check(relay.Reads.Last() == relay.DefaultRoot && list.Items.Count == 2, "The relay screen list did not load.");
        Check(list.SelectedItems.Count == 0 && !activate.Enabled, "The form silently chose a restaurant.");
        var second = list.Items.Cast<ListViewItem>().Single(i => ((RelayScreen)i.Tag).Id == "s02");
        Check(list.Columns[0].Text == "Identifiant" && second.Text == "s02", "The relay list must lead with the screen ID from the wall.");
        Check(list.Columns[2].Text == "Plateforme initiale" && second.SubItems[2].Text == "DoorDash",
            "The relay list presented the installed provider as the current assignment.");
        second.Selected = true;
        second.Focused = true;
        list.Select();
        Application.DoEvents();
        Click(activate);
        Check(relay.Activations.Single().Id == "s02", "Two matching display names must still activate the selected screen ID.");
        string feedback = Get<Label>(form, "RelayStatusMessage").Text;
        Check(feedback.Contains("s02") && feedback.Contains("Vérifiez la plateforme") && !feedback.Contains("DoorDash") && !feedback.Contains(second.SubItems[1].Text),
            "The opened window must be identified by slot and must not claim the original provider or restaurant is current.");
        relay.Stopped = true;
        Click(activate);
        Check(relay.Activations.Count == 2 && Get<Label>(form, "RelayStatusMessage").Text.Contains("arrêtée"),
            "A stopped relay must report an actionable error in the form.");
        var root = Get<TextBox>(form, "RelayRootInput");
        root.Text = Path.Combine(temp, "dossier absent");
        Application.DoEvents();
        Check(list.Items.Count == 0 && !activate.Enabled, "Changing folders kept an outdated screen selected.");
        Click(Get<Button>(form, "ReadRelayButton"));
        Check(!activate.Enabled && Get<Label>(form, "RelayStatusMessage").Text.Contains("introuvable"), "Unreadable folder feedback was lost.");
        relay.Roots.Add(Path.Combine(temp, "autre installation"));
        int reads = relay.Reads.Count;
        Click(Get<Button>(form, "SearchRelayButton"));
        WaitForDiscovery(form);
        var choices = FolderChoices(form);
        Check(choices.Length == 2, "Expected two folder buttons, got " + choices.Length + ".");
        CheckNoFolderOpened(relay, reads, list, activate, "Listing multiple installations");
        foreach (var option in choices)
        {
            Check(option.Visible, "A folder choice was hidden.");
            Check(option.Enabled, "A folder choice was disabled.");
            Check(relay.Roots.Contains((string)option.Tag) && option.Text == (string)option.Tag,
                "The folder button did not display its installation path.");
            FocusFolder(form, option);
            CheckNoFolderOpened(relay, reads, list, activate, "Focusing a folder button");
        }
        string chosenRoot = relay.Roots[1];
        Click(choices.Single(option => (string)option.Tag == chosenRoot));
        Check(relay.Reads.Count == reads + 1 && relay.Reads.Last() == chosenRoot && list.Items.Count == 2 && !activate.Enabled,
            "Confirming the chosen installation must load its inventory without choosing a screen.");
        relay.Roots.RemoveAt(1);
        relay.Complete = false;
        reads = relay.Reads.Count;
        Click(Get<Button>(form, "SearchRelayButton"));
        WaitForDiscovery(form);
        choices = FolderChoices(form);
        Check(choices.Length == 1 && (string)choices[0].Tag == relay.Roots[0], "An incomplete search lost its one available folder.");
        FocusFolder(form, choices[0]);
        CheckNoFolderOpened(relay, reads, list, activate, "Focusing the only candidate from an incomplete search");
        Click(choices[0]);
        Check(relay.Reads.Count == reads + 1 && relay.Reads.Last() == relay.Roots[0] && list.Items.Count == 2 && !activate.Enabled,
            "Confirming the partial search's one folder did not load its screens safely.");
        Click(Get<Button>(form, "LocalProfilesButton"));
        Check(Get<ListView>(form, "AccountList").Items.Count == 4 && browser.Attempts.Count == 0,
            "Inspecting or activating the relay changed or launched a standalone restaurant profile.");
    }
}

internal static partial class NativeAccountBrowserFixture
{
    private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

    private static void WriteScreen(string root, string id, int port)
    {
        string profile = Path.Combine(root, id, "profile");
        Directory.CreateDirectory(profile);
        var screen = new { id = id, name = "Cuisine fictive", platform = "doordash", mode = "web",
            port = port, cdpUrl = "http://127.0.0.1:" + port, profileDir = profile };
        File.WriteAllText(Path.Combine(root, id, "screen.json"), Serializer.Serialize(screen));
    }

    private static int FixturePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try { return ((IPEndPoint)listener.LocalEndpoint).Port; }
        finally { listener.Stop(); }
    }

    private static void StartFixtureChrome(string profile, int port, Uri localPage)
    {
        if (localPage.Host != "127.0.0.1") throw new Exception("Test browsers only navigate to the loopback fixture.");
        string[] roots = { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetEnvironmentVariable("ProgramW6432"),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) };
        string exe = roots.Where(r => !String.IsNullOrWhiteSpace(r))
            .Select(r => Path.Combine(r, @"Google\Chrome\Application\chrome.exe")).First(File.Exists);
        string args = "--user-data-dir=\"" + profile + "\" --remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port +
            " --disable-background-networking --host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1\" --no-first-run --no-default-browser-check --new-window " + localPage.AbsoluteUri;
        using (var process = Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false })) { }
    }

    private static void Refused(Action act, string failure)
    {
        try { act(); }
        catch (InvalidOperationException) { return; }
        throw new Exception(failure);
    }

    private static void StopFixtureChrome(string profile)
    {
        CloseWindows(Roots("chrome", profile));
        var clock = Stopwatch.StartNew();
        while (clock.Elapsed.TotalSeconds < 5 && Roots("chrome", profile).Length > 0) Thread.Sleep(200);
        foreach (int pid in Roots("chrome", profile))
            try { using (var p = Process.GetProcessById(pid)) { p.Kill(); p.WaitForExit(5000); } }
            catch (ArgumentException) { }
    }

    private static void DiscoverHostedStartup(InstalledRelay relay, string root, string temp)
    {
        // Only use the real Startup directory on GitHub's disposable Windows runner. Leave any existing entry alone.
        if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") != "true" ||
            Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted") return;
        string startup = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup, Environment.SpecialFolderOption.Create), "FoodHub Screens.cmd");
        if (File.Exists(startup)) throw new InvalidOperationException("Hosted fixture unexpectedly contains an existing relay Startup entry.");
        string fakeScript = Path.Combine(temp, "Start-Screens.ps1");
        string marker = Path.Combine(temp, "unexpected-fixture-execution.txt");
        File.WriteAllText(fakeScript, "param([string]$Root)\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'unexpected-fixture-execution.txt'), 'unexpected')");
        string command = "start \"\" /min powershell.exe -NoProfile -File \"" + fakeScript + "\" -Root \"" + root + "\"";
        // CreateNew also protects the interval between the Exists check and creation.
        using (var created = new FileStream(startup, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        using (var writer = new StreamWriter(created)) writer.Write(command);
        try
        {
            Environment.SetEnvironmentVariable("FOODHUB_SCREENS_ROOT", null);
            var found = relay.Discover();
            if (!found.Roots.Contains(root, StringComparer.OrdinalIgnoreCase) || File.Exists(marker))
                throw new Exception("The packaged locator failed to read a custom Startup entry as data.");
            Console.WriteLine("PASS  The packaged app located a custom root using only the hosted user's Startup entry; the referenced fixture script did not run.");
        }
        finally
        {
            if (File.ReadAllText(startup) == command) File.Delete(startup);
            Environment.SetEnvironmentVariable("FOODHUB_SCREENS_ROOT", root);
        }
    }

    private static void ExercisePackagedLocator(InstalledRelay relay, string root, string temp, int port)
    {
        string oldRoot = Environment.GetEnvironmentVariable("FOODHUB_SCREENS_ROOT");
        string oldLocal = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        string isolatedLocal = Path.Combine(temp, "fixture local app data");
        string second = Path.Combine(isolatedLocal, "FoodHubScreens");
        string helper = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Relais", "Find-Screens.ps1");
        byte[] original = File.ReadAllBytes(helper);
        try
        {
            Environment.SetEnvironmentVariable("FOODHUB_SCREENS_ROOT", root);
            Environment.SetEnvironmentVariable("LOCALAPPDATA", isolatedLocal);
            DiscoverHostedStartup(relay, root, temp);
            var first = relay.Discover();
            if (!first.Roots.Contains(root, StringComparer.OrdinalIgnoreCase))
                throw new Exception("The packaged locator missed the installed relay in a customized folder.");
            WriteScreen(second, "s01", port);
            File.WriteAllText(Path.Combine(second, "kit.json"), Serializer.Serialize(new { ids = new[] { "s01" }, portBase = port, kitDir = second }));
            var both = relay.Discover();
            if (!both.Roots.Contains(root, StringComparer.OrdinalIgnoreCase) || !both.Roots.Contains(second, StringComparer.OrdinalIgnoreCase))
                throw new Exception("A default and a custom installation were collapsed into one choice.");
            File.AppendAllText(helper, "\r\n# changed copy in the disposable package\r\n");
            Refused(() => relay.Discover(), "A modified discovery script was accepted.");
        }
        finally
        {
            File.WriteAllBytes(helper, original);
            Environment.SetEnvironmentVariable("FOODHUB_SCREENS_ROOT", oldRoot);
            Environment.SetEnvironmentVariable("LOCALAPPDATA", oldLocal);
        }
        Console.WriteLine("PASS  Packaged PowerShell discovery found custom and default installations separately; a modified disposable copy was refused.");
    }

    public static void RunRelay(string temp)
    {
        string root = Path.Combine(temp, "installed relay"), first = Path.Combine(root, "s01", "profile"),
            second = Path.Combine(root, "s02", "profile"), otherProfile = Path.Combine(temp, "unrelated test profile");
        var relay = new InstalledRelay();
        int basePort;
        do { basePort = FixturePort(); } while (basePort > 65000);
        int otherPort = FixturePort();
        while (otherPort == basePort || otherPort == basePort + 1) otherPort = FixturePort();
        WriteScreen(root, "s01", basePort);
        WriteScreen(root, "s02", basePort + 1);
        File.WriteAllText(Path.Combine(root, "kit.json"), Serializer.Serialize(new { ids = new[] { "s01", "s02" }, portBase = basePort, kitDir = root }));
        ExercisePackagedLocator(relay, root, temp, basePort);
        List<RelayScreen> screens = relay.ListScreens(root);
        var target = screens.Single(s => s.Id == "s01");
        var neighbor = screens.Single(s => s.Id == "s02");
        if (screens.Count != 2 || target.Name != neighbor.Name || neighbor.Provider != "doordash" || target.Port != basePort)
            throw new Exception("The manifest did not preserve two distinct IDs with the same screen name.");

        using (var site = new LocalSite())
        {
            var entry = new Uri(site.Site, "restaurant");
            try
            {
                // The second browser deliberately uses another debugging port. Both are disposable test profiles.
                StartFixtureChrome(first, basePort, entry);
                StartFixtureChrome(second, otherPort, entry);
                // Another profile has the port saved for s02. Neither a port nor a profile alone identifies an installation.
                StartFixtureChrome(otherProfile, neighbor.Port, entry);
                WaitFor(() => site.SignIns == 3 && Windows(Roots("chrome", first)).Length == 1 &&
                    Windows(Roots("chrome", second)).Length == 1 && Windows(Roots("chrome", otherProfile)).Length == 1,
                    "The fixture windows failed to start.");
                int pid = Roots("chrome", first).Single();
                var window = Windows(new[] { pid }).Single();
                var foreign = Windows(Roots("chrome", second)).Single();
                var wrongProfile = Windows(Roots("chrome", otherProfile)).Single();
                ShowWindowAsync(window, 6); ShowWindowAsync(foreign, 6); ShowWindowAsync(wrongProfile, 6);
                WaitFor(() => IsIconic(window) && IsIconic(foreign) && IsIconic(wrongProfile), "The test windows could not be minimized.");

                Refused(() => relay.Activate(root, neighbor), "A matching profile with the wrong port was accepted.");
                Refused(() => relay.Activate(root, new RelayScreen("s03", target.Name, target.Provider, target.Port)),
                    "A saved row with no installed slot was accepted.");
                string config = Path.Combine(root, target.Id, "screen.json");
                string original = File.ReadAllText(config);
                File.WriteAllText(config, original.Replace("Cuisine fictive", "Autre cuisine"));
                Refused(() => relay.Activate(root, target), "A reassigned screen was activated using its outdated selection.");
                File.WriteAllText(config, original);
                if (!IsIconic(window) || !IsIconic(foreign) || !IsIconic(wrongProfile)) throw new Exception("An unmatched screen restored another window.");
                relay.Activate(root, target);
                WaitFor(() => !IsIconic(window), "The selected relay window was not restored.");
                if (!IsIconic(foreign) || !IsIconic(wrongProfile) || Windows(new[] { pid }).Single() != window || site.SignIns != 3)
                    throw new Exception("Activating the relay navigated, opened another window or restored another profile.");

                StartFixtureChrome(first, basePort, entry);
                WaitFor(() => Windows(new[] { pid }).Length == 2 && site.SignIns == 4, "Could not set up two candidate windows.");
                var ambiguous = Windows(new[] { pid });
                foreach (IntPtr handle in ambiguous) ShowWindowAsync(handle, 6);
                WaitFor(() => ambiguous.All(IsIconic), "Could not minimize the ambiguous fixture.");
                Refused(() => relay.Activate(root, target), "The relay guessed between two open windows.");
                if (!ambiguous.All(IsIconic) || !IsIconic(foreign) || !IsIconic(wrongProfile) || site.SignIns != 4) throw new Exception("An ambiguous request changed the active window.");
                StopFixtureChrome(first);
                Refused(() => relay.Activate(root, target), "The relay launched a stopped restaurant browser.");
                if (Roots("chrome", first).Length != 0 || !IsIconic(foreign) || !IsIconic(wrongProfile) || site.SignIns != 4) throw new Exception("A stopped screen was replaced or another session activated.");
                Console.WriteLine("PASS  The exact installed Chrome profile and port restored the same window without navigation; wrong-port, missing, ambiguous and stopped screens left neighboring windows alone.");
            }
            finally { StopFixtureChrome(first); StopFixtureChrome(second); StopFixtureChrome(otherProfile); }
        }
    }
}
