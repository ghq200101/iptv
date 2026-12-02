import { execFileSync } from 'node:child_process'
import { Agent, fetch as undiciFetch, setGlobalDispatcher } from 'undici'
import { createProxyDispatcher, MAX_HEADER_SIZE } from './proxyTransport.js'

// 全局直连 dispatcher。默认 16KB 的响应头上限会让 YouTube 的 watch 页直接失败，
// 这里一次性放宽到 64KB，所有未指定 dispatcher 的 undici 请求都受益。
const directAgent = new Agent({ maxHeaderSize: MAX_HEADER_SIZE })
setGlobalDispatcher(directAgent)

let detected = false
let proxyUrl = ''
let dispatcher

function macosHttpsProxy() {
  if (process.platform !== 'darwin') return ''
  try {
    const output = execFileSync('/usr/sbin/scutil', ['--proxy'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (!/^\s*HTTPSEnable\s*:\s*1\s*$/m.test(output)) return ''
    const host = output.match(/^\s*HTTPSProxy\s*:\s*(\S+)\s*$/m)?.[1]
    const port = output.match(/^\s*HTTPSPort\s*:\s*(\d+)\s*$/m)?.[1]
    return host && port ? `http://${host}:${port}` : ''
  } catch {
    return ''
  }
}

/**
 * Node 的 fetch 默认既不读取 HTTPS_PROXY，也不跟随 macOS 系统代理。浏览器能播、
 * 服务端却被境外 CDN 拒绝时就会出现这种差异。只给需要它的上游请求补这层代理；Linux
 * / Docker 没配代理时返回 undefined，保持原有直连行为。
 */
export function systemProxyDispatcher() {
  const url = systemProxyUrl()
  // 构造成功才缓存。无效配置每次都明确失败，不能随后静默变成直连。
  if (url && !dispatcher) dispatcher = createProxyDispatcher(url)
  return dispatcher
}

export function systemProxyUrl() {
  if (!detected) {
    proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy || macosHttpsProxy()
    detected = true
  }
  // 读取配置不创建连接，让后台即使遇到无效环境代理也能打开并改用手动配置。
  return proxyUrl
}

function isLoopback(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

/** 与 ProxyAgent 来自同一 undici 版本，避免不同 Node 版本内置 fetch 的协议不兼容。 */
export function proxyAwareFetch(url, options = {}) {
  // 显式给 dispatcher：不传的话走的是全局默认 Agent，而它的 maxHeaderSize 在
  // 不同 Node 版本里不一定被我们改到，直接指定最稳。
  const dispatcher = (isLoopback(url) ? undefined : systemProxyDispatcher()) || directAgent
  return undiciFetch(url, { ...options, dispatcher })
}

// 仅供显式选择「IPv4/IPv6 直连」的模块使用；默认请求仍遵循原代理配置。
// 保留官方主机名及 TLS 证书校验，让 Node 按正常 DNS 选择对应地址族。
const familyAgents = new Map()
export function directFamilyFetch(url, options = {}, family = 6) {
  if (family !== 4 && family !== 6) throw new Error('直连地址族只能是 IPv4 或 IPv6')
  if (!familyAgents.has(family)) familyAgents.set(family, new Agent({ maxHeaderSize: MAX_HEADER_SIZE, connect: { family, autoSelectFamily: false } }))
  return undiciFetch(url, { ...options, dispatcher: familyAgents.get(family) })
}
