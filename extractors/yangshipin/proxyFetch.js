import { fetch as undiciFetch } from 'undici'
// 同咪咕那份：只用底层 transport，不并入全局代理策略层（设置里那套境外节点）。
// 央视频的版权内容只对大陆 IP 开放，用户给的是大陆节点，与全局那套境外节点方向相反。
import { createProxyDispatcher } from '../../utils/proxyTransport.js'

/**
 * 给央视频的「取票」和「取清单」请求做一个走指定代理的 fetch（Response 语义）。
 *
 * 和咪咕那份（extractors/migu/proxyFetch.js）的区别：那边返回的是解析好的 JSON，
 * 这里要原样返回 Response —— api.js 的 fetchManifest 要读 response.ok / status / text() / url。
 *
 * 为什么只在央视频模块里用：官方版权内容只对大陆 IP 开放，境外部署取票会落到
 * 「由于版权问题…」或被 CDN 403；而项目的全局「网络代理」是给 YouTube / 海外频道用的
 * 境外节点，两者方向相反，不能共用一个地址。
 *
 * 分片不走这里：channelHlsMode 是 'relay'，清单由本机下发、分片由播放器直连官方 CDN，
 * 过隧道的只有取票和取清单这些几十 KB 的请求。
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

export function createProxyFetchRaw(proxyUrl) {
  const url = String(proxyUrl || '').trim()
  if (!url) return undefined
  return function proxyFetch(requestUrl, opts = {}) {
    return undiciFetch(requestUrl, { ...opts, dispatcher: dispatcherFor(url) })
  }
}
