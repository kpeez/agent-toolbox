[ -n "$REX_SESSION" ] || exit 0
payload=
while IFS= read -r line || [ -n "$line" ]; do
  payload="$payload$line
"
done
case $payload in
*run_in_background*true*) ;;
*) exit 0 ;;
esac
root=${0%/*}/..
set -- "$root/hooks/mirror_hook.ts"
printf '%s' "$payload" | . "$root/scripts/run-ts"
