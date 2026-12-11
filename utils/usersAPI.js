// 用户访问令牌 后台 API（一人一源，issue: 用户管理）
// 仅站长密码 pass 可调用（路由挂在 /api/ 下，已由 passAuthed 把关）。

import { pass } from "../config.js"
import { userManager } from "./userManager.js"
import { syncUserProfile, dropUserProfile } from "./userGroupProfiles.js"

export function getUsersAPI() {
  try {
    // passSet：没设访问密码时裸地址对所有人开放，令牌挡不住任何人——后台据此在用户管理顶部提醒（issue #141）
    return { success: true, data: userManager.getConfig(), passSet: pass !== "" }
  } catch (e) {
    return { success: false, message: e.message }
  }
}

export function addUserAPI(payload = {}) {
  const r = userManager.addUser(payload)
  // 新增时如果就是「指定分组」，立刻把自动档建出来并写好删除清单
  if (r && r.success && r.user && r.user.groupsMode === 'allow') {
    try { syncUserProfile(r.user) } catch (e) {}
  }
  return r
}

export function updateUserAPI(id, fields = {}) {
  if (!id) return { success: false, message: '缺少用户 id' }
  const r = userManager.updateUser(id, fields)
  if (r && r.success && (fields.groups !== undefined || fields.groupsMode !== undefined)) {
    try {
      const u = ((r.data || {}).users || []).find(x => x.id === id)
      if (u && u.groupsMode === 'allow') syncUserProfile(u)
    } catch (e) {}
  }
  return r
}

export function removeUserAPI(id) {
  if (!id) return { success: false, message: '缺少用户 id' }
  const r = userManager.removeUser(id)
  if (r && r.success) { try { dropUserProfile(id) } catch (e) {} }
  return r
}

export function regenUserTokenAPI(id) {
  if (!id) return { success: false, message: '缺少用户 id' }
  return userManager.regenToken(id)
}

export function setUserTokenAPI(id, token) {
  if (!id) return { success: false, message: '缺少用户 id' }
  return userManager.setToken(id, token)
}
