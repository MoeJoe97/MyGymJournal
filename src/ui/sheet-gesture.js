const INTERACTIVE_TARGETS = 'button, a, input, select, textarea, [contenteditable="true"]';
const DIRECTION_SLOP = 8;

export function attachSheetSwipeToClose(sheetEl, closeFn, threshold = 80) {
  const body = sheetEl.querySelector('.sheet-body');
  const dragSurfaces = [
    sheetEl.querySelector('.sheet-handle'),
    sheetEl.querySelector('.sheet-header'),
  ].filter(Boolean);
  let gesture = null;

  const resetGesture = () => {
    gesture = null;
  };

  dragSurfaces.forEach((surface) => {
    surface.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1 || event.target.closest?.(INTERACTIVE_TARGETS)) {
        resetGesture();
        return;
      }

      const touch = event.touches[0];
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        startScrollTop: body?.scrollTop ?? 0,
        axis: null,
        direction: null,
      };
    }, { passive: true });

    surface.addEventListener('touchmove', (event) => {
      if (!gesture || event.touches.length !== 1) {
        resetGesture();
        return;
      }

      const touch = event.touches[0];
      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;

      if (!gesture.axis && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= DIRECTION_SLOP) {
        gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) ? 'horizontal' : 'vertical';
        gesture.direction = deltaY > 0 ? 'down' : 'up';
      }

      if (gesture.axis === 'horizontal' || gesture.direction === 'up') resetGesture();
    }, { passive: true });

    surface.addEventListener('touchend', (event) => {
      if (!gesture || event.changedTouches.length !== 1) {
        resetGesture();
        return;
      }

      const touch = event.changedTouches[0];
      const deltaX = touch.clientX - gesture.startX;
      const deltaY = touch.clientY - gesture.startY;
      const beganAtTop = gesture.startScrollTop <= 0;
      const remainsAtTop = (body?.scrollTop ?? 0) <= 0;
      const isIntentionalDownwardSwipe = gesture.axis === 'vertical'
        && gesture.direction === 'down'
        && deltaY > threshold
        && deltaY > Math.abs(deltaX);

      resetGesture();

      if (beganAtTop && remainsAtTop && isIntentionalDownwardSwipe) closeFn();
    }, { passive: true });

    surface.addEventListener('touchcancel', resetGesture, { passive: true });
  });
}
