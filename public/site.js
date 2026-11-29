const menuButton = document.getElementById('menu-toggle');
const nav = document.querySelector('.nav-right');
menuButton?.addEventListener('click', () => {
  const open = nav.classList.toggle('open');
  menuButton.setAttribute('aria-expanded', String(open));
});
const workflowDetails = {
  monitor: ['MONITOR', 'Evidence enters as a source record. The service stores its current version and digest.', 'BACKEND IMPLEMENTED'],
  verify: ['VERIFY', 'The prototype hashes record content and updates the version when a source changes.', 'BACKEND IMPLEMENTED'],
  track: ['TRACK', 'A decision records the evidence IDs, versions, and digests it used.', 'BACKEND IMPLEMENTED'],
  detect: ['DETECT', 'The service compares saved evidence snapshots with current records before execution.', 'BACKEND IMPLEMENTED'],
  invalidate: ['INVALIDATE', 'Editing or revoking evidence invalidates pending decisions that depend on it.', 'BACKEND IMPLEMENTED'],
  reevaluate: ['RE-EVALUATE', 'A caller can create a new decision using current evidence. Autonomous agent orchestration is not connected.', 'CALLER INITIATED'],
};
document.querySelectorAll('.workflow-step').forEach((step) => step.addEventListener('click', () => {
  document.querySelectorAll('.workflow-step').forEach((item) => item.classList.remove('active'));
  document.querySelectorAll('.workflow-step').forEach((item) => item.classList.remove('is-active'));
  step.classList.add('active');
  step.classList.add('is-active');
  const [label, copy, status] = workflowDetails[step.dataset.step] ?? [];
  const detail = document.getElementById('workflow-explainer');
  if (detail && label) detail.innerHTML = `<span class="mono-label">CURRENT STEP · ${label}</span><p>${copy}</p><span class="workflow-implemented">${status}</span>`;
}));

// Native scroll choreography keeps the landing page dependency-free and GPU-friendly.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
if (!reduceMotion.matches) {
  document.documentElement.classList.add('kinetic-enabled');
  const textTargets = document.querySelectorAll([
    '.hero h1', '.hero-description', '.section-heading h2', '.section-heading p',
    '.cap-intro h2', '.cap-intro p',
    '.closing-line p', '.workflow-step .step-copy small', '.arch-column h3', '.arch-column p',
  ].join(','));
  const kineticTargets = [];
  for (const element of textTargets) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) textNodes.push(walker.currentNode);
    let wordIndex = 0;
    for (const node of textNodes) {
      const fragment = document.createDocumentFragment();
      for (const part of node.nodeValue.match(/\s+|\S+/g) ?? []) {
        if (/^\s+$/.test(part)) fragment.append(document.createTextNode(part));
        else {
          const word = document.createElement('span');
          word.className = 'kinetic-word';
          word.style.setProperty('--word-index', wordIndex++);
          word.textContent = part;
          fragment.append(word);
        }
      }
      node.replaceWith(fragment);
    }
    element.classList.add('kinetic-text');
    kineticTargets.push({ element, words: [...element.querySelectorAll('.kinetic-word')] });
  }

  const revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-inview');
      revealObserver.unobserve(entry.target);
    }
  }, { threshold: 0.05, rootMargin: '0px 0px -8% 0px' });
  kineticTargets.forEach(({ element }) => revealObserver.observe(element));

  const parallaxTargets = [
    [document.querySelector('.architecture-svg'), 22],
    [document.querySelector('.architecture-map'), 17],
  ].filter(([element]) => element);
  let framePending = false;
  const updateScrollMotion = () => {
    const viewport = window.innerHeight || 1;
    for (const target of kineticTargets) {
      const rect = target.element.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, (viewport * 0.86 - rect.top) / (rect.height + viewport * 0.51)));
      const count = target.words.length;
      target.words.forEach((word, index) => word.classList.toggle('is-highlighted', progress >= (index + 1) / Math.max(count, 1)));
    }
    for (const [element, strength] of parallaxTargets) {
      const rect = element.getBoundingClientRect();
      if (rect.bottom < -80 || rect.top > viewport + 80) continue;
      const centerOffset = (rect.top + rect.height / 2 - viewport / 2) / viewport;
      const distance = strength * Math.min(1, viewport / 900);
      const y = Math.max(-distance, Math.min(distance, -centerOffset * distance));
      element.style.setProperty('--scroll-y', `${y.toFixed(1)}px`);
    }
    framePending = false;
  };
  const requestScrollMotion = () => {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(updateScrollMotion);
  };
  window.addEventListener('scroll', requestScrollMotion, { passive: true });
  window.addEventListener('resize', requestScrollMotion, { passive: true });
  updateScrollMotion();
}
