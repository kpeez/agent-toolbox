-- Shared calls for the pane scripts. A full block ID names its own session, so every call passes it as -s and -b.
local M = {}
local args = rex.args

function M.fail(message)
  io.stderr:write((string.gsub(tostring(message), "%s+$", "")) .. "\n")
  rex.stop(1)
end

function M.rex(...)
  local argv = { "rex" }
  if args.host then
    table.insert(argv, "-S")
    table.insert(argv, tostring(args.host))
  end
  for _, value in ipairs({ ... }) do table.insert(argv, tostring(value)) end
  local result, err = rex.exec(argv)
  if not result then M.fail(err) end
  return result
end

function M.must(...)
  local result = M.rex(...)
  if not result.ok then M.fail(result.stderr) end
  return result.stdout
end

-- Atuin runs the user's shell behind its own process, so Rex names atuin as the foreground program there.
local SHELLS = { atuin = true, sh = true, bash = true, zsh = true, fish = true, nu = true }

function M.is_shell(name)
  return SHELLS[(string.gsub(string.match(name, "[^/]*$"), "^-", ""))] == true
end

-- The program the user sees. Behind Atuin, it is the foreground process of the terminal that Atuin's child runs in.
function M.program(process)
  local name = process.foreground.name
  if name ~= "atuin" or args.host then return name end
  local ps = rex.exec({ "ps", "-axo", "pid=,ppid=,tty=,stat=,comm=" })
  if not ps or not ps.ok then return name end
  local tty
  for ppid, t in string.gmatch(ps.stdout, "%d+%s+(%d+)%s+(%S+)%s+%S+[^\n]*") do
    if tonumber(ppid) == process.foreground.pid then tty = t end
  end
  local front
  for t, stat, comm in string.gmatch(ps.stdout, "%d+%s+%d+%s+(%S+)%s+(%S+)%s+([^\n]*)") do
    if t == tty and string.find(stat, "+", 1, true) then
      if not M.is_shell(comm) then return comm end
      front = comm
    end
  end
  return front or name
end

function M.say(line)
  print(line)
  io.stdout:flush()
end

function M.screen(block)
  local shot = M.rex("capture", "-s", block, "-b", block, "--trim", "--unwrap")
  if not shot.ok then return nil, shot.stderr end
  local lines = {}
  for line in string.gmatch(shot.stdout, "([^\n]*)\n") do table.insert(lines, line) end
  while lines[#lines] and not string.match(lines[#lines], "%S") do table.remove(lines) end
  local keep = tonumber(args.lines) or 200
  local first = math.max(1, #lines - keep + 1)
  local text = table.concat(lines, "\n", first)
  if first > 1 then text = "[last " .. keep .. " of " .. #lines .. " lines]\n" .. text end
  return text
end

function M.process(block)
  local result = M.rex("block", "call", "-s", block, "-b", block, "process")
  if not result.ok then return nil, result.stderr end
  return rex.json.decode(result.stdout)
end

-- Without the zone, a time sorts as text: "10:00:00" comes before "10:00:00.5".
local function moment(record)
  return (string.gsub(string.gsub(record.updated_at, "Z$", ""), "[+-]%d%d:%d%d$", ""))
end

function M.status(block)
  local result = M.rex("block", "call", "-s", block, "-b", block, "program_status")
  local newest
  for _, record in ipairs(result.ok and rex.json.decode(result.stdout).records or {}) do
    if not newest or moment(record) > moment(newest) then newest = record end
  end
  return newest
end

-- Close a pane that an agent opened. Its label starts with a bracket; a user's label does not.
function M.close(block)
  local found = M.rex("block", "inspect", "-s", block, block, "--json")
  local label = found.ok and rex.json.decode(found.stdout).block.label or ""
  if string.sub(label, 1, 1) ~= "[" then return false end
  return M.rex("block", "close", "-s", block, block).ok
end

-- Rex reads KEY=VALUE by type before the script runs, so 3.10 arrives as 3.1, 1e3 as 1000, and {"a":1} as a table.
function M.text(key)
  local value = args[key]
  if type(value) == "table" or type(value) == "number" then
    M.fail("Rex can change a number or JSON in " .. key .. ". Pass it as a JSON string: --args '{\"" .. key .. "\":\"...\"}'")
  end
  return value ~= nil and tostring(value) or nil
end

-- Open a pane below the caller's own, or below beside=. On another host the caller has no pane, so open a tab in session=.
function M.open(command)
  if not args.label then M.fail("pass label='[<agent>] <task>'") end
  local argv = { "run", "--keep-open", "--focus=false", "--json", "--label", args.label }
  local function add(...) for _, value in ipairs({ ... }) do table.insert(argv, value) end end
  if args.host then
    if not args.session then M.fail("pass session= for a pane on another host") end
    add("-s", args.session)
  else
    local anchor = args.beside or rex.block_id
    if not anchor then M.fail("run this from a Rex pane") end
    add("-s", anchor, "-b", anchor, "--split=below", "--ratio", 30, "--cwd", args.cwd or os.getenv("PWD"))
  end
  if args.host and args.cwd then add("--cwd", args.cwd) end
  for name in string.gmatch(args.env or "", "[^,%s]+") do add("--env", name) end
  add("--", "bash", "-c", command)
  return rex.json.decode(M.must((table.unpack or unpack)(argv))).block_ids[1]
end

return M
