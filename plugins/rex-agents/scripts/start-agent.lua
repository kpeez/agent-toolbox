-- Start an interactive agent or a shell in a labeled pane, and print its block when it is ready for a prompt.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local args = rex.args
if not args.cmd then pane.fail("pass cmd='<agent> [flags]'") end
local cmd = pane.text("cmd")
local block = pane.open(cmd)
-- A shell reports no status, so there is nothing to wait for.
if pane.is_shell(string.match(cmd, "%S+")) then
  pane.say(block)
  rex.stop(0)
end
local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/wait-status.lua",
  "block=" .. block, "states=idle,blocked", "timeout=" .. (args.timeout or 120))
local record = result.ok and rex.json.decode(result.stdout) or {}
if record.state ~= "idle" then
  pane.say(pane.screen(block) or "")
  if record.event == "child_exited" then
    pane.close(block)
    pane.fail("the agent exited with code " .. tostring(record.exit_code))
  end
  pane.say("the agent is not ready for a prompt")
end
pane.say(block)
rex.stop(record.state == "idle" and 0 or 1)
