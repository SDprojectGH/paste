from pathlib import Path
import shutil
import subprocess
import sys

PROJECT_DIR = Path(__file__).resolve().parent
PROJECT_FILE = PROJECT_DIR / "PasteWidget.csproj"
OUTPUT_DIR = PROJECT_DIR / "bin" / "Release" / "net8.0-windows" / "win-x64" / "publish"
EXE_FILE = OUTPUT_DIR / "Paste.exe"


def main() -> int:
    print("=" * 58)
    print(" PasteWidget - Windows build")
    print("=" * 58)

    if not PROJECT_FILE.is_file():
        print(f"ERROR: Project file not found: {PROJECT_FILE}")
        return 1

    dotnet = shutil.which("dotnet")
    if not dotnet:
        print("ERROR: .NET SDK was not found.")
        print("Install the .NET 8 SDK, then run this file again.")
        input("Press Enter to exit...")
        return 1

    command = [
        dotnet,
        "publish",
        str(PROJECT_FILE),
        "-c", "Release",
        "-r", "win-x64",
        "--self-contained", "true",
        "-p:PublishSingleFile=false",
    ]

    print("\nBuilding the application...\n")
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
        print(f"\nBuild command finished, but executable was not found:\n{EXE_FILE}")
        input("\nPress Enter to exit...")
        return 1

    print("\nBUILD SUCCESSFUL")
    print(f"Executable: {EXE_FILE}")
    print("\nKeep all files in the publish folder together.")
    input("\nPress Enter to close...")
    return 0


if __name__ == "__main__":
    sys.exit(main())
