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

local function wait_for_turn(record)
  local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/wait-status.lua",
    "block=" .. block, "after=" .. record.updated_at, "timeout=" .. (args.timeout or 3600))
  show()
  pane.say((string.gsub(result.stdout .. result.stderr, "%s+$", "")))
  local after = pane.process(block)
  if after and after.last_exit and pane.close(block) then pane.say("closed the pane") end
  if not result.ok then rex.stop(result.code) end
end

if args.keys then
  local keys = {}
  for key in string.gmatch(tostring(args.keys), "%S+") do table.insert(keys, key) end
  pane.must("send-key", "-s", block, "-b", block, (table.unpack or unpack)(keys))
  rex.sleep(1)
  -- An approved prompt sets the agent to work again.
  local now = pane.status(block)
  if before and now and now.state == "working" then wait_for_turn(now) else show() end
  rex.stop(0)
end

local text = pane.text("text")
local program = pane.program(process)
if pane.is_shell(program) and not (program == "atuin" and before) then
  local result = pane.rex("do", "-s", block, rex.fs.script_dir() .. "/watch-pane.lua", "--args",
    rex.json.encode({ block = block, cmd = text, timeout = args.timeout, host = args.host, attached = true }))
  show()
  if result.code == 2 then
    pane.say("still running. Watch it with watch-pane.lua block=" .. block .. (args.host and " host=" .. args.host or ""))
  elseif not result.ok then
    pane.say(result.stdout .. result.stderr)
  end
  if not result.ok then rex.stop(result.code) end
else
  pane.must("send", "--submit", "-s", block, "-b", block, "--", text)
  if before then
    wait_for_turn(before)
  else
    rex.sleep(1)
    show()
  end
end
