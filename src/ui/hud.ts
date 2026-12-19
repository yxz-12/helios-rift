export interface HudSnapshot {
  distanceKm: number;
  score: number;
  multiplier: number;
  gates: number;
  speedKmS: number;
  energy: number; // 0..1
  shields: number;
  maxShields: number;
  statusText: string;
  reticleX: number; // normalized -1..1
  reticleY: number; // normalized -1..1
  gateScreenX: number; // px
  gateScreenY: number; // px
  gateVisible: boolean;
  gateDistM: number;
}

const ARC_LEN = 217;

export class HudController {
  private titleEl = document.getElementById('title-overlay')!;
  private hudEl = document.getElementById('hud-overlay')!;
  private goEl = document.getElementById('gameover-overlay')!;
  private launchBtn = document.getElementById('launch-btn') as HTMLButtonElement;
  private relaunchBtn = document.getElementById('relaunch-btn') as HTMLButtonElement;
  private muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
  private muteIcon = document.getElementById('mute-icon')!;

  private distEl = document.getElementById('hud-dist')!;
  private scoreEl = document.getElementById('hud-score')!;
  private multEl = document.getElementById('hud-mult')!;
  private gatesEl = document.getElementById('hud-gates')!;
  private speedEl = document.getElementById('hud-speed')!;
  private statusEl = document.getElementById('hud-status')!;
  private arcEl = document.getElementById('hud-energy-arc')!;
  private shieldContainer = document.getElementById('hud-shields')!;
  private reticleEl = document.getElementById('reticle')!;
  private gateMarkerEl = document.getElementById('gate-marker')!;
  private gateDistTag = document.getElementById('gate-dist-tag')!;
  private toastEl = document.getElementById('event-toast')!;

  private goDist = document.getElementById('go-dist')!;
  private goScore = document.getElementById('go-score')!;
  private goGates = document.getElementById('go-gates')!;
  private goBest = document.getElementById('go-best')!;

  private toastTimer = 0;

  constructor(
    onLaunch: () => void,
    onToggleMute: () => boolean
  ) {
    this.launchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onLaunch();
    });
    this.relaunchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onLaunch();
    });
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = onToggleMute();
      this.muteBtn.classList.toggle('muted', muted);
      this.muteIcon.textContent = muted ? 'OFF' : 'SFX';
    });
  }

  public setPhase(phase: 'title' | 'playing' | 'gameover'): void {
    this.titleEl.classList.toggle('visible', phase === 'title');
    this.titleEl.classList.toggle('hidden', phase !== 'title');
    this.hudEl.classList.toggle('hidden', phase !== 'playing');
    this.goEl.classList.toggle('visible', phase === 'gameover');
    this.goEl.classList.toggle('hidden', phase !== 'gameover');
  }

  public showToast(text: string, tone: 'gold' | 'cyan' | 'warn' = 'gold', duration = 1.05): void {
    this.toastEl.textContent = text;
    this.toastEl.className = `event-toast visible ${tone === 'gold' ? '' : tone}`;
    this.toastTimer = duration;
  }

  public setGameOverStats(distanceKm: number, score: number, gates: number, best: number): void {
    this.goDist.textContent = `${distanceKm.toFixed(2)} KM`;
    this.goScore.textContent = `${Math.floor(score).toLocaleString()}`;
    this.goGates.textContent = `${gates}`;
    this.goBest.textContent = `${Math.floor(best).toLocaleString()}`;
  }

  public update(dt: number, snap: HudSnapshot): void {
    this.distEl.textContent = snap.distanceKm.toFixed(2);
    this.scoreEl.textContent = Math.floor(snap.score).toLocaleString();
    this.multEl.textContent = String(snap.multiplier);
    this.gatesEl.textContent = `GATES ${snap.gates}`;
    this.speedEl.textContent = snap.speedKmS.toFixed(2);
    this.statusEl.textContent = snap.statusText;

    const eClamped = Math.max(0, Math.min(1, snap.energy));
    this.arcEl.style.strokeDashoffset = `${ARC_LEN * (1 - eClamped)}`;
    this.arcEl.classList.toggle('low', eClamped < 0.22);

    const cells = this.shieldContainer.children;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i] as HTMLElement;
      cell.classList.toggle('active', i < snap.shields);
      cell.classList.toggle('warn', i < snap.shields && snap.shields <= 1);
    }

    const rx = (snap.reticleX * 0.5 + 0.5) * 100;
    const ry = (-snap.reticleY * 0.5 + 0.5) * 100;
    this.reticleEl.style.left = `${rx.toFixed(2)}%`;
    this.reticleEl.style.top = `${ry.toFixed(2)}%`;

    if (snap.gateVisible) {
      this.gateMarkerEl.style.opacity = '0.9';
      this.gateMarkerEl.style.left = `${snap.gateScreenX.toFixed(1)}px`;
      this.gateMarkerEl.style.top = `${snap.gateScreenY.toFixed(1)}px`;
      this.gateDistTag.textContent = `${Math.max(1, Math.round(snap.gateDistM))}M`;
    } else {
      this.gateMarkerEl.style.opacity = '0';
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }
  }
}
