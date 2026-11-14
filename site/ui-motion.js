const EASE = 'cubic-bezier(.22,1,.36,1)';
const animations = new Map();
const closing = new Map();
const initialized = new WeakSet();
const reduced = element => Boolean(element?.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

function animate(element, frames, duration = 280) {
  animations.get(element)?.cancel();
  if (!element?.animate || reduced(element)) return null;
  const animation = element.animate(frames, { duration, easing: EASE });
  animations.set(element, animation);
  const clear = () => { if (animations.get(element) === animation) animations.delete(element); };
  animation.finished.then(clear, clear);
  return animation;
}
function cancelClose(element) {
  const pending = closing.get(element);
  if (!pending) return;
  closing.delete(element);
  pending.animation.cancel();
  element.inert = pending.inert;
}
export function reveal(element) {
  if (!element) return;
  cancelClose(element);
  return animate(element, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }]);
}
function closeLayer(element, finish, immediate = false, makeInert = false) {
  if (closing.has(element) && !immediate) return;
  cancelClose(element);
  if (immediate || reduced(element) || !element?.animate) {
    animations.get(element)?.cancel(); finish(); return;
  }
  const style = element.ownerDocument?.defaultView?.getComputedStyle(element);
  const animation = animate(element, [{ opacity: style?.opacity || 1, transform: style?.transform || 'none' }, { opacity: 0, transform: 'translateY(8px)' }], 180);
  if (!animation) { finish(); return; }
  const pending = { animation, inert: element.inert, finish };
  closing.set(element, pending);
  if (makeInert) element.inert = true;
  animation.finished.then(() => {
    if (closing.get(element) !== pending) return;
    closing.delete(element); element.inert = pending.inert; finish();
  }, () => {});
}
export function openDialog(dialog) {
  cancelClose(dialog);
  if (dialog.open) return;
  dialog.showModal(); reveal(dialog);
}
export function closeDialog(dialog, value, { immediate = false } = {}) {
  if (!dialog.open) return;
  closeLayer(dialog, () => dialog.close(value), immediate, true);
}
export function closeMenu(menu, { focus = false, immediate = false } = {}) {
  if (!menu?.open) return;
  if (focus) menu.querySelector?.('summary')?.focus();
  const drawer = menu.querySelector?.('.account-dropdown');
  if (!drawer) { menu.open = false; return; }
  closeLayer(drawer, () => { menu.open = false; }, immediate, true);
}

export function setupMotion(root = document) {
  if (initialized.has(root) || !root.defaultView?.MutationObserver) return;
  initialized.add(root);
  const view = root.defaultView;
  const media = view.matchMedia('(prefers-reduced-motion: reduce)');
  const panels = '#setupView,#syncView,#loginView,#receiverView,#legalAgreement,#legalDocument,#codeField,#emailCodeActions,#testerNotice,#testerInviteResult,#testerIssueNameStep,#friendCreatePane,#friendJoinPane,#friendCodeDisplay,#transferProgress,#receivedFile,#fileCard,#updateBanner,.account-dropdown';
  const layout = '.device,.switch-row,.file-transfer,.received-file,.file-card,.copy-card,.pro-card,.friend-panel,.receiver-status,.mobile-meta,.tester-issue-sheet,.legal-sheet';
  let visible = new Set(), positions = new Map(), scheduled = false;
  const seen = element => Boolean(element.isConnected && element.getClientRects().length && !element.closest('[hidden],.hidden,dialog:not([open])'));
  const update = () => {
    scheduled = false;
    const current = new Set([...root.querySelectorAll(panels)].filter(seen));
    const entering = [...current].filter(element => !visible.has(element));
    for (const element of entering) {
      let parent=element.parentElement, movingParent=false;
      while(parent){if(animations.has(parent)){movingParent=true;break;}parent=parent.parentElement;}
      if (!movingParent && !entering.some(parent => parent !== element && parent.contains(element))) {const animation=reveal(element);animation?.finished.then(()=>{positions.clear();schedule();},()=>{});}
    }
    const next = new Map();
    for (const element of root.querySelectorAll(layout)) {
      if (!seen(element)) continue;
      const box = element.getBoundingClientRect(); next.set(element, animations.has(element)?positions.get(element)||box:box);
      const old = positions.get(element);
      if (!old || media.matches || animations.has(element) || entering.some(parent => parent.contains(element))) continue;
      if(element.matches('.tester-issue-sheet,.legal-sheet')){if(Math.abs(old.height-box.height)>2)animate(element,[{height:`${old.height}px`,overflow:'clip'},{height:`${box.height}px`,overflow:'clip'}],260);continue;}
      const dx = old.left - box.left, dy = old.top - box.top;
      if (Math.abs(dx) + Math.abs(dy) > 1 && Math.abs(dy) < view.innerHeight) animate(element, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], 300);
    }
    visible = current; positions = next;
  };
  const schedule = () => { if (!scheduled) { scheduled = true; view.requestAnimationFrame(update); } };
  const observer = new view.MutationObserver(records => {
    for (const record of records) {
      if (record.attributeName === 'open' && record.target.matches('.account-menu[open]')) {
        const drawer = record.target.querySelector('.account-dropdown');
        if (closing.has(drawer)) cancelClose(drawer);
      }
      if (record.type === 'childList' && record.target.matches?.('#receivedText,#mobileFileName,#receivedFileName')) {
        const card = record.target.closest('.copy-card,.file-card,.received-file');
        if (card && seen(card)) reveal(card);
      }
    }
    schedule();
  });
  observer.observe(root.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class','hidden','open','aria-selected'] });
  root.addEventListener('click', event => {
    const summary = event.target.closest?.('summary');
    const details = summary?.parentElement;
    if (!details?.matches('.friend-panel,.account-menu')) return;
    if (details.matches('.account-menu')) {
      const drawer = details.querySelector('.account-dropdown');
      if (closing.has(drawer)) { event.preventDefault(); cancelClose(drawer); reveal(drawer); }
      else if (details.open) { event.preventDefault(); closeMenu(details); }
      return;
    }
    if (media.matches) return;
    event.preventDefault();
    const start = details.getBoundingClientRect().height;
    const collapse = details.open && !closing.has(details);
    cancelClose(details); animations.get(details)?.cancel();
    details.open = true;
    const end = collapse ? summary.getBoundingClientRect().height : details.scrollHeight;
    const animation = animate(details, [{ height: `${start}px` }, { height: `${end}px` }], 280);
    if (!animation) { details.open = !collapse; return; }
    if (collapse) {
      const pending = { animation, inert: details.inert, finish: () => { details.open = false; } };
      closing.set(details, pending);
      animation.finished.then(() => { if (closing.get(details) === pending) { closing.delete(details); details.open = false; schedule(); } }, () => {});
    }
    animation.finished.then(()=>{positions.clear();schedule();},schedule);
  }, true);
  view.addEventListener('resize', () => { positions.clear(); schedule(); });
  media.addEventListener?.('change', () => {
    if (media.matches) {
      for (const [element, pending] of closing) { closing.delete(element); pending.animation.cancel(); element.inert = pending.inert; pending.finish(); }
      for (const animation of animations.values()) animation.cancel();
    }
    positions.clear(); schedule();
  });
  if (view.IntersectionObserver) {
    const sections = new view.IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { reveal(entry.target); sections.unobserve(entry.target); }
    }, { threshold: .08 });
    for (const section of root.querySelectorAll('.hero,.pro-hero,.invitation,.legal > header,.proof,.privacy,.pro-capabilities,.pro-compare,.pro-details,.pro-final,.final-cta')) sections.observe(section);
  }
  schedule();
}
if (typeof document !== 'undefined') setupMotion(document);
