/**
 * 咪咕 SPS 改写的回归测试。
 *
 * 背景：咪咕 720P 的 SPS 写 level_idc=51，浏览器 MSE 拿到 avcC level=51 会判
 * 超能力、抛 MEDIA_ERR_DECODE。实测同一批分片只把这一字节改成 31 就能完整播完。
 * 这里锁住「只降不升、找不到就不动、长度不变」三条，避免改写误伤别的流。
 *
 * 跑法：node scripts/test-migu-sps.mjs
 */

import assert from "node:assert/strict"
import {
  rewriteSpsLevel,
  miguSegmentTransform,
  resetSpsLogThrottle,
  SPS_TARGET_LEVEL,
} from "../extractors/migu/segmentFix.js"

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

/** 造一段伪 TS：前面是同步字节填充，中间塞 SPS NAL。 */
function makeTs(spsBytes, prefixLen = 40, suffixLen = 40) {
  const prefix = Buffer.alloc(prefixLen, 0x47)
  const suffix = Buffer.alloc(suffixLen, 0x11)
  return Buffer.concat([prefix, Buffer.from(spsBytes), suffix])
}

// 咪咕真实 SPS 前 8 字节：67 64 00 33 ...（profile=100 High，level=51）
const REAL_SPS_51 = [0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x33, 0xac, 0xd9, 0x40, 0x50]
const REAL_SPS_31 = [0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x1f, 0xac, 0xd9, 0x40, 0x50]

console.log("咪咕 SPS 改写测试")

check("目标 level 是 31", () => {
  assert.equal(SPS_TARGET_LEVEL, 31)
})

check("4 字节起始码：level 51 → 31", () => {
  const src = makeTs(REAL_SPS_51)
  const out = rewriteSpsLevel(src)
  assert.notEqual(out, src, "应当返回新 Buffer")
  const at = out.indexOf(Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67]))
  assert.equal(out[at + 7], 0x1f, "level_idc 应变成 0x1f")
  assert.equal(out[at + 5], 0x64, "profile_idc 不能被改")
  assert.equal(out[at + 6], 0x00, "constraint flags 不能被改")
})

check("改写后长度不变", () => {
  const src = makeTs(REAL_SPS_51)
  const out = rewriteSpsLevel(src)
  assert.equal(out.length, src.length)
})

check("只改一个字节，其余完全一致", () => {
  const src = makeTs(REAL_SPS_51)
  const out = rewriteSpsLevel(src)
  let diff = 0
  for (let i = 0; i < src.length; i++) if (src[i] !== out[i]) diff++
  assert.equal(diff, 1)
})

check("3 字节起始码同样识别", () => {
  const sps = [0x00, 0x00, 0x01, 0x67, 0x4d, 0x00, 0x33, 0xaa, 0xbb] // profile=77 Main
  const src = makeTs(sps)
  const out = rewriteSpsLevel(src)
  const at = out.indexOf(Buffer.from([0x00, 0x00, 0x01, 0x67]))
  assert.equal(out[at + 6], 0x1f)
})

check("已经是 31：返回同一引用，不复制", () => {
  const src = makeTs(REAL_SPS_31)
  const out = rewriteSpsLevel(src)
  assert.equal(out, src)
})

check("level 更低（30）：不升上去", () => {
  const sps = [0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x1e]
  const src = makeTs(sps)
  const out = rewriteSpsLevel(src)
  assert.equal(out, src, "只降不升")
})

check("没有 SPS：原样返回", () => {
  const src = Buffer.alloc(200, 0x47)
  assert.equal(rewriteSpsLevel(src), src)
})

check("未知 profile 不当 SPS 处理", () => {
  const sps = [0x00, 0x00, 0x00, 0x01, 0x67, 0x07, 0x00, 0x33]
  const src = makeTs(sps)
  assert.equal(rewriteSpsLevel(src), src)
})

check("level 超出合法范围不认", () => {
  const sps = [0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0xff]
  const src = makeTs(sps)
  assert.equal(rewriteSpsLevel(src), src)
})

check("非 Buffer 原样返回", () => {
  assert.equal(rewriteSpsLevel("not a buffer"), "not a buffer")
  assert.equal(rewriteSpsLevel(null), null)
  assert.equal(rewriteSpsLevel(undefined), undefined)
})

check("太短的 Buffer 原样返回", () => {
  const tiny = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67])
  assert.equal(rewriteSpsLevel(tiny), tiny)
})

check("SPS 在 buffer 开头（前面没有填充）也能改", () => {
  const src = Buffer.concat([Buffer.from(REAL_SPS_51), Buffer.alloc(64, 0x11)])
  const out = rewriteSpsLevel(src)
  assert.equal(out[7], 0x1f)
})

check("多处 SPS：必须全部改（真实分片一片里有 3 处）", () => {
  const src = Buffer.concat([
    makeTs(REAL_SPS_51, 8, 8),
    makeTs(REAL_SPS_51, 8, 8),
    makeTs(REAL_SPS_51, 8, 8),
  ])
  const out = rewriteSpsLevel(src)
  const m = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67])
  let at = out.indexOf(m)
  let n = 0
  while (at >= 0) {
    assert.equal(out[at + 7], 0x1f, `第 ${n + 1} 处 SPS 也应改成 0x1f`)
    n++
    at = out.indexOf(m, at + 1)
  }
  assert.equal(n, 3)
})

check("miguSegmentTransform 是 async 且返回改写结果", async () => {
  const src = makeTs(REAL_SPS_51)
  const p = miguSegmentTransform(src)
  assert.equal(typeof p.then, "function")
  const out = await p
  const at = out.indexOf(Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67]))
  assert.equal(out[at + 7], 0x1f)
})

check("miguSegmentTransform 遇到异常数据不抛，原样返回", async () => {
  const bogus = { not: "buffer" }
  const out = await miguSegmentTransform(bogus)
  assert.equal(out, bogus)
})

check("日志节流函数可调用", () => {
  resetSpsLogThrottle()
})

console.log(`\n通过 ${passed} 项`)
