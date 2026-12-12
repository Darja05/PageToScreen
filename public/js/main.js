document.addEventListener('DOMContentLoaded', () => {
  const themeToggle = document.getElementById('themeToggle');
  const root = document.documentElement;

  // Apply saved theme or system preference
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) {
    root.setAttribute('data-theme', savedTheme);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    root.setAttribute('data-theme', 'dark');
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const current = root.getAttribute('data-theme');
      const next = current === 'light' ? 'dark' : 'light';
      root.setAttribute('data-theme', next);
      localStorage.setItem('theme', next);
      updateThemeLabel();
    });
  }

  const themeStatusText = document.getElementById('theme-status-text');

  function updateThemeLabel() {
    const isLight =
      document.documentElement.getAttribute('data-theme') === 'light' ||
      document.body.classList.contains('light-theme');

    if (themeStatusText) {
      themeStatusText.textContent = isLight ? 'Light' : 'Dark';
    }

    // Когда тема светлая -> показываем луну (переключить на тёмную)
    document.querySelectorAll('.icon-moon').forEach((el) => {
      el.classList.toggle('is-hidden', !isLight);
    });
    // Когда тема тёмная -> показываем солнце (переключить на светлую)
    document.querySelectorAll('.icon-sun').forEach((el) => {
      el.classList.toggle('is-hidden', isLight);
    });
  }

  // Apply vote progress bar widths from data attributes
  document.querySelectorAll('.progress-fill[data-width]').forEach((bar) => {
    bar.style.width = `${bar.dataset.width}%`;
  });

  // Horizontal carousel scroll buttons
  document.querySelectorAll('.carousel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-scroll-target');
      const dir = parseInt(btn.getAttribute('data-dir'), 10) || 1;
      const track = document.getElementById(targetId);
      if (track) {
        track.scrollBy({ left: dir * 520, behavior: 'smooth' });
      }
    });
  });

  // Profile Drawer
  const openDrawerBtn = document.getElementById('profile-menu-btn');
  const closeDrawerBtn = document.getElementById('close-profile-drawer');
  const drawer = document.getElementById('profile-drawer');
  const backdrop = document.getElementById('profile-backdrop');

  function openDrawer() {
    if (!drawer || !backdrop) return;
    drawer.classList.add('open');
    backdrop.classList.add('open');
    if (openDrawerBtn) openDrawerBtn.setAttribute('aria-expanded', 'true');
  }

  function closeDrawer() {
    if (!drawer || !backdrop) return;
    drawer.classList.remove('open');
    backdrop.classList.remove('open');
    if (openDrawerBtn) openDrawerBtn.setAttribute('aria-expanded', 'false');
  }

  if (openDrawerBtn) openDrawerBtn.addEventListener('click', openDrawer);
  if (closeDrawerBtn) closeDrawerBtn.addEventListener('click', closeDrawer);
  if (backdrop) backdrop.addEventListener('click', closeDrawer);

  // Two-step Delete Account Modal
  const openDeleteModalBtn = document.getElementById('open-delete-modal');
  const deleteModal = document.getElementById('delete-account-modal');
  const deleteStepConfirm = document.getElementById('delete-step-confirm');
  const deleteStepPassword = document.getElementById('delete-step-password');
  const deleteStepNo = document.getElementById('delete-step-no');
  const deleteStepYes = document.getElementById('delete-step-yes');
  const deleteStepCancel = document.getElementById('delete-step-cancel');
  const deletePasswordInput = document.getElementById('confirm-delete-password');

  function closeDeleteModal() {
    if (!deleteModal) return;
    deleteModal.classList.remove('open');
    if (deleteStepConfirm) deleteStepConfirm.classList.remove('is-hidden');
    if (deleteStepPassword) deleteStepPassword.classList.add('is-hidden');
    if (deletePasswordInput) deletePasswordInput.value = '';
  }

  if (openDeleteModalBtn && deleteModal) {
    openDeleteModalBtn.addEventListener('click', () => {
      if (deleteStepConfirm) deleteStepConfirm.classList.remove('is-hidden');
      if (deleteStepPassword) deleteStepPassword.classList.add('is-hidden');
      deleteModal.classList.add('open');
    });
  }

  if (deleteStepYes) {
    deleteStepYes.addEventListener('click', () => {
      if (deleteStepConfirm) deleteStepConfirm.classList.add('is-hidden');
      if (deleteStepPassword) deleteStepPassword.classList.remove('is-hidden');
      if (deletePasswordInput) deletePasswordInput.focus();
    });
  }

  if (deleteStepNo) deleteStepNo.addEventListener('click', closeDeleteModal);
  if (deleteStepCancel) deleteStepCancel.addEventListener('click', closeDeleteModal);

  if (deleteModal) {
    deleteModal.addEventListener('click', (e) => {
      if (e.target === deleteModal) closeDeleteModal();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (deleteModal && deleteModal.classList.contains('open')) {
        closeDeleteModal();
      } else {
        closeDrawer();
      }
    }
  });
});