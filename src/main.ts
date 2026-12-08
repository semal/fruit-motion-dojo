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
  HudSnapshot,
  InferenceThreadMode,
  MappingMode,
  PlayerProfile,
  QualityPreset,
  SensitivityLevel,
  UserSettings,
  VisionDiagnostics,
} from './game/types';
import { AdaptiveDecision } from './vision/adaptivePerformance';
import { HandTracker, TrackerStatus } from './vision/handTracker';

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

const settingsModal = document.getElementById('settings-modal') as HTMLElement;
const profileModal = document.getElementById('profile-modal') as HTMLElement;
const helpModal = document.getElementById('help-modal') as HTMLElement;

const segSensitivity = document.getElementById('seg-sensitivity') as HTMLElement;
const segMapping = document.getElementById('seg-mapping') as HTMLElement;
const segQuality = document.getElementById('seg-quality') as HTMLElement;
const segSkin = document.getElementById('seg-skin') as HTMLElement;
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
const volumeLabel = document.getElementById('volume-label') as HTMLElement;
const btnMuteToggle = document.getElementById('btn-mute-toggle') as HTMLButtonElement;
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
});

// 支持 URL 参数 ?simSlow=1 快速进入弱算力模拟验证
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('simSlow') === '1') {
  tracker.setSimulatedSlowdown(true);
}

function renderProfileModal(profile: PlayerProfile): void {
  const bestOverall = Math.max(
    profile.bestScores.classic,
    profile.bestScores.arcade,
    profile.bestScores.zen,
  );
  profileStatsEl.innerHTML = `
    <div class="stat-box"><div class="stat-val">${profile.totalGames}</div><div class="stat-lbl">总对局数</div></div>
    <div class="stat-box"><div class="stat-val">${bestOverall}</div><div class="stat-lbl">最高单局</div></div>
    <div class="stat-box"><div class="stat-val">${profile.totalSliced}</div><div class="stat-lbl">累计切果</div></div>
    <div class="stat-box"><div class="stat-val">${profile.bestCombo}x</div><div class="stat-lbl">最大连击</div></div>
    <div class="stat-box"><div class="stat-val">${profile.totalDeflected}</div><div class="stat-lbl">弹飞炸弹</div></div>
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
    const tierSuffix = d.adaptiveTierLevel > 0 ? ` · ${d.adaptiveTierLabel}` : '';
    if (d.lightingStatus === 'dark') {
      statusDotEl.classList.add('warn');
      statusTextEl.textContent = `光线偏暗 (${d.fps} FPS) · 建议开灯提升识别率`;
    } else if (d.distanceStatus === 'too_far') {
      statusDotEl.classList.add('warn');
      statusTextEl.textContent = `手部偏远 (${d.fps} FPS) · 建议靠近摄像头`;
    } else {
      statusDotEl.classList.add('ready');
      statusTextEl.textContent = `体感就绪 (${modeTag} · ${d.fps} FPS · ${d.inferenceMs}ms${tierSuffix})`;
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
  onCalibrationFinished: (skipped) => {
    if (!settings.calibrationCompleted) {
      updateSettings({ calibrationCompleted: true });
    }
    if (!skipped) {
      showToast('🎯', '3 秒手势校准完成', '出刀、握拳护盾与站位光线均已就绪，开切吧！', 3600);
    }
  },
});

function syncSettingsUi(): void {
  bgModeLabel.textContent = BG_LABELS[settings.bgMode];
  diagPanelEl.classList.toggle('hidden', !settings.showDiagnostics);
  chkSkeleton.checked = settings.showSkeleton;
  chkDiagnostics.checked = settings.showDiagnostics;

  const pct = Math.round(settings.volume * 100);
  volumeSlider.value = String(pct);
  volumeLabel.textContent = settings.muted ? '已静音' : `${pct}%`;
  btnMuteToggle.textContent = settings.muted ? '🔇 静音' : '🔊 开启';
  versionTag.textContent = `v${APP_VERSION}`;

  markSegSelected(segSensitivity, settings.sensitivity);
  markSegSelected(segMapping, settings.mappingMode);
  markSegSelected(segQuality, settings.quality);
  markSegSelected(segSkin, settings.bladeSkin);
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
      !helpModal.classList.contains('hidden');
    if (anyModalOpen && e.code === 'Escape') {
      settingsModal.classList.add('hidden');
      profileModal.classList.add('hidden');
      helpModal.classList.add('hidden');
      return;
    }
    if (!anyModalOpen && (engine.getState() === 'playing' || engine.getState() === 'paused')) {
      e.preventDefault();
      engine.togglePause();
    }
  }
});

async function toggleCamera(): Promise<void> {
  sound.unlock();
  if (tracker.getStatus() === 'ready') {
    if (engine.isCalibrating()) {
      engine.skipCalibration();
    }
    tracker.stop();
  } else if (tracker.getStatus() !== 'loading') {
    const ok = await tracker.start();
    if (ok && !settings.calibrationCompleted) {
      engine.startCalibration();
    }
  }
}

btnEnableCamera.addEventListener('click', () => void toggleCamera());
btnCameraToggle.addEventListener('click', () => void toggleCamera());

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

[settingsModal, profileModal, helpModal].forEach((modal) => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden');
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

segQuality.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as QualityPreset | undefined;
  if (val) updateSettings({ quality: val });
});

segSkin.addEventListener('click', (e) => {
  const val = (e.target as HTMLElement).closest('button')?.dataset.val as BladeSkinId | undefined;
  if (val) updateSettings({ bladeSkin: val });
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

chkSkeleton.addEventListener('change', () => {
  updateSettings({ showSkeleton: chkSkeleton.checked });
});

chkDiagnostics.addEventListener('change', () => {
  updateSettings({ showDiagnostics: chkDiagnostics.checked });
});
