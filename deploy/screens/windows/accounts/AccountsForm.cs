using System;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace FoodHub.Accounts
{
    public sealed class AccountsForm : Form
    {
        private readonly IAccountService service;
        private RelayPanel relayPanel;
        private readonly ListView accounts = new ListView();
        private readonly TextBox nickname = new TextBox();
        private readonly ComboBox provider = new ComboBox();
        private readonly Button add = new Button();
        private readonly Button open = new Button();
        private readonly StatusLabel status = new StatusLabel();
        private readonly string[] providerKeys = { "ubereats", "doordash", "skip" };
        private static readonly Color Navy = Color.FromArgb(6, 13, 31);
        private static readonly Color Brand = Color.FromArgb(21, 101, 216);
        private static readonly Color Ink = Color.FromArgb(20, 37, 58);
        private static readonly Color Secondary = Color.FromArgb(57, 76, 96);

        public AccountsForm(IAccountService accountService) : this(accountService, new InstalledRelay()) { }

        public AccountsForm(IAccountService accountService, IInstalledRelay installedRelay)
        {
            if (accountService == null) throw new ArgumentNullException("accountService");
            if (installedRelay == null) throw new ArgumentNullException("installedRelay");
            service = accountService;
            Text = "Food Hub · Comptes restaurants";
            AccessibleName = Text;
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            Font = new Font("Segoe UI", 10F);
            ClientSize = new Size(820, 660);
            MinimumSize = new Size(600, 520);
            StartPosition = FormStartPosition.CenterScreen;
            ShowIcon = false;
            BackColor = SystemColors.Window;
            ForeColor = ColorFor(Ink, SystemColors.WindowText);

            var layout = Stack();
            layout.Dock = DockStyle.Fill;
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            Controls.Add(layout);

            var heading = Stack();
            heading.BackColor = ColorFor(Navy, SystemColors.Control);
            heading.Padding = new Padding(24, 14, 24, 16);
            heading.Controls.Add(Caption("FOOD HUB", 9, FontStyle.Bold, ColorFor(Color.FromArgb(41, 195, 255), SystemColors.ControlText)));
            heading.Controls.Add(Caption("Comptes restaurants", 23, FontStyle.Bold, ColorFor(Color.White, SystemColors.ControlText)));
            layout.Controls.Add(heading, 0, 0);

            var viewport = new Panel { Dock = DockStyle.Fill, AutoScroll = true, TabIndex = 0 };
            layout.Controls.Add(viewport, 0, 1);
            var body = Stack();
            body.Dock = DockStyle.Top;
            body.Padding = new Padding(24, 14, 24, 12);
            viewport.Controls.Add(body);
            var findRelay = new Button();
            StyleButton(findRelay, "FindRelayButton", "&Retrouver mes écrans du relais");
            body.Controls.Add(findRelay);
            body.Controls.Add(Detail("Si ce PC servait déjà aux tablettes du restaurant, retrouvez la fenêtre ouverte par le relais."));
            findRelay.Click += delegate
            {
                if (relayPanel == null)
                {
                    relayPanel = new RelayPanel(installedRelay, delegate
                    {
                        relayPanel.Visible = false;
                        body.Visible = true;
                        viewport.AutoScrollPosition = Point.Empty;
                        findRelay.Focus();
                    });
                    viewport.Controls.Add(relayPanel);
                }
                body.Visible = false;
                relayPanel.Visible = true;
                viewport.AutoScrollPosition = Point.Empty;
                relayPanel.ShowScreens();
            };
            var localTitle = Caption("Mes profils locaux", 14, FontStyle.Bold, ForeColor);
            localTitle.Margin = new Padding(0, 12, 0, 0);
            body.Controls.Add(localTitle);
            accounts.Name = "AccountList";
            accounts.AccessibleName = "Mes profils locaux";
            accounts.View = View.Details;
            accounts.FullRowSelect = true;
            accounts.MultiSelect = false;
            accounts.HideSelection = false;
            accounts.HeaderStyle = ColumnHeaderStyle.Nonclickable;
            accounts.Dock = DockStyle.Fill;
            accounts.Height = 136;
            accounts.Margin = new Padding(0, 6, 0, 0);
            accounts.Columns.Add("Restaurant ou succursale", 350);
            accounts.Columns.Add("Plateforme", 190);
            accounts.Resize += delegate
            {
                int width = Math.Max(100, accounts.ClientSize.Width - SystemInformation.VerticalScrollBarWidth - 2);
                accounts.Columns[0].Width = width * 2 / 3;
                accounts.Columns[1].Width = width - accounts.Columns[0].Width;
            };
            accounts.SelectedIndexChanged += delegate { open.Enabled = SelectedAccount() != null; };
            accounts.DoubleClick += delegate { OpenSelected(); };
            accounts.KeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.KeyCode != Keys.Enter) return;
                e.SuppressKeyPress = true;
                OpenSelected();
            };
            body.Controls.Add(accounts);
            StyleButton(open, "OpenAccountButton", "&Ouvrir le portail");
            open.Enabled = false;
            open.Margin = new Padding(0, 7, 0, 0);
            open.Click += delegate { OpenSelected(); };
            body.Controls.Add(open);

            var section = Caption("Ajouter un compte", 14, FontStyle.Bold, ForeColor);
            section.Margin = new Padding(0, 16, 0, 2);
            body.Controls.Add(section);
            body.Controls.Add(Detail("Choisissez un nom que votre équipe reconnaîtra. Saisissez votre mot de passe et votre code de vérification sur la page officielle de la plateforme."));
            var entry = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoSize = true, Margin = new Padding(0, 8, 0, 0) };
            entry.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 62));
            entry.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 38));
            entry.Controls.Add(Detail("Restaurant ou succursale"), 0, 0);
            entry.Controls.Add(Detail("Plateforme"), 1, 0);
            nickname.Name = "NicknameInput";
            nickname.AccessibleName = "Restaurant ou succursale";
            nickname.MaxLength = 80;
            nickname.Dock = DockStyle.Fill;
            nickname.Margin = new Padding(0, 2, 12, 0);
            nickname.TextChanged += delegate { add.Enabled = !String.IsNullOrWhiteSpace(nickname.Text); };
            entry.Controls.Add(nickname, 0, 1);
            provider.Name = "ProviderSelect";
            provider.AccessibleName = "Plateforme";
            provider.DropDownStyle = ComboBoxStyle.DropDownList;
            provider.Dock = DockStyle.Fill;
            provider.Margin = new Padding(0, 2, 0, 0);
            foreach (string key in providerKeys) provider.Items.Add(Providers.Label(key));
            provider.SelectedIndex = 0;
            entry.Controls.Add(provider, 1, 1);
            var browserHint = Detail("Google Chrome est requis pour Uber Eats.");
            browserHint.Margin = new Padding(0, 3, 0, 0);
            entry.Controls.Add(browserHint, 0, 2);
            entry.SetColumnSpan(browserHint, 2);
            provider.SelectedIndexChanged += delegate
            {
                browserHint.Visible = provider.SelectedIndex != 1;
                browserHint.Text = provider.SelectedIndex == 2
                    ? "Les commandes Skip se consultent dans l’application Skip Partner Live Orders."
                    : "Google Chrome est requis pour Uber Eats.";
            };
            body.Controls.Add(entry);
            StyleButton(add, "AddAccountButton", "&Ajouter et ouvrir");
            add.Margin = new Padding(0, 7, 0, 0);
            add.Enabled = false;
            add.Click += delegate { AddAndOpen(); };
            body.Controls.Add(add);

            status.Name = "StatusMessage";
            status.AccessibleRole = AccessibleRole.StatusBar;
            status.AutoSize = true;
            status.Dock = DockStyle.Fill;
            status.Margin = new Padding(0, 12, 0, 0);
            body.Controls.Add(status);

            try
            {
                LoadAccounts(null);
                Report(accounts.Items.Count == 0 ? "Aucun profil local enregistré sur ce PC." : "Sélectionnez un compte pour retrouver son portail sur ce PC.", false);
            }
            catch (Exception ex) { ReportError("Lecture des comptes impossible.", ex); }
            Shown += delegate { if (accounts.Items.Count == 0) findRelay.Focus(); else accounts.Focus(); };
        }

        private static Color ColorFor(Color normal, Color highContrast)
        {
            return SystemInformation.HighContrast ? highContrast : normal;
        }

        private static TableLayoutPanel Stack()
        {
            var panel = new TableLayoutPanel { AutoSize = true, ColumnCount = 1, Dock = DockStyle.Fill, Margin = Padding.Empty };
            panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            return panel;
        }

        private static Label Caption(string text, float points, FontStyle style, Color color)
        {
            return new Label { Text = text, AutoSize = true, Dock = DockStyle.Fill, Margin = Padding.Empty, ForeColor = color, Font = new Font("Segoe UI", points, style) };
        }

        private static Label Detail(string text)
        {
            return Caption(text, 10, FontStyle.Regular, ColorFor(Secondary, SystemColors.WindowText));
        }

        private static void StyleButton(Button button, string name, string title)
        {
            button.Name = name;
            button.Text = title;
            button.AccessibleName = title.Replace("&", "");
            button.Anchor = AnchorStyles.Left;
            button.AutoSize = true;
            button.Padding = new Padding(10, 3, 10, 3);
            button.FlatStyle = SystemInformation.HighContrast ? FlatStyle.System : FlatStyle.Flat;
            button.FlatAppearance.BorderSize = 1;
            button.FlatAppearance.BorderColor = Brand;
            button.BackColor = ColorFor(Brand, SystemColors.Control);
            button.ForeColor = ColorFor(Color.White, SystemColors.ControlText);
        }

        private MerchantAccount SelectedAccount()
        {
            return accounts.SelectedItems.Count == 1 ? (MerchantAccount)accounts.SelectedItems[0].Tag : null;
        }

        private void LoadAccounts(string selectId)
        {
            List<MerchantAccount> saved = service.ListAccounts();
            accounts.BeginUpdate();
            try
            {
                accounts.Items.Clear();
                ListViewItem target = null;
                foreach (var account in saved)
                {
                    var row = new ListViewItem(account.Nickname) { Tag = account };
                    row.SubItems.Add(Providers.Label(account.Provider));
                    accounts.Items.Add(row);
                    if (account.Id == selectId || target == null) target = row;
                }
                if (target != null) { target.Selected = true; target.Focused = true; }
            }
            finally { accounts.EndUpdate(); }
            open.Enabled = SelectedAccount() != null;
        }

        private void AddAndOpen()
        {
            if (String.IsNullOrWhiteSpace(nickname.Text) || provider.SelectedIndex < 0) return;
            MerchantAccount account;
            try { account = service.Add(nickname.Text.Trim(), providerKeys[provider.SelectedIndex]); }
            catch (Exception ex) { ReportError("Ajout du compte impossible.", ex); return; }
            nickname.Clear();
            try { LoadAccounts(account.Id); }
            catch (Exception ex) { ReportError("Compte enregistré. La liste n’a pas pu être actualisée.", ex); return; }
            Launch(account);
        }

        private void OpenSelected()
        {
            var account = SelectedAccount();
            if (account != null) Launch(account);
        }

        private void Launch(MerchantAccount account)
        {
            try
            {
                var result = service.Open(account);
                string action = result == OpenResult.AlreadyOpen ? "Fenêtre déjà ouverte" : "Ouverture du portail demandée";
                Report(action + " · " + account.Nickname + ". " + VerifyRestaurant(account.Provider), false);
            }
            catch (Exception ex) { ReportError("Le compte est enregistré. Le portail n’a pas pu s’ouvrir.", ex); }
        }

        private void ReportError(string message, Exception ex)
        {
            string detail = ex is ArgumentException || ex is InvalidOperationException ? " " + ex.Message : "";
            Report(message + detail, true);
        }

        private static string VerifyRestaurant(string platform)
        {
            return platform == "skip"
                ? "Vérifiez le restaurant dans le portail Skip. Consultez ses commandes dans l’application Skip Partner Live Orders."
                : "Dans " + Providers.Label(platform) + ", vérifiez le restaurant affiché et son écran de commandes.";
        }

        private void Report(string text, bool error)
        {
            status.ForeColor = ColorFor(error ? Color.DarkRed : Secondary, SystemColors.WindowText);
            status.Publish(text);
        }

        private sealed class StatusLabel : Label
        {
            public void Publish(string text)
            {
                Text = text;
                AccessibleName = text;
                if (IsHandleCreated) AccessibilityNotifyClients(AccessibleEvents.NameChange, -1);
            }
        }

        private sealed class RelayPanel : TableLayoutPanel
        {
            private readonly IInstalledRelay relay;
            private readonly TextBox root = new TextBox();
            private readonly TableLayoutPanel folders = Stack();
            private readonly Label candidatesLabel = Detail("Installations trouvées sur ce PC");
            private readonly Button search = new Button();
            private readonly ListView screens = new ListView();
            private readonly Button activate = new Button();
            private readonly StatusLabel feedback = new StatusLabel();
            private string listedRoot;
            private int revision;
            private Task<RelayDiscovery> pending;

            public RelayPanel(IInstalledRelay installed, Action goBack)
            {
                relay = installed;
                AutoSize = true;
                ColumnCount = 1;
                ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
                Dock = DockStyle.Top;
                Padding = new Padding(24, 14, 24, 12);
                Controls.Add(Caption("Écrans du relais installé", 16, FontStyle.Bold, ColorFor(Ink, SystemColors.WindowText)));
                Controls.Add(Detail("Retrouvez l’identifiant de l’écran sur le mur des tablettes de Food Hub. Le nom et la plateforme ci-dessous datent de l’installation du relais."));
                StyleButton(search, "SearchRelayButton", "&Rechercher sur ce PC");
                search.Margin = new Padding(0, 7, 0, 0);
                search.Click += delegate { ShowScreens(); };
                Controls.Add(search);
                candidatesLabel.Visible = false;
                candidatesLabel.Margin = new Padding(0, 9, 0, 0);
                Controls.Add(candidatesLabel);
                folders.Name = "RelayFolders";
                folders.AccessibleName = candidatesLabel.Text;
                folders.Visible = false;
                Controls.Add(folders);
                var folderLabel = Detail("Dossier du relais (contient kit.json)");
                folderLabel.Margin = new Padding(0, 12, 0, 0);
                Controls.Add(folderLabel);
                root.Name = "RelayRootInput";
                root.AccessibleName = "Dossier du relais";
                root.Dock = DockStyle.Fill;
                root.Margin = new Padding(0, 3, 0, 3);
                root.TextChanged += delegate { revision++; ClearScreens(); feedback.Publish("Affichez les écrans pour lire ce dossier."); };
                Controls.Add(root);
                var actions = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill, Margin = Padding.Empty };
                var read = new Button();
                StyleButton(read, "ReadRelayButton", "&Afficher les écrans");
                read.Click += delegate { ReadScreens(); };
                actions.Controls.Add(read);
                var browse = new Button();
                StyleButton(browse, "BrowseRelayButton", "&Choisir un dossier…");
                browse.Click += delegate { PickFolder(); };
                actions.Controls.Add(browse);
                Controls.Add(actions);

                screens.Name = "RelayScreenList";
                screens.AccessibleName = "Écrans de ce relais";
                screens.View = View.Details;
                screens.MultiSelect = false;
                screens.FullRowSelect = true;
                screens.HideSelection = false;
                screens.HeaderStyle = ColumnHeaderStyle.Nonclickable;
                screens.Dock = DockStyle.Fill;
                screens.Height = 156;
                screens.Margin = new Padding(0, 12, 0, 2);
                screens.Columns.Add("Identifiant", 110);
                screens.Columns.Add("Nom à l’installation", 300);
                screens.Columns.Add("Plateforme initiale", 180);
                screens.Resize += delegate
                {
                    int width = Math.Max(120, screens.ClientSize.Width - SystemInformation.VerticalScrollBarWidth - 2);
                    screens.Columns[0].Width = width / 5;
                    screens.Columns[1].Width = width * 9 / 20;
                    screens.Columns[2].Width = width - screens.Columns[0].Width - screens.Columns[1].Width;
                };
                screens.SelectedIndexChanged += delegate { activate.Enabled = listedRoot != null && screens.SelectedItems.Count == 1; };
                screens.DoubleClick += delegate { ActivateScreen(); };
                screens.KeyDown += delegate(object sender, KeyEventArgs e)
                {
                    if (e.KeyCode != Keys.Enter) return;
                    e.SuppressKeyPress = true;
                    ActivateScreen();
                };
                Controls.Add(screens);
                StyleButton(activate, "ActivateRelayButton", "Afficher la &fenêtre");
                activate.Enabled = false;
                activate.Click += delegate { ActivateScreen(); };
                Controls.Add(activate);
                feedback.Name = "RelayStatusMessage";
                feedback.AccessibleRole = AccessibleRole.StatusBar;
                feedback.AutoSize = true;
                feedback.Dock = DockStyle.Fill;
                feedback.Margin = new Padding(0, 9, 0, 14);
                Controls.Add(feedback);
                var back = new Button { Name = "LocalProfilesButton", Text = "Retour aux &profils locaux", AutoSize = true, Anchor = AnchorStyles.Left };
                back.Click += delegate { revision++; goBack(); };
                Controls.Add(back);
            }

            public void ShowScreens()
            {
                Form window = FindForm();
                if (window == null || !window.IsHandleCreated) return;
                folders.Visible = candidatesLabel.Visible = false;
                while (folders.Controls.Count > 0) folders.Controls[0].Dispose();
                root.Clear();
                ClearScreens();
                int request = ++revision;
                search.Enabled = false;
                feedback.Publish("Recherche des installations du relais sur ce PC…");
                var task = pending ?? (pending = Task.Run(() => relay.Discover()));
                task.ContinueWith(completed =>
                {
                    try { window.BeginInvoke((MethodInvoker)delegate { FinishDiscovery(request, completed); }); }
                    catch (InvalidOperationException) { /* The window closed before the search completed. */ }
                }, TaskScheduler.Default);
            }

            private void FinishDiscovery(int request, Task<RelayDiscovery> task)
            {
                try
                {
                    if (request != revision || IsDisposed) return;
                    RelayDiscovery found = task.GetAwaiter().GetResult();
                    if (found.Complete && found.Roots.Count == 1)
                    {
                        root.Text = found.Roots[0];
                        ReadScreens();
                        return;
                    }
                    if (found.Roots.Count > 0)
                    {
                        foreach (string path in found.Roots) AddFolderOption(path);
                        folders.Visible = candidatesLabel.Visible = true;
                        feedback.Publish(found.Complete ? "Plusieurs installations ont été trouvées. Cliquez sur le dossier du restaurant pour voir ses écrans."
                            : "La recherche est incomplète. Cliquez sur le dossier de votre installation ou indiquez un autre emplacement.");
                        folders.Controls[0].Focus();
                    }
                    else
                    {
                        feedback.Publish(found.Complete ? "Aucun relais trouvé sur ce PC. Choisissez son dossier si vous le connaissez ou ouvrez Food Hub sur le PC des tablettes."
                            : "La recherche est incomplète. Vous pouvez choisir le dossier du relais ou ouvrir Relais\\Find-Screens.cmd pour le repérer.");
                        root.Focus();
                    }
                }
                catch (Exception ex)
                {
                    if (request != revision || IsDisposed) return;
                    feedback.Publish(ReadableError(ex, "Recherche du relais indisponible. Choisissez son dossier ou ouvrez Relais\\Find-Screens.cmd pour le repérer."));
                    root.Focus();
                }
                finally
                {
                    if (pending == task)
                    {
                        pending = null;
                        if (!IsDisposed) search.Enabled = true;
                    }
                }
            }

            private void AddFolderOption(string path)
            {
                var button = new Button
                {
                    Name = "RelayFolderOption", Tag = path, Text = path,
                    AccessibleName = "Utiliser ce dossier · " + path, UseMnemonic = false,
                    Dock = DockStyle.Fill, AutoSize = true, AutoEllipsis = true,
                    TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(8, 4, 8, 4),
                    Margin = new Padding(0, 2, 0, 2)
                };
                button.Click += delegate
                {
                    root.Text = path;
                    ReadScreens();
                };
                folders.Controls.Add(button);
            }

            private void PickFolder()
            {
                using (var picker = new FolderBrowserDialog { ShowNewFolderButton = false, Description = "Choisissez le dossier de votre relais qui contient kit.json." })
                {
                    if (picker.ShowDialog(this) != DialogResult.OK) return;
                    root.Text = picker.SelectedPath;
                    ReadScreens();
                }
            }

            private void ClearScreens()
            {
                listedRoot = null;
                activate.Enabled = false;
                screens.Items.Clear();
            }

            private void ReadScreens()
            {
                revision++;
                ClearScreens();
                string path = root.Text.Trim();
                if (path.Length == 0) { feedback.Publish("Choisissez le dossier qui contient kit.json."); root.Focus(); return; }
                try
                {
                    foreach (RelayScreen screen in relay.ListScreens(path))
                    {
                        var row = new ListViewItem(screen.Id) { Tag = screen };
                        row.SubItems.Add(screen.Name);
                        row.SubItems.Add(Providers.Label(screen.Provider));
                        screens.Items.Add(row);
                    }
                    listedRoot = path;
                    bool found = screens.Items.Count > 0;
                    feedback.Publish(found
                        ? "Sélectionnez votre écran dans la liste, puis affichez sa fenêtre."
                        : "Ce relais ne contient aucun écran de restaurant.");
                    if (found)
                    {
                        screens.Focus();
                        screens.SelectedIndices.Clear();
                    }
                    else root.Focus();
                }
                catch (Exception ex)
                {
                    ClearScreens();
                    feedback.Publish(ReadableError(ex, "Lecture du relais impossible.") + " Vous pouvez choisir un autre dossier de relais sur ce PC.");
                    root.Focus();
                }
            }

            private void ActivateScreen()
            {
                if (listedRoot == null || screens.SelectedItems.Count != 1) return;
                var selected = (RelayScreen)screens.SelectedItems[0].Tag;
                try
                {
                    relay.Activate(listedRoot, selected);
                    feedback.Publish("Fenêtre de l’écran " + selected.Id + " repérée. Vérifiez la plateforme, le restaurant et son adresse dans cette fenêtre. Si elle reste en arrière-plan, sélectionnez-la dans la barre des tâches.");
                }
                catch (Exception ex) { feedback.Publish(ReadableError(ex, "Impossible d’afficher la fenêtre de cet écran.")); }
            }

            private static string ReadableError(Exception ex, string fallback)
            {
                return ex is InvalidOperationException || ex is ArgumentException ? ex.Message : fallback;
            }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new AccountsForm(new LocalAccounts()));
        }
    }
}
