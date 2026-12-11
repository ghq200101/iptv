// 一人选组：用户「只看指定分组」时，自动维护一份隐藏配置档（ug-<用户id>）。
//
// 为什么这么做：iptv 的令牌本身就绑一份配置档（app.js 解析 /u/<token>/… 时
// applyConfig(parseInterfaceTxt(), readConfig(user.profile))）。所以「按组授权」
// 不需要给鉴权链路加分支——只要把用户的 profile 指到一份「只留他该看的组」的档即可。
//
// 语义（与 user-group-token-feasibility.md §4.1 一致）：
//   groupsMode = 'all'    → 全量，沿用 user.profile（老数据不填就是这个，零迁移）
//   groupsMode = 'allow'  → 只放行 user.groups 里的组；档里写「全集 − groups」进 deletedGroups
// 白名单语义的意义：新增分组时不会自动漏给这些人。播放列表重建后由 watcher 反算补齐。

import { readFileSync } from "node:fs"
import { readConfig, saveConfig, listProfiles, createProfile, deleteProfile } from "./playlistConfig.js"
import { printGreen, printYellow } from "./colorOut.js"
import { userManager } from "./userManager.js"

const PROFILE_PREFIX = "ug-"
const WATCH_INTERVAL_MS = 5 * 60 * 1000 // 5 分钟：新组上线后自动补进黑名单

export function userProfileId(user) {
  return PROFILE_PREFIX + (user && user.id ? user.id : "unknown")
}

/** 该用户实际生效的配置档 id。allow 模式返回自动档，其它沿用绑定档。 */
export function effectiveProfileId(user) {
  if (!user) return ""
  if (user.groupsMode === "allow" && Array.isArray(user.groups)) return userProfileId(user)
  return typeof user.profile === "string" ? user.profile : ""
}

/** 从 interface.txt 里取当前全部分组名（与后台「频道分组」看到的一致）。 */
export function allGroupNames() {
  try {
    const txt = readFileSync(new URL("../data/interface.txt", import.meta.url), "utf8")
    const names = new Set()
    for (const m of txt.matchAll(/group-title="([^"]*)"/g)) {
      const g = String(m[1] || "").trim()
      if (g) names.add(g)
    }
    return [...names]
  } catch (e) {
    return []
  }
}

function ensureProfile(user) {
  const id = userProfileId(user)
  const list = listProfiles() || []
  if (list.some(p => p && p.id === id)) return id

  // 必须以站长档（default）为底本：空档会丢掉站长的隐藏频道、频道改名、屏蔽规则
  const short = String(user.name || "").trim().slice(0, 14) || "未命名"
  const r = createProfile({ id, name: `用户档·${short}`.slice(0, 20), fromProfile: "default" })
  if (!r || r.success === false) {
    printYellow(`创建用户档 ${id} 失败：${(r && r.message) || "未知原因"}`)
    return null
  }
  printGreen(`已创建用户档 ${id}（以站长档为底本）`)
  return id
}

/**
 * 把某个用户的选组同步进它的档。返回是否发生变化。
 * 只在 allow 模式下工作；all 模式什么都不做（沿用绑定档）。
 */
export function syncUserProfile(user) {
  if (!user || user.groupsMode !== "allow" || !Array.isArray(user.groups)) return false
  const id = ensureProfile(user)
  if (!id) return false

  const allow = new Set(user.groups.map(g => String(g || "").trim()).filter(Boolean))
  const all = allGroupNames()
  if (!all.length) return false
  const next = all.filter(g => !allow.has(g)).sort()

  const cfg = readConfig(id) || {}
  const prev = Array.isArray(cfg.deletedGroups) ? cfg.deletedGroups.slice().sort() : []
  if (prev.length === next.length && prev.every((v, i) => v === next[i])) return false

  cfg.deletedGroups = next
  const r = saveConfig(id, cfg)
  if (!r || r.success === false) {
    printYellow(`写用户档 ${id} 失败：${(r && r.message) || "未知原因"}`)
    return false
  }
  printGreen(`用户档 ${id} 已同步：放行 ${allow.size} 组，删除 ${next.length} 组`)
  return true
}

/** 用户被删除时清理它的自动档。 */
export function dropUserProfile(userId) {
  const id = PROFILE_PREFIX + userId
  const list = listProfiles() || []
  if (!list.some(p => p && p.id === id)) return false
  const r = deleteProfile(id)
  return !(r && r.success === false)
}

/** 全量对齐：新增分组、分组改名、档被误删都在这一步收口。 */
export function syncAllUsers() {
  let changed = 0
  let users = []
  try {
    users = (userManager.getConfig() || {}).users || []
  } catch (e) {
    return 0
  }
  for (const u of users) {
    if (u && u.groupsMode === "allow" && Array.isArray(u.groups) && u.groups.length) {
      if (syncUserProfile(u)) changed++
    }
  }
  return changed
}

let timer = null

/** 播放列表重建后新组会出现，靠这个定时器把它们补进各用户档的 deletedGroups。 */
export function startUserGroupWatcher(intervalMs = WATCH_INTERVAL_MS) {
  if (timer) return timer
  timer = setInterval(() => {
    try {
      const n = syncAllUsers()
      if (n) printGreen(`用户档定时对齐：${n} 个用户有变化`)
    } catch (e) {
      printYellow(`用户档定时对齐失败：${e.message}`)
    }
  }, intervalMs)
  if (timer.unref) timer.unref()
  return timer
}
