using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace FoodHub.Accounts
{
    public sealed class RelayScreen
    {
        public string Id { get; private set; }
        public string Name { get; private set; }
        public string Provider { get; private set; }
        public int Port { get; private set; }
        internal string InstalledRoot { get; set; }

        public RelayScreen(string id, string name, string provider, int port)
        {
            Id = id;
            Name = name;
            Provider = provider;
            Port = port;
        }
    }

    public sealed class RelayDiscovery
    {
        public bool Complete { get; private set; }
        public List<string> Roots { get; private set; }

        public RelayDiscovery(bool complete, List<string> roots)
        {
            Complete = complete;
            Roots = roots;
        }
    }

    public interface IInstalledRelay
    {
        string DefaultRoot { get; }
        RelayDiscovery Discover();
        List<RelayScreen> ListScreens(string root);
        void Activate(string root, RelayScreen selected);
    }

    public sealed class InstalledRelay : IInstalledRelay
    {
        private const string InvalidInventory = "Le relevé du relais est incomplet ou incohérent. Vérifiez le dossier avec le kit de diagnostic Food Hub.";
        private static readonly Regex SlotId = new Regex(@"\A[A-Za-z][A-Za-z0-9_-]{1,63}\z");
        private static readonly StringComparer WindowsPath = StringComparer.OrdinalIgnoreCase;

        public string DefaultRoot
        {
            get
            {
                string configured = Environment.GetEnvironmentVariable("FOODHUB_SCREENS_ROOT");
                return String.IsNullOrWhiteSpace(configured)
                    ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FoodHubScreens") : configured;
            }
        }

        private const string DiscoveryUnavailable = "La recherche automatique est indisponible. Choisissez le dossier du relais ou ouvrez Relais\\Find-Screens.cmd dans le ZIP extrait.";
        private const string LocatorMissing = "Le localisateur du programme est absent ou modifié. Extrayez de nouveau tout le ZIP Food Hub, puis relancez la recherche.";

        // Verify the package's own scripts against the executable and keep them read-locked while PowerShell uses them.
        // The locator reads startup entries as data and never executes a script named in a scheduled task or shortcut.
        private static FileStream VerifiedScript(string folder, string name)
        {
            string file = Path.Combine(folder, name);
            CheckEntry(file, false);
            FileStream stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read);
            try
            {
                using (Stream expected = typeof(InstalledRelay).Assembly.GetManifestResourceStream("FoodHub." + name))
                using (var hash = SHA256.Create())
                {
                    if (expected == null || stream.Length != expected.Length ||
                        !hash.ComputeHash(expected).SequenceEqual(hash.ComputeHash(stream))) throw new InvalidOperationException(LocatorMissing);
                }
                return stream;
            }
            catch { stream.Dispose(); throw; }
        }

        private static string RunLocator()
        {
            string folder = LocalRoot(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Relais"));
            string engine = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0");
            var start = new ProcessStartInfo(Path.Combine(engine, "powershell.exe")) {
                WorkingDirectory = folder, CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8, RedirectStandardError = true,
                // Constant command and local file name. Execution policy stays in effect on the extracted scripts.
                Arguments = "-NoLogo -NoProfile -NonInteractive -Command \"[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); & '.\\Find-Screens.ps1' -AsJson; if (-not $?) { exit 1 }\""
            };
            start.EnvironmentVariables["PSModulePath"] = Path.Combine(engine, "Modules");
            using (VerifiedScript(folder, "Find-Screens.ps1"))
            using (VerifiedScript(folder, "Screens-Common.ps1"))
            using (var child = Process.Start(start))
            {
                var output = child.StandardOutput.ReadToEndAsync();
                var error = child.StandardError.ReadToEndAsync();
                if (!child.WaitForExit(20000))
                {
                    try { child.Kill(); } catch (InvalidOperationException) { }
                    throw new InvalidOperationException(DiscoveryUnavailable);
                }
                if (child.ExitCode != 0 || !Task.WaitAll(new Task[] { output, error }, 2000)) throw new InvalidOperationException(DiscoveryUnavailable);
                return output.Result;
            }
        }

        public RelayDiscovery Discover()
        {
            try
            {
                var serializer = new JavaScriptSerializer { MaxJsonLength = 262144, RecursionLimit = 16 };
                var scan = serializer.DeserializeObject(RunLocator()) as Dictionary<string, object>;
                if (scan == null) throw new InvalidOperationException(DiscoveryUnavailable);
                object full, rows;
                if (!scan.TryGetValue("complete", out full) || !(full is bool) || !scan.TryGetValue("candidates", out rows) || !(rows is object[]))
                    throw new InvalidOperationException(DiscoveryUnavailable);
                bool complete = (bool)full;
                var roots = new List<string>();
                foreach (var row in (object[])rows)
                {
                    var item = row as Dictionary<string, object>;
                    object path;
                    if (item == null || !item.TryGetValue("root", out path) || !(path is string)) throw new InvalidOperationException(DiscoveryUnavailable);
                    try
                    {
                        // A task's directory can outlive its screens. Only present complete, current inventories.
                        var screens = ListScreens((string)path);
                        if (screens.Count > 0 && !roots.Contains(screens[0].InstalledRoot, WindowsPath)) roots.Add(screens[0].InstalledRoot);
                        else complete = false;
                    }
                    catch (InvalidOperationException) { complete = false; }
                }
                return new RelayDiscovery(complete, roots);
            }
            catch (FileNotFoundException) { throw new InvalidOperationException(LocatorMissing); }
            catch (DirectoryNotFoundException) { throw new InvalidOperationException(LocatorMissing); }
            catch (IOException) { throw new InvalidOperationException(DiscoveryUnavailable); }
            catch (UnauthorizedAccessException) { throw new InvalidOperationException(DiscoveryUnavailable); }
            catch (Win32Exception) { throw new InvalidOperationException(DiscoveryUnavailable); }
            catch (ArgumentException) { throw new InvalidOperationException(DiscoveryUnavailable); }
            catch (SecurityException) { throw new InvalidOperationException(DiscoveryUnavailable); }
        }

        private static string LocalRoot(string raw)
        {
            if (String.IsNullOrWhiteSpace(raw) || !Regex.IsMatch(raw, @"\A[A-Za-z]:[\\/]") ||
                raw.IndexOf(':', 2) >= 0 || raw.Split('\\', '/').Any(c => c == "." || c == ".."))
                throw new InvalidOperationException("Choisissez le dossier local du relais sur ce PC.");
            string root = Path.GetFullPath(raw);
            string drive = Path.GetPathRoot(root);
            if (WindowsPath.Equals(drive, root) || new DriveInfo(drive).DriveType == DriveType.Network)
                throw new InvalidOperationException("Choisissez le dossier du relais sur un disque local du PC.");
            root = root.TrimEnd('\\');
            // Check each ancestor before entering it, including when a local junction points at a share.
            var ancestors = new Stack<string>();
            for (DirectoryInfo dir = new DirectoryInfo(root); dir != null; dir = dir.Parent) ancestors.Push(dir.FullName);
            foreach (string entry in ancestors) CheckEntry(entry, true);
            return root;
        }

        private static void CheckEntry(string path, bool directory)
        {
            var attrs = File.GetAttributes(path);
            if ((attrs & FileAttributes.ReparsePoint) != 0 || ((attrs & FileAttributes.Directory) != 0) != directory)
                throw new InvalidOperationException("Ce dossier du relais contient une redirection ou un fichier inattendu. Choisissez son emplacement local d’origine.");
        }

        private static Dictionary<string, object> ReadObject(string file)
        {
            CheckEntry(file, false);
            using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (stream.Length > 65536) throw new InvalidOperationException(InvalidInventory);
                using (var reader = new StreamReader(stream, true))
                {
                    var serializer = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 16 };
                    Dictionary<string, object> record;
                    try { record = serializer.DeserializeObject(reader.ReadToEnd()) as Dictionary<string, object>; }
                    catch (InvalidOperationException) { throw new InvalidOperationException(InvalidInventory); }
                    if (record == null) throw new InvalidOperationException(InvalidInventory);
                    return record;
                }
            }
        }

        private static object Field(Dictionary<string, object> record, string key)
        {
            object value;
            if (!record.TryGetValue(key, out value)) throw new InvalidOperationException(InvalidInventory);
            return value;
        }

        private static List<RelayScreen> ReadInventory(string root)
        {
            var kit = ReadObject(Path.Combine(root, "kit.json"));
            var ids = Field(kit, "ids") as object[];
            object baseValue = Field(kit, "portBase");
            if (ids == null || ids.Length > 99 || !(baseValue is int)) throw new InvalidOperationException(InvalidInventory);
            int firstPort = (int)baseValue;
            if (firstPort < 1024 || firstPort > 65000) throw new InvalidOperationException(InvalidInventory);
            var unique = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var screens = new List<RelayScreen>();
            for (int index = 0; index < ids.Length; index++)
            {
                string id = ids[index] as string;
                if (id == null || !SlotId.IsMatch(id) || !unique.Add(id)) throw new InvalidOperationException(InvalidInventory);
                string dir = Path.Combine(root, id);
                CheckEntry(dir, true);
                var config = ReadObject(Path.Combine(dir, "screen.json"));
                string profile = Path.Combine(dir, "profile");
                string name = Field(config, "name") as string;
                string provider = Field(config, "platform") as string;
                object port = Field(config, "port");
                int expectedPort = firstPort + index;
                if ((Field(config, "id") as string) != id || (Field(config, "mode") as string) != "web" ||
                    String.IsNullOrWhiteSpace(name) || name.Length > 60 || name.Any(Char.IsControl) ||
                    (provider != "uber" && provider != "skip" && provider != "doordash") ||
                    !WindowsPath.Equals(Field(config, "profileDir") as string, profile) ||
                    !(port is int) || (int)port != expectedPort ||
                    (Field(config, "cdpUrl") as string) != "http://127.0.0.1:" + expectedPort.ToString(CultureInfo.InvariantCulture))
                    throw new InvalidOperationException(InvalidInventory);
                CheckEntry(profile, true);
                screens.Add(new RelayScreen(id, name, provider == "uber" ? "ubereats" : provider, expectedPort) { InstalledRoot = root });
            }
            return screens;
        }

        public List<RelayScreen> ListScreens(string root)
        {
            try { return ReadInventory(LocalRoot(root)); }
            catch (FileNotFoundException) { throw new InvalidOperationException("Installation introuvable ou incomplète. Choisissez le dossier du relais qui contient kit.json et ses écrans."); }
            catch (DirectoryNotFoundException) { throw new InvalidOperationException("Installation introuvable ou incomplète. Choisissez le dossier du relais qui contient kit.json et ses écrans."); }
            catch (UnauthorizedAccessException) { throw new InvalidOperationException("Ce dossier est inaccessible. Utilisez la session Windows du restaurant."); }
            catch (SecurityException) { throw new InvalidOperationException("Windows refuse l’accès à ce dossier du relais."); }
            catch (IOException) { throw new InvalidOperationException("Impossible de lire le relais. Vérifiez le dossier du PC puis actualisez."); }
            catch (ArgumentException) { throw new InvalidOperationException(InvalidInventory); }
            catch (NotSupportedException) { throw new InvalidOperationException(InvalidInventory); }
        }

        public void Activate(string root, RelayScreen selected)
        {
            var current = ListScreens(root).SingleOrDefault(s => selected != null && s.Id == selected.Id);
            if (current == null || !WindowsPath.Equals(current.InstalledRoot, selected.InstalledRoot) ||
                current.Name != selected.Name || current.Port != selected.Port || current.Provider != selected.Provider)
                throw new InvalidOperationException("La configuration de cet écran a changé. Actualisez la liste et choisissez de nouveau l’écran.");
            WindowsAccountBrowser.ActivateRelay(Path.Combine(current.InstalledRoot, current.Id, "profile"), current.Port);
        }
    }
}
