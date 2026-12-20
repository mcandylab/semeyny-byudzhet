const reorderRow = button => button.closest("[data-reorder-id]");

export function useListReorder(saveMove) {
  const drag = ref(null);
  const saving = ref(false);
  let press;
  let timer;
  let scrollFrame;
  let suppressClick = false;

  function clear() {
    clearTimeout(timer);
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    press = null;
    drag.value = null;
  }

  function updateDrag() {
    if (!press.row.isConnected) {
      clear();
      return;
    }
    const offset = press.y - press.startY + press.scroller.scrollTop - press.startScroll;
    const center = press.center + press.y - press.startY;
    const rows = [...press.row.parentElement.children];
    const index = rows.indexOf(press.row);
    const before = offset < 0;
    const candidates = before ? rows.slice(0, index) : rows.slice(index + 1).reverse();
    const target = candidates.find(row => {
      if (row.dataset.reorderGroup !== press.row.dataset.reorderGroup) return false;
      const rect = row.getBoundingClientRect();
      return before ? center <= rect.top + rect.height / 2 : center >= rect.top + rect.height / 2;
    });
    drag.value = { id: press.row.dataset.reorderId, offset, target: target?.dataset.reorderId, side: before ? "before" : "after" };
  }

  function scrollNearEdge() {
    if (!press || !drag.value) return;
    const rect = press.scroller.getBoundingClientRect();
    const top = press.y - rect.top;
    const bottom = rect.bottom - 64 - press.y;
    const speed = top < 48 ? -Math.min(12, (48 - top) / 4) : Math.min(12, Math.max(0, (48 - bottom) / 4));
    if (press.moved && speed) {
      const last = press.scroller.scrollTop;
      press.scroller.scrollTop += speed;
      if (last !== press.scroller.scrollTop) updateDrag();
    }
    scrollFrame = requestAnimationFrame(scrollNearEdge);
  }

  function begin(event, point) {
    if (press || saving.value) return false;
    suppressClick = false;
    const row = reorderRow(event.currentTarget);
    const scroller = row.closest(".m-scroll");
    const rect = row.getBoundingClientRect();
    press = {
      row, scroller, startX: point.clientX, startY: point.clientY, y: point.clientY,
      startScroll: scroller.scrollTop, center: rect.top + rect.height / 2
    };
    timer = setTimeout(() => {
      suppressClick = true;
      updateDrag();
      scrollFrame = requestAnimationFrame(scrollNearEdge);
    }, 450);
    return true;
  }

  function move(point) {
    if (!press) return;
    if (!drag.value && Math.hypot(point.clientX - press.startX, point.clientY - press.startY) > 9) {
      clear();
      return;
    }
    press.y = point.clientY;
    if (drag.value) {
      if (Math.abs(press.y - press.startY) > 3) press.moved = true;
      updateDrag();
    }
  }

  async function reorder(id, target, side) {
    if (saving.value || !target) return;
    saving.value = true;
    try {
      await saveMove({ id, target, side });
    } finally {
      saving.value = false;
    }
  }

  function end() {
    const drop = drag.value;
    clear();
    if (drop?.target) void reorder(drop.id, drop.target, drop.side);
  }

  function pointerStart(event) {
    if (event.pointerType !== "touch" && event.isPrimary && event.button === 0 && begin(event, event)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }

  function touchStart(event) {
    if (event.touches.length === 1) begin(event, event.touches[0]);
    else clear();
  }

  const listEvents = {
    pointermove: event => { if (event.pointerType !== "touch" && event.isPrimary) move(event); },
    pointerup: event => { if (event.pointerType !== "touch" && event.isPrimary) end(); },
    pointercancel: event => { if (event.pointerType !== "touch" && event.isPrimary) clear(); },
    touchmove(event) {
      if (drag.value && event.cancelable) event.preventDefault();
      if (event.touches.length === 1) move(event.touches[0]);
    },
    touchend(event) {
      if (drag.value && event.cancelable) event.preventDefault();
      end();
    },
    touchcancel: clear,
    keydown(event) {
      if (event.key === "Escape") clear();
    }
  };

  async function moveWithKeys(event, direction) {
    event.preventDefault();
    const button = event.currentTarget;
    const row = reorderRow(button);
    const group = [...row.parentElement.children].filter(item => item.dataset.reorderGroup === row.dataset.reorderGroup);
    const target = group[group.indexOf(row) + direction];
    if (!target) return;
    await reorder(row.dataset.reorderId, target.dataset.reorderId, direction < 0 ? "before" : "after");
    await nextTick();
    button.focus({ preventScroll: true });
  }

  onBeforeUnmount(clear);

  const triggerProps = {
    class: "m-reorder-trigger",
    "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
    onPointerdown: pointerStart,
    onTouchstartPassive: touchStart,
    onContextmenu: event => event.preventDefault(),
    onKeydown(event) {
      if (!event.altKey) return;
      if (event.key === "ArrowUp") void moveWithKeys(event, -1);
      if (event.key === "ArrowDown") void moveWithKeys(event, 1);
    }
  };

  return {
    listEvents, triggerProps,
    rowProps(id, group) {
      const dragging = drag.value?.id === id;
      return {
        "data-reorder-id": id,
        "data-reorder-group": group,
        "data-drop": drag.value?.target === id ? drag.value.side : undefined,
        class: { "m-reorder-dragging": dragging },
        style: dragging ? { transform: `translateY(${drag.value.offset}px)` } : undefined
      };
    },
    blocksClick(event) {
      if (!suppressClick || event.detail === 0) return false;
      suppressClick = false;
      return true;
    }
  };
}
