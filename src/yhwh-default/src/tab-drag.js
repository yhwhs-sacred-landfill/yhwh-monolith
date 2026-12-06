// A gap is an index in the original list, including the gaps at either end.
export function tabDestination(from, gap) {
  return gap - Number(from < gap);
}

export function installTabDrag(list, { move, vertical = false, handle = '[data-tab-id]' }) {
  const doc = list.ownerDocument, win = doc.defaultView;
  let gesture, marker, source, preview, frame, suppressClick = false;

  function mark(element, side) {
    if (marker === element && marker?.dataset.tabDrop === side) return;
    if (marker) delete marker.dataset.tabDrop;
    marker = element;
    if (marker) marker.dataset.tabDrop = side;
  }

  function measure(event) {
    const { clientX: x, clientY: y } = event;
    const bounds = list.getBoundingClientRect();
    const items = [...list.children].filter(item => item.hasAttribute('data-tab-id'));
    const from = items.findIndex(item => item.dataset.tabId === gesture.id);
    if (from === -1 || x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom)
      return { items, from, gap: -1, scroll: 0 };

    const point = vertical ? y : x;
    const start = vertical ? 'top' : 'left', end = vertical ? 'bottom' : 'right';
    const edge = Math.min(36, (bounds[end] - bounds[start]) / 4);
    const scroll = point < bounds[start] + edge ? -Math.ceil((bounds[start] + edge - point) / 4)
      : point > bounds[end] - edge ? Math.ceil((point - bounds[end] + edge) / 4) : 0;
    const next = items.findIndex(item => {
      const box = item.getBoundingClientRect();
      return point < (box[start] + box[end]) / 2;
    });
    return { items, from, gap: next === -1 ? items.length : next, scroll };
  }

  function paint() {
    frame = undefined;
    const { point } = gesture;
    const { items, from, gap, scroll } = measure(point);
    if (from === -1) { finish(); return; }
    if (source !== items[from]) {
      source?.classList.remove('tab-drag-source');
      source = items[from];
      source.classList.add('tab-drag-source');
    }
    const valid = gap !== -1 && tabDestination(from, gap) !== from;
    mark(valid ? items[gap] || items.at(-1) : undefined, gap === items.length ? 'after' : 'before');

    // Client coordinates include the mobile interface zoom.
    const bounds = preview.getBoundingClientRect();
    const scale = bounds.height / preview.offsetHeight || 1;
    const x = Math.max(6, Math.min(point.clientX + 12, win.innerWidth - bounds.width - 6));
    // Embedded desktop windows can cover the workspace below the tab strip.
    const above = (!vertical && point.clientY > bounds.height + 18) || point.pointerType === 'touch'
      || point.clientY + bounds.height + 20 > win.innerHeight;
    const y = above ? Math.max(6, point.clientY - bounds.height - 18) : point.clientY + 12;
    preview.style.transform = `translate(${x / scale}px, ${y / scale}px)`;
    preview.classList.toggle('tab-drag-outside', gap === -1);

    if (scroll) {
      const property = vertical ? 'scrollTop' : 'scrollLeft';
      const position = list[property];
      list[property] += scroll;
      if (list[property] !== position) schedulePaint();
    }
  }

  function schedulePaint() {
    if (gesture?.point && frame === undefined) frame = win.requestAnimationFrame(paint);
  }

  function finish() {
    if (!gesture) return;
    const { events, pointerId, point } = gesture;
    gesture = undefined;
    events.abort();
    if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
    win.cancelAnimationFrame(frame);
    frame = undefined;
    mark();
    source?.classList.remove('tab-drag-source');
    source = undefined;
    preview?.remove();
    preview = undefined;
    list.classList.remove('tab-dragging');
    if (point) suppressClick = true;
  }

  list.classList.add('tab-reorder-list');
  if (vertical) list.classList.add('tab-reorder-vertical');
  list.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  list.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (gesture || !event.isPrimary || event.button !== 0) return;
    const grip = event.target.closest(handle), item = grip?.closest('[data-tab-id]');
    if (!item || item.parentElement !== list || list.children.length < 2) return;
    if (grip === item && (event.pointerType === 'touch' || event.target.closest('button, input, a'))) return;

    const events = new AbortController();
    const { pointerId, clientX, clientY } = event;
    gesture = { id: item.dataset.tabId, pointerId, events };
    const options = { capture: true, signal: events.signal };
    list.closest('dialog')?.addEventListener('close', finish, options);
    win.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      if (!event.buttons && event.pointerType === 'mouse') { finish(); return; }
      if (!gesture.point) {
        if (Math.hypot(event.clientX - clientX, event.clientY - clientY) < 5) return;
        list.setPointerCapture(pointerId);
        list.classList.add('tab-dragging');
        preview = doc.createElement('div');
        preview.className = 'tab-drag-preview';
        preview.setAttribute('aria-hidden', 'true');
        preview.textContent = item.dataset.dragLabel;
        (list.closest('dialog') || doc.body).append(preview);
        const observer = new MutationObserver(schedulePaint);
        observer.observe(list, { childList: true });
        events.signal.addEventListener('abort', () => observer.disconnect());
        list.addEventListener('scroll', schedulePaint, { signal: events.signal });
      }
      gesture.point = event;
      event.preventDefault();
      schedulePaint();
    }, options);
    win.addEventListener('pointerup', event => {
      if (event.pointerId !== pointerId) return;
      const { id, point } = gesture;
      const destination = point && measure(event);
      finish();
      if (!destination) return;
      event.preventDefault();
      if (destination.gap !== -1 && tabDestination(destination.from, destination.gap) !== destination.from)
        move(id, destination.gap);
    }, options);
    for (const type of ['pointercancel', 'lostpointercapture']) {
      win.addEventListener(type, event => {
        if (event.pointerId === pointerId && (type !== 'lostpointercapture' || event.target === list)) finish();
      }, options);
    }
    win.addEventListener('blur', finish, { signal: events.signal });
    win.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !gesture.point) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish();
    }, options);
  });
}
