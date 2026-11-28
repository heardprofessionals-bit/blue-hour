import type * as THREE from 'three';
import type { EndCardData } from './gameState.js';
import type { RendererCapabilities } from './renderer.js';

export class HudOverlay {
  private readonly statsEl = document.getElementById('hud-stats')!;
  private readonly timerEl = document.getElementById('hud-timer')!;
  private readonly metaEl = document.getElementById('hud-meta')!;
  private readonly promptEl = document.getElementById('hud-prompt')!;
  private readonly flashEl = document.getElementById('hud-flash')!;
  private readonly overlayEl = document.getElementById('hud-overlay')!;
  private readonly overlayTitleEl = document.getElementById('overlay-title')!;
  private readonly overlayBodyEl = document.getElementById('overlay-body')!;
  private readonly overlayStatsEl = document.getElementById('overlay-stats')!;
  private readonly overlayBtnEl = document.getElementById('overlay-btn')!;

  private fpsAccum = 0;
  private fpsFrames = 0;
  displayedFps = 60;
  displayedFrameMs = 16.6;

  constructor(onOverlayAction: () => void) {
    this.overlayBtnEl.addEventListener('click', onOverlayAction);
  }

  triggerFlash(): void {
    this.flashEl.style.opacity = '0.85';
    window.setTimeout(() => {
      this.flashEl.style.opacity = '0';
    }, 160);
  }

  showStartOverlay(): void {
    this.overlayTitleEl.textContent = 'Blue Hour — M1 Greybox';
    this.overlayBodyEl.textContent =
      'Carry the lantern across 3 rooftops, collect 3 beacons, and deliver the light to the tower. Click below to lock the cursor and start.';
    this.overlayStatsEl.style.display = 'none';
    this.overlayBtnEl.textContent = 'Start Route';
    this.overlayEl.classList.remove('hidden');
  }

  showPauseOverlay(): void {
    this.overlayTitleEl.textContent = 'Paused';
    this.overlayBodyEl.textContent = 'Cursor unlocked. Click below to resume the route.';
    this.overlayStatsEl.style.display = 'none';
    this.overlayBtnEl.textContent = 'Resume';
    this.overlayEl.classList.remove('hidden');
  }

  showEndCard(data: EndCardData): void {
    this.overlayTitleEl.textContent = 'Lantern Delivered';
    this.overlayBodyEl.textContent = 'The tower is lit. Ready for another run?';
    this.overlayStatsEl.style.display = 'grid';
    this.overlayStatsEl.innerHTML = `
      <div><strong>Route Time</strong><br>${formatTime(data.routeTimeSec)}</div>
      <div><strong>Charges Left</strong><br>${data.chargesRemaining} / 3</div>
      <div><strong>Beacons</strong><br>${data.beaconsCollected} / ${data.totalBeacons}</div>
      <div><strong>Status</strong><br>M1 Route Complete</div>
    `;
    this.overlayBtnEl.textContent = 'Restart Route';
    this.overlayEl.classList.remove('hidden');
  }

  hideOverlay(): void {
    this.overlayEl.classList.add('hidden');
  }

  update(
    dt: number,
    renderer: THREE.WebGLRenderer,
    caps: RendererCapabilities,
    routeTimeSec: number,
    charges: number,
    beacons: number,
    totalBeacons: number,
    checkpointIndex: number,
    stateLabel: string,
    promptText: string | null,
  ): void {
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.25) {
      this.displayedFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.displayedFrameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    const info = renderer.info.render;
    this.statsEl.textContent =
      `FPS: ${this.displayedFps} (${this.displayedFrameMs.toFixed(1)} ms) | ` +
      `Calls: ${info.calls} | Tris: ${info.triangles} | ` +
      `${caps.backend.toUpperCase()} (WebGPU: ${caps.webgpuAvailable ? 'yes' : 'no'}) | State: ${stateLabel}`;

    this.timerEl.textContent = formatTime(routeTimeSec);
    this.metaEl.textContent = `Charges: ${'●'.repeat(charges)}${'○'.repeat(3 - charges)} · Beacons: ${beacons}/${totalBeacons} · CP ${checkpointIndex}`;

    if (promptText) {
      this.promptEl.textContent = promptText;
      this.promptEl.style.display = 'block';
    } else {
      this.promptEl.style.display = 'none';
    }
  }
}

function formatTime(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
