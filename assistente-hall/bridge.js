(() => {
  'use strict';
  if (!document.documentElement.classList.contains('embedded') || window.parent === window) return;
  const send = (type, data = {}) => window.parent.postMessage({ type, ...data }, location.origin);
  const app = window.AssistenteLive;
  Promise.resolve(app?.ready).then(() => {
    const selector = app?.selector;
    if (!selector || app.state === 'error') {
      send('hall-error', { message: app?.error || 'Não foi possível iniciar o assistente.' });
      return;
    }
    // O painel permanece indisponível no desktop. A seleção continua ativa.
    selector.open = () => {};
    let requestedAgent = null;
    const selectRequested = () => {
      const radio = selector.radios.find(item => item.value === requestedAgent && !item.disabled);
      if (!radio) return;
      if (!radio.checked) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
      }
      selector.presenterIds = [radio.value];
      selector.presenterIndex = 0;
      requestedAgent = null;
    };
    new MutationObserver(selectRequested).observe(document.getElementById('agent-grid'), {
      subtree: true, attributes: true, attributeFilter: ['disabled']
    });
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      if (event.data?.type !== 'hall-select') return;
      requestedAgent = event.data.agent;
      selectRequested();
    });
    send('hall-ready');
  }).catch(error => send('hall-error', { message: String(error.message || error) }));
})();
