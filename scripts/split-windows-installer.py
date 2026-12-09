"""Build an offline Windows installer kit from a finished Setup.exe."""

from hashlib import file_digest
from math import ceil
from pathlib import Path
import re
import sys
from zipfile import ZipFile

MAX_PART = 29_000_000


def write_launcher(output, prefix, part_numbers, checksum):
    joined_parts = "+".join(f'"%wiremeshWork%\\{number}.part"' for number in part_numbers)
    lines = r"""@echo off
chcp 65001 >nul
setlocal DisableDelayedExpansion
set "wiremeshVolumes=%~dp0"
if not exist "%wiremeshVolumes%@@PREFIX@@-01.zip" set "wiremeshVolumes=%USERPROFILE%\Downloads\"
for %%N in (@@NUMBERS@@) do if not exist "%wiremeshVolumes%@@PREFIX@@-%%N.zip" goto missing

set "wiremeshTar=%SystemRoot%\System32\tar.exe"
if exist "%SystemRoot%\Sysnative\tar.exe" set "wiremeshTar=%SystemRoot%\Sysnative\tar.exe"
if not exist "%wiremeshTar%" goto no_tar
set "wiremeshWork=%TEMP%\WiremeshLedger-%RANDOM%-%RANDOM%"
mkdir "%wiremeshWork%" || goto failed
set "wiremeshSetup=%wiremeshWork%\WiremeshLedger-Setup.exe"
echo 正在合并丝网账本离线安装包……
for %%N in (@@NUMBERS@@) do (
  "%wiremeshTar%" -xOf "%wiremeshVolumes%@@PREFIX@@-%%N.zip" "@@PREFIX@@-%%N.part" > "%wiremeshWork%\%%N.part"
  if errorlevel 1 goto failed
)
copy /b @@PARTS@@ "%wiremeshSetup%" >nul || goto failed
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "if ((Get-FileHash -LiteralPath $env:wiremeshSetup -Algorithm SHA256).Hash -ine '@@CHECKSUM@@') { exit 1 }"
if errorlevel 1 goto failed
echo 校验完成，正在打开丝网账本安装程序……
start "" /wait "%wiremeshSetup%"
if errorlevel 1 goto failed
rmdir /s /q "%wiremeshWork%"
exit /b 0

:missing
echo 请把同一芯片版本的全部分卷 ZIP 放到 Windows 的「下载」文件夹，并保留原文件名。
pause
exit /b 1

:no_tar
echo 这台电脑没有用于读取分卷的系统组件。请使用完整的丝网账本安装包。
pause
exit /b 1

:failed
if defined wiremeshWork if exist "%wiremeshWork%" rmdir /s /q "%wiremeshWork%"
echo 安装未完成。请检查磁盘空间和下载的 ZIP 分卷后重试。
pause
exit /b 1
"""
    lines = (lines.replace("@@PREFIX@@", prefix)
                  .replace("@@NUMBERS@@", " ".join(part_numbers))
                  .replace("@@PARTS@@", joined_parts)
                  .replace("@@CHECKSUM@@", checksum)
                  .replace("\n", "\r\n"))
    instructions = (
        "把同一芯片版本的全部分卷 ZIP 用原文件名保存到「下载」。\n"
        "解压本文件，双击「安装丝网账本.cmd」。分卷 ZIP 保持原样。\n"
        "校验完成后会自动打开 Windows 安装程序。\n"
    )
    with ZipFile(output / f"{prefix}-Launcher.zip", "w") as archive:
        archive.writestr("安装丝网账本.cmd", lines.encode("utf-8"))
        archive.writestr("使用说明.txt", instructions.encode("utf-8"))


def split_installer(installer, output):
    if not re.fullmatch(r"Wiremesh-Ledger-\d+\.\d+\.\d+-Windows-(?:x64|ARM64)-Setup\.exe", installer.name):
        raise ValueError("文件名必须与 Windows 打包脚本生成的名称一致。")
    prefix = installer.name.removesuffix("-Setup.exe") + "-Offline"
    output.mkdir(parents=True, exist_ok=True)
    length = installer.stat().st_size
    count = ceil(length / MAX_PART)
    part_length = ceil(length / count)
    part_numbers = [f"{index:02}" for index in range(1, count + 1)]
    with installer.open("rb") as stream:
        checksum = file_digest(stream, "sha256").hexdigest()
        stream.seek(0)
        for number in part_numbers:
            name = f"{prefix}-{number}"
            with ZipFile(output / f"{name}.zip", "w") as archive:
                archive.writestr(f"{name}.part", stream.read(part_length))
    write_launcher(output, prefix, part_numbers, checksum)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("用法：python3 scripts/split-windows-installer.py 安装包.exe 输出目录")
    split_installer(Path(sys.argv[1]), Path(sys.argv[2]))
