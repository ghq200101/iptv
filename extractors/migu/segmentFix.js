/**
 * 咪咕 TS 分片的 SPS 改写。
 *
 * 咪咕 720P 流的 SPS 里把 level_idc 写成 51（Level 5.1），而实际流是 High@1280x720，
 * 只需要 Level 3.1。浏览器侧（hls.js → mux.js 转 fMP4 → MediaSource）拿到 avcC 里的
 * level=51 会判定超出解码能力，直接抛 MEDIA_ERR_DECODE / bufferAppendError，表现为
 * 「卡住不动、err=3」。原生播放器（Televizo、VLC）不读 level 字段，所以同一个地址
 * 它们能播、网页播不了。
 *
 * 实测对照（同一批 4 个连续分片，只有这一个字节不同）：
 *   原始 level=51  → err=3 bufferAppendError FATAL
 *   改写 level=31  → 完整播完，24.1s，无报错
 *
 * 因此这里只在全代理转发时把 SPS 的 level_idc 降到 31，不改分辨率、不改码率、
 * 不重封装、不重算长度——TS 是固定 188 字节的容器，改 payload 里一个字节不影响任何结构。
 */

/** 要降到的 level_idc：31 = Level 3.1，覆盖 1280x720 绰绰有余。 */
export const SPS_TARGET_LEVEL = 31

// NAL 起始码两种长度都认。0x67 = nal_ref_idc 3 + type 7（SPS）。
const MARKERS = [
  Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67]),
  Buffer.from([0x00, 0x00, 0x01, 0x67]),
]

// 认得的 AVC profile_idc。认不得就不动，避免把随机字节当 SPS 改坏。
const KNOWN_PROFILES = new Set([
  44, 66, 77, 83, 86, 88, 100, 110, 118, 122, 128, 134, 135, 138, 139, 244,
])

/**
 * 把 H.264 SPS 里的 level_idc 降到 targetLevel。
 *
 * SPS NAL 结构（相对起始码之后的 0x67）：
 *   +0  nal_unit_header (0x67)
 *   +1  profile_idc
 *   +2  constraint_set_flags
 *   +3  level_idc        ← 改这个
 *
 * 每个 HLS 分片都从 IDR 开始，SPS/PPS 必定紧跟在第一个视频 PES 里，
 * 所以只处理第一处命中即可，重复改写没有额外好处。
 *
 * 只降不升：已经是 31 及以下、或找不到 SPS 时原样返回同一个 Buffer 引用，
 * 上层可以据此判断「没有发生复制」。
 *
 * @param {Buffer} input 上游分片
 * @param {number} [targetLevel] 目标 level_idc，默认 31
 * @returns {Buffer} 改写后的新 Buffer，或原样返回
 */
export function rewriteSpsLevel(input, targetLevel = SPS_TARGET_LEVEL) {
  if (!Buffer.isBuffer(input) || input.length < 16) return input

  // 实测一片 6 秒的咪咕分片里有 3 处 SPS（每个 GOP 前重复插入一次，H.264 允许）。
  // 只改第一处时 ffprobe 仍会报到后面未改的那一处，所以必须全部改。
  let out = null

  for (const marker of MARKERS) {
    let from = 0
    while (from < input.length) {
      const idx = input.indexOf(marker, from)
      if (idx < 0) break
      from = idx + 1

      const profileIdx = idx + marker.length
      const levelIdx = profileIdx + 2
      if (levelIdx >= input.length) continue

      const profile = input[profileIdx]
      const level = input[levelIdx]
      if (!KNOWN_PROFILES.has(profile)) continue
      // level_idc 合法范围 1..62。超出范围说明命中的不是真的 SPS。
      if (level < 1 || level > 62) continue
      if (level <= targetLevel) continue

      if (!out) out = Buffer.from(input)
      out[levelIdx] = targetLevel
    }
  }

  return out || input
}

/**
 * 给 hlsProxy 用的分片变换入口。拿不到 SPS（非 TS、加密分片、异常数据）时原样透传，
 * 绝不能因为改写失败让整片播不了。
 */
export async function miguSegmentTransform(buffer) {
  try {
    const out = rewriteSpsLevel(buffer)
    if (out !== buffer) printSpsFix(buffer.length, buffer[0] === 0x47)
    return out
  } catch {
    return buffer
  }
}

let lastLogAt = 0
function printSpsFix(bytes, isTs) {
  // 每个分片打一行会把日志刷爆：直播长跑时一片一条。30 秒最多一条即可说明生效。
  const now = Date.now()
  if (now - lastLogAt < 30000) return
  lastLogAt = now
  console.log(`咪咕分片 SPS 改写：level 5.1 -> 3.1（${bytes} 字节，TS=${isTs ? "是" : "否"}）`)
}

/** 仅供测试重置日志节流。 */
export function resetSpsLogThrottle() {
  lastLogAt = 0
}
