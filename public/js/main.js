document.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);

  // ---------- Theme ----------
  const themeStatusText = $('theme-status-text');

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    if (themeStatusText) themeStatusText.textContent = theme === 'light' ? 'Light' : 'Dark';
  }

  applyTheme(
    localStorage.getItem('theme') ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  );

  const themeToggle = $('themeToggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next);
      localStorage.setItem('theme', next);
    });
  }

  // ---------- Vote progress bars ----------
  document.querySelectorAll('.progress-fill[data-width]').forEach((bar) => {
    bar.style.width = `${bar.dataset.width}%`;
  });

  // ---------- Carousels ----------
  document.querySelectorAll('.carousel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const track = $(btn.dataset.scrollTarget);
      const dir = parseInt(btn.dataset.dir, 10) || 1;
      if (track) track.scrollBy({ left: dir * 520, behavior: 'smooth' });
    });
  });

  // ---------- Profile drawer ----------
  const openDrawerBtn = $('profile-menu-btn');
  const drawer = $('profile-drawer');
  const backdrop = $('profile-backdrop');

  function setDrawer(open) {
    if (!drawer || !backdrop) return;
    drawer.classList.toggle('open', open);
    backdrop.classList.toggle('open', open);
    if (openDrawerBtn) openDrawerBtn.setAttribute('aria-expanded', String(open));
  }

  if (openDrawerBtn) openDrawerBtn.addEventListener('click', () => setDrawer(true));
  if ($('close-profile-drawer')) $('close-profile-drawer').addEventListener('click', () => setDrawer(false));
  if (backdrop) backdrop.addEventListener('click', () => setDrawer(false));

  // ---------- Two-step delete account modal ----------
  const deleteModal = $('delete-account-modal');
  const stepConfirm = $('delete-step-confirm');
  const stepPassword = $('delete-step-password');
  const passwordInput = $('confirm-delete-password');

  function showDeleteStep(step) {
    if (stepConfirm) stepConfirm.classList.toggle('is-hidden', step !== 'confirm');
    if (stepPassword) stepPassword.classList.toggle('is-hidden', step !== 'password');
  }

  function closeDeleteModal() {
    if (!deleteModal) return;
    deleteModal.classList.remove('open');
    showDeleteStep('confirm');
    if (passwordInput) passwordInput.value = '';
  }

  if ($('open-delete-modal') && deleteModal) {
    $('open-delete-modal').addEventListener('click', () => {
      showDeleteStep('confirm');
      deleteModal.classList.add('open');
    });
  }

  if ($('delete-step-yes')) {
    $('delete-step-yes').addEventListener('click', () => {
      showDeleteStep('password');
      if (passwordInput) passwordInput.focus();
    });
  }

  ['delete-step-no', 'delete-step-cancel'].forEach((id) => {
    if ($(id)) $(id).addEventListener('click', closeDeleteModal);
  });

  if (deleteModal) {
    deleteModal.addEventListener('click', (e) => {
      if (e.target === deleteModal) closeDeleteModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (deleteModal && deleteModal.classList.contains('open')) closeDeleteModal();
    else setDrawer(false);
  });
});
