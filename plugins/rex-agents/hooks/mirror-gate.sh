payload=
while IFS= read -r line || [ -n "$line" ]; do
  payload="$payload$line
"
done
if [ -z "$REX_SESSION" ]; then
  case $payload in
  *\"toolCall\"*) printf '{"decision":"allow"}\n' ;;
  esac
  exit 0
fi
case $payload in
*run_in_background*true*|*\"IsDaemon\":true*|*\"IsDaemon\":\ true*|*\"WaitMsBeforeAsync\":[0-9][0-9][0-9][,\}\ ]*|*\"WaitMsBeforeAsync\":\ [0-9][0-9][0-9][,\}\ ]*|*\"WaitMsBeforeAsync\":1000[,\}\ ]*|*\"WaitMsBeforeAsync\":\ 1000[,\}\ ]*) ;;
*\"toolCall\"*) printf '{"decision":"allow"}\n'; exit 0 ;;
*) exit 0 ;;
esac
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
set -- "$root/hooks/mirror_hook.ts"
printf '%s' "$payload" | . "$root/scripts/run-ts"
