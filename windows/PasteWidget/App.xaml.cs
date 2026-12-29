using System;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Forms;
using System.Drawing;
using System.Diagnostics;
using Application = System.Windows.Application;
namespace PasteWidget;
public partial class App : Application
{
    internal static readonly string SettingsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PasteWidget", "shortcuts.json");
    internal static System.Collections.Generic.List<Shortcut> Shortcuts = new();
    internal static event Action? Changed;
    NotifyIcon? tray;
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        try { if (File.Exists(SettingsPath)) Shortcuts = JsonSerializer.Deserialize<System.Collections.Generic.List<Shortcut>>(File.ReadAllText(SettingsPath)) ?? new(); } catch { }
        var menu = new ContextMenuStrip();
        menu.Items.Add("Add web shortcut", null, (_, _) => AddShortcut());
        menu.Items.Add("Manage shortcuts", null, (_, _) => Manage());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => Shutdown());
        tray = new NotifyIcon { Text = "Paste", Icon = SystemIcons.Application, ContextMenuStrip = menu, Visible = true };
        tray.DoubleClick += (_, _) => AddShortcut();
    }
    internal static void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(SettingsPath)!);
        File.WriteAllText(SettingsPath, JsonSerializer.Serialize(Shortcuts));
        Changed?.Invoke();
    }
    void AddShortcut()
    {
        var dialog = new ShortcutDialog();
        if (dialog.ShowDialog() == true && dialog.Result != null) { Shortcuts.Add(dialog.Result); Save(); }
    }
    void Manage()
    {
        var menu = new ContextMenuStrip();
        foreach (var s in Shortcuts)
        {
            var item = new ToolStripMenuItem("Remove: " + s.Name);
            item.Click += (_, _) => { Shortcuts.Remove(s); Save(); };
            menu.Items.Add(item);
        }
        if (menu.Items.Count == 0) menu.Items.Add("No shortcuts").Enabled = false;
        menu.Show(System.Windows.Forms.Cursor.Position);
    }
    protected override void OnExit(ExitEventArgs e) { tray?.Dispose(); base.OnExit(e); }
}
public class Shortcut
{
    public string Name { get; set; } = "";
    public string Url { get; set; } = "";
    public string Icon { get; set; } = "f0ac";
}
