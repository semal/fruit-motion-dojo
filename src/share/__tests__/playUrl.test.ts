import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAY_URL, resolvePlayUrl } from '../playUrl';

describe('resolvePlayUrl', () => {
  it('localhost 回退到公网 Pages 地址，方便真机扫码', () => {
    expect(
      resolvePlayUrl({ protocol: 'http:', hostname: 'localhost', pathname: '/' }),
    ).toBe(PRODUCTION_PLAY_URL);
    expect(
      resolvePlayUrl({ protocol: 'http:', hostname: '127.0.0.1', pathname: '/foo/' }),
    ).toBe(PRODUCTION_PLAY_URL);
  });

  it('生产环境去掉 index.html 并规范为目录 URL', () => {
    expect(
      resolvePlayUrl({
        protocol: 'https:',
        hostname: 'semal.github.io',
        pathname: '/fruit-motion-dojo/index.html',
      }),
    ).toBe('https://semal.github.io/fruit-motion-dojo/');
  });

  it('无 location 时使用公网默认地址', () => {
    expect(resolvePlayUrl(null)).toBe(PRODUCTION_PLAY_URL);
  });
});
