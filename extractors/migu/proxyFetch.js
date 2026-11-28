import { fetch as undiciFetch } from 'undici'
import { createProxyDispatcher } from '../../utils/outboundProxy.js'

/**
 * 给咪咕的取址请求做一个「走指定代理」的 fetchUrl。
 *
 * 为什么单独做一份，而不复用全局「设置 → 网络代理」：
 * 那个开关是给 YouTube / 澳门 / 海外频道 / Xumo 这批用的，用户填的通常是**境外**节点；
 * 而咪咕的版权内容只对**大陆** IP 开放，两边方向正好相反，共用一个地址必然有一边坏。
 * 所以咪咕这条链路单独配，互不影响。
 *
 * 签名与 utils/net.js 的 fetchUrl 保持一致：(url, opts, timeout) => Promise<json|undefined>，
 * 便于直接塞进 opts.fetchUrl（androidURL.js 的 doFetch 就取这个）。
 */

const dispatchers = new Map()

function dispatcherFor(proxyUrl) {
  let d = dispatchers.get(proxyUrl)
  if (!d) {
    d = createProxyDispatcher(proxyUrl)
    dispatchers.set(proxyUrl, d)
  }
  return d
}

export function createProxyFetch(proxyUrl) {
  const url = String(proxyUrl || '').trim()
  return async function proxyFetch(requestUrl, opts = {}, timeout = 6000) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const res = await undiciFetch(requestUrl, {
        ...opts,
        signal: controller.signal,
        dispatcher: dispatcherFor(url),
      })
      return await res.json()
    } catch {
      // 与 fetchUrl 的行为一致：超时 / 连不通 / 非 JSON 一律返回 undefined，
      // 由调用方的 miguFetchFail 统一收口成「网络超时或不可达」。
      return undefined
    } finally {
      clearTimeout(timer)
    }
  }
}
