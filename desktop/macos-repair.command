#!/bin/bash
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[ "$(/usr/bin/uname -s)" = Darwin ] || fail '请在 Mac 上打开修复程序。'
kit="$(cd "$(dirname "$0")" && pwd)"
bundle='丝网账本.app'
framework='Contents/Frameworks/Electron Framework.framework'
arch=x64
if [ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then
  arch=arm64
fi
archive="$kit/macos-$arch.zip"
if ! read -r version archive_hash framework_hash < "$kit/macos-$arch.txt"; then
  fail '修复资料不完整。请重新解压下载的 ZIP。'
fi

property() {
  /usr/libexec/PlistBuddy -c "Print :$1" "$2/Contents/Info.plist"
}

candidates=("$HOME/Applications/$bundle" "/Applications/$bundle" "$HOME/Downloads/$bundle" "$HOME/Desktop/$bundle")
if [ "$#" -gt 0 ]; then candidates=("$1"); fi
destination=''
for candidate in "${candidates[@]}"; do
  if [ "${candidate##*/}" = "$bundle" ] && [ -d "$candidate" ] &&
    [ "$(property CFBundleIdentifier "$candidate" 2>/dev/null || true)" = com.wiremesh.ledger ]; then
    destination="$candidate"
    break
  fi
done
[ -n "$destination" ] || fail '没有找到丝网账本。请将原来的丝网账本移到「应用程序」，再打开修复程序。'

installed="$(property CFBundleShortVersionString "$destination")"
case "$installed" in
  "$version")
    printf '丝网账本 %s 已安装，正在打开。\n' "$version"
    exec /usr/bin/open "$destination"
    ;;
  2.3.0|2.4.0|2.5.0|2.5.1|2.5.2|2.5.3) ;;
  *) fail "这个修复包适用于 2.3.0 至 2.5.3。检测到版本 $installed。" ;;
esac

check_closed() {
  if /usr/bin/pgrep -u "$(/usr/bin/id -u)" -x WiremeshLedger >/dev/null; then
    fail '请先在丝网账本中按 ⌘Q 完全退出，再双击修复程序。'
  fi
}

matches_hash() {
  local result
  result="$(/usr/bin/shasum -a 256 "$1")" || return 1
  [ "${result%% *}" = "$2" ]
}

check_closed
matches_hash "$archive" "$archive_hash" || fail '修复文件校验失败。请重新下载安装包。'
matches_hash "$destination/$framework/Electron Framework" "$framework_hash" ||
  fail '本机的运行组件与修复包不匹配。请从发布页下载适合这台 Mac 的完整安装包。'

work="$(/usr/bin/mktemp -d "${destination%/*}/.wiremesh-repair.XXXXXXXX")" ||
  fail '无法写入应用程序文件夹。请将原来的丝网账本移到个人的「应用程序」文件夹后重试。'
trap '/bin/rm -rf "$work"' EXIT
staged="$work/$bundle"
printf '正在验证丝网账本 %s。\n' "$version"
if ! /usr/bin/ditto -x -k "$archive" "$work" ||
   ! /usr/bin/ditto "$destination/$framework" "$staged/$framework" ||
   [ "$(property CFBundleIdentifier "$staged")" != com.wiremesh.ledger ] ||
   [ "$(property CFBundleShortVersionString "$staged")" != "$version" ] ||
   ! /usr/bin/codesign --verify --deep --strict "$staged"; then
  fail '新版应用验证失败，原来的应用仍可使用。'
fi

check_closed
result_directory="$HOME/Library/Application Support/Wiremesh Ledger"
/bin/mkdir -p "$result_directory"
printf '正在安装丝网账本 %s。\n' "$version"
trap - EXIT
exec /bin/bash "$kit/apply-update.sh" '' "$destination" "$work" "$result_directory/update-result"
