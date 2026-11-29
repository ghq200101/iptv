#!/usr/bin/env node
/**
 * 央视频取流的代理注入（extractors/yangshipin/proxyFetch.js）。
 *
 * 背景：央视频的版权内容只对大陆 IP 开放。部署在境外时，取票接口会回
 * 「由于版权问题，该节目不可在当前地区播放」，或主备 CDN 全部 403。
 * 给模块单独配一条境内代理后，只有取票与取清单走代理；分片仍由播放器
 * 直连官方 CDN（channelHlsMode 是 'relay'）。
 *
 * 这里钉住四条契约：
 *   1. 没配代理 → undefined（调用方退回原生 fetch，老部署行为不变）
 *   2. 空串 / 纯空白 → 同样是 undefined（后台误填空格不该去连空白地址）
 *   3. 配了代理 → 返回一个 fetch，且返回的是 Response 语义（不是 JSON）
 *   4. 代理不可达 → 抛错（fetch 语义），由 api.js 的 catch 收敛成「CDN 均不可用」
 *
 * 运行： node scripts/test-yangshipin-proxy.mjs   （或 npm test）
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.mdataDir = mkdtempSync(join(tmpdir(), 'iptv-ysp-proxy-test-'))

const { createProxyFetchRaw } = await import('../extractors/yangshipin/proxyFetch.js')

let passed = 0
async function test(name, fn) {
  await fn()
  passed++
  console.log(`  ✓ ${name}`)
}

await test('没配代理时返回 undefined（退回原生 fetch）', () => {
  assert.equal(createProxyFetchRaw(''), undefined)
  assert.equal(createProxyFetchRaw(undefined), undefined)
  assert.equal(createProxyFetchRaw(null), undefined)
})

await test('空白代理地址返回 undefined（不会被当成有效地址）', () => {
  assert.equal(createProxyFetchRaw('   '), undefined)
  assert.equal(createProxyFetchRaw('\t\n'), undefined)
})

await test('配了代理时返回一个可调用的 fetch', () => {
  const f = createProxyFetchRaw('http://1.2.3.4:8888')
  assert.equal(typeof f, 'function')
})

await test('带认证的地址也能构造（user:pass@）', () => {
  const f = createProxyFetchRaw('http://migu:secret@1.2.3.4:8888')
  assert.equal(typeof f, 'function')
})

await test('代理不可达时抛错而不是静默返回', async () => {
  const f = createProxyFetchRaw('http://127.0.0.1:1')
  await assert.rejects(
    () => f('https://bkliveinfo.ysp.cctv.cn/', { signal: AbortSignal.timeout(3000) }),
    (err) => {
      assert.ok(err instanceof Error)
      return true
    }
  )
})

console.log(`\n全部通过：${passed} ✓`)
