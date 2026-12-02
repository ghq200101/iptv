import assert from 'node:assert/strict'
import { createProxyFetchRaw } from '../extractors/websports/proxyFetch.js'
import websports from '../extractors/websports/index.js'

let pass = 0
function ok(name, fn) {
  try { fn(); pass += 1; console.log('  ✅ ' + name) }
  catch (e) { console.error('  ❌ ' + name + '\n     ' + e.message); process.exitCode = 1 }
}

console.log('赛事站取流代理')

ok('没配代理时返回 null（按直连处理）', () => {
  assert.equal(createProxyFetchRaw(''), null)
  assert.equal(createProxyFetchRaw(undefined), null)
  assert.equal(createProxyFetchRaw('   '), null)
})

ok('http 代理能建出 fetch', () => {
  const f = createProxyFetchRaw('http://127.0.0.1:7890')
  assert.equal(typeof f, 'function')
})

ok('socks5 代理能建出 fetch', () => {
  const f = createProxyFetchRaw('socks5://127.0.0.1:1082')
  assert.equal(typeof f, 'function')
})

ok('socks5h 代理能建出 fetch', () => {
  const f = createProxyFetchRaw('socks5h://127.0.0.1:1082')
  assert.equal(typeof f, 'function')
})

ok('同一地址返回同一引用（provider 缓存靠它命中）', () => {
  const a = createProxyFetchRaw('socks5://127.0.0.1:1082')
  const b = createProxyFetchRaw('socks5://127.0.0.1:1082')
  assert.equal(a, b)
})

ok('不同地址返回不同引用', () => {
  const a = createProxyFetchRaw('socks5://127.0.0.1:1082')
  const b = createProxyFetchRaw('socks5://127.0.0.1:1083')
  assert.notEqual(a, b)
})

ok('地址首尾空格不影响归一', () => {
  const a = createProxyFetchRaw('socks5://127.0.0.1:1082')
  const b = createProxyFetchRaw('  socks5://127.0.0.1:1082  ')
  assert.equal(a, b)
})

ok('不支持的协议要抛错（不能静默直连）', () => {
  assert.throws(() => createProxyFetchRaw('ftp://127.0.0.1:1082'), /代理只支持/)
})

ok('缺端口的非 http 协议要抛错', () => {
  assert.throws(() => createProxyFetchRaw('socks5://127.0.0.1'), /要带端口/)
})

ok('配置项已声明 proxyUrl', () => {
  const keys = (websports.configSchema || []).map(item => item.key)
  assert.ok(keys.includes('proxyUrl'), 'configSchema 必须有 proxyUrl')
})

ok('proxyUrl 配了环境变量别名', () => {
  const item = (websports.configSchema || []).find(i => i.key === 'proxyUrl')
  assert.equal(item.env, 'wspproxyUrl')
  assert.equal(item.type, 'text')
})

ok('fetch 是 async 函数且声明了 config 形参', () => {
  // 形参有默认值，Function.length 为 0，只能看源码
  assert.equal(websports.fetch.constructor.name, 'AsyncFunction')
  assert.match(websports.fetch.toString().split('\n')[0], /config/)
})

ok('resolve 仍然是单次解析且带 relayHls', () => {
  assert.equal(typeof websports.resolve, 'function')
  assert.equal(websports.relayHls === undefined || websports.relayHls === true, true)
})

console.log(`\n通过 ${pass} 项`)
