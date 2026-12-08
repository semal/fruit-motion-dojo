export type PwaSwState = 'unsupported' | 'registering' | 'ready' | 'offline' | 'error';

export interface PwaStatusSnapshot {
  swState: PwaSwState;
  online: boolean;
  message: string;
}

export interface RegisterPwaCallbacks {
  onStatusChange?: (snapshot: PwaStatusSnapshot) => void;
}

function isLocalDevelopmentHost(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/**
 * 注册 PWA Service Worker 并监听网络离线/恢复事件，确保离线时仍可完整打开应用与试玩。
 */
export function registerPwaServiceWorker(callbacks?: RegisterPwaCallbacks): {
  getSnapshot: () => PwaStatusSnapshot;
  dispose: () => void;
} {
  let swState: PwaSwState =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? 'registering' : 'unsupported';
  let online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const buildSnapshot = (): PwaStatusSnapshot => {
    if (!online) {
      return {
        swState: swState === 'ready' ? 'offline' : swState,
        online: false,
        message:
          swState === 'ready'
            ? '离线运行中 · 本地应用壳与已缓存模型均可用'
            : '当前处于离线状态 · 鼠标模式可继续畅玩',
      };
    }
    if (swState === 'ready') {
      return {
        swState: 'ready',
        online: true,
        message: 'PWA 离线就绪 · 断网仍可打开并试玩',
      };
    }
    if (swState === 'unsupported') {
      return {
        swState: 'unsupported',
        online: true,
        message: '当前浏览器不支持 Service Worker 离线壳缓存',
      };
    }
    if (swState === 'error') {
      return {
        swState: 'error',
        online: true,
        message: '离线服务注册未完成（不影响在线游玩与模型缓存）',
      };
    }
    return {
      swState: 'registering',
      online: true,
      message: '正在准备 PWA 离线缓存...',
    };
  };

  const notify = () => {
    callbacks?.onStatusChange?.(buildSnapshot());
  };

  const onOnline = () => {
    online = true;
    notify();
  };

  const onOffline = () => {
    online = false;
    notify();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }

  const secureContext =
    typeof window !== 'undefined' && (window.isSecureContext || isLocalDevelopmentHost());

  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    secureContext &&
    !(import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
  ) {
    const swUrl = new URL('./sw.js', window.location.href).href;
    navigator.serviceWorker
      .register(swUrl, { scope: './' })
      .then((reg) => {
        const markReady = () => {
          swState = 'ready';
          notify();
        };

        if (reg.active) {
          markReady();
        } else {
          const worker = reg.installing || reg.waiting;
          if (worker) {
            worker.addEventListener('statechange', () => {
              if (worker.state === 'activated') {
                markReady();
              }
            });
          }
          void navigator.serviceWorker.ready.then(() => markReady());
        }
      })
      .catch(() => {
        swState = 'error';
        notify();
      });
  } else if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
  ) {
    // 开发模式下不接管 Vite HMR，仅汇报在线状态；生产预览 (npm run preview) 完整启用 SW
    swState = 'ready';
  }

  notify();

  return {
    getSnapshot: buildSnapshot,
    dispose: () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
    },
  };
}
