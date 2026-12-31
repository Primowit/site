(() => {
  'use strict';
  const app = window.AssistenteLive;
  app.isVisibilityAnimation = name => document.documentElement.classList.contains('embedded')
    && /^(SHOW|HIDE|DISAPPEAR|APPEAR|VANISH|FADEIN|FADEOUT)(QUICK|_?\d+)?$/i.test(String(name || ''));
  app.AnimationPlayer = class {
    constructor(canvas, agent) {
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.agent = agent;
      this.playing = false;
      canvas.width = agent.definition.width;
      canvas.height = agent.definition.height;
    }
    clear() { this.context.clearRect(0, 0, this.canvas.width, this.canvas.height); }
    async prepare(signal) {
      app.checkSignal(signal);
      const sheet = await app.loadSheet(this.agent);
      app.checkSignal(signal);
      this.sheet = sheet;
    }
    draw(sprite) {
      const a = this.agent.definition.atlas;
      this.clear();
      if (!this.sheet) {
        this.context.drawImage(this.agent.image, 0, 0, this.canvas.width, this.canvas.height);
        return;
      }
      this.context.drawImage(this.sheet,
        (sprite % a.columns) * a.frameWidth, Math.floor(sprite / a.columns) * a.frameHeight,
        a.frameWidth, a.frameHeight, 0, 0, this.canvas.width, this.canvas.height);
    }
    async repeat(name, active, signal) {
      if (app.isVisibilityAnimation(name)) return;
      // Um único quadro já permanece no canvas durante toda a leitura.
      const still = this.agent.definition.animations[name]?.frames.length === 1;
      while (active()) {
        await this.play(name, signal);
        if (still) break;
      }
    }
    async play(name, signal) {
      if (app.isVisibilityAnimation(name)) return;
      if (this.playing) throw new Error('Já existe uma animação em execução.');
      const animation = this.agent.definition.animations[name];
      if (!animation) throw new Error('Animação inexistente: ' + name);
      this.playing = true;
      if (document.documentElement.classList.contains('embedded') && window.parent !== window) {
        window.parent.postMessage({ type: 'hall-animation', name, agent: app.currentPresenterId }, location.origin);
      }
      try {
        if (!this.sheet) await this.prepare(signal);
        // Aguarda também o último quadro. Nenhum temporizador externo corta a sequência.
        for (const frame of animation.frames) {
          app.checkSignal(signal);
          this.draw(frame.sprite);
          await app.wait(frame.duration, signal);
        }
      } finally { this.playing = false; }
    }
  };
})();
