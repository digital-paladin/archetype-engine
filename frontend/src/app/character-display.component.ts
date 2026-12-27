import { Component, OnInit, OnDestroy, ViewChild, ElementRef, AfterViewInit, Input, Output, EventEmitter, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { ThreeCharacterService, ActivityAnimation } from './three-character.service';
import { isMobileLayout, watchMobileLayout } from './mobile-layout';
import { GearService } from './gear.service';
import { GEAR_SLOT_LABEL, GEAR_SLOTS, GearSlot } from './gear-manifest';
import { ActionTrackerService, ActiveAction } from './action-tracker.service';
import { ActionTrackerComponent } from './action-tracker.component';
import { BodyStatusService } from './body-status.service';
import { BodyPart, BodyStatus } from './body-status.interface';
import { BodyStatusModalComponent } from './body-status-modal.component';

@Component({
  selector: 'app-character-display',
  standalone: true,
  imports: [CommonModule, ActionTrackerComponent, BodyStatusModalComponent],
  template: `
    <div class="character-shell" [class.character-collapsed]="stageCollapsed()">
      <button
        type="button"
        class="character-stage-toggle"
        data-testid="character-stage-toggle"
        [attr.aria-expanded]="!stageCollapsed()"
        (click)="toggleStage()">
        <span>{{ stageCollapsed() ? '▸ Character' : '▾ Character' }}</span>
        <span class="character-stage-toggle-meta">{{ characterName }} · L{{ characterLevel }}</span>
      </button>
      <div class="character-viewport">
      <canvas #canvas class="character-canvas" data-testid="character-canvas"
        aria-label="Character model. Tap a body region to log a condition. Drag to orbit."
        (pointerdown)="onCanvasPointerDown($event)"
        (pointermove)="onCanvasPointerMove($event)"
        (pointerup)="onCanvasPointerUp($event)"
        (pointercancel)="onCanvasPointerCancel($event)">
      </canvas>
      
      <!-- Action Tracker Overlay -->
      <app-action-tracker
        (actionCompleted)="handleActionCompleted($event)"
        (actionFailed)="handleActionFailed()"
        (actionCancelled)="handleActionCancelled()">
      </app-action-tracker>

      <!-- Floating XP Text -->
      <div class="floating-texts">
        <div 
          *ngFor="let textItem of floatingTexts"
          class="floating-text"
          [class.small]="textItem.size === 'small'"
          [class.medium]="textItem.size === 'medium'"
          [class.large]="textItem.size === 'large'"
          [class.legendary]="textItem.size === 'legendary'"
          [style.left.%]="textItem.x"
          [style.top.%]="textItem.y">
          {{ textItem.text }}
        </div>
      </div>

      <!-- Body Status Markers — pulsing dots pointing at active injuries/illness on the 3D model -->
      <div class="body-status-markers">
        <div
          *ngFor="let marker of bodyStatusMarkers(); trackBy: trackMarker"
          class="body-status-marker"
          [style.left.%]="marker.xPct"
          [style.top.%]="marker.yPct"
          [style.background]="marker.color"
          [style.boxShadow]="'0 0 8px ' + marker.color"
          [title]="marker.name + ' (' + marker.severity + ')'"
          (click)="onMarkerClick(marker, $event)">
        </div>
      </div>

      </div>

      <div class="character-info" data-testid="character-level-card">
        <h2>{{ characterName }}</h2>
        <div class="level-badge">Level {{ characterLevel }}</div>
        <div class="character-view-controls" data-testid="character-view-controls">
          <button type="button" class="view-btn" (click)="zoomIn()" title="Zoom in">+</button>
          <button type="button" class="view-btn" (click)="zoomOut()" title="Zoom out">−</button>
          <button type="button" class="view-btn" (click)="resetCamera()" title="Reset full-body view" aria-label="Reset full-body view">↺</button>
          <button type="button" class="view-btn gear-toggle" data-testid="gear-toggle"
            [attr.aria-expanded]="gearOpen()" (click)="toggleGearPanel()" title="Show or hide armor">Gear</button>
        </div>
        <div class="gear-slots" *ngIf="gearOpen()" data-testid="gear-slots">
          <label class="gear-slot" *ngFor="let slot of gearSlots">
            <input type="checkbox"
              [attr.data-testid]="'gear-slot-' + slot"
              [checked]="isGearOn(slot)"
              (change)="onGearSlot(slot, $event)">
            {{ gearLabel(slot) }}
          </label>
        </div>
        <div class="xp-bar-container">
          <div class="xp-bar">
            <div class="xp-fill" [style.width.%]="xpPercentage"></div>
          </div>
          <div class="xp-text">{{ currentXP }} / {{ maxXP }} XP ({{ xpPercentage }}%)</div>
        </div>
        <p class="character-log-hint">Tap a body region to log · drag to orbit</p>
      </div>

      <app-body-status-modal></app-body-status-modal>
    </div>
  `,
  styles: [`
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
    }

    .character-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      min-height: 0;
    }

    .character-stage-toggle {
      display: none;
    }

    .character-viewport {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
    }

    .character-canvas {
      width: 100%;
      height: 100%;
      display: block;
      touch-action: none;
      cursor: crosshair;
    }

    /* Vertical swipes scroll the page. Horizontal drags still orbit. */
    @media (max-width: 940px) {
      .character-canvas { touch-action: pan-y; }
    }

    .character-info {
      position: relative;
      flex: 0 0 auto;
      width: 100%;
      box-sizing: border-box;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      padding: 6px 8px 8px;
      background: rgba(6, 4, 2, 0.92);
      border-top: 1px solid var(--eso-border, rgba(155,115,38,0.50));
    }

    .character-info h2 {
      margin: 0;
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 12px;
      color: var(--eso-gold-bright, #f2c96a);
      font-weight: 700;
      font-family: 'Cinzel', serif;
      letter-spacing: 0.6px;
    }

    .level-badge {
      display: inline-block;
      flex: 0 0 auto;
      background: transparent;
      color: var(--eso-gold, #c9a84c);
      border: 1px solid var(--eso-gold-mid, #9a7830);
      padding: 2px 6px;
      border-radius: 2px;
      font-weight: 700;
      font-size: 10px;
      font-family: 'Cinzel', serif;
      letter-spacing: 0.5px;
      margin: 0;
    }

    .xp-bar-container {
      flex: 1 1 100%;
      width: 100%;
      max-width: 100%;
      min-width: 0;
    }

    .xp-bar {
      height: 8px;
      background: rgba(0, 0, 0, 0.55);
      border-radius: 1px;
      overflow: hidden;
      border: 1px solid var(--eso-gold-dim, #6a5020);
    }

    .xp-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--eso-gold, #c9a84c) 0%, var(--eso-gold-mid, #9a7830) 100%);
      transition: width 0.5s ease-out;
      box-shadow: 0 0 6px rgba(201, 168, 76, 0.35);
    }

    .xp-text {
      margin-top: 5px;
      font-size: 10px;
      color: var(--eso-text-dim, #a08858);
      text-align: center;
      font-family: 'Cinzel', serif;
      letter-spacing: 0.5px;
    }

    .floating-texts {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    .floating-text {
      position: absolute;
      font-weight: 700;
      animation: float-up 2s ease-out forwards;
      text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.8);
    }

    .floating-text.small {
      font-size: 20px;
      color: #00ff00;
    }

    .floating-text.medium {
      font-size: 28px;
      color: #00aaff;
    }

    .floating-text.large {
      font-size: 36px;
      color: #ffaa00;
      text-shadow: 3px 3px 6px rgba(255, 170, 0, 0.6);
    }

    .floating-text.legendary {
      font-size: 48px;
      background: linear-gradient(90deg, #ffd700 0%, #ff00ff 50%, #00ffff 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
      animation: float-up-legendary 5s ease-out forwards;
    }

    @keyframes float-up {
      0% {
        transform: translateY(0) scale(0.8);
        opacity: 1;
      }
      50% {
        transform: translateY(-50px) scale(1.2);
        opacity: 1;
      }
      100% {
        transform: translateY(-100px) scale(1);
        opacity: 0;
      }
    }

    @keyframes float-up-legendary {
      0% {
        transform: translateY(0) scale(0.5);
        opacity: 1;
      }
      30% {
        transform: translateY(-100px) scale(1.5);
        opacity: 1;
      }
      60% {
        transform: translateY(-150px) scale(1.3);
        opacity: 1;
      }
      100% {
        transform: translateY(-200px) scale(1);
        opacity: 0;
      }
    }

    .activity-controls {
      position: absolute;
      bottom: 16px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 6px;
      background: rgba(6, 4, 2, 0.88);
      padding: 8px 12px;
      border-radius: 2px;
      border: 1px solid var(--eso-border, rgba(155,115,38,0.45));
      backdrop-filter: blur(10px);
    }

    .activity-btn {
      padding: 6px 14px;
      background: var(--eso-bg-panel-alt, #1a1408);
      color: var(--eso-text, #e2cfa8);
      border: 1px solid var(--eso-gold-dim, #6a5020);
      border-radius: 2px;
      cursor: pointer;
      font-size: 11px;
      font-family: 'Cinzel', serif;
      font-weight: 600;
      letter-spacing: 0.5px;
      transition: all 0.18s;
    }

    .activity-btn:hover {
      background: var(--eso-bg-hover, #221a09);
      border-color: var(--eso-gold, #c9a84c);
      color: var(--eso-gold-bright, #f2c96a);
      transform: translateY(-1px);
    }

    .activity-btn:active {
      transform: translateY(0);
    }

    .body-status-markers {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    .body-status-marker {
      position: absolute;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.85);
      transform: translate(-50%, -50%);
      cursor: pointer;
      pointer-events: auto;
      animation: body-status-pulse 1.6s ease-in-out infinite;
    }

    .body-status-marker::after {
      content: '';
      position: absolute;
      inset: -10px;
    }

    .character-view-controls {
      position: relative;
      display: flex;
      gap: 2px;
      flex: 0 0 auto;
      margin-left: auto;
    }

    .view-btn {
      background: rgba(6, 4, 2, 0.85);
      color: var(--eso-gold, #c9a84c);
      border: 1px solid var(--eso-gold-dim, #6a5020);
      font-family: 'Cinzel', serif;
      font-size: 11px;
      letter-spacing: 0;
      min-width: 22px;
      height: 22px;
      padding: 0 4px;
      line-height: 20px;
      cursor: pointer;
    }

    .view-btn:hover {
      border-color: var(--eso-gold, #c9a84c);
      color: var(--eso-gold-bright, #f2c96a);
    }

    .gear-toggle { padding: 0 5px; letter-spacing: 0.3px; }
    .gear-toggle[aria-expanded='true'] {
      border-color: var(--eso-gold, #c9a84c);
      color: var(--eso-gold-bright, #f2c96a);
    }

    .gear-slots {
      flex: 1 1 100%;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 2px 8px;
    }

    .gear-slot {
      display: flex;
      align-items: center;
      gap: 3px;
      font-size: 9px;
      font-family: 'Cinzel', serif;
      letter-spacing: 0.2px;
      color: var(--eso-text-dim, #a08858);
    }

    .character-log-hint {
      flex: 1 1 100%;
      margin: 0;
      text-align: center;
      font-size: 9px;
      letter-spacing: 0.3px;
      color: var(--eso-text-dim, #a08858);
      font-family: 'Cinzel', serif;
      pointer-events: none;
    }

    @keyframes body-status-pulse {
      0%, 100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
      50%      { transform: translate(-50%, -50%) scale(1.35); opacity: 0.7; }
    }

    @media (max-width: 940px) {
      :host { height: auto; }
      .character-shell { height: auto; }
      .character-stage-toggle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        min-height: 44px;
        padding: 8px 12px;
        background: rgba(6, 4, 2, 0.92);
        border: none;
        border-bottom: 1px solid var(--eso-border, rgba(155,115,38,0.50));
        color: var(--eso-gold, #c9a84c);
        font-family: 'Cinzel', serif;
        font-size: 11px;
        letter-spacing: 1px;
        text-transform: uppercase;
        cursor: pointer;
      }
      .character-stage-toggle-meta {
        color: var(--eso-text-dim, #a08858);
        font-size: 10px;
        letter-spacing: 0.4px;
        text-transform: none;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .character-viewport {
        flex: none;
        height: 240px;
        min-height: 240px;
      }
      .character-shell.character-collapsed .character-viewport,
      .character-shell.character-collapsed .character-info {
        height: 0;
        min-height: 0;
        overflow: hidden;
        visibility: hidden;
        padding: 0;
        border: none;
      }
      .character-log-hint { display: none; }
      .character-info h2 { font-size: 10px; letter-spacing: 0.2px; }
      .xp-text { display: none; }
    }
  `]
})
export class CharacterDisplayComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;

  @Input() characterLevel: number = 20;
  @Input() characterName: string = 'Your Archetype';
  @Input() currentXP: number = 1850;
  @Input() maxXP: number = 2107;
  @Input() xpPercentage: number = 88;

  /** Emits the clicked status's id — dashboard switches to the Health panel and pre-selects it. */
  @Output() bodyStatusMarkerClicked = new EventEmitter<string>();

  @ViewChild(BodyStatusModalComponent) bodyStatusModal?: BodyStatusModalComponent;

  readonly gearSlots = GEAR_SLOTS;
  gearOpen = signal(false);
  /** Compact summary on phones so tab content is reachable without scrolling past the model. */
  stageCollapsed = signal(isMobileLayout());
  private stopMobileWatch?: () => void;
  private destroyed = false;

  floatingTexts: Array<{ text: string; x: number; y: number; size: string; id: number }> = [];
  /** Signal so marker positions painted from the render loop update under zoneless change detection. */
  bodyStatusMarkers = signal<Array<{ id: string; xPct: number; yPct: number; color: string; name: string; severity: string }>>([]);
  private markerLayoutKey = '';
  private textIdCounter = 0;
  private modelLoaded = false;
  private currentAnimation: string | null = null;
  private pendingAnimation: { name: string; loop: boolean } | null = null;
  private resizeObserver!: ResizeObserver;
  private boundHandleXPText!: EventListener;
  private boundHandlePlayAnimation!: EventListener;
  private boundRecomputeMarkers!: () => void;
  private activeBodyStatuses: BodyStatus[] = [];
  private bodyStatusSubscription: Subscription | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private pointerSession: { id: number; x: number; y: number; lastX: number; lastY: number; moved: boolean; touch: boolean } | null = null;
  /** Set when a touch turns into a page scroll, so pointerup does not log a tap. */
  private ignoredPointerId: number | null = null;
  private readonly onCanvasWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const delta = Math.max(-1, Math.min(1, event.deltaY / 100));
    this.threeService.dolly(delta * 0.45);
  };

  constructor(
    private threeService: ThreeCharacterService,
    private actionTracker: ActionTrackerService,
    private bodyStatusService: BodyStatusService,
    private gearService: GearService,
  ) {}

  ngOnInit(): void {
    this.boundHandleXPText = this.handleXPText.bind(this) as EventListener;
    this.boundHandlePlayAnimation = this.handlePlayAnimation.bind(this) as EventListener;
    window.addEventListener('xp-text', this.boundHandleXPText);
    window.addEventListener('play-animation', this.boundHandlePlayAnimation);
    this.stopMobileWatch = watchMobileLayout((mobile) => this.stageCollapsed.set(mobile));

    this.bodyStatusSubscription = this.bodyStatusService.getStatuses().subscribe(() => {
      this.activeBodyStatuses = this.bodyStatusService.getActiveStatuses();
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    this.canvasEl = canvas;
    canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    this.threeService.initScene(canvas);

    // ResizeObserver fires immediately on first observe (fixes init-time mismatch)
    // and on every subsequent container resize — no window.resize needed
    this.resizeObserver = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        this.threeService.onWindowResize(Math.round(width), Math.round(height));
      }
    });
    this.resizeObserver.observe(canvas);

    const modelPath = this.getModelPathForLevel(this.characterLevel);
    const loadModel = (path: string): Promise<void> =>
      this.threeService.loadCharacter(path).then(async () => {
        if (this.destroyed) return;
        const root = this.threeService.getCharacterRoot();
        if (root) {
          try {
            await this.gearService.mount(root, this.characterLevel);
          } catch (error) {
            console.warn('[Gear] Could not attach armor', error);
          }
        }
        if (this.destroyed) return;
        this.modelLoaded = true;
        canvas.setAttribute('data-model-state', 'ready');
        this.threeService.animate();
        // Replay whatever animation was requested (e.g. by clicking the ACM
        // tab) while the model was still loading, instead of dropping it and
        // leaving the character on a mismatched/default animation.
        if (this.pendingAnimation) {
          const { name, loop } = this.pendingAnimation;
          this.pendingAnimation = null;
          this.threeService.playAnimation(name, loop);
          if (loop) this.currentAnimation = name;
        } else {
          this.threeService.playAnimation('idle', true); // ensure idle on every model load
        }

        // Recompute body-status marker screen positions every render-loop tick —
        // the character moves (animation, resize, camera fx) so a fixed % would drift.
        this.boundRecomputeMarkers = this.recomputeBodyStatusMarkers.bind(this);
        this.threeService.onFrame(this.boundRecomputeMarkers);
      }).catch(() => {
        if (path !== 'assets/models/paladin-novice.glb') {
          console.warn(`Model not found: ${path} — falling back to paladin-novice.glb`);
          return loadModel('assets/models/paladin-novice.glb');
        }
        console.error('ALL model loads failed. Character stage stays empty.');
        this.threeService.animate();
        return Promise.resolve();
      });
    loadModel(modelPath);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.gearService.destroy();
    this.canvasEl?.removeEventListener('wheel', this.onCanvasWheel);
    this.resizeObserver?.disconnect();
    if (this.boundRecomputeMarkers) this.threeService.offFrame(this.boundRecomputeMarkers);
    this.bodyStatusSubscription?.unsubscribe();
    this.threeService.dispose();
    window.removeEventListener('xp-text', this.boundHandleXPText);
    window.removeEventListener('play-animation', this.boundHandlePlayAnimation);
    this.stopMobileWatch?.();
  }

  toggleStage(): void {
    this.stageCollapsed.update((collapsed) => !collapsed);
  }

  /** Recomputes screen-space marker positions for all active body statuses (called once per render-loop tick). */
  private recomputeBodyStatusMarkers(): void {
    if (this.activeBodyStatuses.length === 0) {
      if (this.bodyStatusMarkers().length > 0) {
        this.markerLayoutKey = '';
        this.bodyStatusMarkers.set([]);
      }
      return;
    }

    const markers: Array<{ id: string; xPct: number; yPct: number; color: string; name: string; severity: string }> = [];
    for (const status of this.activeBodyStatuses) {
      const pos = this.threeService.getBodyPartScreenPosition(status.bodyPart);
      if (!pos) continue;
      markers.push({
        id: status.id,
        xPct: pos.xPct,
        yPct: pos.yPct,
        color: status.color,
        name: status.name,
        severity: status.severity,
      });
    }
    const layoutKey = markers
      .map(marker => `${marker.id}:${marker.xPct.toFixed(1)}:${marker.yPct.toFixed(1)}:${marker.color}`)
      .join('|');
    if (layoutKey === this.markerLayoutKey) return;
    this.markerLayoutKey = layoutKey;
    this.bodyStatusMarkers.set(markers);
  }

  trackMarker(_index: number, marker: { id: string }): string {
    return marker.id;
  }

  /** Clicking a marker jumps to the Health panel and pre-selects that status there. */
  onMarkerClick(marker: { id: string }, event?: Event): void {
    event?.stopPropagation();
    this.bodyStatusMarkerClicked.emit(marker.id);
  }

  onCanvasPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const touch = event.pointerType === 'touch';
    this.pointerSession = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      touch,
    };
    // Capturing a touch blocks the browser from scrolling the page.
    if (!touch) (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
  }

  onCanvasPointerMove(event: PointerEvent): void {
    const session = this.pointerSession;
    if (!session || event.pointerId !== session.id) return;
    const totalX = event.clientX - session.x;
    const totalY = event.clientY - session.y;
    // A vertical swipe on the pinned portrait scrolls the page instead of orbiting.
    if (session.touch && !session.moved && Math.abs(totalY) > Math.abs(totalX) && Math.abs(totalY) > 8) {
      this.ignoredPointerId = session.id;
      this.pointerSession = null;
      return;
    }
    const dx = event.clientX - session.lastX;
    const dy = event.clientY - session.lastY;
    if (Math.hypot(totalX, totalY) > 6) session.moved = true;
    if (session.moved) this.threeService.orbitBy(-dx * 0.008, dy * 0.005);
    session.lastX = event.clientX;
    session.lastY = event.clientY;
  }

  onCanvasPointerUp(event: PointerEvent): void {
    if (this.ignoredPointerId === event.pointerId) {
      this.ignoredPointerId = null;
      return;
    }
    const session = this.pointerSession;
    if (!session || event.pointerId !== session.id) return;
    this.pointerSession = null;
    if (session.moved) return;
    this.logTappedBodyPart(event);
  }

  onCanvasPointerCancel(event: PointerEvent): void {
    if (this.pointerSession?.id === event.pointerId) this.pointerSession = null;
  }

  zoomIn(): void { this.threeService.dolly(-0.4); }
  zoomOut(): void { this.threeService.dolly(0.4); }
  resetCamera(): void { this.threeService.resetView(); }

  toggleGearPanel(): void {
    this.gearOpen.update((open) => !open);
  }

  gearLabel(slot: GearSlot): string {
    return GEAR_SLOT_LABEL[slot];
  }

  isGearOn(slot: GearSlot): boolean {
    return this.gearService.isEquipped(slot);
  }

  onGearSlot(slot: GearSlot, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    void this.gearService.setSlot(slot, checked, this.characterLevel);
  }

  /** A click (not a drag) on the model opens the add-condition modal for that region. */
  logTappedBodyPart(event: { clientX: number; clientY: number; currentTarget: EventTarget | null }): void {
    const target = (event.currentTarget as HTMLElement | null) ?? this.canvasRef?.nativeElement ?? null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    const part: BodyPart | null = this.threeService.pickBodyPartFromNdc(ndcX, ndcY);
    if (!part) return;
    this.bodyStatusModal?.openCreate(part);
  }

  private getModelPathForLevel(level: number): string {
    // Only paladin-novice.glb exists — other tier models not yet deployed
    return 'assets/models/paladin-novice.glb';
  }

  private handlePlayAnimation(event: Event): void {
    const { name, loop } = (event as CustomEvent).detail;
    if (!this.modelLoaded) {
      // Remember the most recent request instead of dropping it — it gets
      // replayed as soon as the model finishes loading (see loadModel above).
      this.pendingAnimation = { name, loop: loop ?? false };
      return;
    }
    this.threeService.playAnimation(name, loop ?? false);
    if (loop) this.currentAnimation = name;
  }

  private handleXPText(event: Event): void {
    const customEvent = event as CustomEvent;
    const { text, size } = customEvent.detail;
    const id = this.textIdCounter++;
    
    this.floatingTexts.push({
      text,
      x: 50,
      y: 50,
      size,
      id
    });

    // Remove after animation completes
    setTimeout(() => {
      this.floatingTexts = this.floatingTexts.filter(t => t.id !== id);
    }, 2000);
  }

  // Action Tracking Methods - Start actions with looping animations
  startCombat(): void {
    if (!this.modelLoaded) return;

    this.actionTracker.startAction(
      'combat',
      'mma-training',
      'combat',
      'Combat drill — right hook'
    );

    this.currentAnimation = 'combat';
    this.threeService.playAnimation('combat', true);
  }

  startPrayer(): void {
    if (!this.modelLoaded) return;
    
    this.actionTracker.startAction(
      'prayer',
      'prayer',
      'Praying',
      'Complete daily devotional and prayer'
    );
    
    // Loop praying animation
    this.currentAnimation = 'Praying';
    this.threeService.playAnimation('Praying', true);
  }

  startWorkout(): void {
    if (!this.modelLoaded) return;
    
    this.actionTracker.startAction(
      'workout',
      'workout-strength',
      'Push Up',
      'Complete physical training session'
    );
    
    // Loop workout animation
    this.currentAnimation = 'Push Up';
    this.threeService.playAnimation('Push Up', true);
  }

  startCoding(): void {
    if (!this.modelLoaded) return;
    
    // Prompt user for quest (optional - can enhance later)
    const quest = prompt('Enter quest/story number (optional, e.g., IQ-8525):') || undefined;
    const target = prompt('What are you working on?') || 'Code development work';
    
    this.actionTracker.startAction(
      'coding',
      'coding-routine',
      'Typing',
      target,
      'routine',
      quest
    );
    
    // Loop coding animation
    this.currentAnimation = 'Typing';
    this.threeService.playAnimation('Typing', true);
  }

  startLab(): void {
    if (!this.modelLoaded) return;
    
    const quest = prompt('Enter quest/story number (optional):') || undefined;
    const target = prompt('Lab investigation target?') || 'Security lab investigation';
    
    this.actionTracker.startAction(
      'lab',
      'htb-medium',
      'Victory',
      target,
      'moderate',
      quest
    );
    
    // Loop lab animation (or Idle while investigating)
    this.currentAnimation = 'Thinking';
    this.threeService.playAnimation('Thinking', true);
  }

  startProtein(): void {
    if (!this.modelLoaded) return;
    
    this.actionTracker.startAction(
      'meal',
      'protein',
      'Eating',
      'Consume trackable protein (0.64g/lb target)'
    );
    
    // Loop eating animation
    this.currentAnimation = 'Eating';
    this.threeService.playAnimation('Eating', true);
  }

  // Action Completion Handler
  handleActionCompleted(action: ActiveAction): void {
    console.log('[CharacterDisplay] Action completed:', action);

    // Stop looping animation
    this.stopLoopingAnimation();

    // Trigger XP gain effect
    const xpGained = action.xpCalculated?.pendingXP ?? 0;
    this.threeService.triggerXPGain(xpGained);

    // Update XP bar
    const prevXP = this.currentXP;
    this.currentXP += xpGained;
    this.xpPercentage = Math.round((this.currentXP / this.maxXP) * 100);

    // Level-up check — if XP crosses max, trigger ESO celebration
    if (prevXP < this.maxXP && this.currentXP >= this.maxXP) {
      this.characterLevel++;
      this.currentXP = this.currentXP - this.maxXP;
      this.maxXP = Math.round(this.maxXP * 1.15); // 15% XP increase per level
      this.xpPercentage = Math.round((this.currentXP / this.maxXP) * 100);
      this.threeService.triggerLevelUp();
    } else {
      this.threeService.playAnimation('idle', true);
    }
  }

  handleActionFailed(): void {
    console.log('[CharacterDisplay] Action failed');
    
    // Stop looping animation
    this.stopLoopingAnimation();
    
    // Play failure animation (or just return to idle)
    this.threeService.playAnimation('Defeated', false);
  }

  handleActionCancelled(): void {
    console.log('[CharacterDisplay] Action cancelled');
    
    // Stop looping animation
    this.stopLoopingAnimation();
  }

  private stopLoopingAnimation(): void {
    if (this.currentAnimation) {
      // Return to idle
      this.threeService.playAnimation('Idle', true);
      this.currentAnimation = null;
    }
  }

  // Legacy methods (for backward compatibility - can remove later)
  onLevelUp(): void {
    this.threeService.triggerLevelUp();
  }
}
