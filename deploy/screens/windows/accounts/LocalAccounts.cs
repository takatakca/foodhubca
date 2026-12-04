using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace FoodHub.Accounts
{
    public sealed class MerchantAccount
    {
        public string Id { get; set; }
        public string Nickname { get; set; }
        public string Provider { get; set; }
    }

    public enum OpenResult { Opened, AlreadyOpen }

    public interface IAccountService
    {
        List<MerchantAccount> ListAccounts();
        MerchantAccount Add(string nickname, string provider);
        OpenResult Open(MerchantAccount account);
    }

    public interface IAccountBrowser
    {
        string Choose(string provider);
        OpenResult Open(string browser, string profileDir, Uri portal);
    }

    public static class Providers
    {
        public static string Label(string provider)
        {
            switch (provider)
            {
                case "ubereats": return "Uber Eats";
                case "doordash": return "DoorDash";
                case "skip": return "Skip";
                default: throw new ArgumentException("Choisissez Uber Eats, DoorDash ou Skip.");
            }
        }

        public static Uri Entry(string provider)
        {
            switch (provider)
            {
                case "ubereats": return new Uri("https://merchants.ubereats.com/orders");
                case "doordash": return new Uri("https://merchant-portal.doordash.com/");
                case "skip": return new Uri("https://restaurants.skipthedishes.com/");
                default: throw new ArgumentException("Plateforme inconnue.");
            }
        }
    }

    public sealed class LocalAccounts : IAccountService
    {
        private readonly string root;
        private readonly IAccountBrowser browser;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 8192 };

        public LocalAccounts() : this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "FoodHub", "MerchantAccounts"), new WindowsAccountBrowser()) { }

        public LocalAccounts(string root, IAccountBrowser browser)
        {
            if (String.IsNullOrWhiteSpace(root) || browser == null) throw new ArgumentException("Dossier de comptes indisponible.");
            this.root = Path.GetFullPath(root);
            this.browser = browser;
        }

        // Use the same per-user lock across launcher instances, including for the check and start of the browser.
        private FileStream Lock()
        {
            CheckPath(root);
            Directory.CreateDirectory(root);
            string filename = Path.Combine(root, "accounts.lock");
            CheckPath(filename);
            for (int attempt = 0; ; attempt++)
            {
                try { return new FileStream(filename, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
                catch (IOException)
                {
                    if (attempt >= 50) throw new InvalidOperationException("Une autre fenêtre de Food Hub ouvre un compte. Réessayez dans un instant.");
                    Thread.Sleep(100);
                }
            }
        }

        private static void CheckPath(string path)
        {
            try
            {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("Ce dossier contient un lien de redirection. Utilisez un dossier local de Food Hub.");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }

        private static string CheckName(string name)
        {
            name = (name ?? "").Trim();
            if (name.Length == 0 || name.Length > 80 || Array.Exists(name.ToCharArray(), Char.IsControl))
                throw new ArgumentException("Entrez un nom de restaurant de 1 à 80 caractères sur une seule ligne.");
            return name;
        }

        private static bool ValidId(string id)
        {
            Guid value;
            return Guid.TryParseExact(id, "N", out value) && String.Equals(id, value.ToString("N"), StringComparison.Ordinal);
        }

        private static string ReadSmallFile(string filename)
        {
            CheckPath(filename);
            if (new FileInfo(filename).Length > 8192) throw new InvalidOperationException("Le fichier du compte local est illisible.");
            return File.ReadAllText(filename, Encoding.UTF8);
        }

        private static void SaveNew(string filename, string contents)
        {
            // Publish complete files only. An interrupted write leaves at most an unreferenced temporary file.
            string temp = Path.Combine(Path.GetDirectoryName(filename), Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (FileStream stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                using (StreamWriter writer = new StreamWriter(stream, new UTF8Encoding(false))) writer.Write(contents);
                File.Move(temp, filename);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        private MerchantAccount ReadAccount(string id)
        {
            if (!ValidId(id)) throw new InvalidOperationException("Sélectionnez un compte enregistré sur ce PC.");
            string directory = Path.Combine(root, id);
            CheckPath(directory);
            string filename = Path.Combine(directory, "account.json");
            if (!File.Exists(filename)) throw new InvalidOperationException("Le compte sélectionné est introuvable. Rouvrez la liste.");
            MerchantAccount item = json.Deserialize<MerchantAccount>(ReadSmallFile(filename));
            if (item == null || item.Id != id) throw new InvalidOperationException("Le compte local est illisible.");
            item.Nickname = CheckName(item.Nickname);
            Providers.Entry(item.Provider);
            return item;
        }

        private List<MerchantAccount> LoadAccounts()
        {
            List<MerchantAccount> items = new List<MerchantAccount>();
            foreach (string directory in Directory.EnumerateDirectories(root))
            {
                string id = Path.GetFileName(directory);
                if (!ValidId(id)) continue;
                CheckPath(directory);
                if (File.Exists(Path.Combine(directory, "account.json"))) items.Add(ReadAccount(id));
            }
            items.Sort(delegate(MerchantAccount a, MerchantAccount b) {
                int name = StringComparer.CurrentCultureIgnoreCase.Compare(a.Nickname, b.Nickname);
                return name != 0 ? name : String.CompareOrdinal(a.Provider, b.Provider);
            });
            return items;
        }

        public List<MerchantAccount> ListAccounts()
        {
            using (Lock()) return LoadAccounts();
        }

        public MerchantAccount Add(string nickname, string provider)
        {
            nickname = CheckName(nickname);
            Providers.Entry(provider);
            using (Lock())
            {
                foreach (MerchantAccount item in LoadAccounts())
                {
                    if (item.Provider == provider && String.Equals(item.Nickname, nickname, StringComparison.OrdinalIgnoreCase)) return item;
                }
                MerchantAccount created = new MerchantAccount { Id = Guid.NewGuid().ToString("N"), Nickname = nickname, Provider = provider };
                string directory = Path.Combine(root, created.Id);
                Directory.CreateDirectory(directory);
                SaveNew(Path.Combine(directory, "account.json"), json.Serialize(created));
                return created;
            }
        }

        public OpenResult Open(MerchantAccount account)
        {
            if (account == null) throw new InvalidOperationException("Sélectionnez un compte.");
            using (Lock())
            {
                MerchantAccount stored = ReadAccount(account.Id);
                string directory = Path.Combine(root, stored.Id);
                string choice = Path.Combine(directory, "browser");
                CheckPath(choice);
                string selected = File.Exists(choice) ? ReadSmallFile(choice) : browser.Choose(stored.Provider);
                if ((selected != "chrome" && selected != "edge") || (stored.Provider == "ubereats" && selected != "chrome"))
                    throw new InvalidOperationException("Le navigateur enregistré ne convient pas à cette plateforme.");
                if (!File.Exists(choice)) SaveNew(choice, selected);
                string profile = Path.Combine(directory, "profile");
                CheckPath(profile);
                Directory.CreateDirectory(profile);
                return browser.Open(selected, profile, Providers.Entry(stored.Provider));
            }
        }
    }
}
