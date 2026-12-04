'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const { isIP, SocketAddress } = require('node:net');

const contexts = new WeakMap();
const proxyHeaders = new WeakSet();
const loopback = new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const authHeader = 'x-sever-proxy-key';
const peerHeader = 'x-sever-peer';
const digest = value => createHash('sha256').update(value).digest();

function httpsOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('Configure both HTTPS origins for proxy mode'); }
  if (url.protocol!=='https:' || url.origin!==value || isIP(url.hostname) ||
      !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(url.hostname))
    throw Error('Proxy origins must be canonical HTTPS DNS origins without paths');
  return url;
}

function proxyPolicy(env) {
  if (!env.SEVER_PROXY_MODE || env.SEVER_PROXY_MODE==='local') return null;
  if (env.SEVER_PROXY_MODE!=='caddy') throw Error('Unknown SEVER_PROXY_MODE');
  const catalog = httpsOrigin(env.SEVER_CATALOG_ORIGIN);
  const admin = httpsOrigin(env.SEVER_ADMIN_ORIGIN);
  if (catalog.hostname===admin.hostname) throw Error('Catalog and admin must use different DNS names');
  if (!/^[a-f0-9]{64}$/.test(env.SEVER_PROXY_KEY ?? '')) throw Error('Proxy key must be 32 random bytes in lowercase hex');
  return {
    key:digest(env.SEVER_PROXY_KEY),
    hosts:new Map([[catalog.host,{surface:'catalog',origin:catalog.origin}], [admin.host,{surface:'admin',origin:admin.origin}]]),
  };
}

function canonicalPeer(address) {
  const family = isIP(address);
  if (family===4) return address;
  if (family!==6 || address.includes('%')) return null;
  const ip = new SocketAddress({address,family:'ipv6'}).address;
  return ip.replace(/^::ffff:/,'');
}

function authorizeRequest(req, proxy = null) {
  const headers = req.headers;
  const distinct = req.headersDistinct;
  if (!loopback.has(req.socket.remoteAddress) ||
      [ 'host','origin',authHeader,peerHeader ].some(name=>distinct?.[name]?.length>1)) return null;
  if (proxy) {
    const site = proxy.hosts.get(headers.host?.toLowerCase());
    const key = headers[authHeader] ?? '';
    if (!site || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(digest(key),proxy.key)) return null;
    const peer = canonicalPeer(headers[peerHeader] ?? '');
    if (!peer || (headers.origin!==undefined && headers.origin!==site.origin)) return null;
    const context = {...site,secure:true,peer};
    contexts.set(req,context);
    proxyHeaders.add(headers);
    return context;
  }
  if (!localHost.test(headers.host ?? '') ||
      Object.keys(headers).some(name=>name==='forwarded'||name.startsWith('x-forwarded-')||name.startsWith('x-sever-'))) return null;
  return {surface:'local',secure:Boolean(req.socket.encrypted),origin:(req.socket.encrypted?'https://':'http://')+headers.host};
}

function requestContext(req) {
  return contexts.get(req) || authorizeRequest(req);
}

function sessionTransport(req) {
  return contexts.get(req) || {secure:Boolean(req.socket.encrypted),peer:req.socket.remoteAddress || 'local'};
}

const isProxySession = headers => proxyHeaders.has(headers);

module.exports = { proxyPolicy, authorizeRequest, requestContext, sessionTransport, isProxySession };
