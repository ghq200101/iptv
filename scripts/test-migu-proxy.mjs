#!/usr/bin/env node
/**
 * 咪咕取流的代理注入（extractors/migu/resolve.js 的 pickFetchUrl + proxyFetch.js）。
 *
 * 背景：咪咕的版权内容只对大陆 IP 开放。部署在境外（美国等）时，取址接口会被拒，
 * 表现为「网络超时或不可达」或「由于版权问题，该节目不可在当前地区播放」。
 * 给模块单独配一条境内 HTTP 代理后，只有取址请求走代理；播放仍由
 * enableClientDispatch 返回调度地址、由播放器直连咪咕 CDN。
 *
 * 这里钉住四件事，防止以后合并上游 / 重构时悄悄坏掉：
 *   1. 没配代理、也没有测试注入 → 返回 undefined（退回直连，老部署行为不变）
 *   2. ctx.fetchUrl 永远优先（scripts/test-migu-account.mjs 等回归测试依赖它）
 *   3. 配了 proxyUrl → 返回一个可直接当 fetchUrl 用的函数
 *   4. 代理连不上 / 地址带认证 → 返回 undefined 而不是抛异常（调用方靠 undefined 收口）
 *
 * 运行： node scripts/test-migu-proxy.mjs   （或 npm test）
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// resolve.js → androidURL.js → config.js 会读数据目录，指到临时目录避免碰真实数据
process.env.mdataDir = mkdtempSync(join(tmpdir(), 'iptv-migu-proxy-test-'))

const { pickFetchUrl, needsProxyForCors } = await import('../extractors/migu/resolve.js')
const { createProxyFetch } = await import('../extractors/migu/proxyFetch.js')

let passed = 0
async function test(name, fn) {
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}

await test('没配代理、也没有注入时返回 undefined（退回直连）', () => {
  assert.equal(pickFetchUrl({}, {}), undefined)
  assert.equal(pickFetchUrl(undefined, undefined), undefined)
  assert.equal(pickFetchUrl({ enableHDR: true }, {}), undefined)
})

await test('ctx.fetchUrl 优先，压过 proxyUrl（回归测试的注入点不变）', () => {
  const stub = async () => ({ code: 0 })
  assert.equal(pickFetchUrl({}, { fetchUrl: stub }), stub)
  assert.equal(pickFetchUrl({ proxyUrl: 'http://1.2.3.4:8888' }, { fetchUrl: stub }), stub)
})

await test('配了 proxyUrl 时返回一个可调用的 fetch', () => {
  const f = pickFetchUrl({ proxyUrl: 'http://1.2.3.4:8888' }, {})
  assert.equal(typeof f, 'function')
})

await test('proxyUrl 为空串或纯空白时仍然退回直连', () => {
  assert.equal(pickFetchUrl({ proxyUrl: '' }, {}), undefined)
  assert.equal(pickFetchUrl({ proxyUrl: '   ' }, {}), undefined)
})

await test('createProxyFetch 连不上代理时返回 undefined，不抛异常', async () => {
  const f = createProxyFetch('http://127.0.0.1:1')
  const got = await f('https://www.miguvideo.com/', {}, 2000)
  assert.equal(got, undefined)
})

await test('createProxyFetch 接受带认证的地址（user:pass@），不会在解析阶段崩', async () => {
  const f = createProxyFetch('http://migu:secret@127.0.0.1:1')
  const got = await f('https://www.miguvideo.com/', {}, 2000)
  assert.equal(got, undefined)
})

await test('createProxyFetch 对空地址也会失败得干净（不崩）', async () => {
  const f = createProxyFetch('')
  const got = await f('https://www.miguvideo.com/', {}, 1500)
  assert.equal(got, undefined)
})

await test('浏览器 UA 走全代理（咪咕不发 CORS 头，不代理就黑屏）', () => {
  assert.equal(needsProxyForCors({ client: { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' } }), true)
  assert.equal(needsProxyForCors({ client: { ua: 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' } }), true)
})

await test('原生播放器 UA 直连（不再绕本机，省带宽也更快）', () => {
  assert.equal(needsProxyForCors({ client: { ua: 'Televizo/1.1.2.5 (Linux;Android 11) ExoPlayerLib/2.18.1' } }), false)
  assert.equal(needsProxyForCors({ client: { ua: 'VLC/3.0.20 LibVLC/3.0.20' } }), false)
  assert.equal(needsProxyForCors({ client: { ua: 'Lavf/59.27.100' } }), false)
  assert.equal(needsProxyForCors({ client: { ua: 'okhttp/4.12.0' } }), false)
})

await test('播放器 UA 里混了 Mozilla 也仍按播放器处理（先认播放器，顺序不能反）', () => {
  assert.equal(needsProxyForCors({ client: { ua: 'Mozilla/5.0 (Linux; Android 9) ExoPlayerLib/2.19.0' } }), false)
})

await test('拿不到 UA 时保守走代理（宁可慢，不可黑屏）', () => {
  assert.equal(needsProxyForCors({}), true)
  assert.equal(needsProxyForCors({ client: {} }), true)
  assert.equal(needsProxyForCors(undefined), true)
})

await test('app.js 的占位串「无UA」也走代理（不是空串，别靠空串兜底）', () => {
  assert.equal(needsProxyForCors({ client: { ua: '无UA' } }), true)
})

await test('没见过的客户端 UA 一律走代理（认不出就不冒险直连）', () => {
  assert.equal(needsProxyForCors({ client: { ua: 'SomeCustomPlayer/1.0' } }), true)
})

await test('后台网页播放入口一律按浏览器处理（不看 UA）', () => {
  assert.equal(needsProxyForCors({ web: true, client: { ua: 'Lavf/59.27.100' } }), true)
})

console.log(`\n全部通过：${passed} ✓`)
