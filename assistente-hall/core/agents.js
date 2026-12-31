/* Carregamento independente do personagem e sem dependências externas. */
(() => {
  'use strict';
  const app = window.AssistenteLive;
  async function readImage(imagePath) {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Não foi possível carregar ' + imagePath));
      image.src = imagePath;
    });
    return image;
  }

  // O menu e o passo a passo precisam só do primeiro quadro em repouso.
  app.loadAgent = async function (definition, imagePath) {
    if (!definition?.atlas || !definition.animations) throw new Error('Definição do agente ausente.');
    const image = await readImage(imagePath.replace(/[^/]+$/, 'rest.png'));
    const a = definition.atlas;
    if (image.naturalWidth !== a.frameWidth || image.naturalHeight !== a.frameHeight) {
      throw new Error('Miniatura incompatível.');
    }
    return { definition, image, imagePath };
  };

  async function readSheet({ definition, imagePath }) {
    const image = await readImage(imagePath);
    const a = definition.atlas;
    if (image.naturalWidth !== a.columns * a.frameWidth) throw new Error('Atlas incompatível.');
    const count = a.columns * Math.floor(image.naturalHeight / a.frameHeight);
    for (const animation of Object.values(definition.animations)) {
      if (!animation.frames?.length) throw new Error('Animação vazia.');
      for (const frame of animation.frames) {
        if (!Number.isInteger(frame.sprite) || frame.sprite < 0 || frame.sprite >= count || !Number.isFinite(frame.duration) || frame.duration <= 0) throw new Error('Quadro inválido.');
      }
    }
    return image;
  }

  // Mantém no máximo duas folhas completas entre apresentações.
  const sheets = new Map();
  app.releaseSheet = agent => sheets.delete(agent);
  app.loadSheet = agent => {
    let task = sheets.get(agent);
    if (!task) {
      task = readSheet(agent).catch(error => {
        if (sheets.get(agent) === task) sheets.delete(agent);
        throw error;
      });
    }
    sheets.delete(agent);
    sheets.set(agent, task);
    if (sheets.size > 2) sheets.delete(sheets.keys().next().value);
    return task;
  };
})();
