-- Watch a shell pane and print one JSON line each time its prompt returns.
-- With cmd=, open the pane first and type the command without running it.
-- With block= and cmd=, submit the command in that pane, and stop when its prompt returns.
local pane = dofile(rex.fs.script_dir() .. "/pane_lib.lua")
local TERMINAL = "com.superlogical.terminal"
local args = rex.args
local block = args.block
local timeout = tonumber(args.timeout) or 1700
local submit = args.cmd ~= nil and block ~= nil
local typed = args.cmd == nil
local shell_reports_prompt = false
local shell_pids = {}
local prompt_pid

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

if not args.cmd and not block then fail("pass cmd to open a pane, or block to watch one") end
-- A shell runs each typed line at its line break, before the user presses Enter.
if not block and string.find(tostring(args.cmd), "%c") then
  fail("cmd must be one line. Write the commands to a file, and pass cmd='bash <file>'")
end
if args.host and not block then
  fail("this pane opens on your own machine. Leave out host, and pass cmd='ssh -t <host> <command>'")
end
-- Events and block calls reach only the session this script is attached to, so attach to the session that holds the pane.
if block and not args.attached then
  local inner = { attached = true }
  for key, value in pairs(args) do inner[key] = value end
  local argv = { "rex" }
  if args.host then argv = { "rex", "-S", tostring(args.host) } end
  for _, value in ipairs({ "do", "-s", block, rex.fs.script_dir() .. "/watch-pane.lua", "--args", rex.json.encode(inner) }) do table.insert(argv, value) end
  local function forward(stream)
    return function(data)
      stream:write(data)
      stream:flush()
    end
  end
  local child, err = rex.exec.start(argv, { stdout = forward(io.stdout), stderr = forward(io.stderr) })
  if not child then fail(err) end
  rex.stop(child:wait().code)
end
if block then
  local process, err = rex.block.call(TERMINAL, "process", { block_id = block })
  if err then fail(err) end
  if process.child then shell_pids[process.child.pid] = true end
  prompt_pid = process.foreground and process.foreground.pid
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
  emit("prompt_returned", { screen = screen_tail() })
  if args.once or submit then rex.stop(0) end
end

-- Between the parts of `a && b`, the shell is in the foreground for a moment, and fish reports each `cd` at once.
local function when_settled(shell)
  rex.after(0.3, function()
    local process = rex.block.call(TERMINAL, "process", { block_id = block })
    local front = process and process.foreground
    if not front then return end
    if shell then
      if front.pid == shell then prompt_returned() end
    elseif pane.is_shell(pane.program(process)) and (not submit or front.pid == prompt_pid) then
      prompt_returned()
    end
  end)
end

rex.on("block_event", function(ctx, ev)
  if ctx.block_id ~= block then return end
  if ev.name == "child_exited" then
    emit("shell_exited", { exit_code = ev.exit_code })
    rex.stop(0)
  elseif ev.name == "pwd_changed" then
    shell_reports_prompt = true
    if typed then when_settled() else type_command() end
  elseif ev.name == "process_changed" and typed and not shell_reports_prompt then
    -- zsh and bash can send no pwd_changed, so take the shell's return to the foreground instead.
    local returned = ev.foreground and shell_pids[ev.foreground.pid]
    shell_pids = {}
    for _, process in ipairs(ev.ancestors or {}) do shell_pids[process.pid] = true end
    if returned then when_settled(ev.foreground.pid) end
  end
end)

rex.on("block_closed", function(_, ev)
  if ev.block_id ~= block then return end
  emit("pane_closed")
  rex.stop(0)
end)

if submit then
  rex.after(0, function()
    typed = true
    local sent = pane.rex("send", "--submit", "-s", block, "-b", block, "--", args.cmd)
    if not sent.ok then fail(sent.stderr) end
  end)
  -- A builtin starts no process, so no event can follow it. Nushell runs long commands such as `sleep` in its own
  -- process, and Atuin hides the shell, but both send pwd_changed at each prompt.
  rex.after(2, function()
    local process = rex.block.call(TERMINAL, "process", { block_id = block })
    local front = process and process.foreground
    if front and front.pid == prompt_pid and front.name ~= "nu" and front.name ~= "atuin" then when_settled(prompt_pid) end
  end)
else
  rex.after(5, function()
    if not typed then type_command() end
  end)
end

rex.after(timeout, function()
  emit("timeout")
  rex.stop(2)
end)
