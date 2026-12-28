-- Watch a shell pane and print one JSON line each time its prompt returns.
-- With cmd=, open the pane first and type the command without running it.
local TERMINAL = "com.superlogical.terminal"
local args = rex.args
local block = args.block
local timeout = tonumber(args.timeout) or 1700
local typed = args.cmd == nil
local shell_reports_prompt = false
local shell_pids = {}

local function emit(event, extra)
  local out = { block = block, event = event }
  for key, value in pairs(extra or {}) do out[key] = value end
  print(rex.json.encode(out))
  io.stdout:flush()
end

local function fail(message)
  emit("error", { error = message })
  rex.stop(1)
end

local function screen_tail()
  local screen = rex.block.call(TERMINAL, "format", { block_id = block, format = "text", trim = true })
  local lines = {}
  for line in string.gmatch(screen and screen.content or "", "[^\n]+") do
    if string.match(line, "%S") then table.insert(lines, line) end
  end
  return table.concat(lines, "\n", math.max(1, #lines - 14))
end

local function type_command()
  typed = true
  local _, err = rex.block.call(TERMINAL, "write", { block_id = block, data = tostring(args.cmd) })
  if err then fail(err) end
  emit("ready")
end

if (args.cmd == nil) == (block == nil) then fail("pass cmd to open a pane, or block to watch one") end
if block then
  local process, err = rex.block.call(TERMINAL, "process", { block_id = block })
  if err then fail(err) end
  if process.child then shell_pids[process.child.pid] = true end
else
  if not rex.block_id then fail("run this from a Rex pane") end
  local split = { "rex", "split", "-b", rex.block_id, "--split=below", "--ratio", "30", "--focus=false", "--json", "--label", args.label or "[agent] run this" }
  if args.cwd then
    table.insert(split, "--cwd")
    table.insert(split, args.cwd)
  end
  local result, err = rex.exec(split)
  if not result or not result.ok then fail(err or result.stderr) end
  block = rex.json.decode(result.stdout).block_ids[1]
end

local function prompt_returned()
  if not typed then return type_command() end
  emit("prompt_returned", { screen = screen_tail() })
  if args.once then rex.stop(0) end
end

rex.on("block_event", function(ctx, ev)
  if ctx.block_id ~= block then return end
  if ev.name == "child_exited" then
    emit("shell_exited", { exit_code = ev.exit_code })
    rex.stop(0)
  elseif ev.name == "pwd_changed" then
    shell_reports_prompt = true
    prompt_returned()
  elseif ev.name == "process_changed" and typed and not shell_reports_prompt then
    -- zsh and bash can send no pwd_changed, so take the shell's return to the foreground instead.
    local returned = ev.foreground and shell_pids[ev.foreground.pid]
    shell_pids = {}
    for _, process in ipairs(ev.ancestors or {}) do shell_pids[process.pid] = true end
    if returned then prompt_returned() end
  end
end)

rex.on("block_closed", function(_, ev)
  if ev.block_id ~= block then return end
  emit("pane_closed")
  rex.stop(0)
end)

rex.after(5, function()
  if not typed then type_command() end
end)

rex.after(timeout, function()
  emit("timeout")
  rex.stop(2)
end)
