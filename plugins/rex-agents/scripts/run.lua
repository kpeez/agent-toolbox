-- Run a Bash command in a labeled pane, wait for it, print its output and exit code, and close the pane.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local args = rex.args
if (args.cmd == nil) == (args.block == nil) then pane.fail("pass cmd to run a command, or block to wait for one that is running") end

local block = args.block or pane.open(pane.text("cmd"))
pane.say("running in " .. block)
pane.rex("wait", "-s", block, block)

local process = pane.process(block)
if not process then
  pane.say("the pane was closed before the command finished")
  rex.stop(1)
end
if not process.last_exit then
  pane.say("lost the connection; the command still runs. Wait again with block=" .. block)
  rex.stop(2)
end
local text, err = pane.screen(block)
if not text then pane.fail(err) end
pane.say(text)
pane.say("exit code " .. tostring(process.last_exit.exit_code))
if not pane.close(block) then pane.say("left the pane open: " .. block) end
rex.stop(process.last_exit.exit_code or 1)
