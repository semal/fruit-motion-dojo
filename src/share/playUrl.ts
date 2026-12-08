/** 公网 GitHub Pages 试玩地址（本地开发时二维码也指向它，方便真机扫码） */
export const PRODUCTION_PLAY_URL = 'https://semal.github.io/fruit-motion-dojo/';

/**
 * 解析适合写入海报 / 二维码的在线试玩链接。
 * - localhost / 127.0.0.1 → 公网 Pages 地址
 * - 其它环境 → 当前页面所在目录 URL（去掉 index.html）
 */
export function resolvePlayUrl(
  locationLike: Pick<Location, 'protocol' | 'hostname' | 'pathname'> | null = typeof window !==
  'undefined'
    ? window.location
    : null,
): string {
  if (!locationLike) return PRODUCTION_PLAY_URL;
  const host = locationLike.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return PRODUCTION_PLAY_URL;
  }
  let path = locationLike.pathname.replace(/\/index\.html$/i, '/');
  if (!path.endsWith('/')) {
    const lastSlash = path.lastIndexOf('/');
    path = lastSlash >= 0 ? path.slice(0, lastSlash + 1) : '/';
  }
  return `${locationLike.protocol}//${host}${path}`;
}
