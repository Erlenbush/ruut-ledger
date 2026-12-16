-- Run RuutLedger.lua against stubbed WoW APIs (Lua 5.1, like the game client).
-- Usage: lua5.1 addon/test/harness.lua [legacy]
local legacy = arg[1] == "legacy"
local handlers, frame = {}, {}
function CreateFrame() return frame end
function frame:RegisterEvent(e) handlers[e] = true end
function frame:SetScript(_, fn) frame.fn = fn end
local money, serverTime = 123456, 1800000000
function GetServerTime() return serverTime end
function GetMoney() return money end
function UnitGUID() return "Player-4372-0ABCDEF0" end
function UnitName() return "Ruut" end
function UnitLevel() return 52 end
function UnitFactionGroup() return "Alliance" end
function UnitClass() return "Priest", "PRIEST" end
function GetBuildInfo() return "1.60.1", "70399", "Dec 1 2026", 16001 end
function ReloadUI() reloaded = true end
SlashCmdList = {}
-- bag 0: 2x Peacebloom (2447) in two stacks of 5 and 3; bag 1: one Circlet. Bank (-1): 20 Peacebloom.
local bags = { [0] = { [1] = { 2447, 5 }, [3] = { 2447, 3 } }, [1] = { [2] = { 10041, 1 } }, [-1] = { [1] = { 2447, 20 } } }
local slots = { [0] = 16, [1] = 6, [2] = 0, [3] = 0, [4] = 0, [-1] = 24, [5] = 0, [6] = 0, [7] = 0, [8] = 0, [9] = 0, [10] = 0 }
if legacy then
  function GetContainerNumSlots(b) return slots[b] or 0 end
  function GetContainerItemInfo(b, s)
    local it = bags[b] and bags[b][s]
    if it then return "icon", it[2], false, 1, false, false, "link", false, false, it[1] end
  end
else
  C_Container = {
    GetContainerNumSlots = function(b) return slots[b] or 0 end,
    GetContainerItemInfo = function(b, s)
      local it = bags[b] and bags[b][s]
      if it then return { itemID = it[1], stackCount = it[2] } end
    end,
  }
end
print = function() end -- silence addon prints

dofile("addon/RuutLedger/RuutLedger.lua")
local function fire(e) frame.fn(frame, e) end

local function assertEq(a, b, msg) if a ~= b then error((msg or "") .. ": expected " .. tostring(b) .. ", got " .. tostring(a), 2) end end

fire("PLAYER_LOGIN")
local c = RuutLedgerDB.characters["Player-4372-0ABCDEF0"]
assertEq(c.money, 123456, "money")
assertEq(c.bags[2447], 8, "bag stacks summed")
assertEq(c.bags[10041], 1, "circlet")
assertEq(c.bank, nil, "bank unknown until opened")
assertEq(#c.moneyLog, 1, "first money log")

serverTime = serverTime + 60; money = 100000; fire("PLAYER_MONEY")
serverTime = serverTime + 60; fire("PLAYER_MONEY") -- unchanged money: not logged again
assertEq(#c.moneyLog, 2, "log only changes")
assertEq(c.moneyLog[2][2], 100000, "logged value")

fire("BANKFRAME_OPENED")
assertEq(c.bank[2447], 20, "bank")
assertEq(c.bankTs, serverTime, "bank ts")

for i = 1, 600 do money = money + 1; fire("PLAYER_MONEY") end
assertEq(#c.moneyLog, 500, "log capped")

SlashCmdList.RUUTLEDGER("")
assertEq(reloaded, true, "/rl reloads")
SlashCmdList.RUUTLEDGER("info") -- must not error
io.stdout:write("addon harness OK (" .. (legacy and "legacy" or "C_Container") .. " API)\n")

-- Serialize RuutLedgerDB the way the WoW client writes SavedVariables
-- (tab-indented, keys sorted, array entries annotated "-- [n]"), for the
-- uploader's parser tests.
local function ser(v, indent)
  local t = type(v)
  if t == "string" then return string.format("%q", v) end
  if t ~= "table" then return tostring(v) end
  local pad = string.rep("\t", indent + 1)
  local out = { "{\n" }
  local n = #v
  for i = 1, n do out[#out + 1] = pad .. ser(v[i], indent + 1) .. ", -- [" .. i .. "]\n" end
  local keys = {}
  for k in pairs(v) do if not (type(k) == "number" and k >= 1 and k <= n and k % 1 == 0) then keys[#keys + 1] = k end end
  table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
  for _, k in ipairs(keys) do
    local ks = type(k) == "string" and string.format("[%q]", k) or "[" .. tostring(k) .. "]"
    out[#out + 1] = pad .. ks .. " = " .. ser(v[k], indent + 1) .. ",\n"
  end
  out[#out + 1] = string.rep("\t", indent) .. "}"
  return table.concat(out)
end
if arg[2] then
  -- Trim the money log so the fixture stays small and readable.
  for _, ch in pairs(RuutLedgerDB.characters) do
    local keep = {}
    for i = #ch.moneyLog - 2, #ch.moneyLog do keep[#keep + 1] = ch.moneyLog[i] end
    ch.moneyLog = keep
  end
  local fh = assert(io.open(arg[2], "w"))
  fh:write("\nRuutLedgerDB = " .. ser(RuutLedgerDB, 0) .. "\n")
  fh:close()
end
