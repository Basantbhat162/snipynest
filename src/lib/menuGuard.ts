/** A press outside an open menu closes it and is used up, as in Windows menus: pressing the
 *  button that opened it closes it instead of opening it again, and a row behind it is not
 *  pasted or copied. The guard outlives the menu, so it is a window listener that removes itself. */
export function swallowNextClick() {
  const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); done(); };
  const done = () => { removeEventListener("click", stop, true); removeEventListener("pointerdown", later, true); clearTimeout(timer); };
  // A later press (the click never came: the pointer was dragged away) ends the guard.
  const later = () => done();
  addEventListener("click", stop, true);
  const timer = setTimeout(done, 1500);
  setTimeout(() => addEventListener("pointerdown", later, true), 0);
}
