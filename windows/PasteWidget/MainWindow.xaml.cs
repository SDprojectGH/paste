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
    bool IsPointerOverActiveArea() => EdgeShape.IsMouseOver || Handle.IsMouseOver || CopyButton.IsMouseOver || PasteButton.IsMouseOver;
    void ScheduleClose()
    {
        closeTimer.Stop();
        closeTimer.Start();
    }
    void Place()
    {
        var area = SystemParameters.WorkArea;
        Left = SystemParameters.PrimaryScreenWidth - Width;
        Top = area.Top + area.Height / 2 - 110;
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
        Animate(PasteButton, PasteMove, open, 32, -38, version);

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
        // Shortcuts remain visible on the edge even while the menu is closed.
        int count = App.Shortcuts.Count;
        double center = 110;
        Height = 220 + count * 30;
        // Keep the curve's flat section behind every shortcut.
        double bottom = 220 + count * 30;
        EdgeShape.Stretch = Stretch.None;
        EdgeShape.Width = 30;
        EdgeShape.Height = bottom;
        EdgeShape.Data = Geometry.Parse($"M 30,0 C 30,32 26,43 17,55 C 6,69 0,78 0,96 L 0,{bottom-96} C 0,{bottom-78} 6,{bottom-69} 17,{bottom-55} C 26,{bottom-43} 30,{bottom-32} 30,{bottom} Z");
        Canvas.SetLeft(EdgeShape, 190);
        Canvas.SetTop(EdgeShape, 0);
        Canvas.SetTop(Handle, center - 23);
        Canvas.SetTop(CopyButton, center - 45);
        Canvas.SetTop(PasteButton, center + 29);
        Canvas.SetTop(Notice, center - 107);
        Place();
        foreach (var b in extraButtons) Surface.Children.Remove(b);
        extraButtons.Clear();
        int i = 0;
        foreach (var s in App.Shortcuts)
        {
            var b = new Button { Width = 26, Height = 26, Background = Brushes.Transparent, BorderThickness = new Thickness(0), Foreground = Brushes.White, ToolTip = s.Name, Focusable = false, Cursor = Cursors.Hand, Visibility = Visibility.Visible };
            // A transparent template removes the default WPF button chrome.
            var template = new ControlTemplate(typeof(Button));
            var border = new FrameworkElementFactory(typeof(Border));
            border.SetValue(Border.BackgroundProperty, Brushes.Transparent);
            border.SetValue(Border.ChildProperty, new FrameworkElementFactory(typeof(ContentPresenter)));
            template.VisualTree = border;
            b.Template = template;
            var move = new TranslateTransform();
            b.RenderTransform = move;
            b.MouseEnter += (_, _) => move.BeginAnimation(TranslateTransform.XProperty,
                new DoubleAnimation(-7, TimeSpan.FromMilliseconds(220)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
            b.MouseLeave += (_, _) => move.BeginAnimation(TranslateTransform.XProperty,
                new DoubleAnimation(0, TimeSpan.FromMilliseconds(220)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
            var font = new FontFamily(new Uri("pack://application:,,,/"), "./Fonts/#Font Awesome 6 Free Solid");
            b.Content = new TextBlock { Text = char.ConvertFromUtf32(Convert.ToInt32(s.Icon,16)), FontFamily = font, FontSize = 14, Foreground = Brushes.White, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            Canvas.SetLeft(b, 192);
            Canvas.SetTop(b, center + 28 + i * 30);
            b.MouseEnter += PanelEnter; b.MouseLeave += PanelLeave;
            b.Click += (_, _) => { try { Process.Start(new ProcessStartInfo(s.Url) { UseShellExecute = true }); SetOpen(false); } catch { ShowNotice("Cannot open URL"); } };
            Surface.Children.Add(b); extraButtons.Add(b);
            move.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(12, 0, TimeSpan.FromMilliseconds(280)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
            b.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(280)));
            i++;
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