#!/bin/sh
# Fixture test: no live requests or package installation.
set -eu
updater=${1:-/usr/share/luci-theme-shadcn-shane/update_check.sh}
fixture=$(mktemp)
calls=$(mktemp)
trap 'rm -f "$fixture" "$calls"' EXIT
sed -n '/^release_reply()/,/^# Single shared snapshot/p' "$updater" | sed '$d' >"$fixture"
. "$fixture"
compare_package_versions() { printf 'ahead\n'; }
curl() {
 for arg do url=$arg; done
 printf '%s\n' "$url" >>"$calls"
 case "$url" in
   https://api.github.com/*)
     case "$scenario" in
       direct) printf '%s\n200' '{"tag_name":"v3.4.1-r282","draft":false,"prerelease":false}';;
       missing) printf '%s\n404' '{"message":"Not Found"}';;
       *) return 28;;
     esac;;
   https://gh-proxy.org/https://api.github.com/*)
     case "$scenario" in
       invalid) printf '<html>try again</html>\n200';;
       *) printf '%s\n200' '{"tag_name":"v3.4.1-r282","draft":false,"prerelease":false}';;
     esac;;
   *) return 1;;
 esac
}
check() {
 : > "$calls"
 outcome=$(remote_component qmodem czyjian/QModem '{"version":"3.4.1-r281"}')
 printf '%s' "$outcome" | jq -e --arg state "$1" --arg src "$2" '.state==$state and .source==$src' >/dev/null
 [ "$(wc -l < "$calls" | tr -d ' ')" = "$3" ]
}
mirror=on scenario=direct; check ahead github 1
mirror=on scenario=fallback; check ahead mirror 2
mirror=off scenario=fallback; check failed github 1
mirror=on scenario=invalid; check failed github 2
mirror=on scenario=missing; check unpublished github 1
printf '%s\n' 'GitHub direct, mirror fallback, off, and failed replies passed'
