(() => {
  const el = id => document.getElementById(id);
  let endpoint = '', busy = false, serial = 0;
  function display(data) {
    const user = String(data.user || '').trim();
    if (!user) {
      el('status').textContent = 'Conectado · aguardando chat';
      return;
    }
    el('name').textContent = user;
    el('avatar').textContent = Array.from(user)[0].toUpperCase();
    const date = new Date(data.timestamp);
    const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR');
    el('meta').textContent = [data.platform, time].filter(Boolean).join(' · ');
    el('status').textContent = '● Conectado';
  }
  function read() {
    return new Promise((resolve, reject) => {
      const callback = 'witXPLatest' + Date.now() + (++serial);
      const url = new URL(endpoint);
      url.searchParams.set('callback', callback);
      url.searchParams.set('_', String(Date.now()));
      const script = document.createElement('script');
      let timer;
      function finish(error, data) {
        clearTimeout(timer);
        delete window[callback];
        script.remove();
        error ? reject(error) : resolve(data);
      }
      window[callback] = data => finish(null, data);
      script.onerror = () => finish(new Error('Falha de conexão'));
      timer = setTimeout(() => finish(new Error('Tempo esgotado')), 10000);
      script.src = url.href;
      document.head.appendChild(script);
    });
  }
  async function refresh() {
    if (busy || !endpoint) return;
    busy = true;
    try { display(await read()); }
    catch { el('status').textContent = 'Sem conexão · tentando novamente'; }
    finally { busy = false; }
  }
  async function start() {
    try {
      const response = await fetch('./config.json', {cache:'no-store'});
      if (!response.ok) throw new Error();
      const config = await response.json();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(config.endpoint)) throw new Error();
      endpoint = config.endpoint;
      await refresh();
      setInterval(refresh, 15000);
    } catch { el('status').textContent = 'Configuração indisponível'; }
  }
  el('retry').addEventListener('click', () => endpoint ? refresh() : start());
  start();
})();
