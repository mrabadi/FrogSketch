#!/bin/sh
set -eu
source_dir=$(dirname "$(readlink -f "$0")")
data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
app_dir="$data_dir/frogsketch"
mkdir -p "$data_dir" "$data_dir/applications" "$data_dir/mime/packages" "$data_dir/icons/hicolor/512x512/apps"
if [ "$source_dir" != "$app_dir" ]; then
  if [ -e "$app_dir" ] && [ ! -x "$app_dir/frogsketch" ]; then
    printf '%s\n' "Install directory is already in use: $app_dir" >&2
    exit 1
  fi
  staging=$(mktemp -d "$data_dir/.frogsketch-install.XXXXXX")
  trap 'rm -rf -- "$staging"' EXIT
  cp -Rp -- "$source_dir/." "$staging/new"
  if [ -e "$app_dir" ]; then mv -- "$app_dir" "$staging/previous"; fi
  if ! mv -- "$staging/new" "$app_dir"; then
    if [ -e "$staging/previous" ]; then mv -- "$staging/previous" "$app_dir"; fi
    exit 1
  fi
fi
# Quote for both the desktop string and Exec argument parsers. Keeping env as the
# executable lets launchers resolve it before expanding escaped percent signs.
launcher=$(printf '%s' "$app_dir/frogsketch" | sed 's/["$`\\]/\\&/g; s/%/%%/g; s/\\/\\\\/g')
{
  sed '/^Exec=/d' "$app_dir/frogsketch.desktop"
  printf 'Exec=env -- "%s" %%f\n' "$launcher"
} > "$data_dir/applications/frogsketch.desktop"
install -m 644 "$app_dir/frogsketch.xml" "$data_dir/mime/packages/frogsketch.xml"
install -m 644 "$app_dir/icon.png" "$data_dir/icons/hicolor/512x512/apps/frogsketch.png"
if command -v update-desktop-database >/dev/null; then update-desktop-database "$data_dir/applications"; fi
if command -v update-mime-database >/dev/null; then update-mime-database "$data_dir/mime"; fi
printf '%s\n' "Installed FrogSketch at $app_dir/frogsketch"
