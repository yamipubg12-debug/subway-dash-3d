import * as THREE from 'three';
import { HOVERBOARDS, LANES, PHYSICS } from './config.js';
import { ChaserEntity, ParticleSystem, RunnerEntity } from './entities.js';
import { TrackSpawner } from './spawner.js';

const COUNTDOWN_STEP_SECONDS = 0.75;

export class SubwayGame {
  constructor({ world, textures, models = null, audio, save, ui }) {
    this.world = world;
    this.textures = textures;
    this.models = models;
    this.audio = audio;
    this.save = save;
    this.ui = ui;

    this.state = 'MENU'; // MENU | PLAYING | PAUSED | COUNTDOWN | GAMEOVER
    this.speed = PHYSICS.baseSpeed;
    this.distance = 0;
    this.score = 0;
    this.runCoins = 0;

    // Player movement & physics state
    this.laneIndex = 1; // 0=Left, 1=Center, 2=Right
    this.prevLaneIndex = 1;
    this.laneQueue = [];
    this.playerX = LANES[1];
    this.playerXVel = 0;
    this.playerY = 0;
    this.playerZ = 0;
    this.velY = 0;
    this.groundY = 0;
    this.isGrounded = true;
    this.coyoteTimer = 0;
    this.isRolling = false;
    this.rollTimer = 0;
    this.queuedJump = 0;
    this.queuedRoll = 0;
    this.invulnTimer = 0;
    this._onRamp = false;

    // Crash recoil & delayed modal state (prevents barrier clipping before CAUGHT modal)
    this.crashRecoilTargetZ = 0;
    this.crashRecoilTimer = 0;
    this.pendingGameOverPayload = null;

    // Chaser / Stumble state
    this.stumbleWindowTimer = 0;
    this.introChaseTimer = 0;
    this.chaserTargetDist = 4.2;

    // Active Power-ups (remaining seconds)
    this.powerups = {
      jetpack: 0,
      magnet: 0,
      sneakers: 0,
      multiplier: 0,
      hoverboard: 0,
    };
    this.powerupMax = {
      jetpack: 1,
      magnet: 1,
      sneakers: 1,
      multiplier: 1,
      hoverboard: 1,
    };

    // Countdown state
    this.countdownTimer = 0;
    this.lastCountdownDigit = 4;

    // Reusable scratch vector to avoid per-frame allocations
    this._tmpVec = new THREE.Vector3();

    // Entities (Pixar-styled characters matching user concept art + GLB Yutani)
    this.runner = new RunnerEntity(this.save.data.equippedCharacter, this.save.data.equippedBoard, this.models, this.textures);
    this.world.scene.add(this.runner.group);

    this.chaser = new ChaserEntity(this.models, this.textures);
    this.world.scene.add(this.chaser.group);

    this.spawner = new TrackSpawner(this.world.scene, this.textures);
    this.particles = new ParticleSystem(this.world.scene);

    // Input & lifecycle listeners
    this._listeners = [];
    this._bindInputs();

    // Animation Loop
    this._lastTime = performance.now();
    this._raf = requestAnimationFrame((t) => this._loop(t));
  }

  _addListener(target, event, handler, options) {
    target.addEventListener(event, handler, options);
    this._listeners.push({ target, event, handler, options });
  }

  dispose() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
    for (const { target, event, handler, options } of this._listeners) {
      target.removeEventListener(event, handler, options);
    }
    this._listeners = [];
    this.audio.dispose?.();
    this.world.dispose?.();
  }

  refreshAppearance() {
    this.runner.setCharacter(this.save.data.equippedCharacter, this.save.data.equippedBoard);
  }

  getEquippedBoardDef() {
    return HOVERBOARDS.find((b) => b.id === this.save.data.equippedBoard) || HOVERBOARDS[0];
  }

  _resetPlayerState() {
    this.laneIndex = 1;
    this.prevLaneIndex = 1;
    this.laneQueue = [];
    this.playerX = LANES[1];
    this.playerXVel = 0;
    this.playerY = 0;
    this.playerZ = 0;
    this.velY = 0;
    this.groundY = 0;
    this.isGrounded = true;
    this.coyoteTimer = 0;
    this.isRolling = false;
    this.rollTimer = 0;
    this.queuedJump = 0;
    this.queuedRoll = 0;
    this.invulnTimer = 0;
    this._onRamp = false;

    this.crashRecoilTargetZ = 0;
    this.crashRecoilTimer = 0;
    this.pendingGameOverPayload = null;

    this.stumbleWindowTimer = 0;
    this.introChaseTimer = 0;
    this.countdownTimer = 0;
    this.lastCountdownDigit = 4;
    this.runner.stumbleTimer = 0;
    this.world.shakeTime = 0;
    this.world.shakeIntensity = 0;

    for (const k of Object.keys(this.powerups)) {
      this.powerups[k] = 0;
      this.powerupMax[k] = 1;
    }
  }

  startRun() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    this.audio.resume();
    this.audio.unlock();
    this.audio.playWhistle();
    this.audio.startMusic();

    this._resetPlayerState();

    this.state = 'PLAYING';
    this.speed = PHYSICS.baseSpeed;
    this.distance = 0;
    this.score = 0;
    this.runCoins = 0;

    // Inspector & Bulldog start flanking further back so they NEVER cover Jake from the camera view
    this.introChaseTimer = 3.2;
    this.chaser.distanceBehind = 4.2;
    this.chaser.group.position.set(0, 0, 4.2);
    this.chaser.guard.position.x = -1.45;
    this.chaser.guardShadow.position.x = -1.45;
    this.chaser.dog.position.x = 1.45;
    this.chaser.dogShadow.position.x = 1.45;
    this.chaserTargetDist = 4.2;

    this.spawner.reset();
    this.particles.clear();
    this.world.resetCycle();
    this.runner.group.position.set(0, 0, 0);
    this._lastTime = performance.now();
    this.ui.showPlaying(this.save.data.hoverboardCount);
  }

  pause() {
    if (this.state !== 'PLAYING' && this.state !== 'COUNTDOWN') return;
    this.state = 'PAUSED';
    this.countdownTimer = 0;
    this.lastCountdownDigit = 4;
    this.audio.stopMusic();
    this.ui.hideCountdown();
    this.ui.showPause(Math.floor(this.score), this.runCoins);
  }

  resumeWithCountdown() {
    if (this.state !== 'PAUSED') return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.audio.resume();
    this.state = 'COUNTDOWN';
    this.countdownTimer = COUNTDOWN_STEP_SECONDS * 3;
    this.lastCountdownDigit = 4;
    this._lastTime = performance.now();
    this.ui.hidePause();
  }

  returnToMenu() {
    this.state = 'MENU';
    this.audio.stopMusic();
    this._resetPlayerState();
    this.spawner.reset();
    this.particles.clear();
    this.world.resetCycle();
    this.runner.group.position.set(0, 0, 0);
    this.chaser.distanceBehind = 4.2;
    this.chaser.group.position.set(0, 0, 4.2);
    this.chaser.guard.position.x = -1.45;
    this.chaser.guardShadow.position.x = -1.45;
    this.chaser.dog.position.x = 1.45;
    this.chaser.dogShadow.position.x = 1.45;
    this.chaserTargetDist = 4.2;
    this.ui.hideCountdown();
    this.ui.showMenu();
  }

  // --- Controls ---
  _queueLaneDir(dir) {
    if (this.state !== 'PLAYING') return;
    const distToTarget = Math.abs(this.playerX - LANES[this.laneIndex]);
    if (distToTarget < 1.35) {
      const next = THREE.MathUtils.clamp(this.laneIndex + dir, 0, 2);
      if (next !== this.laneIndex) {
        this.prevLaneIndex = this.laneIndex;
        this.laneIndex = next;
        this.audio.playLaneSwitch();
      }
    } else if (this.laneQueue.length < 2) {
      this.laneQueue.push(dir);
    }
  }

  moveLeft() {
    this._queueLaneDir(-1);
  }

  moveRight() {
    this._queueLaneDir(1);
  }

  jump() {
    if (this.state !== 'PLAYING') return;
    if (this.powerups.jetpack > 0) return;
    if (this.isGrounded || this.coyoteTimer > 0) {
      this._executeJump();
    } else {
      // Buffer jump slightly before landing
      this.queuedJump = 0.2;
    }
  }

  _executeJump() {
    this.isRolling = false;
    this.rollTimer = 0;
    this.isGrounded = false;
    this.coyoteTimer = 0;
    this._onRamp = false;
    const hasSneakers = this.powerups.sneakers > 0;
    const boardBonus = this.powerups.hoverboard > 0 && this.getEquippedBoardDef().perk === 'jump' ? 1.18 : 1.0;
    const baseVel = hasSneakers ? PHYSICS.superJumpVelocity : PHYSICS.jumpVelocity;
    this.velY = baseVel * boardBonus;
    this.audio.playJump(hasSneakers);
  }

  roll() {
    if (this.state !== 'PLAYING') return;
    if (this.powerups.jetpack > 0) return;
    if (!this.isGrounded) {
      // Fast slam down into roll!
      this.velY = PHYSICS.fastDropVelocity;
      this.queuedRoll = 0.25;
      this.audio.playRoll();
    } else {
      this.isRolling = true;
      this.rollTimer = PHYSICS.rollDuration;
      this.audio.playRoll();
    }
  }

  activateHoverboard() {
    if (this.state !== 'PLAYING') return;
    if (this.powerups.hoverboard > 0 || this.powerups.jetpack > 0) return;
    if (!this.save.useHoverboard()) {
      this.ui.showToast('NO BOARDS LEFT — VISIT SHOP!');
      return;
    }
    const boardDef = this.getEquippedBoardDef();
    const dur = PHYSICS.hoverboardDuration + (boardDef.perk === 'duration' ? 6 : 0);
    this.powerups.hoverboard = dur;
    this.powerupMax.hoverboard = dur;
    this.audio.playHoverboardActivate();
    this.particles.spawnShockwave(this.runner.group.position, 0x38bdf8);
    this.ui.showToast(`${boardDef.name.toUpperCase()} ACTIVE!`);
    this.ui.updateHoverboardButton(this.save.data.hoverboardCount, true);
  }

  cycleTimePhase() {
    const phase = this.world.cyclePhaseManual();
    this.ui.showToast(`${phase} MODE`);
  }

  _bindInputs() {
    this._addListener(window, 'keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;
      if (e.code === 'KeyM') {
        this.ui.toggleMute();
        return;
      }
      if (e.code === 'KeyT' && this.state === 'PLAYING') {
        this.audio.playClick();
        this.cycleTimePhase();
        return;
      }
      if (e.code === 'Escape' && this.ui.isShopOpen()) {
        e.preventDefault();
        this.audio.playClick();
        this.ui.closeShop();
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') this.pause();
        else if (this.state === 'PAUSED') this.resumeWithCountdown();
        return;
      }
      if ((this.state === 'MENU' || (this.state === 'GAMEOVER' && !this.pendingGameOverPayload)) && (e.code === 'Space' || e.code === 'Enter')) {
        if (!this.ui.isShopOpen()) {
          e.preventDefault();
          this.startRun();
        }
        return;
      }
      if (this.state !== 'PLAYING') return;

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.moveLeft();
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.moveRight();
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.jump();
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.roll();
      else if (e.code === 'Space') this.activateHoverboard();
    });

    // Auto-pause & suspend audio on tab hide / window blur (prevents unfair crashes & dt spikes)
    this._addListener(document, 'visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
          this.pause();
        }
        this.audio.suspend();
      } else {
        this._lastTime = performance.now();
        this.audio.resume();
      }
    });

    this._addListener(window, 'blur', () => {
      if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
        this.pause();
      }
    });

    this._addListener(window, 'focus', () => {
      this._lastTime = performance.now();
    });

    // Mobile Touch Swipe + True Double-Tap Hoverboard (swipes never trigger accidental boards)
    let activeTouchId = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let swipeHandled = false;
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    const viewport = document.getElementById('canvas-container');

    this._addListener(
      viewport,
      'touchstart',
      (e) => {
        if (this.state !== 'PLAYING' || activeTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        activeTouchId = t.identifier;
        touchStartX = t.clientX;
        touchStartY = t.clientY;
        touchStartTime = performance.now();
        swipeHandled = false;
      },
      { passive: true }
    );

    this._addListener(
      viewport,
      'touchmove',
      (e) => {
        if (this.state !== 'PLAYING' || swipeHandled || activeTouchId === null) return;
        let t = null;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === activeTouchId) {
            t = e.changedTouches[i];
            break;
          }
        }
        if (!t) return;
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        const thresh = 26;
        if (Math.abs(dx) > thresh || Math.abs(dy) > thresh) {
          swipeHandled = true;
          lastTapTime = 0; // Swiping invalidates any pending tap sequence
          if (Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) this.moveLeft();
            else this.moveRight();
          } else {
            if (dy < 0) this.jump();
            else this.roll();
          }
        }
      },
      { passive: true }
    );

    const endTouch = (e, cancelled) => {
      if (activeTouchId === null) return;
      let t = null;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === activeTouchId) {
          t = e.changedTouches[i];
          break;
        }
      }
      if (!t) return;
      activeTouchId = null;

      if (cancelled || swipeHandled || this.state !== 'PLAYING') return;
      const now = performance.now();
      const tapDuration = now - touchStartTime;
      if (tapDuration > 260) return;

      const tapDistSq = (t.clientX - lastTapX) ** 2 + (t.clientY - lastTapY) ** 2;
      if (now - lastTapTime < 300 && tapDistSq < 56 * 56) {
        this.activateHoverboard();
        lastTapTime = 0;
      } else {
        lastTapTime = now;
        lastTapX = t.clientX;
        lastTapY = t.clientY;
      }
    };

    this._addListener(viewport, 'touchend', (e) => endTouch(e, false), { passive: true });
    this._addListener(viewport, 'touchcancel', (e) => endTouch(e, true), { passive: true });
  }

  // --- Main Loop ---
  _loop(now) {
    this._raf = requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
    this._lastTime = now;

    if (this.state === 'PAUSED') {
      this.world.render();
      return;
    }

    if (this.state === 'COUNTDOWN') {
      this.countdownTimer -= dt;
      const digit = Math.ceil(this.countdownTimer / COUNTDOWN_STEP_SECONDS);
      if (digit !== this.lastCountdownDigit && digit >= 1 && digit <= 3) {
        this.lastCountdownDigit = digit;
        this.audio.playCountdown(digit);
        this.ui.showCountdown(digit);
      }
      if (this.countdownTimer <= 0) {
        this.audio.playCountdown(0);
        this.ui.hideCountdown();
        this.state = 'PLAYING';
        this.audio.startMusic();
      }
      this.world.render();
      return;
    }

    const isPlaying = this.state === 'PLAYING';

    if (isPlaying) {
      this._updateGameplay(dt);
    } else {
      const isGameOver = this.state === 'GAMEOVER';
      if (isGameOver) {
        // Smooth snap-back recoil so Jake cleanly separates in front of the barrier before CAUGHT modal
        this.playerZ = THREE.MathUtils.lerp(this.playerZ, this.crashRecoilTargetZ, 1 - Math.exp(-16 * dt));
        this.runner.group.position.set(this.playerX, this.playerY, this.playerZ);

        if (this.pendingGameOverPayload) {
          this.crashRecoilTimer -= dt;
          if (this.crashRecoilTimer <= 0) {
            const payload = this.pendingGameOverPayload;
            this.pendingGameOverPayload = null;
            this.ui.showGameOver(payload);
          }
        }
      }

      // Idle animated world in Menu / Crash-recoil framed world in GameOver
      this.world.update(dt, 0, this.runner.group.position, false, false, this.distance, isGameOver);
      this.runner.updateAnimation(dt, {
        isPlaying: false,
        isCrashed: isGameOver,
        speed: 0,
        isGrounded: true,
        isRolling: false,
        isJetpack: false,
        hasHoverboard: false,
        hasSneakers: false,
        hasMagnet: false,
        laneVelocity: 0,
        groundY: isGameOver ? this.groundY : 0,
        playerY: isGameOver ? this.playerY : 0,
      });
      if (isGameOver) {
        this.chaser.update(dt, this.playerX, this.playerY, this.chaserTargetDist, 0, false);
      } else {
        this.chaser.update(dt, 0, 0, 4.2, 0, false);
      }
      this.particles.update(dt);
    }

    this.world.render();
  }

  _updateGameplay(dt) {
    // 1. Speed & Score Progression
    const wasJetpack = this.powerups.jetpack > 0;
    this.speed = Math.min(PHYSICS.maxSpeed, this.speed + PHYSICS.accelPerSecond * dt);

    // 2. Timers (Power-ups, Roll, Input Buffers, Invulnerability, Intro Chase, Stumble)
    for (const k of Object.keys(this.powerups)) {
      if (this.powerups[k] > 0) {
        this.powerups[k] = Math.max(0, this.powerups[k] - dt);
        if (k === 'hoverboard' && this.powerups[k] === 0) {
          this.ui.updateHoverboardButton(this.save.data.hoverboardCount, false);
        }
      }
    }

    const isJetpack = this.powerups.jetpack > 0;
    // Grant safe landing grace when Jetpack expires so player never drops straight into an obstacle
    if (wasJetpack && !isJetpack) {
      this.invulnTimer = Math.max(this.invulnTimer, 1.35);
      this.spawner.clearObstaclesAhead(28);
    }

    const effectiveSpeed = isJetpack ? Math.min(PHYSICS.maxSpeed + 8, this.speed * 1.28) : this.speed;
    this.audio.setTempoFromSpeed(effectiveSpeed);

    this.distance += effectiveSpeed * dt;
    const baseMult = 1 + (this.powerups.hoverboard > 0 && this.getEquippedBoardDef().perk === 'score' ? 1 : 0);
    const totalMult = baseMult * (this.powerups.multiplier > 0 ? 2 : 1);
    this.score += effectiveSpeed * dt * 1.15 * totalMult;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.queuedJump > 0) this.queuedJump = Math.max(0, this.queuedJump - dt);
    if (this.queuedRoll > 0) this.queuedRoll = Math.max(0, this.queuedRoll - dt);

    if (this.isRolling) {
      this.rollTimer -= dt;
      if (this.rollTimer <= 0) this.isRolling = false;
    }

    if (this.introChaseTimer > 0) {
      this.introChaseTimer = Math.max(0, this.introChaseTimer - dt);
      if (this.introChaseTimer === 0 && this.stumbleWindowTimer <= 0) {
        this.chaserTargetDist = 11.5;
      }
    }

    if (this.stumbleWindowTimer > 0) {
      this.stumbleWindowTimer = Math.max(0, this.stumbleWindowTimer - dt);
      this.chaserTargetDist = 3.6;
      if (this.stumbleWindowTimer === 0 && this.introChaseTimer <= 0) {
        this.chaserTargetDist = 11.5;
      }
    }

    // 3. Horizontal Lane Movement (Exact critically-damped spring + queued rapid swipes)
    const targetX = LANES[this.laneIndex];
    const omega = 17.5;
    const dispX = this.playerX - targetX;
    const expDecay = Math.exp(-omega * dt);
    const tempVel = (this.playerXVel + omega * dispX) * dt;
    this.playerXVel = (this.playerXVel - omega * tempVel) * expDecay;
    this.playerX = targetX + (dispX + tempVel) * expDecay;
    const laneVelocity = this.playerXVel;

    if (this.laneQueue.length > 0 && Math.abs(targetX - this.playerX) < 0.75) {
      const nextDir = this.laneQueue.shift();
      const nextLane = THREE.MathUtils.clamp(this.laneIndex + nextDir, 0, 2);
      if (nextLane !== this.laneIndex) {
        this.prevLaneIndex = this.laneIndex;
        this.laneIndex = nextLane;
        this.audio.playLaneSwitch();
      }
    }

    // 4. Advance World & Spawner
    this.world.update(dt, effectiveSpeed, this.runner.group.position, isJetpack, true, this.distance);
    this.spawner.update(dt, effectiveSpeed, this.world.nightFactor, isJetpack);

    // 5. Compute Ground Support (Track / Ramp / Train Roof)
    const wasGrounded = this.isGrounded;
    const supportInfo = this._computeSupportHeight(this.playerX, this.playerY);
    this.groundY = supportInfo.height;
    this._onRamp = supportInfo.onRamp;

    // 6. Vertical Physics + Coyote Time
    if (isJetpack) {
      this.playerY = THREE.MathUtils.lerp(this.playerY, PHYSICS.jetpackHeight, 1 - Math.exp(-7 * dt));
      this.velY = 0;
      this.isGrounded = false;
      this.coyoteTimer = 0;
      this.isRolling = false;
      if (Math.random() < 0.55) {
        this._tmpVec.set(this.playerX, this.playerY + 0.6, 0.55);
        this.particles.burst(this._tmpVec, Math.random() > 0.4 ? 0xff9800 : 0xffeb3b, 1, 2.5);
      }
    } else {
      if (this.velY > 0 || this.playerY > this.groundY + 0.01) {
        if (wasGrounded && this.velY <= 0) this.coyoteTimer = 0.11;
        else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);

        this.velY += PHYSICS.gravity * dt;
        this.playerY += this.velY * dt;

        // Only land when descending (velY <= 0) so rising Super Jumps never snap onto roofs!
        if (this.velY <= 0 && this.playerY <= this.groundY) {
          this.playerY = this.groundY;
          this.velY = 0;
          this.isGrounded = true;
          this.coyoteTimer = 0;
          if (this.queuedRoll > 0) {
            this.queuedRoll = 0;
            this.isRolling = true;
            this.rollTimer = PHYSICS.rollDuration;
          } else if (this.queuedJump > 0) {
            this.queuedJump = 0;
            this._executeJump();
          }
        } else {
          this.isGrounded = false;
        }
      } else {
        this.playerY = this.groundY;
        this.velY = 0;
        this.isGrounded = true;
        this.coyoteTimer = 0.11;
        if (this.queuedJump > 0) {
          this.queuedJump = 0;
          this._executeJump();
        }
      }
    }

    this.runner.group.position.set(this.playerX, this.playerY, 0);

    // 7. Collisions (Coins, Power-ups, Obstacles)
    this._checkCoins(dt, totalMult);
    this._checkPowerups();
    if (!isJetpack && this.invulnTimer <= 0) {
      this._checkObstacles();
    }

    // 8. Update Animations & Particles
    this.runner.updateAnimation(dt, {
      isPlaying: true,
      speed: effectiveSpeed,
      isGrounded: this.isGrounded,
      isRolling: this.isRolling,
      isJetpack,
      hasHoverboard: this.powerups.hoverboard > 0,
      hasSneakers: this.powerups.sneakers > 0,
      hasMagnet: this.powerups.magnet > 0,
      laneVelocity,
      groundY: this.groundY,
      playerY: this.playerY,
    });

    this.chaser.update(dt, this.playerX, this.playerY, this.chaserTargetDist, effectiveSpeed, true);
    this.particles.update(dt);

    // 9. Update HUD
    this.ui.updateHud({
      score: Math.floor(this.score),
      coins: this.runCoins,
      mult: totalMult,
      phase: this.world.currentPhaseName,
      powerups: this.powerups,
      powerupMax: this.powerupMax,
    });
  }

  _computeSupportHeight(px, py) {
    let support = 0;
    let onRamp = false;

    for (const o of this.spawner.obstacles) {
      if (o.type !== 'train') continue;
      if (Math.abs(px - o.x) > o.halfWidth + 0.35) continue;

      const frontZ = o.z + o.halfLen;
      const backZ = o.z - o.halfLen;

      // On climbable ramp attached to +Z front
      if (o.hasRamp) {
        const rampStartZ = frontZ + o.rampLength;
        if (0 <= rampStartZ + 0.5 && 0 >= frontZ - 0.5) {
          const t = THREE.MathUtils.clamp(rampStartZ / o.rampLength, 0, 1);
          const rampY = t * o.height;
          // Generous vertical tolerance handles max speed (56 m/s) at 20fps without clipping through ramps
          const climbTol = this._onRamp ? 1.8 : 1.45;
          if (py >= rampY - climbTol) {
            if (rampY >= support) {
              support = rampY;
              onRamp = true;
            }
          }
        }
      }

      // On top of train roof
      if (0 <= frontZ + 0.48 && 0 >= backZ - 0.45) {
        if (py >= o.height - 0.65) {
          if (o.height >= support) {
            support = o.height;
            onRamp = false;
          }
        }
      }
    }

    return { height: support, onRamp };
  }

  _checkCoins(dt, totalMult) {
    const magnetOn = this.powerups.magnet > 0;
    const px = this.playerX;
    const py = this.playerY + (this.isRolling ? 0.55 : 1.0);
    const pullXY = 1 - Math.exp(-14 * dt);
    const pullZ = 1 - Math.exp(-12 * dt);

    for (let i = this.spawner.coins.length - 1; i >= 0; i--) {
      const c = this.spawner.coins[i];
      if (magnetOn && c.z > -16 && c.z < 5) {
        c.x = THREE.MathUtils.lerp(c.x, px, pullXY);
        c.y = THREE.MathUtils.lerp(c.y, py, pullXY);
        c.z = THREE.MathUtils.lerp(c.z, 0, pullZ);
      }

      const dx = c.x - px;
      const dy = c.y - py;
      const dz = c.z;
      if (dx * dx + dy * dy + dz * dz < 1.55 * 1.55) {
        this.runCoins += 1;
        this.score += 15 * totalMult;
        this.audio.playCoin();
        this._tmpVec.set(c.x, c.y, c.z);
        this.particles.burst(this._tmpVec, 0xffd43b, 5, 5);
        this.spawner.removeCoinAt(i);
      }
    }

    this.spawner.syncCoinInstances();
  }

  _checkPowerups() {
    const px = this.playerX;
    const py = this.playerY + 1.0;

    for (let i = this.spawner.powerups.length - 1; i >= 0; i--) {
      const p = this.spawner.powerups[i];
      const dx = p.x - px;
      const dy = p.y - py;
      const dz = p.z;
      if (dx * dx + dy * dy + dz * dz < 1.75 * 1.75) {
        this._collectPowerup(p.type, p.mesh.position);
        this.spawner.removePowerupAt(i);
      }
    }
  }

  _collectPowerup(type, pos) {
    this.audio.playPowerup();
    this.particles.burst(pos, 0x38bdf8, 12, 8);

    if (type === 'hoverboard') {
      this.save.addHoverboards(1);
      this.ui.updateHoverboardButton(this.save.data.hoverboardCount, this.powerups.hoverboard > 0);
      this.ui.showToast('+1 HOVERBOARD!');
      return;
    }

    const dur = this.save.getPowerupDuration(type);
    this.powerups[type] = dur;
    this.powerupMax[type] = dur;

    const labels = {
      jetpack: 'JETPACK LAUNCH!',
      magnet: 'COIN MAGNET!',
      sneakers: 'SUPER SNEAKERS!',
      multiplier: '2X SCORE MULTIPLIER!',
    };
    this.ui.showToast(labels[type] || 'POWER UP!');
  }

  _getSafeBounceLane(obstacleLane, px, obstacleX) {
    if (this.prevLaneIndex !== obstacleLane) {
      return this.prevLaneIndex;
    }
    return px < obstacleX ? Math.max(0, obstacleLane - 1) : Math.min(2, obstacleLane + 1);
  }

  _checkObstacles() {
    const px = this.playerX;
    const pBottom = this.playerY;
    const pTop = this.playerY + (this.isRolling ? 0.92 : 1.85);
    const pHalfW = 0.42;
    const pHalfZ = 0.42;

    for (const o of this.spawner.obstacles) {
      if (Math.abs(px - o.x) > o.halfWidth + pHalfW) continue;

      // Prevent side-swiping straight through the tall side of a solid ramp mesh
      if (o.type === 'train' && o.hasRamp) {
        const frontZ = o.z + o.halfLen;
        const rampStartZ = frontZ + o.rampLength;
        if (0 <= rampStartZ - 0.3 && 0 > frontZ) {
          const t = THREE.MathUtils.clamp(rampStartZ / o.rampLength, 0, 1);
          const rampY = t * o.height;
          if (rampY > 1.35 && pBottom < rampY - 1.45) {
            const safeLane = this._getSafeBounceLane(o.lane, px, o.x);
            this._handleStumble(true, safeLane);
            return;
          }
        }
      }

      // Swept Z overlap [prevZ - halfLen, z + halfLen] prevents high-speed barrier tunneling
      const sweepFrontZ = o.z + o.halfLen;
      const sweepBackZ = (o.prevZ ?? o.z) - o.halfLen;
      if (sweepFrontZ < -pHalfZ || sweepBackZ > pHalfZ) continue;

      if (o.type === 'train') {
        // Safely running on roof or finishing ramp climb
        if (pBottom >= o.height - 0.65) continue;

        // Side-swipe: player moving horizontally into the train side behind its front face
        const frontZ = o.z + o.halfLen;
        const isSideSwipe =
          frontZ > 1.15 &&
          (Math.abs(px - o.x) > o.halfWidth * 0.45 || this.laneIndex !== this.prevLaneIndex);
        if (isSideSwipe) {
          const safeLane = this._getSafeBounceLane(o.lane, px, o.x);
          this._handleStumble(true, safeLane);
          return;
        }
        this._handleCrash('You slammed straight into a subway train!', o);
        return;
      }

      if (o.type === 'low_barrier') {
        if (pBottom >= o.height - 0.18) continue; // Jumped cleanly over!
        // Edge brush while switching lanes -> stumble
        if (Math.abs(px - o.x) > o.halfWidth * 0.72) {
          this._handleStumble(false);
          return;
        }
        this._handleCrash('You tripped over a track barrier!', o);
        return;
      }

      if (o.type === 'high_barrier') {
        if (pTop <= o.minY + 0.12 || pBottom >= o.height - 0.2) continue; // Rolled under or jumped way over!
        if (Math.abs(px - o.x) > o.halfWidth * 0.78) {
          const safeLane = this._getSafeBounceLane(o.lane, px, o.x);
          this._handleStumble(true, safeLane);
          return;
        }
        this._handleCrash('You ran into an overhead signal barrier!', o);
        return;
      }
    }
  }

  _handleStumble(bounceBack, bounceLane = this.prevLaneIndex) {
    if (bounceBack) {
      this.laneIndex = bounceLane;
      this.prevLaneIndex = bounceLane;
      this.laneQueue = [];
      this.playerXVel *= -0.35;
    }

    // If guard is ALREADY right behind you -> caught!
    if (this.stumbleWindowTimer > 0) {
      if (this.powerups.hoverboard > 0) {
        this._triggerHoverboardShield();
        return;
      }
      this._handleCrash('You stumbled twice and the inspector caught you!');
      return;
    }

    this.stumbleWindowTimer = PHYSICS.stumbleWindow;
    this.invulnTimer = 0.55;
    this.runner.stumbleTimer = 0.55;
    this.chaserTargetDist = 3.6;
    this.audio.playStumble();
    this.world.triggerShake(0.45, 0.32);
    this.ui.flashScreen('hit');
    this.ui.showToast('STUMBLE! WATCH OUT!');
  }

  _triggerHoverboardShield() {
    this.powerups.hoverboard = 0;
    this.invulnTimer = 1.15;
    this.stumbleWindowTimer = 0;
    this.introChaseTimer = 0;
    this.chaserTargetDist = 11.5;
    this.audio.playHoverboardBreak();
    this.world.triggerShake(0.65, 0.35);
    this.particles.spawnShockwave(this.runner.group.position, 0xffca28);
    this.particles.burst(this.runner.group.position, 0xffca28, 18, 11);
    this.spawner.clearObstaclesAhead(34);
    this.ui.flashScreen('board');
    this.ui.showToast('HOVERBOARD SAVED YOU!');
    this.ui.updateHoverboardButton(this.save.data.hoverboardCount, false);
  }

  _handleCrash(reason, hitObstacle = null) {
    if (this.powerups.hoverboard > 0) {
      this._triggerHoverboardShield();
      return;
    }

    this.state = 'GAMEOVER';
    this.introChaseTimer = 0;
    this.isRolling = false;
    this.audio.stopMusic();
    this.audio.playCrash();
    this.world.triggerShake(0.85, 0.45);
    this.ui.flashScreen('hit');

    // Snap-back recoil clearance in front of the obstacle so Jake NEVER clips inside barriers or train fronts
    const safeRecoilZ = hitObstacle
      ? THREE.MathUtils.clamp(hitObstacle.z + hitObstacle.halfLen + 0.82, 0.9, 1.95)
      : 0.85;
    this.playerZ = Math.max(0.55, safeRecoilZ * 0.62);
    this.crashRecoilTargetZ = safeRecoilZ;
    this.crashRecoilTimer = 0.34;
    this.runner.group.position.set(this.playerX, this.playerY, this.playerZ);

    this.particles.burst(this.runner.group.position, 0xff4f38, 16, 9);
    // Keep Guard & Bulldog visibly flanking behind Jake during the crash recoil
    this.chaserTargetDist = safeRecoilZ + 2.55;

    const finalScore = Math.floor(this.score);
    const isNewBest = this.save.recordRun(finalScore, this.runCoins);
    this.pendingGameOverPayload = {
      score: finalScore,
      best: this.save.data.highScore,
      runCoins: this.runCoins,
      bankCoins: this.save.data.coins,
      isNewBest,
      reason,
    };
  }
}
