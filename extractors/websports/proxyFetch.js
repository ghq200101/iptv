import { fetch as undiciFetch } from 'undici'
// 直接依赖底层的 transport（utils/proxyTransport.js），不经过全局代理策略层：
// 那个文件是「全局出站代理」的策略层（设置页、开关、掩码、失败话术），
// 赛事站这里用的是用户单独填的、只服务这一条链路的节点，本来就不该并入全局策略；
// 而且 test-extractors 会扫描模块目录：一旦出现全局代理策略层的文件名，
// 就必须整体改造成「走代理的模块」（进 proxyModules 白名单、默认关闭、声明 proxyProbe）。
import { createProxyDispatcher } from '../../utils/proxyTransport.js'

/**
 * 给赛事站取址请求做一个「走指定代理」的 fetch。
 *
 * 为什么单独做一份，而不复用全局「设置 → 网络代理」：
 * 赛事站入口只放行大陆 / 香港出口，用户填的通常是**境内**节点；
 * 而全局那个开关面向 YouTube / Xumo 这批需要**境外**出口的源，方向正好相反。
 * 两边共用一个地址必然有一边坏，所以这条链路单独配。
 *
 * 与咪咕那份的区别：赛事站要读 response.status / .text() / .headers，
 * 所以返回**原始 Response**，不像咪咕那样直接 res.json()。
 * 代理协议支持 http:// 和 socks5:// —— 实测 http 正向代理会被目标侧的旁路识别拦掉
 * （返回备案拦截页），socks5 是纯隧道、不改写报文，才能通。
 */

const dispatchers = new Map()
const fetches = new Map()

function dispatcherFor(proxyUrl) {
  let d = dispatchers.get(proxyUrl)
  if (!d) {
    d = createProxyDispatcher(proxyUrl)
    dispatchers.set(proxyUrl, d)
  }
  return d
}

/**
 * 返回 null 表示没配代理（调用方按直连处理）。
 * 同一地址必须返回**同一个函数引用**：index.js 的 providerFor 拿 ctx.fetchImpl 当
 * WeakMap 的键，每次新建函数会让 provider 缓存永远打不中，每帧都重建一次。
 */
export function createProxyFetchRaw(proxyUrl) {
  const url = String(proxyUrl || '').trim()
  if (!url) return null
  const cached = fetches.get(url)
  if (cached) return cached
  const dispatcher = dispatcherFor(url)
  if (!dispatcher) return null
  const proxyFetch = (input, init = {}) => undiciFetch(input, { ...init, dispatcher })
  fetches.set(url, proxyFetch)
  return proxyFetch
}
