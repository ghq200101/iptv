import { fetch as undiciFetch } from 'undici'
// 直接依赖底层的 transport（utils/proxyTransport.js），不经过全局代理策略层：
// 那个文件是「全局出站代理」的策略层（设置页、开关、掩码、失败话术），
// 咪咕这里用的是用户单独填的、与全局方向相反的代理地址，本来就不该并入全局策略；
// 而且 test-extractors 会扫描模块目录：一旦出现全局代理策略层的文件名，
// 就必须整体改造成「走代理的模块」（进 proxyModules 白名单、默认关闭、声明 proxyProbe）。
import { createProxyDispatcher } from '../../utils/proxyTransport.js'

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
