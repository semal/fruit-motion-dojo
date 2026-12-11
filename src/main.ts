import './style.css';
import { SoundEngine } from './audio/soundEngine';
import { ACHIEVEMENTS, APP_VERSION, MODE_META } from './config/gameConfig';
import { GameEngine } from './game/engine';
import { loadSettings, saveSettings } from './game/storage';
import {
  AchievementDef,
  BgMode,
  BladeSkinId,
  CalibrationSnapshot,
  DojoThemeId,
  HandTrackingMode,
  HudSnapshot,
  InferenceThreadMode,
  MappingMode,
  ModelSourceMode,
  PlayerProfile,
  QualityPreset,
  RunSummary,
  SensitivityLevel,
  UserSettings,
  VisionDiagnostics,
} from './game/types';
import { loadDailyRecord } from './game/dailyChallenge';
import { PwaStatusSnapshot, registerPwaServiceWorker } from './pwa/registerSw';
import {
  buildPosterFilename,
  copyPosterToClipboard,
  downloadPosterPng,
  renderScorePoster,
  sharePosterPng,
} from './share/poster';
import { AdaptiveDecision } from './vision/adaptivePerformance';
import { HandTracker, TrackerStatus } from './vision/handTracker';
import { defaultModelCacheStore, formatBytes } from './vision/modelCache';
import { ModelLoadProgress } from './vision/modelLoader';

const videoEl = document.getElementById('camera-video') as HTMLVideoElement;
const canvasEl = document.getElementById('game-canvas') as HTMLCanvasElement;

const scoreEl = document.getElementById('score-value') as HTMLElement;
const bestEl = document.getElementById('best-value') as HTMLElement;
const modeBadgeEl = document.getElementById('mode-badge') as HTMLElement;
const buffBarEl = document.getElementById('buff-bar') as HTMLElement;
const livesEl = document.getElementById('lives-display') as HTMLElement;
const timerEl = document.getElementById('timer-display') as HTMLElement;
const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;

const statusDotEl = document.getElementById('status-dot') as HTMLElement;
const statusTextEl = document.getElementById('status-text') as HTMLElement;

const diagPanelEl = document.getElementById('diagnostics-panel') as HTMLElement;
const diagThreadEl = document.getElementById('diag-thread') as HTMLElement;
const diagRenderFpsEl = document.getElementById('diag-render-fps') as HTMLElement;
const diagFpsEl = document.getElementById('diag-fps') as HTMLElement;
const diagMsEl = document.getElementById('diag-ms') as HTMLElement;
const diagTierEl = document.getElementById('diag-tier') as HTMLElement;
const diagResEl = document.getElementById('diag-res') as HTMLElement;
const diagDelegateEl = document.getElementById('diag-delegate') as HTMLElement;
const diagModelSourceEl = document.getElementById('diag-model-source') as HTMLElement;
const diagLightEl = document.getElementById('diag-light') as HTMLElement;
const diagDistEl = document.getElementById('diag-dist') as HTMLElement;
const diagHandsEl = document.getElementById('diag-hands') as HTMLElement;
const btnSimSlow = document.getElementById('btn-sim-slow') as HTMLButtonElement;

const calOverlayEl = document.getElementById('calibration-overlay') as HTMLElement;
const calStep1El = document.getElementById('cal-step-1') as HTMLElement;
const calStep2El = document.getElementById('cal-step-2') as HTMLElement;
const calStep3El = document.getElementById('cal-step-3') as HTMLElement;
const calHeadlineEl = document.getElementById('cal-headline') as HTMLElement;
const calSubtextEl = document.getElementById('cal-subtext') as HTMLElement;
const calLightPillEl = document.getElementById('cal-light-pill') as HTMLElement;
const calDistPillEl = document.getElementById('cal-dist-pill') as HTMLElement;
const btnSkipCalibration = document.getElementById('btn-skip-calibration') as HTMLButtonElement;

const modelLoaderOverlayEl = document.getElementById('model-loader-overlay') as HTMLElement;
const modelLoaderCardEl = document.getElementById('model-loader-card') as HTMLElement;
const loaderIconEl = document.getElementById('loader-icon') as HTMLElement;
const loaderTitleEl = document.getElementById('loader-title') as HTMLElement;
const loaderSubtitleEl = document.getElementById('loader-subtitle') as HTMLElement;
const loaderPercentEl = document.getElementById('loader-percent') as HTMLElement;
const loaderBarTrackEl = document.getElementById('loader-bar-track') as HTMLElement;
const loaderBarFillEl = document.getElementById('loader-bar-fill') as HTMLElement;
const loaderSourceBadgeEl = document.getElementById('loader-source-badge') as HTMLElement;
const loaderBytesEl = document.getElementById('loader-bytes') as HTMLElement;
const loaderErrorDetailEl = document.getElementById('loader-error-detail') as HTMLElement;
const btnRetryModel = document.getElementById('btn-retry-model') as HTMLButtonElement;
const btnRetrySwitchSource = document.getElementById('btn-retry-switch-source') as HTMLButtonElement;
const btnCancelModelLoad = document.getElementById('btn-cancel-model-load') as HTMLButtonElement;

const toastContainerEl = document.getElementById('toast-container') as HTMLElement;

const bannerEl = document.getElementById('camera-banner') as HTMLElement;
const btnEnableCamera = document.getElementById('btn-enable-camera') as HTMLButtonElement;
const btnDismissBanner = document.getElementById('btn-dismiss-banner') as HTMLButtonElement;

const btnCameraToggle = document.getElementById('btn-camera-toggle') as HTMLButtonElement;
const cameraBtnIcon = document.getElementById('camera-btn-icon') as HTMLElement;
const cameraBtnLabel = document.getElementById('camera-btn-label') as HTMLElement;

const btnBgMode = document.getElementById('btn-bg-mode') as HTMLButtonElement;
const bgModeLabel = document.getElementById('bg-mode-label') as HTMLElement;
const btnProfile = document.getElementById('btn-profile') as HTMLButtonElement;
const btnSettings = document.getElementById('btn-settings') as HTMLButtonElement;
const btnHelp = document.getElementById('btn-help') as HTMLButtonElement;

const shareDockEl = document.getElementById('share-dock') as HTMLElement;
const btnOpenPoster = document.getElementById('btn-open-poster') as HTMLButtonElement;
const posterModal = document.getElementById('poster-modal') as HTMLElement;
const posterPreviewEl = document.getElementById('poster-preview') as HTMLImageElement;
const posterLoadingEl = document.getElementById('poster-loading') as HTMLElement;
const posterStatusEl = document.getElementById('poster-status') as HTMLElement;
const chkPosterCamera = document.getElementById('chk-poster-camera') as HTMLInputElement;
const btnPosterDownload = document.getElementById('btn-poster-download') as HTMLButtonElement;
const btnPosterCopy = document.getElementById('btn-poster-copy') as HTMLButtonElement;
const btnPosterShare = document.getElementById('btn-poster-share') as HTMLButtonElement;

const settingsModal = document.getElementById('settings-modal') as HTMLElement;
const profileModal = document.getElementById('profile-modal') as HTMLElement;
const helpModal = document.getElementById('help-modal') as HTMLElement;

const segSensitivity = document.getElementById('seg-sensitivity') as HTMLElement;
const segMapping = document.getElementById('seg-mapping') as HTMLElement;
const segHandMode = document.getElementById('seg-hand-mode') as HTMLElement;
const segQuality = document.getElementById('seg-quality') as HTMLElement;
const segSkin = document.getElementById('seg-skin') as HTMLElement;
const segDojoTheme = document.getElementById('seg-dojo-theme') as HTMLElement;
const segModelSource = document.getElementById('seg-model-source') as HTMLElement;
const modelCacheStatusEl = document.getElementById('model-cache-status') as HTMLElement;
const pwaOfflineStatusEl = document.getElementById('pwa-offline-status') as HTMLElement;
const btnClearModelCache = document.getElementById('btn-clear-model-cache') as HTMLButtonElement;
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
const volumeLabel = document.getElementById('volume-label') as HTMLElement;
const btnMuteToggle = document.getElementById('btn-mute-toggle') as HTMLButtonElement;
const bgmVolumeSlider = document.getElementById('bgm-volume-slider') as HTMLInputElement;
const bgmVolumeLabel = document.getElementById('bgm-volume-label') as HTMLElement;
const btnBgmMuteToggle = document.getElementById('btn-bgm-mute-toggle') as HTMLButtonElement;
const chkSkeleton = document.getElementById('chk-skeleton') as HTMLInputElement;
const chkDiagnostics = document.getElementById('chk-diagnostics') as HTMLInputElement;
const btnRerunCalibration = document.getElementById('btn-rerun-calibration') as HTMLButtonElement;
const versionTag = document.getElementById('version-tag') as HTMLElement;

const profileStatsEl = document.getElementById('profile-stats') as HTMLElement;
const achCountEl = document.getElementById('ach-count') as HTMLElement;
const achGridEl = document.getElementById('ach-grid') as HTMLElement;

const BG_LABELS: Record<BgMode, string> = {
  blend: '木板混合',
  wood: '纯经典木板',
  camera: '清晰实景',
};

const LIGHT_LABELS: Record<VisionDiagnostics['lightingStatus'], string> = {
  good: '良好',
  dim: '偏暗',
  dark: '过暗 ⚠️',
  overexposed: '过曝 ⚠️',
  unknown: '--',
};

const DIST_LABELS: Record<VisionDiagnostics['distanceStatus'], string> = {
  ok: '适中',
  too_close: '偏近',
  too_far: '偏远',
  none: '未检测到手',
};

const THREAD_LABELS: Record<InferenceThreadMode, string> = {
  worker: 'Worker 离屏',
  main: '主线程回退',
  none: '--',
};

let settings: UserSettings = loadSettings();
const sound = new SoundEngine();
let loaderHideTimer: number | null = null;
let lastPwaOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let latestRunSummary: RunSummary | null = null;
let latestPosterCanvas: HTMLCanvasElement | null = null;
let posterRenderToken = 0;

function showToast(icon: string, title: string, desc: string, durationMs = 4200): void {
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.innerHTML = `
    <span class="toast-icon">${icon}</span>
    <div class="toast-body">
      <strong>${title}</strong>
      <span>${desc}</span>
    </div>
  `;
  toastContainerEl.appendChild(el);
  setTimeout(() => el.remove(), durationMs);
}

function showAchievementToasts(unlocked: AchievementDef[]): void {
  for (const ach of unlocked) {
    showToast(ach.icon, `解锁成就：${ach.title}`, ach.desc);
  }
}

function handlePerformanceChange(decision: AdaptiveDecision): void {
  if (!decision.notice) return;
  if (decision.direction === 'degraded') {
    showToast('⚡', '自适应性能优化', decision.notice, 4600);
  } else if (decision.direction === 'recovered') {
    showToast('🚀', '画质自动恢复', decision.notice, 3600);
  }
}

function hideModelLoaderOverlay(): void {
  if (loaderHideTimer !== null) {
    window.clearTimeout(loaderHideTimer);
    loaderHideTimer = null;
  }
  modelLoaderOverlayEl.classList.add('hidden');
}

function handleModelProgress(progress: ModelLoadProgress): void {
  if (loaderHideTimer !== null) {
    window.clearTimeout(loaderHideTimer);
    loaderHideTimer = null;
  }

  modelLoaderOverlayEl.classList.remove('hidden');
  const isError = progress.phase === 'error';
  modelLoaderCardEl.classList.toggle('is-error', isError);

  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
  loaderPercentEl.textContent = isError ? '失败' : `${pct}%`;
  loaderBarFillEl.style.width = `${isError ? 100 : pct}%`;
  loaderBarTrackEl.setAttribute('aria-valuenow', String(pct));

  loaderSourceBadgeEl.textContent = progress.fromCache
    ? '⚡ 命中本地持久化缓存'
    : `来源：${progress.sourceLabel}`;

  if (progress.totalBytes > 1 && !isError) {
    loaderBytesEl.textContent = `${formatBytes(progress.loadedBytes)} / ${formatBytes(progress.totalBytes)}`;
  } else if (progress.phase === 'ready') {
    loaderBytesEl.textContent = '就绪';
  } else {
    loaderBytesEl.textContent = '--';
  }

  btnRetryModel.classList.toggle('hidden', !isError);
  btnRetrySwitchSource.classList.toggle('hidden', !isError);
  btnCancelModelLoad.textContent = isError ? '🖱️ 继续鼠标畅玩' : '🖱️ 先用鼠标玩';

  if (isError) {
    loaderIconEl.textContent = '⚠️';
    loaderTitleEl.textContent = '手势模型加载失败';
    loaderSubtitleEl.textContent = progress.message;
    if (progress.errorDetail) {
      loaderErrorDetailEl.textContent = progress.errorDetail;
      loaderErrorDetailEl.classList.remove('hidden');
    } else {
      loaderErrorDetailEl.classList.add('hidden');
    }
    return;
  }

  loaderErrorDetailEl.classList.add('hidden');

  if (progress.phase === 'ready') {
    loaderIconEl.textContent = progress.fromCache ? '⚡' : '✅';
    loaderTitleEl.textContent = progress.fromCache ? '命中本地缓存 · 极速启动' : '模型已就绪并写入离线缓存';
    loaderSubtitleEl.textContent = progress.message;
    void refreshCacheUi();
    loaderHideTimer = window.setTimeout(() => {
      modelLoaderOverlayEl.classList.add('hidden');
      loaderHideTimer = null;
    }, 900);
    return;
  }

  loaderIconEl.textContent = progress.fromCache ? '⚡' : '📦';
  loaderTitleEl.textContent =
    progress.phase === 'initializing'
      ? '正在初始化手势推理引擎...'
      : progress.attemptIndex && progress.attemptIndex > 1
        ? `正在自动切换备用源 (${progress.attemptIndex}/${progress.totalAttempts ?? progress.attemptIndex})...`
        : '正在下载 MediaPipe 手势模型...';
  loaderSubtitleEl.textContent = progress.message;
}

function updateCameraUi(status: TrackerStatus, msg: string): void {
  statusDotEl.className = 'status-dot';
  if (status === 'ready') {
    statusDotEl.classList.add('ready');
    btnCameraToggle.classList.add('active');
    cameraBtnIcon.textContent = '🟢';
    cameraBtnLabel.textContent = '关闭体感';
    bannerEl.classList.add('hidden');
  } else if (status === 'loading') {
    statusDotEl.classList.add('loading');
    cameraBtnIcon.textContent = '⏳';
    cameraBtnLabel.textContent = '加载中...';
  } else if (status === 'error') {
    statusDotEl.classList.add('error');
    btnCameraToggle.classList.remove('active');
    cameraBtnIcon.textContent = '📷';
    cameraBtnLabel.textContent = '重试体感';
  } else {
    btnCameraToggle.classList.remove('active');
    cameraBtnIcon.textContent = '📷';
    cameraBtnLabel.textContent = '开启体感';
  }
  statusTextEl.textContent = msg;
}

const tracker = new HandTracker(videoEl, {
  onStatusChange: updateCameraUi,
  onPerformanceChange: handlePerformanceChange,
  onModelProgress: handleModelProgress,
});

// 支持 URL 参数 ?simSlow=1 快速进入弱算力模拟验证
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('simSlow') === '1') {
  tracker.setSimulatedSlowdown(true);
}

async function refreshCacheUi(): Promise<void> {
  const summary = await defaultModelCacheStore.inspect();
  if (!summary.supported) {
    modelCacheStatusEl.textContent = '浏览器不支持 Cache Storage';
    btnClearModelCache.disabled = true;
    return;
  }
  if (summary.cached) {
    modelCacheStatusEl.textContent = `已缓存 (${summary.entryCount} 项 · ${formatBytes(summary.totalBytes)})`;
    btnClearModelCache.disabled = false;
  } else {
    modelCacheStatusEl.textContent = '尚未缓存（首次开镜自动写入）';
    btnClearModelCache.disabled = true;
  }
}

function updatePwaStatusUi(snapshot: PwaStatusSnapshot): void {
  pwaOfflineStatusEl.textContent = snapshot.message;
  if (lastPwaOnline && !snapshot.online) {
    showToast('📡', '已切换至离线模式', 'PWA 本地缓存生效，可继续离线试玩与体感切果', 4500);
  } else if (!lastPwaOnline && snapshot.online) {
    showToast('🌐', '网络已恢复', '已重新连接网络，模型镜像与在线更新可用', 3200);
  }
  lastPwaOnline = snapshot.online;
}

registerPwaServiceWorker({
  onStatusChange: updatePwaStatusUi,
});

function renderProfileModal(profile: PlayerProfile): void {
  const daily = loadDailyRecord();
  const bestOverall = Math.max(
    profile.bestScores.classic,
    profile.bestScores.arcade,
    profile.bestScores.zen,
    profile.bestScores.duel_pk ?? 0,
    profile.bestScores.coop_guard ?? 0,
    profile.bestScores.daily ?? 0,
    daily.bestScore,
  );
  profileStatsEl.innerHTML = `
    <div class="stat-box"><div class="stat-val">${profile.totalGames}</div><div class="stat-lbl">总对局数</div></div>
    <div class="stat-box"><div class="stat-val">${bestOverall}</div><div class="stat-lbl">最高单局</div></div>
    <div class="stat-box"><div class="stat-val">${profile.totalSliced}</div><div class="stat-lbl">累计切果</div></div>
    <div class="stat-box"><div class="stat-val">${profile.bestCombo}x</div><div class="stat-lbl">最大连击</div></div>
    <div class="stat-box"><div class="stat-val">${profile.totalDeflected}</div><div class="stat-lbl">弹飞炸弹</div></div>
    <div class="stat-box"><div class="stat-val">${daily.streakDays}</div><div class="stat-lbl">每日连胜</div></div>
    <div class="stat-box"><div class="stat-val">${daily.bestScore}</div><div class="stat-lbl">今日挑战最佳</div></div>
  `;

  const unlockedSet = new Set(profile.unlockedAchievements);
  achCountEl.textContent = `${unlockedSet.size}/${ACHIEVEMENTS.length}`;
  achGridEl.innerHTML = ACHIEVEMENTS.map((a) => {
    const unlocked = unlockedSet.has(a.id);
    return `
      <div class="ach-card ${unlocked ? 'unlocked' : ''}">
        <span class="ach-icon">${unlocked ? a.icon : '🔒'}</span>
        <div class="ach-info">
          <strong>${a.title}</strong>
          <span>${a.desc}</span>
        </div>
      </div>
    `;
  }).join('');
}

function updateCalibrationUi(cal: CalibrationSnapshot): void {
  calOverlayEl.classList.toggle('hidden', !cal.active);
  if (!cal.active) return;

  calStep1El.className = `cal-step ${cal.slashVerified ? 'done' : cal.stepIndex === 1 ? 'active' : ''}`;
  calStep2El.className = `cal-step ${cal.fistVerified ? 'done' : cal.stepIndex === 2 ? 'active' : ''}`;
  calStep3El.className = `cal-step ${cal.stepIndex === 3 ? 'active' : ''}`;

  calHeadlineEl.textContent = cal.headline;
  calSubtextEl.textContent = cal.subtext;

  calLightPillEl.className = `cal-env-pill ${cal.lightCheck}`;
  calLightPillEl.textContent = `${cal.lightCheck === 'green' ? '🟢' : '🟡'} ${cal.lightHint}`;

  calDistPillEl.className = `cal-env-pill ${cal.distanceCheck}`;
  calDistPillEl.textContent = `${cal.distanceCheck === 'green' ? '🟢' : '🟡'} ${cal.distanceHint}`;
}

let lastRenderedLives = -1;
let lastRenderedState = '';

function updateHud(snap: HudSnapshot): void {
  scoreEl.textContent = String(snap.score);
  bestEl.textContent = String(snap.bestScore);

  const inActiveRun = snap.state === 'playing' || snap.state === 'paused';
  btnPause.classList.toggle('hidden', !inActiveRun);
  btnPause.textContent = snap.state === 'paused' ? '▶️' : '⏸️';

  if (inActiveRun) {
    const meta = MODE_META[snap.mode];
    modeBadgeEl.classList.remove('hidden');
    modeBadgeEl.textContent = meta.name;

    if (snap.dual && snap.mode === 'duel_pk') {
      scoreEl.textContent = `${snap.dual.p1Score} : ${snap.dual.p2Score}`;
    }

    if (meta.hasLives) {
      livesEl.classList.remove('hidden');
      timerEl.classList.add('hidden');
      if (lastRenderedLives !== snap.lives || lastRenderedState !== snap.state) {
        lastRenderedLives = snap.lives;
        livesEl.innerHTML = '';
        for (let i = 0; i < snap.maxLives; i++) {
          const span = document.createElement('span');
          const alive = i < snap.lives;
          span.className = `life-mark ${alive ? 'alive' : 'lost'}`;
          span.textContent = alive ? '🍉' : '✕';
          livesEl.appendChild(span);
        }
      }
    } else {
      livesEl.classList.add('hidden');
      timerEl.classList.remove('hidden');
      timerEl.textContent = `${snap.timeLeft.toFixed(1)}s`;
      timerEl.classList.toggle('urgent', snap.timeLeft <= 10);
    }
  } else {
    modeBadgeEl.classList.add('hidden');
    livesEl.classList.add('hidden');
    timerEl.classList.add('hidden');
  }

  lastRenderedState = snap.state;
  shareDockEl.classList.toggle('hidden', snap.state !== 'gameover');
  if (snap.state !== 'gameover') {
    latestRunSummary = null;
    latestPosterCanvas = null;
  }

  const pills: string[] = [];
  if (snap.pomegranateHits > 0) {
    pills.push(`<div class="buff-pill pomegranate">💥 石榴连斩 ${snap.pomegranateHits}x</div>`);
  }
  if (snap.frostRemaining > 0) {
    pills.push(`<div class="buff-pill frost">❄️ 慢动作 ${snap.frostRemaining.toFixed(1)}s</div>`);
  }
  if (snap.frenzyRemaining > 0) {
    pills.push(`<div class="buff-pill frenzy">⭐ 狂热双倍 ${snap.frenzyRemaining.toFixed(1)}s</div>`);
  }
  buffBarEl.innerHTML = pills.join('');

  // 状态胶囊实时健康提示（光线过暗 / 距离过远 / 线程模式）
  const d = snap.diagnostics;
  if (tracker.getStatus() === 'ready') {
    statusDotEl.className = 'status-dot';
    const modeTag = d.inferenceMode === 'worker' ? 'Worker' : '主线程';
    const delegateTag = d.delegate !== 'none' ? ` ${d.delegate}` : '';
    const tierSuffix = d.adaptiveTierLevel > 0 ? ` · ${d.adaptiveTierLabel}` : '';
    if (d.lightingStatus === 'dark') {
      statusDotEl.classList.add('warn');
      statusTextEl.textContent = `光线偏暗 (${d.fps} FPS) · 建议开灯提升识别率`;
    } else if (d.distanceStatus === 'too_far') {
      statusDotEl.classList.add('warn');
      statusTextEl.textContent = `手部偏远 (${d.fps} FPS) · 建议靠近摄像头`;
    } else {
      statusDotEl.classList.add('ready');
      statusTextEl.textContent = `体感就绪 (${modeTag}${delegateTag} · ${d.fps} FPS · ${d.inferenceMs}ms${tierSuffix})`;
    }
  }

  // 3 秒手势校准 UI 同步
  updateCalibrationUi(snap.calibration);

  // 实时诊断面板同步
  if (settings.showDiagnostics) {
    diagThreadEl.textContent = THREAD_LABELS[d.inferenceMode];
    diagRenderFpsEl.textContent = d.renderFps > 0 ? `${d.renderFps} FPS` : '--';
    diagFpsEl.textContent = d.fps > 0 ? `${d.fps} FPS` : '--';
    diagMsEl.textContent = d.inferenceMs > 0 ? `${d.inferenceMs} ms` : '--';
    diagTierEl.textContent = d.adaptiveTierLabel;
    diagResEl.textContent = d.effectiveResolution;
    diagDelegateEl.textContent = d.delegate;
    const initStr =
      d.modelInitMs && d.modelInitMs > 0 ? ` (${(d.modelInitMs / 1000).toFixed(2)}s)` : '';
    diagModelSourceEl.textContent =
      d.modelSource && d.modelSource !== '--' ? `${d.modelSource}${initStr}` : '--';
    diagLightEl.textContent =
      d.lightingStatus === 'unknown' ? '--' : `${LIGHT_LABELS[d.lightingStatus]} (${d.lightingLuma})`;
    diagDistEl.textContent = DIST_LABELS[d.distanceStatus];
    diagHandsEl.textContent =
      d.predictedHands > 0 ? `${d.activeHands} (含补帧)` : String(d.activeHands);
    syncSimSlowButton();
  }
}

function syncSimSlowButton(): void {
  const on = tracker.isSimulatedSlowdown();
  btnSimSlow.classList.toggle('active', on);
  btnSimSlow.textContent = on ? '🧪 模拟弱算力：开（点此恢复）' : '🧪 模拟弱算力：关';
}

const engine = new GameEngine(canvasEl, tracker, sound, settings, {
  onHudUpdate: updateHud,
  onProfileChange: renderProfileModal,
  onAchievementUnlocked: showAchievementToasts,
  onGameOver: (summary) => {
    latestRunSummary = summary;
    shareDockEl.classList.remove('hidden');
  },
  onCalibrationFinished: (skipped) => {
    if (!settings.calibrationCompleted) {
      updateSettings({ calibrationCompleted: true });
    }
    if (!skipped) {
      showToast('🎯', '3 秒手势校准完成', '出刀、握拳护盾与站位光线均已就绪，开切吧！', 3600);
    }
  },
});

function syncPosterPrivacyUi(): void {
  chkPosterCamera.checked = settings.posterIncludeCamera;
  posterStatusEl.textContent = settings.posterIncludeCamera
    ? '已开启实景同框：海报/高光可能包含摄像头画面'
    : '默认隐私保护：海报不含摄像头人脸';
}

async function refreshPosterPreview(): Promise<void> {
  const summary = latestRunSummary ?? engine.getRunSummary();
  if (!summary) {
    posterStatusEl.textContent = '暂无本局战绩，请先完成一局后再生成海报';
    return;
  }

  const token = ++posterRenderToken;
  posterLoadingEl.classList.remove('hidden');
  posterStatusEl.textContent = '正在渲染 1080×1920 高清海报…';
  btnPosterDownload.disabled = true;
  btnPosterCopy.disabled = true;
  btnPosterShare.disabled = true;

  try {
    const liveHighlights = engine.getHighlights();
    const canvas = await renderScorePoster({
      summary: {
        ...summary,
        highlights: liveHighlights.length > 0 ? liveHighlights : summary.highlights,
      },
      includeCamera: settings.posterIncludeCamera,
      appVersion: APP_VERSION,
    });
    if (token !== posterRenderToken) return;
    latestPosterCanvas = canvas;
    posterPreviewEl.src = canvas.toDataURL('image/png');
    const hlCount = liveHighlights.length || summary.highlights.length;
    posterStatusEl.textContent = settings.posterIncludeCamera
      ? `已生成 · 实景同框开启${hlCount ? ` · 含 ${hlCount} 帧高光` : ''}`
      : `已生成 · 隐私模式（纯木板）${hlCount ? ` · 含 ${hlCount} 帧高光` : ''}`;
    btnPosterDownload.disabled = false;
    btnPosterCopy.disabled = false;
    btnPosterShare.disabled = false;
  } catch (err) {
    if (token !== posterRenderToken) return;
    console.error(err);
    posterStatusEl.textContent = '海报渲染失败，请重试';
    showToast('⚠️', '海报生成失败', '请刷新后重试，或换浏览器再试', 3600);
  } finally {
    if (token === posterRenderToken) {
      posterLoadingEl.classList.add('hidden');
    }
  }
}

async function openPosterModal(): Promise<void> {
  sound.unlock();
  latestRunSummary = engine.getRunSummary() ?? latestRunSummary;
  if (!latestRunSummary) {
    showToast('🖼️', '暂无战绩可分享', '先完成一局结算后再生成海报', 2800);
    return;
  }
  syncPosterPrivacyUi();
  posterModal.classList.remove('hidden');
  await refreshPosterPreview();
}

function syncSettingsUi(): void {
  bgModeLabel.textContent = BG_LABELS[settings.bgMode];
  diagPanelEl.classList.toggle('hidden', !settings.showDiagnostics);
  chkSkeleton.checked = settings.showSkeleton;
  chkDiagnostics.checked = settings.showDiagnostics;

  const pct = Math.round(settings.volume * 100);
  volumeSlider.value = String(pct);
  volumeLabel.textContent = settings.muted ? '已静音' : `${pct}%`;
  btnMuteToggle.textContent = settings.muted ? '🔇 静音' : '🔊 开启';

  const bgmPct = Math.round((settings.bgmVolume ?? 0.55) * 100);
  bgmVolumeSlider.value = String(bgmPct);
  bgmVolumeLabel.textContent = settings.bgmMuted ? '已静音' : `${bgmPct}%`;
  btnBgmMuteToggle.textContent = settings.bgmMuted ? '🔇 静音' : '🎵 开启';
  versionTag.textContent = `v${APP_VERSION}`;

  markSegSelected(segSensitivity, settings.sensitivity);
  markSegSelected(segMapping, settings.mappingMode);
  markSegSelected(segHandMode, settings.handTrackingMode ?? 'single');
  markSegSelected(segQuality, settings.quality);
  markSegSelected(segSkin, settings.bladeSkin);
  markSegSelected(segDojoTheme, settings.dojoTheme ?? 'classic');
  markSegSelected(segModelSource, settings.modelSourceMode);
  syncSimSlowButton();
}

function markSegSelected(container: HTMLElement, value: string): void {
  container.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('selected', btn.dataset.val === value);
  });
}

// E2E 测试桥：仅在开发服务器且显式携带 ?e2e=1 时按需加载，生产构建不包含该入口
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('e2e')) {
  void import('./game/testBridge').then(({ installTestBridge }) => installTestBridge(engine));
}

function updateSettings(patch: Partial<UserSettings>): void {
  settings = { ...settings, ...patch };
  saveSettings(settings);
  engine.applySettings(settings);
  syncSettingsUi();
}

syncSettingsUi();
void refreshCacheUi();
renderProfileModal(engine.getProfile());
engine.start();

window.addEventListener('resize', () => engine.resize());

// 切出标签页自动暂停，避免切回来发现漏水果掉命
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    engine.pauseIfPlaying();
  }
});

// 空格或 Esc 快捷键暂停/继续 / 跳过校准
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && engine.isCalibrating()) {
    e.preventDefault();
    engine.skipCalibration();
    return;
  }

  if (e.code === 'Space' || e.code === 'Escape') {
    const anyModalOpen =
      !settingsModal.classList.contains('hidden') ||
      !profileModal.classList.contains('hidden') ||
      !helpModal.classList.contains('hidden') ||
      !posterModal.classList.contains('hidden');
    if (anyModalOpen && e.code === 'Escape') {
      settingsModal.classList.add('hidden');
      profileModal.classList.add('hidden');
      helpModal.classList.add('hidden');
      posterModal.classList.add('hidden');
      return;
    }
    if (!anyModalOpen && (engine.getState() === 'playing' || engine.getState() === 'paused')) {
      e.preventDefault();
      engine.togglePause();
    }
  }
});

async function startCameraWithCalibration(): Promise<void> {
  const ok = await tracker.start();
  if (ok && !settings.calibrationCompleted) {
    engine.startCalibration();
  }
}

async function toggleCamera(): Promise<void> {
  sound.unlock();
  if (tracker.getStatus() === 'ready') {
    if (engine.isCalibrating()) {
      engine.skipCalibration();
    }
    hideModelLoaderOverlay();
    tracker.stop();
  } else if (tracker.getStatus() !== 'loading') {
    await startCameraWithCalibration();
  }
}

btnEnableCamera.addEventListener('click', () => void toggleCamera());
btnCameraToggle.addEventListener('click', () => void toggleCamera());

btnRetryModel.addEventListener('click', () => {
  sound.unlock();
  void startCameraWithCalibration();
});

btnRetrySwitchSource.addEventListener('click', () => {
  sound.unlock();
  const order: ModelSourceMode[] = ['auto', 'cdn-first', 'local-only'];
  const next = order[(order.indexOf(settings.modelSourceMode) + 1) % order.length];
  updateSettings({ modelSourceMode: next });
  tracker.resetLoadedRuntime();
  showToast(
    '🌐',
    '已切换模型加载策略',
    next === 'cdn-first'
      ? '切换为 CDN 镜像优先，正在重新下载...'
      : next === 'local-only'
        ? '切换为仅本地自托管 (./models/)，正在尝试...'
        : '切换为自动回退模式，正在重新下载...',
    3200,
  );
  void startCameraWithCalibration();
});

btnCancelModelLoad.addEventListener('click', () => {
  sound.unlock();
  tracker.cancelLoading();
  hideModelLoaderOverlay();
  bannerEl.classList.add('hidden');
});

btnSkipCalibration.addEventListener('click', () => {
  sound.unlock();
  engine.skipCalibration();
});

btnRerunCalibration.addEventListener('click', () => {
  sound.unlock();
  settingsModal.classList.add('hidden');
  if (tracker.getStatus() === 'ready') {
    engine.startCalibration();
  } else {
    void tracker.start().then((ok) => {
      if (ok) engine.startCalibration();
    });
  }
});

btnSimSlow.addEventListener('click', () => {
  tracker.setSimulatedSlowdown(!tracker.isSimulatedSlowdown());
  syncSimSlowButton();
});

btnDismissBanner.addEventListener('click', () => {
  sound.unlock();
  bannerEl.classList.add('hidden');
});

btnPause.addEventListener('click', () => {
  sound.unlock();
  engine.togglePause();
});

btnBgMode.addEventListener('click', () => {
  const order: BgMode[] = ['blend', 'wood', 'camera'];
  const next = order[(order.indexOf(settings.bgMode) + 1) % order.length];
  updateSettings({ bgMode: next });
});

btnProfile.addEventListener('click', () => {
  engine.pauseIfPlaying();
  renderProfileModal(engine.getProfile());
  profileModal.classList.remove('hidden');
});

btnSettings.addEventListener('click', () => {
  engine.pauseIfPlaying();
  syncSettingsUi();
  void refreshCacheUi();
  settingsModal.classList.remove('hidden');
});

btnHelp.addEventListener('click', () => {
  engine.pauseIfPlaying();
  helpModal.classList.remove('hidden');
});

// 统一弹窗关闭逻辑
document.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.close;
    if (id) document.getElementById(id)?.classList.add('hidden');
  });
});

[settingsModal, profileModal, helpModal, posterModal].forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
  });
});

btnOpenPoster.addEventListener('click', () => {
  void openPosterModal();
});

chkPosterCamera.addEventListener('change', () => {
  updateSettings({ posterIncludeCamera: chkPosterCamera.checked });
  syncPosterPrivacyUi();
  if (!posterModal.classList.contains('hidden')) {
    void refreshPosterPreview();
  }
});

btnPosterDownload.addEventListener('click', () => {
  sound.unlock();
  if (!latestPosterCanvas || !latestRunSummary) return;
  downloadPosterPng(latestPosterCanvas, buildPosterFilename(latestRunSummary));
  showToast('⬇️', '海报已下载', '1080p PNG 已保存到本地，可发到微信/朋友圈', 3200);
});

btnPosterCopy.addEventListener('click', () => {
  sound.unlock();
  if (!latestPosterCanvas) return;
  void copyPosterToClipboard(latestPosterCanvas).then((mode) => {
    if (mode === 'copied') {
      showToast('📋', '已复制到剪贴板', '可直接粘贴到微信、小红书等应用', 3200);
    } else {
      showToast('⬇️', '已改为下载', '当前环境不支持复制图片，已为你下载 PNG', 3400);
    }
  });
});

btnPosterShare.addEventListener('click', () => {
  sound.unlock();
  if (!latestPosterCanvas || !latestRunSummary) return;
  const title = `我在体感切水果拿下 ${latestRunSummary.score} 分（${latestRunSummary.rank} 评级）！`;
  void sharePosterPng(latestPosterCanvas, title).then((mode) => {
    if (mode === 'shared') {
      showToast('📤', '已调起系统分享', '选一个渠道把战绩海报发出去吧', 2800);
    } else {
      showToast('⬇️', '已下载海报', '当前设备不支持系统分享，已改为下载 PNG', 3400);
    }
  });
});

// 设置项交互绑定
segSensitivity.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as SensitivityLevel | undefined;
  if (val) updateSettings({ sensitivity: val });
});

segMapping.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as MappingMode | undefined;
  if (val) updateSettings({ mappingMode: val });
});

segHandMode.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as HandTrackingMode | undefined;
  if (val) updateSettings({ handTrackingMode: val });
});

segQuality.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as QualityPreset | undefined;
  if (val) updateSettings({ quality: val });
});

segSkin.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as BladeSkinId | undefined;
  if (val) updateSettings({ bladeSkin: val });
});

segDojoTheme.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as DojoThemeId | undefined;
  if (val) updateSettings({ dojoTheme: val });
});

segModelSource.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as ModelSourceMode | undefined;
  if (val) {
    updateSettings({ modelSourceMode: val });
    tracker.resetLoadedRuntime();
  }
});

btnClearModelCache.addEventListener('click', () => {
  void defaultModelCacheStore.clear().then(async () => {
    tracker.resetLoadedRuntime();
    await refreshCacheUi();
    showToast('🗑️', '模型离线缓存已清理', '下次开启体感将按当前策略重新下载并写入缓存', 3400);
  });
});

volumeSlider.addEventListener('input', () => {
  sound.unlock();
  const vol = Math.max(0, Math.min(1, Number(volumeSlider.value) / 100));
  updateSettings({ volume: vol, muted: vol === 0 });
});

btnMuteToggle.addEventListener('click', () => {
  sound.unlock();
  updateSettings({ muted: !settings.muted });
});

bgmVolumeSlider.addEventListener('input', () => {
  sound.unlock();
  const vol = Math.max(0, Math.min(1, Number(bgmVolumeSlider.value) / 100));
  updateSettings({ bgmVolume: vol, bgmMuted: vol === 0 });
});

btnBgmMuteToggle.addEventListener('click', () => {
  sound.unlock();
  updateSettings({ bgmMuted: !settings.bgmMuted });
});

chkSkeleton.addEventListener('change', () => {
  updateSettings({ showSkeleton: chkSkeleton.checked });
});

chkDiagnostics.addEventListener('change', () => {
  updateSettings({ showDiagnostics: chkDiagnostics.checked });
});
