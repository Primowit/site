(() => {
  'use strict';
  const app = window.AssistenteLive;

  // Somente leitura. A prévia não entra na fila nem usa o histórico de exibição.
  function availableMessages() {
    const events = app.eventsPanel;
    const settings = app.merlinSettings;
    const items = [];
    for (const event of [...events.activeEvents, ...events.localEvents]) {
      if (!event.message || !app.eventInWindow(event)) continue;
      const imagePosition = event.source === 'local' ? events.localImagePosition : events.imagePosition;
      const message = app.makeEventMessage({ ...event, imagePosition });
      items.push({ key: event.source + ':' + (event.id || event.title), message });
    }
    const recent = app.merlinPanel.cache.records.filter(record =>
      !settings.isMemberHidden(record.memberId) &&
      (!settings.isRecruitment(record) || settings.value.recruitsEnabled)
    ).sort((a, b) => (Date.parse(b.detectedAt) || 0) - (Date.parse(a.detectedAt) || 0)).slice(0, 12);
    for (const record of recent) {
      const message = app.merlinPanel.messageFor(record);
      if (message.text) items.push({ key: 'record:' + record.key, message });
    }
    const rank = ({ message }) => (message.images.length ? 10000 : 0) + message.text.length;
    return items.sort((a, b) => rank(b) - rank(a));
  }

  app.setupMessagePreview = (bubble, swap, toolbar, choice, signal) => {
    const settings = app.merlinSettings;
    const layout = settings.imageLayout();
    bubble.classList.add('size-preview-bubble', 'merlin-queue-preview', 'image-size-' + layout.size,
      'message-font-' + layout.fontFamily, 'member-image-shape-' + layout.memberShape);
    settings.applyBubbleColor(bubble);
    const text = document.createElement('span');
    text.className = 'mastery-text';
    let items = [];
    let current = null;
    let request;
    let frame;
    const fit = () => {
      if (layout.size !== 'auto' || signal.aborted) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => app.fitImagesToText(bubble, text));
    };
    function show(item) {
      request?.abort();
      current = item;
      text.replaceChildren();
      bubble.replaceChildren(text);
      if (!item) {
        text.textContent = 'Ainda não há mensagens disponíveis para a prévia.';
        return;
      }
      app.appendFormattedText(text, item.message.text);
      const controller = request = new AbortController();
      for (const spec of item.message.images) {
        const classes = 'event-image ' + spec.type + '-image image-' + spec.position;
        app.loadEventImage(spec.urls?.length ? spec.urls : spec.url, controller.signal, classes, spec.alt)
          .then(image => {
            if (!image || controller.signal.aborted) return;
            bubble.insertBefore(image, text);
            fit();
          })
          .catch(error => { if (error.name !== 'AbortError') console.warn(error); });
      }
    }
    const refresh = () => {
      items = availableMessages();
      swap.disabled = items.length < 2;
      const next = items.find(item => item.key === choice.key) || items[0];
      if (!next || next.key !== current?.key || next.message.text !== current.message.text ||
          JSON.stringify(next.message.images) !== JSON.stringify(current.message.images)) show(next);
    };
    swap.addEventListener('click', () => {
      const index = items.findIndex(item => item.key === current?.key);
      const next = items[(index + 1) % items.length];
      if (next) { choice.key = next.key; show(next); }
    }, { signal });
    toolbar.addEventListener('input', fit, { signal });
    window.addEventListener('resize', fit, { signal });
    document.addEventListener('hall-preview-updated', refresh, { signal });
    signal.addEventListener('abort', () => {
      cancelAnimationFrame(frame);
      request?.abort();
    }, { once: true });
    refresh();
  };
})();
