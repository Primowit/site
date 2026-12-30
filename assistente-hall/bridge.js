(() => {
  'use strict';
  if (!document.documentElement.classList.contains('embedded') || window.parent === window) return;
  const send = (type, data = {}) => window.parent.postMessage({ type, ...data }, location.origin);
  const app = window.AssistenteLive;
  const hint = document.querySelector('#pane-mensagens .panel-hint');
  if (hint) hint.textContent = 'O teste fecha o painel e executa entrada, mensagem e saída. Clique no assistente para continuar.';
  Promise.resolve(app?.ready).then(() => {
    const selector = app?.selector;
    if (!selector || app.state === 'error') {
      send('hall-error', { message: app?.error || 'Não foi possível iniciar o assistente.' });
      return;
    }
    const close = selector.close.bind(selector);
    selector.close = (...args) => {
      const result = close(...args);
      send('hall-close');
      return result;
    };
    document.getElementById('agent-grid').addEventListener('change', () => {
      send('hall-agent', { agent: selector.selected });
    });
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      const message = event.data;
      if (message?.type === 'hall-open') selector.open();
      if (message?.type === 'hall-close' && !selector.panel.hidden) selector.close();
      if (message?.type === 'hall-select') {
        const radio = selector.radios.find(item => item.value === message.agent && !item.disabled);
        if (radio && !radio.checked) {
          radio.checked = true;
          radio.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });
    send('hall-ready');
  }).catch(error => send('hall-error', { message: String(error.message || error) }));
})();
