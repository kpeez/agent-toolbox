-- Start an interactive agent or a shell in a labeled pane, and print its block when it is ready for a prompt.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local args = rex.args
if not args.cmd then pane.fail("pass cmd='<agent> [flags]'") end
local block = pane.open("exec " .. tostring(args.cmd))
-- A shell reports no status, so there is nothing to wait for.
if pane.is_shell(string.match(tostring(args.cmd), "^%S+")) then
  pane.say(block)
  rex.stop(0)
end
local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/wait-status.lua",
  "block=" .. block, "states=idle,blocked", "timeout=" .. (args.timeout or 120))
if not result.ok or rex.json.decode(result.stdout).state ~= "idle" then
  pane.say(pane.screen(block) or "")
  pane.say("the agent is not ready for a prompt")
end
pane.say(block)
rex.stop(result.code)
