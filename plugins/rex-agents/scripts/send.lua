-- Send text or keys to a pane, wait for the result, and print the screen.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local args = rex.args
local block = args.block
if not block or (args.text == nil) == (args.keys == nil) then pane.fail("pass block and one of text or keys") end

local process, err = pane.process(block)
if not process then pane.fail(err) end
if process.last_exit or not process.foreground then pane.fail("the program in this pane has ended") end

local before = pane.status(block)

local function show()
  local text, screen_err = pane.screen(block)
  if not text then pane.fail(screen_err) end
  pane.say(text)
end

if args.keys then
  local keys = {}
  for key in string.gmatch(tostring(args.keys), "%S+") do table.insert(keys, key) end
  pane.must("send-key", "-s", block, "-b", block, (table.unpack or unpack)(keys))
  rex.sleep(1)
  show()
elseif pane.is_shell(process.foreground.name) and not before then
  local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/watch-pane.lua", "--args",
    rex.json.encode({ block = block, cmd = tostring(args.text), timeout = args.timeout }))
  show()
  if result.code == 2 then pane.say("still running. Watch it with watch-pane.lua block=" .. block) end
  if not result.ok then rex.stop(result.code) end
else
  pane.must("send", "--submit", "-s", block, "-b", block, tostring(args.text))
  if not before then
    rex.sleep(1)
    show()
    rex.stop(0)
  end
  local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/wait-status.lua",
    "block=" .. block, "after=" .. before.updated_at, "timeout=" .. (args.timeout or 3600))
  show()
  pane.say((string.gsub(result.stdout .. result.stderr, "%s+$", "")))
  local after = pane.process(block)
  local label = rex.json.decode(pane.must("block", "inspect", "-s", block, block, "--json")).block.label or ""
  -- A label that starts with a bracket marks a pane that an agent opened.
  if after and after.last_exit and string.sub(label, 1, 1) == "[" then
    pane.close(block)
    pane.say("closed the pane")
  end
  if not result.ok then rex.stop(result.code) end
end
