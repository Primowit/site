(() => {
  'use strict';
  const app = window.AssistenteLive;
  app.playLocationDemo = async function (selector, parentSignal, report) {
    const settings = app.merlinSettings;
    if (parentSignal.aborted) return;
    const panel = app.merlinPanel;
    let rows = panel.cache.records;
    if (!rows.length) {
      report('Buscando uma masterização do Hall…');
      try {
        rows = await panel.demoRecords(parentSignal);
      } catch {
        if (!parentSignal.aborted) report('Não consegui consultar o Hall. Confira a conexão e tente novamente.');
        return;
      }
      if (parentSignal.aborted) return;
    }
    const records = rows
      .filter(record => record.member && record.game && !settings.isRecruitment(record) && !settings.isMemberHidden(record.memberId))
      .sort((a, b) => Number(Boolean(b.image || b.memberImage)) - Number(Boolean(a.image || a.memberImage)) ||
        (Date.parse(b.detectedAt) || 0) - (Date.parse(a.detectedAt) || 0));
    if (!records.length) { report('Não há masterizações de membros visíveis para esta prévia.'); return; }
    report('');
    const ids = selector.presenterIds.filter(id => selector.loaded.has(id));
    if (!ids.length || parentSignal.aborted) return;
    const places = [...new Set(ids.flatMap(id => selector.agentPositions(id)))];
    const controller = new AbortController();
    const stop = () => controller.abort();
    parentSignal.addEventListener('abort', stop, { once: true });
    const overlay = document.createElement('div');
    overlay.className = 'location-demo-overlay';
    const stage = document.createElement('div');
    stage.className = 'demo-stage';
    const canvas = document.createElement('canvas');
    canvas.className = 'demo-agent';
    const bubble = document.createElement('div');
    bubble.className = 'demo-bubble mastery';
    bubble.hidden = true;
    stage.append(canvas, bubble);
    const exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'location-demo-exit';
    exit.textContent = 'Voltar à edição · Esc';
    exit.addEventListener('click', stop);
    const keydown = event => {
      if (event.key === 'Escape' || event.key === 'F1') { event.preventDefault(); event.stopPropagation(); stop(); }
    };
    overlay.addEventListener('keydown', keydown, true);
    overlay.append(stage, exit);
    document.body.append(overlay);
    exit.focus();
    const previousState = app.state;
    try {
      for (const [index, place] of places.entries()) {
        app.checkSignal(controller.signal);
        const id = ids[index % ids.length];
        const agent = selector.loaded.get(id);
        stage.dataset.position = place;
        stage.style.setProperty('--agent-width', selector.agentWidth(id) + 'px');
        const player = new app.AnimationPlayer(canvas, agent);
        const presentation = new app.Presentation(player, stage, bubble, app.agentAnimationChoices(id), app.agentMessageAnimationMode());
        const message = app.merlinPanel.messageFor(records[0]);
        await presentation.runSequence([message], controller.signal);
        await app.wait(500, controller.signal);
      }
    } catch (error) {
      if (error.name !== 'AbortError') report('Não foi possível concluir a prévia.');
    } finally {
      controller.abort();
      parentSignal.removeEventListener('abort', stop);
      overlay.remove();
      app.state = previousState;
    }
  };
})();
