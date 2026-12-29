using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net.Http;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Interop;
using System.Net.Http.Json;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media.Animation;
using System.Windows.Threading;
namespace PasteWidget;
public partial class MainWindow : Window
{
    const string Api = "https://starlights.ir/paste/api.php";
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };
    bool expanded, busy;
    int animationVersion;
    readonly DispatcherTimer noticeTimer = new() { Interval = TimeSpan.FromSeconds(3) };
    readonly DispatcherTimer closeTimer = new() { Interval = TimeSpan.FromMilliseconds(900) };
    public MainWindow()
    {
        InitializeComponent();
        Loaded += (_, _) => { Place(); RebuildShortcuts(); };
        App.Changed += RebuildShortcuts;
        SourceInitialized += (_, _) => { var h = new WindowInteropHelper(this).Handle; var ex = GetWindowLong(h, -20); SetWindowLong(h, -20, ex | 0x80 | 0x08000000); };
        SystemParameters.StaticPropertyChanged += (_, _) => Dispatcher.Invoke(Place);
        noticeTimer.Tick += (_, _) => { noticeTimer.Stop(); Notice.Visibility = Visibility.Collapsed; };
        closeTimer.Tick += (_, _) =>
        {
            closeTimer.Stop();
            if (expanded && !IsPointerOverActiveArea())
            {
                SetOpen(false);
                HoverEdge(false);
            }
        };
    }
    bool IsPointerOverActiveArea() => EdgeShape.IsMouseOver || Handle.IsMouseOver || CopyButton.IsMouseOver || PasteButton.IsMouseOver || extraButtons.Exists(b => b.IsMouseOver);
    void ScheduleClose()
    {
        closeTimer.Stop();
        closeTimer.Start();
    }
    void Place()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - Width;
        Top = area.Top + (area.Height - Height) / 2;
    }
    void EdgeEnter(object sender, System.Windows.Input.MouseEventArgs e)
    {
        closeTimer.Stop();
        HoverEdge(true);
        if (!expanded) SetOpen(true);
    }
    void EdgeLeave(object sender, System.Windows.Input.MouseEventArgs e) => ScheduleClose();
    void PanelEnter(object sender, System.Windows.Input.MouseEventArgs e) => closeTimer.Stop();
    void PanelLeave(object sender, System.Windows.Input.MouseEventArgs e) => ScheduleClose();
    void HoverEdge(bool enter)
    {
        if (EdgeShape.RenderTransform is not System.Windows.Media.ScaleTransform)
            EdgeShape.RenderTransform = new System.Windows.Media.ScaleTransform(1, 1);
        var scale = (System.Windows.Media.ScaleTransform)EdgeShape.RenderTransform;
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        scale.BeginAnimation(System.Windows.Media.ScaleTransform.ScaleXProperty,
            new DoubleAnimation(enter ? 1.45 : 1, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease });
        if (Handle.RenderTransform is not System.Windows.Media.TranslateTransform)
            Handle.RenderTransform = new System.Windows.Media.TranslateTransform();
        var move = (System.Windows.Media.TranslateTransform)Handle.RenderTransform;
        move.BeginAnimation(System.Windows.Media.TranslateTransform.XProperty,
            new DoubleAnimation(enter ? -7 : 0, TimeSpan.FromMilliseconds(220)) { EasingFunction = ease });
    }
    void Toggle(object sender, RoutedEventArgs e)
    {
        closeTimer.Stop();
        SetOpen(!expanded);
    }
    void SetOpen(bool open)
    {
        expanded = open;
        int version = ++animationVersion;
        Animate(CopyButton, CopyMove, open, 32, 38, version);
        Animate(PasteButton, PasteMove, open, 32, -38 - App.Shortcuts.Count * 43, version);
        foreach (var b in extraButtons)
        {
            if (b.RenderTransform is not TranslateTransform move) { move = new TranslateTransform(); b.RenderTransform = move; }
            Animate(b, move, open, 32, -20, version);
        }
    }
    void Animate(System.Windows.Controls.Button b, System.Windows.Media.TranslateTransform t, bool open, double dx, double dy, int version)
    {
        if (open && b.Visibility != Visibility.Visible)
        {
            t.X = dx; t.Y = dy; b.Opacity = 0; b.Visibility = Visibility.Visible;
        }
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        var duration = new Duration(TimeSpan.FromMilliseconds(280));
        t.BeginAnimation(System.Windows.Media.TranslateTransform.XProperty, new DoubleAnimation(open ? 0 : dx, duration) { EasingFunction = ease });
        t.BeginAnimation(System.Windows.Media.TranslateTransform.YProperty, new DoubleAnimation(open ? 0 : dy, duration) { EasingFunction = ease });
        var fade = new DoubleAnimation(open ? 1 : 0, duration) { EasingFunction = ease };
        fade.Completed += (_, _) => { if (!open && version == animationVersion) b.Visibility = Visibility.Collapsed; };
        b.BeginAnimation(OpacityProperty, fade);
    }
    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint="GetWindowLongW")]
    static extern int GetWindowLong(IntPtr h, int index);
    [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint="SetWindowLongW")]
    static extern int SetWindowLong(IntPtr h, int index, int value);
    readonly List<Button> extraButtons = new();
    void RebuildShortcuts()
    {
        // Keep the main handle centered on the screen while extending the
        // flyout downward for each additional shortcut.
        double extraHeight = App.Shortcuts.Count * 43;
        Height = 220 + extraHeight;
        double offset = extraHeight / 2;
        Canvas.SetTop(EdgeShape, offset);
        Canvas.SetTop(Handle, 87 + offset);
        Canvas.SetTop(CopyButton, 52 + offset);
        Canvas.SetTop(PasteButton, 126 + offset + extraHeight);
        Canvas.SetTop(Notice, 3 + offset);
        Place();
        foreach (var b in extraButtons) Surface.Children.Remove(b);
        extraButtons.Clear();
        int i = 0;
        foreach (var s in App.Shortcuts)
        {
            var b = new Button { Width = 36, Height = 36, Background = new SolidColorBrush(Color.FromRgb(41,44,52)), Foreground = Brushes.White, ToolTip = s.Name, Focusable = false, Visibility = expanded ? Visibility.Visible : Visibility.Collapsed };
            var font = new FontFamily(new Uri("pack://application:,,,/"), "./Fonts/#Font Awesome 6 Free Solid");
            b.Content = new TextBlock { Text = char.ConvertFromUtf32(Convert.ToInt32(s.Icon,16)), FontFamily = font, FontSize = 17, Foreground = Brushes.White, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Canvas.SetLeft(b, 128);
            Canvas.SetTop(b, 95 + offset + i * 43);
            b.MouseEnter += PanelEnter; b.MouseLeave += PanelLeave;
            b.Click += (_, _) => { try { Process.Start(new ProcessStartInfo(s.Url) { UseShellExecute = true }); SetOpen(false); } catch { ShowNotice("Cannot open URL"); } };
            Surface.Children.Add(b); extraButtons.Add(b); i++;
        }
    }
    void ShowNotice(string message)
    {
        NoticeText.Text = message; Notice.Visibility = Visibility.Visible;
        noticeTimer.Stop(); noticeTimer.Start();
    }
    async void PasteClick(object sender, RoutedEventArgs e)
    {
        if (busy) return;
        busy = true;
        try
        {
            string text = Clipboard.ContainsText() ? Clipboard.GetText() : "";
            if (string.IsNullOrEmpty(text)) { ShowNotice("کلیپ‌بورد متن ندارد"); return; }
            using var response = await Http.PostAsJsonAsync(Api, new { text });
            response.EnsureSuccessStatusCode();
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            if (!json.RootElement.GetProperty("success").GetBoolean()) throw new Exception("API");
            SetOpen(false); ShowNotice("متن به سایت ارسال شد");
        }
        catch (Exception) { ShowNotice("ارسال ناموفق بود"); }
        finally { busy = false; }
    }
    async void CopyClick(object sender, RoutedEventArgs e)
    {
        if (busy) return;
        busy = true;
        try
        {
            using var response = await Http.GetAsync(Api);
            response.EnsureSuccessStatusCode();
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            if (!json.RootElement.GetProperty("success").GetBoolean()) throw new Exception("API");
            string? text = json.RootElement.GetProperty("latest").GetProperty("text").GetString();
            if (string.IsNullOrEmpty(text)) { ShowNotice("متنی در سایت نیست"); return; }
            Clipboard.SetText(text);
            SetOpen(false); ShowNotice("متن سایت در کلیپ‌بورد قرار گرفت");
        }
        catch (Exception) { ShowNotice("دریافت ناموفق بود"); }
        finally { busy = false; }
    }
}