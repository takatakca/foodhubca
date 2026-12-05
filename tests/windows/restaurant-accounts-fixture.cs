using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using FoodHub.Accounts;

// Separate test executable. The installed application has no test switches and receives no fixture configuration.
internal static partial class RestaurantAccountsFixture
{
    private sealed class Launch
    {
        public string Browser;
        public string Profile;
        public Uri Portal;
    }

    private sealed class RecordingBrowser : IAccountBrowser
    {
        public readonly List<Launch> Attempts = new List<Launch>();
        public readonly HashSet<string> OpenProfiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        public string Choose(string provider) { return provider == "ubereats" ? "chrome" : "edge"; }

        public OpenResult Open(string browser, string profileDir, Uri portal)
        {
            Attempts.Add(new Launch { Browser = browser, Profile = Path.GetFullPath(profileDir), Portal = portal });
            return OpenProfiles.Add(profileDir) ? OpenResult.Opened : OpenResult.AlreadyOpen;
        }
    }

    private static void Check(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static T Get<T>(Control form, string name) where T : Control
    {
        var found = form.Controls.Find(name, true);
        Check(found.Length == 1 && found[0] is T, "Control missing or ambiguous: " + name);
        return (T)found[0];
    }

    private static IEnumerable<Control> Descendants(Control root)
    {
        foreach (Control child in root.Controls)
        {
            yield return child;
            foreach (var nested in Descendants(child)) yield return nested;
        }
    }

    private static void Click(Button button)
    {
        Check(button.Enabled && button.Visible, "Expected enabled button: " + button.Name);
        button.PerformClick();
        Application.DoEvents();
    }

    private static void AddInForm(AccountsForm form, string name, int provider)
    {
        Get<TextBox>(form, "NicknameInput").Text = name;
        Get<ComboBox>(form, "ProviderSelect").SelectedIndex = provider;
        Click(Get<Button>(form, "AddAccountButton"));
    }

    private static void SelectInForm(AccountsForm form, string accountId)
    {
        var list = Get<ListView>(form, "AccountList");
        var target = list.Items.Cast<ListViewItem>().Single(item => ((MerchantAccount)item.Tag).Id == accountId);
        foreach (ListViewItem item in list.SelectedItems.Cast<ListViewItem>().ToList()) item.Selected = false;
        target.Selected = true;
        target.Focused = true;
        list.Select();
        Application.DoEvents();
    }

    private static string LegacyRoot(string temp) { return Path.Combine(temp, "prior Windows relay"); }

    private static void Seed(string temp)
    {
        var accounts = Path.Combine(temp, "managed accounts");
        var oldRoot = LegacyRoot(temp);
        var legacyProfile = Path.Combine(oldRoot, "s01", "profile");
        Directory.CreateDirectory(legacyProfile);
        File.WriteAllText(Path.Combine(legacyProfile, "profile-marker.txt"), "existing-relay-marker");
        File.WriteAllText(Path.Combine(oldRoot, "kit.json"), "{\"ids\":[\"s01\"]}");
        var browser = new RecordingBrowser();
        var service = new LocalAccounts(accounts, browser);
        var portals = new Dictionary<string, string> {
            { "ubereats", "https://merchants.ubereats.com/orders" },
            { "doordash", "https://merchant-portal.doordash.com/" },
            { "skip", "https://restaurants.skipthedishes.com/" }
        };

        // Authentication belongs to the official browser pages. The desktop form only needs an account label.
        string savedId;
        string firstProfile;
        using (var form = new AccountsForm(service))
        {
            form.Show();
            Application.DoEvents();
            Check(form.Visible, "Merchant account form is not visible.");
            Check(browser.Attempts.Count == 0, "Starting the form must not launch a provider.");
            var inputs = Descendants(form).OfType<TextBox>().Where(input => input.Visible).ToList();
            Check(inputs.Count == 1 && inputs[0].Name == "NicknameInput" && !inputs[0].UseSystemPasswordChar,
                "The sign-in launcher must not ask the user for credentials.");
            Check(Get<ComboBox>(form, "ProviderSelect").DropDownStyle == ComboBoxStyle.DropDownList,
                "The provider selection must be limited to official providers.");
            Check(Get<ListView>(form, "AccountList").Items.Count == 0, "Expected a fresh account list.");
            Check(!Get<Button>(form, "OpenAccountButton").Enabled, "An account must be selected before opening.");

            AddInForm(form, "Atlas", 0);
            AddInForm(form, "Atlas", 1);
            AddInForm(form, "Atlas", 2);
            AddInForm(form, "Boreal", 0);
            var added = service.ListAccounts();
            Check(added.Count == 4 && Get<ListView>(form, "AccountList").Items.Count == 4, "Account rows were lost.");
            Check(browser.Attempts.Count == 4, "Adding an account must open the chosen provider exactly once.");
            var providers = new[] { "ubereats", "doordash", "skip", "ubereats" };
            for (int i = 0; i < providers.Length; i++)
            {
                var launch = browser.Attempts[i];
                string expectedBrowser = providers[i] == "ubereats" ? "chrome" : "edge";
                Check(launch.Browser == expectedBrowser && launch.Portal.AbsoluteUri == portals[providers[i]], "Wrong browser or official portal.");
                Check(launch.Profile.StartsWith(Path.GetFullPath(accounts) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase),
                    "A browser profile escaped the merchant application folder.");
            }
            Check(browser.Attempts.Select(a => a.Profile).Distinct(StringComparer.OrdinalIgnoreCase).Count() == 4,
                "Two restaurants or providers share a browser profile.");
            savedId = added.Single(a => a.Nickname == "Atlas" && a.Provider == "ubereats").Id;
            var duplicate = service.Add("  atLas  ", "ubereats");
            Check(duplicate.Id == savedId && service.ListAccounts().Count == 4, "A second spelling created a second account.");
            firstProfile = browser.Attempts[0].Profile;
            Directory.CreateDirectory(firstProfile);
            File.WriteAllText(Path.Combine(firstProfile, "session-marker.txt"), "synthetic-browser-storage");
            SelectInForm(form, savedId);
            Click(Get<Button>(form, "OpenAccountButton"));
            Check(browser.Attempts.Count == 5 && browser.Attempts[4].Profile == firstProfile && browser.OpenProfiles.Count == 4,
                "Reopening a running restaurant did not reuse its profile.");
            Check(Get<Label>(form, "StatusMessage").Text.Length > 0, "The form did not communicate the launch result.");
            form.Close();
            Application.DoEvents();
        }
        Console.WriteLine("PASS  Native window actions opened four official provider destinations with four isolated profile paths.");

        File.WriteAllLines(Path.Combine(temp, "expected-restore.txt"), new[] { savedId, firstProfile });
    }

    private static void Reopen(string temp)
    {
        var accounts = Path.Combine(temp, "managed accounts");
        var oldRoot = LegacyRoot(temp);
        var saved = File.ReadAllLines(Path.Combine(temp, "expected-restore.txt"));
        var savedId = saved[0];
        var firstProfile = saved[1];
        var afterRestart = new RecordingBrowser();
        var restored = new LocalAccounts(accounts, afterRestart);
        using (var form = new AccountsForm(restored))
        {
            form.Show();
            Application.DoEvents();
            Check(Get<ListView>(form, "AccountList").Items.Count == 4 && afterRestart.Attempts.Count == 0,
                "Restart lost accounts or opened a website without a user action.");
            SelectInForm(form, savedId);
            Click(Get<Button>(form, "OpenAccountButton"));
            var reopened = afterRestart.Attempts.Single();
            Check(reopened.Profile == firstProfile && reopened.Portal.AbsoluteUri == "https://merchants.ubereats.com/orders", "Restart redirected the account.");
            Check(File.ReadAllText(Path.Combine(reopened.Profile, "session-marker.txt")) == "synthetic-browser-storage",
                "Reopening discarded the browser profile.");
            form.Close();
        }

        int attempts = afterRestart.Attempts.Count;
        bool invalidProviderRefused = false;
        try { restored.Add("Atlas", "unsupported"); }
        catch (Exception) { invalidProviderRefused = true; }
        Check(invalidProviderRefused && restored.ListAccounts().Count == 4 && afterRestart.Attempts.Count == attempts,
            "An unsupported provider was accepted.");
        Check(Directory.GetFiles(oldRoot, "*", SearchOption.AllDirectories).Length == 2 &&
            File.ReadAllText(Path.Combine(oldRoot, "kit.json")) == "{\"ids\":[\"s01\"]}" &&
            File.ReadAllText(Path.Combine(oldRoot, "s01", "profile", "profile-marker.txt")) == "existing-relay-marker",
            "The existing installed relay was modified.");
        Console.WriteLine("PASS  Saved accounts and synthetic profile state survived restart; the prior relay was untouched.");
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Environment.SetEnvironmentVariable("FOODHUB_SCREENS_ROOT", LegacyRoot(args[1]));
            if (args[0] == "seed") Seed(args[1]);
            else if (args[0] == "reopen") Reopen(args[1]);
            else if (args[0] == "relay-form") RunRelayForm(args[1]);
            else if (args[0] == "relay-native") NativeAccountBrowserFixture.RunRelay(args[1]);
            else if (args[0] == "native") NativeAccountBrowserFixture.Run(args[1]);
            else throw new ArgumentException("Unknown fixture action.");
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }
}
