(() => {
  'use strict';
  const app = window.AssistenteLive;
  const STORAGE_KEY = 'AssistenteLive.merlinQueue.v1';
  const SHOWN_PREFIX = 'AssistenteLive.merlinShown.v1.';
  const FIRST_OPEN_KEY = 'AssistenteLive.firstOpenedAt.v1';
  const COLLECTION_SETTINGS_KEY = 'AssistenteLive.merlinCollection.v1';
  const DEFAULT_POLL_INTERVAL_MS = 30 * 1000;
  const MAX_ROWS = 5000;
  const MAX_COLLECTION_PREVIEW_ROWS = 200;

  // A abertura pertence a esta instalação, fora do cache e das preferências exportáveis.
  function firstOpening() {
    const openedAt = Math.floor(window.performance?.timeOrigin || Date.now());
    let start = openedAt;
    try {
      const stored = Number(localStorage.getItem(FIRST_OPEN_KEY));
      if (Number.isSafeInteger(stored) && stored > 0 && Number.isFinite(new Date(stored).getTime())) return stored;
      // Versões antigas renovavam o marco. Aproveite o último disponível para cobrir o período offline.
      let legacy;
      try { legacy = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch {}
      if (legacy?.version === 1) {
        start = [legacy.historyCutoffAt, legacy.syncedAt].map(Number)
          .find(at => Number.isSafeInteger(at) && at > 0 && at <= openedAt) || openedAt;
      }
      localStorage.setItem(FIRST_OPEN_KEY, String(start));
    } catch {
      document.getElementById('storage-note').textContent = 'Não foi possível salvar a data da primeira abertura. Verifique o armazenamento local.';
    }
    return start;
  }
  const firstOpenedAt = firstOpening();
  const emptyCache = (shown = {}) => ({
    version: 1, initialized: false, syncedAt: 0, revision: '', catalog: null, records: [], shown
  });

  app.MerlinPanel = class {
    constructor(selector, present) {
      this.selector = selector;
      this.present = present;
      this.running = false;
      this.stopRequested = false;
      this.loading = false;
      this.deferAuto = false;
      this.pollTimer = null;
      this.status = document.getElementById('merlin-queue-status');
      this.collectStatus = document.getElementById('merlin-collect-status');
      this.list = document.getElementById('merlin-queue-list');
      this.collectedList = document.getElementById('merlin-collected-list');
      this.refreshButton = document.getElementById('merlin-sheet-refresh');
      this.autoCollectInput = document.getElementById('merlin-auto-collect');
      this.showCollectedInput = document.getElementById('merlin-show-collected');
      this.announceButton = document.getElementById('merlin-announce-pending');
      this.clearButton = document.getElementById('merlin-clear-history');
      this.collectionSettings = this.loadCollectionSettings();
      this.autoCollectInput.checked = this.collectionSettings.enabled;
      this.showCollectedInput.checked = this.collectionSettings.showList;
      this.collectedList.hidden = !this.collectionSettings.showList;
      this.cache = this.loadCache();
      this.receipts = new Map();
      this.restoreReceipts();
      document.getElementById('merlin-first-open').textContent = this.date(firstOpenedAt);
      selector.merlinSettings.setPreviewRecords(this.cache.records);
      selector.merlinSettings.setAvailableMembers(this.cache.catalog?.members || this.activeMemberOptions(this.cache.records));
      selector.merlinSettings.setAvailableConsoles(this.cache.catalog?.consoles || this.cache.records.map(record => record.console));
      this.refreshButton.addEventListener('click', () => { void this.sync(true); });
      this.autoCollectInput.addEventListener('change', () => {
        this.collectionSettings.enabled = this.autoCollectInput.checked;
        this.saveCollectionSettings();
        if (this.collectionSettings.enabled) {
          void this.sync(false);
          this.schedulePoll();
        } else {
          clearTimeout(this.pollTimer);
          this.pollTimer = null;
          this.collectStatus.textContent = 'Coleta automática desativada. Você ainda pode atualizar manualmente.';
        }
      });
      this.showCollectedInput.addEventListener('change', () => {
        this.collectionSettings.showList = this.showCollectedInput.checked;
        this.collectedList.hidden = !this.collectionSettings.showList;
        if (this.collectionSettings.showList) this.renderCollectorList();
        this.saveCollectionSettings();
      });
      this.announceButton.addEventListener('click', () => { void this.announcePending(); });
      this.clearButton.addEventListener('click', () => this.clearHistory());
      this.render();
      if (this.cache.records.length) {
        this.status.textContent = `Cache local: ${this.cache.records.length} masterização(ões). Última leitura: ${this.date(this.cache.syncedAt)}.`;
        this.collectStatus.textContent = `Cache disponível: ${this.cache.records.length} masterização(ões). Última leitura: ${this.date(this.cache.syncedAt)}.`;
      }
      selector.merlinPanel = this;
      this.updateControls();
      if (this.collectionSettings.enabled) void this.sync(false);
      this.schedulePoll();
    }

    loadCollectionSettings() {
      try {
        const saved = JSON.parse(localStorage.getItem(COLLECTION_SETTINGS_KEY) || 'null');
        return {
          enabled: saved?.enabled !== false,
          showList: saved?.showList === true
        };
      } catch { return { enabled: true, showList: false }; }
    }

    saveCollectionSettings() {
      try { localStorage.setItem(COLLECTION_SETTINGS_KEY, JSON.stringify(this.collectionSettings)); }
      catch { document.getElementById('storage-note').textContent = 'Não foi possível salvar as opções da coleta neste OBS.'; }
    }

    loadCache() {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (saved?.version === 1 && Array.isArray(saved.records) && saved.records.length <= MAX_ROWS) {
          return {
            version: 1, initialized: Boolean(saved.initialized), syncedAt: Number(saved.syncedAt) || 0,
            revision: String(saved.revision || ''),
            catalog: saved.catalog && typeof saved.catalog === 'object' && Array.isArray(saved.catalog.members) && Array.isArray(saved.catalog.consoles) ? saved.catalog : null,
            records: saved.records.filter(row => row && typeof row.key === 'string' && row.key),
            shown: saved.shown && typeof saved.shown === 'object' && !Array.isArray(saved.shown) ? saved.shown : {}
          };
        }
      } catch {}
      return emptyCache();
    }

    // Uma confirmação pequena e imediata por anúncio, inclusive se o OBS fechar
    // antes da próxima coleta. O cache anterior continua sendo aceito.
    restoreReceipts() {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const name = localStorage.key(i);
          if (!name?.startsWith(SHOWN_PREFIX)) continue;
          const at = localStorage.getItem(name);
          if (!at || !Number.isFinite(Date.parse(at))) continue;
          this.cache.shown[name.slice(SHOWN_PREFIX.length)] = { at };
          this.receipts.set(name, at);
        }
      } catch { this.status.textContent = 'Não consegui restaurar o histórico de anúncios neste OBS.'; }
    }

    markShown(record) {
      const at = new Date().toISOString();
      const name = SHOWN_PREFIX + record.key;
      this.cache.shown[record.key] = { at };
      try {
        localStorage.setItem(name, at);
        this.receipts.set(name, at);
      } catch { this.save(); }
    }

    save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.cache));
        // Só descartar confirmações depois de gravá-las no cache completo.
        for (const [name, at] of this.receipts) {
          if (localStorage.getItem(name) === at) localStorage.removeItem(name);
        }
        this.receipts.clear();
        return true;
      } catch {
        this.status.textContent = 'Não consegui salvar o cache neste OBS. Libere espaço nos dados locais do navegador.';
        return false;
      }
    }

    date(value) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? String(value || 'data não informada') : date.toLocaleString('pt-BR');
    }

    onOpen() {
      if (this.dirty) this.render(); else if (!this.previewObserver) this.fitAutoImages();
      if (this.collectionSettings.enabled && !this.cache.initialized) void this.sync(true);
    }

    fitAutoImages() {
      if (app.merlinSettings.imageLayout().size !== 'auto') return;
      for (const bubble of this.list.querySelectorAll('.merlin-queue-preview.image-size-auto')) {
        app.fitImagesToText(bubble, bubble.querySelector('.mastery-text'));
      }
    }

    schedulePoll() {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
      if (!this.collectionSettings.enabled) return;
      this.pollTimer = setTimeout(async () => {
        await this.sync(false);
        this.schedulePoll();
      }, DEFAULT_POLL_INTERVAL_MS);
    }

    processPending() {
      if (app.workController.signal.aborted) return;
      if (!this.selector.presenterIds.some(id => this.selector.loaded.has(id))) return;
      if (this.loading || this.running || this.deferAuto || this.selector.busy || this.selector.events?.running || this.selector.panel.hidden === false || this.counts().pending === 0) return;
      void this.announcePending();
    }

    sync(force) {
      if (this.syncTask) return this.syncTask;
      if (!force && !this.collectionSettings.enabled) return;
      // Abrir o painel cancela a apresentação, mas não a leitura da planilha.
      this.syncTask = this.collect(force).finally(() => { this.syncTask = null; });
      return this.syncTask;
    }

    async collect(force) {
      this.loading = true;
      this.updateControls();
      this.status.textContent = force || !this.cache.initialized ? 'Lendo as masterizações do Google Sheets…' : 'Verificando se há novas masterizações…';
      this.collectStatus.textContent = force || !this.cache.initialized ? 'Lendo a aba Masterizações do Google Sheets…' : 'Verificando a versão da aba Masterizações…';
      const controller = new AbortController();
      const signal = controller.signal;
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const config = app.eventsConfig;
        const marker = await this.readRevision(config, signal);
        const revision = marker.revision;
        app.checkSignal(signal);
        if (!force && this.cache.initialized && revision && revision === this.cache.revision) {
          this.cache.syncedAt = Date.now();
          this.status.textContent = `Sem mudanças nas masterizações. Versão ${revision}; verificada às ${this.date(this.cache.syncedAt)}.`;
          this.collectStatus.textContent = `Sem novas masterizações. Versão ${revision}; próxima verificação em 30 s.`;
          return;
        }
        const rows = await this.readMasteries(config, signal);
        this.cache.catalog = marker.catalog;
        this.selector.merlinSettings.setAvailableMembers(marker.catalog?.members || this.activeMemberOptions(rows));
        this.selector.merlinSettings.setAvailableConsoles(marker.catalog?.consoles || rows.map(row => row.console));
        this.merge(rows);
        this.selector.merlinSettings.setPreviewRecords(this.cache.records);
        document.dispatchEvent(new Event('hall-preview-updated'));
        this.deferAuto = false;
        this.cache.syncedAt = Date.now();
        this.cache.revision = revision;
        this.cache.initialized = true;
        this.save();
        this.status.textContent = `Coleta concluída: ${this.cache.records.length} masterização(ões) no cache local. ${this.counts().pending} pendente(s).`;
        this.collectStatus.textContent = `Coleta concluída: ${this.cache.records.length} masterização(ões), versão ${revision || 'não informada'}. Próxima verificação ${this.collectionSettings.enabled ? 'em 30 s' : 'manual'}.`;
        this.render();
      } catch (error) {
        this.status.textContent = signal.aborted ? 'A coleta passou de 20 segundos. Tente novamente.'
          : error instanceof TypeError ? 'Não consegui ler a planilha diretamente. Confira a internet, o acesso de leitura e se o Google Sheets permite a consulta.'
          : error.message;
        this.collectStatus.textContent = this.status.textContent;
        return false;
      } finally {
        clearTimeout(timer);
        this.loading = false;
        this.updateControls();
        this.processPending();
      }
    }

    async readMasteries(config, signal) {
      const url = new URL(`https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/gviz/tq`);
      url.search = new URLSearchParams({
        tqx: 'out:csv', sheet: config.masteriesSheetName, range: 'A1:M5000', headers: '1', t: String(Date.now())
      }).toString();
      const response = await fetch(url.href, {
        method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
        referrerPolicy: 'no-referrer', signal
      });
      if (!response.ok) throw new Error(`Google Sheets respondeu HTTP ${response.status}. Confira se a planilha permite leitura neste OBS.`);
      const csv = await response.text();
      app.checkSignal(signal);
      return this.parseSheet(csv);
    }

    async demoRecords(signal) {
      if (this.cache.records.length) return this.cache.records;
      if (this.syncTask) {
        const result = await this.syncTask;
        if (result === false) throw new Error(this.collectStatus.textContent);
        return this.cache.records;
      }
      // Uma consulta só para a prévia não ativa a coleta nem altera o histórico.
      const controller = new AbortController();
      const stop = () => controller.abort();
      signal.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(stop, 20000);
      try {
        return await this.readMasteries(app.eventsConfig, controller.signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    }

    activeMemberOptions(records = []) {
      return [...new Map(records.map(record => [String(record.memberId || ''), { memberId: String(record.memberId || ''), member: String(record.member || '').trim() }]).filter(([id, item]) => id && item.member)).values()];
    }

    async readRevision(config, signal) {
      const url = new URL(`https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/gviz/tq`);
      url.search = new URLSearchParams({ tqx: 'out:csv', sheet: config.masteriesSheetName, range: 'N2:O2', headers: '0', t: String(Date.now()) }).toString();
      const response = await fetch(url.href, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal });
      if (!response.ok) throw new Error(`Google Sheets respondeu HTTP ${response.status} ao verificar a versão.`);
      const rows = app.parseCSV(await response.text());
      let catalog = null;
      try {
        const parsed = JSON.parse(String(rows[0]?.[1] || ''));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.members) && Array.isArray(parsed.consoles)) catalog = parsed;
      } catch {}
      return { revision: String(rows[0]?.[0] || '').trim(), catalog };
    }
    parseSheet(csv) {
      if (/^\s*</.test(csv)) throw new Error('O Google não liberou a planilha para leitura direta. Confira o compartilhamento de leitor.');
      const rows = app.parseCSV(csv);
      const normalize = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const headers = (rows.shift() || []).map(normalize);
      const expected = ['chave', 'detectado em', 'membro id', 'membro', 'usuario ra', 'jogo ra id', 'jogo', 'imagem', 'origem', 'evento/sorteio'];
      if (expected.some((header, index) => headers[index] !== header) || headers.length > 13 || (headers.length >= 11 && headers[10] !== 'tempo') || (headers.length >= 12 && headers[11] !== 'console') || (headers.length >= 13 && headers[12] !== 'imagem membro')) {
        throw new Error('Cabeçalhos da aba Masterizações diferentes do esperado. Confira as colunas Chave até Imagem membro.');
      }
      if (headers.length < 10) throw new Error('A aba Masterizações está sem todas as colunas necessárias.');
      const records = rows.map(row => ({
        key: String(row[0] || '').trim(), detectedAt: String(row[1] || '').trim(),
        gameId: String(row[5] || '').trim(),
        memberId: String(row[2] || '').trim(), member: String(row[3] || '').trim(), raUser: String(row[4] || '').trim(),
        game: String(row[6] || '').trim(), image: String(row[7] || '').trim(),
        console: String(row[11] || '').trim(), memberImage: String(row[12] || '').trim(),
        activity: String(row[9] || '').trim(),
        time: headers[10] ? String(row[10] || '').trim() : ''
      })).filter(row => row.key && row.member && row.game);
      if (records.length > MAX_ROWS) throw new Error('A aba Masterizações tem mais de 5.000 linhas.');
      return [...new Map(records.map(record => [record.key, record])).values()];
    }

    merge(rows) {
      this.cache.records = rows.map(row => ({
        key: String(row.key || '').trim(), detectedAt: String(row.detectedAt || ''),
        memberId: String(row.memberId || ''), member: String(row.member || ''), raUser: String(row.raUser || ''),
        gameId: String(row.gameId || ''), game: String(row.game || ''), console: String(row.console || ''), image: String(row.image || ''), memberImage: String(row.memberImage || ''),
        activity: String(row.activity || ''), time: row.time == null ? '' : String(row.time)
      })).filter(row => row.key && row.member && row.game);
    }

    notificationAllowed(record) {
      return app.notificationEnabled?.(app.merlinSettings.isRecruitment(record) ? 'recruits' : 'masterizations') !== false;
    }

    counts() {
      let announced = 0, skipped = 0, pending = 0;
      for (const record of this.cache.records) {
        const state = this.state(record);
        if (state === 'Anunciada') announced++;
        else if (state === 'Pendente') pending++;
        else skipped++;
      }
      return { announced, skipped, pending };
    }

    state(record) {
      if (this.cache.shown[record.key]) return 'Anunciada';
      const detectedAt = Date.parse(record.detectedAt);
      if (!Number.isFinite(detectedAt)) return 'Data inválida';
      if (detectedAt < firstOpenedAt) return 'Anterior ao início dos anúncios';
      if (app.merlinSettings.isMemberHidden(record.memberId)) return 'Membro oculto';
      if (!this.notificationAllowed(record)) return 'Desativada nas notificações';
      if (app.merlinSettings?.isRecruitment(record) && !app.merlinSettings.value.recruitsEnabled) return 'Desativada nas configurações do balão';
      return 'Pendente';
    }

    render() {
      this.dirty = !app.tabVisible('merlin-fila');
      if (this.dirty) return;
      this.previewObserver?.disconnect();
      if (typeof IntersectionObserver === 'function') {
        this.previewObserver = new IntersectionObserver((entries, observer) => {
          for (const { target, isIntersecting } of entries) {
            if (!isIntersecting || !target.isConnected || !app.tabVisible('merlin-fila')) continue;
            const record = target.parentElement._merlinRecord;
            if (!record) continue;
            observer.unobserve(target);
            this.addPreviewImages(target, record);
            if (target.classList.contains('image-size-auto')) {
              app.fitImagesToText(target, target.querySelector('.mastery-text'));
            }
          }
        }, { root: document.getElementById('pane-merlin-fila'), rootMargin: '400px 0px' });
      }
      this.renderCollectorList();
      const counts = this.counts();
      const summary = document.createElement('p');
      summary.className = 'merlin-queue-summary';
      summary.textContent = `${counts.pending} pendente(s) · ${counts.announced} anunciada(s) · ${counts.skipped} ignorada(s)`;
      const fragment = document.createDocumentFragment();
      fragment.append(summary);
      const ordered = [...this.cache.records].sort((a, b) => (Date.parse(b.detectedAt) || 0) - (Date.parse(a.detectedAt) || 0));
      for (const record of ordered) {
        const item = document.createElement('article');
        item.className = 'merlin-queue-item';
        item._merlinRecord = record;
        const heading = document.createElement('strong');
        heading.textContent = `${app.merlinSettings.memberName(record.memberId, record.member)} — ${record.game}`;
        const preview = this.messagePreview(record);
        this.bindAnnouncementPreview(preview, record);
        item.append(heading, preview);
        const detail = document.createElement('span');
        const time = Number.isFinite(Number(record.time)) && record.time !== '' ? `${record.time} s` : 'tempo não informado';
        detail.textContent = `${this.date(record.detectedAt)} · ${time}`;
        const state = document.createElement('span');
        const stateText = this.state(record);
        state.textContent = stateText === 'Anunciada' && this.cache.shown[record.key]?.at
          ? `Anunciada em ${this.date(this.cache.shown[record.key].at)}` : stateText;
        state.className = 'merlin-queue-state ' + (stateText === 'Anunciada' ? 'is-shown' : stateText === 'Pendente' ? 'is-pending' : 'is-ignored');
        item.append(detail, state);
        fragment.append(item);
      }
      if (!ordered.length) {
        const empty = document.createElement('p');
        empty.className = 'merlin-queue-empty';
        empty.textContent = 'Nenhuma masterização foi coletada ainda. Use “Atualizar agora” para ler a planilha.';
        fragment.append(empty);
      }
      this.list.replaceChildren(fragment);
      if (!this.previewObserver) this.fitAutoImages();
      this.updateControls();
    }

    renderCollectorList() {
      if (!this.collectedList || this.collectedList.hidden) return;
      const records = [...this.cache.records].sort((a, b) => (Date.parse(b.detectedAt) || 0) - (Date.parse(a.detectedAt) || 0));
      const shown = records.slice(0, MAX_COLLECTION_PREVIEW_ROWS);
      const table = document.createElement('table');
      table.className = 'collected-table';
      const head = document.createElement('thead');
      const headerRow = document.createElement('tr');
      for (const title of ['Detectado em', 'Membro', 'Jogo', 'Evento/Sorteio', 'Tempo', 'Estado']) {
        const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = title; headerRow.append(cell);
      }
      head.append(headerRow);
      const body = document.createElement('tbody');
      for (const record of shown) {
        const row = document.createElement('tr');
        row._merlinRecord = record;
        const values = [this.date(record.detectedAt), app.merlinSettings.memberName(record.memberId, record.member), record.game, record.activity || '—', record.time ? `${record.time} s` : '—', this.state(record)];
        for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
        body.append(row);
      }
      table.append(head, body);
      const summary = document.createElement('p');
      summary.className = 'collected-list-summary';
      summary.textContent = records.length > shown.length ? `Mostrando os ${shown.length} mais recentes de ${records.length} registros.` : `${records.length} registro(s) no cache local, das mais recentes para as mais antigas.`;
      if (!records.length) summary.textContent = 'A lista aparecerá aqui depois da primeira coleta.';
      this.collectedList.replaceChildren(summary, table);
    }

    messageFor(record, includeImages = true) {
      const settings = app.merlinSettings;
      const text = app.merlinMessage.render(settings.templateFor(record), {
        Membro: settings.memberName(record.memberId, record.member), Jogo: record.game,
        Console: settings.consoleName(record.console), Tempo: record.time, Evento: record.activity
      }, settings.value.timeFormat);
      return {
        text, images: includeImages ? settings.imageOptions(record) : [], displayOptions: settings.imageLayout(),
        readingMs: settings.value.readingSeconds * 1000, mastery: true,
        soundCategory: settings.isRecruitment(record) ? 'recruits' : 'masterizations'
      };
    }

    messagePreview(record) {
      const settings = app.merlinSettings;
      const layout = settings.imageLayout();
      const bubble = document.createElement('div');
      settings.applyBubbleColor(bubble, layout.bubbleColor);
      bubble.className = `merlin-queue-preview mastery image-size-${layout.size} message-font-${layout.fontFamily} member-image-shape-${layout.memberShape}`;
      const text = document.createElement('p');
      text.className = 'mastery-text';
      app.appendFormattedText(text, this.messageFor(record, false).text);
      bubble.append(text);
      if (this.previewObserver) this.previewObserver.observe(bubble);
      else this.addPreviewImages(bubble, record);
      return bubble;
    }

    addPreviewImages(bubble, record) {
      for (const spec of app.merlinSettings.imageOptions(record)) {
        const image = document.createElement('img');
        image.className = `event-image ${spec.type}-image image-${spec.position}`;
        image.src = spec.url; image.alt = spec.alt; image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => image.remove(), { once: true });
        bubble.append(image);
      }
    }

    bindAnnouncementPreview(preview, record) {
      preview.title = 'Dê dois cliques para anunciar esta masterização';
      preview.setAttribute('role', 'button');
      preview.tabIndex = 0;
      preview.addEventListener('dblclick', () => { void this.announceRecord(record); });
      preview.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        void this.announceRecord(record);
      });
    }

    async announceRecord(record) {
      if (this.loading || this.running || this.selector.busy || this.selector.events?.running) {
        this.status.textContent = 'Aguarde a operação atual terminar para anunciar esta masterização.';
        return;
      }
      const settings = app.merlinSettings;
      if (settings.isMemberHidden(record.memberId)) {
        this.status.textContent = 'Este membro está oculto nas configurações e não pode ser anunciado.';
        return;
      }
      if (settings.isRecruitment(record) && !settings.value.recruitsEnabled) {
        this.status.textContent = 'Ative os anúncios de recrutamento na aba Balão de conversa para apresentar esta mensagem.';
        return;
      }
      if (!this.notificationAllowed(record)) { this.status.textContent = 'Notificação desativada.'; return; }
      const presenterId = this.selector.nextPresenter();
      if (!presenterId) {
        this.status.textContent = 'Selecione pelo menos um Agent para apresentar as masterizações.';
        return;
      }
      const signal = app.workController.signal;
      this.running = true;
      this.selector.close();
      this.selector.events?.auto?.pause();
      this.selector.setBusy(true);
      this.updateControls();
      try {
        const message = this.messageFor(record);
        this.status.textContent = `${this.selector.agentName(presenterId)} apresenta ${settings.memberName(record.memberId, record.member)} — ${record.game}`;
        const ok = await this.present(presenterId, 'evento', null, signal, [message], async () => {
          this.markShown(record);
          this.status.textContent = `Anunciada: ${settings.memberName(record.memberId, record.member)} — ${record.game}`;
          this.render();
        });
        app.checkSignal(signal);
        if (!ok) throw new Error('A apresentação falhou. A masterização não foi marcada como anunciada.');
      } catch (error) {
        if (error.name !== 'AbortError') this.status.textContent = error.message;
      } finally {
        this.running = false;
        this.selector.setBusy(false);
        this.selector.events?.auto?.resume();
        this.updateControls();
        this.processPending();
      }
    }

    updateControls() {
      const counts = this.counts();
      this.refreshButton.disabled = this.loading || this.running;
      this.announceButton.disabled = this.loading || this.running || counts.pending === 0 || !this.selector.presenterIds.length;
      this.clearButton.disabled = this.loading || this.running;
    }

    clearHistory() {
      if (this.loading || this.running) return;
      try {
        localStorage.removeItem('AssistenteLive.hallCatalog.v2');
        localStorage.removeItem('AssistenteLive.hallCatalog.v1');
      } catch {}
      this.cache = emptyCache(this.cache.shown);
      this.save();
      this.deferAuto = false;
      app.merlinMessage.invalidateHallMemberImageCache();
      this.selector.merlinSettings.setPreviewRecords([]);
      this.selector.merlinSettings.setAvailableMembers([]);
      this.selector.merlinSettings.setAvailableConsoles([]);
      this.status.textContent = 'Cache das masterizações apagado. Buscando novamente…';
      this.render();
      void this.sync(true);
    }

    cancel() {
      if (!this.running && !this.loading) return;
      this.stopRequested = true;
      if (this.running) this.status.textContent = 'Fila interrompida ao abrir o painel. A masterização atual não foi marcada se a apresentação não terminou.';
      this.updateControls();
    }

    async announcePending() {
      if (this.loading || this.running || this.selector.busy || this.selector.events?.running || !this.selector.presenterIds.length) return;
      const pending = this.cache.records
        .filter(record => this.state(record) === 'Pendente')
        .sort((a, b) => (Date.parse(a.detectedAt) || 0) - (Date.parse(b.detectedAt) || 0));
      if (!pending.length) return;
      const signal = app.workController.signal;
      this.running = true;
      this.stopRequested = false;
      this.selector.close();
      this.selector.events?.auto?.pause();
      this.selector.setBusy(true);
      this.updateControls();
      let completed = 0;
      try {
        const settings = app.merlinSettings;
        const messages = pending.map(record => this.messageFor(record));
        this.status.textContent = `Anunciando sequência de ${pending.length} masterização(ões), da mais antiga para a mais recente…`;
        for (let index = 0; index < messages.length; index++) {
          app.checkSignal(signal);
          if (this.stopRequested) break;
          if (completed) await app.wait(1200, signal);
          if (this.stopRequested) break;
          const presenterId = this.selector.nextPresenter();
          if (!presenterId) throw new Error('Selecione pelo menos um Agent para apresentar as masterizações.');
          const record = pending[index];
          this.status.textContent = `Masterização ${index + 1} de ${pending.length}: ${this.selector.agentName(presenterId)} apresenta ${settings.memberName(record.memberId, record.member)} — ${record.game}`;
          const ok = await this.present(presenterId, 'evento', null, signal, [messages[index]], async () => {
            this.markShown(record);
            completed++;
            this.status.textContent = `Anunciadas ${completed} de ${pending.length}: ${settings.memberName(record.memberId, record.member)} — ${record.game}`;
            this.render();
          });
          this.selector.setBusy(true);
          app.checkSignal(signal);
          if (!ok) throw new Error('A apresentação falhou. O item atual continua pendente.');
        }
        const left = this.counts().pending;
        this.status.textContent = this.stopRequested
          ? `Fila interrompida. ${completed} anunciada(s); ${left} ainda pendente(s).`
          : `Fila concluída. ${completed} masterização(ões) anunciada(s); ${left} pendente(s).`;
      } catch (error) {
        if (error.name !== 'AbortError') {
          this.deferAuto = true;
          this.status.textContent = error.message;
        }
      } finally {
        this.running = false;
        this.stopRequested = false;
        this.selector.setBusy(false);
        this.selector.events?.auto?.resume();
        this.updateControls();
        this.processPending();
      }
    }
  };
})();


