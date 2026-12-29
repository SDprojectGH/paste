from pathlib import Path
import shutil
import subprocess
import sys
import urllib.request

PROJECT_DIR = Path(__file__).resolve().parent
PROJECT_FILE = PROJECT_DIR / "PasteWidget.csproj"
OUTPUT_DIR = PROJECT_DIR / "bin" / "Release" / "net8.0-windows" / "win-x64" / "publish"
EXE_FILE = OUTPUT_DIR / "Paste.exe"


def main() -> int:
    print("=" * 58)
    print(" PasteWidget - Single-file Windows build")
    print("=" * 58)

    if not PROJECT_FILE.is_file():
        print(f"ERROR: Project file not found: {PROJECT_FILE}")
        input("\nPress Enter to exit...")
        return 1

    dotnet = shutil.which("dotnet")
    if not dotnet:
        print("ERROR: .NET SDK was not found.")
        print("Install the .NET 8 SDK, then run this file again.")
        input("\nPress Enter to exit...")
        return 1

    font = PROJECT_DIR / "Fonts" / "fa-solid-900.ttf"
    if not font.is_file():
        try:
            font.parent.mkdir(parents=True, exist_ok=True)
            print("Downloading Font Awesome 6 icons...")
            urllib.request.urlretrieve(
                "https://raw.githubusercontent.com/FortAwesome/Font-Awesome/6.x/webfonts/fa-solid-900.ttf",
                font,
            )
        except Exception as error:
            print(f"Font download failed: {error}")
            input("\\nPress Enter to exit...")
            return 1

    # Remove the previous publish output so old sidecar files cannot be mistaken
    # for files required by the new single-file build.
    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)

    command = [
        dotnet,
        "publish",
        str(PROJECT_FILE),
        "-c", "Release",
        "-r", "win-x64",
        "--self-contained", "true",
        "-p:PublishSingleFile=true",
        "-p:IncludeNativeLibrariesForSelfExtract=true",
        "-p:IncludeAllContentForSelfExtract=true",
        "-p:EnableCompressionInSingleFile=true",
    ]

    print("\nBuilding a self-contained single EXE...\n")
    try:
        result = subprocess.run(command, cwd=PROJECT_DIR)
    except OSError as error:
        print(f"Could not start dotnet: {error}")
        input("\nPress Enter to exit...")
        return 1

    if result.returncode != 0:
        print("\nBUILD FAILED. Check the error messages above.")
        input("\nPress Enter to exit...")
        return result.returncode

    if not EXE_FILE.is_file():
        print(f"\nBuild finished, but executable was not found:\n{EXE_FILE}")
        input("\nPress Enter to exit...")
        return 1

    files = [p for p in OUTPUT_DIR.iterdir() if p.is_file()]
    if len(files) != 1 or files[0].name.lower() != "paste.exe":
        print("\nWARNING: Publish output contains additional files:")
        for path in files:
            print(f"  - {path.name}")
        print("The build succeeded, but this is not a clean single-file output.")
        input("\nPress Enter to exit...")
        return 1

    size_mb = EXE_FILE.stat().st_size / (1024 * 1024)
    print("\nBUILD SUCCESSFUL")
    print("Single-file executable:")
    print(EXE_FILE)
    print(f"Size: {size_mb:.1f} MB")
    print("\nYou only need Paste.exe. No .NET installation is required on the target PC.")
    input("\nPress Enter to close...")
    return 0


if __name__ == "__main__":
    sys.exit(main())
