using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
namespace PasteWidget;
public class ShortcutDialog : Window
{
    public Shortcut? Result { get; private set; }
    readonly TextBox name = new(), url = new();
    readonly ComboBox icons = new();
    static readonly (string Name,string Code)[] choices = {
        ("Globe","f0ac"),("Home","f015"),("Star","f005"),("Heart","f004"),
        ("Link","f0c1"),("Bookmark","f02e"),("Search","f002"),("Folder","f07b"),
        ("Cloud","f0c2"),("Code","f121"),("Camera","f030"),("Music","f001"),
        ("Video","f03d"),("Envelope","f0e0"),("Calendar","f133"),("Clock","f017"),
        ("User","f007"),("Gamepad","f11b"),("Image","f03e"),("Bolt","f0e7"),
        ("Bell","f0f3"),("Chart","f080"),("Shopping","f07a"),("Book","f02d"),
        ("Download","f019"),("Globe Asia","f57e"),("Terminal","f120"),("Film","f008")
    };
    public ShortcutDialog()
    {
        Title="Add web shortcut"; Width=380; Height=310; WindowStartupLocation=WindowStartupLocation.CenterScreen;
        ResizeMode=ResizeMode.NoResize; Topmost=true;
        var panel=new StackPanel { Margin=new Thickness(18) }; Content=panel;
        panel.Children.Add(new TextBlock { Text="Shortcut name" }); panel.Children.Add(name);
        panel.Children.Add(new TextBlock { Text="Web address", Margin=new Thickness(0,10,0,0) }); panel.Children.Add(url);
        panel.Children.Add(new TextBlock { Text="Font Awesome icon", Margin=new Thickness(0,10,0,0) });
        var font=new FontFamily(new Uri("pack://application:,,,/"), "./Fonts/#Font Awesome 6 Free Solid");
        foreach(var c in choices)
        {
            var row=new StackPanel { Orientation=Orientation.Horizontal };
            row.Children.Add(new TextBlock { Text=char.ConvertFromUtf32(Convert.ToInt32(c.Code,16)), FontFamily=font, Width=28 });
            row.Children.Add(new TextBlock { Text=c.Name });
            icons.Items.Add(row);
        }
        icons.SelectedIndex=0; panel.Children.Add(icons);
        var buttons=new StackPanel { Orientation=Orientation.Horizontal, HorizontalAlignment=HorizontalAlignment.Right, Margin=new Thickness(0,18,0,0) };
        var save=new Button { Content="Add", Width=80, IsDefault=true };
        var cancel=new Button { Content="Cancel", Width=80, Margin=new Thickness(8,0,0,0), IsCancel=true };
        save.Click += (_,_) => {
            var address=url.Text.Trim();
            if (!address.Contains("://")) address="https://"+address;
            if (string.IsNullOrWhiteSpace(name.Text) || !Uri.TryCreate(address,UriKind.Absolute,out var u) || (u.Scheme!="https" && u.Scheme!="http"))
            { MessageBox.Show("Enter a name and a valid HTTP or HTTPS address."); return; }
            Result=new Shortcut { Name=name.Text.Trim(), Url=u.AbsoluteUri, Icon=choices[icons.SelectedIndex].Code }; DialogResult=true;
        };
        buttons.Children.Add(save); buttons.Children.Add(cancel); panel.Children.Add(buttons);
    }
}
