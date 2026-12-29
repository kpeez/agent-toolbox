payload=
while IFS= read -r line || [ -n "$line" ]; do
  payload="$payload$line
"
done
agy=
case $payload in
*\"toolCall\"*) agy=1 ;;
esac
case $payload in
*rex[\ \\]*) [ -n "$REX_BLOCK" ] || payload= ;;
*) payload= ;;
esac
if [ -z "$payload" ]; then
  [ -z "$agy" ] || printf '{"decision":"allow"}\n'
  exit 0
fi
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
set -- "$root/hooks/pane_gate.ts"
printf '%s' "$payload" | . "$root/scripts/run-ts"
