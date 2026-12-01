using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

namespace FoodHub.Accounts
{
    public sealed class AccountsForm : Form
    {
        private readonly IAccountService service;
        private readonly ListView accounts = new ListView();
        private readonly TextBox nickname = new TextBox();
        private readonly ComboBox provider = new ComboBox();
        private readonly Button add = new Button();
        private readonly Button open = new Button();
        private readonly StatusLabel status = new StatusLabel();
        private readonly Label guidance = new Label();
        private readonly string[] providerKeys = { "ubereats", "doordash", "skip" };
        private static readonly Color Navy = Color.FromArgb(6, 13, 31);
        private static readonly Color Brand = Color.FromArgb(21, 101, 216);
        private static readonly Color Ink = Color.FromArgb(20, 37, 58);
        private static readonly Color Secondary = Color.FromArgb(57, 76, 96);

        public AccountsForm(IAccountService accountService)
        {
            if (accountService == null) throw new ArgumentNullException("accountService");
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
            body.Controls.Add(Caption("Comptes sur ce PC", 14, FontStyle.Bold, ForeColor));
            accounts.Name = "AccountList";
            accounts.AccessibleName = "Comptes sur ce PC";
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
            provider.SelectedIndexChanged += delegate { browserHint.Visible = provider.SelectedIndex == 0; };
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
            var help = new LinkLabel
            {
                Text = "Vous utilisiez déjà le relais Food Hub sur ce PC ?",
                AutoSize = true, TabStop = true, Margin = new Padding(0, 12, 0, 0),
                LinkColor = ColorFor(Brand, SystemColors.HotTrack),
                ActiveLinkColor = ColorFor(Ink, SystemColors.HotTrack)
            };
            guidance.Text = "Pour retrouver les sessions de votre relais, ouvrez les écrans depuis son installation habituelle, avec le même compte Windows. Les comptes ajoutés ici utilisent leurs propres profils sur ce PC.";
            guidance.AutoSize = true;
            guidance.Dock = DockStyle.Fill;
            guidance.ForeColor = ColorFor(Secondary, SystemColors.WindowText);
            guidance.Margin = new Padding(0, 4, 0, 0);
            guidance.Visible = false;
            help.LinkClicked += delegate { guidance.Visible = !guidance.Visible; };
            body.Controls.Add(help);
            body.Controls.Add(guidance);

            try
            {
                LoadAccounts(null);
                Report(accounts.Items.Count == 0 ? "Ajoutez votre premier compte pour ouvrir son portail." : "Sélectionnez un compte pour retrouver son portail sur ce PC.", false);
            }
            catch (Exception ex) { ReportError("Lecture des comptes impossible.", ex); }
            Shown += delegate { if (accounts.Items.Count == 0) nickname.Focus(); else accounts.Focus(); };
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
                Report(action + " · " + account.Nickname + ". Dans " + Providers.Label(account.Provider) + ", vérifiez le restaurant affiché et ouvrez ses commandes.", false);
            }
            catch (Exception ex) { ReportError("Le compte est enregistré. Le portail n’a pas pu s’ouvrir.", ex); }
        }

        private void ReportError(string message, Exception ex)
        {
            string detail = ex is ArgumentException || ex is InvalidOperationException ? " " + ex.Message : "";
            Report(message + detail, true);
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
