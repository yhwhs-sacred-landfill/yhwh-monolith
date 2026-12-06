const fs = require('node:fs');
const path = require('node:path');

module.exports = function connectBinnamon(directory, setFocusShape) {
  const windowsFile = path.join(directory, 'windows.json');
  const layoutFile = path.join(directory, 'layout.json');
  const actionsFile = path.join(directory, 'actions.json');
  const empty = { windows: [], active: null, desktop: false, request: null };
  let lastLayout = null;
  let lastShape = null;

  function publish(filename, contents) {
    const temporary = `${filename}.${process.pid}`;
    fs.writeFileSync(temporary, contents, { mode: 0o600 });
    fs.renameSync(temporary, filename);
  }

  function clearLayout() {
    if (lastLayout) fs.rmSync(layoutFile, { force: true });
    lastLayout = null;
  }

  return {
    async sync(layout, action) {
      let state;
      try { state = JSON.parse(fs.readFileSync(windowsFile, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        state = empty;
      }

      const fields = ['x', 'y', 'width', 'height', 'viewportWidth', 'viewportHeight'];
      const valid = layout && fields.every(key => Number.isFinite(layout[key])) && layout.x >= 0 && layout.y >= 0 &&
        layout.width > 0 && layout.height > 0 && layout.viewportWidth > 0 && layout.viewportHeight > 0;
      const serialized = valid ? JSON.stringify(layout) : null;
      if (serialized !== lastLayout) {
        if (serialized) publish(layoutFile, serialized);
        else fs.rmSync(layoutFile, { force: true });
        lastLayout = serialized;
      }

      const shape = state.desktop && layout?.nativeVisible !== false ? serialized : null;
      if (shape !== lastShape) {
        await setFocusShape(shape ? layout : null);
        lastShape = shape;
      }

      const sent = Boolean(action && !fs.existsSync(actionsFile));
      if (sent) publish(actionsFile, JSON.stringify(action));
      return { state, sent };
    },
    reset() {
      clearLayout();
      if (lastShape) {
        lastShape = null;
        return setFocusShape(null);
      }
    },
    stop: clearLayout,
  };
};
