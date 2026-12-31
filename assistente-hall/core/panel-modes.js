(() => {
  'use strict';
  const app = window.AssistenteLive;
  const key = 'AssistenteLive.setupCompleted.v1';
  const readDone = () => { try { return localStorage.getItem(key) === 'true'; } catch { return false; } };
  const markDone = () => { try { localStorage.setItem(key, 'true'); } catch {} };

  const notificationKey = 'AssistenteLive.notificationCategories.v1';
  let categories = { masterizations: true, recruits: true, announcements: true, localAnnouncements: false };
  try { categories = { ...categories, ...JSON.parse(localStorage.getItem(notificationKey) || '{}') }; } catch {}
  categories.masterizations = true;
  app.notificationEnabled = category => category === 'masterizations' || categories[category] !== false;
  app.setNotificationEnabled = (category, enabled) => {
    if (!(category in categories) || category === 'masterizations') return;
    categories[category] = Boolean(enabled);
    if (category === 'recruits') app.merlinPanel?.render();
    try { localStorage.setItem(notificationKey, JSON.stringify(categories)); } catch {}
  };
  app.installPanelModes = selector => {
    const panel = selector.panel;
    const header = panel.querySelector('.panel-header');
    const switchButton = document.createElement('button');
    switchButton.type = 'button';
    switchButton.className = 'start-setup-button';
    const actions = document.createElement('div');
    actions.className = 'mode-actions';
    actions.append(switchButton, document.getElementById('close-panel'));
    header.append(actions);
    const simple = document.createElement('section');
    simple.className = 'simple-panel';
    panel.querySelector('.panel-tabs').before(simple);
    let mode = 'expert', step = 0;
    let conversationController;
    let conversationAgent = selector.selected;
    const previewChoice = { key: null };
    const steps = ['Agents', 'Posições', 'Notificações', 'Tamanhos'];
    const element = (tag, text) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      return node;
    };
    const button = (text, action) => {
      const node = element('button', text);
      node.type = 'button';
      node.addEventListener('click', action);
      return node;
    };
    const proxy = (parent, source, label) => {
      if (!source) return;
      const row = element('label');
      const input = element('input');
      input.type = 'checkbox';
      input.checked = source.checked;
      input.addEventListener('change', () => {
        source.checked = input.checked;
        source.dispatchEvent(new Event('change', { bubbles: true }));
        input.checked = source.checked;
      });
      row.append(input, document.createTextNode(' ' + label));
      parent.append(row);
    };
    const agents = (parent, visual = false) => {
      const list = element('div');
      list.className = 'simple-options';
      if (visual) {
        list.classList.add('setup-agent-grid');
        const cards = [];
        const sync = () => {
          for (const { card, source } of cards) card.setAttribute('aria-pressed', String(source.checked));
        };
        for (const item of selector.presenterChecks) {
          const card = element('button');
          card.type = 'button';
          card.className = 'setup-agent-card';
          card.title = selector.agentName(item.id);
          card.setAttribute('aria-label', selector.agentName(item.id));
          const thumb = element('canvas');
          thumb.setAttribute('aria-hidden', 'true');
          const entry = selector.catalog.find(entry => entry.id === item.id);
          const agent = selector.loaded.get(item.id);
          if (entry && agent) selector.drawAgentThumbnail(entry, agent, thumb);
          card.append(thumb);
          card.addEventListener('click', () => { item.checkbox.click(); sync(); });
          cards.push({ card, source: item.checkbox });
          list.append(card);
        }
        sync();
      } else {
        for (const item of selector.presenterChecks) proxy(list, item.checkbox, selector.agentName(item.id));
      }
      parent.append(element('p', 'Escolha quem apresenta as mensagens. Com vários Agents, eles se alternam.'), list);
    };
    const notifications = parent => {
      const list = element('div');
      list.className = 'simple-options';
      const names = { masterizations: 'Masterizações', recruits: 'Novos membros', announcements: 'Anúncios', localAnnouncements: 'Anúncios locais' };
      for (const [category, name] of Object.entries(names)) {
        const label = element('label');
        const input = element('input');
        input.type = 'checkbox';
        input.checked = app.notificationEnabled(category);
        input.disabled = category === 'masterizations';
        input.addEventListener('change', () => app.setNotificationEnabled(category, input.checked));
        label.append(input, document.createTextNode(' ' + name));
        list.append(label);
      }
      parent.append(element('p', 'Marque quais notificações devem aparecer na live.'), list);
    };
    const welcome = parent => {
      proxy(parent, document.getElementById('welcome-enabled'), 'Mostrar mensagem de boas-vindas');
      const source = document.getElementById('welcome-message');
      const input = element('textarea');
      input.setAttribute('aria-label', 'Texto da mensagem de boas-vindas');
      input.value = source.value;
      input.addEventListener('change', () => {
        source.value = input.value;
        source.dispatchEvent(new Event('change', { bubbles: true }));
      });
      parent.append(input);
    };
    const positions = (parent, conversational = false) => {
      const grid = element('div');
      grid.className = 'simple-position-grid';
      const locations = [
        ['top-left', 'Superior esquerdo'], ['top-center', 'Superior central'], ['top-right', 'Superior direito'],
        ['center-left', 'Centro esquerdo'], ['center', 'Centro'], ['center-right', 'Centro direito'],
        ['bottom-left', 'Inferior esquerdo'], ['bottom-center', 'Inferior central'], ['bottom-right', 'Inferior direito']
      ];
      const cells = [];
      const sharedPositions = () => {
        const lists = selector.catalog.map(entry => selector.agentPositions(entry.id));
        const first = lists[0] || [];
        return lists.every(list => list.length === first.length && first.every(p => list.includes(p))) ? first : null;
      };
      const hint = element('p');
      const sync = () => {
        const active = sharedPositions();
        hint.textContent = active
          ? 'Marque um ou mais locais para todos os mascotes. Com vários locais, a posição é sorteada.'
          : 'Os mascotes têm posições diferentes. Escolha um local para aplicar a todos.';
        for (const [cell, id] of cells) cell.setAttribute('aria-pressed', active ? String(active.includes(id)) : 'false');
      };
      for (const [id, name] of locations) {
        const cell = button('', () => {
          const active = sharedPositions() || [];
          const next = active.includes(id) ? active.filter(p => p !== id) : [...active, id];
          if (!next.length) return;
          for (const entry of selector.catalog) {
            selector.agentOverrides[entry.id] = { ...(selector.agentOverrides[entry.id] || {}), positions: [...next] };
          }
          selector.saveAgentOverrides();
          selector.update();
          sync();
        });
        cell.title = name;
        cell.setAttribute('aria-label', name);
        cell.append(element('span', name));
        cells.push([cell, id]);
        grid.append(cell);
      }
      sync();
      if (!conversational) parent.append(element('h3', 'Onde os mascotes aparecem'));
      parent.append(hint, grid);
    };
    const setMode = next => {
      mode = next;
      panel.dataset.mode = mode;
      render();
    };
    const finish = () => {
      markDone();
      setMode('expert');
      selector.close({ suppressPending: true });
      app.setupWelcomeShown = true;
      const id = selector.loaded.has(conversationAgent) ? conversationAgent : selector.selected;
      void selector.onTest(id, 'welcome', null, undefined, [{
        text: 'Tudo pronto! Pressione F1 para abrir o menu do AssistenteHall. No OBS, use a opção Interagir para acessar o painel.',
        readingMs: 8000, mastery: false, soundCategory: 'announcements'
      }]);
    };
    function render() {
      conversationController?.abort();
      simple.replaceChildren();
      simple.classList.toggle('setup-size-mode', mode === 'initial' && step === 3);
      switchButton.textContent = 'Iniciar passo a passo';
      simple.hidden = mode === 'expert';
      if (mode === 'expert') return;
      if (mode === 'initial') {
        const scene = element('div');
        scene.className = 'setup-scene';
        const canvas = element('canvas');
        canvas.className = 'setup-agent';
        canvas.tabIndex = 0;
        canvas.setAttribute('role', 'button');
        canvas.setAttribute('aria-label', selector.agentName(conversationAgent) + ' — trocar mascote');
        const changeAgent = () => {
          const candidates = [...selector.loaded.keys()].filter(id => id !== conversationAgent);
          if (!candidates.length) return;
          conversationAgent = candidates[Math.floor(Math.random() * candidates.length)];
          render();
          simple.querySelector('.setup-agent')?.focus();
        };
        canvas.addEventListener('click', changeAgent);
        canvas.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            changeAgent();
          }
        });
        const speech = element('div');
        speech.className = 'setup-speech';
        speech.setAttribute('aria-live', 'polite');
        const choices = element('div');
        choices.className = 'setup-choices';
        scene.append(canvas, speech);
        simple.append(scene);
        const controller = conversationController = new AbortController();
        const say = text => {
          const line = element('p', text);
          speech.append(line, choices);
        };
        const animate = async () => {
          const agent = selector.loaded.get(conversationAgent) || selector.loaded.values().next().value;
          if (!agent) return;
          const player = new app.AnimationPlayer(canvas, agent);
          try {
            player.draw(agent.definition.animations.RESTPOSE.frames[0].sprite);
            if (agent.definition.animations.RESTPOSE.frames.length === 1) return;
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            while (!controller.signal.aborted) await player.play('RESTPOSE', controller.signal);
          } catch (error) { if (error.name !== 'AbortError') console.warn(error); }
        };
        void animate();
        if (step === -1) {
          say('Olá! Eu sou ' + selector.agentName(conversationAgent) + '. Vou te ajudar a preparar o AssistenteHall para a sua live. Quer configurar comigo?');
          const obsHint = element('p');
          obsHint.append('No OBS, clique com o botão direito na fonte do AssistenteHall e escolha ', element('strong', 'Interagir'), ' para configurar.');
          speech.insertBefore(obsHint, choices);
          choices.append(button('Vamos configurar!', () => { step = 0; render(); }),
            button('Usar padrão / configuração atual', finish));
          return;
        }
        const lines = [
          'Quem vai apresentar as mensagens? Você pode escolher vários Agents para se alternarem.',
          'Imagine esta miniatura como a tela da live. Clique nas áreas onde os mascotes podem aparecer.',
          'Quais notificações você quer mostrar na live?',
          null,
        ];
        const progress = element('small', `Etapa ${step + 1} de ${steps.length}`);
        if (step !== 3) {
          speech.append(progress);
          say(lines[step]);
          const controls = element('div');
          controls.className = 'setup-controls';
          speech.insertBefore(controls, choices);
          if (step === 0) agents(controls, true);
          if (step === 1) positions(controls, true);
          if (step === 2) notifications(controls);
        } else {
          scene.classList.add('size-preview-scene');
          void app.eventsPanel.refreshIfNeeded();
          const toolbar = element('div');
          toolbar.className = 'size-preview-controls';
          const label = element('label', 'Tamanho dos mascotes ');
          const output = element('output');
          const slider = element('input');
          slider.type = 'range'; slider.min = '96'; slider.max = '400'; slider.step = '1';
          slider.value = String(selector.agentWidth(conversationAgent));
          label.append(output, slider);
          const updatePreview = () => {
            const width = Number(slider.value);
            output.textContent = width + ' px';
            canvas.style.width = `min(${width}px, 34vw)`;
          };
          slider.addEventListener('input', () => {
            for (const entry of selector.catalog) {
              selector.agentOverrides[entry.id] = { ...(selector.agentOverrides[entry.id] || {}), width: Number(slider.value) };
            }
            selector.saveAgentOverrides();
            updatePreview();
          });
          slider.setAttribute('aria-label', 'Tamanho dos mascotes');
          toolbar.append(label);
          for (const [key, caption] of [['fontSize', 'Tamanho do texto'], ['bubbleWidth', 'Largura do balão']]) {
            const group = element('label', caption);
            const value = element('output');
            const range = element('input');
            range.type = 'range';
            range.setAttribute('aria-label', caption);
            app.merlinSettings.bindSizeSlider(key, range, value);
            group.append(value, range);
            toolbar.append(group);
          }
          const actions = element('div');
          actions.className = 'size-preview-actions';
          const swap = element('button', 'Trocar mensagem');
          swap.type = 'button';
          let demoRunning = false;
          const locationToggle = button('Mostrar nos locais', async () => {
            if (demoRunning) return;
            const stepLabel = `Etapa ${step + 1} de ${steps.length}`;
            demoRunning = true;
            locationToggle.disabled = true;
            try {
              await app.playLocationDemo(selector, controller.signal, text => { progress.textContent = text || stepLabel; });
            } finally { demoRunning = false; locationToggle.disabled = false; }
          });
          actions.append(progress, swap, locationToggle, choices);
          toolbar.append(actions);
          simple.append(toolbar);
          app.setupMessagePreview(speech, swap, toolbar, previewChoice, controller.signal);
          updatePreview();
        }
        choices.append(button('Voltar', () => { step--; render(); }),
          button(step === steps.length - 1 ? 'Concluir' : 'Próximo', () => {
            if (step === steps.length - 1) finish(); else { step++; render(); }
          }));
      }
    }
    switchButton.addEventListener('click', () => {
      selector.animationEditor.stopPreview();
      step = -1;
      setMode('initial');
    });
    app.refreshSimplePanel = () => { if (mode !== 'expert') render(); };
    app.refreshSetupAgentCards = () => {
      if (mode === 'initial' && step === 0 && !panel.hidden) render();
    };
    app.stopSetupConversation = () => conversationController?.abort();
    const embedded = document.documentElement.classList.contains('embedded');
    setMode(embedded || readDone() ? 'expert' : 'initial');
    step = -1;
    if (!embedded && !readDone()) { render(); selector.open(); }
  };
})();
