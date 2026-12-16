-- Ruut Ledger: records gold, bag and bank contents per character into
-- SavedVariables (RuutLedgerDB). The uploader on the PC sends that file to
-- the site. WoW writes SavedVariables only on logout, /reload or disconnect,
-- so the site's gold is "as of" the last of those. /rl saves now (reloads UI).
--
-- The Forever client's API is not documented: container functions are
-- feature-detected (C_Container first, legacy globals as fallback).

local ADDON = ...
local SCHEMA = 1
local MONEY_LOG_MAX = 500

local f = CreateFrame("Frame")

local function now()
  if GetServerTime then return GetServerTime() end
  return time()
end

local Container = {}
if C_Container and C_Container.GetContainerNumSlots then
  Container.numSlots = C_Container.GetContainerNumSlots
  Container.itemAt = function(bag, slot)
    local info = C_Container.GetContainerItemInfo(bag, slot)
    if info then return info.itemID, info.stackCount end
  end
else
  Container.numSlots = GetContainerNumSlots
  Container.itemAt = function(bag, slot)
    local _, count, _, _, _, _, _, _, _, itemID = GetContainerItemInfo(bag, slot)
    return itemID, count
  end
end

local BACKPACK = BACKPACK_CONTAINER or 0
local BANK = BANK_CONTAINER or -1
local NUM_BAGS = NUM_BAG_SLOTS or 4
local NUM_BANK_BAGS = NUM_BANKBAGSLOTS or 6

-- Sum item counts over a list of container ids -> { [itemID] = count }.
local function scan(containers)
  local counts = {}
  for _, bag in ipairs(containers) do
    local n = Container.numSlots(bag) or 0
    for slot = 1, n do
      local id, count = Container.itemAt(bag, slot)
      if id then counts[id] = (counts[id] or 0) + (count or 1) end
    end
  end
  return counts
end

local function bagIds()
  local ids = {}
  for i = BACKPACK, BACKPACK + NUM_BAGS do ids[#ids + 1] = i end
  return ids
end

local function bankIds()
  local ids = { BANK }
  for i = NUM_BAGS + 1, NUM_BAGS + NUM_BANK_BAGS do ids[#ids + 1] = i end
  return ids
end

local function record()
  RuutLedgerDB = RuutLedgerDB or {}
  local db = RuutLedgerDB
  db.schema = SCHEMA
  db.characters = db.characters or {}
  local guid = UnitGUID("player")
  if not guid then return nil end
  local c = db.characters[guid]
  if not c then
    c = { moneyLog = {} }
    db.characters[guid] = c
  end
  c.guid = guid
  c.name = UnitName("player")
  c.level = UnitLevel("player")
  c.faction = UnitFactionGroup("player")
  local _, class = UnitClass("player")
  c.class = class
  return c
end

local function recordMoney()
  local c = record()
  if not c then return end
  local copper = GetMoney()
  local ts = now()
  local log = c.moneyLog
  local last = log[#log]
  if not last or last[2] ~= copper then
    log[#log + 1] = { ts, copper }
    while #log > MONEY_LOG_MAX do table.remove(log, 1) end
  end
  c.money = copper
  c.moneyTs = ts
end

local function recordBags()
  local c = record()
  if not c then return end
  c.bags = scan(bagIds())
  c.bagsTs = now()
end

local function recordBank()
  local c = record()
  if not c then return end
  c.bank = scan(bankIds())
  c.bankTs = now()
end

f:RegisterEvent("PLAYER_LOGIN")
f:RegisterEvent("PLAYER_MONEY")
f:RegisterEvent("BAG_UPDATE_DELAYED")
f:RegisterEvent("BANKFRAME_OPENED")
f:RegisterEvent("PLAYERBANKSLOTS_CHANGED")
f:RegisterEvent("PLAYER_LOGOUT")

f:SetScript("OnEvent", function(_, event)
  if event == "PLAYER_LOGIN" then
    recordMoney()
    recordBags()
  elseif event == "PLAYER_MONEY" then
    recordMoney()
  elseif event == "BAG_UPDATE_DELAYED" then
    recordBags()
  elseif event == "BANKFRAME_OPENED" or event == "PLAYERBANKSLOTS_CHANGED" then
    recordBank()
  elseif event == "PLAYER_LOGOUT" then
    recordMoney()
    recordBags()
  end
end)

SLASH_RUUTLEDGER1 = "/ruutledger"
SLASH_RUUTLEDGER2 = "/rl"
SlashCmdList.RUUTLEDGER = function(msg)
  msg = (msg or ""):lower()
  if msg == "info" then
    local _, build, _, iface = GetBuildInfo()
    local c = record()
    print(("|cffd4af37Ruut Ledger|r interface %s (build %s). Gold %s, %d money changes logged."):format(
      tostring(iface), tostring(build), GetCoinTextureString and GetCoinTextureString(GetMoney()) or tostring(GetMoney()),
      c and #c.moneyLog or 0))
    print("Set '## Interface:' in RuutLedger.toc to the interface number above if the addon shows as out of date.")
    return
  end
  -- Default: save now. SavedVariables are written on reload.
  recordMoney()
  recordBags()
  ReloadUI()
end
