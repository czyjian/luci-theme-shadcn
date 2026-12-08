#!/usr/bin/lua
local nixio = require("nixio")
local bit = nixio.bit

local mode = (arg[2] == "global") and "global" or "cn"
local CACHE_PATH = "/tmp/shadcn-nat-" .. mode .. ".json"
local STUN_SERVERS = (mode == "global") and {
  { host = "stun.voipbuster.com", port = 3478 },
  { host = "stun.syncthing.net", port = 3478 },
  { host = "stun.sipgate.net", port = 3478 },
} or {
  { host = "stun.miwifi.com", port = 3478 },
  { host = "stun.qq.com", port = 3478 },
}

local function json_escape(s)
  s = tostring(s or "")
  s = s:gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("\n", "\\n"):gsub("\r", "\\r")
  return '"' .. s .. '"'
end

local function encode_json(tbl)
  local parts = {}
  for k, v in pairs(tbl) do
    local val
    if type(v) == "boolean" then
      val = v and "true" or "false"
    elseif type(v) == "number" then
      val = tostring(v)
    elseif v == nil then
      val = "null"
    else
      val = json_escape(v)
    end
    parts[#parts + 1] = json_escape(k) .. ":" .. val
  end
  return "{" .. table.concat(parts, ",") .. "}"
end

local function u16be(n)
  return string.char(bit.band(bit.rshift(n, 8), 0xff), bit.band(n, 0xff))
end

local function u32be(n)
  return string.char(
    bit.band(bit.rshift(n, 24), 0xff),
    bit.band(bit.rshift(n, 16), 0xff),
    bit.band(bit.rshift(n, 8), 0xff),
    bit.band(n, 0xff)
  )
end

local function read_u16be(s, i)
  local a, b = s:byte(i, i + 1)
  if not a or not b then return nil end
  return a * 256 + b
end

local function read_u32be(s, i)
  local a, b, c, d = s:byte(i, i + 3)
  if not a or not d then return nil end
  return ((a * 256 + b) * 256 + c) * 256 + d
end

local function random_tid()
  local f = io.open("/dev/urandom", "rb")
  if f then
    local bytes = f:read(12)
    f:close()
    if bytes and #bytes == 12 then return bytes end
  end
  math.randomseed(os.time() + math.floor(os.clock() * 1000))
  local out = {}
  for i = 1, 12 do out[i] = string.char(math.random(0, 255)) end
  return table.concat(out)
end

local function build_binding_request(tid, change_flags)
  local attrs = ""
  if change_flags and change_flags > 0 then
    attrs = u16be(0x0003) .. u16be(4) .. u32be(change_flags)
  end
  return u16be(0x0001) .. u16be(#attrs) .. u32be(0x2112A442) .. tid .. attrs
end

local function parse_addr_attr(val, xor_magic)
  if #val < 8 then return nil end
  local family = val:byte(2)
  if family ~= 0x01 then return nil end
  local port = read_u16be(val, 3)
  local ip_num = read_u32be(val, 5)
  if not port or not ip_num then return nil end
  if xor_magic then
    port = bit.bxor(port, 0x2112)
    ip_num = bit.bxor(ip_num, 0x2112A442)
  end
  local b1 = bit.band(bit.rshift(ip_num, 24), 0xff)
  local b2 = bit.band(bit.rshift(ip_num, 16), 0xff)
  local b3 = bit.band(bit.rshift(ip_num, 8), 0xff)
  local b4 = bit.band(ip_num, 0xff)
  return string.format("%d.%d.%d.%d", b1, b2, b3, b4), port
end

local function parse_stun_response(pkt, expected_tid)
  if not pkt or #pkt < 20 then return nil end
  local msg_type = read_u16be(pkt, 1)
  local msg_len = read_u16be(pkt, 3)
  if msg_type ~= 0x0101 then return nil end
  if pkt:sub(9, 20) ~= expected_tid then return nil end
  local res = {}
  local pos = 21
  local limit = math.min(#pkt, 20 + (msg_len or 0))
  while pos + 3 <= limit do
    local atype = read_u16be(pkt, pos)
    local alen = read_u16be(pkt, pos + 2)
    pos = pos + 4
    if not atype or not alen or pos + alen - 1 > limit then break end
    local val = pkt:sub(pos, pos + alen - 1)
    if atype == 0x0001 then
      local ip, port = parse_addr_attr(val, false)
      if ip then res.mapped_ip, res.mapped_port = ip, port end
    elseif atype == 0x0020 then
      local ip, port = parse_addr_attr(val, true)
      if ip then res.xor_ip, res.xor_port = ip, port end
    elseif atype == 0x0005 or atype == 0x802c then
      local ip, port = parse_addr_attr(val, false)
      if ip then res.changed_ip, res.changed_port = ip, port end
    end
    local pad = (4 - (alen % 4)) % 4
    pos = pos + alen + pad
  end
  res.ip = res.xor_ip or res.mapped_ip
  res.port = res.xor_port or res.mapped_port
  return res
end

local POLLIN = nixio.poll_flags("in")
local function stun_exchange(sock, host_ip, port, change_flags, timeout_ms)
  local tid = random_tid()
  local req = build_binding_request(tid, change_flags)
  while sock:recvfrom(2048) do end
  for _ = 1, 2 do
    sock:sendto(req, host_ip, port)
    local ready = nixio.poll({ { fd = sock, events = POLLIN } }, timeout_ms or 1200)
    if ready and ready > 0 then
      while true do
        local pkt = sock:recvfrom(2048)
        if not pkt then break end
        local parsed = parse_stun_response(pkt, tid)
        if parsed and parsed.ip then return parsed end
      end
    end
  end
  return nil
end

local function resolve_ipv4(host)
  local infos = nixio.getaddrinfo(host, "inet")
  if not infos then return nil end
  for _, info in ipairs(infos) do
    if info.socktype == "dgram" or info.address then
      return info.address
    end
  end
  return nil
end

local function get_local_ip(remote_ip, remote_port)
  local s = nixio.socket("inet", "dgram")
  if not s then return nil end
  local ok = s:connect(remote_ip, remote_port)
  local name = ok and s:getsockname() or nil
  s:close()
  return name
end

local function get_egress_iface()
  local p = io.popen("ip route show default 2>/dev/null")
  local route = p and p:read("*a") or ""
  if p then p:close() end
  local dev = route:match("dev%s+(%S+)")
  if not dev then return "默认出口" end
  local up = io.popen("ubus call network.interface dump 2>/dev/null")
  local dump = up and up:read("*a") or ""
  if up then up:close() end
  for block in dump:gmatch('{%s*"interface"%s*:%s*"[^"]+"[^}]-}') do
    local iface = block:match('"interface"%s*:%s*"([^"]+)"')
    local l3 = block:match('"l3_device"%s*:%s*"([^"]+)"')
    local d = block:match('"device"%s*:%s*"([^"]+)"')
    if iface and (l3 == dev or d == dev) then
      return iface
    end
  end
  return dev
end

local META = {
  open_internet = { label = "公网 IP · 无 NAT", tone = "good" },
  full_cone = { label = "NAT1 · 全锥形", tone = "good" },
  restricted_cone = { label = "NAT2 · 地址受限", tone = "info" },
  port_restricted_cone = { label = "NAT3 · 端口受限", tone = "warn" },
  symmetric = { label = "NAT4 · 对称型", tone = "bad" },
  symmetric_firewall = { label = "对称防火墙", tone = "warn" },
  udp_blocked = { label = "UDP 受阻", tone = "bad" },
  unknown = { label = "检测失败", tone = "muted" },
}

local function detect_nat()
  local now = os.time()
  for _, srv in ipairs(STUN_SERVERS) do
    local server_ip = resolve_ipv4(srv.host)
    if server_ip then
      local sock = nixio.socket("inet", "dgram")
      if sock then
        sock:setblocking(false)
        sock:bind("0.0.0.0", 0)
        local test1 = stun_exchange(sock, server_ip, srv.port, 0, 1200)
        if test1 and test1.ip then
          local local_ip = get_local_ip(server_ip, srv.port)
          local nat_type = "unknown"
          if local_ip and local_ip == test1.ip then
            local test2 = stun_exchange(sock, server_ip, srv.port, 0x06, 1200)
            nat_type = test2 and "open_internet" or "symmetric_firewall"
          else
            local test2 = stun_exchange(sock, server_ip, srv.port, 0x06, 1200)
            if test2 then
              nat_type = "full_cone"
            elseif test1.changed_ip and test1.changed_port then
              local test1_alt = stun_exchange(sock, test1.changed_ip, test1.changed_port, 0, 1200)
              if not test1_alt then
                nat_type = "unknown"
              elseif test1_alt.ip ~= test1.ip or test1_alt.port ~= test1.port then
                nat_type = "symmetric"
              else
                local test3 = stun_exchange(sock, test1.changed_ip, test1.changed_port, 0x02, 1200)
                nat_type = test3 and "restricted_cone" or "port_restricted_cone"
              end
            else
              nat_type = "port_restricted_cone"
            end
          end
          sock:close()
          if nat_type ~= "unknown" then
            local meta = META[nat_type]
            return {
              ok = true,
              mode = mode,
              type = nat_type,
              label = meta.label,
              tone = meta.tone,
              iface = get_egress_iface(),
              external_ip = test1.ip,
              external_port = test1.port,
              server = srv.host,
              checked_at = now,
            }
          end
        else
          sock:close()
        end
      end
    end
  end
  local meta = META.udp_blocked
  return {
    ok = false,
    mode = mode,
    type = "udp_blocked",
    label = meta.label,
    tone = meta.tone,
    iface = get_egress_iface(),
    checked_at = now,
    error = "STUN servers unreachable",
  }
end

local action = arg[1] or "status"
if action == "status" then
  local f = io.open(CACHE_PATH, "r")
  if f then
    local content = f:read("*a")
    f:close()
    if content and content:match("^%s*{") then
      io.write(content .. "\n")
      return
    end
  end
  io.write(encode_json({ ok = false, mode = mode, type = "untested", label = "未检测", tone = "muted", iface = get_egress_iface() }) .. "\n")
elseif action == "detect" then
  local res = detect_nat()
  local json = encode_json(res)
  local f = io.open(CACHE_PATH, "w")
  if f then
    f:write(json)
    f:close()
  end
  io.write(json .. "\n")
end
