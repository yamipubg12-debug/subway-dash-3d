import {
  CHARACTERS,
  HOVERBOARDS,
  HOVERBOARD_PACK,
  POWERUP_META,
  UPGRADE_DEFS,
} from './config.js';

export class UIController {
  constructor({ save, audio }) {
    this.save = save;
    this.audio = audio;
    this.callbacks = {};
    this.activeShopTab = 'characters';
    this._toastTimeout = null;
    this._flashTimeout = null;

    // Cached HUD state & persistent power-up DOM nodes (avoids 60fps innerHTML churn)
    this._hudCache = { score: null, coins: null, mult: null, phase: null };
    this._powerupNodes = new Map();

    // Elements
    this.el = {
      hud: document.getElementById('hud'),
      hudScore: document.getElementById('hud-score'),
      hudCoins: document.getElementById('hud-coins'),
      hudMult: document.getElementById('hud-mult'),
      timeBadge: document.getElementById('time-badge'),
      powerupBars: document.getElementById('powerup-bars'),
      btnHoverboard: document.getElementById('btn-hoverboard'),
      hudHbCount: document.getElementById('hud-hb-count'),
      fxOverlay: document.getElementById('fx-overlay'),
      eventToast: document.getElementById('event-toast'),

      menuScreen: document.getElementById('menu-screen'),
      menuBest: document.getElementById('menu-best'),
      menuCoins: document.getElementById('menu-coins'),

      pauseScreen: document.getElementById('pause-screen'),
      pauseScore: document.getElementById('pause-score'),
      pauseCoins: document.getElementById('pause-coins'),

      countdownOverlay: document.getElementById('countdown-overlay'),
      countdownNumber: document.getElementById('countdown-number'),

      gameoverScreen: document.getElementById('gameover-screen'),
      newBestBanner: document.getElementById('new-best-banner'),
      gameoverReason: document.getElementById('gameover-reason'),
      goScore: document.getElementById('go-score'),
      goBest: document.getElementById('go-best'),
      goCoins: document.getElementById('go-coins'),
      goBank: document.getElementById('go-bank'),

      shopScreen: document.getElementById('shop-screen'),
      shopCoins: document.getElementById('shop-coins'),
      shopContent: document.getElementById('shop-content'),
    };

    this._bindButtons();
    this._syncMuteIcons();
    this.showMenu();
  }

  setCallbacks(callbacks) {
    this.callbacks = callbacks;
  }

  _bindButtons() {
    document.getElementById('btn-play').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onPlay?.();
    });

    document.getElementById('btn-shop').addEventListener('click', () => {
      this.audio.playClick();
      this.openShop();
    });

    document.getElementById('btn-shop-close').addEventListener('click', () => {
      this.audio.playClick();
      this.closeShop();
    });

    document.getElementById('btn-pause').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onPause?.();
    });

    document.getElementById('btn-resume').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onResume?.();
    });

    document.getElementById('btn-restart-pause').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.hidePause();
      this.callbacks.onPlay?.();
    });

    document.getElementById('btn-home-pause').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.hidePause();
      this.callbacks.onHome?.();
    });

    document.getElementById('btn-go-retry').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onPlay?.();
    });

    document.getElementById('btn-go-shop').addEventListener('click', () => {
      this.audio.playClick();
      this.openShop();
    });

    document.getElementById('btn-go-home').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onHome?.();
    });

    this.el.btnHoverboard.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.callbacks.onHoverboard?.();
    });

    document.getElementById('btn-mute-hud').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.toggleMute();
    });
    document.getElementById('btn-mute-menu').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.toggleMute();
    });

    this.el.timeBadge.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.audio.playClick();
      this.callbacks.onCycleTime?.();
    });

    document.querySelectorAll('.shop-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        this.activeShopTab = btn.dataset.tab;
        document.querySelectorAll('.shop-tab').forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        this.renderShop();
      });
    });
  }

  toggleMute() {
    const muted = this.save.toggleMute();
    this.audio.setMuted(muted);
    this._syncMuteIcons();
  }

  _syncMuteIcons() {
    const muted = this.save.data.muted;
    document.querySelectorAll('.sound-on').forEach((el) => el.classList.toggle('hidden', muted));
    document.querySelectorAll('.sound-off').forEach((el) => el.classList.toggle('hidden', !muted));
    const btnHud = document.getElementById('btn-mute-hud');
    const btnMenu = document.getElementById('btn-mute-menu');
    if (btnHud) btnHud.setAttribute('aria-pressed', String(muted));
    if (btnMenu) btnMenu.setAttribute('aria-pressed', String(muted));
  }

  clearPowerupBars() {
    for (const node of this._powerupNodes.values()) {
      node.pill.remove();
    }
    this._powerupNodes.clear();
    if (this.el.powerupBars.childElementCount > 0) {
      this.el.powerupBars.textContent = '';
    }
  }

  clearEffects() {
    clearTimeout(this._toastTimeout);
    clearTimeout(this._flashTimeout);
    this._toastTimeout = null;
    this._flashTimeout = null;
    this.el.eventToast.classList.add('hidden');
    this.el.fxOverlay.classList.remove('flash-hit', 'flash-board');
  }

  showMenu() {
    this.clearPowerupBars();
    this.clearEffects();
    this.el.menuBest.textContent = this.save.data.highScore.toLocaleString();
    this.el.menuCoins.textContent = this.save.data.coins.toLocaleString();
    this.el.menuScreen.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    this.el.powerupBars.classList.add('hidden');
    this.el.btnHoverboard.classList.add('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.gameoverScreen.classList.add('hidden');
    this.el.shopScreen.classList.add('hidden');
    this.el.countdownOverlay.classList.add('hidden');
  }

  showPlaying(hbCount) {
    this.clearPowerupBars();
    this.clearEffects();
    this._hudCache = { score: null, coins: null, mult: null, phase: null };
    this.el.menuScreen.classList.add('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.gameoverScreen.classList.add('hidden');
    this.el.shopScreen.classList.add('hidden');
    this.el.countdownOverlay.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.el.powerupBars.classList.remove('hidden');
    this.el.btnHoverboard.classList.remove('hidden');
    this.updateHoverboardButton(hbCount, false);
    this.updateHud({
      score: 0,
      coins: 0,
      mult: 1,
      phase: 'DAY',
      powerups: {},
      powerupMax: {},
    });
  }

  showPause(score, coins) {
    this.el.countdownOverlay.classList.add('hidden');
    this.el.pauseScore.textContent = score.toLocaleString();
    this.el.pauseCoins.textContent = coins.toLocaleString();
    this.el.pauseScreen.classList.remove('hidden');
  }

  hidePause() {
    this.el.pauseScreen.classList.add('hidden');
  }

  showCountdown(digit) {
    this.el.countdownOverlay.classList.remove('hidden');
    this.el.countdownNumber.textContent = String(digit);
    // Restart CSS pop animation
    this.el.countdownNumber.style.animation = 'none';
    void this.el.countdownNumber.offsetWidth;
    this.el.countdownNumber.style.animation = '';
  }

  hideCountdown() {
    this.el.countdownOverlay.classList.add('hidden');
  }

  showGameOver({ score, best, runCoins, bankCoins, isNewBest, reason }) {
    this.clearPowerupBars();
    this.el.hud.classList.add('hidden');
    this.el.powerupBars.classList.add('hidden');
    this.el.btnHoverboard.classList.add('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.countdownOverlay.classList.add('hidden');
    this.el.goScore.textContent = score.toLocaleString();
    this.el.goBest.textContent = best.toLocaleString();
    this.el.goCoins.textContent = `+${runCoins.toLocaleString()}`;
    this.el.goBank.textContent = bankCoins.toLocaleString();
    this.el.gameoverReason.textContent = reason;
    this.el.newBestBanner.classList.toggle('hidden', !isNewBest);
    this.el.gameoverScreen.classList.remove('hidden');
  }

  updateHoverboardButton(count, active) {
    this.el.hudHbCount.textContent = String(count);
    this.el.btnHoverboard.classList.toggle('active-board', active);
    this.el.btnHoverboard.classList.toggle('empty', count <= 0 && !active);
  }

  _createPowerupBarNode(key) {
    const meta = POWERUP_META[key];
    const pill = document.createElement('div');
    pill.className = 'pu-pill';

    const icon = document.createElement('span');
    icon.className = 'pu-icon';
    icon.textContent = meta.icon;

    const metaBox = document.createElement('div');
    metaBox.className = 'pu-meta';

    const name = document.createElement('span');
    name.className = 'pu-name';
    name.textContent = meta.label;

    const track = document.createElement('div');
    track.className = 'pu-track';

    const fill = document.createElement('div');
    fill.className = 'pu-fill';
    fill.style.background = meta.color;
    fill.style.width = '100%';

    track.appendChild(fill);
    metaBox.append(name, track);
    pill.append(icon, metaBox);

    return { pill, fill, lastWidth: '100.0%' };
  }

  updateHud({ score, coins, mult, phase, powerups, powerupMax }) {
    if (this._hudCache.score !== score) {
      this._hudCache.score = score;
      this.el.hudScore.textContent = String(score).padStart(6, '0');
    }
    if (this._hudCache.coins !== coins) {
      this._hudCache.coins = coins;
      this.el.hudCoins.textContent = String(coins);
    }
    if (this._hudCache.mult !== mult) {
      this._hudCache.mult = mult;
      this.el.hudMult.textContent = `x${mult}`;
      this.el.hudMult.classList.toggle('boosted', mult > 1);
    }
    if (this._hudCache.phase !== phase) {
      this._hudCache.phase = phase;
      this.el.timeBadge.textContent = phase;
    }

    // Update persistent power-up timer bar nodes in place (zero innerHTML churn)
    for (const key of Object.keys(POWERUP_META)) {
      const remaining = powerups[key] || 0;
      const existing = this._powerupNodes.get(key);

      if (remaining > 0) {
        let node = existing;
        if (!node) {
          node = this._createPowerupBarNode(key);
          this._powerupNodes.set(key, node);
          this.el.powerupBars.appendChild(node.pill);
        }
        const maxDur = Math.max(0.1, powerupMax[key] || 1);
        const pct = Math.max(0, Math.min(100, (remaining / maxDur) * 100));
        const widthStr = `${pct.toFixed(1)}%`;
        if (node.lastWidth !== widthStr) {
          node.lastWidth = widthStr;
          node.fill.style.width = widthStr;
        }
      } else if (existing) {
        existing.pill.remove();
        this._powerupNodes.delete(key);
      }
    }
  }

  flashScreen(type) {
    clearTimeout(this._flashTimeout);
    this.el.fxOverlay.classList.remove('flash-hit', 'flash-board');
    void this.el.fxOverlay.offsetWidth;
    this.el.fxOverlay.classList.add(type === 'board' ? 'flash-board' : 'flash-hit');
    this._flashTimeout = setTimeout(() => {
      this.el.fxOverlay.classList.remove('flash-hit', 'flash-board');
      this._flashTimeout = null;
    }, 260);
  }

  showToast(text) {
    clearTimeout(this._toastTimeout);
    this.el.eventToast.textContent = text;
    this.el.eventToast.classList.remove('hidden');
    // Restart pop animation cleanly on back-to-back toasts
    this.el.eventToast.style.animation = 'none';
    void this.el.eventToast.offsetWidth;
    this.el.eventToast.style.animation = '';
    this._toastTimeout = setTimeout(() => {
      this.el.eventToast.classList.add('hidden');
      this._toastTimeout = null;
    }, 1500);
  }

  // --- Shop Modal ---
  isShopOpen() {
    return !this.el.shopScreen.classList.contains('hidden');
  }

  openShop() {
    this.el.shopScreen.classList.remove('hidden');
    this.renderShop();
  }

  closeShop() {
    this.el.shopScreen.classList.add('hidden');
    // Refresh menu & gameover coin/best displays
    this.el.menuBest.textContent = this.save.data.highScore.toLocaleString();
    this.el.menuCoins.textContent = this.save.data.coins.toLocaleString();
    this.el.goBank.textContent = this.save.data.coins.toLocaleString();
  }

  renderShop() {
    const coins = this.save.data.coins;
    this.el.shopCoins.textContent = coins.toLocaleString();
    this.el.shopContent.innerHTML = '';

    if (this.activeShopTab === 'characters') {
      for (const char of CHARACTERS) {
        const unlocked = this.save.data.unlockedCharacters.includes(char.id);
        const equipped = this.save.data.equippedCharacter === char.id;
        const card = document.createElement('div');
        card.className = `shop-item ${equipped ? 'equipped' : ''}`;
        card.innerHTML = `
          <div class="shop-item-top">
            <div class="swatch" style="background:${char.colors.hoodie}">
              <span class="swatch-stripe" style="background:${char.colors.hat}"></span>
            </div>
            <div class="item-info">
              <h3>${char.name}</h3>
              <p>${char.tagline}</p>
            </div>
          </div>
        `;
        const btn = document.createElement('button');
        if (equipped) {
          btn.className = 'shop-action-btn equipped-btn';
          btn.textContent = 'EQUIPPED';
          btn.disabled = true;
        } else if (unlocked) {
          btn.className = 'shop-action-btn equip';
          btn.textContent = 'SELECT';
          btn.addEventListener('click', () => {
            if (this.save.equipCharacter(char.id)) {
              this.audio.playClick();
              this.callbacks.onAppearanceChange?.();
              this.renderShop();
            }
          });
        } else {
          btn.className = 'shop-action-btn buy';
          btn.disabled = coins < char.price;
          btn.innerHTML = `<span class="coin-dot"></span> ${char.price.toLocaleString()}`;
          btn.addEventListener('click', () => {
            if (this.save.unlockCharacter(char.id)) {
              this.audio.playBuy();
              this.callbacks.onAppearanceChange?.();
              this.renderShop();
            }
          });
        }
        card.appendChild(btn);
        this.el.shopContent.appendChild(card);
      }
    } else if (this.activeShopTab === 'boards') {
      // Hoverboard Refill Pack Card first
      const refill = document.createElement('div');
      refill.className = 'shop-item';
      refill.innerHTML = `
        <div class="shop-item-top">
          <div class="swatch" style="background:#38bdf8">⚡</div>
          <div class="item-info">
            <h3>+${HOVERBOARD_PACK.amount} Hoverboards</h3>
            <p>Owned: <strong>${this.save.data.hoverboardCount}</strong> boards ready</p>
          </div>
        </div>
      `;
      const refillBtn = document.createElement('button');
      refillBtn.className = 'shop-action-btn buy';
      refillBtn.disabled = coins < HOVERBOARD_PACK.price;
      refillBtn.innerHTML = `<span class="coin-dot"></span> BUY PACK (${HOVERBOARD_PACK.price})`;
      refillBtn.addEventListener('click', () => {
        if (this.save.spendCoins(HOVERBOARD_PACK.price)) {
          this.save.addHoverboards(HOVERBOARD_PACK.amount);
          this.audio.playBuy();
          this.renderShop();
        }
      });
      refill.appendChild(refillBtn);
      this.el.shopContent.appendChild(refill);

      // Unlockable Hoverboard styles
      for (const board of HOVERBOARDS) {
        const unlocked = this.save.data.unlockedBoards.includes(board.id);
        const equipped = this.save.data.equippedBoard === board.id;
        const card = document.createElement('div');
        card.className = `shop-item ${equipped ? 'equipped' : ''}`;
        card.innerHTML = `
          <div class="shop-item-top">
            <div class="swatch" style="background:${board.primary}">
              <span class="swatch-stripe" style="background:${board.secondary}"></span>
            </div>
            <div class="item-info">
              <h3>${board.name}</h3>
              <p>${board.tagline}</p>
            </div>
          </div>
        `;
        const btn = document.createElement('button');
        if (equipped) {
          btn.className = 'shop-action-btn equipped-btn';
          btn.textContent = 'EQUIPPED';
          btn.disabled = true;
        } else if (unlocked) {
          btn.className = 'shop-action-btn equip';
          btn.textContent = 'EQUIP';
          btn.addEventListener('click', () => {
            if (this.save.equipBoard(board.id)) {
              this.audio.playClick();
              this.callbacks.onAppearanceChange?.();
              this.renderShop();
            }
          });
        } else {
          btn.className = 'shop-action-btn buy';
          btn.disabled = coins < board.price;
          btn.innerHTML = `<span class="coin-dot"></span> ${board.price.toLocaleString()}`;
          btn.addEventListener('click', () => {
            if (this.save.unlockBoard(board.id)) {
              this.audio.playBuy();
              this.callbacks.onAppearanceChange?.();
              this.renderShop();
            }
          });
        }
        card.appendChild(btn);
        this.el.shopContent.appendChild(card);
      }
    } else {
      // Power-up Duration Upgrades
      for (const upg of UPGRADE_DEFS) {
        const lvl = Math.min(upg.maxLevel, Math.max(0, this.save.data.upgrades[upg.id] || 0));
        const isMax = lvl >= upg.maxLevel;
        const cost = isMax ? 0 : upg.costs[lvl];
        const currentDur = this.save.getPowerupDuration(upg.id);

        let pipsHtml = '<div class="level-pips">';
        for (let i = 0; i < upg.maxLevel; i++) {
          pipsHtml += `<span class="pip ${i < lvl ? 'filled' : ''}"></span>`;
        }
        pipsHtml += '</div>';

        const card = document.createElement('div');
        card.className = 'shop-item';
        card.innerHTML = `
          <div class="shop-item-top">
            <div class="swatch" style="background:${upg.color}">${upg.icon}</div>
            <div class="item-info">
              <h3>${upg.name}</h3>
              <p>${upg.tagline} (${currentDur.toFixed(1)}s)</p>
              ${pipsHtml}
            </div>
          </div>
        `;

        const btn = document.createElement('button');
        if (isMax) {
          btn.className = 'shop-action-btn equipped-btn';
          btn.textContent = 'MAX LEVEL';
          btn.disabled = true;
        } else {
          btn.className = 'shop-action-btn buy';
          btn.disabled = coins < cost;
          btn.innerHTML = `<span class="coin-dot"></span> UPGRADE (${cost.toLocaleString()})`;
          btn.addEventListener('click', () => {
            if (this.save.upgradePowerup(upg.id)) {
              this.audio.playBuy();
              this.renderShop();
            }
          });
        }
        card.appendChild(btn);
        this.el.shopContent.appendChild(card);
      }
    }
  }
}
