# The hook acts only on a command word that is `gh` after
# quote removal. In the JSON payload such a word shows as `gh`, or as `g`
# followed by `'` or `\` (`g''h`, `"g"h`, `g\h`, a line break inside the word).
payload=
while IFS= read -r line || [ -n "$line" ]; do
  payload="$payload$line
"
done
case $payload in
*g[h\\\']*) ;;
*\"toolCall\"*) printf '{"decision":"allow"}\n'; exit 0 ;;
*) exit 0 ;;
esac
exec <<EOF
$payload
EOF
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
set -- "$root/skills/ship-pr/scripts/pr_body.ts" hook
. "$root/scripts/run-ts"
