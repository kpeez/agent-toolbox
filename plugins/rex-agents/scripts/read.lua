-- Print the screen of a pane, whichever session holds it, and what runs there.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local block = rex.args.block
if not block then pane.fail("pass block=") end
local text, err = pane.screen(block)
if not text then pane.fail(err) end
print(text)
local process = pane.process(block)
if process and process.last_exit then
  print("[exited " .. tostring(process.last_exit.exit_code) .. "]")
elseif process and process.foreground then
  print("[running " .. process.foreground.name .. "]")
end
